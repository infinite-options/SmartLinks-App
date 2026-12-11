//SettingsScreen.js
import React, { useState, useEffect, useRef, useCallback } from "react";
import { View, Text, StyleSheet, TouchableOpacity, SafeAreaView, ScrollView, Alert, Modal, ActivityIndicator, TextInput } from "react-native";
import { MaterialIcons, Ionicons } from "@expo/vector-icons";
import { useNavigation, useRoute, useFocusEffect } from "@react-navigation/native";
import { useTabRefresh } from "../hooks/useTabRefresh";
import { CommonActions } from "@react-navigation/native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import FeedbackPopup from "../components/FeedbackPopup";
import HowItWorksScreen from "./HowItWorksScreen";
import MiniCard from "../components/MiniCard";
import MicroCard from "../components/MicroCard";
import NearbyLocationPrivacyModal from "../components/NearbyLocationPrivacyModal";
import ReferralSearch from "../components/ReferralSearch";
import { DEFAULT_NEARBY_SETTINGS as INITIAL_NEARBY_SETTINGS, loadNearbySettings, normalizeCircleTypesMap, subscribeNearbySettings, syncNearbySettingsToServer, formatLocationPrivacySettingsSummary } from "../utils/nearbySettings";
import { CIRCLE_GROUP_OPTIONS } from "../utils/relationshipTypes";
import { resetSharedAblyClient } from "../utils/ablyClient";
import {
  startLiveLocationSharing as startLiveLocationSharingSession,
  stopLiveLocationSharing as stopLiveLocationSharingSession,
  subscribeLiveLocationSharingStatus,
  getLiveLocationSharingStatus,
} from "../utils/liveLocationSharing";
import { clearUserProfileCacheStorage, getSessionProfile, refreshSessionProfileFromNetwork } from "../utils/sessionProfile";
import { clearSessionAsyncStorage } from "../utils/clearAppAsyncStorage";
import { TRANSACTIONS_RETURNS_DECLINED_ENDPOINT, USER_PROFILE_INFO_ENDPOINT, BUSINESS_CLAIM_ENDPOINT, USER_INFO_ENDPOINT, SMS_CONSENT_NOTIFY_ENDPOINT, CHANGE_REFERRAL_ENDPOINT } from "../apiConfig";
import { normalizePersonalUrl, isValidPersonalUrl, PERSONAL_URL_MIN_LEN, PERSONAL_URL_MAX_LEN } from "../utils/profilePersonalUrl";
import SmsOptInForm from "../components/SmsOptInForm";
import PhoneOtpVerifyModal from "../components/PhoneOtpVerifyModal";
import PhoneVerifiedBadge from "../components/PhoneVerifiedBadge";
import {
  isValidMobilePhone,
  parseSmsOptIn,
  SMS_OPT_IN_CONFIRMATION,
  SMS_OPT_IN_FIELD,
} from "../utils/smsConsent";
import {
  digitsForPhoneApi,
  fetchAuthMe,
  formatUsPhoneDisplay,
  formatPhoneNumberInput,
  persistPhoneIdentity,
} from "../utils/phoneVerification";

/** Zero / root node — users under this can set a referral once from Settings. */
const ZERO_NODE_UID = "110-000001";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { logoutCircleSession } from "../utils/authSession";
import { openSkedul } from "../utils/openSkedul";
import { enforceTempPasswordGraceFromUserRow } from "../utils/tempPasswordGrace";
import { loadPrivacyMode, setPrivacyMode } from "../utils/privacyMode";
import { setAllowCookies as persistAllowCookies, subscribeAllowCookies, persistServerCookieConsentForCurrentUser, SHOW_COOKIE_CONSENT_UI } from "../utils/cookieConsent";
import { fetchModerationReviewQueue, fetchOfferingModerationDetail, reviewOfferingModeration } from "../utils/offeringModeration";
import { fetchSeekingModerationReviewQueue, fetchSeekingModerationDetail, reviewSeekingModeration } from "../utils/seekingModeration";
import { fetchProfileModerationReviewQueue, fetchProfileModerationDetail, reviewProfileModeration } from "../utils/profileModeration";
import { getPersonalDisplayFlags } from "../utils/profileAudience";
import { fetchBusinessModerationReviewQueue, fetchBusinessModerationDetail, reviewBusinessModeration } from "../utils/businessModeration";
import OfferingReviewDetailPanel from "../components/OfferingReviewDetailPanel";
import SeekingReviewDetailPanel from "../components/SeekingReviewDetailPanel";
import ProfileReviewDetailPanel from "../components/ProfileReviewDetailPanel";
import BusinessReviewDetailPanel from "../components/BusinessReviewDetailPanel";
import {
  classifyBannerAdUid,
  clearSearchBannerAdTarget,
  loadSearchBannerAdTarget,
  saveSearchBannerAdTarget,
  resolveSearchBannerAdCard,
} from "../utils/searchBannerAd";

const isWeb = typeof window !== "undefined" && typeof document !== "undefined";

// Native Google session — sign out on logout so the next Google login is a clean interactive flow.
let GoogleSignin = null;
if (!isWeb) {
  try {
    const googleSigninModule = require("@react-native-google-signin/google-signin");
    GoogleSignin = googleSigninModule.GoogleSignin;
  } catch (e) {
    console.warn("GoogleSignin not available:", e.message);
  }
}

import BottomNavBar from "../components/BottomNavBar";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import { SL, getScreenTheme } from "../config/smartLinksTheme";
import { EDIT_PROFILE_PILL, EDIT_PROFILE_PILL_TEXT } from "../utils/editProfileFormChrome";
import QRCode from "react-native-qrcode-svg";
import { useDarkMode } from "../contexts/DarkModeContext";
import { useUnread } from "../contexts/UnreadContext";
import { getHeaderColor, getHeaderColors } from "../config/headerColors";
import { SHOW_NETWORK_DEBUG_UI, SETTINGS_NETWORK_DEBUG_MODE_KEY } from "../config/networkDebug";
import versionData from "../version.json";
import Constants from "expo-constants";
import appConfig from "../config";

/** LoginScreen-style helpers for dev API key fingerprint (partial, for debugging). */
function getApiKeyLastTwoDigits(clientId) {
  if (!clientId) return "Not set";
  const match = clientId.match(/(.+)\.apps\.googleusercontent\.com$/);
  if (match) return "..." + match[1].slice(-2);
  return "..." + clientId.slice(-2);
}

function getApiKeyFirstFourDigits(clientId) {
  if (!clientId) return "Not set";
  const match = clientId.match(/([\w-]+)-([\w]+)\.apps\.googleusercontent\.com$/);
  if (match) return match[2].slice(0, 4);
  const fallback = clientId.split("-")[1];
  return fallback ? fallback.slice(0, 4) : "Not found";
}

// Color constants for Settings screen
const COLORS = {
  // Primary colors
  primary: "#4B2E83", // Settings header purple
  primaryTransparent: "rgba(75, 46, 131, 0.5)", // 50% opacity purple (headers / toggles)

  // Light mode colors
  lightBackground: "#fff",
  lightText: "#000",
  lightSecondaryText: "#333",
  lightTertiaryText: "#555",
  lightQuaternaryText: "#666",
  lightIconColor: "#666",
  lightBorderColor: "#000",
  lightBorderColorLight: "#ddd",
  lightGroupBackground: "#F5F5F5",
  lightGroupHeaderBackground: "#f0f0f0",
  lightModalBackground: "#fff",
  lightQrBackground: "#f8f8f8",

  // Dark mode colors
  darkBackground: "#1a1a1a",
  darkItemBackground: "#333",
  darkText: "#fff",
  darkSecondaryText: "#ccc",
  darkTertiaryText: "#999",
  darkGroupBackground: "#2d2d2d",
  darkBorderColor: "#444",
  darkModalBackground: "#333",

  // Warning/Alert colors
  warningRed: "#FF6B6B",

  // Modal overlay
  modalOverlay: "rgba(0,0,0,0.4)",

  // Cancel button
  cancelButtonBackground: "#ccc",
};

// Default settings for Messages Privacy — persisted server-side on profile_personal
// (profile_personal_messages_receive_from + profile_personal_messages_receive_types +
//  profile_personal_messages_off + profile_personal_messages_allow_transaction).
// UI is a single "Who can send me messages" radio. Transaction-related messages
// (purchases / offerings / seeking) are always allowed (allow_transaction forced on).
const DEFAULT_MESSAGES_SETTINGS = {
  receiveFrom: "everyone", // who can message me: 'everyone' | 'specific' (My Circles)
  receiveFromTypes: { professional: true, personal: true },
};

/** UI radio key derived from server flags. Legacy `all_circles` → `specific` (My Circles). */
function messagesWhoCanSendKey(messagesOff, receiveFrom) {
  if (messagesOff) return "no_one";
  if (receiveFrom === "all_circles") return "specific";
  return receiveFrom || DEFAULT_MESSAGES_SETTINGS.receiveFrom;
}

/** Treat 1 / "1" / true as on; missing/empty defaults to `defaultValue`. */
function parseProfileBoolFlag(value, defaultValue = false) {
  if (value === undefined || value === null || value === "") return defaultValue;
  return value === 1 || value === "1" || value === true;
}

/** "personal" -> { professional: false, personal: true }; legacy "friends,family" folds into its group; empty/missing -> all true (default). */
function parseCircleTypesCsv(csv) {
  return normalizeCircleTypesMap(csv ? String(csv) : null);
}

// --- Live location sharing duration label (logic in utils/liveLocationSharing) ---

