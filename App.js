import "./polyfills";
// Inject borderless input CSS early on web (removes native input shadow/border for Levels to Display, etc.)
if (typeof document !== "undefined" && document.head) {
  require("./utils/injectBorderlessInputStyles");
}
import React, { useEffect, useState, useCallback, useRef } from "react";
import { LogBox, Platform, StyleSheet, Text, View, Alert, ActivityIndicator, TouchableOpacity, AppState } from "react-native";

// Check if we're on web by checking for window object (works at module load time)
// This must be defined before any code that uses it
const isWeb = typeof window !== "undefined" && typeof document !== "undefined";

/** react-native-web's Alert.alert is a no-op — use window.alert on web so failures are visible. */
function showUserAlert(title, message) {
  const text = [title, message].filter(Boolean).join("\n\n");
  if (isWeb && typeof window !== "undefined" && typeof window.alert === "function") {
    window.alert(text);
    return;
  }
  Alert.alert(title || "Notice", message || "");
}

// Set to false to POST to `APPLE_AUTH_ENDPOINT` and continue sign-in (profile) flow.
const DEBUG_APPLE_SIGNIN_SKIP_BACKEND = false;

// Suppress VirtualizedList nesting warning - we're using nestedScrollEnabled and proper configuration
LogBox.ignoreLogs(["VirtualizedLists should never be nested inside plain ScrollViews"]);
import { SafeAreaProvider } from "react-native-safe-area-context";
import { NavigationContainer, getStateFromPath as parsePathToNavigationState, getPathFromState as stringifyNavigationStateToPath, CommonActions } from "@react-navigation/native";
import { normalizePersonalUrl } from "./utils/profilePersonalUrl";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import AsyncStorage from "@react-native-async-storage/async-storage";

// Only import GoogleSignin on native platforms (not web)
let GoogleSignin = null;
let statusCodes = null;
if (!isWeb) {
  try {
    const googleSigninModule = require("@react-native-google-signin/google-signin");
    GoogleSignin = googleSigninModule.GoogleSignin;
    statusCodes = googleSigninModule.statusCodes;
  } catch (e) {
    console.warn("GoogleSignin not available:", e.message);
  }
}

import config from "./config";
import { GOOGLE_SOCIAL_AUTH_ENDPOINT, APPLE_AUTH_ENDPOINT, API_BASE_URL } from "./apiConfig";
import { DarkModeProvider } from "./contexts/DarkModeContext";
import { UnreadProvider } from "./contexts/UnreadContext";
import { NearbyAlertProvider, useNearbyAlert } from "./contexts/NearbyAlertContext";
import MessageNotificationBanner from "./components/MessageNotificationBanner";
import CookieConsentBanner from "./components/CookieConsentBanner";
import { syncAllowCookiesForUser, reportLoggedIn, SHOW_COOKIE_CONSENT_UI } from "./utils/cookieConsent";
import NearbyAlertBanner from "./components/NearbyAlertBanner";
import { SessionProfileProvider } from "./contexts/SessionProfileContext";
import TextNodeErrorBoundary from "./components/TextNodeErrorBoundary";
import HomeScreen from "./screens/HomeScreen";
import LoginScreen from "./screens/LoginScreen";
import SignUpScreen from "./screens/SignUpScreen";
import HowItWorksScreen from "./screens/HowItWorksScreen";
import ContactUsScreen from "./screens/ContactUsScreen";
import UserInfoScreen from "./screens/UserInfoScreen";
import ProfileScreen from "./screens/ProfileScreen";
import ProfileModerationScreen from "./screens/ProfileModerationScreen";
import BusinessModerationScreen from "./screens/BusinessModerationScreen";
import EditProfileScreen from "./screens/EditProfileScreen";
import EditCapabilityScreen from "./screens/EditCapabilityScreen";
import EditNeedScreen from "./screens/EditNeedScreen";
import EditGiftRegistryScreen from "./screens/EditGiftRegistryScreen";
import EditExperienceScreen from "./screens/EditExperienceScreen";
import EditEducationScreen from "./screens/EditEducationScreen";
import EditAboutScreen from "./screens/EditAboutScreen";
import EditExtrasScreen from "./screens/EditExtrasScreen";
import SettingsScreen from "./screens/SettingsScreen";
import AccountScreen from "./screens/AccountScreen";
import SearchScreen from "./screens/SearchScreen";
import FeedScreen from "./screens/FeedScreen";
import FeedMapScreen from "./screens/FeedMapScreen";
import EventsScreen from "./screens/EventsScreen";
import EventDetailScreen from "./screens/EventDetailScreen";
import CreateEventScreen from "./screens/CreateEventScreen";
import AppleSignIn from "./AppleSignIn";
import {
  consumeAppleWebCallbackFromLocation,
  isAppleWebCallbackPath,
  setSuppressScanAutoConnect,
  setQrPostAuthSkipConnect,
} from "./utils/appleWebOAuth";
import AccountTypeScreen from "./screens/AccountTypeScreen";
import PostLinkScreen from "./screens/PostLinkScreen";
import { takePostLink } from "./utils/pendingPostLink";

/**
 * Mobile-web Apple OAuth: consume /auth/apple/callback before NavigationContainer
 * reads the URL so linking restores the pre-OAuth path (e.g. /scan/…).
 */
let appleWebOAuthResumePayload = null;
if (isWeb && typeof window !== "undefined" && isAppleWebCallbackPath(window.location.pathname)) {
  try {
    appleWebOAuthResumePayload = consumeAppleWebCallbackFromLocation();
    console.log("App.js - Apple web OAuth callback consumed", {
      hasUserInfo: !!appleWebOAuthResumePayload?.userInfo,
      error: appleWebOAuthResumePayload?.error || null,
      pendingMode: appleWebOAuthResumePayload?.pending?.mode || null,
      returnPath: appleWebOAuthResumePayload?.pending?.returnPath || null,
    });
  } catch (e) {
    console.warn("App.js - Apple web OAuth callback consume failed:", e?.message || e);
    appleWebOAuthResumePayload = { error: e?.message || "Apple Sign-In resume failed" };
  }
}
import BusinessSetupController from "./screens/BusinessSetupController";
import BusinessProfileScreen from "./screens/BusinessProfileScreen";
import SearchTab from "./screens/SearchTab";
import ChangePasswordScreen from "./screens/ChangePasswordScreen";
import ResetPasswordScreen from "./screens/ResetPasswordScreen";
import VerifyPhoneScreen from "./screens/VerifyPhoneScreen";
import DeleteAccountScreen from "./screens/DeleteAccountScreen";
import ReactivateScreen from "./screens/ReactivateScreen";
import TermsAndConditionsScreen from "./screens/TermsAndConditionsScreen";
import PrivacyPolicyScreen from "./screens/PrivacyPolicyScreen";
import SmsConsentScreen from "./screens/SmsConsentScreen";
import ChildSafetyScreen from "./screens/ChildSafetyScreen";
import DeleteAccountInfoScreen from "./screens/DeleteAccountInfoScreen";
//import SearchResults from './screens/SearchResults';
import EditBusinessProfileScreen from "./screens/EditBusinessProfileScreen";
import ShoppingCartScreen from "./screens/ShoppingCartScreen";
import ReviewBusinessScreen from "./screens/ReviewBusinessScreen";
import ReviewDetailScreen from "./screens/ReviewDetailScreen";
import WishDetailScreen from "./screens/WishDetailScreen";
import OfferingDetailScreen from "./screens/OfferingDetailScreen";
import WishResponsesScreen from "./screens/WishResponsesScreen";
import OfferingResponsesScreen from "./screens/OfferingResponsesScreen";
import ConnectScreen from "./screens/ConnectScreen";
import ConnectLinkScreen from "./screens/ConnectLinkScreen";
import ConnectWebScreen from "./screens/ConnectWebScreen";
import NewConnectionScreen from "./screens/NewConnectionScreen";
import ScanLandingScreen from "./screens/ScanLandingScreen";
import ConnectWithMeScreen from "./screens/ConnectWithMeScreen";
import QRScannerScreen from "./screens/QRScannerScreen";
import InboxScreen from "./screens/InboxScreen";
import ChatScreen from "./screens/ChatScreen";
import AddReviewSearchScreen from "./screens/AddReviewSearchScreen";
import EveryCircleMapScreen from "./screens/EveryCircleMapScreen";
import { clearEphemeralReferralKeysOnLaunch, maybeClearAllStorageOnColdStartFromEnv, clearSessionAsyncStorage, clearSessionAsyncStorageOnLogin } from "./utils/clearAppAsyncStorage";
import { captureEphemeralSignupKeys, restoreEphemeralSignupKeys, flushPendingScanConnectionAfterAuth } from "./utils/pendingScanConnection";
import { ensureSessionProfileUid } from "./utils/ensureSessionProfileUid";
import { goToNetworkForScanConnect } from "./utils/goToNetworkForScanConnect";
import { finishSignupAfterReferral } from "./utils/finishSignupAfterReferral";
import { fetchMiddleware as fetchCircle } from "./utils/httpMiddleware";
import {
  appleCircleAuthPayload,
  circleAuthFailureMessage,
  fetchCircleAuthSocial,
  googleCircleAuthPayload,
  hasCircleAuthTokens,
  isCircleAuthOk,
  setOnAuthSessionExpired,
} from "./utils/authSession";
import { isPendingDeletionAuthResponse, reactivateNavParamsFromAuthPayload } from "./utils/deletedProfile";
import { resetSharedAblyClient } from "./utils/ablyClient";
import { registerPushTokenWithBackend, subscribeToNotificationTaps } from "./utils/pushNotifications";
import { enforceTempPasswordGraceOnLaunch, getTempPasswordGraceRemainingMs, forceLogoutForTempPasswordGrace, subscribeTempPasswordGraceMarked } from "./utils/tempPasswordGrace";

