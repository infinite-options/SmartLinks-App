import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import {
  ACCOUNT_SALT_ENDPOINT,
  AUTH_LOGIN_ENDPOINT,
  AUTH_LOGOUT_ENDPOINT,
  AUTH_REFRESH_ENDPOINT,
  AUTH_SOCIAL_ENDPOINT,
} from "../apiConfig";
import { decryptResponse } from "./encryption";
import { resolvePostmanSecret } from "./localEnv";
import { isPrivacyModeEnabled } from "./privacyMode";
import { isPendingDeletionAuthResponse } from "./deletedProfile";
import { persistPhoneIdentity, unwrapIdentityPayload } from "./phoneVerification";
import { applyAuthUnreadFromOutside } from "./authUnread";

/** Called after a failed token refresh so the app can reset navigation to Home. */
let onAuthSessionExpired = null;

export function setOnAuthSessionExpired(callback) {
  onAuthSessionExpired = typeof callback === "function" ? callback : null;
}

export function looksLikeJwt(token) {
  return typeof token === "string" && token.split(".").length === 3;
}

/**
 * Normalize SmartLinks360 /api/v1/auth/* JSON into a flat SmartLinks360 JWT payload.
 * Accepts a top-level object or `{ result | data: { access_token, ... } }`.
 * Callers must pass already-decrypted JSON (middleware / refresh unwrap `encrypted_data`).
 */
export function unwrapAuthResult(data) {
  if (!data || typeof data !== "object") return null;
  const candidates = [data, data.result, data.data];
  for (const obj of candidates) {
    if (obj && typeof obj === "object" && (obj.access_token || obj.refresh_token)) {
      return {
        access_token: obj.access_token || "",
        refresh_token: obj.refresh_token || "",
        user_uid: obj.user_uid || "",
        user_email_id: obj.user_email_id || "",
        profile_id: obj.profile_id || obj.profile_uid || "",
      };
    }
  }
  return null;
}

export async function persistAuthTokens(result) {
  const tokens = result && (result.access_token || result.refresh_token) ? result : unwrapAuthResult(result);
  if (!tokens?.access_token && !tokens?.refresh_token) return false;

  const pairs = [];
  if (tokens.access_token) pairs.push(["access_token", String(tokens.access_token)]);
  if (tokens.refresh_token) pairs.push(["refresh_token", String(tokens.refresh_token)]);
  if (tokens.user_uid) pairs.push(["user_uid", String(tokens.user_uid)]);
  if (tokens.user_email_id) pairs.push(["user_email_id", String(tokens.user_email_id)]);
  if (pairs.length) {
    await AsyncStorage.multiSet(pairs);
  }
  if (tokens.profile_id) {
    await AsyncStorage.setItem("profile_uid", String(tokens.profile_id));
  }

  // Login/social/refresh may include user identity with phone_number + phone_verified.
  const identity = unwrapIdentityPayload(result) || unwrapIdentityPayload(tokens);
  if (identity) {
    try {
      await persistPhoneIdentity(identity);
    } catch (_) {}
  }

  // Cold-start unread badge: has_unread_messages / unread_message_count on auth payloads.
  // Missing fields are ignored so older backends don't clear a live Ably badge.
  try {
    applyAuthUnreadFromOutside(result);
  } catch (_) {}

  // Fresh JWT for (possibly) a new user — (re)bind this device's push token. Fire-and-forget.
  if (tokens.access_token) {
    try {
      require("./pushNotifications").registerPushTokenWithBackend();
    } catch (_) {}
  }

  return Boolean(tokens.access_token);
}

export async function getAccessToken() {
  return AsyncStorage.getItem("access_token");
}

export async function getRefreshToken() {
  return AsyncStorage.getItem("refresh_token");
}

/** True when either SmartLinks360 JWT is present (session may still be refreshable). */
export async function hasCircleAuthTokens() {
  const [access, refresh] = await AsyncStorage.multiGet(["access_token", "refresh_token"]);
  return Boolean(String(access?.[1] || "").trim() || String(refresh?.[1] || "").trim());
}