/** Two tappable labels (Edit Profile–style) instead of a Switch. */
function SettingsBoolPills({ value, onValueChange, leftLabel, rightLabel, darkMode, variant = "yesNo" }) {
  const leftOn = !value;
  const rightOn = value;
  const leftBgStyle = variant === "background" ? (leftOn ? styles.togglePillThemeLight : null) : leftOn ? styles.togglePillActiveRed : null;
  const rightBgStyle = variant === "background" ? (rightOn ? styles.togglePillThemeDark : null) : rightOn ? styles.togglePillActiveGreen : null;
  const leftTextActiveStyle = variant === "background" && leftOn ? styles.togglePillTextDarkEmphasis : leftOn ? styles.togglePillTextActive : null;
  const rightTextActiveStyle = rightOn ? styles.togglePillTextActive : null;

  return (
    <View style={styles.settingsToggleRow}>
      <TouchableOpacity onPress={() => value !== false && onValueChange(false)} style={[styles.togglePill, leftBgStyle]} accessibilityRole='button' accessibilityState={{ selected: leftOn }}>
        <Text style={[styles.togglePillText, darkMode && !leftOn && styles.darkTogglePillText, leftTextActiveStyle]} numberOfLines={1}>
          {leftLabel}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={() => value !== true && onValueChange(true)} style={[styles.togglePill, rightBgStyle]} accessibilityRole='button' accessibilityState={{ selected: rightOn }}>
        <Text style={[styles.togglePillText, darkMode && !rightOn && styles.darkTogglePillText, rightTextActiveStyle]} numberOfLines={1}>
          {rightLabel}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

export default function SettingsScreen() {
  const navigation = useNavigation();
  const route = useRoute();
  const { user, profile_uid } = route.params || {};
  const [shareLocationActive, setShareLocationActive] = useState(false);
  const [shareLocationUntil, setShareLocationUntil] = useState(null); // Date | null
  const { darkMode, toggleDarkMode } = useDarkMode();
  /** Light gray in light mode, white in dark — avoids icons staying dark on dark backgrounds */
  const settingsMenuIconColor = darkMode ? "#ffffff" : COLORS.lightIconColor;
  const { reinitialize, hasUnread, unreadMessageCount } = useUnread();
  const [allowCookies, setAllowCookies] = useState(true);
  const [termsAccepted, setTermsAccepted] = useState(true);
  const [displayEmail, setDisplayEmail] = useState(true);
  const [displayPhoneNumber, setDisplayPhoneNumber] = useState(false);
  const [qrModalVisible, setQrModalVisible] = useState(false);
  const [personalProfileData, setPersonalProfileData] = useState(null);
  const [termsWarningVisible, setTermsWarningVisible] = useState(false);
  const [cookiesWarningVisible, setCookiesWarningVisible] = useState(false);
  const [showInformation, setShowInformation] = useState(true);
  const [showSettings, setShowSettings] = useState(true);
  const [networkDebugMode, setNetworkDebugMode] = useState(false);
  const [privacyModeEnabled, setPrivacyModeEnabled] = useState(true);
  /** False until user_role fetch finishes — avoid wiping Admin prefs while isAdmin is still default false. */
  const [adminResolved, setAdminResolved] = useState(false);

  const [showFeedbackPopup, setShowFeedbackPopup] = useState(false);

  const [nearbyPrivacyModalVisible, setNearbyPrivacyModalVisible] = useState(false);

  // Customize URL (profile_personal_url) — Settings row + modal
  const [personalUrl, setPersonalUrl] = useState("");
  const [customizeUrlModalVisible, setCustomizeUrlModalVisible] = useState(false);
  const [draftPersonalUrl, setDraftPersonalUrl] = useState("");
  const [urlError, setUrlError] = useState("");
  const [savingUrl, setSavingUrl] = useState(false);

  // Messages Privacy (who can message me) — persisted server-side
  const [messagesSettings, setMessagesSettings] = useState(DEFAULT_MESSAGES_SETTINGS);
  const [messagesPrivacyModalVisible, setMessagesPrivacyModalVisible] = useState(false);
  /** Show spinner on Save only after save has been in-flight a bit (avoids flash on fast saves). */
  const [showMessagesPrivacySaveSpinner, setShowMessagesPrivacySaveSpinner] = useState(false);
  // Backend: profile_personal_messages_off — UI maps this to "No one"
  const [messagesOff, setMessagesOff] = useState(false);
  // Backend: profile_personal_messages_allow_transaction — always forced ON from Settings UI
  const [messagesAllowTransaction, setMessagesAllowTransaction] = useState(true);
  // SMS consent + phone verification (Twilio A2P) — Messages Privacy modal only
  const [smsPhoneNumber, setSmsPhoneNumber] = useState("");
  const [acceptSms, setAcceptSms] = useState(false);
  const [savedAcceptSms, setSavedAcceptSms] = useState(false);
  const [smsSaving, setSmsSaving] = useState(false);
  const [smsPhoneVerified, setSmsPhoneVerified] = useState(false);
  const savedSmsPhoneDigitsRef = useRef("");
  const [showPhoneOtpModal, setShowPhoneOtpModal] = useState(false);
  const [otpModalPhone, setOtpModalPhone] = useState("");

  useEffect(() => {
    if (!smsSaving) {
      setShowMessagesPrivacySaveSpinner(false);
      return undefined;
    }
    const timer = setTimeout(() => setShowMessagesPrivacySaveSpinner(true), 450);
    return () => clearTimeout(timer);
  }, [smsSaving]);

  // One-time referral change (only when currently under the zero node)
  const [referredBy, setReferredBy] = useState(null);
  const [showChangeReferralModal, setShowChangeReferralModal] = useState(false);
  const [changingReferral, setChangingReferral] = useState(false);

  // Live location sharing — watcher/timer/Ably alerts live in utils/liveLocationSharing
  // (shared with Connect). Banner delivery is owned by NearbyAlertProvider.

  // Nearby share / receive settings — ref for callbacks, state for rendering
  const nearbySettingsRef = useRef(INITIAL_NEARBY_SETTINGS);
  const [nearbySettings, setNearbySettings] = useState(INITIAL_NEARBY_SETTINGS);

  const settingsFeedbackInstructions = "Instructions for Settings";

  // Define custom questions for the Account page
  const settingsFeedbackQuestions = ["Settings - Question 1?", "Settings - Question 2?", "Settings - Question 3?"];

  // Admin tools — gated by backend user_role === "ADMIN"
  const [isAdmin, setIsAdmin] = useState(false);

  const [showAdminSection, setShowAdminSection] = useState(false);
  const [adminReturns, setAdminReturns] = useState([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState(null);
  const [resolveModalVisible, setResolveModalVisible] = useState(false);
  const [resolvingItem, setResolvingItem] = useState(null);
  const [resolvedInFavorOf, setResolvedInFavorOf] = useState({}); // uid -> 'buyer' | 'seller'

  const [adminClaims, setAdminClaims] = useState([]);
  const [claimsLoading, setClaimsLoading] = useState(false);
  const [showClaimsSection, setShowClaimsSection] = useState(false);
  const [adminOfferings, setAdminOfferings] = useState([]);
  const [offeringsLoading, setOfferingsLoading] = useState(false);
  const [showOfferingsSection, setShowOfferingsSection] = useState(false);
  const [offeringReviewModalVisible, setOfferingReviewModalVisible] = useState(false);
  const [offeringReviewItem, setOfferingReviewItem] = useState(null);
  const [offeringReviewDetail, setOfferingReviewDetail] = useState(null);
  const [offeringReviewNote, setOfferingReviewNote] = useState("");
  const [offeringReviewLoading, setOfferingReviewLoading] = useState(false);
  const [offeringReviewSubmitting, setOfferingReviewSubmitting] = useState(false);
  const [adminSeeking, setAdminSeeking] = useState([]);
  const [seekingLoading, setSeekingLoading] = useState(false);
  const [showSeekingSection, setShowSeekingSection] = useState(false);
  const [seekingReviewModalVisible, setSeekingReviewModalVisible] = useState(false);
  const [seekingReviewItem, setSeekingReviewItem] = useState(null);
  const [seekingReviewDetail, setSeekingReviewDetail] = useState(null);
  const [seekingReviewNote, setSeekingReviewNote] = useState("");
  const [seekingReviewLoading, setSeekingReviewLoading] = useState(false);
  const [seekingReviewSubmitting, setSeekingReviewSubmitting] = useState(false);
  const [adminProfiles, setAdminProfiles] = useState([]);
  const [profilesLoading, setProfilesLoading] = useState(false);
  const [showProfilesSection, setShowProfilesSection] = useState(false);
  const [profileReviewModalVisible, setProfileReviewModalVisible] = useState(false);
  const [profileReviewItem, setProfileReviewItem] = useState(null);
  const [profileReviewDetail, setProfileReviewDetail] = useState(null);
  const [profileReviewNote, setProfileReviewNote] = useState("");
  const [profileReviewLoading, setProfileReviewLoading] = useState(false);
  const [profileReviewSubmitting, setProfileReviewSubmitting] = useState(false);
  const [adminBusinesses, setAdminBusinesses] = useState([]);
  const [businessesLoading, setBusinessesLoading] = useState(false);
  const [showBusinessesSection, setShowBusinessesSection] = useState(false);
  const [businessReviewModalVisible, setBusinessReviewModalVisible] = useState(false);
  const [businessReviewItem, setBusinessReviewItem] = useState(null);
  const [businessReviewDetail, setBusinessReviewDetail] = useState(null);
  const [businessReviewNote, setBusinessReviewNote] = useState("");
  const [businessReviewLoading, setBusinessReviewLoading] = useState(false);
  const [businessReviewSubmitting, setBusinessReviewSubmitting] = useState(false);
  const [hideChangePassword, setHideChangePassword] = useState(false);

  // Admin: Search banner ad target (110 person / 200 business)
  const [showBannerAdSection, setShowBannerAdSection] = useState(false);
  const [bannerAdUidInput, setBannerAdUidInput] = useState("");
  const [bannerAdSavedTarget, setBannerAdSavedTarget] = useState(null);
  const [bannerAdPreview, setBannerAdPreview] = useState(null);
  const [bannerAdLoading, setBannerAdLoading] = useState(false);
  const [bannerAdError, setBannerAdError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const userUid = ((await AsyncStorage.getItem("user_uid")) || "").trim();
        if (!userUid) {
          if (!cancelled) {
            setIsAdmin(false);
            setAdminResolved(true);
          }
          return;
        }
        const response = await fetch(`${USER_INFO_ENDPOINT}/${encodeURIComponent(userUid)}`);
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (!cancelled) {
            setIsAdmin(false);
            setAdminResolved(true);
          }
          return;
        }
        const row = Array.isArray(result?.result) ? result.result[0] : (result?.result ?? result?.data ?? result);
        if (await enforceTempPasswordGraceFromUserRow(row)) {
          if (!cancelled) setAdminResolved(true);
          return;
        }
        if (!cancelled) {
          setIsAdmin(row?.user_role === "ADMIN");
          setAdminResolved(true);
        }
      } catch (_) {
        if (!cancelled) {
          setIsAdmin(false);
          setAdminResolved(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadBannerAdAdminState = useCallback(async () => {
    setBannerAdError("");
    try {
      const target = await loadSearchBannerAdTarget();
      setBannerAdSavedTarget(target);
      if (target?.uid) {
        setBannerAdUidInput(target.uid);
        setBannerAdLoading(true);
        try {
          const card = await resolveSearchBannerAdCard();
          if (card) {
            setBannerAdPreview(card);
            setBannerAdSavedTarget(card);
          } else if (target.user || target.business) {
            setBannerAdPreview(target);
          } else {
            setBannerAdPreview(null);
          }
        } catch (e) {
          if (target.user || target.business) {
            setBannerAdPreview(target);
          } else {
            setBannerAdPreview(null);
            setBannerAdError(e?.message || "Could not load saved banner target");
          }
        } finally {
          setBannerAdLoading(false);
        }
      } else {
        setBannerAdPreview(null);
      }
    } catch (_) {
      setBannerAdSavedTarget(null);
      setBannerAdPreview(null);
    }
  }, []);

  // Restore saved banner target whenever Admin opens Settings (not only when the section expands).
  useEffect(() => {
    if (isAdmin) loadBannerAdAdminState();
  }, [isAdmin, loadBannerAdAdminState]);

  useFocusEffect(
    useCallback(() => {
      if (isAdmin) loadBannerAdAdminState();
    }, [isAdmin, loadBannerAdAdminState]),
  );

  const applyBannerAdUid = useCallback(
    async (uid, { announce = false } = {}) => {
      const normalized = String(uid || "").trim();
      setBannerAdError("");
      if (!normalized) {
        setBannerAdError("Enter a person (110-…) or business (200-…) UID");
        return;
      }
      if (!classifyBannerAdUid(normalized)) {
        setBannerAdError("UID must start with 110 (person) or 200 (business)");
        return;
      }
      setBannerAdLoading(true);
      try {
        const target = await saveSearchBannerAdTarget(normalized);
        setBannerAdSavedTarget(target);
        setBannerAdPreview(target);
        setBannerAdUidInput(normalized);
        if (announce) {
          if (typeof window !== "undefined" && typeof window.alert === "function") {
            window.alert("Search banner ad saved on this device.");
          } else {
            Alert.alert("Saved", "Search banner ad updated on this device.");
          }
        }
      } catch (e) {
        setBannerAdError(e?.message || "Could not save banner ad");
      } finally {
        setBannerAdLoading(false);
      }
    },
    [],
  );

  const handleBannerAdPreview = useCallback(async () => {
    // Preview also persists so Search updates without a separate Save step.
    await applyBannerAdUid(bannerAdUidInput, { announce: false });
  }, [applyBannerAdUid, bannerAdUidInput]);

  const handleBannerAdSave = useCallback(async () => {
    await applyBannerAdUid(bannerAdUidInput, { announce: true });
  }, [applyBannerAdUid, bannerAdUidInput]);

  const handleBannerAdClear = useCallback(async () => {
    setBannerAdError("");
    setBannerAdLoading(true);
    try {
      await clearSearchBannerAdTarget();
      setBannerAdSavedTarget(null);
      setBannerAdPreview(null);
      setBannerAdUidInput("");
    } catch (e) {
      setBannerAdError(e?.message || "Could not clear banner ad");
    } finally {
      setBannerAdLoading(false);
    }
  }, []);

  // on mount, pull saved values
  useEffect(() => {
    (async () => {
      const e = await AsyncStorage.getItem("displayEmail");
      const p = await AsyncStorage.getItem("displayPhone");
      const t = await AsyncStorage.getItem("termsAccepted");
      const c = await AsyncStorage.getItem("allowCookies");
      const isThirdPartyAuth = await AsyncStorage.getItem("isThirdPartyAuth");

      if (e !== null) setDisplayEmail(JSON.parse(e));
      if (p !== null) setDisplayPhoneNumber(JSON.parse(p));
      if (t !== null) setTermsAccepted(JSON.parse(t));
      if (c !== null) setAllowCookies(JSON.parse(c));
      if (isThirdPartyAuth !== null) setHideChangePassword(JSON.parse(isThirdPartyAuth));

      // Encrypt Data / Debug Mode: applied after admin role resolves (see effect below).
      await loadPrivacyMode();

      // Restore nearby share / receive settings and push to DB immediately
      // so the server-side consent check is always up-to-date on load.
      try {
        const parsed = await loadNearbySettings();
        nearbySettingsRef.current = parsed;
        setNearbySettings(parsed);
        void syncNearbySettingsToServer(parsed);
      } catch (_) {}
    })();
  }, []);

  // Admin: restore Encrypt Data + Debug Mode from storage. Non-admin: lock encryption on, debug off.
  useEffect(() => {
    if (!adminResolved) return undefined;
    let cancelled = false;
    (async () => {
      if (!isAdmin) {
        try {
          await AsyncStorage.setItem(SETTINGS_NETWORK_DEBUG_MODE_KEY, JSON.stringify(false));
        } catch (_) {
          /* ignore */
        }
        if (!cancelled) setNetworkDebugMode(false);
        await setPrivacyMode(true);
        if (!cancelled) setPrivacyModeEnabled(true);
        return;
      }
      try {
        const nd = await AsyncStorage.getItem(SETTINGS_NETWORK_DEBUG_MODE_KEY);
        if (!cancelled) setNetworkDebugMode(nd !== null && JSON.parse(nd) === true);
      } catch (_) {
        if (!cancelled) setNetworkDebugMode(false);
      }
      const pm = await loadPrivacyMode();
      if (!cancelled) setPrivacyModeEnabled(pm);
    })();
    return () => {
      cancelled = true;
    };
  }, [adminResolved, isAdmin]);

  const [termsModalVisible, setTermsModalVisible] = useState(false);

  // Keep the "Allow Cookies" pill in sync if the choice is made from the bottom
  // consent banner (components/CookieConsentBanner.js) instead of this screen.
  useEffect(() => {
    if (!SHOW_COOKIE_CONSENT_UI) return undefined;
    return subscribeAllowCookies((value) => {
      if (value !== null) setAllowCookies(value);
    });
  }, []);

  const handleTermsToggle = async (value) => {
    if (!value) {
      // User is trying to turn off terms acceptance - show warning
      setTermsWarningVisible(true);
    } else {
      // User is accepting terms
      setTermsAccepted(true);
      await AsyncStorage.setItem("termsAccepted", JSON.stringify(true));
    }
  };

  const confirmTermsRejection = async () => {
    setTermsAccepted(false);
    await AsyncStorage.setItem("termsAccepted", JSON.stringify(false));
    setTermsWarningVisible(false);
  };

  const cancelTermsRejection = () => {
    setTermsWarningVisible(false);
    // Keep the switch in the "Yes" position
  };

  const handleCookiesToggle = async (value) => {
    if (!value) {
      // User is trying to turn off cookies - show warning
      setCookiesWarningVisible(true);
    } else {
      // User is accepting cookies
      setAllowCookies(true);
      await persistAllowCookies(true);
      await persistServerCookieConsentForCurrentUser(true);
    }
  };

  const confirmCookiesRejection = async () => {
    setAllowCookies(false);
    await persistAllowCookies(false);
    await persistServerCookieConsentForCurrentUser(false);
    setCookiesWarningVisible(false);
  };

  const cancelCookiesRejection = () => {
    setCookiesWarningVisible(false);
    // Keep the switch in the "Yes" position
  };

  const handleNetworkDebugMode = async (value) => {
    setNetworkDebugMode(value);
    try {
      await AsyncStorage.setItem(SETTINGS_NETWORK_DEBUG_MODE_KEY, JSON.stringify(value));
    } catch (e) {
      console.warn("Settings: failed to persist network debug mode", e);
    }
  };

  const handlePrivacyModeToggle = async (value) => {
    setPrivacyModeEnabled(value);
    await setPrivacyMode(value);
  };

  const handleLogout = async () => {
    // console.log("SettingsScreen.js - Logout Button pressed ==> handleLogout called");
    // console.log("SettingsScreen.js - Platform:", isWeb ? "Web" : "Native");

    // On web, use window.confirm() since Alert.alert with multiple buttons doesn't work
    // On native, use Alert.alert with proper buttons
    let userConfirmed = false;

    if (isWeb) {
      // console.log("SettingsScreen.js - Web platform: Using window.confirm()");
      userConfirmed = window.confirm("Are you sure you want to logout?");
      // console.log("SettingsScreen.js - User confirmed logout:", userConfirmed);
    } else {
      // On native, show Alert with buttons
      Alert.alert("Log Out", "Are you sure you want to log out?", [
        {
          text: "Cancel",
          style: "cancel",
          onPress: () => {
            // console.log("SettingsScreen.js - User cancelled log out");
          },
        },
        {
          text: "Log out",
          style: "destructive",
          onPress: async () => {
            userConfirmed = true;
            await performLogout();
          },
        },
      ]);
      return; // Return early on native, performLogout will be called from Alert callback
    }

    // On web, proceed with logout if confirmed
    if (userConfirmed) {
      await performLogout();
    } else {
      // console.log("SettingsScreen.js - User cancelled logout");
    }
  };

  const performLogout = async () => {
    try {
      // console.log("SettingsScreen.js - User confirmed logout - starting logout process");

      // Clear Google "remembered" session so the next Sign in with Google is not stuck in a
      // suppressed One Tap / stale silent-token state (spin → nothing).
      if (isWeb && typeof window !== "undefined") {
        try {
          window.google?.accounts?.id?.disableAutoSelect?.();
        } catch (_) {}
      } else if (GoogleSignin) {
        try {
          const isSignedIn = await GoogleSignin.isSignedIn();
          if (isSignedIn) {
            await GoogleSignin.signOut();
          }
        } catch (e) {
          console.warn("SettingsScreen - Google signOut on logout:", e?.message || e);
        }
      }

      await logoutCircleSession(fetch);
      await clearSessionAsyncStorage();
      // console.log("SettingsScreen.js - AsyncStorage cleared successfully");

      // Clear shared Ably client so next login reauths cleanly with new client_id.
      resetSharedAblyClient();
      await clearUserProfileCacheStorage();
      reinitialize().catch(() => {});

      // Reset dark mode to light mode when logging out
      toggleDarkMode(false);
      stopLiveLocationSharing();
      // console.log("SettingsScreen.js - Dark mode reset to light");

      // Navigate to Home screen using CommonActions.reset for reliable navigation
      // console.log("SettingsScreen.js - Navigating to Home screen");
      // console.log("SettingsScreen.js - Platform:", isWeb ? "Web" : "Native");

      // Use CommonActions.reset() which works reliably on both web and native
      // This ensures the navigation stack is properly cleared
      try {
        // console.log("SettingsScreen.js - Using CommonActions.reset() to navigate to Home");

        // On web, no need to wait since we're using window.confirm() which is synchronous
        navigation.dispatch(
          CommonActions.reset({
            index: 0,
            routes: [{ name: "Home" }],
          }),
        );
        // console.log("SettingsScreen.js - CommonActions.reset() dispatched successfully");
        // console.log("SettingsScreen.js - Logout completed successfully");
      } catch (navError) {
        console.error("SettingsScreen.js - Navigation error:", navError);
        console.error("SettingsScreen.js - Navigation error details:", navError.message, navError.stack);

        // Fallback: try direct navigation methods
        try {
          if (isWeb) {
            // On web, try replace or navigate
            if (typeof navigation.replace === "function") {
              navigation.replace("Home");
              // console.log("SettingsScreen.js - Fallback: navigation.replace() succeeded");
            } else {
              navigation.navigate("Home");
              // console.log("SettingsScreen.js - Fallback: navigation.navigate() succeeded");
            }
          } else {
            // On native, try reset
            navigation.reset({
              index: 0,
              routes: [{ name: "Home" }],
            });
            // console.log("SettingsScreen.js - Fallback: navigation.reset() succeeded");
          }
        } catch (fallbackError) {
          console.error("SettingsScreen.js - All navigation methods failed:", fallbackError);
          // Last resort on web: reload the page
          if (isWeb && typeof window !== "undefined") {
            // console.log("SettingsScreen.js - Using window.location.href as last resort");
            window.location.href = "/";
          } else {
            Alert.alert("Navigation Error", "Logged out successfully, but navigation failed. Please restart the app.");
          }
        }
      }
    } catch (error) {
      console.error("SettingsScreen.js - Logout error:", error);
      console.error("SettingsScreen.js - Error details:", error.message, error.stack);
      if (isWeb) {
        window.alert("Error: Failed to logout. Please try again.");
      } else {
        Alert.alert("Error", "Failed to logout. Please try again.");
      }
    }
  };

  const handleNavigateProfile = async () => {
    const profileId = await AsyncStorage.getItem("profile_uid");
    if (profileId) {
      navigation.navigate("Profile", { profile_uid: profileId, returnTo: "Settings" });
    } else {
      navigation.navigate("Profile");
    }
  };

  const applyProfileToSettings = useCallback((result) => {
    if (!result?.personal_info) return;
    const flags = getPersonalDisplayFlags(result.personal_info);
    const phone = result.personal_info.profile_personal_phone_number || "";
    setPersonalProfileData({
      firstName: result.personal_info.profile_personal_first_name || "",
      lastName: result.personal_info.profile_personal_last_name || "",
      email: result.user_email || "",
      phoneNumber: phone,
      phoneVerified: result.personal_info.phone_verified === true || result.personal_info.phone_verified === 1,
      tagLine: result.personal_info.profile_personal_tag_line || "",
      city: result.personal_info.profile_personal_city || "",
      state: result.personal_info.profile_personal_state || "",
      profileImage: result.personal_info.profile_personal_image || "",
      ...flags,
    });
    setSmsPhoneNumber(formatUsPhoneDisplay(phone));
    savedSmsPhoneDigitsRef.current = digitsForPhoneApi(phone);
    setSmsPhoneVerified(result.personal_info.phone_verified === true || result.personal_info.phone_verified === 1);
    {
      // Legacy `all_circles` → My Circles (`specific`) with all circle types.
      let receiveFrom = result.personal_info.profile_personal_messages_receive_from || DEFAULT_MESSAGES_SETTINGS.receiveFrom;
      let receiveFromTypes = parseCircleTypesCsv(result.personal_info.profile_personal_messages_receive_types);
      if (receiveFrom === "all_circles") {
        receiveFrom = "specific";
        receiveFromTypes = { ...DEFAULT_MESSAGES_SETTINGS.receiveFromTypes };
      }
      setMessagesSettings({ receiveFrom, receiveFromTypes });
    }
    setMessagesOff(parseProfileBoolFlag(result.personal_info.profile_personal_messages_off, false));
    setMessagesAllowTransaction(parseProfileBoolFlag(result.personal_info.profile_personal_messages_allow_transaction, true));
    const opted = parseSmsOptIn(result.personal_info.profile_personal_sms_opt_in);
    setAcceptSms(opted);
    setSavedAcceptSms(opted);
    setReferredBy((result.personal_info.profile_personal_referred_by || "").trim() || null);
    setPersonalUrl(normalizePersonalUrl(result.personal_info.profile_personal_url));
  }, []);

  const loadProfileForSettings = useCallback(async () => {
    try {
      let session = null;
      try {
        session = await refreshSessionProfileFromNetwork();
      } catch (networkErr) {
        console.warn("SettingsScreen - network profile refresh failed, using cache:", networkErr);
      }
      if (!session?.rawProfile) {
        session = await getSessionProfile({ forceRefresh: true });
      }
      applyProfileToSettings(session?.rawProfile);
      if (!session?.rawProfile) {
        session = await getSessionProfile({ forceRefresh: true });
      }
      applyProfileToSettings(session?.rawProfile);
    } catch (e) {
      console.error("Error loading profile for settings:", e);
    }
  }, [applyProfileToSettings]);

  useEffect(() => {
    loadProfileForSettings();
  }, [loadProfileForSettings]);

  const submitChangeReferral = useCallback(
    async (selectedUid, displayName) => {
      if (!selectedUid || changingReferral) return;
      setChangingReferral(true);
      try {
        const profileUid = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
        const response = await fetch(CHANGE_REFERRAL_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            profile_uid: profileUid || undefined,
            profile_personal_referred_by: selectedUid,
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.code >= 400) {
          const message = data.message || "Could not update referral. Please try again.";
          if (isWeb) window.alert(message);
          else Alert.alert("Error", message);
          return;
        }
        setReferredBy(selectedUid);
        setShowChangeReferralModal(false);
        try {
          await refreshSessionProfileFromNetwork();
        } catch (refreshErr) {
          console.warn("SettingsScreen - profile refresh after referral change failed:", refreshErr);
        }
        const successMsg = displayName ? `Your referral is now ${displayName}. This can only be set once.` : "Your referral was updated. This can only be set once.";
        if (isWeb) window.alert(successMsg);
        else Alert.alert("Referral updated", successMsg);
      } catch (e) {
        console.error("SettingsScreen - change referral error:", e);
        const message = "Could not update referral. Please try again.";
        if (isWeb) window.alert(message);
        else Alert.alert("Error", message);
      } finally {
        setChangingReferral(false);
      }
    },
    [changingReferral],
  );

  const handleReferralSelect = useCallback(
    (user) => {
      const selectedUid = user?.profile_personal_uid;
      if (!selectedUid || changingReferral) return;
      const fullName = `${user.profile_personal_first_name || ""} ${user.profile_personal_last_name || ""}`.trim();
      const confirmMessage = fullName ? `Set ${fullName} as your referral? You can only do this once.` : "Set this person as your referral? You can only do this once.";

      const confirmAndSubmit = () => submitChangeReferral(selectedUid, fullName || null);

      if (isWeb) {
        if (window.confirm(confirmMessage)) confirmAndSubmit();
      } else {
        Alert.alert("Confirm referral", confirmMessage, [
          { text: "Cancel", style: "cancel" },
          { text: "Confirm", onPress: confirmAndSubmit },
        ]);
      }
    },
    [changingReferral, submitChangeReferral],
  );

  const reloadSettingsScreen = useCallback(() => {
    void getLiveLocationSharingStatus().then(({ active, until }) => {
      setShareLocationActive(active);
      setShareLocationUntil(until);
    });
    void loadProfileForSettings();
  }, [loadProfileForSettings]);

  useTabRefresh("Settings", reloadSettingsScreen);

  useEffect(() => {
    return subscribeNearbySettings((settings) => {
      nearbySettingsRef.current = settings;
      setNearbySettings(settings);
    });
  }, []);

  // Keep Settings UI in sync with the shared live-location session.
  useEffect(() => {
    const unsubStatus = subscribeLiveLocationSharingStatus(({ active, until }) => {
      setShareLocationActive(active);
      setShareLocationUntil(until);
    });
    return () => {
      unsubStatus();
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      void getLiveLocationSharingStatus().then(({ active, until }) => {
        setShareLocationActive(active);
        setShareLocationUntil(until);
      });
      void AsyncStorage.getItem("termsAccepted").then((t) => {
        if (t !== null) setTermsAccepted(JSON.parse(t));
      });
    }, []),
  );

  // Stop live sharing (manual off, auto-off, or logout)
  const stopLiveLocationSharing = async () => {
    await stopLiveLocationSharingSession();
  };

  // Toggle ON handler — requests permission, sets expiry, patches immediately, starts watcher
  const startLiveLocationSharing = async () => {
    return Boolean(await startLiveLocationSharingSession());
  };

  // Location Privacy modal: stop sharing, or confirm enable from the same popup.
  const confirmShareLocation = async () => {
    return startLiveLocationSharing();
  };

  // Connect → Who's Nearby menu can deep-link into location privacy (now under Location Privacy).
  useFocusEffect(
    useCallback(() => {
      const action = route.params?.locationAction;
      if (!action) return;
      setShowSettings(true);
      if (action === "locationPrivacy") {
        setNearbyPrivacyModalVisible(true);
      }
      navigation.setParams({ locationAction: undefined });
    }, [route.params?.locationAction, navigation]),
  );

  const openCustomizeUrlModal = () => {
    setDraftPersonalUrl(personalUrl);
    setUrlError("");
    setCustomizeUrlModalVisible(true);
  };

  const handleDraftPersonalUrlChange = (value) => {
    // Force lowercase as the user types; strip whitespace.
    const next = String(value ?? "")
      .replace(/\s+/g, "")
      .toLowerCase();
    setDraftPersonalUrl(next);
    setUrlError("");
  };

  /**
   * PUT profile_personal_url (same endpoint as Edit Profile).
   * BE enforces uniqueness; on conflict show red warning and keep the modal open.
   */
  const handleCheckAndSavePersonalUrl = async () => {
    const slug = normalizePersonalUrl(draftPersonalUrl);
    if (!isValidPersonalUrl(slug)) {
      setUrlError(`URL must be ${PERSONAL_URL_MIN_LEN}–${PERSONAL_URL_MAX_LEN} lower case characters (letters, numbers, hyphen, underscore).`);
      return;
    }
    setSavingUrl(true);
    setUrlError("");
    setDraftPersonalUrl(slug);
    try {
      const profileUid = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
      if (!profileUid) throw new Error("Not logged in");

      // Same as current — nothing to save; just close.
      if (slug === normalizePersonalUrl(personalUrl)) {
        setCustomizeUrlModalVisible(false);
        return;
      }

      const payload = new FormData();
      payload.append("profile_uid", profileUid);
      payload.append("profile_personal_url", slug);
      const saveRes = await fetch(`${USER_PROFILE_INFO_ENDPOINT}?profile_uid=${encodeURIComponent(profileUid)}`, {
        method: "PUT",
        body: payload,
        headers: { Accept: "application/json" },
      });
      const saveResult = await saveRes.json().catch(() => ({}));
      const taken =
        saveRes.status === 409 ||
        saveResult.code === 409 ||
        /taken|already|unique|duplicate/i.test(String(saveResult.message || ""));
      if (!saveRes.ok || (saveResult.code != null && saveResult.code !== 200)) {
        if (taken) {
          setUrlError("That URL has already been taken. Please enter a different URL.");
          return;
        }
        throw new Error(saveResult.message || `Failed to update URL (${saveRes.status})`);
      }
      setPersonalUrl(slug);
      try {
        await refreshSessionProfileFromNetwork(profileUid);
      } catch (_) {}
      setCustomizeUrlModalVisible(false);
    } catch (e) {
      console.warn("SettingsScreen - save personal URL failed:", e?.message || e);
      setUrlError(e?.message || "Could not save your URL. Please try again.");
    } finally {
      setSavingUrl(false);
    }
  };

  const updateMessagesSettings = async (newSettings, { off = false } = {}) => {
    const previousSettings = messagesSettings;
    const previousOff = messagesOff;
    const previousAllow = messagesAllowTransaction;
    setMessagesSettings(newSettings);
    setMessagesOff(off);
    setMessagesAllowTransaction(true);
    try {
      const uid = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
      if (!uid) throw new Error("Not logged in");
      const formData = new FormData();
      formData.append("profile_uid", uid);
      formData.append("profile_personal_messages_receive_from", newSettings.receiveFrom);
      formData.append(
        "profile_personal_messages_receive_types",
        Object.keys(newSettings.receiveFromTypes)
          .filter((k) => newSettings.receiveFromTypes[k])
          .join(","),
      );
      formData.append("profile_personal_messages_off", off ? "1" : "0");
      // Purchases / offerings / seeking contact is always allowed.
      formData.append("profile_personal_messages_allow_transaction", "1");
      const res = await fetch(`${USER_PROFILE_INFO_ENDPOINT}?profile_uid=${encodeURIComponent(uid)}`, {
        method: "PUT",
        body: formData,
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || (result.code != null && result.code !== 200)) {
        throw new Error(result.message || `Failed to update: ${res.status}`);
      }
      // Keep session cache in sync so reopening Settings shows the saved values.
      await refreshSessionProfileFromNetwork(uid);
    } catch (e) {
      console.error("updateMessagesSettings failed:", e);
      setMessagesSettings(previousSettings);
      setMessagesOff(previousOff);
      setMessagesAllowTransaction(previousAllow);
      Alert.alert("Error", e?.message || "Could not update your messages privacy setting.");
    }
  };

  /** In-app DM audience only — independent of SMS consent. */
  const selectWhoCanSendMessages = (key) => {
    if (key === "no_one") {
      void updateMessagesSettings(messagesSettings, { off: true });
      return;
    }
    void updateMessagesSettings({ ...messagesSettings, receiveFrom: key }, { off: false });
  };

  const handleSmsPhoneChange = (value) => {
    const formatted = formatPhoneNumberInput(value);
    setSmsPhoneNumber(formatted);
    const digits = digitsForPhoneApi(formatted);
    if (digits.length === 10 && digits === savedSmsPhoneDigitsRef.current) {
      // Keep prior verified status when editing back to the saved number.
    } else {
      setSmsPhoneVerified(false);
    }
    // Consent must apply to a valid number entered above — clear if the number becomes invalid.
    if (acceptSms && !isValidMobilePhone(formatted)) {
      setAcceptSms(false);
    }
  };

  /** Persist SMS consent (+ phone). Used by the modal Save button. */
  const handleMessagesPrivacySave = async () => {
    if (acceptSms && !isValidMobilePhone(smsPhoneNumber)) {
      Alert.alert(
        "Mobile Number Required",
        "Please enter a valid mobile phone number above before accepting SMS/Text Messages.",
      );
      return;
    }
    setSmsSaving(true);
    try {
      const userUid = String((await AsyncStorage.getItem("user_uid")) || "").trim();
      const profileUid = String((await AsyncStorage.getItem("profile_uid")) || "").trim();
      if (!userUid) throw new Error("Not logged in");

      const nextDigits = digitsForPhoneApi(smsPhoneNumber);
      const phoneChanged = nextDigits !== savedSmsPhoneDigitsRef.current;

      if (!profileUid) throw new Error("Profile not found");

      const profilePayload = new FormData();
      profilePayload.append("profile_uid", profileUid);
      if (smsPhoneNumber) {
        profilePayload.append("profile_personal_phone_number", smsPhoneNumber);
      }
      profilePayload.append(SMS_OPT_IN_FIELD, acceptSms ? "1" : "0");
      const res = await fetch(USER_PROFILE_INFO_ENDPOINT, { method: "PUT", body: profilePayload });
      if (!res.ok) throw new Error("Could not save SMS preference");
      try {
        await refreshSessionProfileFromNetwork(profileUid);
      } catch (_) {}

      if (acceptSms !== savedAcceptSms) {
        try {
          await fetch(SMS_CONSENT_NOTIFY_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              phone_number: smsPhoneNumber,
              [SMS_OPT_IN_FIELD]: acceptSms ? "true" : "false",
            }),
          });
        } catch (notifyErr) {
          console.warn("SettingsScreen - SMS consent notify failed:", notifyErr?.message || notifyErr);
        }
        setSavedAcceptSms(acceptSms);
      }

      savedSmsPhoneDigitsRef.current = nextDigits;
      if (phoneChanged) {
        setSmsPhoneVerified(false);
        try {
          const me = await fetchAuthMe();
          const meDigits = digitsForPhoneApi(me.phone_number);
          if (meDigits) savedSmsPhoneDigitsRef.current = meDigits;
          setSmsPhoneVerified(Boolean(me.phone_verified) && meDigits === savedSmsPhoneDigitsRef.current);
        } catch (_) {}
      }

      setPersonalProfileData((prev) =>
        prev
          ? {
              ...prev,
              phoneNumber: smsPhoneNumber,
              phoneVerified: phoneChanged ? false : prev.phoneVerified,
            }
          : prev,
      );
      setMessagesPrivacyModalVisible(false);
    } catch (e) {
      console.warn("SettingsScreen - SMS consent save failed:", e?.message || e);
      Alert.alert("Error", e?.message || "Could not save SMS preference.");
    } finally {
      setSmsSaving(false);
    }
  };

  const renderMessagesPrivacyPhoneField = () => {
    const digits = digitsForPhoneApi(smsPhoneNumber);
    const hasPhone = digits.length === 10;
    const matchesSaved = hasPhone && digits === savedSmsPhoneDigitsRef.current;
    const showAsVerified = smsPhoneVerified && matchesSaved;
    const showVerifyCta = hasPhone && !showAsVerified;
    return (
      <>
        <View style={styles.messagesPrivacyPhoneLabelRow}>
          <Text style={[styles.messagesPrivacyPhoneLabel, darkMode && styles.darkItemText]}>Mobile Phone Number</Text>
          {hasPhone ? (
            showAsVerified ? (
              <PhoneVerifiedBadge showLabel size={14} />
            ) : (
              <Text style={[styles.messagesPrivacyPhoneUnverified, darkMode && styles.darkNearbySubText]}>Not verified</Text>
            )
          ) : null}
        </View>
        <View style={styles.messagesPrivacyPhoneRow}>
          <TextInput
            style={[styles.messagesPrivacyPhoneInput, darkMode && styles.messagesPrivacyPhoneInputDark]}
            value={smsPhoneNumber}
            onChangeText={handleSmsPhoneChange}
            placeholder='Mobile Phone Number'
            placeholderTextColor={darkMode ? "#999" : "#888"}
            keyboardType='phone-pad'
            maxLength={17}
            accessibilityLabel='Mobile Phone Number'
          />
          {showVerifyCta ? (
            <TouchableOpacity
              style={styles.messagesPrivacyVerifyButton}
              onPress={() => {
                setOtpModalPhone(smsPhoneNumber);
                setShowPhoneOtpModal(true);
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.messagesPrivacyVerifyButtonText}>Verify</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        <Text style={[styles.nearbyModalSubtitle, styles.messagesPrivacySubtitle, darkMode && styles.darkNearbySubText, { textAlign: "left", marginTop: 4, marginBottom: 6 }]}>
          Required to receive SMS/Text Messages at this number. Verify here before opting in.
        </Text>
      </>
    );
  };

  const fetchAdminReturns = async () => {
    setAdminLoading(true);
    setAdminError(null);
    try {
      const url = TRANSACTIONS_RETURNS_DECLINED_ENDPOINT;
      console.log("Fetching admin returns from:", url);
      const response = await fetch(url);
      console.log("Response status:", response.status);
      const result = await response.json();
      console.log("Admin returns result:", JSON.stringify(result));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setAdminReturns(Array.isArray(result?.data) ? result.data : []);
    } catch (e) {
      console.error("Admin returns fetch error:", e);
      setAdminError("Failed to load declined returns.");
    } finally {
      setAdminLoading(false);
    }
  };

  const fetchAdminClaims = async () => {
    setClaimsLoading(true);
    try {
      const response = await fetch(`${BUSINESS_CLAIM_ENDPOINT}?status=pending`);
      const result = await response.json();
      setAdminClaims(Array.isArray(result?.result) ? result.result : []);
    } catch (e) {
      console.error("Admin claims fetch error:", e);
    } finally {
      setClaimsLoading(false);
    }
  };

  const handleResolveClaim = async (claim_uid, action) => {
    console.log("handleResolveClaim called:", claim_uid, action);
    try {
      const response = await fetch(BUSINESS_CLAIM_ENDPOINT, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claim_uid, action }),
      });
      const result = await response.json();
      if (result.code === 200) {
        setAdminClaims((prev) => prev.filter((c) => c.claim_uid !== claim_uid));
        Alert.alert("Done", `Claim ${action} successfully.`);
      } else {
        Alert.alert("Error", result.message || "Failed to resolve claim.");
      }
    } catch (e) {
      console.error("Resolve claim error:", e);
      Alert.alert("Error", "Network error. Please try again.");
    }
  };

  const fetchAdminOfferings = async () => {
    setOfferingsLoading(true);
    try {
      const rows = await fetchModerationReviewQueue();
      setAdminOfferings(rows);
    } catch (e) {
      console.error("Admin offerings fetch error:", e);
      Alert.alert("Error", e?.message || "Failed to load offering review queue.");
    } finally {
      setOfferingsLoading(false);
    }
  };

  const openOfferingReview = async (item) => {
    const uid = item?.profile_expertise_uid || item?.expertise_uid;
    if (!uid) return;
    setOfferingReviewItem(item);
    setOfferingReviewDetail(null);
    setOfferingReviewNote("");
    setOfferingReviewModalVisible(true);
    setOfferingReviewLoading(true);
    try {
      const detail = await fetchOfferingModerationDetail(uid);
      setOfferingReviewDetail(detail);
    } catch (e) {
      console.error("Offering review detail error:", e);
      Alert.alert("Error", e?.message || "Failed to load offering details.");
      setOfferingReviewModalVisible(false);
    } finally {
      setOfferingReviewLoading(false);
    }
  };

  const handleOfferingReview = async (action) => {
    const uid = offeringReviewItem?.profile_expertise_uid || offeringReviewItem?.expertise_uid || offeringReviewDetail?.profile_expertise_uid;
    if (!uid) return;
    if (action === "reject" && !offeringReviewNote.trim()) {
      Alert.alert("Note required", "Please enter a note explaining the rejection for the offering owner.");
      return;
    }
    setOfferingReviewSubmitting(true);
    try {
      await reviewOfferingModeration({
        profileExpertiseUid: uid,
        action,
        note: offeringReviewNote.trim(),
      });
      setAdminOfferings((prev) => prev.filter((row) => (row.profile_expertise_uid || row.expertise_uid) !== uid));
      setOfferingReviewModalVisible(false);
      setOfferingReviewItem(null);
      setOfferingReviewDetail(null);
      Alert.alert("Done", `Offering ${action === "approve" ? "approved" : "rejected"} successfully.`);
    } catch (e) {
      console.error("Offering review submit error:", e);
      Alert.alert("Error", e?.message || "Failed to submit review.");
    } finally {
      setOfferingReviewSubmitting(false);
    }
  };

  const fetchAdminSeeking = async () => {
    setSeekingLoading(true);
    try {
      const rows = await fetchSeekingModerationReviewQueue();
      setAdminSeeking(rows);
    } catch (e) {
      console.error("Admin seeking fetch error:", e);
      Alert.alert("Error", e?.message || "Failed to load seeking review queue.");
    } finally {
      setSeekingLoading(false);
    }
  };

  const openSeekingReview = async (item) => {
    const uid = item?.profile_wish_uid || item?.wish_uid;
    if (!uid) return;
    setSeekingReviewItem(item);
    setSeekingReviewDetail(null);
    setSeekingReviewNote("");
    setSeekingReviewModalVisible(true);
    setSeekingReviewLoading(true);
    try {
      const detail = await fetchSeekingModerationDetail(uid);
      setSeekingReviewDetail(detail);
    } catch (e) {
      console.error("Seeking review detail error:", e);
      Alert.alert("Error", e?.message || "Failed to load seeking details.");
      setSeekingReviewModalVisible(false);
    } finally {
      setSeekingReviewLoading(false);
    }
  };

  const handleSeekingReview = async (action) => {
    const uid = seekingReviewItem?.profile_wish_uid || seekingReviewItem?.wish_uid || seekingReviewDetail?.profile_wish_uid;
    if (!uid) return;
    if (action === "reject" && !seekingReviewNote.trim()) {
      Alert.alert("Note required", "Please enter a note explaining the rejection for the seeking post owner.");
      return;
    }
    setSeekingReviewSubmitting(true);
    try {
      await reviewSeekingModeration({
        profileWishUid: uid,
        action,
        note: seekingReviewNote.trim(),
      });
      setAdminSeeking((prev) => prev.filter((row) => (row.profile_wish_uid || row.wish_uid) !== uid));
      setSeekingReviewModalVisible(false);
      setSeekingReviewItem(null);
      setSeekingReviewDetail(null);
      Alert.alert("Done", `Seeking post ${action === "approve" ? "approved" : "rejected"} successfully.`);
    } catch (e) {
      console.error("Seeking review submit error:", e);
      Alert.alert("Error", e?.message || "Failed to submit review.");
    } finally {
      setSeekingReviewSubmitting(false);
    }
  };

  const fetchAdminProfiles = async () => {
    setProfilesLoading(true);
    try {
      const rows = await fetchProfileModerationReviewQueue();
      setAdminProfiles(rows);
    } catch (e) {
      console.error("Admin profiles fetch error:", e);
      Alert.alert("Error", e?.message || "Failed to load profile review queue.");
    } finally {
      setProfilesLoading(false);
    }
  };

  const openProfileReview = async (item) => {
    const uid = item?.profile_personal_uid || item?.profile_uid;
    if (!uid) return;
    setProfileReviewItem(item);
    setProfileReviewDetail(null);
    setProfileReviewNote("");
    setProfileReviewModalVisible(true);
    setProfileReviewLoading(true);
    try {
      const detail = await fetchProfileModerationDetail(uid);
      setProfileReviewDetail(detail);
    } catch (e) {
      console.error("Profile review detail error:", e);
      Alert.alert("Error", e?.message || "Failed to load profile details.");
      setProfileReviewModalVisible(false);
    } finally {
      setProfileReviewLoading(false);
    }
  };

  const handleProfileReview = async (action) => {
    const uid =
      profileReviewItem?.profile_personal_uid ||
      profileReviewItem?.profile_uid ||
      profileReviewDetail?.profile_personal_uid ||
      profileReviewDetail?.profile?.profile_personal_uid ||
      profileReviewDetail?.personal_info?.profile_personal_uid;
    if (!uid) return;
    if (action === "reject" && !profileReviewNote.trim()) {
      Alert.alert("Note required", "Please enter a note explaining the rejection for the profile owner.");
      return;
    }
    setProfileReviewSubmitting(true);
    try {
      await reviewProfileModeration({
        profilePersonalUid: uid,
        action,
        note: profileReviewNote.trim(),
      });
      setAdminProfiles((prev) => prev.filter((row) => (row.profile_personal_uid || row.profile_uid) !== uid));
      setProfileReviewModalVisible(false);
      setProfileReviewItem(null);
      setProfileReviewDetail(null);
      Alert.alert("Done", `Profile ${action === "approve" ? "approved" : "rejected"} successfully.`);
    } catch (e) {
      console.error("Profile review submit error:", e);
      Alert.alert("Error", e?.message || "Failed to submit review.");
    } finally {
      setProfileReviewSubmitting(false);
    }
  };

  const fetchAdminBusinesses = async () => {
    setBusinessesLoading(true);
    try {
      const rows = await fetchBusinessModerationReviewQueue();
      setAdminBusinesses(rows);
    } catch (e) {
      console.error("Admin businesses fetch error:", e);
      Alert.alert("Error", e?.message || "Failed to load business review queue.");
    } finally {
      setBusinessesLoading(false);
    }
  };

  const openBusinessReview = async (item) => {
    const uid = item?.business_uid;
    if (!uid) return;
    setBusinessReviewItem(item);
    setBusinessReviewDetail(null);
    setBusinessReviewNote("");
    setBusinessReviewModalVisible(true);
    setBusinessReviewLoading(true);
    try {
      const detail = await fetchBusinessModerationDetail(uid);
      setBusinessReviewDetail(detail);
    } catch (e) {
      console.error("Business review detail error:", e);
      Alert.alert("Error", e?.message || "Failed to load business details.");
      setBusinessReviewModalVisible(false);
    } finally {
      setBusinessReviewLoading(false);
    }
  };

  const handleBusinessReview = async (action) => {
    const uid = businessReviewItem?.business_uid || businessReviewDetail?.business_uid || businessReviewDetail?.business?.business_uid;
    if (!uid) return;
    if (action === "reject" && !businessReviewNote.trim()) {
      Alert.alert("Note required", "Please enter a note explaining the rejection for the business owner.");
      return;
    }
    setBusinessReviewSubmitting(true);
    try {
      await reviewBusinessModeration({
        businessUid: uid,
        action,
        note: businessReviewNote.trim(),
      });
      setAdminBusinesses((prev) => prev.filter((row) => row.business_uid !== uid));
      setBusinessReviewModalVisible(false);
      setBusinessReviewItem(null);
      setBusinessReviewDetail(null);
      Alert.alert("Done", `Business ${action === "approve" ? "approved" : "rejected"} successfully.`);
    } catch (e) {
      console.error("Business review submit error:", e);
      Alert.alert("Error", e?.message || "Failed to submit review.");
    } finally {
      setBusinessReviewSubmitting(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: darkMode ? "#1a1a1a" : getScreenTheme("settings").pageBg }, darkMode && styles.darkContainer]}>
      <SmartLinksBrandHeader
        screen='settings'
        pageTitle='Settings'
        onTitlePress={() => setShowFeedbackPopup(true)}
        onSearchPress={() => navigation.navigate("Search")}
        onNotificationsPress={() => navigation.navigate("Connect")}
        onSettingsPress={() => navigation.navigate("Settings")}
        notificationCount={hasUnread ? unreadMessageCount || 1 : 0}
      />

      <SafeAreaView style={[styles.safeArea, { backgroundColor: darkMode ? "#1a1a1a" : getScreenTheme("settings").pageBg }, darkMode && styles.darkContainer]}>
        <ScrollView contentContainerStyle={styles.settingsContainer}>
          {/* Profile MicroCard at top */}
          {personalProfileData && (
            <TouchableOpacity activeOpacity={0.7} onPress={handleNavigateProfile}>
              <View style={{ marginBottom: 16 }}>
                <MicroCard user={personalProfileData} showRelationship={false} showOnline />
              </View>
            </TouchableOpacity>
          )}

          {/* SETTINGS Section Header - Outside Box */}
          <TouchableOpacity style={styles.settingsSectionHeader} onPress={() => setShowSettings(!showSettings)}>
            <Text style={styles.settingsSectionHeaderText}>SETTINGS (* Required)</Text>
            <Ionicons name={showSettings ? "chevron-up" : "chevron-down"} size={20} color={darkMode ? "#ffffff" : COLORS.lightText} />
          </TouchableOpacity>

          {/* Settings/Toggles Container */}
          {showSettings && (
            <View style={[styles.settingsGroupContainer, darkMode && styles.darkSettingsGroupContainer]}>
              {SHOW_COOKIE_CONSENT_UI ? (
                <View style={[styles.settingItem, darkMode && styles.darkSettingItem]}>
                  <View style={[styles.itemLabel, styles.itemLabelWithToggle]}>
                    <MaterialIcons name='cookie' size={20} style={styles.icon} color={settingsMenuIconColor} />
                    <Text style={[styles.itemText, darkMode && styles.darkItemText]}>
                      <Text style={{ fontWeight: "bold", color: darkMode ? COLORS.darkText : COLORS.lightText }}>Allow Cookies*</Text>
                    </Text>
                  </View>
                  <SettingsBoolPills value={allowCookies} onValueChange={handleCookiesToggle} leftLabel='No' rightLabel='Yes' darkMode={darkMode} />
                </View>
              ) : null}

              {/* Terms and Conditions */}
              <View style={[styles.settingItem, darkMode && styles.darkSettingItem]}>
                <TouchableOpacity style={[styles.itemLabel, styles.itemLabelWithToggle]} onPress={() => navigation.navigate("TermsAndConditions")} activeOpacity={0.7}>
                  <MaterialIcons name='description' size={20} style={styles.icon} color={settingsMenuIconColor} />
                  <Text style={[styles.itemText, darkMode && styles.darkItemText]}>
                    <Text style={{ fontWeight: "bold", color: darkMode ? COLORS.darkText : COLORS.lightText }}>Terms & Conditions*</Text>
                  </Text>
                </TouchableOpacity>
                <SettingsBoolPills value={termsAccepted} onValueChange={handleTermsToggle} leftLabel='Disagree' rightLabel='Agree' darkMode={darkMode} />
              </View>

              {/* Dark Mode */}
              <View style={[styles.settingItem, darkMode && styles.darkSettingItem]}>
                <View style={[styles.itemLabel, styles.itemLabelWithToggle]}>
                  <MaterialIcons name='brightness-2' size={20} style={styles.icon} color={settingsMenuIconColor} />
                  <Text style={[styles.itemText, darkMode && styles.darkItemText]}>
                    <Text style={{ fontWeight: "bold", color: darkMode ? COLORS.darkText : COLORS.lightText }}>Background</Text>
                  </Text>
                </View>
                <SettingsBoolPills value={darkMode} onValueChange={(v) => toggleDarkMode(v)} leftLabel='Light' rightLabel='Dark' darkMode={darkMode} variant='background' />
              </View>

              {/* Encrypt Data + Debug Mode — Admin only */}
              {isAdmin && (
                <>
                  <View style={[styles.settingItem, styles.settingItemWithHelp, darkMode && styles.darkSettingItem]}>
                    <View style={[styles.itemLabel, { flex: 1, marginRight: 10 }]}>
                      <MaterialIcons name='lock' size={20} style={styles.icon} color={privacyModeEnabled ? COLORS.primary : settingsMenuIconColor} />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.itemText, darkMode && styles.darkItemText]}>
                          <Text style={{ fontWeight: "bold", color: darkMode ? COLORS.darkText : COLORS.lightText }}>Encrypt Data</Text>
                        </Text>
                        <Text style={[styles.nearbySubText, darkMode && styles.darkNearbySubText]}>
                          {privacyModeEnabled ? "On: API responses encrypted on the wire" : "Off: plaintext API responses (Network tab)"}
                        </Text>
                      </View>
                    </View>
                    <SettingsBoolPills value={privacyModeEnabled} onValueChange={handlePrivacyModeToggle} leftLabel='Off' rightLabel='On' darkMode={darkMode} />
                  </View>

                  <View style={[styles.settingItem, darkMode && styles.darkSettingItem]}>
                    <View style={[styles.itemLabel, styles.itemLabelWithToggle]}>
                      <MaterialIcons name='bug-report' size={20} style={styles.icon} color={settingsMenuIconColor} />
                      <Text style={[styles.itemText, darkMode && styles.darkItemText]}>
                        <Text style={{ fontWeight: "bold", color: darkMode ? COLORS.darkText : COLORS.lightText }}>Debug Mode</Text>
                      </Text>
                    </View>
                    <SettingsBoolPills value={networkDebugMode} onValueChange={handleNetworkDebugMode} leftLabel='No' rightLabel='Yes' darkMode={darkMode} />
                  </View>
                </>
              )}

              {/* Customize URL — opens modal */}
              <TouchableOpacity
                style={[styles.settingItem, styles.settingItemWithHelp, darkMode && styles.darkSettingItem]}
                onPress={openCustomizeUrlModal}
                activeOpacity={0.8}
              >
                <View style={[styles.itemLabel, { flex: 1, marginRight: 10 }]}>
                  <MaterialIcons name='link' size={20} style={styles.icon} color={settingsMenuIconColor} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemText, darkMode && styles.darkItemText]}>
                      <Text style={{ fontWeight: "bold", color: darkMode ? COLORS.darkText : COLORS.lightText }}>Customize URL</Text>
                    </Text>
                    <Text style={[styles.nearbySubText, darkMode && styles.darkNearbySubText]} numberOfLines={1}>
                      {personalUrl ? `smartlinks360.com/sl/${personalUrl}` : "Not set"}
                    </Text>
                  </View>
                </View>
                <MaterialIcons name='chevron-right' size={22} color={settingsMenuIconColor} />
              </TouchableOpacity>

              {/* Location Privacy — opens modal (Messages Privacy style) */}
              <TouchableOpacity
                style={[styles.settingItem, styles.settingItemWithHelp, darkMode && styles.darkSettingItem]}
                onPress={() => setNearbyPrivacyModalVisible(true)}
                activeOpacity={0.8}
              >
                <View style={[styles.itemLabel, { flex: 1, marginRight: 10 }]}>
                  <MaterialIcons name='notifications' size={20} style={styles.icon} color={settingsMenuIconColor} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemText, darkMode && styles.darkItemText]}>
                      <Text style={{ fontWeight: "bold", color: darkMode ? COLORS.darkText : COLORS.lightText }}>Location Privacy</Text>
                    </Text>
                    <Text style={[styles.nearbySubText, darkMode && styles.darkNearbySubText]}>
                      {formatLocationPrivacySettingsSummary(nearbySettings, shareLocationActive, shareLocationUntil)}
                    </Text>
                  </View>
                </View>
                <MaterialIcons name='chevron-right' size={22} color={settingsMenuIconColor} />
              </TouchableOpacity>

              {/* Messages Privacy — opens modal */}
              {(() => {
                const PRIVACY_LABEL = { everyone: "Everyone", specific: "My Circles", no_one: "No one" };
                const whoKey = messagesWhoCanSendKey(messagesOff, messagesSettings.receiveFrom);
                let receiveLabel = PRIVACY_LABEL[whoKey] || whoKey;
                if (whoKey === "specific") {
                  const selectedCircles = CIRCLE_GROUP_OPTIONS.filter((g) => messagesSettings.receiveFromTypes?.[g.key]).map((g) => g.label);
                  receiveLabel = selectedCircles.length > 0 ? selectedCircles.join(", ") : "My Circles";
                }
                return (
                  <TouchableOpacity
                    style={[styles.settingItem, styles.settingItemWithHelp, darkMode && styles.darkSettingItem]}
                    onPress={() => setMessagesPrivacyModalVisible(true)}
                    activeOpacity={0.8}
                  >
                    <View style={[styles.itemLabel, { flex: 1, marginRight: 10 }]}>
                      <Ionicons name='chatbubble-ellipses' size={20} style={styles.icon} color={settingsMenuIconColor} />
                      <View>
                        <Text style={[styles.itemText, darkMode && styles.darkItemText]}>
                          <Text style={{ fontWeight: "bold", color: darkMode ? COLORS.darkText : COLORS.lightText }}>Messages Privacy</Text>
                        </Text>
                        <Text style={[styles.nearbySubText, darkMode && styles.darkNearbySubText]}>
                          Who can message me: {receiveLabel}
                          {acceptSms ? " · SMS on" : ""}
                        </Text>
                      </View>
                    </View>
                    <MaterialIcons name='chevron-right' size={22} color={settingsMenuIconColor} />
                  </TouchableOpacity>
                );
              })()}

              {/* Skedul */}
              <TouchableOpacity style={[styles.settingItem, styles.settingItemWithHelp, darkMode && styles.darkSettingItem]} onPress={openSkedul} activeOpacity={0.8}>
                <View style={[styles.itemLabel, { flex: 1, marginRight: 10 }]}>
                  <MaterialIcons name='event' size={20} style={styles.icon} color={settingsMenuIconColor} />
                  <View>
                    <Text style={[styles.itemText, darkMode && styles.darkItemText]}>
                      <Text style={{ fontWeight: "bold", color: darkMode ? COLORS.darkText : COLORS.lightText }}>Open Skedul</Text>
                    </Text>
                    <Text style={[styles.nearbySubText, darkMode && styles.darkNearbySubText]}>Manage your bookings and availability</Text>
                  </View>
                </View>
                <MaterialIcons name='chevron-right' size={22} color={settingsMenuIconColor} />
              </TouchableOpacity>

              {/* One-time Add Referral — only when under the zero node */}
              {referredBy === ZERO_NODE_UID ? (
                <TouchableOpacity
                  style={[styles.settingItem, styles.settingItemWithHelp, darkMode && styles.darkSettingItem]}
                  onPress={() => setShowChangeReferralModal(true)}
                  activeOpacity={0.8}
                  disabled={changingReferral}
                >
                  <View style={[styles.itemLabel, { flex: 1, marginRight: 10 }]}>
                    <MaterialIcons name='person-add' size={20} style={styles.icon} color={COLORS.primary} />
                    <View>
                      <Text style={[styles.itemText, darkMode && styles.darkItemText]}>
                        <Text style={{ fontWeight: "bold", color: darkMode ? COLORS.darkText : COLORS.lightText }}>Add Referral</Text>
                      </Text>
                      <Text style={[styles.nearbySubText, darkMode && styles.darkNearbySubText]}>You can choose who referred you once</Text>
                    </View>
                  </View>
                  <MaterialIcons name='chevron-right' size={22} color={settingsMenuIconColor} />
                </TouchableOpacity>
              ) : null}
            </View>
          )}

          {/* INFORMATION Section Header - Outside Box */}
          <TouchableOpacity style={styles.informationSectionHeader} onPress={() => setShowInformation(!showInformation)}>
            <Text style={styles.informationSectionHeaderText}>INFORMATION</Text>
            <Ionicons name={showInformation ? "chevron-up" : "chevron-down"} size={20} color={darkMode ? "#ffffff" : COLORS.lightText} />
          </TouchableOpacity>

          {/* Information & Links Container */}
          {showInformation && (
            <View style={[styles.settingsGroupContainer, darkMode && styles.darkSettingsGroupContainer, { marginBottom: 16 }]}>
              {/* How It Works */}
              <TouchableOpacity style={[styles.settingItem, styles.compactSettingItem, darkMode && styles.darkSettingItem]} onPress={() => navigation.navigate("HowItWorksScreen")}>
                <View style={styles.itemLabel}>
                  <MaterialIcons name='help' size={20} style={styles.icon} color={getHeaderColor("profileView")} />
                  <Text style={[styles.itemText, darkMode && styles.darkItemText, { color: getHeaderColor("profileView") }]}>How It Works</Text>
                </View>
                <MaterialIcons name='chevron-right' size={24} color={settingsMenuIconColor} />
              </TouchableOpacity>

              {/* Contact Us */}
              <TouchableOpacity style={[styles.settingItem, styles.compactSettingItem, darkMode && styles.darkSettingItem]} onPress={() => navigation.navigate("ContactUs")}>
                <View style={styles.itemLabel}>
                  <MaterialIcons name='contact-mail' size={20} style={styles.icon} color={settingsMenuIconColor} />
                  <Text style={[styles.itemText, darkMode && styles.darkItemText]}>Contact Us</Text>
                </View>
                <MaterialIcons name='chevron-right' size={24} color={settingsMenuIconColor} />
              </TouchableOpacity>

              {/* Terms and Conditions */}
              <TouchableOpacity style={[styles.settingItem, styles.compactSettingItem, darkMode && styles.darkSettingItem]} onPress={() => navigation.navigate("TermsAndConditions")}>
                <View style={styles.itemLabel}>
                  <MaterialIcons name='description' size={20} style={styles.icon} color={settingsMenuIconColor} />
                  <Text style={[styles.itemText, darkMode && styles.darkItemText]}>Terms & Conditions</Text>
                </View>
                <MaterialIcons name='chevron-right' size={24} color={settingsMenuIconColor} />
              </TouchableOpacity>

              {/* Privacy Policy */}
              <TouchableOpacity style={[styles.settingItem, styles.compactSettingItem, darkMode && styles.darkSettingItem]} onPress={() => navigation.navigate("PrivacyPolicy")}>
                <View style={styles.itemLabel}>
                  <MaterialIcons name='privacy-tip' size={20} style={styles.icon} color={settingsMenuIconColor} />
                  <Text style={[styles.itemText, darkMode && styles.darkItemText]}>Privacy Policy</Text>
                </View>
                <MaterialIcons name='chevron-right' size={24} color={settingsMenuIconColor} />
              </TouchableOpacity>

              {/* Child Safety */}
              <TouchableOpacity style={[styles.settingItem, styles.compactSettingItem, darkMode && styles.darkSettingItem]} onPress={() => navigation.navigate("ChildSafety")}>
                <View style={styles.itemLabel}>
                  <MaterialIcons name='child-care' size={20} style={styles.icon} color={settingsMenuIconColor} />
                  <Text style={[styles.itemText, darkMode && styles.darkItemText]}>Child Safety Policy</Text>
                </View>
                <MaterialIcons name='chevron-right' size={24} color={settingsMenuIconColor} />
              </TouchableOpacity>

              {/* Change Password */}
              {!hideChangePassword && (
                <TouchableOpacity style={[styles.settingItem, styles.compactSettingItem, darkMode && styles.darkSettingItem]} onPress={() => navigation.navigate("ChangePassword")}>
                  <View style={styles.itemLabel}>
                    <MaterialIcons name='lock' size={20} style={styles.icon} color={settingsMenuIconColor} />
                    <Text style={[styles.itemText, darkMode && styles.darkItemText]}>Change Password</Text>
                  </View>
                  <MaterialIcons name='chevron-right' size={24} color={settingsMenuIconColor} />
                </TouchableOpacity>
              )}

              {/* How to Delete Your Account */}
              <TouchableOpacity style={[styles.settingItem, styles.compactSettingItem, darkMode && styles.darkSettingItem]} onPress={() => navigation.navigate("DeleteAccountInfo")}>
                <View style={styles.itemLabel}>
                  <MaterialIcons name='info-outline' size={20} style={styles.icon} color={settingsMenuIconColor} />
                  <Text style={[styles.itemText, darkMode && styles.darkItemText]}>How to Delete Your Account</Text>
                </View>
                <MaterialIcons name='chevron-right' size={24} color={settingsMenuIconColor} />
              </TouchableOpacity>

              {/* Delete Account */}
              <TouchableOpacity style={[styles.settingItem, styles.compactSettingItem, darkMode && styles.darkSettingItem]} onPress={() => navigation.navigate("DeleteAccount")}>
                <View style={styles.itemLabel}>
                  <MaterialIcons name='delete-forever' size={20} style={styles.icon} color={settingsMenuIconColor} />
                  <Text style={[styles.itemText, darkMode && styles.darkItemText]}>Delete Account</Text>
                </View>
                <MaterialIcons name='chevron-right' size={24} color={settingsMenuIconColor} />
              </TouchableOpacity>
            </View>
          )}

          {/* Build Info */}
          <View style={styles.buildInfoContainer}>
            <Text
              style={[styles.dateTimeText, darkMode && styles.darkDateTimeText, { width: "100%" }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.65}
            >
              PM {versionData.pm_version} Version {versionData.version} - Last Change: {versionData.last_change}
            </Text>
          </View>

          {/* ADMIN Section — only visible to authorized emails */}
          {isAdmin && (
            <>
              <TouchableOpacity
                style={[styles.informationSectionHeader, { backgroundColor: "rgba(183, 28, 28, 0.15)", marginTop: 8 }]}
                onPress={() => {
                  setShowAdminSection(!showAdminSection);
                  if (!showAdminSection && adminReturns.length === 0) {
                    fetchAdminReturns();
                  }
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <MaterialIcons name='admin-panel-settings' size={16} color='#B71C1C' />
                  <Text style={[styles.informationSectionHeaderText, { color: "#B71C1C" }]}>Declined Returns</Text>
                </View>
                <Ionicons name={showAdminSection ? "chevron-up" : "chevron-down"} size={20} color='#B71C1C' />
              </TouchableOpacity>

              {showAdminSection && (
                <View style={[styles.settingsGroupContainer, darkMode && styles.darkSettingsGroupContainer, { borderColor: "#B71C1C" }]}>
                  <Text style={{ fontSize: 13, fontWeight: "700", color: "#B71C1C", padding: 12, paddingBottom: 4 }}>Declined Returns</Text>

                  {adminLoading ? (
                    <ActivityIndicator size='small' color='#B71C1C' style={{ margin: 16 }} />
                  ) : adminError ? (
                    <Text style={{ color: "#B71C1C", padding: 12, fontSize: 13 }}>{adminError}</Text>
                  ) : adminReturns.length === 0 ? (
                    <Text style={{ color: "#888", padding: 12, fontSize: 13 }}>No declined returns found.</Text>
                  ) : (
                    <>
                      {/* Table Header */}
                      <View
                        style={{
                          flexDirection: "row",
                          backgroundColor: "#B71C1C",
                          paddingVertical: 6,
                          paddingHorizontal: 8,
                          alignItems: "center",
                        }}
                      >
                        <Text style={{ flex: 1, fontSize: 11, color: "#fff", fontWeight: "bold" }}>Buyer</Text>
                        <Text style={{ flex: 1, fontSize: 11, color: "#fff", fontWeight: "bold" }}>Seller</Text>
                        <Text style={{ flex: 1.2, fontSize: 11, color: "#fff", fontWeight: "bold" }}>Txn ID</Text>
                        <Text style={{ flex: 1.5, fontSize: 11, color: "#fff", fontWeight: "bold" }}>Notes</Text>
                        <Text style={{ flex: 1, fontSize: 11, color: "#fff", fontWeight: "bold" }}>Decline</Text>
                        <Text style={{ flex: 0.6, fontSize: 11, color: "#fff", fontWeight: "bold" }}>Action</Text>
                      </View>

                      {adminReturns.map((item, idx) => {
                        const buyerNote = (item.transaction_return_note || "").trim() || "No note";
                        const sellerNote = (item.transaction_return_seller_note || "").trim();

                        return (
                          <View
                            key={item.transaction_uid || idx}
                            style={{
                              paddingVertical: 8,
                              paddingHorizontal: 8,
                              borderBottomWidth: 1,
                              borderBottomColor: darkMode ? "#444" : "#eee",
                              backgroundColor: idx % 2 === 0 ? (darkMode ? "#2a2a2a" : "#fff5f5") : "transparent",
                            }}
                          >
                            <View style={{ flexDirection: "row", alignItems: "flex-start", marginBottom: 6 }}>
                              {/* Buyer — tappable */}
                              <TouchableOpacity
                                style={{ flex: 1 }}
                                onPress={() => {
                                  setResolveModalVisible(false);
                                  navigation.navigate("Profile", { profile_uid: item.transaction_profile_id });
                                }}
                              >
                                <Text style={{ fontSize: 10, color: "#007AFF", fontWeight: "600", textDecorationLine: "underline" }} numberOfLines={2}>
                                  {item.buyer_name || item.transaction_profile_id || "N/A"}
                                </Text>
                              </TouchableOpacity>

                              {/* Seller — tappable */}
                              <TouchableOpacity
                                style={{ flex: 1 }}
                                onPress={() => {
                                  setResolveModalVisible(false);
                                  navigation.navigate("Profile", { profile_uid: item.transaction_business_id });
                                }}
                              >
                                <Text style={{ fontSize: 10, color: "#007AFF", fontWeight: "600", textDecorationLine: "underline" }} numberOfLines={2}>
                                  {item.seller_name || item.transaction_business_id || "N/A"}
                                </Text>
                              </TouchableOpacity>

                              <Text style={{ flex: 1.2, fontSize: 10, color: "#B71C1C" }} numberOfLines={2}>
                                {item.transaction_uid || "N/A"}
                              </Text>
                              <Text style={{ flex: 1.5, fontSize: 10, color: darkMode ? "#ccc" : "#555", lineHeight: 14 }} numberOfLines={4}>
                                {buyerNote}
                              </Text>
                              <Text style={{ flex: 1, fontSize: 10, color: sellerNote ? "#B71C1C" : "#aaa", lineHeight: 14 }} numberOfLines={3}>
                                {sellerNote || "None"}
                              </Text>

                              {/* Resolve button */}
                              <TouchableOpacity
                                style={{
                                  alignSelf: "flex-start",
                                  backgroundColor: "#18884A",
                                  paddingVertical: 4,
                                  paddingHorizontal: 12,
                                  borderRadius: 6,
                                }}
                                onPress={() => {
                                  setResolvingItem(item);
                                  setResolveModalVisible(true);
                                }}
                              >
                                <Text style={{ color: "#fff", fontSize: 11, fontWeight: "600" }}>✓ Resolve</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        );
                      })}

                      <TouchableOpacity style={{ padding: 10, alignItems: "center" }} onPress={fetchAdminReturns}>
                        <Text style={{ color: "#B71C1C", fontSize: 12, fontWeight: "600" }}>↻ Refresh</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              )}
            </>
          )}

          {isAdmin && (
            <>
              <TouchableOpacity
                style={[styles.informationSectionHeader, { backgroundColor: "rgba(183, 28, 28, 0.10)", marginTop: 8 }]}
                onPress={() => {
                  setShowClaimsSection(!showClaimsSection);
                  if (!showClaimsSection && adminClaims.length === 0) fetchAdminClaims();
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <MaterialIcons name='verified' size={16} color='#B71C1C' />
                  <Text style={[styles.informationSectionHeaderText, { color: "#B71C1C" }]}>BUSINESS CLAIMS {adminClaims.length > 0 ? `(${adminClaims.length})` : ""}</Text>
                </View>
                <Ionicons name={showClaimsSection ? "chevron-up" : "chevron-down"} size={20} color='#B71C1C' />
              </TouchableOpacity>

              {showClaimsSection && (
                <View style={[styles.settingsGroupContainer, darkMode && styles.darkSettingsGroupContainer, { borderColor: "#B71C1C" }]}>
                  {claimsLoading ? (
                    <ActivityIndicator size='small' color='#B71C1C' style={{ margin: 16 }} />
                  ) : adminClaims.length === 0 ? (
                    <Text style={{ color: "#888", padding: 12, fontSize: 13 }}>No pending claims.</Text>
                  ) : (
                    adminClaims.map((claim, idx) => (
                      <View
                        key={claim.claim_uid}
                        style={{
                          padding: 12,
                          borderBottomWidth: idx < adminClaims.length - 1 ? 1 : 0,
                          borderBottomColor: darkMode ? "#444" : "#eee",
                          backgroundColor: idx % 2 === 0 ? (darkMode ? "#2a2a2a" : "#fff5f5") : "transparent",
                        }}
                      >
                        <Text style={{ fontSize: 13, fontWeight: "bold", color: darkMode ? "#fff" : "#333", marginBottom: 2 }}>{claim.business_name || claim.claim_business_id}</Text>
                        <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 2 }}>
                          Claimant: {claim.profile_personal_first_name} {claim.profile_personal_last_name}
                        </Text>
                        <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 2 }}>Role: {claim.claim_role}</Text>
                        {claim.claim_note ? <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#666", marginBottom: 2 }}>Note: {claim.claim_note}</Text> : null}
                        {claim.claim_documents ? (
                          <Text style={{ fontSize: 11, color: "#4B2E83", marginBottom: 8 }} numberOfLines={2}>
                            Docs: {claim.claim_documents}
                          </Text>
                        ) : null}
                        <Text style={{ fontSize: 11, color: darkMode ? "#aaa" : "#999", marginBottom: 10 }}>Submitted: {claim.claim_created_at}</Text>
                        <View style={{ flexDirection: "row", gap: 10 }}>
                          <TouchableOpacity
                            style={{ flex: 1, backgroundColor: "#18884A", padding: 10, borderRadius: 8, alignItems: "center" }}
                            onPress={() => {
                              if (isWeb) {
                                if (window.confirm(`Grant ${claim.profile_personal_first_name} ownership of ${claim.business_name}?`)) {
                                  handleResolveClaim(claim.claim_uid, "approved");
                                }
                              } else {
                                Alert.alert("Approve Claim", `Grant ${claim.profile_personal_first_name} ownership of ${claim.business_name}?`, [
                                  { text: "Cancel", style: "cancel" },
                                  { text: "Approve", onPress: () => handleResolveClaim(claim.claim_uid, "approved") },
                                ]);
                              }
                            }}
                          >
                            <Text style={{ color: "#fff", fontWeight: "bold", fontSize: 13 }}>✓ Approve</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={{ flex: 1, backgroundColor: "#B71C1C", padding: 10, borderRadius: 8, alignItems: "center" }}
                            onPress={() => {
                              if (isWeb) {
                                if (window.confirm("Are you sure you want to reject this claim?")) {
                                  handleResolveClaim(claim.claim_uid, "rejected");
                                }
                              } else {
                                Alert.alert("Reject Claim", "Are you sure you want to reject this claim?", [
                                  { text: "Cancel", style: "cancel" },
                                  { text: "Reject", style: "destructive", onPress: () => handleResolveClaim(claim.claim_uid, "rejected") },
                                ]);
                              }
                            }}
                          >
                            <Text style={{ color: "#fff", fontWeight: "bold", fontSize: 13 }}>✗ Reject</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))
                  )}
                  <TouchableOpacity style={{ padding: 10, alignItems: "center" }} onPress={fetchAdminClaims}>
                    <Text style={{ color: "#B71C1C", fontSize: 12, fontWeight: "600" }}>↻ Refresh</Text>
                  </TouchableOpacity>
                </View>
              )}
            </>
          )}

          {isAdmin && (
            <>
              <TouchableOpacity
                style={[styles.informationSectionHeader, { backgroundColor: "rgba(183, 28, 28, 0.10)", marginTop: 8 }]}
                onPress={() => {
                  setShowOfferingsSection(!showOfferingsSection);
                  if (!showOfferingsSection && adminOfferings.length === 0) fetchAdminOfferings();
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <MaterialIcons name='flag' size={16} color='#B71C1C' />
                  <Text style={[styles.informationSectionHeaderText, { color: "#B71C1C" }]}>OFFERING REVIEWS {adminOfferings.length > 0 ? `(${adminOfferings.length})` : ""}</Text>
                </View>
                <Ionicons name={showOfferingsSection ? "chevron-up" : "chevron-down"} size={20} color='#B71C1C' />
              </TouchableOpacity>

              {showOfferingsSection && (
                <View style={[styles.settingsGroupContainer, darkMode && styles.darkSettingsGroupContainer, { borderColor: "#B71C1C" }]}>
                  {offeringsLoading ? (
                    <ActivityIndicator size='small' color='#B71C1C' style={{ margin: 16 }} />
                  ) : adminOfferings.length === 0 ? (
                    <Text style={{ color: "#888", padding: 12, fontSize: 13 }}>No offerings pending review.</Text>
                  ) : (
                    adminOfferings.map((row, idx) => {
                      const uid = row.profile_expertise_uid || row.expertise_uid || "";
                      const title = row.profile_expertise_title || row.title || uid || "Offering";
                      const flagCount = Number(row.moderation?.flagCount ?? row.moderation?.flag_count ?? row.flagCount ?? row.flag_count ?? row.pending_flag_count) || 0;
                      const description = row.profile_expertise_description || row.description || "";
                      const ownerName = [row.owner_first_name || row.profile_personal_first_name, row.owner_last_name || row.profile_personal_last_name].filter(Boolean).join(" ");
                      return (
                        <TouchableOpacity
                          key={uid || idx}
                          style={{
                            padding: 12,
                            borderBottomWidth: idx < adminOfferings.length - 1 ? 1 : 0,
                            borderBottomColor: darkMode ? "#444" : "#eee",
                            backgroundColor: idx % 2 === 0 ? (darkMode ? "#2a2a2a" : "#fff5f5") : "transparent",
                          }}
                          onPress={() => openOfferingReview(row)}
                          activeOpacity={0.8}
                        >
                          <Text style={{ fontSize: 13, fontWeight: "bold", color: darkMode ? "#fff" : "#333", marginBottom: 2 }}>{title}</Text>
                          {description ? (
                            <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 4 }} numberOfLines={2}>
                              {description}
                            </Text>
                          ) : null}
                          {ownerName ? <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 2 }}>Owner: {ownerName}</Text> : null}
                          <Text style={{ fontSize: 11, color: darkMode ? "#aaa" : "#999" }}>
                            {uid}
                            {flagCount > 0 ? ` · ${flagCount} pending flag${flagCount === 1 ? "" : "s"}` : ""}
                          </Text>
                          <Text style={{ fontSize: 11, color: "#4B2E83", marginTop: 6, fontWeight: "600" }}>Tap to review →</Text>
                        </TouchableOpacity>
                      );
                    })
                  )}
                  <TouchableOpacity style={{ padding: 10, alignItems: "center" }} onPress={fetchAdminOfferings}>
                    <Text style={{ color: "#B71C1C", fontSize: 12, fontWeight: "600" }}>↻ Refresh</Text>
                  </TouchableOpacity>
                </View>
              )}
            </>
          )}

          {isAdmin && (
            <>
              <TouchableOpacity
                style={[styles.informationSectionHeader, { backgroundColor: "rgba(79, 138, 139, 0.12)", marginTop: 8 }]}
                onPress={() => {
                  setShowSeekingSection(!showSeekingSection);
                  if (!showSeekingSection && adminSeeking.length === 0) fetchAdminSeeking();
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <MaterialIcons name='flag' size={16} color='#4F8A8B' />
                  <Text style={[styles.informationSectionHeaderText, { color: "#4F8A8B" }]}>SEEKING REVIEWS {adminSeeking.length > 0 ? `(${adminSeeking.length})` : ""}</Text>
                </View>
                <Ionicons name={showSeekingSection ? "chevron-up" : "chevron-down"} size={20} color='#4F8A8B' />
              </TouchableOpacity>

              {showSeekingSection && (
                <View style={[styles.settingsGroupContainer, darkMode && styles.darkSettingsGroupContainer, { borderColor: "#4F8A8B" }]}>
                  {seekingLoading ? (
                    <ActivityIndicator size='small' color='#4F8A8B' style={{ margin: 16 }} />
                  ) : adminSeeking.length === 0 ? (
                    <Text style={{ color: "#888", padding: 12, fontSize: 13 }}>No seeking posts pending review.</Text>
                  ) : (
                    adminSeeking.map((row, idx) => {
                      const uid = row.profile_wish_uid || row.wish_uid || "";
                      const title = row.profile_wish_title || row.title || uid || "Seeking";
                      const flagCount = Number(row.moderation?.flagCount ?? row.moderation?.flag_count ?? row.flagCount ?? row.flag_count ?? row.pending_flag_count) || 0;
                      const description = row.profile_wish_description || row.description || "";
                      const ownerName = [row.owner_first_name || row.profile_personal_first_name, row.owner_last_name || row.profile_personal_last_name].filter(Boolean).join(" ");
                      return (
                        <TouchableOpacity
                          key={uid || idx}
                          style={{
                            padding: 12,
                            borderBottomWidth: idx < adminSeeking.length - 1 ? 1 : 0,
                            borderBottomColor: darkMode ? "#444" : "#eee",
                            backgroundColor: idx % 2 === 0 ? (darkMode ? "#2a2a2a" : "#f5fbfb") : "transparent",
                          }}
                          onPress={() => openSeekingReview(row)}
                          activeOpacity={0.8}
                        >
                          <Text style={{ fontSize: 13, fontWeight: "bold", color: darkMode ? "#fff" : "#333", marginBottom: 2 }}>{title}</Text>
                          {description ? (
                            <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 4 }} numberOfLines={2}>
                              {description}
                            </Text>
                          ) : null}
                          {ownerName ? <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 2 }}>Owner: {ownerName}</Text> : null}
                          <Text style={{ fontSize: 11, color: darkMode ? "#aaa" : "#999" }}>
                            {uid}
                            {flagCount > 0 ? ` · ${flagCount} pending flag${flagCount === 1 ? "" : "s"}` : ""}
                          </Text>
                          <Text style={{ fontSize: 11, color: "#4F8A8B", marginTop: 6, fontWeight: "600" }}>Tap to review →</Text>
                        </TouchableOpacity>
                      );
                    })
                  )}
                  <TouchableOpacity style={{ padding: 10, alignItems: "center" }} onPress={fetchAdminSeeking}>
                    <Text style={{ color: "#4F8A8B", fontSize: 12, fontWeight: "600" }}>↻ Refresh</Text>
                  </TouchableOpacity>
                </View>
              )}
            </>
          )}

          {isAdmin && (
            <>
              <TouchableOpacity
                style={[styles.informationSectionHeader, { backgroundColor: "rgba(106, 27, 154, 0.10)", marginTop: 8 }]}
                onPress={() => {
                  setShowProfilesSection(!showProfilesSection);
                  if (!showProfilesSection && adminProfiles.length === 0) fetchAdminProfiles();
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <MaterialIcons name='person' size={16} color='#6A1B9A' />
                  <Text style={[styles.informationSectionHeaderText, { color: "#6A1B9A" }]}>PROFILE REVIEWS {adminProfiles.length > 0 ? `(${adminProfiles.length})` : ""}</Text>
                </View>
                <Ionicons name={showProfilesSection ? "chevron-up" : "chevron-down"} size={20} color='#6A1B9A' />
              </TouchableOpacity>

              {showProfilesSection && (
                <View style={[styles.settingsGroupContainer, darkMode && styles.darkSettingsGroupContainer, { borderColor: "#6A1B9A" }]}>
                  {profilesLoading ? (
                    <ActivityIndicator size='small' color='#6A1B9A' style={{ margin: 16 }} />
                  ) : adminProfiles.length === 0 ? (
                    <Text style={{ color: "#888", padding: 12, fontSize: 13 }}>No profiles pending review.</Text>
                  ) : (
                    adminProfiles.map((row, idx) => {
                      const uid = row.profile_personal_uid || row.profile_uid || "";
                      const name = [row.profile_personal_first_name || row.owner_first_name || row.first_name, row.profile_personal_last_name || row.owner_last_name || row.last_name]
                        .filter(Boolean)
                        .join(" ");
                      const flagCount = Number(row.moderation?.flagCount ?? row.moderation?.flag_count ?? row.flagCount ?? row.flag_count ?? row.pending_flag_count) || 0;
                      const tagLine = row.profile_personal_tag_line || row.tag_line || "";
                      const email = row.user_email || row.user_email_id || row.email || "";
                      return (
                        <TouchableOpacity
                          key={uid || idx}
                          style={{
                            padding: 12,
                            borderBottomWidth: idx < adminProfiles.length - 1 ? 1 : 0,
                            borderBottomColor: darkMode ? "#444" : "#eee",
                            backgroundColor: idx % 2 === 0 ? (darkMode ? "#2a2a2a" : "#faf5ff") : "transparent",
                          }}
                          onPress={() => openProfileReview(row)}
                          activeOpacity={0.8}
                        >
                          <Text style={{ fontSize: 13, fontWeight: "bold", color: darkMode ? "#fff" : "#333", marginBottom: 2 }}>{name || uid || "Profile"}</Text>
                          {tagLine ? (
                            <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 4 }} numberOfLines={2}>
                              {tagLine}
                            </Text>
                          ) : null}
                          {email ? <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 2 }}>{email}</Text> : null}
                          <Text style={{ fontSize: 11, color: darkMode ? "#aaa" : "#999" }}>
                            {uid}
                            {flagCount > 0 ? ` · ${flagCount} pending flag${flagCount === 1 ? "" : "s"}` : ""}
                          </Text>
                          <Text style={{ fontSize: 11, color: "#6A1B9A", marginTop: 6, fontWeight: "600" }}>Tap to review →</Text>
                        </TouchableOpacity>
                      );
                    })
                  )}
                  <TouchableOpacity style={{ padding: 10, alignItems: "center" }} onPress={fetchAdminProfiles}>
                    <Text style={{ color: "#6A1B9A", fontSize: 12, fontWeight: "600" }}>↻ Refresh</Text>
                  </TouchableOpacity>
                </View>
              )}
            </>
          )}

          {isAdmin && (
            <>
              <TouchableOpacity
                style={[styles.informationSectionHeader, { backgroundColor: "rgba(156, 69, 247, 0.10)", marginTop: 8 }]}
                onPress={() => {
                  setShowBusinessesSection(!showBusinessesSection);
                  if (!showBusinessesSection && adminBusinesses.length === 0) fetchAdminBusinesses();
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <MaterialIcons name='storefront' size={16} color='#9C45F7' />
                  <Text style={[styles.informationSectionHeaderText, { color: "#9C45F7" }]}>BUSINESS REVIEWS {adminBusinesses.length > 0 ? `(${adminBusinesses.length})` : ""}</Text>
                </View>
                <Ionicons name={showBusinessesSection ? "chevron-up" : "chevron-down"} size={20} color='#9C45F7' />
              </TouchableOpacity>

              {showBusinessesSection && (
                <View style={[styles.settingsGroupContainer, darkMode && styles.darkSettingsGroupContainer, { borderColor: "#9C45F7" }]}>
                  {businessesLoading ? (
                    <ActivityIndicator size='small' color='#9C45F7' style={{ margin: 16 }} />
                  ) : adminBusinesses.length === 0 ? (
                    <Text style={{ color: "#888", padding: 12, fontSize: 13 }}>No businesses pending review.</Text>
                  ) : (
                    adminBusinesses.map((row, idx) => {
                      const uid = row.business_uid || "";
                      const name = row.business_name || uid || "Business";
                      const flagCount = Number(row.moderation?.flagCount ?? row.moderation?.flag_count ?? row.flagCount ?? row.flag_count ?? row.pending_flag_count) || 0;
                      const category = row.business_category || "";
                      const ownerName = [row.owner_first_name, row.owner_last_name].filter(Boolean).join(" ");
                      return (
                        <TouchableOpacity
                          key={uid || idx}
                          style={{
                            padding: 12,
                            borderBottomWidth: idx < adminBusinesses.length - 1 ? 1 : 0,
                            borderBottomColor: darkMode ? "#444" : "#eee",
                            backgroundColor: idx % 2 === 0 ? (darkMode ? "#2a2a2a" : "#f7f0ff") : "transparent",
                          }}
                          onPress={() => openBusinessReview(row)}
                          activeOpacity={0.8}
                        >
                          <Text style={{ fontSize: 13, fontWeight: "bold", color: darkMode ? "#fff" : "#333", marginBottom: 2 }}>{name}</Text>
                          {category ? (
                            <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 4 }} numberOfLines={2}>
                              {category}
                            </Text>
                          ) : null}
                          {ownerName ? <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 2 }}>Owner: {ownerName}</Text> : null}
                          <Text style={{ fontSize: 11, color: darkMode ? "#aaa" : "#999" }}>
                            {uid}
                            {flagCount > 0 ? ` · ${flagCount} pending flag${flagCount === 1 ? "" : "s"}` : ""}
                          </Text>
                          <Text style={{ fontSize: 11, color: "#9C45F7", marginTop: 6, fontWeight: "600" }}>Tap to review →</Text>
                        </TouchableOpacity>
                      );
                    })
                  )}
                  <TouchableOpacity style={{ padding: 10, alignItems: "center" }} onPress={fetchAdminBusinesses}>
                    <Text style={{ color: "#9C45F7", fontSize: 12, fontWeight: "600" }}>↻ Refresh</Text>
                  </TouchableOpacity>
                </View>
              )}
            </>
          )}

          {isAdmin && (
            <>
              <TouchableOpacity
                style={[styles.informationSectionHeader, { backgroundColor: "rgba(21, 101, 192, 0.12)", marginTop: 8 }]}
                onPress={() => {
                  const next = !showBannerAdSection;
                  setShowBannerAdSection(next);
                  if (next) loadBannerAdAdminState();
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <MaterialIcons name='campaign' size={16} color='#1565C0' />
                  <Text style={[styles.informationSectionHeaderText, { color: "#1565C0" }]}>
                    SEARCH BANNER AD
                    {bannerAdSavedTarget?.uid ? ` · ${bannerAdSavedTarget.type === "business" ? "Business" : "Person"}` : ""}
                  </Text>
                </View>
                <Ionicons name={showBannerAdSection ? "chevron-up" : "chevron-down"} size={20} color='#1565C0' />
              </TouchableOpacity>

              {showBannerAdSection && (
                <View style={[styles.settingsGroupContainer, darkMode && styles.darkSettingsGroupContainer, { borderColor: "#1565C0" }]}>
                  <Text style={{ fontSize: 13, color: darkMode ? "#ccc" : "#555", paddingHorizontal: 12, paddingTop: 12, lineHeight: 18 }}>
                    Point the Search footer banner at a person (`110-…`) or business (`200-…`). Preview and Save both apply the MiniCard to Search on this device.
                  </Text>
                  <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#888", paddingHorizontal: 12, paddingTop: 6, lineHeight: 16 }}>
                    Saved on this device for now. A shared admin-config API is needed for every user to see the same ad.
                  </Text>
                  {bannerAdSavedTarget?.uid ? (
                    <Text style={{ fontSize: 12, fontWeight: "600", color: "#1565C0", paddingHorizontal: 12, paddingTop: 8 }}>
                      Active: {bannerAdSavedTarget.uid}
                    </Text>
                  ) : (
                    <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#888", paddingHorizontal: 12, paddingTop: 8 }}>No banner target set — Search shows the placeholder.</Text>
                  )}
                  <View style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4 }}>
                    <TextInput
                      style={{
                        borderWidth: 1,
                        borderColor: darkMode ? "#555" : "#ccc",
                        borderRadius: 8,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        fontSize: 14,
                        color: darkMode ? "#fff" : "#333",
                        backgroundColor: darkMode ? "#1f1f1f" : "#fafafa",
                      }}
                      value={bannerAdUidInput}
                      onChangeText={setBannerAdUidInput}
                      placeholder='110-… or 200-…'
                      placeholderTextColor={darkMode ? "#888" : "#aaa"}
                      autoCapitalize='none'
                      autoCorrect={false}
                    />
                  </View>
                  {bannerAdError ? <Text style={{ color: "#B71C1C", fontSize: 12, paddingHorizontal: 12, paddingTop: 4 }}>{bannerAdError}</Text> : null}
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 12, paddingVertical: 10 }}>
                    <TouchableOpacity
                      style={{ backgroundColor: "#1565C0", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, opacity: bannerAdLoading ? 0.7 : 1 }}
                      onPress={handleBannerAdPreview}
                      disabled={bannerAdLoading}
                    >
                      <Text style={{ color: "#fff", fontWeight: "600", fontSize: 13 }}>Preview</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={{ backgroundColor: "#18884A", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, opacity: bannerAdLoading ? 0.7 : 1 }}
                      onPress={handleBannerAdSave}
                      disabled={bannerAdLoading}
                    >
                      <Text style={{ color: "#fff", fontWeight: "600", fontSize: 13 }}>Save</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={{
                        backgroundColor: darkMode ? "#333" : "#eee",
                        paddingHorizontal: 14,
                        paddingVertical: 10,
                        borderRadius: 8,
                        opacity: bannerAdLoading ? 0.7 : 1,
                      }}
                      onPress={handleBannerAdClear}
                      disabled={bannerAdLoading}
                    >
                      <Text style={{ color: darkMode ? "#fff" : "#333", fontWeight: "600", fontSize: 13 }}>Clear</Text>
                    </TouchableOpacity>
                  </View>
                  {bannerAdLoading ? <ActivityIndicator size='small' color='#1565C0' style={{ marginBottom: 12 }} /> : null}
                  {bannerAdPreview ? (
                    <View style={{ paddingHorizontal: 12, paddingBottom: 14 }}>
                      <Text style={{ fontSize: 12, fontWeight: "600", color: darkMode ? "#ccc" : "#555", marginBottom: 8 }}>
                        Preview ({bannerAdPreview.type === "business" ? "Business" : "Person"})
                      </Text>
                      <View
                        style={{
                          borderWidth: 1,
                          borderColor: darkMode ? "#444" : "#ddd",
                          borderRadius: 8,
                          padding: 8,
                          backgroundColor: darkMode ? "#1a1a1a" : "#fff",
                        }}
                      >
                        {bannerAdPreview.type === "business" ? (
                          <MiniCard business={bannerAdPreview.business} embedded />
                        ) : (
                          <MiniCard user={bannerAdPreview.user} embedded />
                        )}
                      </View>
                    </View>
                  ) : null}
                </View>
              )}
            </>
          )}

          <TouchableOpacity style={[styles.bottomLogoutButton, darkMode && styles.darkBottomLogoutButton]} onPress={handleLogout} activeOpacity={0.8} accessibilityRole='button'>
            <Text style={[styles.bottomLogoutText, darkMode && styles.darkBottomLogoutText]}>Log out</Text>
          </TouchableOpacity>

          {isAdmin && SHOW_NETWORK_DEBUG_UI !== 0 && networkDebugMode && __DEV__ && (
            <View style={[styles.apiKeysContainer, darkMode && styles.darkApiKeysContainer]}>
              <Text style={[styles.apiKeysTitle, darkMode && styles.darkApiKeysTitle]}>API Keys (First 4 Digits):</Text>
              <Text style={[styles.apiKeysText, darkMode && styles.darkApiKeysText]}>iOS: {getApiKeyFirstFourDigits(appConfig.googleClientIds.ios)}</Text>
              <Text style={[styles.apiKeysText, darkMode && styles.darkApiKeysText]}>Android: {getApiKeyFirstFourDigits(appConfig.googleClientIds.android)}</Text>
              <Text style={[styles.apiKeysText, darkMode && styles.darkApiKeysText]}>Web: {getApiKeyFirstFourDigits(appConfig.googleClientIds.web)}</Text>
              <Text style={[styles.apiKeysText, darkMode && styles.darkApiKeysText]}>URL Scheme: {appConfig.googleURLScheme ? appConfig.googleURLScheme.split("-").pop().slice(0, 4) : "Not set"}</Text>
              <Text style={[styles.apiKeysText, darkMode && styles.darkApiKeysText]}>Maps API: {getApiKeyLastTwoDigits(appConfig.googleMapsApiKey)}</Text>
              <Text style={[styles.apiKeysText, darkMode && styles.darkApiKeysText]}>Places API: {getApiKeyLastTwoDigits(appConfig.googlePlacesApiKey)}</Text>
              <Text style={[styles.apiKeysText, darkMode && styles.darkApiKeysText]}>Environment: {__DEV__ ? "Development" : "Production"}</Text>
              <Text style={[styles.apiKeysText, darkMode && styles.darkApiKeysText]}>iOS Build: {Constants.expoConfig?.ios?.buildNumber || "Not set"}</Text>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>

      {/* Offering moderation review modal */}
      <Modal visible={offeringReviewModalVisible} transparent animationType='fade' onRequestClose={() => !offeringReviewSubmitting && setOfferingReviewModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.nearbyModalBox, darkMode && styles.darkModalBox, { maxHeight: "92%", width: "94%", maxWidth: 520 }]}>
            <Text style={[styles.nearbyModalTitle, darkMode && styles.darkWarningTitle]}>Review offering</Text>
            {offeringReviewLoading ? (
              <ActivityIndicator size='small' color='#B71C1C' style={{ marginVertical: 24 }} />
            ) : (
              <ScrollView style={{ maxHeight: 480, minWidth: "100%" }} keyboardShouldPersistTaps='handled' showsVerticalScrollIndicator>
                <OfferingReviewDetailPanel detail={offeringReviewDetail} queueItem={offeringReviewItem} darkMode={darkMode} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: darkMode ? "#ccc" : "#555", marginBottom: 6, marginTop: 4 }}>Admin note (required for reject)</Text>
                <TextInput
                  style={{
                    borderWidth: 1,
                    borderColor: darkMode ? "#555" : "#ddd",
                    borderRadius: 8,
                    padding: 10,
                    minHeight: 72,
                    fontSize: 13,
                    color: darkMode ? "#fff" : "#333",
                    backgroundColor: darkMode ? "#1f1f1f" : "#fafafa",
                    textAlignVertical: "top",
                  }}
                  value={offeringReviewNote}
                  onChangeText={setOfferingReviewNote}
                  placeholder='Explain rejection to the owner...'
                  placeholderTextColor={darkMode ? "#888" : "#aaa"}
                  multiline
                />
              </ScrollView>
            )}
            <View style={{ flexDirection: "row", gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: "#18884A", padding: 12, borderRadius: 8, alignItems: "center", opacity: offeringReviewSubmitting ? 0.7 : 1 }}
                disabled={offeringReviewSubmitting || offeringReviewLoading}
                onPress={() => handleOfferingReview("approve")}
              >
                <Text style={{ color: "#fff", fontWeight: "bold" }}>Approve</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: "#B71C1C", padding: 12, borderRadius: 8, alignItems: "center", opacity: offeringReviewSubmitting ? 0.7 : 1 }}
                disabled={offeringReviewSubmitting || offeringReviewLoading}
                onPress={() => handleOfferingReview("reject")}
              >
                <Text style={{ color: "#fff", fontWeight: "bold" }}>Reject</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity onPress={() => !offeringReviewSubmitting && setOfferingReviewModalVisible(false)} style={{ marginTop: 12, alignItems: "center" }} disabled={offeringReviewSubmitting}>
              <Text style={{ color: darkMode ? "#aaa" : "#666" }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Seeking moderation review modal */}
      <Modal visible={seekingReviewModalVisible} transparent animationType='fade' onRequestClose={() => !seekingReviewSubmitting && setSeekingReviewModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.nearbyModalBox, darkMode && styles.darkModalBox, { maxHeight: "92%", width: "94%", maxWidth: 520 }]}>
            <Text style={[styles.nearbyModalTitle, darkMode && styles.darkWarningTitle]}>Review seeking</Text>
            {seekingReviewLoading ? (
              <ActivityIndicator size='small' color='#4F8A8B' style={{ marginVertical: 24 }} />
            ) : (
              <ScrollView style={{ maxHeight: 480, minWidth: "100%" }} keyboardShouldPersistTaps='handled' showsVerticalScrollIndicator>
                <SeekingReviewDetailPanel detail={seekingReviewDetail} queueItem={seekingReviewItem} darkMode={darkMode} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: darkMode ? "#ccc" : "#555", marginBottom: 6, marginTop: 4 }}>Admin note (required for reject)</Text>
                <TextInput
                  style={{
                    borderWidth: 1,
                    borderColor: darkMode ? "#555" : "#ddd",
                    borderRadius: 8,
                    padding: 10,
                    minHeight: 72,
                    fontSize: 13,
                    color: darkMode ? "#fff" : "#333",
                    backgroundColor: darkMode ? "#1f1f1f" : "#fafafa",
                    textAlignVertical: "top",
                  }}
                  value={seekingReviewNote}
                  onChangeText={setSeekingReviewNote}
                  placeholder='Explain rejection to the owner...'
                  placeholderTextColor={darkMode ? "#888" : "#aaa"}
                  multiline
                />
              </ScrollView>
            )}
            <View style={{ flexDirection: "row", gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: "#18884A", padding: 12, borderRadius: 8, alignItems: "center", opacity: seekingReviewSubmitting ? 0.7 : 1 }}
                disabled={seekingReviewSubmitting || seekingReviewLoading}
                onPress={() => handleSeekingReview("approve")}
              >
                <Text style={{ color: "#fff", fontWeight: "bold" }}>Approve</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: "#B71C1C", padding: 12, borderRadius: 8, alignItems: "center", opacity: seekingReviewSubmitting ? 0.7 : 1 }}
                disabled={seekingReviewSubmitting || seekingReviewLoading}
                onPress={() => handleSeekingReview("reject")}
              >
                <Text style={{ color: "#fff", fontWeight: "bold" }}>Reject</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity onPress={() => !seekingReviewSubmitting && setSeekingReviewModalVisible(false)} style={{ marginTop: 12, alignItems: "center" }} disabled={seekingReviewSubmitting}>
              <Text style={{ color: darkMode ? "#aaa" : "#666" }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Profile moderation review modal */}
      <Modal visible={profileReviewModalVisible} transparent animationType='fade' onRequestClose={() => !profileReviewSubmitting && setProfileReviewModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.nearbyModalBox, darkMode && styles.darkModalBox, { maxHeight: "92%", width: "94%", maxWidth: 520 }]}>
            <Text style={[styles.nearbyModalTitle, darkMode && styles.darkWarningTitle]}>Review profile</Text>
            {profileReviewLoading ? (
              <ActivityIndicator size='small' color='#6A1B9A' style={{ marginVertical: 24 }} />
            ) : (
              <ScrollView style={{ maxHeight: 480, minWidth: "100%" }} keyboardShouldPersistTaps='handled' showsVerticalScrollIndicator>
                <ProfileReviewDetailPanel detail={profileReviewDetail} queueItem={profileReviewItem} darkMode={darkMode} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: darkMode ? "#ccc" : "#555", marginBottom: 6, marginTop: 4 }}>Admin note (required for reject)</Text>
                <TextInput
                  style={{
                    borderWidth: 1,
                    borderColor: darkMode ? "#555" : "#ddd",
                    borderRadius: 8,
                    padding: 10,
                    minHeight: 72,
                    fontSize: 13,
                    color: darkMode ? "#fff" : "#333",
                    backgroundColor: darkMode ? "#1f1f1f" : "#fafafa",
                    textAlignVertical: "top",
                  }}
                  value={profileReviewNote}
                  onChangeText={setProfileReviewNote}
                  placeholder='Explain rejection to the profile owner...'
                  placeholderTextColor={darkMode ? "#888" : "#aaa"}
                  multiline
                />
              </ScrollView>
            )}
            <View style={{ flexDirection: "row", gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: "#18884A", padding: 12, borderRadius: 8, alignItems: "center", opacity: profileReviewSubmitting ? 0.7 : 1 }}
                disabled={profileReviewSubmitting || profileReviewLoading}
                onPress={() => handleProfileReview("approve")}
              >
                <Text style={{ color: "#fff", fontWeight: "bold" }}>Approve</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: "#B71C1C", padding: 12, borderRadius: 8, alignItems: "center", opacity: profileReviewSubmitting ? 0.7 : 1 }}
                disabled={profileReviewSubmitting || profileReviewLoading}
                onPress={() => handleProfileReview("reject")}
              >
                <Text style={{ color: "#fff", fontWeight: "bold" }}>Reject</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity onPress={() => !profileReviewSubmitting && setProfileReviewModalVisible(false)} style={{ marginTop: 12, alignItems: "center" }} disabled={profileReviewSubmitting}>
              <Text style={{ color: darkMode ? "#aaa" : "#666" }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Business moderation review modal */}
      <Modal visible={businessReviewModalVisible} transparent animationType='fade' onRequestClose={() => !businessReviewSubmitting && setBusinessReviewModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.nearbyModalBox, darkMode && styles.darkModalBox, { maxHeight: "92%", width: "94%", maxWidth: 520 }]}>
            <Text style={[styles.nearbyModalTitle, darkMode && styles.darkWarningTitle]}>Review business</Text>
            {businessReviewLoading ? (
              <ActivityIndicator size='small' color='#9C45F7' style={{ marginVertical: 24 }} />
            ) : (
              <ScrollView style={{ maxHeight: 480, minWidth: "100%" }} keyboardShouldPersistTaps='handled' showsVerticalScrollIndicator>
                <BusinessReviewDetailPanel detail={businessReviewDetail} queueItem={businessReviewItem} darkMode={darkMode} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: darkMode ? "#ccc" : "#555", marginBottom: 6, marginTop: 4 }}>Admin note (required for reject)</Text>
                <TextInput
                  style={{
                    borderWidth: 1,
                    borderColor: darkMode ? "#555" : "#ddd",
                    borderRadius: 8,
                    padding: 10,
                    minHeight: 72,
                    fontSize: 13,
                    color: darkMode ? "#fff" : "#333",
                    backgroundColor: darkMode ? "#1f1f1f" : "#fafafa",
                    textAlignVertical: "top",
                  }}
                  value={businessReviewNote}
                  onChangeText={setBusinessReviewNote}
                  placeholder='Explain rejection to the business owner...'
                  placeholderTextColor={darkMode ? "#888" : "#aaa"}
                  multiline
                />
              </ScrollView>
            )}
            <View style={{ flexDirection: "row", gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: "#18884A", padding: 12, borderRadius: 8, alignItems: "center", opacity: businessReviewSubmitting ? 0.7 : 1 }}
                disabled={businessReviewSubmitting || businessReviewLoading}
                onPress={() => handleBusinessReview("approve")}
              >
                <Text style={{ color: "#fff", fontWeight: "bold" }}>Approve</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: "#B71C1C", padding: 12, borderRadius: 8, alignItems: "center", opacity: businessReviewSubmitting ? 0.7 : 1 }}
                disabled={businessReviewSubmitting || businessReviewLoading}
                onPress={() => handleBusinessReview("reject")}
              >
                <Text style={{ color: "#fff", fontWeight: "bold" }}>Reject</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity onPress={() => !businessReviewSubmitting && setBusinessReviewModalVisible(false)} style={{ marginTop: 12, alignItems: "center" }} disabled={businessReviewSubmitting}>
              <Text style={{ color: darkMode ? "#aaa" : "#666" }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Customize URL Modal */}
      <Modal
        visible={customizeUrlModalVisible}
        transparent={true}
        animationType='fade'
        onRequestClose={() => {
          if (!savingUrl) setCustomizeUrlModalVisible(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.nearbyModalBox, darkMode && styles.darkModalBox, { alignItems: "stretch" }]}>
            <Text style={[styles.nearbyModalTitle, darkMode && styles.darkWarningTitle]}>Customize URL</Text>
            <Text style={[styles.nearbyModalSubtitle, darkMode && styles.darkNearbySubText, { textAlign: "left", alignSelf: "stretch" }]}>
              Current URL: {personalUrl ? `smartlinks360.com/sl/${personalUrl}` : "Not set"}
            </Text>

            <Text style={[styles.nearbyPrivacyGroupLabel, darkMode && styles.darkItemText, { alignSelf: "stretch", marginBottom: 6 }]}>
              New URL ({PERSONAL_URL_MIN_LEN}–{PERSONAL_URL_MAX_LEN} lower case characters)
            </Text>
            <TextInput
              value={draftPersonalUrl}
              onChangeText={handleDraftPersonalUrlChange}
              placeholder='your-custom-url'
              placeholderTextColor={darkMode ? "#888" : "#999"}
              autoCapitalize='none'
              autoCorrect={false}
              autoComplete='off'
              maxLength={PERSONAL_URL_MAX_LEN}
              editable={!savingUrl}
              style={[styles.customizeUrlInput, darkMode && styles.darkCustomizeUrlInput]}
            />
            <Text style={[styles.nearbySubText, darkMode && styles.darkNearbySubText, { marginTop: 4, marginBottom: 8 }]}>
              {normalizePersonalUrl(draftPersonalUrl).length}/{PERSONAL_URL_MAX_LEN}
            </Text>

            {!!urlError && <Text style={[styles.customizeUrlStatusText, styles.customizeUrlStatusError]}>{urlError}</Text>}

            <View style={styles.customizeUrlButtonRow}>
              <TouchableOpacity
                onPress={() => setCustomizeUrlModalVisible(false)}
                disabled={savingUrl}
                style={[styles.customizeUrlCancelButton, savingUrl && { opacity: 0.7 }]}
                activeOpacity={0.8}
              >
                <Text style={[styles.customizeUrlCancelButtonText, darkMode && styles.darkNearbySubText]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleCheckAndSavePersonalUrl}
                disabled={savingUrl}
                style={[styles.closeModalButton, styles.customizeUrlSaveButton, savingUrl && { opacity: 0.7 }]}
                activeOpacity={0.8}
              >
                {savingUrl ? (
                  <ActivityIndicator color='#fff' />
                ) : (
                  <Text style={[styles.closeButtonText, { textAlign: "center" }]}>Check & Save</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Location privacy — single popup (Do not share / My Circles / enable confirm all in here) */}
      <NearbyLocationPrivacyModal
        visible={nearbyPrivacyModalVisible}
        onClose={() => setNearbyPrivacyModalVisible(false)}
        darkMode={darkMode}
        sharingActive={shareLocationActive}
        onStopSharing={() => {
          void stopLiveLocationSharing();
        }}
        onConfirmEnable={confirmShareLocation}
      />
      {/* One-time Add Referral (zero-node users only) */}
      <ReferralSearch
        visible={showChangeReferralModal}
        onClose={() => {
          if (!changingReferral) setShowChangeReferralModal(false);
        }}
        onSelectUser={handleReferralSelect}
        showNewUserButton={false}
        modalTitle='Who referred you?'
        helperText='You can only set this once.'
        instructionText='Search by email, city, state, or name'
        searchPlaceholder='Email, location, or name'
        noResultsSubtext='Try another spelling, city, or email.'
        searchButtonColor={COLORS.primary}
      />

      {/* Messages Privacy Modal (+ SMS consent inline) */}
      <Modal visible={messagesPrivacyModalVisible} transparent={true} animationType='fade' onRequestClose={() => setMessagesPrivacyModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.nearbyModalBox, styles.messagesPrivacyModalBox, darkMode && styles.darkModalBox]}>
            <ScrollView
              style={styles.messagesPrivacyModalScroll}
              contentContainerStyle={styles.messagesPrivacyModalScrollContent}
              keyboardShouldPersistTaps='handled'
              showsVerticalScrollIndicator
              bounces={false}
            >
              <Text style={[styles.nearbyModalTitle, styles.messagesPrivacyTitle, darkMode && styles.darkWarningTitle]}>Messages Privacy</Text>
              <Text style={[styles.nearbyModalSubtitle, styles.messagesPrivacySubtitle, darkMode && styles.darkNearbySubText]}>
                Control who can message you in the app. SMS consent below is separate.
              </Text>

              <Text style={[styles.nearbyPrivacyGroupLabel, styles.messagesPrivacySectionLabel, darkMode && styles.darkItemText]}>Who can send me messages</Text>
              {[
                { key: "everyone", label: "Everyone (all app users)" },
                { key: "specific", label: "My Circles" },
                { key: "no_one", label: "No one" },
              ].map(({ key, label }) => {
                const selectedKey = messagesWhoCanSendKey(messagesOff, messagesSettings.receiveFrom);
                return (
                  <React.Fragment key={key}>
                    <TouchableOpacity style={[styles.nearbyPrivacyOptionRow, styles.messagesPrivacyOptionRow]} onPress={() => selectWhoCanSendMessages(key)} activeOpacity={0.7}>
                      <Ionicons name={selectedKey === key ? "radio-button-on" : "radio-button-off"} size={16} color={COLORS.primary} style={{ marginRight: 8 }} />
                      <Text style={[styles.nearbyPrivacyOptionText, darkMode && styles.darkNearbySubText]}>{label}</Text>
                    </TouchableOpacity>
                    {key === "specific" && selectedKey === "specific" && (
                      <View style={[styles.nearbyPrivacyCheckboxGroup, styles.messagesPrivacyCheckboxGroup]}>
                        {CIRCLE_GROUP_OPTIONS.map(({ key: circleKey, label: circleLabel }) => (
                          <TouchableOpacity
                            key={circleKey}
                            style={styles.nearbyPrivacyCheckboxRow}
                            onPress={() =>
                              updateMessagesSettings({
                                ...messagesSettings,
                                receiveFromTypes: { ...messagesSettings.receiveFromTypes, [circleKey]: !messagesSettings.receiveFromTypes[circleKey] },
                              })
                            }
                            activeOpacity={0.7}
                          >
                            <Ionicons name={messagesSettings.receiveFromTypes[circleKey] ? "checkbox" : "square-outline"} size={15} color={COLORS.primary} style={{ marginRight: 8 }} />
                            <Text style={[styles.nearbyPrivacyOptionText, darkMode && styles.darkNearbySubText]}>{circleLabel}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}
                  </React.Fragment>
                );
              })}

              <Text style={[styles.messagesPrivacyAlwaysNote, darkMode && styles.darkNearbySubText]}>Note: Messages regarding Purchases, Offerings and Seeking are always allowed.</Text>

              <Text style={[styles.nearbyPrivacyGroupLabel, styles.messagesPrivacySectionLabel, darkMode && styles.darkItemText, { marginTop: 10 }]}>
                SMS Consent
              </Text>
              <Text style={[styles.nearbyModalSubtitle, styles.messagesPrivacySubtitle, darkMode && styles.darkNearbySubText, { textAlign: "left", marginBottom: 6 }]}>
                Opt in to receive service and account notice texts from Infinite Options LLC (not marketing).
              </Text>

              <View style={{ alignSelf: "stretch", width: "100%" }}>
                <SmsOptInForm
                  phoneNumber={smsPhoneNumber}
                  onPhoneChange={handleSmsPhoneChange}
                  acceptSms={acceptSms}
                  onAcceptSmsChange={setAcceptSms}
                  showSaveButton={false}
                  compact
                  darkMode={darkMode}
                  onInvalidPhone={(title, message) => Alert.alert(title, message)}
                  phoneField={renderMessagesPrivacyPhoneField()}
                />
              </View>

              <Text style={[styles.messagesPrivacySmsConfirmLabel, darkMode && styles.darkNearbySubText]}>
                After opting in, confirmation text:{" "}
                <Text style={[styles.messagesPrivacySmsBubbleText, darkMode && styles.darkNearbySubText]}>{SMS_OPT_IN_CONFIRMATION}</Text>
              </Text>
            </ScrollView>

            <View style={[styles.messagesPrivacyFooter, darkMode && styles.messagesPrivacyFooterDark]}>
              <TouchableOpacity
                onPress={handleMessagesPrivacySave}
                disabled={smsSaving}
                style={[styles.closeModalButton, styles.messagesPrivacySaveButton, { opacity: smsSaving ? 0.7 : 1 }]}
                accessibilityRole='button'
                accessibilityLabel={smsSaving ? "Saving messages privacy" : "Save messages privacy"}
              >
                {showMessagesPrivacySaveSpinner ? (
                  <View style={styles.messagesPrivacySaveBusy}>
                    <ActivityIndicator size='small' color='#fff' />
                    <Text style={[styles.closeButtonText, { textAlign: "center" }]}>Saving…</Text>
                  </View>
                ) : (
                  <Text style={[styles.closeButtonText, { textAlign: "center" }]}>{smsSaving ? "Saving…" : "Save"}</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <PhoneOtpVerifyModal
        visible={showPhoneOtpModal}
        phoneNumber={otpModalPhone}
        darkMode={darkMode}
        title='Verify phone number'
        autoSend
        onClose={() => setShowPhoneOtpModal(false)}
        onVerified={async (result) => {
          setSmsPhoneVerified(true);
          const digits = digitsForPhoneApi(result?.phone_number || otpModalPhone);
          if (digits) {
            savedSmsPhoneDigitsRef.current = digits;
            setSmsPhoneNumber(formatUsPhoneDisplay(result?.phone_number || otpModalPhone));
          }
          try {
            await persistPhoneIdentity(result?.identity || { phone_number: result?.phone_number, phone_verified: true });
          } catch (_) {}
          try {
            await fetchAuthMe();
          } catch (_) {}
          try {
            const uid = String((await AsyncStorage.getItem("profile_uid")) || "").trim();
            if (uid) await refreshSessionProfileFromNetwork(uid);
          } catch (_) {}
          setPersonalProfileData((prev) =>
            prev
              ? {
                  ...prev,
                  phoneNumber: formatUsPhoneDisplay(result?.phone_number || otpModalPhone),
                  phoneVerified: true,
                }
              : prev,
          );
          setShowPhoneOtpModal(false);
          Alert.alert("Verified", "Phone number verified.");
        }}
      />

      {/* Modals unchanged */}
      <Modal visible={qrModalVisible} transparent={true} animationType='fade'>
        <View style={styles.modalOverlay}>
          <View style={styles.qrModalBox}>
            <Text style={styles.qrModalTitle}>QR Code</Text>
            <Text style={styles.qrModalSubtitle}>Scan to visit Infinite Options</Text>
            <View style={styles.qrCodeContainer}>
              <QRCode value='https://infiniteoptions.com/' size={200} color={COLORS.lightText} backgroundColor={COLORS.lightBackground} />
            </View>
            <TouchableOpacity onPress={() => setQrModalVisible(false)} style={styles.closeModalButton}>
              <Text style={styles.closeButtonText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={termsModalVisible} transparent={true} animationType='fade'>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalText}></Text>
            <TouchableOpacity onPress={() => setTermsModalVisible(false)} style={styles.closeModalButton}>
              <Text style={styles.closeButtonText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Terms Warning Modal */}
      <Modal visible={termsWarningVisible} transparent={true} animationType='fade'>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, darkMode && styles.darkModalBox]}>
            <MaterialIcons name='warning' size={48} color={COLORS.warningRed} style={{ marginBottom: 15 }} />
            <Text style={[styles.warningTitle, darkMode && styles.darkWarningTitle]}>Terms & Conditions Required</Text>
            <Text style={[styles.warningText, darkMode && styles.darkWarningText]}>If you do not agree to the Terms and Conditions, you will only have access to Login and Settings screens.</Text>
            <View style={styles.warningButtonContainer}>
              <TouchableOpacity onPress={cancelTermsRejection} style={[styles.warningButton, styles.cancelButton]}>
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={confirmTermsRejection} style={[styles.warningButton, styles.confirmButton]}>
                <Text style={styles.confirmButtonText}>I Understand</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Cookies Warning Modal (web only — native apps do not collect tracking cookies) */}
      <Modal visible={SHOW_COOKIE_CONSENT_UI && cookiesWarningVisible} transparent={true} animationType='fade'>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, darkMode && styles.darkModalBox]}>
            <MaterialIcons name='warning' size={48} color={COLORS.warningRed} style={{ marginBottom: 15 }} />
            <Text style={[styles.warningTitle, darkMode && styles.darkWarningTitle]}>Cookies Required</Text>
            <Text style={[styles.warningText, darkMode && styles.darkWarningText]}>If you do not allow cookies, you will only have access to the Settings scresen.</Text>
            <View style={styles.warningButtonContainer}>
              <TouchableOpacity onPress={cancelCookiesRejection} style={[styles.warningButton, styles.cancelButton]}>
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={confirmCookiesRejection} style={[styles.warningButton, styles.confirmButton]}>
                <Text style={styles.confirmButtonText}>I Understand</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Resolve Modal */}
      <Modal visible={resolveModalVisible} transparent={true} animationType='fade' onRequestClose={() => setResolveModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, darkMode && styles.darkModalBox, { width: "85%", padding: 24 }]}>
            <MaterialIcons name='gavel' size={32} color='#B71C1C' style={{ marginBottom: 12 }} />
            <Text style={[styles.warningTitle, darkMode && styles.darkWarningTitle, { fontSize: 16 }]}>Resolve in favor of...</Text>
            <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#666", textAlign: "center", marginBottom: 20 }}>
              {resolvingItem?.buyer_name} vs {resolvingItem?.seller_name}
            </Text>

            <View style={{ flexDirection: "row", gap: 12, width: "100%" }}>
              {/* Buyer wins — red highlight stays, taxes go negative */}
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: "#B71C1C", padding: 14, borderRadius: 10, alignItems: "center" }}
                onPress={async () => {
                  try {
                    const res = await fetch(TRANSACTIONS_RETURNS_DECLINED_ENDPOINT, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        transaction_uid: resolvingItem.transaction_uid,
                        action: "resolve",
                        resolved_in_favor_of: "buyer",
                      }),
                    });
                    const result = await res.json();
                    if (result.code === 200) {
                      setResolvedInFavorOf((prev) => ({ ...prev, [resolvingItem.transaction_uid]: "buyer" }));
                      setAdminReturns((prev) => prev.filter((r) => r.transaction_uid !== resolvingItem.transaction_uid));
                      await AsyncStorage.setItem(`return_status_${resolvingItem.transaction_uid}`, "accepted");
                      setResolveModalVisible(false);
                      setResolvingItem(null);
                    }
                  } catch (e) {
                    console.error("Resolve buyer error:", e);
                  }
                }}
              >
                <Text style={{ color: "#fff", fontWeight: "bold", fontSize: 15 }}>Buyer</Text>
                <Text style={{ color: "rgba(255,255,255,0.7)", fontSize: 10, marginTop: 2 }}>Refund issued</Text>
              </TouchableOpacity>
              {/* Seller wins — row clears red */}
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: "#18884A", padding: 14, borderRadius: 10, alignItems: "center" }}
                onPress={async () => {
                  try {
                    const res = await fetch(TRANSACTIONS_RETURNS_DECLINED_ENDPOINT, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        transaction_uid: resolvingItem.transaction_uid,
                        action: "resolve",
                        resolved_in_favor_of: "seller",
                      }),
                    });
                    const result = await res.json();
                    if (result.code === 200) {
                      setResolvedInFavorOf((prev) => ({ ...prev, [resolvingItem.transaction_uid]: "seller" }));
                      setAdminReturns((prev) => prev.filter((r) => r.transaction_uid !== resolvingItem.transaction_uid));
                      await AsyncStorage.setItem(`return_status_${resolvingItem.transaction_uid}`, "resolved");
                      setResolveModalVisible(false);
                      setResolvingItem(null);
                    }
                  } catch (e) {
                    console.error("Resolve seller error:", e);
                  }
                }}
              >
                <Text style={{ color: "#fff", fontWeight: "bold", fontSize: 15 }}>Seller</Text>
                <Text style={{ color: "rgba(255,255,255,0.7)", fontSize: 10, marginTop: 2 }}>Return denied</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              style={{ marginTop: 16 }}
              onPress={() => {
                setResolveModalVisible(false);
                setResolvingItem(null);
              }}
            >
              <Text style={{ color: darkMode ? "#aaa" : "#666", fontSize: 13 }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <BottomNavBar navigation={navigation} />
      <FeedbackPopup visible={showFeedbackPopup} onClose={() => setShowFeedbackPopup(false)} pageName='Settings' instructions={settingsFeedbackInstructions} questions={settingsFeedbackQuestions} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: "100%",
    backgroundColor: COLORS.lightBackground,
  },
  safeArea: {
    flex: 1,
  },
  darkContainer: {
    backgroundColor: COLORS.darkBackground,
  },
  settingsContainer: {
    padding: 15,
    paddingBottom: 80,
  },
  settingItem: {
    borderRadius: 8,
    paddingVertical: 15,
    paddingHorizontal: 15,
    marginBottom: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  /** Tighter vertical padding so title-to-title spacing matches single-line rows above/below */
  settingItemWithHelp: {
    paddingVertical: 7,
  },
  /** Denser rows for Information section links */
  compactSettingItem: {
    paddingVertical: 8,
    marginBottom: 0,
  },
  darkSettingItem: {
    backgroundColor: COLORS.darkItemBackground,
  },
  itemLabel: {
    flexDirection: "row",
    alignItems: "center",
  },
  itemLabelWithToggle: {
    flex: 1,
    marginRight: 16,
    minWidth: 0,
  },
  icon: {
    marginRight: 10,
  },
  itemText: {
    fontSize: 16,
    color: COLORS.lightSecondaryText,
  },
  darkItemText: {
    color: COLORS.darkText,
  },
  settingsToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
    width: 138,
    flexShrink: 0,
  },
  togglePill: {
    width: 66,
    paddingHorizontal: 4,
    paddingVertical: 3,
    borderRadius: 12,
    minHeight: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  togglePillActiveRed: {
    backgroundColor: "#ef9a9a",
  },
  togglePillActiveGreen: {
    backgroundColor: "#4CAF50",
  },
  togglePillThemeLight: {
    backgroundColor: "#FFE082",
  },
  togglePillThemeDark: {
    backgroundColor: COLORS.primary,
  },
  togglePillText: {
    fontSize: 11,
    lineHeight: 14,
    color: "#4e4e4e",
    fontWeight: "500",
    textAlign: "center",
    includeFontPadding: false,
    textAlignVertical: "center",
  },
  togglePillTextActive: {
    color: "#fff",
    fontWeight: "bold",
  },
  togglePillTextDarkEmphasis: {
    color: "#333",
    fontWeight: "bold",
  },
  darkTogglePillText: {
    color: "#bdbdbd",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: COLORS.modalOverlay,
    justifyContent: "center",
    alignItems: "center",
  },
  modalBox: {
    backgroundColor: COLORS.lightModalBackground,
    padding: 20,
    borderRadius: 10,
    alignItems: "center",
  },
  modalText: {
    fontSize: 18,
    fontWeight: "bold",
  },
  closeModalButton: {
    marginTop: 15,
    backgroundColor: COLORS.primary,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 6,
  },
  closeButtonText: {
    color: COLORS.darkText,
    fontWeight: "bold",
  },
  apiKeysContainer: {
    backgroundColor: "rgba(255, 255, 255, 0.8)",
    padding: 10,
    borderRadius: 5,
    marginTop: 16,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: "#ddd",
    width: "90%",
    alignSelf: "center",
  },
  darkApiKeysContainer: {
    backgroundColor: COLORS.darkItemBackground,
    borderColor: COLORS.lightQuaternaryText,
  },
  apiKeysTitle: {
    fontSize: 16,
    fontWeight: "bold",
    marginBottom: 8,
    color: "#333",
  },
  darkApiKeysTitle: {
    color: COLORS.darkText,
  },
  apiKeysText: {
    fontSize: 14,
    color: "#666",
    marginBottom: 4,
  },
  darkApiKeysText: {
    color: COLORS.lightQuaternaryText,
  },
  bottomLogoutButton: {
    ...EDIT_PROFILE_PILL,
    paddingVertical: 8,
    paddingHorizontal: 18,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    backgroundColor: SL.cardBg,
    minWidth: 96,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    marginVertical: 20,
    marginBottom: 30,
  },
  darkBottomLogoutButton: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  bottomLogoutText: {
    ...EDIT_PROFILE_PILL_TEXT,
    fontSize: 13,
    color: "#374151",
  },
  darkBottomLogoutText: {
    color: "#e5e7eb",
  },
  qrModalBox: {
    backgroundColor: COLORS.lightModalBackground,
    padding: 30,
    borderRadius: 15,
    alignItems: "center",
    minWidth: 300,
  },
  qrModalTitle: {
    fontSize: 24,
    fontWeight: "bold",
    marginBottom: 8,
    color: COLORS.lightSecondaryText,
  },
  qrModalSubtitle: {
    fontSize: 16,
    marginBottom: 25,
    color: COLORS.lightQuaternaryText,
    textAlign: "center",
  },
  qrCodeContainer: {
    marginBottom: 25,
    padding: 15,
    backgroundColor: COLORS.lightQrBackground,
    borderRadius: 10,
  },
  buildInfoContainer: {
    marginTop: 20,
    marginBottom: 10,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  dateTimeText: {
    fontSize: 12,
    color: COLORS.lightQuaternaryText,
    textAlign: "center",
  },
  darkDateTimeText: {
    color: COLORS.darkTertiaryText,
  },
  settingsGroupContainer: {
    borderWidth: 1,
    borderColor: COLORS.lightBorderColor,
    borderRadius: 10,
    backgroundColor: COLORS.lightGroupBackground,
    marginBottom: 16,
    overflow: "hidden",
  },
  darkSettingsGroupContainer: {
    backgroundColor: COLORS.darkGroupBackground,
    borderColor: COLORS.darkBorderColor,
  },
  settingsGroupHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 10,
    paddingHorizontal: 15,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.lightBorderColorLight,
    backgroundColor: COLORS.lightGroupHeaderBackground,
  },
  settingsGroupHeaderText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.lightTertiaryText,
  },
  darkModalBox: {
    backgroundColor: COLORS.darkModalBackground,
  },
  customizeUrlInput: {
    alignSelf: "stretch",
    borderWidth: 1,
    borderColor: COLORS.lightBorderColorLight,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: COLORS.lightSecondaryText,
    backgroundColor: COLORS.lightBackground,
  },
  darkCustomizeUrlInput: {
    borderColor: COLORS.darkBorderColor,
    backgroundColor: COLORS.darkItemBackground,
    color: COLORS.darkText,
  },
  customizeUrlStatusText: {
    alignSelf: "stretch",
    fontSize: 13,
    marginBottom: 10,
    lineHeight: 18,
  },
  customizeUrlStatusError: {
    color: "#c62828",
    fontWeight: "600",
  },
  customizeUrlButtonRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    alignSelf: "stretch",
    gap: 10,
    marginTop: 4,
  },
  customizeUrlCancelButton: {
    flex: 1,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  customizeUrlCancelButtonText: {
    fontSize: 15,
    color: COLORS.lightQuaternaryText,
    fontWeight: "600",
  },
  customizeUrlSaveButton: {
    flex: 1.4,
    marginTop: 0,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 40,
  },
  warningTitle: {
    fontSize: 20,
    fontWeight: "bold",
    color: COLORS.lightSecondaryText,
    marginBottom: 10,
    textAlign: "center",
  },
  darkWarningTitle: {
    color: COLORS.darkText,
  },
  warningText: {
    fontSize: 16,
    color: COLORS.lightQuaternaryText,
    textAlign: "center",
    marginBottom: 20,
    lineHeight: 22,
  },
  darkWarningText: {
    color: COLORS.darkSecondaryText,
  },
  warningButtonContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    width: "100%",
    gap: 10,
  },
  warningButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 6,
    alignItems: "center",
  },
  cancelButton: {
    backgroundColor: COLORS.cancelButtonBackground,
  },
  cancelButtonText: {
    color: COLORS.lightSecondaryText,
    fontWeight: "bold",
    fontSize: 16,
  },
  confirmButton: {
    backgroundColor: COLORS.warningRed,
  },
  confirmButtonText: {
    color: COLORS.darkText,
    fontWeight: "bold",
    fontSize: 16,
  },
  settingsSectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "rgba(75, 46, 131, 0.5)", // 50% opacity of Settings header color #4B2E83
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
  },
  settingsSectionHeaderText: {
    fontSize: 14,
    fontWeight: "bold",
    color: "#000",
    letterSpacing: 1,
  },
  informationSectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "rgba(75, 46, 131, 0.5)", // 50% opacity of Settings header color #4B2E83
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
    marginTop: 16,
  },
  informationSectionHeaderText: {
    fontSize: 14,
    fontWeight: "bold",
    color: "#000",
    letterSpacing: 1,
  },

  // Nearby POC styles
  nearbySectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(75, 46, 131, 0.5)",
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
    marginTop: 16,
  },
  nearbySectionHeaderText: {
    fontSize: 14,
    fontWeight: "bold",
    color: "#000",
    letterSpacing: 1,
  },
  nearbyActionButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 15,
    paddingHorizontal: 15,
    marginBottom: 10,
    borderRadius: 8,
  },
  /** Matches settingItemWithHelp — keeps title-to-title rhythm with subtext rows (Settings + this section) */
  nearbyActionButtonWithHelp: {
    paddingVertical: 8,
  },
  darkNearbyActionButton: {
    backgroundColor: COLORS.darkItemBackground,
  },
  nearbyActionText: {
    fontSize: 16,
    fontWeight: "bold",
    color: COLORS.lightSecondaryText,
    flex: 1,
  },
  darkNearbyActionText: {
    color: COLORS.darkText,
  },
  nearbySubText: {
    fontSize: 12,
    color: COLORS.lightQuaternaryText,
    marginTop: 2,
  },
  darkNearbySubText: {
    color: COLORS.darkTertiaryText,
  },
  nearbyModalBox: {
    backgroundColor: COLORS.lightModalBackground,
    padding: 24,
    borderRadius: 14,
    alignItems: "center",
    width: "88%",
  },
  nearbyModalTitle: {
    fontSize: 20,
    fontWeight: "bold",
    color: COLORS.lightSecondaryText,
    marginBottom: 6,
    textAlign: "center",
  },
  nearbyModalSubtitle: {
    fontSize: 13,
    color: COLORS.lightQuaternaryText,
    textAlign: "center",
    marginBottom: 16,
    lineHeight: 18,
  },
  locationOptionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 13,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: COLORS.lightGroupBackground,
    marginBottom: 8,
    width: "100%",
  },
  darkLocationOptionRow: {
    backgroundColor: COLORS.darkItemBackground,
  },
  locationOptionText: {
    fontSize: 15,
    color: COLORS.lightSecondaryText,
  },
  nearbyEmptyContainer: {
    alignItems: "center",
    paddingVertical: 24,
    gap: 10,
  },
  nearbyEmptyText: {
    fontSize: 14,
    color: COLORS.lightQuaternaryText,
    textAlign: "center",
    lineHeight: 20,
  },
  nearbyUserRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: COLORS.lightGroupBackground,
    marginBottom: 8,
    width: "100%",
    gap: 10,
  },
  nearbyAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  nearbyAvatarFallback: {
    backgroundColor: COLORS.primaryTransparent,
    justifyContent: "center",
    alignItems: "center",
  },
  nearbyAvatarInitials: {
    color: COLORS.darkText,
    fontWeight: "bold",
    fontSize: 14,
  },
  nearbyUserName: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.lightSecondaryText,
  },
  nearbyDistanceText: {
    fontSize: 12,
    color: COLORS.lightQuaternaryText,
    marginTop: 2,
  },
  nearbyActionBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 8,
  },
  nearbyMessageBtn: {
    backgroundColor: "#AF52DE",
    borderColor: "#AF52DE",
  },
  nearbyIgnoreBtn: {
    backgroundColor: "#e57373",
    borderColor: "#e57373",
  },
  nearbyUnignoreBtn: {
    backgroundColor: "#66bb6a",
    borderColor: "#66bb6a",
  },
  ignoredSectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 14,
    marginBottom: 4,
    paddingHorizontal: 4,
  },
  ignoredSectionTitle: {
    fontSize: 12,
    color: "#aaa",
    fontWeight: "600",
    letterSpacing: 0.5,
  },
  ignoredRow: {
    opacity: 0.5,
  },
  ignoredAvatar: {
    opacity: 0.6,
  },
  ignoredName: {
    textDecorationLine: "line-through",
    color: "#999",
  },

  // ── Nearby privacy settings matrix (used inside modal) ───────────────────
  nearbyPrivacyGroupLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#555",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    marginBottom: 8,
    marginTop: 4,
  },
  messagesPrivacyToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    alignSelf: "stretch",
    width: "100%",
    paddingVertical: 6,
    paddingLeft: 4,
    paddingRight: 4,
    gap: 16,
  },
  messagesPrivacyToggleLabelWrap: {
    flex: 1,
    minWidth: 0,
    alignItems: "flex-start",
  },
  messagesPrivacyToggleLabel: {
    flex: 1,
    marginTop: 0,
    marginBottom: 0,
    textAlign: "left",
    paddingRight: 4,
  },
  messagesPrivacyToggleHint: {
    fontSize: 12,
    color: "#777",
    marginTop: 4,
    textAlign: "left",
    textTransform: "none",
    letterSpacing: 0,
    fontWeight: "400",
  },
  messagesPrivacySectionLabel: {
    alignSelf: "stretch",
    width: "100%",
    textAlign: "left",
    marginTop: 2,
    marginBottom: 4,
    paddingLeft: 4,
  },
  messagesPrivacyTitle: {
    fontSize: 18,
    marginBottom: 2,
  },
  messagesPrivacySubtitle: {
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 8,
  },
  messagesPrivacyModalBox: {
    maxHeight: "94%",
    width: "94%",
    maxWidth: 520,
    alignItems: "stretch",
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 10,
  },
  messagesPrivacyModalScroll: {
    width: "100%",
    flexGrow: 0,
    flexShrink: 1,
  },
  messagesPrivacyModalScrollContent: {
    alignItems: "stretch",
    paddingBottom: 4,
  },
  messagesPrivacyFooter: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#d0d0d0",
  },
  messagesPrivacyFooterDark: {
    borderTopColor: "#444",
  },
  messagesPrivacySaveButton: {
    flex: 1,
    marginTop: 0,
    alignSelf: "stretch",
  },
  messagesPrivacySaveBusy: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  messagesPrivacyPhoneLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  messagesPrivacyPhoneLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#3D5CAC",
  },
  messagesPrivacyPhoneUnverified: {
    fontSize: 12,
    fontWeight: "600",
    color: "#e65100",
  },
  messagesPrivacyPhoneRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  messagesPrivacyPhoneInput: {
    flex: 1,
    backgroundColor: "#fff",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#CCC",
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 15,
    color: "#111",
  },
  messagesPrivacyPhoneInputDark: {
    backgroundColor: "#1a1a1a",
    borderColor: "#555",
    color: "#fff",
  },
  messagesPrivacyVerifyButton: {
    backgroundColor: "#c62828",
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    justifyContent: "center",
    alignItems: "center",
  },
  messagesPrivacyVerifyButtonText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 12,
  },
  messagesPrivacySmsConfirmLabel: {
    fontSize: 11,
    color: COLORS.lightQuaternaryText,
    marginTop: 8,
    marginBottom: 0,
    alignSelf: "stretch",
    lineHeight: 15,
  },
  messagesPrivacySmsBubbleText: {
    fontSize: 11,
    lineHeight: 15,
    color: COLORS.lightText,
    fontWeight: "500",
  },
  messagesPrivacyAlwaysNote: {
    alignSelf: "stretch",
    width: "100%",
    fontSize: 11,
    color: "#777",
    textAlign: "left",
    marginTop: 8,
    paddingHorizontal: 4,
    lineHeight: 15,
  },
  // Indent radios to sit under the "C" in "Who can send me messages" (uppercase "WHO ").
  messagesPrivacyOptionRow: {
    paddingLeft: 28,
    paddingVertical: 3,
  },
  messagesPrivacyCheckboxGroup: {
    paddingLeft: 48,
  },
  nearbyPrivacyOptionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 5,
    paddingLeft: 4,
    alignSelf: "stretch",
    width: "100%",
  },
  nearbyPrivacyOptionText: {
    fontSize: 13,
    color: "#333",
    textAlign: "left",
  },
  nearbyPrivacyCheckboxGroup: {
    paddingLeft: 28,
    marginTop: 2,
    marginBottom: 4,
    alignSelf: "stretch",
    width: "100%",
  },
  nearbyPrivacyCheckboxRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 4,
  },
  nearbyPrivacyDivider: {
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
    marginVertical: 10,
  },
});
