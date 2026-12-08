// Drop-in replacements for fetch and axios that automatically:
//   - attach SmartLinks360 access JWT (Authorization: Bearer <access_token>)
//   - encrypt outgoing JSON bodies when Encrypt Data / privacy mode is on
//   - decrypt incoming SmartLinks360 JSON that contains encrypted_data (server-default)
//   - when Encrypt Data is Off (Admin-only): send Postman-Secret so BE returns plaintext
//   - on 401: refresh once with refresh_token, retry; else clear session → login
//
// Scope: API_BASE_URL (SmartLinks360) only — not Infinite Options / Stripe / search hosts.
//
// Use as:
//   import { fetchMiddleware as fetch, axiosMiddleware as axios } from "../utils/httpMiddleware";

import axios from "axios";
import { API_BASE_URL } from "../apiConfig";
import { resolvePostmanSecret } from "./localEnv";
import { encryptPayload, decryptResponse } from "./encryption";
import { isPrivacyModeEnabled, loadPrivacyMode } from "./privacyMode";
import { getAccessToken, refreshCircleTokens, handleAuthSessionExpired } from "./authSession";

// Restore persisted privacy-mode preference as soon as the module loads
loadPrivacyMode().catch(() => {});

function isLocalBackend(url) {
  if (!url || typeof url !== "string") return false;
  return (
    url.startsWith(API_BASE_URL) ||
    url.includes("127.0.0.1") ||
    url.includes("localhost:4090")
  );
}

function alreadyEncrypted(body) {
  try {
    const parsed = typeof body === "string" ? JSON.parse(body) : body;
    return parsed && typeof parsed === "object" && "encrypted_data" in parsed;
  } catch {
    return false;
  }
}

/**
 * Public SmartLinks360 auth/recovery routes — no access JWT required (and must not
 * trigger access-token refresh loops). Salt/register live on Infinite Options hosts.
 */
function isPublicSmartLinks360AuthRoute(url) {
  if (!url || typeof url !== "string") return false;
  return (
    /\/api\/v1\/auth\/(login|social|refresh|logout|forgot-password|reset-password)(\/|$|\?)/.test(url) ||
    /\/api\/v1\/account\/reactivate(\/|$|\?)/.test(url)
  );
}

/** Routes where HTTP 401 is not "session expired" (wrong OTP, public auth, etc.). */
function shouldSkipAuthRefresh(url) {
  if (!url || typeof url !== "string") return true;
  return (
    isPublicSmartLinks360AuthRoute(url) ||
    /\/api\/v1\/auth\/phone\/verify-otp(\/|$|\?)/.test(url)
  );
}

/**
 * Do not wrap these bodies in { encrypted_data } — login/social/refresh/etc. mint JWTs
 * and must keep working with Encrypt Data on. Legacy Infinite Options hosts are already
 * excluded via isLocalBackend().
 */
function shouldSkipPrivacyEncryption(url) {
  return shouldSkipAuthRefresh(url);
}

/** Attach SmartLinks360 access JWT on protected SmartLinks360 routes only. */
function shouldAttachAccessToken(url) {
  if (!isLocalBackend(url)) return false;
  return !isPublicSmartLinks360AuthRoute(url);
}

function mergeHeaders(headers, extra) {
  if (headers && typeof headers.set === "function" && typeof headers.entries === "function") {
    const next = Object.fromEntries(headers.entries());
    return { ...next, ...extra };
  }
  return { ...(headers || {}), ...extra };
}

async function attachAccessToken(url, headers) {
  if (!shouldAttachAccessToken(url)) return headers;
  const accessToken = await getAccessToken();
  if (!accessToken) return headers;
  return mergeHeaders(headers, { Authorization: `Bearer ${accessToken}` });
}

/** When privacy/Encrypt Data is Off, ask SmartLinks360 for plaintext JSON (readable in Network). */
function attachPlaintextBypassIfNeeded(url, headers) {
  if (!isLocalBackend(url) || isPrivacyModeEnabled()) return headers;
  const secret = resolvePostmanSecret();
  if (!secret) return headers;
  return mergeHeaders(headers, { "Postman-Secret": secret });
}

/**
 * Unwrap server-default `{ encrypted_data }` envelopes.
 * Errors (4xx/5xx) are plaintext — decryptResponse is a no-op without encrypted_data.
 * On decrypt failure, do NOT return the ciphertext object (Profile would show "Unknown").
 */
function unwrapCircleJson(raw, local, url) {
  if (!local) return raw;
  if (!raw || typeof raw !== "object" || !Object.prototype.hasOwnProperty.call(raw, "encrypted_data")) {
    return raw;
  }
  const decrypted = decryptResponse(raw);
  if (decrypted != null) return decrypted;
  console.error(
    "[httpMiddleware] Failed to decrypt SmartLinks360 response.",
    url || "",
    "\n→ Set EXPO_PUBLIC_ENCRYPTION_KEY in .env to the same value as backend ENCRYPTION_KEY",
    "(first 16 characters are used). Restart Metro with: npx expo start -c",
  );
  return {
    message: "Failed to decrypt response — check EXPO_PUBLIC_ENCRYPTION_KEY",
    code: 500,
    decrypt_failed: true,
  };
}

