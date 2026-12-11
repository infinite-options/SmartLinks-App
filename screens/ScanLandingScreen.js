import React, { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, ScrollView, Platform, Share, TextInput, Alert, Modal } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRoute, useNavigation, useFocusEffect } from "@react-navigation/native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import MiniCard from "../components/MiniCard";
import GoogleBrandedSignInButton from "../components/GoogleBrandedSignInButton";
import AppleSignIn from "../AppleSignIn";
import { CREATE_ACCOUNT_ENDPOINT, CREATE_ACCOUNT_TEMP_PASSWORD_ENDPOINT, UPDATE_EMAIL_PASSWORD_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import {
  circleAuthFailureMessage,
  isCircleAuthOk,
  issueCircleTokensFromPassword,
  persistAuthTokens,
} from "../utils/authSession";
import { refreshAllowCookies, reportScanPathCookieSuppress } from "../utils/cookieConsent";
import { clearSessionAsyncStorage } from "../utils/clearAppAsyncStorage";
import { isSoftDeletedRegisterConflict, reactivateNavParamsFromAuthPayload } from "../utils/deletedProfile";
import { finishSignupAfterReferral } from "../utils/finishSignupAfterReferral";
import { fetchPublicProfileCard } from "../utils/fetchPublicProfileCard";
import { goToNetworkForScanConnect } from "../utils/goToNetworkForScanConnect";
import { clearUserProfileCacheStorage } from "../utils/sessionProfile";
import { markTempPasswordGracePeriod } from "../utils/tempPasswordGrace";
import { isValidEmail } from "../utils/emailValidation";
import { captureEphemeralSignupKeys, restoreEphemeralSignupKeys } from "../utils/pendingScanConnection";
import { fetchProfileByPersonalUrl, looksLikeProfileUid, normalizePersonalUrl } from "../utils/profilePersonalUrl";
import {
  shouldSuppressScanAutoConnect,
  setSuppressScanAutoConnect,
  shouldSkipScanAutoConnect,
  setQrPostAuthSkipConnect,
} from "../utils/appleWebOAuth";
import { flushPendingScanConnectionAfterAuth, loadPendingScanConnection } from "../utils/pendingScanConnection";
import versionData from "../version.json";

const OAUTH_TIMEOUT_MS = 30000;
const CREATE_ACCOUNT_TIMEOUT_MS = 30000;

function withTimeout(promise, ms, message) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

async function fetchWithTimeout(url, options = {}, ms = CREATE_ACCOUNT_TIMEOUT_MS) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller?.signal });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error("Request timed out. Please try again or set a password.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function escapeVCardValue(value) {
  if (!value) return "";
  return String(value).replace(/\\/g, "\\\\").replace(/,/g, "\\,").replace(/;/g, "\\;").replace(/\n/g, "\\n");
}

function buildVCard(data) {
  const lines = ["BEGIN:VCARD", "VERSION:3.0"];
  const fullName = `${data.firstName} ${data.lastName}`.trim();
  if (fullName) {
    lines.push(`FN:${fullName}`);
    lines.push(`N:${data.lastName || ""};${data.firstName || ""};;;`);
  }
  if (data.tagLine) {
    lines.push(`ORG:${escapeVCardValue(data.tagLine)}`);
  }
  if (data.city || data.state) {
    lines.push(`ADR;TYPE=home:;;${data.city || ""};${data.state || ""};;;`);
  }
  if (data.email) {
    lines.push(`EMAIL:${data.email}`);
  }
  if (data.phoneNumber) {
    const phone = String(data.phoneNumber).replace(/\D/g, "");
    if (phone) lines.push(`TEL:${phone}`);
  }
  if (data.profile_uid) {
    lines.push(`NOTE:SmartLinks360 profile: ${data.profile_uid}`);
  }
  if (data.user_uid) {
    lines.push(`NOTE:User ID: ${data.user_uid}`);
  }
  if (data.profileImage) {
    lines.push(`PHOTO;TYPE=URL:${data.profileImage}`);
  }
  lines.push("END:VCARD");
  return lines.join("\n");
}

/**
 * Path segment from /scan/:key — either a vanity slug (`pmarathay`) or legacy profile_uid (`110-000288`).
 */
