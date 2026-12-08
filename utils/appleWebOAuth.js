/**
 * Mobile web Apple Sign In cannot rely on expo-web-browser popup auth sessions:
 * Camera → Chrome often does a same-window redirect, which destroys the JS that
 * called openAuthSessionAsync and reports "cancelled" even when Apple succeeded.
 *
 * Flow: stash context in sessionStorage → full-page redirect to Apple → callback
 * lands on /auth/apple/callback?id_token=… → resume with stashed context.
 */

export const APPLE_WEB_OAUTH_PENDING_KEY = "ec_apple_oauth_pending_v1";
/** While set, ScanLanding must not auto-open ConnectWithMe (OAuth resume → Profile). */
export const APPLE_WEB_OAUTH_SUPPRESS_SCAN_AUTO_KEY = "ec_apple_oauth_suppress_scan_auto_v1";
/**
 * After QR Apple/Google auth succeeds we go to Profile. Keep ScanLanding from racing
 * back to ConnectWithMe once the short-lived suppress flag is cleared.
 */
export const QR_POST_AUTH_SKIP_CONNECT_KEY = "ec_qr_post_auth_skip_connect_v1";

function decodeJwtPayload(jwt) {
  if (!jwt || typeof jwt !== "string" || !jwt.includes(".")) return null;
  try {
    const part = jwt.split(".")[1];
    if (!part) return null;
    return JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
  } catch (e) {
    return null;
  }
}

export function isMobileWebBrowser() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);
}

export function setSuppressScanAutoConnect(active) {
  if (typeof sessionStorage === "undefined") return;
  try {
    if (active) sessionStorage.setItem(APPLE_WEB_OAUTH_SUPPRESS_SCAN_AUTO_KEY, "1");
    else sessionStorage.removeItem(APPLE_WEB_OAUTH_SUPPRESS_SCAN_AUTO_KEY);
  } catch (_) {
    /* ignore */
  }
}

export function shouldSuppressScanAutoConnect() {
  if (typeof sessionStorage === "undefined") return false;
  try {
    return sessionStorage.getItem(APPLE_WEB_OAUTH_SUPPRESS_SCAN_AUTO_KEY) === "1";
  } catch {
    return false;
  }
}

export function setQrPostAuthSkipConnect(active) {
  if (typeof sessionStorage === "undefined") return;
  try {
    if (active) sessionStorage.setItem(QR_POST_AUTH_SKIP_CONNECT_KEY, "1");
    else sessionStorage.removeItem(QR_POST_AUTH_SKIP_CONNECT_KEY);
  } catch (_) {
    /* ignore */
  }
}

export function shouldSkipScanAutoConnect() {
  if (typeof sessionStorage === "undefined") return shouldSuppressScanAutoConnect();
  try {
    return (
      sessionStorage.getItem(APPLE_WEB_OAUTH_SUPPRESS_SCAN_AUTO_KEY) === "1" ||
      sessionStorage.getItem(QR_POST_AUTH_SKIP_CONNECT_KEY) === "1"
    );
  } catch {
    return false;
  }
}

export function saveAppleWebOAuthPending(context = {}) {
  if (typeof sessionStorage === "undefined") return;
  const payload = {
    ...context,
    returnPath: context.returnPath || (typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/"),
    savedAt: Date.now(),
  };
  try {
    sessionStorage.setItem(APPLE_WEB_OAUTH_PENDING_KEY, JSON.stringify(payload));
    // Callback restores /scan/… before auth finishes — block ScanLanding’s guest/logged-in
    // auto-nav to ConnectWithMe so resume can go straight to Profile.
    setSuppressScanAutoConnect(true);
    if (payload.returnToScanLanding) setQrPostAuthSkipConnect(true);
  } catch (e) {
    console.warn("appleWebOAuth: failed to save pending context", e?.message || e);
  }
}

export function readAppleWebOAuthPending() {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(APPLE_WEB_OAUTH_PENDING_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function clearAppleWebOAuthPending() {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.removeItem(APPLE_WEB_OAUTH_PENDING_KEY);
  } catch (_) {
    /* ignore */
  }
}

export function isAppleWebCallbackPath(pathname = "") {
  const path = String(pathname || "").split("?")[0].replace(/\/+$/, "") || "/";
  return path === "/auth/apple/callback" || path.endsWith("/auth/apple/callback");
}

/**
 * Build userInfo for completeAppleAuthSession from Apple callback query params.
 * @returns {{ userInfo: object, pending: object } | { error: string } | null}
 *   null = not an Apple callback / nothing to do
 */
export function consumeAppleWebCallbackFromLocation() {
  if (typeof window === "undefined") return null;
  const { pathname, search } = window.location;
  if (!isAppleWebCallbackPath(pathname)) return null;

  const params = new URLSearchParams(search);
  const oidcError = params.get("error");
  const idToken = params.get("id_token");
  const code = params.get("code");
  const pending = readAppleWebOAuthPending();
  clearAppleWebOAuthPending();
  // Keep suppress until App.js finishes resume navigation (see setSuppressScanAutoConnect(false)).
  setSuppressScanAutoConnect(true);
  if (pending?.returnToScanLanding) setQrPostAuthSkipConnect(true);

  // Leave the ugly callback URL so refresh doesn't re-process tokens.
  const returnPath = pending?.returnPath || "/";
  try {
    window.history.replaceState({}, "", returnPath);
  } catch (_) {
    /* ignore */
  }

  if (oidcError) {
    return {
      error: params.get("error_description") || oidcError,
      pending,
    };
  }
  if (!idToken) {
    return {
      error: code
        ? "Apple returned a code but no id_token. Please try again."
        : "Apple Sign-In did not return credentials. Please try again.",
      pending,
    };
  }

  let sub = "apple_web";
  let email = null;
  const claims = decodeJwtPayload(idToken);
  if (claims?.sub) sub = claims.sub;
  if (claims?.email) email = claims.email;

  let firstName = "";
  let lastName = "";
  let name = "Apple User";
  const userRaw = params.get("user");
  if (userRaw) {
    try {
      const userObj = JSON.parse(userRaw);
      if (userObj.email) email = userObj.email;
      if (userObj.name?.firstName) firstName = userObj.name.firstName;
      if (userObj.name?.lastName) lastName = userObj.name.lastName;
      if (firstName || lastName) {
        name = [firstName, lastName].filter(Boolean).join(" ") || name;
      }
    } catch (_) {
      /* ignore */
    }
  }

  return {
    pending: pending || {},
    userInfo: {
      user: { id: sub, email: email || "Apple User", name },
      idToken,
      authorizationCode: code || null,
      firstName,
      lastName,
    },
  };
}