// ── fetch wrapper ─────────────────────────────────────────────────────────────

class DecryptingResponse {
  constructor(response, local) {
    this._res = response;
    this._local = local;
    this.ok = response.ok;
    this.status = response.status;
    this.statusText = response.statusText;
    this.headers = response.headers;
    this.url = response.url;
  }

  async json() {
    const raw = await this._res.json();
    // Decrypt whenever encrypted_data is present — not gated on X-Privacy-Mode / Encrypt Data.
    return unwrapCircleJson(raw, this._local, this.url);
  }

  text() { return this._res.text(); }
  blob() { return this._res.blob(); }
  arrayBuffer() { return this._res.arrayBuffer(); }
  clone() { return this._res.clone(); }
}

export async function fetchMiddleware(url, options = {}) {
  const local = isLocalBackend(url);
  const privacy = local && isPrivacyModeEnabled() && !shouldSkipPrivacyEncryption(url);
  let opts = { ...options };

  opts.headers = await attachAccessToken(url, opts.headers);
  opts.headers = attachPlaintextBypassIfNeeded(url, opts.headers);

  if (privacy) {
    opts.headers = mergeHeaders(opts.headers, { "X-Privacy-Mode": "true" });
    if (opts.body && typeof opts.body === "string" && !alreadyEncrypted(opts.body)) {
      try {
        const parsed = JSON.parse(opts.body);
        const wrapped = encryptPayload(parsed);
        // Only swap body when encryption produced a real blob (never send empty encrypted_data).
        if (wrapped && typeof wrapped === "object" && wrapped.encrypted_data) {
          opts = { ...opts, body: JSON.stringify(wrapped) };
        }
      } catch { /* FormData or non-JSON — pass through unchanged */ }
    }
  }

  const response = await fetch(url, opts);

  if (local && response.status === 401 && !options._authRetry && !shouldSkipAuthRefresh(url)) {
    const refreshed = await refreshCircleTokens();
    if (refreshed) {
      return fetchMiddleware(url, { ...options, _authRetry: true });
    }
    await handleAuthSessionExpired();
  }

  return new DecryptingResponse(response, local);
}

// ── axios wrapper ─────────────────────────────────────────────────────────────

export const axiosMiddleware = axios.create();

axiosMiddleware.interceptors.request.use(async (config) => {
  const url = config.url || "";
  if (shouldAttachAccessToken(url)) {
    const accessToken = await getAccessToken();
    if (accessToken) {
      if (config.headers && typeof config.headers.set === "function") {
        config.headers.set("Authorization", `Bearer ${accessToken}`);
      } else {
        config.headers = mergeHeaders(config.headers, { Authorization: `Bearer ${accessToken}` });
      }
    }
  }
  // Admin Encrypt Data Off → plaintext responses on the wire.
  if (isLocalBackend(url) && !isPrivacyModeEnabled()) {
    const secret = resolvePostmanSecret();
    if (config.headers && typeof config.headers.set === "function") {
      config.headers.set("Postman-Secret", secret);
    } else {
      config.headers = mergeHeaders(config.headers, { "Postman-Secret": secret });
    }
  }
  if (isLocalBackend(url) && isPrivacyModeEnabled() && !shouldSkipPrivacyEncryption(url)) {
    if (config.headers && typeof config.headers.set === "function") {
      config.headers.set("X-Privacy-Mode", "true");
    } else {
      config.headers = mergeHeaders(config.headers, { "X-Privacy-Mode": "true" });
    }
    if (config.data && typeof config.data === "object" && !config.data.encrypted_data && !(config.data instanceof FormData)) {
      const wrapped = encryptPayload(config.data);
      if (wrapped && typeof wrapped === "object" && wrapped.encrypted_data) {
        config.data = wrapped;
      }
    }
  }
  return config;
});

axiosMiddleware.interceptors.response.use(
  (response) => {
    const url = response.config?.url ?? "";
    if (isLocalBackend(url)) {
      // Always unwrap encrypted_data when present (server-default encryption).
      response.data = unwrapCircleJson(response.data, true, url);
    }
    return response;
  },
  async (error) => {
    const original = error.config;
    const url = original?.url || "";
    if (error.response?.status === 401 && original && !original._authRetry && !shouldSkipAuthRefresh(url) && isLocalBackend(url)) {
      original._authRetry = true;
      const refreshed = await refreshCircleTokens();
      if (refreshed) {
        const accessToken = await getAccessToken();
        if (accessToken) {
          if (original.headers && typeof original.headers.set === "function") {
            original.headers.set("Authorization", `Bearer ${accessToken}`);
          } else {
            original.headers = mergeHeaders(original.headers, { Authorization: `Bearer ${accessToken}` });
          }
        }
        return axiosMiddleware(original);
      }
      await handleAuthSessionExpired();
    }
    return Promise.reject(error);
  },
);