export async function hashPasswordWithSalt(password, salt) {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, String(password) + String(salt), {
    encoding: Crypto.CryptoEncoding.HEX,
  });
}

/**
 * @typedef {{ ok: boolean, pendingDeletion?: boolean, data?: object }} CircleAuthResult
 */

/** After CREATE_ACCOUNT: salt + SHA-256, then Circle /auth/login. */
export async function issueCircleTokensFromPassword(email, password, fetchFn) {
  try {
    const saltResponse = await fetchFn(ACCOUNT_SALT_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const saltObject = await saltResponse.json();
    if (isPendingDeletionAuthResponse(saltObject, saltResponse.status)) {
      return { ok: false, pendingDeletion: true, data: saltObject };
    }
    const salt = saltObject?.result?.[0]?.password_salt;
    if (saltObject?.code !== 200 || !salt) {
      console.warn("issueCircleTokensFromPassword: salt request failed", saltObject);
      return { ok: false, pendingDeletion: false, data: saltObject };
    }
    const hashedPassword = await hashPasswordWithSalt(password, salt);
    return fetchCircleAuthLogin(email, hashedPassword, fetchFn);
  } catch (e) {
    console.warn("issueCircleTokensFromPassword failed", e?.message || e);
    return { ok: false, pendingDeletion: false };
  }
}

/**
 * SmartLinks360 /auth/login (mints SmartLinks360 JWTs). Does not store tokens when account is pending deletion.
 * Response may be `{ encrypted_data }` — fetchFn should be fetchMiddleware so `.json()` decrypts.
 * @returns {Promise<CircleAuthResult>}
 */
export async function fetchCircleAuthLogin(email, hashedPassword, fetchFn) {
  try {
    const response = await fetchFn(AUTH_LOGIN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: hashedPassword }),
    });
    const data = await response.json();
    if (isPendingDeletionAuthResponse(data, response.status)) {
      return { ok: false, pendingDeletion: true, data };
    }
    // Prefer full response so nested phone identity + unread inbox fields are applied.
    const ok = await persistAuthTokens(data);
    if (!ok) {
      console.warn("Circle auth login did not return tokens", data);
    }
    return { ok, pendingDeletion: false, data };
  } catch (e) {
    console.warn("Circle auth login failed", e?.message || e);
    return { ok: false, pendingDeletion: false };
  }
}

/**
 * Exchange Google/Apple provider tokens for SmartLinks360 JWTs after Infinite Options social auth.
 * Google web uses id_token (JWT); native Google uses access_token; Apple uses id_token.
 * Response may be `{ encrypted_data }` — fetchFn should be fetchMiddleware so `.json()` decrypts.
 * @returns {Promise<CircleAuthResult>}
 */