function resolveScanTargetFromRoute(route) {
  const fromParams = route?.params?.profile_uid;
  if (fromParams) {
    try {
      return decodeURIComponent(String(fromParams).trim());
    } catch {
      return String(fromParams).trim();
    }
  }
  if (Platform.OS === "web" && typeof window !== "undefined") {
    const seg = window.location.pathname.split("/scan/")[1];
    if (seg) {
      const raw = seg.split("/")[0]?.split("?")[0]?.trim() || "";
      if (!raw) return null;
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

/** Params for Login / SignUp when continuing from a scan link (QR owner's profile_uid). */
export function scanLandingAuthParams(profileUid) {
  return {
    returnToScanLanding: true,
    profile_uid: profileUid,
    referralProfileUid: profileUid,
  };
}

function buildVersionLabel() {
  const pm = versionData?.pm_version || "";
  const storeVersion = versionData?.version || "";
  const lastChange = versionData?.last_change || "";
  return `PM ${pm} Version ${storeVersion} - Last Change: ${lastChange}`;
}

export default function ScanLandingScreen({ onGoogleSignUp, onAppleSignUp, googleSignInReady = true }) {
  const route = useRoute();
  const navigation = useNavigation();
  const scanTarget = resolveScanTargetFromRoute(route);

  const [profileUid, setProfileUid] = useState(() => (looksLikeProfileUid(scanTarget) ? String(scanTarget).trim() : null));
  const [resolvingTarget, setResolvingTarget] = useState(() => Boolean(scanTarget) && !looksLikeProfileUid(scanTarget));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [profileData, setProfileData] = useState(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [redirecting, setRedirecting] = useState(false);
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const [authBusy, setAuthBusy] = useState(null); // 'google' | 'apple' | 'email' | null
  const [showPasswordFallbackModal, setShowPasswordFallbackModal] = useState(false);
  const [pendingTempSignupUserUid, setPendingTempSignupUserUid] = useState(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [isConfirmPasswordVisible, setIsConfirmPasswordVisible] = useState(false);
  const [passwordFallbackError, setPasswordFallbackError] = useState("");
  const [submittingPassword, setSubmittingPassword] = useState(false);
  const [emailFallbackHint, setEmailFallbackHint] = useState("");
  const [scrollViewportH, setScrollViewportH] = useState(0);
  /** Guest QR: notes saved in this session (Add to Network → back here). Not inferred from stale drafts. */
  const [notesCommitted, setNotesCommitted] = useState(false);
  /**
   * Guest QR: public profile card could not load (e.g. 401 after JWT-only userprofileinfo).
   * Still show Google / Apple / email so the scan link is not a blank white card.
   */
  const [profileUnavailable, setProfileUnavailable] = useState(false);
  /** True while auto-navigating guest → ConnectWithMe (short-lived spinner, not permanent). */
  const [openingConnect, setOpeningConnect] = useState(false);
  /** React state so clearing sessionStorage suppress re-renders (sessionStorage alone does not). */
  const [oauthResumeBusy, setOauthResumeBusy] = useState(() => shouldSuppressScanAutoConnect());
  const redirectStartedRef = useRef(false);
  const guestConnectNavStartedRef = useRef(false);
  const emailInputRef = useRef(null);
  const oauthWatchdogRef = useRef(null);
  const appleAuthInFlightRef = useRef(false);
  const fallbackPromptedRef = useRef(false);
  const oauthAbandonedRef = useRef(false);

  // Resolve /scan/pmarathay → profile_uid via vanity lookup; legacy /scan/110-… stays as-is.
  useEffect(() => {
    const target = String(scanTarget || "").trim();
    if (!target) {
      setProfileUid(null);
      setResolvingTarget(false);
      setError("Invalid or missing link.");
      return;
    }
    if (looksLikeProfileUid(target)) {
      setProfileUid(target);
      setResolvingTarget(false);
      return;
    }

    const slug = normalizePersonalUrl(target);
    let cancelled = false;
    setResolvingTarget(true);
    setProfileUid(null);
    setProfileUnavailable(false);
    setError(null);

    (async () => {
      try {
        const { profileUid: resolvedUid } = await fetchProfileByPersonalUrl(slug);
        if (cancelled) return;
        setProfileUid(resolvedUid);
      } catch (e) {
        if (cancelled) return;
        console.warn("ScanLanding - vanity scan resolve failed:", e?.message || e);
        setProfileUid(null);
        setProfileUnavailable(true);
        setError(e?.message || "Could not load this connection link. You can still join with Google, Apple, or email below.");
      } finally {
        if (!cancelled) setResolvingTarget(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [scanTarget]);

  const loadProfile = useCallback(async () => {
    if (!profileUid) {
      setError("Invalid or missing link.");
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const card = await fetchPublicProfileCard(profileUid);
      setProfileData(card);
    } catch (e) {
      setError(e.message || "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }, [profileUid]);

  // Auth step (after notes) needs the MiniCard — load then. Guest handoff skips this wait.
  useEffect(() => {
    if (resolvingTarget) return;
    if (!profileUid) {
      if (!profileUnavailable) setError("Invalid or missing link.");
      setLoading(false);
      setProfileData(null);
      return;
    }
    if (!notesCommitted) {
      setLoading(false);
      // Warm ConnectWithMe cache without blocking navigation.
      void fetchPublicProfileCard(profileUid).catch(() => {});
      return;
    }
    loadProfile();
  }, [profileUid, notesCommitted, loadProfile, resolvingTarget, profileUnavailable]);

  const checkSession = useCallback(async () => {
    setCheckingSession(true);
    try {
      const uid = await AsyncStorage.getItem("profile_uid");
      setIsLoggedIn(!!uid);
    } catch {
      setIsLoggedIn(false);
    } finally {
      setCheckingSession(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      // Allow guest auto-open again when returning (e.g. back from ConnectWithMe without saving).
      guestConnectNavStartedRef.current = false;
      setOpeningConnect(false);
      reportScanPathCookieSuppress(true);
      checkSession();
      return () => reportScanPathCookieSuppress(false);
    }, [checkSession]),
  );

  const prevProfileUidRef = useRef(null);
  // New QR target: start at connection details again.
  useEffect(() => {
    setNotesCommitted(false);
    setProfileUnavailable(false);
    setError(null);
    guestConnectNavStartedRef.current = false;
    setOpeningConnect(false);
    redirectStartedRef.current = false;
    // Only clear post-auth skip when switching to a *different* scan target (not first mount /
    // OAuth return to the same /scan/… URL — that would re-open ConnectWithMe).
    const prev = prevProfileUidRef.current;
    if (prev && profileUid && prev !== profileUid) {
      setQrPostAuthSkipConnect(false);
    }
    prevProfileUidRef.current = profileUid || null;
  }, [profileUid]);

  // Returning from Connect With Me (Add to Network) → show Google / Apple / email.
  useEffect(() => {
    if (route.params?.notesCommitted) {
      setNotesCommitted(true);
      setOpeningConnect(false);
      guestConnectNavStartedRef.current = false;
      navigation.setParams({ notesCommitted: undefined });
    }
  }, [route.params?.notesCommitted, navigation]);

  // ConnectWithMe could not load the public card (401 / network) — stay here with auth UI.
  useEffect(() => {
    if (!route.params?.profileLoadFailed) return;
    setProfileUnavailable(true);
    setOpeningConnect(false);
    guestConnectNavStartedRef.current = false;
    setError("Could not load this connection link. You can still join with Google, Apple, or email below.");
    navigation.setParams({ profileLoadFailed: undefined });
  }, [route.params?.profileLoadFailed, navigation]);

  // Keep oauthResumeBusy in sync when App.js clears the suppress flag after Apple resume.
  useEffect(() => {
    if (!oauthResumeBusy) return undefined;
    const poll = setInterval(() => {
      if (!shouldSuppressScanAutoConnect()) setOauthResumeBusy(false);
    }, 200);
    // Safety: never leave the scan link stuck on "Finishing sign-in…" forever.
    const timeout = setTimeout(() => {
      setSuppressScanAutoConnect(false);
      setOauthResumeBusy(false);
    }, 45000);
    return () => {
      clearInterval(poll);
      clearTimeout(timeout);
    };
  }, [oauthResumeBusy]);

  // Guest scan: open Connect With Me after confirming the public profile card is reachable.
  // Do not pass profileData through navigation — on web it serializes as "[object Object]" and breaks linking.
  useEffect(() => {
    if (resolvingTarget || checkingSession || isLoggedIn || notesCommitted || redirecting || profileUnavailable) return;
    if (!profileUid || error) return;
    // Mobile Apple OAuth / post-auth Profile path — never race open ConnectWithMe.
    if (oauthResumeBusy || shouldSkipScanAutoConnect()) return;
    if (guestConnectNavStartedRef.current) return;

    guestConnectNavStartedRef.current = true;
    setOpeningConnect(true);
    let cancelled = false;

    (async () => {
      try {
        // JWT-only userprofileinfo returns 401 for incognito guests — detect before navigating
        // so we do not bounce ConnectWithMe → blank ScanLanding.
        await fetchPublicProfileCard(profileUid);
        if (cancelled) return;
        navigation.navigate("ConnectWithMe", {
          profileUid,
          mode: "guest",
        });
      } catch (e) {
        if (cancelled) return;
        console.warn("ScanLanding - public profile unavailable for guest connect:", e?.message || e);
        setOpeningConnect(false);
        setProfileUnavailable(true);
        setError("Could not load this connection link. You can still join with Google, Apple, or email below.");
        guestConnectNavStartedRef.current = false;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [resolvingTarget, checkingSession, isLoggedIn, notesCommitted, redirecting, profileUnavailable, profileUid, error, navigation, oauthResumeBusy]);

  const clearAndRestoreEphemeralKeys = useCallback(async (referralUidOverride) => {
    const ephemeral = await captureEphemeralSignupKeys();
    await AsyncStorage.clear();
    refreshAllowCookies();
    await restoreEphemeralSignupKeys(ephemeral, referralUidOverride || ephemeral.referralUid);
  }, []);

  const redirectToNetwork = useCallback(async () => {
    if (!profileUid || redirectStartedRef.current) return;
    if (shouldSkipScanAutoConnect()) return;
    const myUid = await AsyncStorage.getItem("profile_uid");
    if (!myUid) {
      setRedirecting(false);
      return;
    }

    redirectStartedRef.current = true;
    setRedirecting(true);

    try {
      // Notes already drafted on Join Network — flush and open Profile (skip ConnectWithMe).
      const draft = await loadPendingScanConnection();
      const hasDraftForTarget =
        draft?.relatedProfileUid && String(draft.relatedProfileUid) === String(profileUid);
      if (hasDraftForTarget || notesCommitted) {
        const flushResult = await flushPendingScanConnectionAfterAuth({
          scannerIsNewSignup: false,
          relatedProfileUid: profileUid,
        });
        const profileParams = {
          profile_uid: flushResult.relatedProfileUid || profileUid,
          ...(flushResult.flushed
            ? {
                connectionSaved: true,
                ...(flushResult.circleUid ? { circleUid: flushResult.circleUid } : {}),
              }
            : {}),
        };
        if (typeof navigation.replace === "function") navigation.replace("Profile", profileParams);
        else navigation.navigate("Profile", profileParams);
        setRedirecting(false);
        return;
      }

      // Already logged in, no draft yet: open Connect With Me and notify the QR owner.
      const navResult = await goToNetworkForScanConnect(navigation, profileUid);
      if (!navResult?.ok) {
        redirectStartedRef.current = false;
        setRedirecting(false);
      } else {
        setRedirecting(false);
      }
    } catch (e) {
      console.warn("ScanLandingScreen - redirectToNetwork failed:", e?.message || e);
      redirectStartedRef.current = false;
      setRedirecting(false);
    }
  }, [profileUid, navigation, notesCommitted]);

  // Already logged in, or returning after login/signup (openConnectModal)
  useEffect(() => {
    if (!profileUid || checkingSession || redirectStartedRef.current) return;
    // OAuth resume owns navigation (Profile after flush) — do not race to ConnectWithMe.
    if (oauthResumeBusy || shouldSkipScanAutoConnect()) return;

    const shouldRedirect = isLoggedIn || route.params?.openConnectModal === true;
    if (!shouldRedirect) return;

    if (route.params?.openConnectModal === true && !isLoggedIn) {
      let cancelled = false;
      let tries = 0;
      const poll = setInterval(async () => {
        if (cancelled) return;
        const myUid = await AsyncStorage.getItem("profile_uid");
        if (myUid) {
          clearInterval(poll);
          setIsLoggedIn(true);
          redirectToNetwork();
          navigation.setParams({ openConnectModal: undefined });
        } else if (++tries > 24) {
          clearInterval(poll);
        }
      }, 500);
      return () => {
        cancelled = true;
        clearInterval(poll);
      };
    }

    if (isLoggedIn) {
      redirectToNetwork();
    }
  }, [profileUid, checkingSession, isLoggedIn, route.params?.openConnectModal, redirectToNetwork, navigation, oauthResumeBusy]);

  const authParams = useMemo(() => (profileUid ? scanLandingAuthParams(profileUid) : {}), [profileUid]);

  // Persist QR owner as referrer as soon as the scan link is opened (survives OAuth storage wipes if restored).
  useEffect(() => {
    if (!profileUid) return;
    AsyncStorage.setItem("referral_uid", profileUid).catch(() => {});
  }, [profileUid]);

  const persistReferral = useCallback(() => {
    if (profileUid) {
      AsyncStorage.setItem("referral_uid", profileUid).catch(() => {});
    }
  }, [profileUid]);

  const goToLogin = useCallback(() => {
    persistReferral();
    navigation.navigate("Login", authParams);
  }, [navigation, authParams, persistReferral]);

  const clearOauthWatchdog = useCallback(() => {
    if (oauthWatchdogRef.current) {
      clearTimeout(oauthWatchdogRef.current);
      oauthWatchdogRef.current = null;
    }
  }, []);

  useEffect(() => () => clearOauthWatchdog(), [clearOauthWatchdog]);

  const promptEmailFallback = useCallback(
    (message) => {
      clearOauthWatchdog();
      setAuthBusy(null);
      appleAuthInFlightRef.current = false;
      oauthAbandonedRef.current = true;
      if (fallbackPromptedRef.current) return;
      fallbackPromptedRef.current = true;
      const hint = message || "Google or Apple didn’t finish in time. Enter your email below to continue.";
      setEmailFallbackHint(hint);
      setTimeout(() => emailInputRef.current?.focus?.(), 100);
    },
    [clearOauthWatchdog],
  );

  const openPasswordFallbackModal = useCallback((userUid) => {
    setPendingTempSignupUserUid(userUid ? String(userUid) : null);
    setPassword("");
    setConfirmPassword("");
    setPasswordFallbackError("");
    setIsPasswordVisible(false);
    setIsConfirmPasswordVisible(false);
    setShowPasswordFallbackModal(true);
  }, []);

  const finishAfterPasswordSet = useCallback(
    async (userUid, trimmed, preservedReferralUid, passwordValue) => {
      await AsyncStorage.setItem("user_uid", String(userUid));
      await AsyncStorage.setItem("user_email_id", trimmed);
      if (preservedReferralUid) {
        await AsyncStorage.setItem("referral_uid", preservedReferralUid);
      }

      const circleAuth = await issueCircleTokensFromPassword(trimmed, passwordValue, fetch);
      if (circleAuth?.pendingDeletion) {
        setShowPasswordFallbackModal(false);
        await clearSessionAsyncStorage();
        await clearUserProfileCacheStorage();
        navigation.navigate("Reactivate", reactivateNavParamsFromAuthPayload(circleAuth.data || {}, { email: trimmed, password: passwordValue }));
        return;
      }
      if (!isCircleAuthOk(circleAuth)) {
        setPasswordFallbackError(circleAuthFailureMessage(circleAuth?.data));
        return;
      }

      setShowPasswordFallbackModal(false);
      setPendingTempSignupUserUid(null);
      await finishSignupAfterReferral(navigation, {
        referralUid: preservedReferralUid,
        routeParams: { ...authParams, referralProfileUid: preservedReferralUid },
        userUid: String(userUid),
        email: trimmed,
      });
    },
    [authParams, navigation],
  );

  const handlePasswordFallbackSubmit = useCallback(async () => {
    setPasswordFallbackError("");
    if (password.length < 6) {
      setPasswordFallbackError("Password must be at least 6 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setPasswordFallbackError("Passwords do not match.");
      return;
    }

    setSubmittingPassword(true);
    try {
      const trimmed = email.trim();
      if (!isValidEmail(trimmed)) {
        setPasswordFallbackError("Enter a valid email address first.");
        return;
      }
      const preservedReferralUid = String(profileUid || authParams.referralProfileUid || (await AsyncStorage.getItem("referral_uid")) || "").trim() || null;

      if (pendingTempSignupUserUid) {
        const userUid = String(pendingTempSignupUserUid);
        const updateResponse = await fetch(UPDATE_EMAIL_PASSWORD_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: trimmed,
            user_uid: userUid,
            password,
          }),
        });
        const updateData = await updateResponse.json().catch(() => ({}));
        const updated =
          updateResponse.ok &&
          String(updateData.message || "")
            .toLowerCase()
            .includes("updated successfully");
        if (!updated && updateResponse.status >= 400) {
          setPasswordFallbackError(updateData.message || "Could not save password. Please try again.");
          return;
        }
        await finishAfterPasswordSet(userUid, trimmed, preservedReferralUid, password);
        return;
      }

      // No user_uid yet (create-account timed out / never returned) → create with password.
      const createAccountResponse = await fetch(CREATE_ACCOUNT_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed, password }),
      });
      const createAccountData = await createAccountResponse.json().catch(() => ({}));
      if (isSoftDeletedRegisterConflict(createAccountData, createAccountResponse.status)) {
        setShowPasswordFallbackModal(false);
        navigation.navigate("Reactivate", reactivateNavParamsFromAuthPayload(createAccountData, { email: trimmed, password }));
        return;
      }
      if (createAccountData.message === "User already exists") {
        setPasswordFallbackError("User already exists. Please log in instead.");
        return;
      }
      if (!(createAccountData.code === 281 && createAccountData.user_uid)) {
        setPasswordFallbackError(createAccountData.message || "Failed to create account.");
        return;
      }
      await clearAndRestoreEphemeralKeys(preservedReferralUid);
      await finishAfterPasswordSet(createAccountData.user_uid, trimmed, preservedReferralUid, password);
    } catch (err) {
      console.error("ScanLanding - password fallback failed:", err);
      setPasswordFallbackError(err?.message || "Something went wrong. Please try again.");
    } finally {
      setSubmittingPassword(false);
    }
  }, [password, confirmPassword, pendingTempSignupUserUid, email, profileUid, authParams, navigation, finishAfterPasswordSet, clearAndRestoreEphemeralKeys]);

  /** Email-only signup on this page: temp password email + stub profile → Connect + reverse-contact notify. */
  const handleEmailContinue = useCallback(async () => {
    const trimmed = email.trim();
    if (!isValidEmail(trimmed)) {
      setEmailError("Enter a valid email address.");
      return;
    }
    if (authBusy) return;

    setEmailError("");
    setEmailFallbackHint("");
    setAuthBusy("email");
    persistReferral();

    const preservedReferralUid = String(profileUid || authParams.referralProfileUid || (await AsyncStorage.getItem("referral_uid")) || "").trim() || null;

    try {
      let createAccountResponse;
      let createAccountData = {};
      try {
        createAccountResponse = await fetchWithTimeout(
          CREATE_ACCOUNT_TEMP_PASSWORD_ENDPOINT,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: trimmed }),
          },
          CREATE_ACCOUNT_TIMEOUT_MS,
        );
        createAccountData = await createAccountResponse.json().catch(() => ({}));
      } catch (endpointErr) {
        console.warn("ScanLanding - temp-password signup unavailable/timeout:", endpointErr);
        // Timed out or network failure after possible create — ask user to set a password.
        openPasswordFallbackModal(null);
        Alert.alert("Continue with a password", "We couldn’t confirm a temporary password email in time. Please set a password to finish signing up.");
        return;
      }

      console.log("ScanLanding - Temp password signup response:", createAccountResponse?.status, createAccountData);

      if (createAccountResponse.status === 404 || createAccountResponse.status === 501) {
        openPasswordFallbackModal(null);
        return;
      }

      if (isSoftDeletedRegisterConflict(createAccountData, createAccountResponse.status)) {
        navigation.navigate("Reactivate", reactivateNavParamsFromAuthPayload(createAccountData, { email: trimmed, password: "" }));
        return;
      }

      if (createAccountData.message === "User already exists") {
        setEmailError("User already exists — please Log in");
        return;
      }

      if (createAccountData.code === 281 && createAccountData.user_uid) {
        await clearAndRestoreEphemeralKeys(preservedReferralUid);
        await AsyncStorage.setItem("user_uid", String(createAccountData.user_uid));
        await AsyncStorage.setItem("user_email_id", trimmed);
        if (preservedReferralUid) {
          await AsyncStorage.setItem("referral_uid", preservedReferralUid);
        }

        await persistAuthTokens(createAccountData);
        if (!createAccountData.access_token && !createAccountData.refresh_token) {
          const nested = createAccountData.result || createAccountData.data;
          if (nested) await persistAuthTokens(nested);
        }

        if (createAccountData.email_sent === false) {
          openPasswordFallbackModal(createAccountData.user_uid);
          return;
        }

        await markTempPasswordGracePeriod();
        await finishSignupAfterReferral(navigation, {
          referralUid: preservedReferralUid,
          routeParams: { ...authParams, referralProfileUid: preservedReferralUid },
          userUid: String(createAccountData.user_uid),
          email: trimmed,
        });
        return;
      }

      if (!createAccountResponse.ok) {
        openPasswordFallbackModal(createAccountData.user_uid ? String(createAccountData.user_uid) : null);
        return;
      }

      throw new Error(createAccountData.message || "Failed to create account");
    } catch (err) {
      console.error("ScanLanding - email signup failed:", err);
      openPasswordFallbackModal(null);
    } finally {
      setAuthBusy(null);
    }
  }, [email, authBusy, persistReferral, profileUid, authParams, navigation, openPasswordFallbackModal, clearAndRestoreEphemeralKeys]);

  const handleGoogleSignUp = useCallback(async () => {
    if (authBusy || !onGoogleSignUp || !googleSignInReady) return;
    persistReferral();
    fallbackPromptedRef.current = false;
    setEmailFallbackHint("");
    setAuthBusy("google");
    clearOauthWatchdog();
    oauthAbandonedRef.current = false;
    try {
      await withTimeout(Promise.resolve(onGoogleSignUp(authParams)), OAUTH_TIMEOUT_MS, "Google Sign-Up timed out. Enter your email below to continue.");
      if (oauthAbandonedRef.current) return;
    } catch (err) {
      console.warn("ScanLanding - Google signup failed/timeout:", err);
      promptEmailFallback(err?.message || "Google Sign-Up didn’t finish. Enter your email below to continue.");
      return;
    } finally {
      clearOauthWatchdog();
      setAuthBusy(null);
    }
  }, [authBusy, onGoogleSignUp, googleSignInReady, authParams, persistReferral, clearOauthWatchdog, promptEmailFallback]);

  const handleAppleAuthStart = useCallback(() => {
    if (authBusy) return;
    persistReferral();
    fallbackPromptedRef.current = false;
    setEmailFallbackHint("");
    appleAuthInFlightRef.current = true;
    oauthAbandonedRef.current = false;
    setAuthBusy("apple");
    clearOauthWatchdog();
    oauthWatchdogRef.current = setTimeout(() => {
      if (!appleAuthInFlightRef.current) return;
      promptEmailFallback("Apple Sign-Up timed out. Enter your email below to continue.");
    }, OAUTH_TIMEOUT_MS);
  }, [authBusy, persistReferral, clearOauthWatchdog, promptEmailFallback]);

  const handleAppleSignUp = useCallback(
    async (userInfo) => {
      if (oauthAbandonedRef.current) return;
      try {
        if (!onAppleSignUp) return;
        // Pass resolved profile_uid (not the vanity slug from the URL) into App auth handlers.
        await withTimeout(
          Promise.resolve(onAppleSignUp(userInfo, authParams)),
          OAUTH_TIMEOUT_MS,
          "Apple Sign-Up timed out. Enter your email below to continue.",
        );
      } catch (err) {
        console.warn("ScanLanding - Apple signup failed/timeout:", err);
        promptEmailFallback(err?.message || "Apple Sign-Up didn’t finish. Enter your email below to continue.");
        throw err;
      }
    },
    [onAppleSignUp, authParams, promptEmailFallback],
  );

  const handleAppleAuthEnd = useCallback(
    (result) => {
      appleAuthInFlightRef.current = false;
      clearOauthWatchdog();
      setAuthBusy(null);
      if (result?.status === "cancelled") {
        // Often a browser auth-session dismiss, not a failed Apple password — keep soft + email path.
        promptEmailFallback("Apple Sign-Up didn’t finish. Enter your email below to continue, or try again.");
      } else if (result?.status === "error") {
        promptEmailFallback("Apple Sign-Up failed. Enter your email below to continue, or try again.");
      }
    },
    [clearOauthWatchdog, promptEmailFallback],
  );

  const handleAppleError = useCallback(
    (message) => {
      // Keep errors on this screen (email fallback) — do not escalate to App-level setError.
      promptEmailFallback(typeof message === "string" && message ? message : "Apple Sign-Up failed. Enter your email below to continue.");
    },
    [promptEmailFallback],
  );

  const downloadVCard = useCallback(() => {
    if (!profileData) return;
    const vcard = buildVCard(profileData);
    const safeName = `${profileData.firstName}-${profileData.lastName}`.replace(/\s+/g, "-").replace(/[^a-zA-Z0-9-_]/g, "") || "smartlinks360-contact";
    const filename = `${safeName}.vcf`;

    if (Platform.OS === "web" && typeof document !== "undefined") {
      const blob = new Blob([vcard], { type: "text/vcard;charset=utf-8" });
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(href);
      return;
    }

    Share.share({
      message: vcard,
      title: `${profileData.firstName} ${profileData.lastName}`.trim() || "Contact",
    }).catch(() => {});
  }, [profileData]);

  const showGuestActions = !resolvingTarget && !checkingSession && !isLoggedIn && !redirecting;
  // Auth UI after notes, or when the public profile card cannot load (avoid blank white card).
  const showGuestAuthStep = showGuestActions && (notesCommitted || profileUnavailable);
  // Short-lived handoff only — do not treat every logged-in visit as forever-"redirecting"
  // (that left a permanent spinner when navigate failed / self-QR alert).
  const showRedirecting = redirecting || openingConnect || resolvingTarget;
  const versionLabel = buildVersionLabel();

  // Web only (QR camera → Safari/Chrome): pin #root to the visible viewport so the
  // under-root yellow/white strip is covered. Restored when leaving this screen.
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "web" || typeof document === "undefined") return undefined;

      const root = document.getElementById("root");
      const html = document.documentElement;
      const body = document.body;
      if (!root || !html || !body) return undefined;

      window.__EC_SCAN_LANDING_VIEWPORT_FILL__ = true;

      const prev = {
        htmlClass: html.className,
        htmlBg: html.style.backgroundColor,
        htmlHeight: html.style.height,
        htmlMinHeight: html.style.minHeight,
        bodyBg: body.style.backgroundColor,
        bodyHeight: body.style.height,
        bodyMinHeight: body.style.minHeight,
        bodyOverflow: body.style.overflow,
        rootCssText: root.style.cssText,
      };

      const styleEl = document.createElement("style");
      styleEl.setAttribute("data-ec-scan-landing-fill", "1");
      styleEl.textContent = `
        html.ec-scan-landing,
        html.ec-scan-landing body {
          height: 100% !important;
          min-height: 100% !important;
          min-height: 100dvh !important;
          min-height: -webkit-fill-available !important;
          background-color: #ECEEF5 !important;
          overflow: hidden !important;
        }
        html.ec-scan-landing #root {
          position: fixed !important;
          top: 0 !important;
          left: 0 !important;
          right: 0 !important;
          bottom: 0 !important;
          width: 100% !important;
          height: 100% !important;
          min-height: 100% !important;
          min-height: 100dvh !important;
          min-height: -webkit-fill-available !important;
          max-height: none !important;
          overflow: hidden !important;
          background-color: #ECEEF5 !important;
        }
      `;
      document.head.appendChild(styleEl);
      html.classList.add("ec-scan-landing");

      const fill = () => {
        // Also set inline sizes from the largest available metric (camera handoff settles late).
        const vv = window.visualViewport;
        const vvBottom = vv ? Math.round(vv.height + (vv.offsetTop || 0)) : 0;
        const h = Math.max(1, Math.round(vv?.height || 0), Math.round(window.innerHeight || 0), Math.round(html.clientHeight || 0), vvBottom);
        const px = `${h}px`;
        html.style.height = px;
        html.style.minHeight = px;
        body.style.height = px;
        body.style.minHeight = px;
        root.style.height = px;
        root.style.minHeight = px;
        root.style.top = "0px";
        root.style.bottom = "0px";
      };

      fill();
      window.visualViewport?.addEventListener?.("resize", fill);
      window.visualViewport?.addEventListener?.("scroll", fill);
      window.addEventListener("resize", fill);
      window.addEventListener("orientationchange", fill);
      const timers = [50, 200, 500, 1000, 2000, 3000].map((ms) => setTimeout(fill, ms));

      return () => {
        window.__EC_SCAN_LANDING_VIEWPORT_FILL__ = false;
        window.visualViewport?.removeEventListener?.("resize", fill);
        window.visualViewport?.removeEventListener?.("scroll", fill);
        window.removeEventListener("resize", fill);
        window.removeEventListener("orientationchange", fill);
        timers.forEach(clearTimeout);
        styleEl.remove();
        html.classList.remove("ec-scan-landing");
        html.style.backgroundColor = prev.htmlBg;
        html.style.height = prev.htmlHeight;
        html.style.minHeight = prev.htmlMinHeight;
        body.style.backgroundColor = prev.bodyBg;
        body.style.height = prev.bodyHeight;
        body.style.minHeight = prev.bodyMinHeight;
        body.style.overflow = prev.bodyOverflow;
        root.style.cssText = prev.rootCssText;
      };
    }, []),
  );

  // Scroll content padding (keep in sync with styles.scroll)
  const SCROLL_PAD_TOP = 56;
  const SCROLL_PAD_BOTTOM = 24;
  // RN-web ScrollView often ignores flexGrow for children; minHeight fills short viewports.
  // When content is taller than the viewport, the panel grows past minHeight and ScrollView scrolls.
  const panelMinHeight = scrollViewportH > 0 ? Math.max(0, scrollViewportH - SCROLL_PAD_TOP - SCROLL_PAD_BOTTOM) : undefined;

  // Apple mobile OAuth restores /scan/… before Profile nav — avoid flashing "Connect With Me".
  if (oauthResumeBusy) {
    return (
      <SafeAreaView style={styles.safe} edges={["top", "left", "right", "bottom"]}>
        <View style={[styles.body, styles.oauthResumeWrap]}>
          <ActivityIndicator size='large' color='#2434C2' />
          <Text style={styles.muted}>Finishing sign-in…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right", "bottom"]}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[styles.scroll, scrollViewportH > 0 && { minHeight: scrollViewportH }]}
        keyboardShouldPersistTaps='handled'
        showsVerticalScrollIndicator
        bounces
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h > 0 && h !== scrollViewportH) setScrollViewportH(h);
        }}
      >
        <View style={[styles.panel, panelMinHeight ? { minHeight: panelMinHeight } : null]}>
          <View style={styles.body}>
            <Text style={styles.headline}>{showGuestAuthStep ? "Connect on SmartLinks360" : "Connect With Me"}</Text>
            <Text style={styles.sub}>
              {showRedirecting && !showGuestAuthStep
                ? notesCommitted
                  ? "Taking you to your network…"
                  : "Opening connection details…"
                : "You are only one click from joining the most trusted network on the planet. Join with Google or Apple, or enter your email."}
            </Text>

            {(loading || (showRedirecting && !showGuestAuthStep)) && (
              <View style={styles.centerRow}>
                <ActivityIndicator size='large' color='#2434C2' />
                <Text style={styles.muted}>
                  {resolvingTarget
                    ? "Loading link…"
                    : loading
                      ? "Loading profile…"
                      : notesCommitted
                        ? "Opening connect…"
                        : "Opening connection details…"}
                </Text>
              </View>
            )}

            {!loading && error && !showGuestAuthStep && <Text style={styles.error}>{error}</Text>}

            {!loading && showGuestAuthStep && (
              <>
                {!!error && <Text style={styles.error}>{error}</Text>}
                {!!profileData && (
                  <View style={styles.cardWrap}>
                    <MiniCard user={profileData} />
                  </View>
                )}

                <View style={styles.socialContainer}>
                  <GoogleBrandedSignInButton
                    mode='signUp'
                    onPress={handleGoogleSignUp}
                    disabled={!!authBusy || !googleSignInReady}
                    signingIn={authBusy === "google"}
                  />
                  <AppleSignIn
                    mode='signUp'
                    onSignIn={handleAppleSignUp}
                    onError={handleAppleError}
                    onAuthSessionStart={handleAppleAuthStart}
                    onAuthSessionEnd={handleAppleAuthEnd}
                    disabled={!!authBusy}
                    loading={authBusy === "apple"}
                    webOAuthContext={authParams}
                  />
                </View>

                <View style={styles.dividerContainer}>
                  <View style={styles.divider} />
                  <Text style={styles.dividerText}>OR</Text>
                  <View style={styles.divider} />
                </View>

                {!!emailFallbackHint && <Text style={styles.emailFallbackHint}>{emailFallbackHint}</Text>}

                <TextInput
                  ref={emailInputRef}
                  style={styles.emailInput}
                  placeholder='Email'
                  placeholderTextColor='#888'
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    if (emailError) setEmailError("");
                    if (emailFallbackHint) setEmailFallbackHint("");
                  }}
                  keyboardType='email-address'
                  autoCapitalize='none'
                  autoCorrect={false}
                  editable={!authBusy}
                  accessibilityLabel='Email'
                  accessibilityHint='Enter your email address to sign up'
                  returnKeyType='go'
                  onSubmitEditing={handleEmailContinue}
                />
                {!!emailError && <Text style={styles.emailError}>{emailError}</Text>}

                <TouchableOpacity
                  style={[styles.primaryBtn, (!isValidEmail(email.trim()) || !!authBusy) && styles.primaryBtnDisabled]}
                  onPress={handleEmailContinue}
                  activeOpacity={0.85}
                  disabled={!isValidEmail(email.trim()) || !!authBusy}
                >
                  {authBusy === "email" ? <ActivityIndicator color='#fff' /> : <Text style={styles.primaryBtnText}>Continue with email</Text>}
                </TouchableOpacity>

                <View style={styles.sectionRule} />

                <TouchableOpacity style={styles.secondaryBtn} onPress={goToLogin} activeOpacity={0.85}>
                  <Text style={styles.secondaryBtnText}>Log in</Text>
                </TouchableOpacity>

                <TouchableOpacity style={[styles.secondaryBtn, styles.lastSecondaryBtn]} onPress={downloadVCard} activeOpacity={0.85}>
                  <Text style={styles.secondaryBtnText}>No thanks — save contact in Phone</Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          <Text style={styles.version}>{versionLabel}</Text>
        </View>
      </ScrollView>

      <Modal visible={showPasswordFallbackModal} transparent animationType='fade'>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Set a password</Text>
            <Text style={styles.modalSubtitle}>We couldn't email a temporary password. Please create a password to finish signing up.</Text>
            <View style={styles.passwordInputContainer}>
              <TextInput
                style={styles.passwordInput}
                placeholder='Password'
                placeholderTextColor='#888'
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!isPasswordVisible}
                autoCapitalize='none'
                editable={!submittingPassword}
              />
              <TouchableOpacity style={styles.passwordVisibilityToggle} onPress={() => setIsPasswordVisible(!isPasswordVisible)}>
                <Ionicons name={isPasswordVisible ? "eye-off" : "eye"} size={24} color='#666' />
              </TouchableOpacity>
            </View>
            <View style={[styles.passwordInputContainer, { marginTop: 12 }]}>
              <TextInput
                style={styles.passwordInput}
                placeholder='Confirm Password'
                placeholderTextColor='#888'
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                secureTextEntry={!isConfirmPasswordVisible}
                autoCapitalize='none'
                editable={!submittingPassword}
              />
              <TouchableOpacity style={styles.passwordVisibilityToggle} onPress={() => setIsConfirmPasswordVisible(!isConfirmPasswordVisible)}>
                <Ionicons name={isConfirmPasswordVisible ? "eye-off" : "eye"} size={24} color='#666' />
              </TouchableOpacity>
            </View>
            {!!passwordFallbackError && <Text style={styles.passwordFallbackError}>{passwordFallbackError}</Text>}
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalBtnSecondary]}
                onPress={() => {
                  setShowPasswordFallbackModal(false);
                  setPendingTempSignupUserUid(null);
                  setPasswordFallbackError("");
                }}
                disabled={submittingPassword}
                activeOpacity={0.85}
              >
                <Text style={styles.modalBtnSecondaryText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalBtn, styles.modalBtnPrimary]} onPress={handlePasswordFallbackSubmit} disabled={submittingPassword} activeOpacity={0.85}>
                {submittingPassword ? <ActivityIndicator color='#fff' /> : <Text style={styles.modalBtnPrimaryText}>Continue</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#ECEEF5" },
  scrollView: {
    flex: 1,
    backgroundColor: "transparent",
  },
  scroll: {
    paddingHorizontal: 14,
    paddingTop: 56,
    paddingBottom: 24,
    maxWidth: 480,
    width: "100%",
    alignSelf: "center",
  },
  panel: {
    backgroundColor: "#fff",
    borderRadius: 18,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
    ...Platform.select({
      web: {
        boxShadow: "0 2px 12px rgba(20, 30, 70, 0.08)",
      },
      default: {
        shadowColor: "#141E46",
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.08,
        shadowRadius: 8,
        elevation: 2,
      },
    }),
  },
  body: {
    width: "100%",
  },
  oauthResumeWrap: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
    gap: 12,
  },
  headline: {
    fontSize: 22,
    fontWeight: "700",
    color: "#111",
    marginBottom: 6,
    textAlign: "center",
  },
  sub: {
    fontSize: 14,
    color: "#555",
    lineHeight: 20,
    marginBottom: 12,
    textAlign: "center",
  },
  centerRow: { alignItems: "center", paddingVertical: 24, gap: 12 },
  muted: { fontSize: 14, color: "#666" },
  error: { color: "#b00020", textAlign: "center", fontSize: 15, marginTop: 8, marginBottom: 8 },
  cardWrap: { marginBottom: 10 },
  socialContainer: {
    alignItems: "center",
    marginBottom: 2,
  },
  dividerContainer: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 2,
    marginBottom: 10,
  },
  divider: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#C8CCD8",
  },
  dividerText: {
    marginHorizontal: 10,
    color: "#888",
    fontSize: 13,
    fontWeight: "600",
  },
  emailInput: {
    backgroundColor: "#fff",
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    fontSize: 16,
    borderWidth: 1,
    borderColor: "#CFD3DE",
    marginBottom: 8,
    color: "#111",
  },
  emailError: {
    color: "#b00020",
    fontSize: 13,
    marginBottom: 8,
    textAlign: "center",
  },
  emailFallbackHint: {
    color: "#8A5A00",
    backgroundColor: "#FFF6E5",
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 10,
    textAlign: "center",
  },
  primaryBtn: {
    backgroundColor: "#2434C2",
    paddingVertical: 12,
    borderRadius: 10,
    marginBottom: 4,
  },
  primaryBtnDisabled: {
    backgroundColor: "#9AA3D9",
  },
  primaryBtnText: { color: "#fff", fontSize: 16, fontWeight: "600", textAlign: "center" },
  sectionRule: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#C8CCD8",
    marginTop: 12,
    marginBottom: 12,
  },
  secondaryBtn: {
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#2434C2",
    backgroundColor: "#fff",
    marginBottom: 8,
  },
  lastSecondaryBtn: {
    marginBottom: 0,
  },
  secondaryBtnText: { color: "#2434C2", fontSize: 15, fontWeight: "600", textAlign: "center" },
  version: {
    marginTop: "auto",
    paddingTop: 14,
    textAlign: "center",
    fontSize: 12,
    color: "#9AA0B0",
  },
  modalOverlay: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
  },
  modalCard: {
    backgroundColor: "#fff",
    padding: 24,
    borderRadius: 12,
    width: "90%",
    maxWidth: 500,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "700",
    marginBottom: 8,
    color: "#111",
  },
  modalSubtitle: {
    fontSize: 14,
    color: "#666",
    marginBottom: 16,
    lineHeight: 20,
  },
  passwordInputContainer: {
    position: "relative",
    justifyContent: "center",
  },
  passwordInput: {
    backgroundColor: "#fff",
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    paddingRight: 48,
    fontSize: 16,
    borderWidth: 1,
    borderColor: "#CFD3DE",
    color: "#111",
  },
  passwordVisibilityToggle: {
    position: "absolute",
    right: 12,
    height: "100%",
    justifyContent: "center",
  },
  passwordFallbackError: {
    color: "#b00020",
    fontSize: 13,
    marginTop: 10,
  },
  modalActions: {
    flexDirection: "row",
    gap: 12,
    marginTop: 16,
  },
  modalBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
  },
  modalBtnSecondary: {
    backgroundColor: "#F0F1F5",
  },
  modalBtnSecondaryText: {
    color: "#444",
    fontSize: 15,
    fontWeight: "600",
  },
  modalBtnPrimary: {
    backgroundColor: "#2434C2",
  },
  modalBtnPrimaryText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
  },
});