const Stack = createNativeStackNavigator();

export const googleApiKey = config.googleApiKey;

// Wrapper for legacy /connect deep-link route (not the Connect tab).
const ConnectLinkScreenWrapper = (props) => {
  const profileUid = props.route?.params?.profile_uid || (isWeb && typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("profile_uid") : null);
  if (profileUid) {
    return <NewConnectionScreen {...props} />;
  }
  return Platform.OS === "web" ? <ConnectWebScreen {...props} /> : <ConnectLinkScreen {...props} />;
};

/** Body for POST `api/v2/AppleAuth/EVERY-CIRCLE` (snake_case keys for the API). */
function buildAppleAuthRequestBody(userInfo) {
  const { user, idToken, authorizationCode, firstName, lastName } = userInfo;
  let sub = user?.id ?? "";
  let email = user?.email ?? "";
  if (idToken && typeof idToken === "string" && idToken.includes(".")) {
    try {
      const part = idToken.split(".")[1];
      if (part) {
        const claims = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
        if (claims.sub) sub = claims.sub;
        if (claims.email && (!email || email === "Apple User")) email = claims.email;
      }
    } catch (_) {
      /* keep user id / email */
    }
  }
  if (email === "Apple User") {
    email = "";
  }
  let first_name = firstName != null && firstName !== "" ? firstName : "";
  let last_name = lastName != null && lastName !== "" ? lastName : "";
  if (first_name === "" && last_name === "" && user?.name && user.name !== "Apple User") {
    const p = String(user.name).trim().split(/\s+/).filter(Boolean);
    if (p.length) {
      first_name = p[0];
      last_name = p.slice(1).join(" ");
    }
  }
  return {
    code: authorizationCode != null && String(authorizationCode) !== "" ? String(authorizationCode) : null,
    id_token: idToken,
    sub: sub || "",
    email: email || "",
    first_name,
    last_name,
  };
}

/**
 * Sign in and Sign up with Apple: same POST to `APPLE_AUTH_ENDPOINT`, then profile or UserInfo.
 * @param {boolean} options.clearStorage - true for Sign Up (clean slate, like Google sign-up)
 */
async function completeAppleAuthSession(navigation, userInfo, options) {
  const { clearStorage = false, failureAlertTitle = "Apple", authRouteParams = {} } = options;
  try {
    // Capture QR/scan referrer + pending connection draft before any storage wipe.
    const ephemeral = await captureEphemeralSignupKeys();
    const preservedReferralUid = String(authRouteParams.referralProfileUid || ephemeral.referralUid || "").trim() || null;
    const preservedProfileUid = String(authRouteParams.profile_uid || "").trim() || null;
    const preservedReturnToScanLanding = !!authRouteParams.returnToScanLanding;
    const preservedReturnToNewConnection = !!authRouteParams.returnToNewConnection;

    if (clearStorage) {
      await AsyncStorage.clear();
      await restoreEphemeralSignupKeys(ephemeral, preservedReferralUid);
    }
    const { user, idToken, authorizationCode } = userInfo;
    console.log("=== App.js: Apple — userInfo (from AppleSignIn) ===", userInfo);
    if (idToken && typeof idToken === "string" && idToken.includes(".")) {
      try {
        const b64 = idToken.split(".")[1];
        const claims = JSON.parse(atob(b64.replace(/-/g, "+").replace(/_/g, "/")));
        console.log("=== App.js: id_token JWT payload ===", claims);
      } catch (e) {
        console.log("=== App.js: id_token not decodable as JWT ===", e?.message);
      }
    } else {
      console.log("=== App.js: no id_token in userInfo ===");
    }
    if (authorizationCode) {
      console.log("=== App.js: authorization code ===\n", authorizationCode);
    }
    const appleAuthBody = buildAppleAuthRequestBody(userInfo);
    console.log("=== App.js: AppleAuth POST body ===", JSON.stringify(appleAuthBody, null, 2));
    if (DEBUG_APPLE_SIGNIN_SKIP_BACKEND) {
      console.log("=== App.js: DEBUG_APPLE_SIGNIN_SKIP_BACKEND is true — skipping fetch to", APPLE_AUTH_ENDPOINT);
      return;
    }
    const response = await fetch(APPLE_AUTH_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(appleAuthBody),
    });
    const result = await response.json();
    console.log("App.js - AppleAuth response:", response.status, result);
    if (isPendingDeletionAuthResponse(result, response.status)) {
      await clearSessionAsyncStorage();
      navigation.navigate(
        "Reactivate",
        reactivateNavParamsFromAuthPayload(result, {
          email: appleAuthBody.email || user?.email || "",
          password: "",
        }),
      );
      return;
    }
    if (!response.ok) {
      throw new Error(result.message || `Apple auth failed (${response.status})`);
    }
    const userEmail =
      appleAuthBody.email ||
      (idToken && idToken.includes(".")
        ? (() => {
            try {
              return JSON.parse(atob(idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).email;
            } catch (_) {
              return "";
            }
          })()
        : "") ||
      (user?.email && user.email !== "Apple User" ? user.email : "");
    let userUid = result.user_uid ?? result.userUid;
    if (userUid == null && Array.isArray(result.result) && result.result[0]) {
      userUid = result.result[0].user_uid ?? result.result[0].userUid;
    }
    if (userUid == null && result.data?.user_uid != null) {
      userUid = result.data.user_uid;
    }
    if (userUid == null) {
      console.warn("App.js - AppleAuth: no user_uid in response:", result);
      throw new Error("Apple auth did not return a user id");
    }
    const previousUserUid = String((await AsyncStorage.getItem("user_uid")) || "").trim();
    await AsyncStorage.setItem("user_uid", String(userUid));
    await AsyncStorage.setItem("user_email_id", userEmail || "");
    await AsyncStorage.setItem("isThirdPartyAuth", "true");
    await clearSessionAsyncStorageOnLogin({
      userUid: String(userUid),
      previousUserUid,
      preserveKeys: ["user_uid", "user_email_id", "isThirdPartyAuth"],
    });
    // clearSessionAsyncStorageOnLogin always drops referral_uid — restore QR referrer for signup.
    if (preservedReferralUid) {
      await AsyncStorage.setItem("referral_uid", preservedReferralUid);
    }
    if (ephemeral.pendingRaw) {
      await restoreEphemeralSignupKeys({ pendingRaw: ephemeral.pendingRaw }, null);
    }
    if (idToken) {
      const circleAuth = await fetchCircleAuthSocial(appleCircleAuthPayload(idToken), fetchCircle);
      if (circleAuth?.pendingDeletion) {
        await clearSessionAsyncStorage();
        navigation.navigate(
          "Reactivate",
          reactivateNavParamsFromAuthPayload(circleAuth.data || {}, {
            email: userEmail || "",
            password: "",
          }),
        );
        return;
      }
      if (!isCircleAuthOk(circleAuth)) {
        console.warn("App.js - Apple Circle auth failed:", circleAuth?.data);
        showUserAlert(failureAlertTitle, circleAuthFailureMessage(circleAuth?.data));
        return;
      }
    }

    const appleUserInfoPayload = {
      email: userEmail,
      firstName: user.name?.split(" ")[0] || userInfo.firstName || "",
      lastName: user.name?.split(" ").slice(1).join(" ") || userInfo.lastName || "",
      appleId: user.id,
      idToken: idToken,
    };

    const existingAccount = isExistingSocialAccountApiResult(result);

    if (existingAccount) {
      await ensureSessionProfileUid(String(userUid));
      if (preservedReturnToScanLanding && preservedProfileUid) {
        // QR join flow: always land on the scanned Profile (notes already captured on Join Network).
        // Never open ConnectWithMe here — ScanLanding can race there once OAuth suppress clears.
        setQrPostAuthSkipConnect(true);
        const flushResult = await flushPendingScanConnectionAfterAuth({
          scannerIsNewSignup: false,
          relatedProfileUid: preservedProfileUid,
        });
        const profileParams = {
          profile_uid: flushResult.relatedProfileUid || preservedProfileUid,
          ...(flushResult.flushed
            ? {
                connectionSaved: true,
                ...(flushResult.circleUid ? { circleUid: flushResult.circleUid } : {}),
              }
            : {}),
        };
        if (typeof navigation.replace === "function") navigation.replace("Profile", profileParams);
        else navigation.navigate("Profile", profileParams);
        return;
      }
      const flushResult = await flushPendingScanConnectionAfterAuth({
        scannerIsNewSignup: false,
        relatedProfileUid: preservedProfileUid || undefined,
      });
      if (flushResult.flushed) {
        navigation.navigate("Profile", {
          profile_uid: flushResult.relatedProfileUid || preservedProfileUid,
        });
        return;
      }
      navigation.navigate("Profile", {
        oauthPrefill: {
          appleUserInfo: appleUserInfoPayload,
        },
      });
    } else if (preservedReturnToScanLanding && preservedProfileUid) {
      // QR flow: skip Sign Up / Who referred you — scanned user is the referrer; go to their Profile.
      setQrPostAuthSkipConnect(true);
      const scanReferralUid = preservedReferralUid || preservedProfileUid;
      await finishSignupAfterReferral(navigation, {
        referralUid: scanReferralUid,
        routeParams: {
          returnToScanLanding: true,
          profile_uid: preservedProfileUid,
          referralProfileUid: scanReferralUid,
        },
        userUid: String(userUid),
        email: userEmail || appleUserInfoPayload.email || "",
        firstName: appleUserInfoPayload.firstName || "",
        lastName: appleUserInfoPayload.lastName || "",
        profilePicture: "",
        replace: true,
      });
    } else {
      navigation.navigate("SignUp", {
        pendingReferralAfterOAuth: true,
        appleUserInfo: appleUserInfoPayload,
        ...(preservedReferralUid ? { referralProfileUid: preservedReferralUid } : {}),
        ...(preservedProfileUid ? { profile_uid: preservedProfileUid } : {}),
        ...(preservedReturnToScanLanding ? { returnToScanLanding: true } : {}),
        ...(preservedReturnToNewConnection ? { returnToNewConnection: true } : {}),
      });
    }
  } catch (err) {
    console.log("Fail");
    showUserAlert(`${failureAlertTitle} Failed`, err.message);
  }
}