export async function fetchCircleAuthSocial({ provider, idToken, accessToken }, fetchFn) {
  try {
    const body = { provider };
    if (idToken) body.id_token = idToken;
    if (accessToken) body.access_token = accessToken;
    const response = await fetchFn(AUTH_SOCIAL_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (isPendingDeletionAuthResponse(data, response.status)) {
      return { ok: false, pendingDeletion: true, data };
    }
    // Prefer full response so nested phone identity + unread inbox fields are applied.
    const ok = await persistAuthTokens(data);
    if (!ok) {
      console.warn("Circle auth social did not return tokens", data);
    }
    return { ok, pendingDeletion: false, data };
  } catch (e) {
    console.warn("Circle auth social failed", e?.message || e);
    return { ok: false, pendingDeletion: false };
  }
}

export function googleCircleAuthPayload(googleAuthToken, userInfo) {
  if (looksLikeJwt(googleAuthToken)) {
    return { provider: "google", idToken: googleAuthToken };
  }
  if (looksLikeJwt(userInfo?.idToken)) {
    return { provider: "google", idToken: userInfo.idToken };
  }
  return { provider: "google", accessToken: googleAuthToken };
}

export function appleCircleAuthPayload(idToken) {
  return { provider: "apple", idToken };
}

/**
 * User-facing message when Circle JWT mint/persist fails after provider login.
 * Decrypt failures usually mean EXPO_PUBLIC_ENCRYPTION_KEY is missing/mismatched in the build.
 */
export function circleAuthFailureMessage(data) {
  if (data?.decrypt_failed) {
    return (
      "Could not decrypt the login response. This app build is missing a matching " +
      "EXPO_PUBLIC_ENCRYPTION_KEY for the API stage (must match backend ENCRYPTION_KEY)."
    );
  }
  return "Sign-in could not establish a secure session. Please try again.";
}

/** True when Circle auth returned tokens (and is not a pending-deletion account). */
export function isCircleAuthOk(circleAuth) {
  return Boolean(circleAuth?.ok) && !circleAuth?.pendingDeletion;
}

let inFlightRefresh = null;

/**
 * POST /api/v1/auth/refresh with the refresh SmartLinks360 JWT (not the access token).
 * Uses raw fetch so httpMiddleware 401 retry cannot recurse.
 * Success bodies are encrypted by default — always unwrap `encrypted_data`.
 * Concurrent callers share one in-flight request.
 */
export async function refreshCircleTokens() {
  if (!inFlightRefresh) {
    inFlightRefresh = doRefreshCircleTokens().finally(() => {
      inFlightRefresh = null;
    });
  }
  return inFlightRefresh;
}

async function doRefreshCircleTokens() {
  const refreshToken = await AsyncStorage.getItem("refresh_token");
  if (!refreshToken) return false;

  try {
    const headers = {
      Authorization: `Bearer ${refreshToken}`,
      "Content-Type": "application/json",
    };
    // Match httpMiddleware: Encrypt Data Off → plaintext refresh body (Admin debug).
    if (!isPrivacyModeEnabled()) {
      const secret = resolvePostmanSecret();
      if (secret) headers["Postman-Secret"] = secret;
    }
    const res = await fetch(AUTH_REFRESH_ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    // Errors stay plaintext ({ message, code: 401 }); do not expect encrypted_data.
    if (!res.ok) return false;
    let data = await res.json();
    // Encrypted when Encrypt Data On; plaintext when Off + Postman-Secret.
    if (data && typeof data === "object" && data.encrypted_data) {
      const decrypted = decryptResponse(data);
      if (decrypted == null) {
        console.error(
          "[refreshCircleTokens] Decrypt failed — set EXPO_PUBLIC_ENCRYPTION_KEY to match backend ENCRYPTION_KEY, then restart Metro (-c).",
        );
        return false;
      }
      data = decrypted;
    }
    const tokens = unwrapAuthResult(data) || data;
    if (!tokens?.access_token) return false;
    // Prefer full response so unread inbox fields on result are applied.
    await persistAuthTokens(data);
    return true;
  } catch (e) {
    console.warn("refreshCircleTokens failed", e?.message || e);
    return false;
  }
}

/** Best-effort Circle logout; always proceeds even if the request fails. */
export async function logoutCircleSession(fetchFn) {
  // Must run while the access token is still stored; server drops this device's token.
  try {
    await require("./pushNotifications").unregisterPushTokenFromBackend();
  } catch (_) {}
  try {
    await fetchFn(AUTH_LOGOUT_ENDPOINT, { method: "POST" });
  } catch (e) {
    console.warn("Circle auth logout failed", e?.message || e);
  }
}

let handlingExpiry = false;

/**
 * Drop tokens immediately, then let App.js clear the rest of the session and reset navigation.
 * If there is already no access/refresh token, skip the full logout (avoid Home resets from
 * logged-out auth/me or Ably zombies) but still tear down any leftover Ably client.
 */
export async function handleAuthSessionExpired() {
  if (handlingExpiry) return;
  if (!(await hasCircleAuthTokens())) {
    try {
      const { resetSharedAblyClient } = require("./ablyClient");
      resetSharedAblyClient();
    } catch (_) {
      /* ignore */
    }
    return;
  }
  handlingExpiry = true;
  try {
    await AsyncStorage.multiRemove(["access_token", "refresh_token"]);
    if (onAuthSessionExpired) {
      await onAuthSessionExpired();
    }
  } catch (e) {
    console.warn("handleAuthSessionExpired failed", e?.message || e);
  } finally {
    handlingExpiry = false;
  }
}