/** Backend signals an existing account (login); new registrations should collect referrer first. */
function isExistingSocialAccountApiResult(result) {
  const msg = String(result?.message ?? "").toLowerCase();
  return msg.includes("user already exists") || msg.includes("already exists");
}

/**
 * Unified Google path (Sign in + Sign up): POST to social auth, then open Profile on success.
 * @param {string} googleAuthToken - Native access token, or web ID token (JWT)
 * @param {{ clearStorage?: boolean }} [options] - set true for Sign Up screen to start from a clean local session
 */
async function completeGoogleSocialAuth(navigation, userInfo, googleAuthToken, options = {}) {
  const { clearStorage = false, authRouteParams = {} } = options;
  // Capture QR/scan referrer + pending connection draft before any storage wipe.
  const ephemeral = await captureEphemeralSignupKeys();
  const preservedReferralUid = String(authRouteParams.referralProfileUid || ephemeral.referralUid || "").trim() || null;
  const preservedProfileUid = String(authRouteParams.profile_uid || "").trim() || null;
  const preservedReturnToScanLanding = !!authRouteParams.returnToScanLanding;
  const preservedReturnToNewConnection = !!authRouteParams.returnToNewConnection;

  if (clearStorage) {
    await AsyncStorage.clear();
    await restoreEphemeralSignupKeys(ephemeral, preservedReferralUid);
  }

  console.log("[GooglePhoto] completeGoogleSocialAuth input userInfo.user.photo =", userInfo?.user?.photo);

  const payload = {
    email: userInfo.user.email,
    password: "GOOGLE_LOGIN",
    google_auth_token: googleAuthToken,
    social_id: userInfo.user.id,
    first_name: userInfo.user.givenName || "",
    last_name: userInfo.user.familyName || "",
    profile_picture: userInfo.user.photo || "",
  };
  console.log("[GooglePhoto] social auth POST profile_picture =", payload.profile_picture);
  console.log("App.js - Google social auth POST:", GOOGLE_SOCIAL_AUTH_ENDPOINT, payload);

  const response = await fetch(GOOGLE_SOCIAL_AUTH_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const result = await response.json();
  console.log("App.js - Google social auth response:", result);

  if (isPendingDeletionAuthResponse(result, response.status)) {
    await clearSessionAsyncStorage();
    navigation.navigate(
      "Reactivate",
      reactivateNavParamsFromAuthPayload(result, {
        email: userInfo.user.email,
        password: "GOOGLE_LOGIN",
      }),
    );
    return;
  }

  let userUid;
  if (result.user_uid && result.code >= 200 && result.code < 300) {
    userUid = result.user_uid;
  } else if (result.message === "User already exists") {
    userUid = result.user_uid || userInfo.user.id;
  } else {
    console.log("App.js - Google social auth failed:", result);
    throw new Error("Failed to create account");
  }

  if (!userUid) {
    throw new Error("Failed to create account");
  }

  const existingAccount = isExistingSocialAccountApiResult(result);

  const previousUserUid = String((await AsyncStorage.getItem("user_uid")) || "").trim();
  await AsyncStorage.setItem("user_uid", String(userUid));
  await AsyncStorage.setItem("user_email_id", userInfo.user.email || "");
  await AsyncStorage.setItem("isThirdPartyAuth", "true");
  await clearSessionAsyncStorageOnLogin({
    userUid: String(userUid),
    previousUserUid,
    preserveKeys: ["user_uid", "user_email_id", "isThirdPartyAuth"],
  });
  // clearSessionAsyncStorageOnLogin always drops referral_uid — restore QR referrer for signup.
  if (preservedReferralUid) {
    await AsyncStorage.setItem("referral_uid", preservedReferralUid);
  }
  if (ephemeral.pendingRaw) {
    await restoreEphemeralSignupKeys({ pendingRaw: ephemeral.pendingRaw }, null);
  }
  const circleAuth = await fetchCircleAuthSocial(googleCircleAuthPayload(googleAuthToken, userInfo), fetchCircle);
  if (circleAuth?.pendingDeletion) {
    await clearSessionAsyncStorage();
    navigation.navigate(
      "Reactivate",
      reactivateNavParamsFromAuthPayload(circleAuth.data || {}, {
        email: userInfo.user.email,
        password: "GOOGLE_LOGIN",
      }),
    );
    return;
  }
  if (!isCircleAuthOk(circleAuth)) {
    console.warn("App.js - Google Circle auth failed:", circleAuth?.data);
    showUserAlert("Google Sign In", circleAuthFailureMessage(circleAuth?.data));
    return;
  }

  const googleUserInfo = {
    email: userInfo.user.email,
    firstName: userInfo.user.givenName,
    lastName: userInfo.user.familyName,
    profilePicture: userInfo.user.photo,
    googleId: userInfo.user.id,
    accessToken: googleAuthToken,
  };
  console.log("[GooglePhoto] googleUserInfo.profilePicture =", googleUserInfo.profilePicture);

  if (existingAccount) {
    await ensureSessionProfileUid(String(userUid));
    if (preservedReturnToScanLanding && preservedProfileUid) {
      setQrPostAuthSkipConnect(true);
      const flushResult = await flushPendingScanConnectionAfterAuth({
        scannerIsNewSignup: false,
        relatedProfileUid: preservedProfileUid,
      });
      const profileParams = {
        profile_uid: flushResult.relatedProfileUid || preservedProfileUid,
        ...(flushResult.flushed
          ? {
              connectionSaved: true,
              ...(flushResult.circleUid ? { circleUid: flushResult.circleUid } : {}),
            }
          : {}),
      };
      if (typeof navigation.replace === "function") navigation.replace("Profile", profileParams);
      else navigation.navigate("Profile", profileParams);
      return;
    }
    const flushResult = await flushPendingScanConnectionAfterAuth({
      scannerIsNewSignup: false,
      relatedProfileUid: preservedProfileUid || undefined,
    });
    if (flushResult.flushed) {
      navigation.navigate("Profile", {
        profile_uid: flushResult.relatedProfileUid || preservedProfileUid,
      });
      return;
    }
    navigation.navigate("Profile", {
      oauthPrefill: {
        googleUserInfo,
      },
    });
  } else if (preservedReturnToScanLanding && preservedProfileUid) {
    // QR flow: skip Sign Up / Who referred you — scanned user is the referrer; go to their Profile.
    setQrPostAuthSkipConnect(true);
    const scanReferralUid = preservedReferralUid || preservedProfileUid;
    await finishSignupAfterReferral(navigation, {
      referralUid: scanReferralUid,
      routeParams: {
        returnToScanLanding: true,
        profile_uid: preservedProfileUid,
        referralProfileUid: scanReferralUid,
      },
      userUid: String(userUid),
      email: googleUserInfo.email || "",
      firstName: googleUserInfo.firstName || "",
      lastName: googleUserInfo.lastName || "",
      profilePicture: googleUserInfo.profilePicture || "",
      replace: true,
    });
  } else {
    navigation.navigate("SignUp", {
      pendingReferralAfterOAuth: true,
      googleUserInfo,
      ...(preservedReferralUid ? { referralProfileUid: preservedReferralUid } : {}),
      ...(preservedProfileUid ? { profile_uid: preservedProfileUid } : {}),
      ...(preservedReturnToScanLanding ? { returnToScanLanding: true } : {}),
      ...(preservedReturnToNewConnection ? { returnToNewConnection: true } : {}),
    });
  }
}

/** Nearby banner at app root so alerts show on any screen while sharing is active. */
function RootNearbyAlertBanner({ navigationRef }) {
  const { nearbyAlert, dismissNearbyAlert, ignoreNearbyUser } = useNearbyAlert();
  return (
    <NearbyAlertBanner
      alert={nearbyAlert}
      onDismiss={dismissNearbyAlert}
      onPress={(senderUid) => {
        dismissNearbyAlert();
        navigationRef.current?.navigate("Profile", { profile_uid: senderUid });
      }}
      onChat={(senderUid, senderName) => {
        dismissNearbyAlert();
        navigationRef.current?.navigate("Chat", {
          other_uid: senderUid,
          other_name: senderName || "Chat",
        });
      }}
      onIgnore={(senderUid) => {
        dismissNearbyAlert();
        ignoreNearbyUser(senderUid);
      }}
    />
  );
}

export default function App() {
  const [initialRoute, setInitialRoute] = useState("Home");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  /** Native Google Sign-In is gated until configure() finishes; web does not need native configure. */
  const [googleSignInReady, setGoogleSignInReady] = useState(isWeb);
  const [termsAccepted, setTermsAccepted] = useState(true);
  const navigationRef = useRef(null);
  /** user_uid last reconciled against users_cookies_date — avoids re-hitting the server on every nav change. */
  const syncedCookiesUserRef = useRef(null);
  const googleSignInReadyRef = useRef(isWeb);

  const setGoogleReady = useCallback((ready) => {
    googleSignInReadyRef.current = ready;
    setGoogleSignInReady(ready);
  }, []);

  /** Configure native Google SDK and wait for its internal configPromise (configure() itself returns void). */
  const ensureGoogleSignInConfigured = useCallback(async () => {
    if (isWeb) return true;
    if (!GoogleSignin) {
      throw new Error("Google Sign-In native module is not available");
    }
    const iosClientId = config.googleClientIds.ios;
    const androidClientId = config.googleClientIds.android;
    const webClientId = config.googleClientIds.web;
    if (Platform.OS === "ios" && !iosClientId) {
      throw new Error("Missing Google iOS client ID");
    }
    if (!webClientId) {
      throw new Error("Missing Google web client ID (required for offlineAccess)");
    }

    console.log("App.js - GoogleSignin.configure…");
    GoogleSignin.configure({
      iosClientId,
      androidClientId,
      webClientId,
      offlineAccess: true,
    });

    // configure() returns void; methods that await configPromise complete native setup.
    // signInSilently fails when there is no cached session — that is expected and means config finished.
    try {
      await GoogleSignin.signInSilently();
    } catch (_) {
      /* no cached Google user */
    }
    return true;
  }, []);

  const dismissInitError = useCallback(async () => {
    setError(null);
    if (isWeb) {
      setGoogleReady(true);
      return;
    }
    if (!GoogleSignin) {
      setGoogleReady(false);
      return;
    }
    try {
      await ensureGoogleSignInConfigured();
      setGoogleReady(true);
      console.log("App.js - Google Sign-In re-configured after error dismiss");
    } catch (err) {
      console.error("App.js - Google Sign-In still unavailable after dismiss:", err);
      setGoogleReady(false);
    }
  }, [ensureGoogleSignInConfigured, setGoogleReady]);

  useEffect(() => {
    setOnAuthSessionExpired(async () => {
      await clearSessionAsyncStorage();
      resetSharedAblyClient();
      if (isWeb && typeof window !== "undefined") {
        try {
          window.google?.accounts?.id?.disableAutoSelect?.();
        } catch (_) {}
      } else if (GoogleSignin) {
        try {
          if (await GoogleSignin.isSignedIn()) await GoogleSignin.signOut();
        } catch (_) {}
      }
      const nav = navigationRef.current;
      if (!nav) return;
      nav.dispatch(
        CommonActions.reset({
          index: 0,
          routes: [{ name: "Home" }],
        }),
      );
    });
    return () => setOnAuthSessionExpired(null);
  }, []);

  // Push: re-bind this device's token on launch for restored sessions, and route notification taps.
  useEffect(() => {
    hasCircleAuthTokens().then((has) => {
      if (has) registerPushTokenWithBackend();
    });
    return subscribeToNotificationTaps(navigationRef);
  }, []);

  // Kick out when the temp-password signup grace window ends while the app is open / resumed.
  useEffect(() => {
    let cancelled = false;
    let timerId = null;

    const clearTimer = () => {
      if (timerId != null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const scheduleOrEnforce = async () => {
      if (cancelled) return;
      clearTimer();
      const uid = String((await AsyncStorage.getItem("user_uid")) || "").trim();
      if (!uid) return;

      const remaining = await getTempPasswordGraceRemainingMs();
      if (remaining == null) return;
      if (remaining <= 0) {
        console.log("App.js - Temp-password grace ended while app open; forcing logout");
        await forceLogoutForTempPasswordGrace({ navigateHome: true });
        resetSharedAblyClient();
        reportLoggedIn(false);
        return;
      }
      timerId = setTimeout(
        () => {
          void scheduleOrEnforce();
        },
        Math.min(remaining + 50, 2147483647),
      );
    };

    void scheduleOrEnforce();

    const unsubGrace = subscribeTempPasswordGraceMarked(() => {
      void scheduleOrEnforce();
    });

    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void scheduleOrEnforce();
    });

    return () => {
      cancelled = true;
      clearTimer();
      unsubGrace();
      sub.remove();
    };
  }, []);

  // const [showSpinner, setShowSpinner] = useState(false);
  // const [signInInProgress, setSignInInProgress] = useState(false);
  // const [showUserInfo, setShowUserInfo] = useState(false);
  // const [showUserProfile, setShowUserProfile] = useState(false);
  // const [showSignUp, setShowSignUp] = useState(false);
  // const [showLogin, setShowLogin] = useState(false);
  // const [appleAuthStatus, setAppleAuthStatus] = useState("Checking...");

  useEffect(() => {
    console.log("------- Program Starting in App.js -------");
    console.log("App.js - Platform:", Platform.OS);
    console.log("App.js - isWeb:", isWeb);

    const initialize = async () => {
      try {
        // 1) Configure Google Sign-In FIRST on native so Login cannot race ahead of native setup.
        //    Failures here gate the Google button only — email/Apple login can still proceed.
        if (!isWeb && GoogleSignin) {
          try {
            console.log("App.js - Configuring Google Sign-In before session restore…");
            await ensureGoogleSignInConfigured();
            setGoogleReady(true);
            console.log("App.js - Google Sign-In configured successfully");
          } catch (googleErr) {
            console.error("App.js - Google Sign-In configure failed:", googleErr);
            setGoogleReady(false);
          }
        } else if (isWeb) {
          setGoogleReady(true);
        } else {
          setGoogleReady(false);
        }

        // Optional full wipe (env): logs user out on every relaunch. Otherwise clear only signup referrer cache.
        await maybeClearAllStorageOnColdStartFromEnv();
        await clearEphemeralReferralKeysOnLaunch();

        // Check user first
        console.log("App.js - Checking if user in AsyncStorage...");
        const uid = await AsyncStorage.getItem("user_uid");
        console.log("App.js - User UID:", uid);

        let stillLoggedIn = !!uid;
        if (uid) {
          const grace = await enforceTempPasswordGraceOnLaunch();
          stillLoggedIn = grace.loggedIn;
          if (grace.forcedLogout) {
            console.log("App.js - Temp-password grace expired; session cleared");
            resetSharedAblyClient();
          }
        }
        reportLoggedIn(stillLoggedIn);

        // Check terms acceptance status
        const termsStatus = await AsyncStorage.getItem("termsAccepted");
        const termsAcceptedValue = termsStatus !== null ? JSON.parse(termsStatus) : true;
        setTermsAccepted(termsAcceptedValue);
        console.log("App.js - Terms Accepted:", termsAcceptedValue);

        if (stillLoggedIn) setInitialRoute("Profile");
      } catch (err) {
        console.error("App.js - Initialization error:", err);
        setError(err.message || "Initialization failed");
      } finally {
        console.log("App.js - Initialization complete, setting loading to false");
        setLoading(false);
      }
    };

    // Failsafe: end splash if init hangs. Use functional setState so we read current
    // loading state (avoids a stale `loading` from the first render always being true at 5s).
    // Google stays gated via googleSignInReady until configure succeeds (including after timeout).
    const timeout = setTimeout(() => {
      setLoading((prev) => {
        if (prev) {
          console.warn("App.js - Loading timeout, forcing load complete");
          return false;
        }
        return prev;
      });
    }, 5000);

    initialize();

    return () => clearTimeout(timeout);
  }, [ensureGoogleSignInConfigured, setGoogleReady]);

  // Web Google Sign-In handler using Google Identity Services
  const handleWebGoogleSignIn = useCallback(async (navigation, authRouteParams = {}) => {
    console.log("App.js - handleWebGoogleSignIn - Starting");

    return new Promise((resolve, reject) => {
      // Load Google Identity Services script if not already loaded
      if (typeof window === "undefined") {
        reject(new Error("Window object not available"));
        return;
      }

      if (!window.google || !window.google.accounts) {
        const script = document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.defer = true;
        script.onload = () => {
          console.log("App.js - Google Identity Services script loaded");
          initializeWebGoogleSignIn(navigation, resolve, reject, "signIn", authRouteParams);
        };
        script.onerror = (error) => {
          console.error("App.js - Failed to load Google Identity Services:", error);
          reject(new Error("Failed to load Google Sign-In library"));
        };
        document.head.appendChild(script);
      } else {
        initializeWebGoogleSignIn(navigation, resolve, reject, "signIn", authRouteParams);
      }
    });
  }, []);

  // Web Google Sign-Up: same GSI (JWT) as sign-in, then POST to GOOGLE_SOCIAL_AUTH_ENDPOINT
  const handleWebGoogleSignUp = useCallback(async (navigation, authRouteParams = {}) => {
    console.log("App.js - handleWebGoogleSignUp - Starting");
    return new Promise((resolve, reject) => {
      if (typeof window === "undefined") {
        reject(new Error("Window object not available"));
        return;
      }
      if (!window.google || !window.google.accounts) {
        const script = document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.defer = true;
        script.onload = () => {
          console.log("App.js - Google Identity Services script loaded (sign-up)");
          initializeWebGoogleSignIn(navigation, resolve, reject, "signUp", authRouteParams);
        };
        script.onerror = (error) => {
          console.error("App.js - Failed to load Google Identity Services:", error);
          reject(new Error("Failed to load Google Sign-In library"));
        };
        document.head.appendChild(script);
      } else {
        initializeWebGoogleSignIn(navigation, resolve, reject, "signUp", authRouteParams);
      }
    });
  }, []);

  const initializeWebGoogleSignIn = (navigation, resolve, reject, mode = "signIn", authRouteParams = {}) => {
    try {
      const webClientId = config.googleClientIds.web;
      console.log("App.js - Initializing Google Sign-In with client ID:", webClientId?.substring(0, 20) + "...");

      if (!webClientId) {
        const error = new Error("Web Client ID not configured");
        console.error("App.js - Error:", error);
        showUserAlert("Configuration Error", "Google Sign-In is not properly configured for web.");
        reject(error);
        return;
      }

      // One Tap can dismiss/skip without ever calling the credential callback — settle exactly once.
      let settled = false;
      let fallbackOverlay = null;
      const cleanupFallback = () => {
        if (fallbackOverlay && fallbackOverlay.parentNode) {
          fallbackOverlay.parentNode.removeChild(fallbackOverlay);
        }
        fallbackOverlay = null;
      };
      const settleResolve = () => {
        if (settled) return;
        settled = true;
        cleanupFallback();
        resolve();
      };
      const settleReject = (err) => {
        if (settled) return;
        settled = true;
        cleanupFallback();
        reject(err instanceof Error ? err : new Error(String(err || "Google Sign-In cancelled")));
      };

      const handleCredentialResponse = async (response) => {
        try {
          console.log("App.js - Google Sign-In callback received");

          const credential = response.credential;
          console.log("App.js - Credential received (first 50 chars):", credential?.substring(0, 50));

          const parts = credential.split(".");
          if (parts.length !== 3) {
            throw new Error("Invalid credential format");
          }

          const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
          console.log("App.js - Decoded Google JWT payload:", {
            email: payload.email,
            name: payload.name,
            picture: payload.picture,
          });
          console.log("[GooglePhoto] JWT payload.picture =", payload.picture);

          const userInfo = {
            user: {
              email: payload.email,
              name: payload.name,
              givenName: payload.given_name,
              familyName: payload.family_name,
              photo: payload.picture,
              id: payload.sub,
            },
            idToken: credential,
          };

          console.log("App.js - User info extracted:", userInfo);
          console.log("[GooglePhoto] userInfo.user.photo =", userInfo.user.photo);

          try {
            await completeGoogleSocialAuth(navigation, userInfo, credential, {
              clearStorage: mode === "signUp",
              authRouteParams,
            });
            settleResolve();
          } catch (socialErr) {
            console.error("App.js - Web Google social auth error:", socialErr);
            const title = mode === "signUp" ? "Sign Up Failed" : "Sign In Failed";
            showUserAlert(title, socialErr.message || "Please try again.");
            settleReject(socialErr);
          }
        } catch (error) {
          console.error("App.js - Error processing Google Sign-In:", error);
          showUserAlert("Sign In Failed", error.message || "Please try again.");
          settleReject(error);
        }
      };

      // Never auto_select on an explicit button press — after logout Google One Tap often
      // suppresses/auto-cancels and (with RN-web's no-op Alert) looks like "spin then nothing".
      window.google.accounts.id.initialize({
        client_id: webClientId,
        callback: handleCredentialResponse,
        auto_select: false,
        cancel_on_tap_outside: true,
        use_fedcm_for_prompt: false,
      });

      const showGoogleButtonFallback = (reason) => {
        console.log("App.js - One Tap unavailable, showing Google button fallback:", reason);
        cleanupFallback();
        const overlay = document.createElement("div");
        overlay.setAttribute("data-ec-google-fallback", "1");
        overlay.style.cssText =
          "position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;padding:24px;";
        const card = document.createElement("div");
        card.style.cssText =
          "background:#fff;border-radius:12px;padding:24px;max-width:360px;width:100%;text-align:center;font-family:system-ui,sans-serif;box-shadow:0 8px 32px rgba(0,0,0,0.2);";
        card.innerHTML =
          `<p style="margin:0 0 8px;font-size:18px;font-weight:600;color:#111">Sign in with Google</p>` +
          `<p style="margin:0 0 16px;font-size:14px;color:#444">Choose your account to continue.</p>`;
        const btnHost = document.createElement("div");
        btnHost.style.cssText = "display:flex;justify-content:center;margin-bottom:12px;";
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.textContent = "Cancel";
        cancelBtn.style.cssText =
          "margin-top:4px;border:0;background:transparent;color:#666;font-size:14px;cursor:pointer;padding:8px;";
        cancelBtn.onclick = () => settleReject(new Error("Google Sign-In cancelled"));
        card.appendChild(btnHost);
        card.appendChild(cancelBtn);
        overlay.appendChild(card);
        overlay.addEventListener("click", (e) => {
          if (e.target === overlay) settleReject(new Error("Google Sign-In cancelled"));
        });
        document.body.appendChild(overlay);
        fallbackOverlay = overlay;
        window.google.accounts.id.renderButton(btnHost, {
          type: "standard",
          theme: "outline",
          size: "large",
          text: mode === "signUp" ? "signup_with" : "signin_with",
          shape: "rectangular",
          width: 280,
        });
      };

      console.log("App.js - Triggering Google Sign-In");
      window.google.accounts.id.prompt((notification) => {
        console.log("App.js - Prompt notification:", notification);
        if (notification.isNotDisplayed()) {
          const reason = notification.getNotDisplayedReason?.() || "unknown";
          console.log("App.js - Prompt not displayed, reason:", reason);
          showGoogleButtonFallback(reason);
        } else if (notification.isSkippedMoment()) {
          const reason = notification.getSkippedReason?.() || "unknown";
          console.log("App.js - Prompt skipped, reason:", reason);
          // user_cancel / tap_outside: treat as cancel; otherwise fall back to button.
          if (reason === "user_cancel" || reason === "tap_outside") {
            settleReject(new Error("Google Sign-In was cancelled."));
            return;
          }
          showGoogleButtonFallback(reason);
        } else if (notification.isDismissedMoment()) {
          const reason = notification.getDismissedReason?.() || "unknown";
          console.log("App.js - Prompt dismissed, reason:", reason);
          // credential_returned: callback will settle the Promise — do not reject here.
          if (reason === "credential_returned") return;
          settleReject(new Error("Google Sign-In was dismissed. Try email instead."));
        }
      });
    } catch (error) {
      console.error("App.js - Error initializing Google Sign-In:", error);
      showUserAlert("Error", "Failed to initialize Google Sign-In. Please try again.");
      reject(error);
    }
  };

  const signInHandler = useCallback(
    async (navigation, authRouteParams = {}) => {
      console.log("App.js - Google Sign In Pressed - signInHandler - Starting");
      console.log("App.js - Platform:", isWeb ? "Web" : "Native");

      // Handle web Google Sign-In differently
      if (isWeb) {
        console.log("App.js - Web platform: Using Google Identity Services");
        try {
          await handleWebGoogleSignIn(navigation, authRouteParams);
        } catch (error) {
          console.error("App.js - Web Google Sign-In error:", error);
          // One Tap / overlay already surfaced most failures; avoid double alerts for cancel.
          const msg = String(error?.message || "");
          if (!/cancel|dismissed/i.test(msg)) {
            showUserAlert("Sign In Failed", msg || "Please try again.");
          }
        }
        return;
      }

      // Native Google Sign-In
      if (!GoogleSignin) {
        showUserAlert("Not Available", "Google Sign-In is not available. Please use email/password login.");
        return;
      }

      if (!googleSignInReadyRef.current) {
        try {
          await ensureGoogleSignInConfigured();
          setGoogleReady(true);
        } catch (configErr) {
          console.error("App.js - Google Sign-In not ready:", configErr);
          showUserAlert("Not Ready", "Google Sign-In is still starting up. Please try again in a moment.");
          return;
        }
      }

      try {
        await GoogleSignin.hasPlayServices();

        // Prefer cached Google session when valid; otherwise show the account picker.
        let userInfo = null;
        try {
          const silent = await GoogleSignin.signInSilently();
          if (silent?.user?.id || silent?.user?.email) {
            userInfo = silent;
            console.log("App.js - Google Sign In via silent session");
          }
        } catch (_) {
          userInfo = null;
        }
        if (!userInfo) {
          userInfo = await GoogleSignin.signIn();
          console.log("App.js - Google Sign In successful:", userInfo);
        }
        console.log("[GooglePhoto] native SignIn userInfo.user.photo =", userInfo?.user?.photo);

        let tokens;
        try {
          tokens = await GoogleSignin.getTokens();
        } catch (tokenErr) {
          console.warn("App.js - getTokens failed after silent; forcing interactive sign-in", tokenErr?.message || tokenErr);
          try {
            await GoogleSignin.signOut();
          } catch (_) {}
          userInfo = await GoogleSignin.signIn();
          tokens = await GoogleSignin.getTokens();
        }
        await completeGoogleSocialAuth(navigation, userInfo, tokens.accessToken, {
          clearStorage: false,
          authRouteParams,
        });
      } catch (err) {
        console.error("App.js - Google Sign In error:", err);
        if (statusCodes) {
          if (err.code === statusCodes.SIGN_IN_CANCELLED) {
            // User cancelled the login flow
            return;
          }
          if (err.code === statusCodes.IN_PROGRESS) {
            // Sign in is in progress already
            showUserAlert("Sign In In Progress", "Please wait for the current sign in process to complete.");
            return;
          }
        }
        showUserAlert("Sign In Failed", err?.message || "Please try again.");
      }
    },
    [handleWebGoogleSignIn, ensureGoogleSignInConfigured, setGoogleReady],
  );

  const signUpHandler = useCallback(
    async (navigation, authRouteParams = {}) => {
      console.log("App.js - signUpHandler - Google Button Pressed");

      if (isWeb) {
        try {
          await handleWebGoogleSignUp(navigation, authRouteParams);
        } catch (error) {
          console.error("App.js - Web Google Sign-Up error:", error);
        }
        return;
      }

      if (!GoogleSignin) {
        Alert.alert("Not Available", "Google Sign-In is not available. Please use email/password sign up.");
        return;
      }

      if (!googleSignInReadyRef.current) {
        try {
          await ensureGoogleSignInConfigured();
          setGoogleReady(true);
        } catch (configErr) {
          console.error("App.js - Google Sign-Up not ready:", configErr);
          Alert.alert("Not Ready", "Google Sign-In is still starting up. Please try again in a moment.");
          return;
        }
      }

      try {
        await GoogleSignin.hasPlayServices();
        // Do not signOut first — keeps the previous Google account available for one-tap.
        const userInfo = await GoogleSignin.signIn();
        console.log("App.js - Google Sign Up successful:", userInfo);
        console.log("[GooglePhoto] native SignUp userInfo.user.photo =", userInfo?.user?.photo);
        const tokens = await GoogleSignin.getTokens();
        await completeGoogleSocialAuth(navigation, userInfo, tokens.accessToken, {
          clearStorage: true,
          authRouteParams,
        });
      } catch (err) {
        console.error("App.js - Google Sign Up error:", err);
        if (statusCodes) {
          if (err.code === statusCodes.SIGN_IN_CANCELLED) {
            console.log("App.js - User cancelled the sign-in flow");
            return;
          }
          if (err.code === statusCodes.IN_PROGRESS) {
            Alert.alert("Sign In In Progress", "Please wait for the current sign in process to complete.", [{ text: "OK" }]);
            return;
          }
        }
        Alert.alert("Sign Up Failed", "Unable to create account. Please try again.", [{ text: "OK" }]);
      }
    },
    [handleWebGoogleSignUp, ensureGoogleSignInConfigured, setGoogleReady],
  );

  /** Soft auth errors (Apple/Google provider UI) — never take down the whole app via setError. */
  const handleAuthProviderError = useCallback((message) => {
    showUserAlert("Sign In Failed", typeof message === "string" && message ? message : "Something went wrong. Please try again.");
  }, []);

  const handleAppleSignIn = useCallback(async (userInfo, navigation, authRouteParams = {}) => {
    await completeAppleAuthSession(navigation, userInfo, {
      clearStorage: false,
      failureAlertTitle: "Apple Sign In",
      authRouteParams,
    });
  }, []);

  const handleAppleSignUp = useCallback(async (userInfo, navigation, authRouteParams = {}) => {
    await completeAppleAuthSession(navigation, userInfo, {
      clearStorage: true,
      failureAlertTitle: "Apple Sign Up",
      authRouteParams,
    });
  }, []);

  const resumeAppleWebOAuthIfNeeded = useCallback(async () => {
    const payload = appleWebOAuthResumePayload;
    if (!payload) {
      // Stale suppress from an aborted Apple redirect (no callback payload this load).
      setSuppressScanAutoConnect(false);
      return;
    }
    appleWebOAuthResumePayload = null;
    const nav = navigationRef.current;
    if (!nav) {
      console.warn("App.js - Apple web OAuth resume: navigation not ready");
      setSuppressScanAutoConnect(false);
      return;
    }
    if (payload.error) {
      setSuppressScanAutoConnect(false);
      showUserAlert("Apple Sign-In", payload.error);
      return;
    }
    if (!payload.userInfo) {
      setSuppressScanAutoConnect(false);
      return;
    }

    const pending = payload.pending && typeof payload.pending === "object" ? payload.pending : {};
    const { mode, returnPath, savedAt, ...authRouteParams } = pending;
    const isSignUp = mode === "signUp" || !!pending.returnToScanLanding;
    console.log("App.js - resuming Apple web OAuth", { isSignUp, authRouteParams });
    try {
      if (isSignUp) {
        await handleAppleSignUp(payload.userInfo, nav, authRouteParams);
      } else {
        await handleAppleSignIn(payload.userInfo, nav, authRouteParams);
      }
    } catch (e) {
      console.error("App.js - Apple web OAuth resume failed:", e);
      showUserAlert("Apple Sign-In", e?.message || "Something went wrong. Please try again.");
    } finally {
      // Allow ScanLanding auto-nav again after we own the post-auth destination.
      setSuppressScanAutoConnect(false);
    }
  }, [handleAppleSignIn, handleAppleSignUp]);

  if (loading) {
    console.log("App.js - Showing loading screen");
    return (
      <SafeAreaProvider>
        <View style={styles.centeredContainer}>
          <ActivityIndicator size='large' color='#0000ff' />
          <Text style={{ marginTop: 10 }}>Loading...</Text>
        </View>
      </SafeAreaProvider>
    );
  }

  if (error) {
    console.error("App.js - Showing error screen:", error);
    return (
      <SafeAreaProvider>
        <View style={styles.centeredContainer}>
          <Text style={{ color: "red", marginBottom: 10 }}>Error: {error}</Text>
          <TouchableOpacity onPress={() => void dismissInitError()}>
            <Text>Dismiss</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaProvider>
    );
  }

  console.log("App.js - Rendering main App component with initialRoute:", initialRoute);

  // Add error boundary wrapper
  if (error) {
    console.error("App.js - Error state:", error);
  }

  // Configure linking for web URL routing (include stack screens that are used on web so history / popstate
  // does not dispatch RESET with a state missing `routes` — see BaseRouter RESET / useLinking).
  const linkingScreensConfig = {
    Home: "",
    NewConnection: {
      path: "newconnection/:profile_uid?",
      parse: {
        profile_uid: (profile_uid) => profile_uid,
      },
    },
    // /scan/:profile_uid accepts either a vanity slug (`pmarathay`) or legacy uid (`110-000288`).
    // ScanLanding resolves slugs → profile_uid via GET userprofileinfo/ec/:slug.
    ScanLanding: {
      path: "scan/:profile_uid",
      parse: {
        profile_uid: (profile_uid) => {
          try {
            return decodeURIComponent(String(profile_uid || "").trim());
          } catch {
            return String(profile_uid || "").trim();
          }
        },
      },
    },
    // Separate from /scan/:id so "View Connection" on a contact Profile does not rewrite the
    // browser URL into the QR-scan namespace (that made Back feel like a logout / lost session).
    ConnectWithMe: {
      path: "connection/:profileUid",
      parse: {
        profileUid: (profileUid) => profileUid,
        mode: (mode) => mode,
      },
    },
    ConnectLink: {
      path: "connect",
      parse: {
        profile_uid: (profile_uid) => profile_uid,
      },
    },
    Login: "login",
    SignUp: "signup",
    Reactivate: "reactivate",
    ResetPassword: {
      path: "reset-password",
      parse: {
        token: (token) => token,
      },
    },
    // Public vanity URLs: smartlinks360.com/sl/{profile_personal_url}
    // returnTo / searchState stay as in-memory nav params only (not in the public URL).
    Profile: {
      path: "sl/:profile_personal_url",
      parse: {
        profile_personal_url: (v) => normalizePersonalUrl(v),
      },
      stringify: {
        profile_personal_url: (v) => normalizePersonalUrl(v),
      },
    },
    Connect: "network",
    Search: "search",
    Feed: "feed",
    FeedMap: "feed-map",
    PostLink: { path: "post/:kind/:uid" },
    Events: "events",
    EventDetail: "event/:event_uid",
    CreateEvent: "create-event",
    Settings: "settings",
    Account: "account",
    Inbox: "inbox",
    Chat: {
      path: "chat",
      parse: {
        conversation_uid: (v) => v,
        other_uid: (v) => v,
        other_name: (v) => v,
        other_image: (v) => v,
      },
    },
    BusinessProfile: {
      path: "business/:business_uid",
      parse: {
        business_uid: (v) => (v != null ? String(v) : ""),
      },
    },
    BusinessSetup: "business-setup",
    EditProfile: "edit-profile",
    EditCapability: "edit-capability",
    EditNeed: "edit-need",
    EditGiftRegistry: "edit-gift-registry",
    EditExperience: "edit-experience",
    EditEducation: "edit-education",
    EditAbout: "edit-about",
    EditExtras: "edit-extras",
    VerifyPhone: "verify-phone",
    ShoppingCart: "cart",
    EveryCircleMap: "map",
    // Twilio A2P public URLs: /privacyPolicy, /terms, /sms-consent (aliases kept for older links)
    PrivacyPolicy: "privacyPolicy",
    TermsAndConditions: "terms",
    SmsConsent: "sms-consent",
    ChildSafety: "child-safety",
    DeleteAccountInfo: "delete-account",
  };

  const linking = {
    prefixes: [
      "everycircle://",
      "https://smartlinks360.com",
      "https://www.smartlinks360.com",
      "http://smartlinks360.com",
      "https://everycircle.com",
      "http://everycircle.com",
      "http://localhost:8081",
      "http://127.0.0.1:8081",
    ],
    config: {
      screens: linkingScreensConfig,
    },
    getStateFromPath(path, options) {
      try {
        // Apple OAuth callback — URL should already be rewritten by consumeAppleWebCallbackFromLocation.
        // Safety: never leave the user on an unmatched /auth/apple/callback route.
        const pathOnly = String(path || "").split(/[?#]/)[0];
        if (isAppleWebCallbackPath(pathOnly)) {
          const pendingReturn = appleWebOAuthResumePayload?.pending?.returnPath;
          if (pendingReturn) {
            const cleaned = String(pendingReturn).replace(/^\//, "");
            return parsePathToNavigationState(cleaned, options) || { routes: [{ name: "Home" }] };
          }
          return { routes: [{ name: "Home" }] };
        }
        // Legacy guest-connect URLs from an earlier deploy (/scan/:uid/connect).
        const legacy = String(path || "").match(/^\/?scan\/([^/?#]+)\/connect\/?/i);
        if (legacy) {
          const profileUid = decodeURIComponent(legacy[1]);
          const modeMatch = String(path || "").match(/[?&]mode=([^&]+)/i);
          const mode = modeMatch ? decodeURIComponent(modeMatch[1]) : "guest";
          return {
            routes: [{ name: "ConnectWithMe", params: { profileUid, mode } }],
          };
        }
        // Legacy profile links: /profile?profile_uid=110-000354&returnTo=Connect
        const legacyProfile = String(path || "").match(/^\/?profile\/?/i);
        if (legacyProfile) {
          const query = String(path || "").includes("?") ? String(path || "").split("?")[1] : "";
          const params = new URLSearchParams(query);
          const profileUid = String(params.get("profile_uid") || "").trim();
          const returnTo = String(params.get("returnTo") || "").trim();
          const personalUrl = normalizePersonalUrl(params.get("profile_personal_url") || "");
          if (personalUrl) {
            return {
              routes: [
                {
                  name: "Profile",
                  params: {
                    profile_personal_url: personalUrl,
                    ...(profileUid ? { profile_uid: profileUid } : {}),
                    ...(returnTo ? { returnTo } : {}),
                  },
                },
              ],
            };
          }
          if (profileUid) {
            return {
              routes: [
                {
                  name: "Profile",
                  params: {
                    profile_uid: profileUid,
                    ...(returnTo ? { returnTo } : {}),
                  },
                },
              ],
            };
          }
        }
        // Legacy / alternate public legal paths (Twilio + older deploys).
        const normalizedPath = String(path || "").replace(/^\//, "").split(/[?#]/)[0];
        const legalAliases = {
          "privacy-policy": "PrivacyPolicy",
          privacypolicy: "PrivacyPolicy",
          "terms-and-conditions": "TermsAndConditions",
          "terms-and-condition": "TermsAndConditions",
          "sms-consent": "SmsConsent",
          smsconsent: "SmsConsent",
        };
        const aliasScreen = legalAliases[normalizedPath.toLowerCase()];
        if (aliasScreen) {
          return { routes: [{ name: aliasScreen }] };
        }
        const state = parsePathToNavigationState(path, options);
        if (state == null) return undefined;
        if (!state.routes || !Array.isArray(state.routes) || state.routes.length === 0) {
          return undefined;
        }
        return state;
      } catch (e) {
        console.warn("App.js linking getStateFromPath failed:", path, e?.message);
        return undefined;
      }
    },
    getPathFromState(state, options) {
      const withLeadingSlash = (path) => {
        if (path == null || path === "") return path;
        return path.startsWith("/") ? path : `/${path}`;
      };
      try {
        // IMPORTANT: return a root-absolute path (leading `/`). history.pushState treats
        // `sl/slug` as relative to the current URL, so from `/sl/old` it becomes `/sl/sl/slug`.
        const route = state?.routes?.[state.index];
        if (route?.name === "Profile") {
          const personalUrl = normalizePersonalUrl(route.params?.profile_personal_url);
          if (personalUrl) {
            return `/sl/${personalUrl}`;
          }
          // Viewing someone else by uid only — do NOT emit /profile?profile_uid=…
          // (that caused a visible flash before ProfileScreen setParams the vanity slug).
          // Keep the previous screen's URL until /sl/:slug is known.
          const profileUid = String(route.params?.profile_uid || "").trim();
          if (profileUid && state.index > 0) {
            const priorState = {
              ...state,
              index: state.index - 1,
              routes: state.routes.slice(0, state.index),
            };
            const priorPath = stringifyNavigationStateToPath(priorState, options);
            if (priorPath) return withLeadingSlash(priorPath);
          }
          // Own profile (no uid / no slug yet)
          return "/profile";
        }
        return withLeadingSlash(stringifyNavigationStateToPath(state, options));
      } catch (e) {
        console.warn("App.js linking getPathFromState failed:", e?.message);
        return withLeadingSlash(stringifyNavigationStateToPath(state, options));
      }
    },
  };

  // Handle navigation state changes to enforce terms acceptance and cookies
  const onNavigationStateChange = async (state) => {
    if (!state) return;

    // Get current route name
    const getCurrentRoute = (navState) => {
      if (!navState || !Array.isArray(navState.routes) || typeof navState.index !== "number") return null;
      const route = navState.routes[navState.index];
      if (!route) return null;
      if (route.state) {
        return getCurrentRoute(route.state);
      }
      return route.name;
    };

    const currentRouteName = getCurrentRoute(state);
    console.log("App.js - Current route:", currentRouteName);

    // Cookie consent is a website concern (GDPR/CCPA). Native apps do not show
    // cookie prompts and do not gate features on cookie consent (Apple 5.1.2(i)).
    const loggedInUserUid = ((await AsyncStorage.getItem("user_uid")) || "").trim();
    reportLoggedIn(!!loggedInUserUid);
    // A shared post link opened while signed out: once signed in, open that post.
    const signInScreens = ["Login", "SignUp", "UserInfo", "AccountType", "VerifyPhone", "Reactivate", "PostLink"];
    if (loggedInUserUid && currentRouteName && !signInScreens.includes(currentRouteName)) {
      const pendingPost = takePostLink();
      if (pendingPost) {
        console.log("App.js - opening shared post after sign-in:", pendingPost);
        setTimeout(() => navigationRef.current?.navigate("PostLink", pendingPost), 0);
      }
    }
    if (SHOW_COOKIE_CONSENT_UI && loggedInUserUid && syncedCookiesUserRef.current !== loggedInUserUid) {
      syncedCookiesUserRef.current = loggedInUserUid;
      syncAllowCookiesForUser(loggedInUserUid).catch((e) => console.log("App.js - cookie consent sync failed:", e));
    } else if (!loggedInUserUid) {
      syncedCookiesUserRef.current = null;
    }

    // Check terms acceptance and cookies status from AsyncStorage (in case they changed)
    const termsStatus = await AsyncStorage.getItem("termsAccepted");
    const termsAcceptedValue = termsStatus !== null ? JSON.parse(termsStatus) : true;
    setTermsAccepted(termsAcceptedValue);

    let cookiesAllowedValue = true;
    if (SHOW_COOKIE_CONSENT_UI) {
      const cookiesStatus = await AsyncStorage.getItem("allowCookies");
      cookiesAllowedValue = cookiesStatus !== null ? JSON.parse(cookiesStatus) : true;
    }

    // Allowed screens when cookies are not allowed (web only; native apps skip this gate)
    const cookiesAllowedScreens = [
      "Settings",
      "ScanLanding",
      "ConnectWithMe",
      "Profile", // public /sl/:slug vanity profiles for logged-out viewers
      "EveryCircleMap",
      "PrivacyPolicy",
      "TermsAndConditions",
      "SmsConsent",
      "ChildSafety",
      "DeleteAccountInfo",
      "HowItWorksScreen",
      "Login",
      "SignUp",
      "ResetPassword",
    ];

    // Allowed screens when terms are not accepted
    const termsAllowedScreens = [
      "Home",
      "Login",
      "SignUp",
      "Reactivate",
      "ResetPassword",
      "Settings",
      "TermsAndConditions",
      "PrivacyPolicy",
      "SmsConsent",
      "ChildSafety",
      "DeleteAccountInfo",
      "HowItWorksScreen",
      "ScanLanding",
      "ConnectWithMe",
      "Profile", // public /sl/:slug vanity profiles for logged-out viewers
      "EveryCircleMap",
      "BusinessProfile",
    ];

    // If cookies not allowed and trying to access any screen except Settings (web only)
    if (SHOW_COOKIE_CONSENT_UI && !cookiesAllowedValue && !cookiesAllowedScreens.includes(currentRouteName)) {
      console.log("App.js - Cookies not allowed, redirecting to Settings");

      // Show alert explaining the restriction
      const message = "Please allow cookies in Settings to access this feature.";
      if (isWeb) {
        window.alert(message);
      } else {
        Alert.alert("Cookies Required", message);
      }

      // Navigate to Settings
      if (navigationRef.current) {
        navigationRef.current.navigate("Settings");
      }
      return; // Exit early
    }

    // If terms not accepted and trying to access restricted screen, redirect to Settings
    if (!termsAcceptedValue && !termsAllowedScreens.includes(currentRouteName)) {
      console.log("App.js - Terms not accepted, redirecting to Settings");

      // Show alert explaining the restriction
      const message = "Please accept the Terms and Conditions in Settings to access this feature.";
      if (isWeb) {
        window.alert(message);
      } else {
        Alert.alert("Terms Required", message);
      }

      // Navigate to Settings
      if (navigationRef.current) {
        navigationRef.current.navigate("Settings");
      }
    }
  };

  return (
    <TextNodeErrorBoundary>
      <DarkModeProvider>
        <SessionProfileProvider>
          <UnreadProvider>
            <NearbyAlertProvider>
              <View style={styles.appRoot}>
                <NavigationContainer
                  ref={navigationRef}
                  linking={linking}
                  onReady={() => {
                    console.log("App.js - NavigationContainer ready");
                    void resumeAppleWebOAuthIfNeeded();
                  }}
                  onStateChange={onNavigationStateChange}
                >
                  <Stack.Navigator initialRouteName={initialRoute} screenOptions={{ headerShown: false }}>
                    <Stack.Screen name='Home' component={HomeScreen} />
                    <Stack.Screen
                      name='Login'
                      children={(props) => (
                        <LoginScreen
                          {...props}
                          googleSignInReady={googleSignInReady}
                          onGoogleSignIn={() => signInHandler(props.navigation, props.route?.params)}
                          onAppleSignIn={(userInfo) => handleAppleSignIn(userInfo, props.navigation, props.route?.params)}
                          onError={handleAuthProviderError}
                        />
                      )}
                    />
                    <Stack.Screen
                      name='SignUp'
                      children={(props) => (
                        <SignUpScreen
                          {...props}
                          googleSignInReady={googleSignInReady}
                          onGoogleSignUp={() => signUpHandler(props.navigation, props.route?.params)}
                          onAppleSignUp={(userInfo) => handleAppleSignUp(userInfo, props.navigation, props.route?.params)}
                          onError={handleAuthProviderError}
                        />
                      )}
                    />
                    <Stack.Screen name='HowItWorksScreen' component={HowItWorksScreen} />
                    <Stack.Screen name='ContactUs' component={ContactUsScreen} />
                    <Stack.Screen name='UserInfo' component={UserInfoScreen} />
                    <Stack.Screen name='AccountType' component={AccountTypeScreen} />
                    <Stack.Screen name='Profile' component={ProfileScreen} />
                    <Stack.Screen name='ProfileModeration' component={ProfileModerationScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='EditProfile' component={EditProfileScreen} />
                    <Stack.Screen name='EditCapability' component={EditCapabilityScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='EditNeed' component={EditNeedScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='EditGiftRegistry' component={EditGiftRegistryScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='EditExperience' component={EditExperienceScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='EditEducation' component={EditEducationScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='EditAbout' component={EditAboutScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='EditExtras' component={EditExtrasScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='Settings' component={SettingsScreen} />
                    <Stack.Screen name='Account' component={AccountScreen} />
                    <Stack.Screen name='Connect' component={ConnectScreen} />
                    <Stack.Screen name='ConnectWithMe' component={ConnectWithMeScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='Events' component={EventsScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='EventDetail' component={EventDetailScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='CreateEvent' component={CreateEventScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='Search' component={SearchScreen} />
                    <Stack.Screen name='Feed' component={FeedScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='FeedMap' component={FeedMapScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='PostLink' component={PostLinkScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='BusinessSetup' component={BusinessSetupController} />
                    <Stack.Screen name='BusinessProfile' component={BusinessProfileScreen} />
                    <Stack.Screen name='BusinessModeration' component={BusinessModerationScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='ChangePassword' component={ChangePasswordScreen} />
                    <Stack.Screen name='ResetPassword' component={ResetPasswordScreen} />
                    <Stack.Screen name='VerifyPhone' component={VerifyPhoneScreen} />
                    <Stack.Screen name='DeleteAccount' component={DeleteAccountScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='Reactivate' component={ReactivateScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='SearchTab' component={SearchTab} />

                    <Stack.Screen name='TermsAndConditions' component={TermsAndConditionsScreen} options={{ title: "Terms & Conditions" }} />
                    <Stack.Screen name='PrivacyPolicy' component={PrivacyPolicyScreen} options={{ title: "Privacy Policy" }} />
                    <Stack.Screen name='SmsConsent' component={SmsConsentScreen} options={{ title: "SMS Consent" }} />
                    <Stack.Screen name='ChildSafety' component={ChildSafetyScreen} options={{ title: "Child Safety" }} />
                    <Stack.Screen name='DeleteAccountInfo' component={DeleteAccountInfoScreen} options={{ title: "How to Delete Your Account" }} />
                    <Stack.Screen name='EditBusinessProfile' component={EditBusinessProfileScreen} />
                    <Stack.Screen name='ShoppingCart' component={ShoppingCartScreen} />
                    <Stack.Screen name='ReviewBusiness' component={ReviewBusinessScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='ReviewDetail' component={ReviewDetailScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='WishDetail' component={WishDetailScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='OfferingDetail' component={OfferingDetailScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='WishResponses' component={WishResponsesScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='OfferingResponses' component={OfferingResponsesScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='ConnectLink' component={ConnectLinkScreenWrapper} />
                    <Stack.Screen name='NewConnection' component={NewConnectionScreen} />
                    <Stack.Screen
                      name='ScanLanding'
                      options={{ contentStyle: { backgroundColor: "#ECEEF5" } }}
                      children={(props) => {
                        // route.params.profile_uid may be a vanity slug (`pmarathay`) or legacy uid.
                        // ScanLanding resolves slugs and passes authParams with the real profile_uid.
                        const scanParams = {
                          ...props.route?.params,
                          returnToScanLanding: true,
                          referralProfileUid: props.route?.params?.referralProfileUid || props.route?.params?.profile_uid,
                        };
                        return (
                          <ScanLandingScreen
                            {...props}
                            googleSignInReady={googleSignInReady}
                            onGoogleSignUp={(extraParams) => signUpHandler(props.navigation, { ...scanParams, ...extraParams })}
                            onAppleSignUp={(userInfo, extraParams) =>
                              handleAppleSignUp(userInfo, props.navigation, { ...scanParams, ...extraParams })
                            }
                          />
                        );
                      }}
                    />
                    <Stack.Screen name='QRScanner' component={QRScannerScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='Inbox' component={InboxScreen} />
                    <Stack.Screen name='Chat' component={ChatScreen} />
                    <Stack.Screen name='AddReviewSearch' component={AddReviewSearchScreen} options={{ headerShown: false }} />
                    <Stack.Screen name='EveryCircleMap' component={EveryCircleMapScreen} options={{ headerShown: false }} />
                  </Stack.Navigator>
                </NavigationContainer>
                <MessageNotificationBanner
                  onOpen={(conversationUid, senderUid, senderName, senderImage) => {
                    if (navigationRef.current) {
                      navigationRef.current.navigate("Chat", {
                        conversation_uid: conversationUid,
                        other_uid: senderUid,
                        other_name: senderName,
                        other_image: senderImage || null,
                      });
                    }
                  }}
                />
                <RootNearbyAlertBanner navigationRef={navigationRef} />
                {SHOW_COOKIE_CONSENT_UI ? <CookieConsentBanner navigationRef={navigationRef} /> : null}
              </View>
            </NearbyAlertProvider>
          </UnreadProvider>
        </SessionProfileProvider>
      </DarkModeProvider>
    </TextNodeErrorBoundary>
  );
}

const styles = StyleSheet.create({
  appRoot: {
    flex: 1,
    alignSelf: "stretch",
  },
  centeredContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
});
