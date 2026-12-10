import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from "react";
import {
  View,
  Text,
  TextInput,
  Linking,
  TouchableOpacity,
  Alert,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Image,
  SafeAreaView,
  TouchableWithoutFeedback,
  Platform,
  Pressable,
  Modal,
  KeyboardAvoidingView,
  FlatList,
  findNodeHandle,
  UIManager,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
// import axios from 'axios';
import SeekingCardDetails from "../components/SeekingCardDetails";
import OfferingCardDetails from "../components/OfferingCardDetails";
import PostOwnerStats from "../components/PostOwnerStats";
import MiniCard from "../components/MiniCard";
import ConnectionPathChain from "../components/ConnectionPathChain";
import { mapBusinessToMiniCard } from "../utils/mapBusinessToMiniCard";
import BottomNavBar from "../components/BottomNavBar";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import ProfileOverview from "../components/ProfileOverview";
import { SL, getScreenTheme } from "../config/smartLinksTheme";
import { decodeSocialLinkKey } from "../utils/socialLinksCodec";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useUnread } from "../contexts/UnreadContext";
import { useFocusEffect } from "@react-navigation/native";
import { useTabRefresh } from "../hooks/useTabRefresh";
import {
  API_BASE_URL,
  USER_PROFILE_INFO_ENDPOINT,
  USER_INFO_ENDPOINT,
  BUSINESS_INFO_ENDPOINT,
  CIRCLES_ENDPOINT,
  PROFILE_VIEWS_ENDPOINT,
  BUSINESS_RESULTS_ENDPOINT,
  BUSINESS_DETAILS_ENDPOINT,
  RESUME_FILE_ENDPOINT,
  EVENTS_ENDPOINT,
  // BUSINESS_TAG_SEARCH_ENDPOINT, // disabled for testing without businesstagsearch
} from "../apiConfig";
import { formatDateTimeCompactForDisplay, parseDateTime, utcIsoToLocalStored } from "../utils/profileDateTime";
import { ResumeQuickLook } from "../components/ResumeQuickLook";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { parseCircleReminderEnabled } from "../utils/circleReminder";
import { enforceTempPasswordGraceFromUserRow } from "../utils/tempPasswordGrace";
import config from "../config";
import { useDarkMode } from "../contexts/DarkModeContext";
import { reinitializeUnreadFromOutside } from "../contexts/UnreadContext";
import { persistMyBusinessUidsFromProfile } from "../utils/myBusinessUids";
import { saveSessionProfilePayload, clearUserProfileCacheStorage, getSessionProfile, mapSessionBusinesses, resolveBusinessUid, resolveBusinessUidFromProfileRow } from "../utils/sessionProfile";
import { takeSkipNextOwnProfileGet } from "../utils/ensureSessionProfileUid";
import { profileBusinessHasRealOwnership } from "../utils/businessOwnership";
import { useSessionBusinesses } from "../contexts/SessionProfileContext";
import { sanitizeText } from "../utils/textSanitizer";
import { getPersonalDisplayFlags } from "../utils/profileAudience";
import { mergePendingOauthIdentityIntoPayload } from "../utils/oauthPendingProfileImage";
import { upsertReferralNetworkRelationship } from "../utils/searchReferralProfiles";
import { getBusinessSuggestions as fetchGooglePlaces, getPlaceAddressDetails } from "../utils/googlePlaces";
import { isWishEnded } from "../utils/wishUtils";
import { resolveProfileItemImageUri } from "../utils/resolveProfileItemImageUri";
import ProfileSectionItemImage from "../components/ProfileSectionItemImage";
import ProfileItemEditIcon from "../components/ProfileItemEditIcon";
import ReorderArrows from "../components/ReorderArrows";
import ReviewImageStrip from "../components/ReviewImageStrip";
import { formatExpertiseModeForDisplay, getExpertiseModeIoniconNames } from "../utils/expertiseMode";
import { resolveAudienceLevel, resolveVisibilityLevel } from "../components/ConnectionVisibilityPicker";
import { recordOfferingMessageResponse } from "../utils/offeringMessageResponse";
import { buildOfferingReplyContext, buildSeekingReplyContext } from "../utils/chatReplyContext";
import FeedbackPopup from "../components/FeedbackPopup";
import AddToCartDetailsModal from "../components/AddToCartDetailsModal";
import { useHeaderCart } from "../components/HeaderCartButton";
import FlagOfferingModal from "../components/FlagOfferingModal";
import FlagSeekingModal from "../components/FlagSeekingModal";
import ReferSeekingModal from "../components/ReferSeekingModal";
import HelpSeekingModal from "../components/HelpSeekingModal";
import FlagProfileModal from "../components/FlagProfileModal";
import FindSeekersModal from "../components/FindSeekersModal";
import FindOfferersModal from "../components/FindOfferersModal";
import OfferingModerationBanner from "../components/OfferingModerationBanner";
import SeekingModerationBanner from "../components/SeekingModerationBanner";
import BusinessModerationBanner from "../components/BusinessModerationBanner";
import { expertiseCartPersistedFields, expertiseDataForCartModal, profileDataForCartModal } from "../utils/offeringCartUtils";
import { upsertExpertiseCartItem } from "../utils/expertiseCartStorage";
import { getHeaderColors } from "../config/headerColors";
import { isSocialLinksSectionPublic } from "../utils/profileSectionDefaults";
import {
  canOfferingBeEdited,
  getOfferingModeratedState,
  isOfferingModeratedBlocked,
  MODERATED_ACKNOWLEDGED,
  MODERATED_TAKEN_DOWN,
  normalizeOfferingModeration,
} from "../utils/offeringModeration";
import { buildOfferingCardModel, mapOfferingFormToPayload, mapProfileOfferingToFormItem } from "../utils/offeringResubmission";
import {
  canSeekingBeEdited,
  getSeekingModeratedState,
  isSeekingModeratedBlocked,
  normalizeSeekingModeration,
} from "../utils/seekingModeration";
import { mapProfileWishToFormItem, mapWishFormToPayload, pickSeekingListingCommerceFields } from "../utils/wishResubmission";
import {
  buildProfileModerationItem,
  getProfileModerationStatusLabel,
  isProfileOwnerRestricted,
  isProfileVisibilityBlocked,
  normalizeProfileModeration,
  MODERATED_TAKEN_DOWN as PROFILE_MODERATED_TAKEN_DOWN,
} from "../utils/profileModeration";
import { getBusinessModeratedState, isBusinessModeratedBlocked, normalizeBusinessModeration, MODERATED_ACKNOWLEDGED as BUSINESS_MODERATED_ACKNOWLEDGED } from "../utils/businessModeration";
import { DELETED_USER_LABEL, isProfileDeleted } from "../utils/deletedProfile";
import { normalizeProductLinkUrl, productLinkDisplayLabel } from "../utils/productLinkLabel";
import { setViewedProfileCache } from "../utils/viewedProfileCache";
import { fetchProfileByPersonalUrl, normalizePersonalUrl } from "../utils/profilePersonalUrl";
import { RELATIONSHIP_GROUPS, normalizeRelationship, relationshipLabel } from "../utils/relationshipTypes";
import { normalizePersonalInterests } from "../utils/personalInterests";

const ProfileScreenAPI = USER_PROFILE_INFO_ENDPOINT;
console.log(`ProfileScreen - Full endpoint: ${ProfileScreenAPI}`);

const EVENT_ACCENT = getHeaderColors("events").backgroundColor || "#C2185B";

/** Normalise GET /events list payloads into an array. */
function extractProfileEvents(json) {
  const raw = json?.result ?? json?.events ?? json;
  return Array.isArray(raw) ? raw : [];
}

function isProfileEventRegistered(event) {
  const status = event?.event_my_status || (event?.event_is_registered ? "confirmed" : null);
  return status === "confirmed" || status === "waitlisted";
}

function profileEventToDate(stored) {
  const { date, time } = parseDateTime(stored);
  if (!date) return null;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes());
}

function isProfileEventOver(event) {
  const endDt = profileEventToDate(event?.event_end) || profileEventToDate(event?.event_start);
  return !!endDt && endDt.getTime() < Date.now();
}

function sortProfileEventsByStart(a, b) {
  return String(a?.event_start || "").localeCompare(String(b?.event_start || ""));
}

function splitProfileEventsCurrentAndPast(list) {
  const current = [];
  const past = [];
  (list || []).forEach((ev) => {
    if (isProfileEventOver(ev)) past.push(ev);
    else current.push(ev);
  });
  current.sort(sortProfileEventsByStart);
  past.sort((a, b) => sortProfileEventsByStart(b, a));
  return { current, past };
}

/** Circles rows may store referral-tree distance in circle_num_nodes; Level 1 only. */
function isLevel1CircleRow(row) {
  const raw = row?.circle_num_nodes;
  if (raw == null || raw === "") return true;
  return Number(raw) === 1;
}

function toProfileEventLocal(event) {
  if (!event || typeof event !== "object") return event;
  return {
    ...event,
    event_start: utcIsoToLocalStored(event.event_start) || event.event_start,
    event_end: utcIsoToLocalStored(event.event_end) || event.event_end,
  };
}

/**
 * Unwrap common API shapes so ProfileScreen always sees flat { personal_info, experience_info, ... }.
 * Backend changes (Lambda proxy body, { data }, { result }) previously left user null: the user_uid
 * bootstrap required personal_info.profile_personal_uid on the raw JSON top level.
 */
function normalizeUserProfileInfoResponse(raw) {
  if (raw == null || typeof raw !== "object") return raw;
  let cur = raw;

  if (typeof cur.body === "string") {
    const trimmed = cur.body.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const inner = JSON.parse(cur.body);
        if (inner && typeof inner === "object") cur = inner;
      } catch (_) {}
    }
  }

  const missingPersonalBlock = (o) => o == null || (o.personal_info == null && o.profile_info == null);

  if (cur.data && typeof cur.data === "object" && missingPersonalBlock(cur)) {
    cur = cur.data;
  }
  if (cur.result && typeof cur.result === "object" && missingPersonalBlock(cur)) {
    cur = cur.result;
  }

  if (typeof cur.personal_info === "string") {
    try {
      const p = JSON.parse(cur.personal_info);
      if (p && typeof p === "object") cur = { ...cur, personal_info: p };
    } catch (_) {}
  }

  // Backend userprofileinfo uses profile_info + email_id; UI expects personal_info + user_email
  if (cur.personal_info == null && cur.profile_info != null && typeof cur.profile_info === "object") {
    cur = { ...cur, personal_info: cur.profile_info };
  }
  if ((cur.user_email == null || cur.user_email === "") && cur.email_id != null && cur.email_id !== "") {
    cur = { ...cur, user_email: cur.email_id };
  }

  if (cur.social_links == null && Array.isArray(cur.links_info) && cur.links_info.length > 0) {
    const social = {};
    const socialIcons = {};
    const socialPublic = {};
    for (const row of cur.links_info) {
      if (!row || typeof row !== "object") continue;
      const rawName = String(row.social_link_name || row.link_name || row.platform || "").trim();
      const url = row.profile_link_url || row.social_link_url || row.url || row.link || "";
      const icon = row.social_link_icon || null;
      if (!rawName || !url) continue;
      // Preserve platform::title keys so custom titles survive this flatten.
      const decoded = decodeSocialLinkKey(rawName, url);
      const mapKey = decoded.title ? rawName : decoded.platform || rawName;
      social[mapKey] = url;
      const pubFlag = row.social_link_is_public ?? row.isPublic;
      socialPublic[mapKey] = !(pubFlag === 0 || pubFlag === "0" || pubFlag === false);
      if (icon) socialIcons[mapKey] = icon;
    }
    if (Object.keys(social).length > 0) {
      cur = {
        ...cur,
        social_links: social,
        social_icons: socialIcons,
        social_links_public: cur.social_links_public || socialPublic,
      };
    }
  }

  return cur;
}

function getProfilePersonalUid(apiUser) {
  if (!apiUser || typeof apiUser !== "object") return "";
  const pi = apiUser.personal_info || apiUser.profile_info;
  const fromPi = pi && typeof pi === "object" ? pi.profile_personal_uid || pi.profile_uid : "";
  if (fromPi != null && String(fromPi).trim() !== "") return String(fromPi).trim();
  const top = apiUser.profile_personal_uid || apiUser.profile_uid;
  return top != null ? String(top).trim() : "";
}

/** API may return a JSON string, an array, or a single object; .map must not throw. */
function parseProfileJsonArray(val) {
  if (val == null || val === "") return [];
  let v = val;
  if (typeof val === "string") {
    try {
      v = JSON.parse(val);
    } catch {
      return [];
    }
  }
  if (Array.isArray(v)) return v;
  if (v && typeof v === "object") return [v];
  return [];
}

/** Matches SearchScreen: 💰 with a slash overlay for "no bounty" */
function NoBountyIcon({ darkMode }) {
  return (
    <View style={profileStyles.noBountyIconWrap} accessibilitylabel='No bounty'>
      <Text style={profileStyles.noBountyEmoji}>💰</Text>
      <View pointerEvents='none' style={[profileStyles.noBountySlash, darkMode && profileStyles.darkNoBountySlash]} />
    </View>
  );
}

// Helper function to format phone number for display
const formatPhoneNumberForDisplay = (phoneNumber) => {
  if (!phoneNumber) return "";
  const cleaned = ("" + phoneNumber).replace(/\D/g, "");
  const national = cleaned.length === 11 && cleaned.startsWith("1") ? cleaned.slice(1) : cleaned;
  if (national.length !== 10) return phoneNumber;
  const match = national.match(/^(\d{3})(\d{3})(\d{4})$/);
  if (match) {
    return `+1 (${match[1]}) ${match[2]}-${match[3]}`;
  }
  return phoneNumber;
};

// Display stored "YYYY-MM-DD HH:mm" or "YYYY-MM-DDTHH:mm" as "mm-dd-yyyy hh:mm"
const formatDateTimeForDisplay = (value) => {
  if (!value || typeof value !== "string" || value.trim() === "") return "";
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[\sT](\d{1,2}):(\d{2})/);
  if (match) {
    const [, y, m, d, h, min] = match;
    return `${m}/${d}/${y} ${String(parseInt(h, 10)).padStart(2, "0")}:${min}`;
  }
  return value;
};

function resolveScrollTargetNode(targetRef) {
  if (!targetRef) return null;
  if (targetRef.current) return targetRef.current;
  if (typeof targetRef === "object" && targetRef._nativeNode) return targetRef._nativeNode;
  return targetRef;
}

function isProfileOfferingVisible(exp, isCurrentUserProfile) {
  if (getOfferingModeratedState(exp) === MODERATED_ACKNOWLEDGED) return false;
  return isCurrentUserProfile ? exp.isPublic || isOfferingModeratedBlocked(exp) : exp.isPublic;
}

/** Profile tab section in the Experience card format. Collapse stays on the right.
 *  `bare` — no outer white shell (2 layers: page bg + item cards); header row still shows icon/title/+. */
function ExperienceOverviewCard({ title, icon, iconColor, iconBg, expanded, onToggle, onAdd, addLabel, darkMode, headerRight = null, bare = false, children }) {
  if (bare) {
    return (
      <View style={styles.expOverviewBare}>
        <View style={styles.expOverviewBareHeader}>
          <View style={[styles.expOverviewIcon, { backgroundColor: iconBg }]}>
            <Ionicons name={icon} size={16} color={iconColor} />
          </View>
          <View style={styles.expOverviewTitleRow}>
            <Text style={[styles.expOverviewTitle, darkMode && styles.expOverviewTitleDark]} numberOfLines={2}>
              {title}
            </Text>
            {typeof onAdd === "function" ? (
              <TouchableOpacity
                onPress={onAdd}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole='button'
                accessibilityLabel={addLabel || `Edit ${title}`}
                activeOpacity={0.7}
                style={styles.expOverviewAddHit}
              >
                <Text style={styles.expOverviewAddPlus}>+</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <View style={styles.expOverviewHeaderSpacer} />
          {headerRight}
        </View>
        {children}
      </View>
    );
  }

  return (
    <View style={[styles.expOverviewCard, darkMode && styles.expOverviewCardDark]}>
      <View style={[styles.expOverviewHeader, expanded && styles.expOverviewHeaderOpen]}>
        <View style={[styles.expOverviewIcon, { backgroundColor: iconBg }]}>
          <Ionicons name={icon} size={16} color={iconColor} />
        </View>
        <View style={styles.expOverviewTitleRow}>
          <TouchableOpacity onPress={onToggle} activeOpacity={0.7} style={styles.expOverviewTitleHit} accessibilityRole='button' accessibilityLabel={expanded ? `Collapse ${title}` : `Expand ${title}`}>
            <Text style={[styles.expOverviewTitle, darkMode && styles.expOverviewTitleDark]} numberOfLines={2}>
              {title}
            </Text>
          </TouchableOpacity>
          {typeof onAdd === "function" ? (
            <TouchableOpacity
              onPress={onAdd}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole='button'
              accessibilityLabel={addLabel || `Edit ${title}`}
              activeOpacity={0.7}
              style={styles.expOverviewAddHit}
            >
              <Text style={styles.expOverviewAddPlus}>+</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        <View style={styles.expOverviewHeaderSpacer} />
        {headerRight}
        <TouchableOpacity
          onPress={onToggle}
          activeOpacity={0.7}
          accessibilityRole='button'
          accessibilityLabel={expanded ? `Collapse ${title}` : `Expand ${title}`}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={20} color={darkMode ? "#cccccc" : SL.textMuted} />
        </TouchableOpacity>
      </View>
      {expanded ? children : null}
    </View>
  );
}

function ProfileSectionEmpty({ darkMode, children }) {
  return <Text style={[styles.expOverviewEmpty, darkMode && styles.expOverviewEmptyDark]}>{children}</Text>;
}

const ProfileScreen = ({ route, navigation }) => {
  // modified on 11/08 - for network profile navigation
  // Allows opening a specific user's profile when navigating from the Network screen
  const { profile_uid: routeProfileUID, profile_personal_url: routePersonalUrlRaw, returnTo, searchState, focusOfferingUid: focusOfferingUidParam, focusOfferingToken, initialTab: initialTabParam } = route.params || {};
  const routePersonalUrl = normalizePersonalUrl(routePersonalUrlRaw);
  const focusOfferingUid = String(focusOfferingUidParam || "").trim();
  const { cartCount: offeringCartCount, openCart: openOfferingCart, refreshCart: refreshOfferingCart } = useHeaderCart(navigation, { returnTo, searchState });
  const { hasUnread, unreadMessageCount } = useUnread();
  /** Logged-out (or no session) viewer of a public /ec/:slug or shared profile link. */
  const [isGuestViewer, setIsGuestViewer] = useState(false);

  /** Forward Google/Apple prefill when routing incomplete profiles to UserInfo (OAuth skips App.js profile fetch). */
  const getOauthUserInfoNavigateParams = () => {
    const op = route.params?.oauthPrefill;
    if (!op) return {};
    return {
      ...(op.googleUserInfo ? { googleUserInfo: op.googleUserInfo } : {}),
      ...(op.appleUserInfo ? { appleUserInfo: op.appleUserInfo } : {}),
    };
  };

  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState(null);
  const [profileUID, setProfileUID] = useState("");
  /** Saved resume for Overview when Visible (or own profile). */
  const [overviewResume, setOverviewResume] = useState(null);
  const [resumeQuickLookUrl, setResumeQuickLookUrl] = useState(null);
  /** Keep last painted profile so focus/resume refresh does not blank the screen. */
  const userRef = useRef(null);
  const profileUIDRef = useRef("");
  useEffect(() => {
    userRef.current = user;
  }, [user]);
  useEffect(() => {
    profileUIDRef.current = profileUID;
  }, [profileUID]);
  /** Businesses for a profile being viewed (not the logged-in user). Own profile uses session hook. */
  const [viewedProfileBusinesses, setViewedProfileBusinesses] = useState([]);
  /** Moderation fields keyed by business uid — merged onto session businesses for own profile UI. */
  const [businessModerationByUid, setBusinessModerationByUid] = useState({});
  const [isCurrentUserProfile, setIsCurrentUserProfile] = useState(false);
  const [offeringCartModalItem, setOfferingCartModalItem] = useState(null);
  const [flagModalOffering, setFlagModalOffering] = useState(null);
  const [flagModalSeeking, setFlagModalSeeking] = useState(null);
  const [referModalSeeking, setReferModalSeeking] = useState(null);
  const [helpModalSeeking, setHelpModalSeeking] = useState(null);
  const [findSeekersOffering, setFindSeekersOffering] = useState(null);
  const [findOfferersSeeking, setFindOfferersSeeking] = useState(null);
  const [showFlagProfileModal, setShowFlagProfileModal] = useState(false);
  const [isAdminViewer, setIsAdminViewer] = useState(false);
  const [showRelationshipDropdown, setShowRelationshipDropdown] = useState(false);
  const [existingRelationship, setExistingRelationship] = useState(null);
  const [relationshipType, setRelationshipType] = useState(null);
  const [circleUid, setCircleUid] = useState(null);
  /** Logged-in viewer profile_uid — used for connection path chain when viewing others. */
  const [viewerProfileUid, setViewerProfileUid] = useState("");
  const { darkMode } = useDarkMode();
  const { businesses: sessionBusinesses } = useSessionBusinesses();
  const businessesData = useMemo(() => {
    if (!isCurrentUserProfile) {
      return viewedProfileBusinesses;
    }
    return (sessionBusinesses || []).map((business) => {
      const uid = resolveBusinessUid(business);
      return {
        ...business,
        ...(businessModerationByUid[uid] || {}),
      };
    });
  }, [isCurrentUserProfile, sessionBusinesses, viewedProfileBusinesses, businessModerationByUid]);

  useEffect(() => {
    if (isCurrentUserProfile) {
      setViewedProfileBusinesses([]);
    }
  }, [isCurrentUserProfile]);

  const [showExperience, setShowExperience] = useState(true);
  const [showEducation, setShowEducation] = useState(true);
  const [showGiftRegistry, setShowGiftRegistry] = useState(true);
  const [showBusiness, setShowBusiness] = useState(true);
  const [showEventsCreated, setShowEventsCreated] = useState(true);
  const [showEventsRegistered, setShowEventsRegistered] = useState(true);
  const [showEventsCreatedPast, setShowEventsCreatedPast] = useState(true);
  const [showEventsRegisteredPast, setShowEventsRegisteredPast] = useState(true);
  const [profileEventsCreated, setProfileEventsCreated] = useState([]);
  const [profileEventsRegistered, setProfileEventsRegistered] = useState([]);
  /** profile_uid the events arrays were loaded for — avoids stale counts across profile switches. */
  const [profileEventsForUid, setProfileEventsForUid] = useState("");
  const [profileEventsLoading, setProfileEventsLoading] = useState(false);
  const [profileEventsError, setProfileEventsError] = useState(null);
  const [showReviews, setShowReviews] = useState(true);
  const [showOffering, setShowOffering] = useState(true);
  const [profileTab, setProfileTab] = useState(() => {
    const tab = String(initialTabParam || "").trim();
    return tab || "overview";
  });
  useEffect(() => {
    const tab = String(route.params?.initialTab || "").trim();
    if (!tab) return;
    setProfileTab(tab);
    if (tab === "capabilities") setShowOffering(true);
    if (tab === "needs") {
      setShowSeeking(true);
      setShowGiftRegistry(true);
    }
  }, [route.params?.initialTab]);
  /** Count of Level 1 (Circles) connections for the profile being viewed. */
  const [level1ConnectionCount, setLevel1ConnectionCount] = useState(null);
  const scrollViewRef = useRef(null);
  const offeringCardRefs = useRef({});
  const focusOfferingHandledRef = useRef("");

  // Review search modal
  const [reviewSearchVisible, setReviewSearchVisible] = useState(false);
  const [reviewSearchQuery, setReviewSearchQuery] = useState("");
  const [reviewSearchResults, setReviewSearchResults] = useState([]);
  const [reviewSearchLoading, setReviewSearchLoading] = useState(false);
  const [reviewSearchDone, setReviewSearchDone] = useState(false);
  // Google Places autocomplete
  const [placeSuggestions, setPlaceSuggestions] = useState([]);
  const [savingGooglePlace, setSavingGooglePlace] = useState(false);
  const placesDebounceRef = useRef(null);

  const fetchPlacesSuggestions = (text) => {
    if (placesDebounceRef.current) clearTimeout(placesDebounceRef.current);
    if (!text.trim()) {
      setPlaceSuggestions([]);
      return;
    }
    placesDebounceRef.current = setTimeout(async () => {
      const results = await fetchGooglePlaces(text);
      setPlaceSuggestions(results);
    }, 400);
  };

  // ─── User picks a Google Place from the overlay ────────────────────────────
  const handleGooglePlaceSelect = async (place) => {
    setPlaceSuggestions([]);
    setReviewSearchVisible(false);
    setSavingGooglePlace(true);
    try {
      const pd = await getPlaceAddressDetails(place.place_id);
      const uid = (await AsyncStorage.getItem("user_uid")) || (await AsyncStorage.getItem("profile_uid")) || "";

      const formData = new FormData();
      formData.append("user_uid", uid);
      formData.append("business_name", place.structured_formatting?.main_text || place.description);
      formData.append("business_google_id", place.place_id);
      formData.append("business_role", "unclaimed"); // reviewer-saved; owner can claim later
      if (pd.address_line_1) formData.append("business_address_line_1", pd.address_line_1);
      if (pd.city) formData.append("business_city", pd.city);
      if (pd.state) formData.append("business_state", pd.state);
      if (pd.country) formData.append("business_country", pd.country);
      if (pd.zip) formData.append("business_zip_code", pd.zip);
      if (pd.lat != null) formData.append("business_latitude", String(pd.lat));
      if (pd.lng != null) formData.append("business_longitude", String(pd.lng));
      if (pd.phone) formData.append("business_phone_number", pd.phone);
      if (pd.website) formData.append("business_website", pd.website);

      const saveRes = await fetch(BUSINESS_INFO_ENDPOINT, { method: "POST", body: formData });
      const saveJson = await saveRes.json();

      // Backend returns business_uid even on 409 (already exists)
      let businessUid = saveJson.business_uid;

      if (saveRes.status === 409 && !businessUid) {
        // Fallback for older backend versions
        const srRes = await fetch(`${BUSINESS_RESULTS_ENDPOINT}?q=${encodeURIComponent(place.structured_formatting?.main_text || place.description)}`);
        const srJson = await srRes.json();
        const arr = Array.isArray(srJson) ? srJson : srJson.results || srJson.result || [];
        businessUid = arr[0]?.business_uid;
      }

      if (!businessUid) {
        Alert.alert("Error", "Could not find or create this business. Please try again.");
        return;
      }

      navigation.navigate("ReviewBusiness", {
        business_uid: businessUid,
        business_name: place.structured_formatting?.main_text || place.description,
      });
    } catch (e) {
      console.error("[ProfileScreen] google place select error:", e);
      Alert.alert("Error", "Could not load business. Please try again.");
    } finally {
      setSavingGooglePlace(false);
    }
  };

  const searchBusinessesForReview = async (q) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setPlaceSuggestions([]);
    setReviewSearchLoading(true);
    setReviewSearchDone(false);

    // Fire Places in parallel — results will only be shown if DB returns nothing
    fetchPlacesSuggestions(trimmed);

    try {
      const res = await fetch(`${BUSINESS_RESULTS_ENDPOINT}?q=${encodeURIComponent(trimmed)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text || text.trimStart().startsWith("<")) throw new Error("Non-JSON");
      const json = JSON.parse(text);
      // SearchScreen checks Array.isArray first — the API may return an array directly
      const arr = Array.isArray(json) ? json : json.results || json.result || [];
      const sanitize = (t) => {
        if (!t) return "";
        const s = String(t).trim();
        return s === "." ? "" : s;
      };
      let list = arr.map((b) => ({
        id: String(b.business_uid || ""),
        company: sanitize(b.business_name || b.company) || "Unknown Business",
        business_profile_img: b.business_profile_img ? b.business_profile_img.trim() : null,
        business_tag_line: sanitize(b.business_tag_line),
        rating: null,
        ratingCount: 0,
        max_bounty: b.max_bounty || b.business_max_bounty || null,
        connection_degree: null,
      }));
      // Tag search — same as SearchScreen — disabled for testing without businesstagsearch
      /*
      try {
        const tagRes = await fetch(`${BUSINESS_TAG_SEARCH_ENDPOINT}?q=${encodeURIComponent(trimmed)}`);
        const tagJson = await tagRes.json();
        const tagResults = tagJson.result || [];
        if (tagResults.length > 0) {
          const existingIds = new Set(list.map((b) => b.id));
          const tagList = tagResults
            .filter((b) => !existingIds.has(b.business_uid))
            .map((b) => ({
              id: b.business_uid,
              company: sanitize(b.business_name) || "Unknown Business",
              business_profile_img: b.business_profile_img ? b.business_profile_img.trim() : null,
              business_tag_line: sanitize(b.business_tag_line),
              rating: null,
              ratingCount: 0,
              max_bounty: null,
              connection_degree: null,
            }));
          list = [...list, ...tagList];
        }
      } catch (_) {}
      */
      // Fetch business details (ratings, connection, bounty) — same POST as SearchScreen
      try {
        const profileUid = await AsyncStorage.getItem("profile_uid");
        const uids = [...new Set(list.map((b) => b.id).filter((id) => id != null && String(id).trim() !== ""))];
        const ratingsRes = await fetch(BUSINESS_DETAILS_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            uids,
            profile_uid: profileUid || null,
          }),
        });
        const ratingsJson = await ratingsRes.json();
        if (ratingsJson.result) {
          list = list.map((b) => {
            const row = ratingsJson.result[b.id];
            return {
              ...b,
              rating: row && Number.isFinite(parseFloat(row.avg_rating)) ? parseFloat(row.avg_rating) : null,
              ratingCount: row ? row.rating_count : 0,
              connection_degree: row?.nearest_connection ?? null,
              max_bounty: row ? parseFloat(row.max_bounty) : null,
              max_per_item_bounty: row ? parseFloat(row.max_per_item_bounty) || null : null,
              max_total_bounty: row ? parseFloat(row.max_total_bounty) || null : null,
            };
          });
        }
      } catch (_) {}
      setReviewSearchResults(list);
      // Places fired in parallel — always let them show alongside DB results
    } catch (e) {
      console.error("[ProfileScreen] review search error:", e);
      setReviewSearchResults([]);
      // Places already fired in parallel — leave them to show
    } finally {
      setReviewSearchLoading(false);
      setReviewSearchDone(true);
    }
  };
  const [showSeeking, setShowSeeking] = useState(true);

  const [showFeedbackPopup, setShowFeedbackPopup] = useState(false);

  const profileFeedbackInstructions = "Instructions for Profile";

  // Define custom questions for the Account page
  const profileFeedbackQuestions = ["Profile - Question 1?", "Profile - Question 2?", "Profile - Question 3?"];

  const syncVanityUrlParam = React.useCallback(
    (personalUrl, profileUid) => {
      const slug = normalizePersonalUrl(personalUrl);
      if (!slug) return;
      const alreadyHasSlug = normalizePersonalUrl(route.params?.profile_personal_url) === slug;
      const alreadyHasUid = !profileUid || String(route.params?.profile_uid || "").trim() === String(profileUid).trim();
      if (alreadyHasSlug && alreadyHasUid) return;
      const nextParams = { profile_personal_url: slug };
      if (profileUid && !String(route.params?.profile_uid || "").trim()) {
        nextParams.profile_uid = profileUid;
      }
      // Keep returnTo in memory only — do not put it in the public /ec/:slug URL.
      navigation.setParams(nextParams);
    },
    [navigation, route.params?.profile_personal_url, route.params?.profile_uid],
  );

  const reloadProfileScreen = React.useCallback(() => {
    async function loadProfile() {
      // console.log("ProfileScreen - useFocusEffect triggered, reloading profile data");

      // Check if a specific profile_uid was passed via route params (for viewing other users' profiles)
      const loggedInProfileUID = await AsyncStorage.getItem("profile_uid");
      const loggedInUserUid = ((await AsyncStorage.getItem("user_uid")) || "").trim();
      const guest = !loggedInUserUid && !loggedInProfileUID;
      setIsGuestViewer(guest);
      if (loggedInProfileUID) setViewerProfileUid(loggedInProfileUID);
      else setViewerProfileUid("");

      // Resolve /ec/:profile_personal_url → profile_uid when deep-linked without uid.
      let resolvedRouteUid = String(routeProfileUID || "").trim();
      if (!resolvedRouteUid && routePersonalUrl) {
        try {
          if (!userRef.current) setLoading(true);
          const { apiUser, profileUid, personalUrl } = await fetchProfileByPersonalUrl(routePersonalUrl);
          resolvedRouteUid = profileUid;
          setProfileUID(profileUid);
          const isOwn = !!loggedInProfileUID && profileUid === loggedInProfileUID;
          setIsCurrentUserProfile(isOwn);
          setIsGuestViewer(guest);
          syncVanityUrlParam(personalUrl, profileUid);
          await processProfileApiUser(apiUser, profileUid, { ok: true, status: 200 });
          if (loggedInProfileUID && profileUid !== loggedInProfileUID) {
            await fetchRelationship(loggedInProfileUID, profileUid);
            recordProfileView(profileUid, loggedInProfileUID);
          }
          return;
        } catch (e) {
          console.error("ProfileScreen - vanity URL resolve failed:", e?.message || e);
          setUser(null);
          setLoading(false);
          return;
        }
      }

      const targetUid = String(resolvedRouteUid || loggedInProfileUID || "").trim();
      // Already showing this profile — refresh in background; do not replace UI with a spinner.
      const keepShowing = !!userRef.current && !!targetUid && String(profileUIDRef.current || "").trim() === targetUid;
      if (!keepShowing) setLoading(true);

      if (resolvedRouteUid) {
        // console.log("ProfileScreen - Loading profile from route params:", resolvedRouteUid);
        // console.log("ProfileScreen - Logged in profile UID:", loggedInProfileUID);
        setProfileUID(resolvedRouteUid);
        // Check if the profile being viewed matches the logged-in user's profile
        const isOwn = resolvedRouteUid === loggedInProfileUID;
        setIsCurrentUserProfile(isOwn);
        // Logged-in user: skip second GET if ensureSessionProfileUid just loaded this profile.
        if (isOwn && takeSkipNextOwnProfileGet()) {
          const session = await getSessionProfile();
          if (session?.rawProfile) {
            await processProfileApiUser(session.rawProfile, resolvedRouteUid, { ok: true, status: 200 });
            return;
          }
        }
        // Own profile cold start: paint from session cache first, then refresh.
        if (isOwn && !keepShowing) {
          const session = await getSessionProfile();
          if (session?.rawProfile && String(session.profileUid || "").trim() === String(resolvedRouteUid).trim()) {
            await processProfileApiUser(session.rawProfile, resolvedRouteUid, { ok: true, status: 200 });
            fetchUserData(resolvedRouteUid).catch(() => {});
            return;
          }
        }
        await fetchUserData(resolvedRouteUid);
        // Fetch relationship if viewing another user's profile
        if (loggedInProfileUID && resolvedRouteUid !== loggedInProfileUID) {
          await fetchRelationship(loggedInProfileUID, resolvedRouteUid);
          // Record that the logged-in user viewed this profile
          recordProfileView(resolvedRouteUid, loggedInProfileUID);
        }
        return;
      }

      let profileId = loggedInProfileUID;
      // console.log("ProfileScreen - profileId from AsyncStorage:", profileId);
      if (profileId) {
        setProfileUID(profileId);
        // console.log("ProfileScreen - Setting profileUID state to:", profileId);
        // This is the logged-in user's own profile
        setIsCurrentUserProfile(true);
        // Logged-in user: skip second GET if ensureSessionProfileUid just loaded this profile.
        if (takeSkipNextOwnProfileGet()) {
          const session = await getSessionProfile();
          if (session?.rawProfile) {
            await processProfileApiUser(session.rawProfile, profileId, { ok: true, status: 200 });
            return;
          }
        }
        // Cold start / resume: show cached session immediately, refresh without blanking.
        if (!keepShowing) {
          const session = await getSessionProfile();
          if (session?.rawProfile && String(session.profileUid || "").trim() === String(profileId).trim()) {
            await processProfileApiUser(session.rawProfile, profileId, { ok: true, status: 200 });
            fetchUserData(profileId).catch(() => {});
            return;
          }
        }
        await fetchUserData(profileId);
        return;
      }

      // If no profile_uid, try to get user_uid and fetch profile
      const userId = await AsyncStorage.getItem("user_uid");
      // console.log("ProfileScreen - userId:", userId);
      if (userId) {
        try {
          console.log("ProfileScreen - Profile Endpoint call loadProfile: ", `${ProfileScreenAPI}/${userId}`);
          const response = await fetch(`${ProfileScreenAPI}/${userId}`);
          const apiUser = normalizeUserProfileInfoResponse(await response.json());

          if (apiUser?.decrypt_failed) {
            if (!userRef.current) setLoading(false);
            Alert.alert("Error", "Could not decrypt profile data. This app build may be missing EXPO_PUBLIC_ENCRYPTION_KEY for the production API.");
            return;
          }

          // Handle case where profile is not found (404 error)
          if ((!response.ok && response.status === 404) || apiUser.message === "Profile not found for this user" || (apiUser.code === 404 && apiUser.message === "Profile not found for this user")) {
            // console.log("ProfileScreen - Profile not found for current user, routing to UserInfo");
            setLoading(false);
            // Clear any existing profile data but keep user credentials
            await AsyncStorage.multiRemove(["profile_uid", "user_first_name", "user_last_name", "user_phone_number"]);
            await clearUserProfileCacheStorage();
            reinitializeUnreadFromOutside().catch(() => {});
            const referralProfileUid = String((await AsyncStorage.getItem("referral_uid")) || "").trim();
            navigation.navigate("SignUp", {
              requireReferralCompletion: true,
              ...(referralProfileUid ? { referralProfileUid } : {}),
              ...getOauthUserInfoNavigateParams(),
            });
            return;
          }

          const resolvedProfileUid = getProfilePersonalUid(apiUser);
          if (apiUser && resolvedProfileUid) {
            profileId = resolvedProfileUid;
            setProfileUID(profileId);
            // This is the logged-in user's own profile (fetched via user_uid)
            setIsCurrentUserProfile(true);
            await AsyncStorage.setItem("profile_uid", profileId);
            reinitializeUnreadFromOutside().catch(() => {});
            // Same payload as GET by profile id — hydrate from this response (avoid duplicate GET)
            await processProfileApiUser(apiUser, profileId, response);
            return;
          }
        } catch (err) {
          console.error("Error fetching profile by user_uid:", err);
        }
      }

      // // If still not found, show error
      if (!userRef.current) setLoading(false);
      if (routePersonalUrl || routeProfileUID) {
        Alert.alert("Error", "This profile could not be found.");
      } else {
        Alert.alert("Error", "Failed to load profile data. Please log in again.");
      }
    }
    loadProfile();
  }, [routeProfileUID, routePersonalUrl, syncVanityUrlParam, JSON.stringify(route.params?.oauthPrefill ?? null)]); // oauthPrefill: OAuth → Profile → UserInfo prefill

  useFocusEffect(
    React.useCallback(() => {
      reloadProfileScreen();
    }, [reloadProfileScreen]),
  );

  useTabRefresh("Profile", reloadProfileScreen);

  useEffect(() => {
    if (loading || !user || !isCurrentUserProfile) return;
    const moderationItem = user.profileModerationItem;
    if (!moderationItem || !isProfileOwnerRestricted(moderationItem)) return;
    navigation.replace("ProfileModeration", {
      moderationItem,
      profileName: `${user.firstName || ""} ${user.lastName || ""}`.trim(),
    });
  }, [loading, user, isCurrentUserProfile, navigation]);

  const scrollToFocusedOffering = useCallback((offeringUid, attempt = 0) => {
    const uid = String(offeringUid || "").trim();
    if (!uid || !scrollViewRef.current) return;
    const targetRef = offeringCardRefs.current[uid];
    if (!targetRef) {
      if (attempt < 10) {
        setTimeout(() => scrollToFocusedOffering(offeringUid, attempt + 1), 100);
      }
      return;
    }

    const runScroll = () => {
      try {
        if (Platform.OS === "web") {
          const el = resolveScrollTargetNode(targetRef);
          el?.scrollIntoView?.({ behavior: "smooth", block: "start", inline: "nearest" });
          return;
        }
        const targetHandle = findNodeHandle(targetRef);
        const scrollHandle = findNodeHandle(scrollViewRef.current);
        if (!targetHandle || !scrollHandle) return;
        UIManager.measureLayout(
          targetHandle,
          scrollHandle,
          () => {},
          (_x, y) => {
            scrollViewRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
          },
        );
      } catch (error) {
        console.warn("ProfileScreen - scroll to offering failed:", error);
      }
    };

    setTimeout(runScroll, attempt === 0 ? 50 : 0);
  }, []);

  useEffect(() => {
    if (loading || !focusOfferingUid || !user?.expertise) return;
    const handleKey = `${focusOfferingUid}:${String(focusOfferingToken ?? "")}`;
    if (focusOfferingHandledRef.current === handleKey) return;

    const match = (user.expertise || []).find((exp) => String(exp.profile_expertise_uid || "").trim() === focusOfferingUid && isProfileOfferingVisible(exp, isCurrentUserProfile));
    if (!match) return;

    focusOfferingHandledRef.current = handleKey;
    setShowOffering(true);
    scrollToFocusedOffering(focusOfferingUid);
  }, [loading, focusOfferingUid, focusOfferingToken, user?.expertise, isCurrentUserProfile, scrollToFocusedOffering]);

  // Load resume for Overview only when Visible to this viewer.
  useEffect(() => {
    let cancelled = false;
    const uid = String(profileUID || "").trim();
    if (loading || !uid || !user?.resumeIsPublic) {
      setOverviewResume(null);
      return undefined;
    }
    (async () => {
      try {
        const res = await fetch(`${RESUME_FILE_ENDPOINT}?profile_uid=${encodeURIComponent(uid)}`);
        if (!res.ok) {
          if (!cancelled) setOverviewResume(null);
          return;
        }
        const data = await res.json();
        const saved = data?.resume;
        if (!cancelled) {
          setOverviewResume(
            saved
              ? {
                  name: saved.file_name,
                  size: saved.size_bytes,
                  isPdf: saved.content_type === "application/pdf" || /\.pdf$/i.test(saved.file_name || ""),
                  previewUrl: saved.view_url,
                  stored: true,
                }
              : null,
          );
        }
      } catch (e) {
        console.warn("ProfileScreen - could not load resume:", e?.message || e);
        if (!cancelled) setOverviewResume(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loading, profileUID, user?.resumeIsPublic, user?.profile_uid]);

  const openOverviewResume = useCallback(async () => {
    const uid = String(profileUID || "").trim();
    if (!uid || !overviewResume) return;
    try {
      const res = await fetch(`${RESUME_FILE_ENDPOINT}?profile_uid=${encodeURIComponent(uid)}`);
      const data = res.ok ? await res.json() : null;
      const url = data?.resume?.view_url || overviewResume.previewUrl || null;
      if (!url) return;
      // Android WebView can't show PDF/DOCX inline — open the system viewer instead.
      if (Platform.OS === "android") {
        await Linking.openURL(url);
        return;
      }
      setResumeQuickLookUrl(url);
    } catch (e) {
      console.warn("ProfileScreen - could not open resume:", e?.message || e);
    }
  }, [profileUID, overviewResume]);

  // Drop prior profile's events/connection stats as soon as the viewed uid changes.
  useEffect(() => {
    setProfileEventsCreated([]);
    setProfileEventsRegistered([]);
    setProfileEventsForUid("");
    setProfileEventsError(null);
    setLevel1ConnectionCount(null);
  }, [profileUID]);

  const loadProfileEvents = useCallback(
    async ({ silent = false } = {}) => {
      const uid = String(profileUID || "").trim();
      if (!uid || loading) return;
      if (!silent) {
        setProfileEventsLoading(true);
        setProfileEventsError(null);
      }
      const headers = { "Cache-Control": "no-cache", Pragma: "no-cache" };
      const stillViewing = () => String(profileUIDRef.current || "").trim() === uid;
      try {
        if (isCurrentUserProfile) {
          const [mineRes, listRes] = await Promise.all([
            fetch(`${EVENTS_ENDPOINT}?scope=mine`, { headers }),
            fetch(`${EVENTS_ENDPOINT}?scope=all`, { headers }).catch(() => null),
          ]);
          const upcomingFallback =
            !listRes || !listRes.ok ? await fetch(`${EVENTS_ENDPOINT}?scope=upcoming`, { headers }) : null;
          const listOk = listRes?.ok ? listRes : upcomingFallback;
          if (!mineRes.ok || !listOk?.ok) {
            if (!stillViewing()) return;
            if (!silent) setProfileEventsError("Could not load events.");
            setProfileEventsCreated([]);
            setProfileEventsRegistered([]);
            setProfileEventsForUid(uid);
            return;
          }
          const [mineJson, listJson] = await Promise.all([mineRes.json().catch(() => ({})), listOk.json().catch(() => ({}))]);
          if (!stillViewing()) return;
          const created = extractProfileEvents(mineJson).map(toProfileEventLocal);
          const createdUids = new Set(created.map((ev) => String(ev.event_uid || "")).filter(Boolean));
          const registered = extractProfileEvents(listJson)
            .map(toProfileEventLocal)
            .filter((ev) => isProfileEventRegistered(ev) && !createdUids.has(String(ev.event_uid || "")));
          setProfileEventsCreated(created);
          setProfileEventsRegistered(registered);
          setProfileEventsForUid(uid);
        } else {
          const res = await fetch(`${EVENTS_ENDPOINT}?scope=upcoming`, { headers });
          if (!res.ok) {
            if (!stillViewing()) return;
            if (!silent) setProfileEventsError("Could not load events.");
            setProfileEventsCreated([]);
            setProfileEventsRegistered([]);
            setProfileEventsForUid(uid);
            return;
          }
          const json = await res.json().catch(() => ({}));
          if (!stillViewing()) return;
          const hosted = extractProfileEvents(json)
            .map(toProfileEventLocal)
            .filter((ev) => String(ev.event_host_uid || "").trim() === uid);
          setProfileEventsCreated(hosted);
          setProfileEventsRegistered([]);
          setProfileEventsForUid(uid);
        }
      } catch (e) {
        console.warn("ProfileScreen - could not load events:", e?.message || e);
        if (!stillViewing()) return;
        if (!silent) setProfileEventsError("Could not load events.");
        setProfileEventsCreated([]);
        setProfileEventsRegistered([]);
        setProfileEventsForUid(uid);
      } finally {
        if (!silent) setProfileEventsLoading(false);
      }
    },
    [profileUID, loading, isCurrentUserProfile],
  );

  useEffect(() => {
    if (!profileUID || loading) return;
    // Load for every profile on Overview (not only own) so the Events stat is never stale leftovers.
    if (profileTab === "events") loadProfileEvents();
    else loadProfileEvents({ silent: true });
  }, [profileTab, loadProfileEvents, loading, profileUID]);

  useFocusEffect(
    useCallback(() => {
      if (profileTab === "events") loadProfileEvents({ silent: true });
    }, [profileTab, loadProfileEvents]),
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const userUid = ((await AsyncStorage.getItem("user_uid")) || "").trim();
        if (!userUid) {
          if (!cancelled) setIsAdminViewer(false);
          return;
        }
        const response = await fetch(`${USER_INFO_ENDPOINT}/${encodeURIComponent(userUid)}`);
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (!cancelled) setIsAdminViewer(false);
          return;
        }
        const row = Array.isArray(result?.result) ? result.result[0] : (result?.result ?? result?.data ?? result);
        if (await enforceTempPasswordGraceFromUserRow(row)) return;
        if (!cancelled) setIsAdminViewer(row?.user_role === "ADMIN");
      } catch (_) {
        if (!cancelled) setIsAdminViewer(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function recordProfileView(viewedProfileId, viewerProfileId) {
    try {
      console.log("[ProfileScreen] recordProfileView - view_profile_id:", viewedProfileId, "view_viewer_id:", viewerProfileId);
      await fetch(PROFILE_VIEWS_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile_view_profile_id: viewedProfileId, profile_view_viewer_id: viewerProfileId }),
      });
    } catch (e) {
      console.warn("ProfileScreen - Failed to record profile view:", e);
    }
  }

  /**
   * Maps GET /userprofileinfo/:id JSON into screen state. Call with the parsed body from a single fetch;
   * :id may be profile_personal_uid or user_uid if the API resolves both to the same document shape.
   */
  async function processProfileApiUser(apiUser, profileUID, response) {
    apiUser = normalizeUserProfileInfoResponse(apiUser);

    const personalInfo = apiUser?.personal_info || apiUser?.profile_info;
    if (personalInfo && isProfileDeleted(personalInfo)) {
      const requestedUid = String(personalInfo.profile_personal_uid || profileUID || "").trim();
      setIsCurrentUserProfile(false);
      setUser({
        profile_uid: requestedUid,
        isDeleted: true,
        firstName: "",
        lastName: "",
        email: "",
        phoneNumber: "",
        tagLine: "",
        city: "",
        state: "",
        shortBio: "",
        profileImage: "",
        expertise: [],
        wishes: [],
        experience: [],
        education: [],
      });
      setLoading(false);
      return;
    }

    // Handle case where profile is not found (404 error)
    if (
      (!response.ok && response.status === 404) ||
      !apiUser ||
      apiUser.message === "Profile not found for this user" ||
      (apiUser.code === 404 && apiUser.message === "Profile not found for this user")
    ) {
      const currentUserUid = ((await AsyncStorage.getItem("user_uid")) || "").trim();
      const currentProfileUid = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
      const requestedUid = String(profileUID || "").trim();
      const routeUid = String(routeProfileUID || "").trim();

      // Ownership must come from storage + requested id — NOT React state.
      // Profile stays mounted across navigations; isCurrentUserProfile can still be
      // true from the previous (own) visit when fetch runs after setState(false).
      const isOwnProfileRequest = !!requestedUid && ((currentProfileUid && requestedUid === currentProfileUid) || (currentUserUid && requestedUid === currentUserUid));
      const viewingOtherViaRoute = !!routeUid && routeUid !== currentProfileUid && routeUid !== currentUserUid;

      if (isOwnProfileRequest && !viewingOtherViaRoute) {
        setLoading(false);
        await AsyncStorage.multiRemove(["profile_uid", "user_first_name", "user_last_name", "user_phone_number"]);
        await clearUserProfileCacheStorage();
        const referralProfileUid = String((await AsyncStorage.getItem("referral_uid")) || "").trim();
        navigation.navigate("SignUp", {
          requireReferralCompletion: true,
          ...(referralProfileUid ? { referralProfileUid } : {}),
          ...getOauthUserInfoNavigateParams(),
        });
        return;
      }

      // Taken-down / hidden profiles often 404 for other viewers — show unavailable, never SignUp.
      console.log("No profile data found for user (viewing other user's profile)");
      setIsCurrentUserProfile(false);
      setUser({
        profile_uid: requestedUid || routeUid,
        firstName: "",
        lastName: "",
        email: "",
        phoneNumber: "",
        tagLine: "",
        city: "",
        state: "",
        shortBio: "",
        profileImage: "",
        expertise: [],
        wishes: [],
        experience: [],
        education: [],
        profileModerationItem: { profile_personal_moderated: PROFILE_MODERATED_TAKEN_DOWN },
        moderation: { moderated: PROFILE_MODERATED_TAKEN_DOWN, status: "taken_down" },
      });
      setLoading(false);
      return;
    }

    const storedProfileUid = await AsyncStorage.getItem("profile_uid");
    if (storedProfileUid && profileUID === storedProfileUid) {
      const bizListChanged = await persistMyBusinessUidsFromProfile(apiUser);
      if (bizListChanged) reinitializeUnreadFromOutside().catch(() => {});
      try {
        const mergedForSession = await mergePendingOauthIdentityIntoPayload(apiUser);
        await saveSessionProfilePayload(mergedForSession);
        const session = await getSessionProfile({ forceRefresh: true });
        const path = session?.personalInfo?.profile_personal_path ?? session?.rawProfile?.personal_info?.profile_personal_path;
        console.log("[ProfileScreen] profile_personal_path:", path ?? "(not in cache)");
      } catch (e) {
        console.warn("[ProfileScreen] profile_personal_path read failed:", e?.message || e);
      }
    }

    try {
      const mergedApiUser = await mergePendingOauthIdentityIntoPayload(apiUser);
      const personal = mergedApiUser?.personal_info || {};
      const userData = {
        profile_uid: profileUID,
        email: mergedApiUser?.user_email || apiUser?.user_email || "",
        firstName: personal.profile_personal_first_name || "",
        lastName: personal.profile_personal_last_name || "",
        phoneNumber: personal.profile_personal_phone_number || "",
        phoneVerified: personal.phone_verified === true || personal.phone_verified === 1,
        tagLine: personal.profile_personal_tag_line || "",
        city: personal.profile_personal_city || "",
        state: personal.profile_personal_state || "",
        // Hidden field for future search; kept on user + personal_info, not shown in Overview/Edit UI.
        zip: personal.profile_personal_zip || "",
        homeAddress: personal.profile_personal_home_address || "",
        homeCoordinates: (() => {
          const lat = personal.profile_personal_latitude;
          const lng = personal.profile_personal_longitude;
          if (lat == null || lat === "" || lng == null || lng === "") return "";
          const la = parseFloat(lat);
          const lo = parseFloat(lng);
          if (!Number.isFinite(la) || !Number.isFinite(lo)) return "";
          return `${la}, ${lo}`;
        })(),
        shortBio: personal.profile_personal_short_bio || "",
        interests: normalizePersonalInterests(personal.profile_personal_interests),
        ...(() => {
          const flags = getPersonalDisplayFlags(personal);
          return {
            emailIsPublic: flags.emailIsPublic,
            phoneIsPublic: flags.phoneIsPublic,
            imageIsPublic: flags.imageIsPublic,
            tagLineIsPublic: flags.tagLineIsPublic,
            locationIsPublic: flags.locationIsPublic,
            shortBioIsPublic: flags.shortBioIsPublic,
            resumeIsPublic: flags.resumeIsPublic,
            experienceIsPublic: flags.experienceIsPublic,
            educationIsPublic: flags.educationIsPublic,
            giftRegistryIsPublic: flags.giftRegistryIsPublic,
            expertiseIsPublic: flags.expertiseIsPublic,
            wishesIsPublic: flags.wishesIsPublic,
            businessIsPublic: flags.businessIsPublic,
          };
        })(),
        socialLinksIsPublic: isSocialLinksSectionPublic(personal, mergedApiUser.links_info || apiUser.links_info),
        // Audience for Edit Profile per-field pickers (preselect only).
        emailVisibility: resolveAudienceLevel(personal, "profile_personal_email_audience"),
        phoneVisibility: resolveAudienceLevel(personal, "profile_personal_phone_number_audience", "everyone"),
        imageVisibility: resolveAudienceLevel(personal, "profile_personal_image_audience"),
        tagLineVisibility: resolveAudienceLevel(personal, "profile_personal_tag_line_audience", "everyone"),
        cityVisibility: resolveAudienceLevel(personal, "profile_personal_city_audience"),
        stateVisibility: resolveAudienceLevel(personal, "profile_personal_state_audience"),
        shortBioVisibility: resolveAudienceLevel(personal, "profile_personal_short_bio_audience", "everyone"),
        experienceVisibility: resolveAudienceLevel(personal, "profile_personal_experience_audience"),
        educationVisibility: resolveAudienceLevel(personal, "profile_personal_education_audience"),
        giftRegistryVisibility: resolveAudienceLevel(personal, "profile_personal_gift_registry_audience"),
        expertiseVisibility: resolveAudienceLevel(personal, "profile_personal_expertise_audience", "everyone"),
        wishesVisibility: resolveAudienceLevel(personal, "profile_personal_wishes_audience", "everyone"),
        businessVisibility: resolveAudienceLevel(personal, "profile_personal_business_audience"),
        socialVisibility: resolveAudienceLevel(personal, "profile_personal_social_audience"),
        resumeVisibility: resolveAudienceLevel(personal, "profile_personal_resume_audience"),
        profileImage: personal.profile_personal_image ? String(personal.profile_personal_image) : "",
        profilePersonalPath: personal.profile_personal_path || apiUser.personal_info?.profile_personal_path || null,
        profilePersonalUrl: normalizePersonalUrl(personal.profile_personal_url || ""),
        profileModerationItem: buildProfileModerationItem(apiUser),
        moderation: normalizeProfileModeration(buildProfileModerationItem(apiUser)),
      };
      // Update browser URL to /ec/:slug when viewing another profile (returnTo stays in nav state only).
      if (userData.profilePersonalUrl && profileUID) {
        const loggedInUid = String((await AsyncStorage.getItem("profile_uid")) || "").trim();
        if (!loggedInUid || loggedInUid !== String(profileUID).trim()) {
          syncVanityUrlParam(userData.profilePersonalUrl, profileUID);
        }
      } else if (routePersonalUrl && profileUID && !routeProfileUID) {
        // Ensure profile_uid is in params after vanity resolve so logged-in UI gates work.
        syncVanityUrlParam(routePersonalUrl, profileUID);
      }
      userData.experience = apiUser.experience_info
        ? (typeof apiUser.experience_info === "string" ? JSON.parse(apiUser.experience_info) : apiUser.experience_info).map((exp) => {
            const endDate = exp.profile_experience_end_date || exp.endDate || "";
            return {
              profile_experience_uid: exp.profile_experience_uid || "",
              company: exp.profile_experience_company_name || "",
              title: exp.profile_experience_position || "",
              description: exp.profile_experience_description || "",
              quantity: exp.profile_experience_quantity || "",
              startDate: exp.profile_experience_start_date || "",
              endDate,
              isCurrent: exp.isCurrent === true || exp.isCurrent === 1 || exp.isCurrent === "1" || String(endDate).trim().toLowerCase() === "present",
              isPublic: exp.profile_experience_is_public === 1 || exp.isPublic === true,
              profile_experience_image: exp.profile_experience_image || "",
              profile_experience_image_is_public: exp.profile_experience_image_is_public === 0 || exp.profile_experience_image_is_public === "0" ? 0 : 1,
            };
          })
        : [];
      userData.education = apiUser.education_info
        ? (typeof apiUser.education_info === "string" ? JSON.parse(apiUser.education_info) : apiUser.education_info).map((edu) => ({
            profile_education_uid: edu.profile_education_uid || "",
            school: edu.profile_education_school_name || "",
            degree: edu.profile_education_degree || "",
            startDate: edu.profile_education_start_date || "",
            endDate: edu.profile_education_end_date || "",
            isPublic: edu.profile_education_is_public === 1 || edu.isPublic === true,
            profile_education_image: edu.profile_education_image || "",
            profile_education_image_is_public: edu.profile_education_image_is_public === 0 || edu.profile_education_image_is_public === "0" ? 0 : 1,
          }))
        : [];
      userData.giftRegistry = apiUser.gift_registry_info
        ? (typeof apiUser.gift_registry_info === "string" ? JSON.parse(apiUser.gift_registry_info) : apiUser.gift_registry_info).map((entry) => ({
            profile_gift_uid: entry.profile_gift_uid || "",
            name: entry.profile_gift_name || "",
            description: entry.profile_gift_description || "",
            approxCost: entry.profile_gift_approx_cost === null || entry.profile_gift_approx_cost === undefined ? "" : String(entry.profile_gift_approx_cost),
            unit: entry.profile_gift_unit || entry.unit || "",
            productLink: entry.profile_gift_product_link || "",
            quantity: entry.profile_gift_quantity === null || entry.profile_gift_quantity === undefined ? "" : String(entry.profile_gift_quantity),
            isPublic: entry.profile_gift_is_public === 1 || entry.profile_gift_is_public === "1" || entry.isPublic === true,
            visibility: resolveVisibilityLevel(entry, "profile_gift_visibility", "profile_gift_is_public", "profile_gift_visibility_circles", "profile_gift_visibility_degrees"),
          }))
        : [];
      // Log business_info from API
      // console.log("ProfileScreen - apiUser.business_info (raw):", apiUser.business_info);
      // console.log("ProfileScreen - apiUser.business_info type:", typeof apiUser.business_info);

      // Map business_info to userData.businesses (owned only — exclude unclaimed seed links)
      userData.businesses = parseProfileJsonArray(apiUser.business_info)
        .filter((bus) => profileBusinessHasRealOwnership(bus))
        .map((bus) => {
          const entryVisible = bus.bu_individual_business_is_public === "1" || bus.bu_individual_business_is_public === 1 || bus.bu_individual_business_is_public === true;
          return {
            profile_business_uid: bus.business_uid || bus.profile_business_uid || "",
            name: bus.business_name || bus.profile_business_name || "",
            role: bus.profile_business_role || bus.role || bus.bu_role || "",
            isApproved: bus.profile_business_approved === "1" || bus.profile_business_approved === 1 || bus.isApproved === true || bus.isApproved === "1",
            isPublic: entryVisible,
            bu_individual_business_is_public: entryVisible,
            individualIsPublic: entryVisible,
            business_updated_at: bus.business_updated_at ?? bus.updated_at,
          };
        });

      // console.log("ProfileScreen - userData.businesses (after mapping):", JSON.stringify(userData.businesses, null, 2));
      // console.log("ProfileScreen - userData.businesses.length:", userData.businesses.length);

      userData.expertise = parseProfileJsonArray(apiUser.expertise_info).map((exp) => ({
        ...buildOfferingCardModel(exp, profileUID),
        moderation: normalizeOfferingModeration(exp),
        expertise_responses: Number(exp.expertise_responses) || 0,
        expertise_sales: Number(exp.expertise_sales) || 0,
      }));
      userData.wishes = parseProfileJsonArray(apiUser.wishes_info).map((wish) => ({
        profile_wish_uid: wish.profile_wish_uid || "",
        helpNeeds: wish.profile_wish_title || "",
        details: wish.profile_wish_description || "",
        amount: wish.profile_wish_bounty || "",
        profile_wish_bounty_type: wish.profile_wish_bounty_type || "none",
        cost: wish.profile_wish_cost != null && wish.profile_wish_cost !== "" ? wish.profile_wish_cost : "0",
        profile_wish_quantity: wish.profile_wish_quantity != null ? String(wish.profile_wish_quantity) : "",
        profile_wish_image: wish.profile_wish_image || "",
        profile_wish_image_is_public: wish.profile_wish_image_is_public === 0 || wish.profile_wish_image_is_public === "0" ? 0 : 1,
        profile_wish_start: wish.profile_wish_start || "",
        profile_wish_end: wish.profile_wish_end || "",
        profile_wish_location: wish.profile_wish_location || "",
        profile_wish_latitude: wish.profile_wish_latitude != null ? parseFloat(wish.profile_wish_latitude) : null,
        profile_wish_longitude: wish.profile_wish_longitude != null ? parseFloat(wish.profile_wish_longitude) : null,
        profile_wish_city: wish.profile_wish_city || "",
        profile_wish_state: wish.profile_wish_state || "",
        profile_wish_zip: wish.profile_wish_zip || "",
        profile_wish_mode: wish.profile_wish_mode || "",
        ...pickSeekingListingCommerceFields(wish),
        profile_wish_updated_at: wish.profile_wish_updated_at ?? wish.updated_at,
        isPublic: wish.profile_wish_is_public === 1 || wish.isPublic === true,
        visibility: resolveVisibilityLevel(wish, "profile_wish_visibility", "profile_wish_is_public", "profile_wish_visibility_circles", "profile_wish_visibility_degrees"),
        wish_responses: wish.wish_responses || 0,
        moderation: normalizeSeekingModeration(wish),
        profile_wish_moderated: wish.profile_wish_moderated,
      }));
      const socialLinks =
        typeof apiUser.social_links === "string"
          ? (() => {
              try {
                return JSON.parse(apiUser.social_links);
              } catch {
                return {};
              }
            })()
          : apiUser.social_links && typeof apiUser.social_links === "object"
            ? apiUser.social_links
            : {};
      userData.facebook = socialLinks.facebook || "";
      userData.twitter = socialLinks.twitter || "";
      userData.linkedin = socialLinks.linkedin || "";
      userData.instagram = socialLinks.instagram || "";
      userData.youtube = socialLinks.youtube || "";
      userData.social_links = socialLinks;
      userData.social_icons = apiUser.social_icons || {};
      userData.links_info = Array.isArray(apiUser.links_info) ? apiUser.links_info : [];
      userData.social_links_public =
        typeof apiUser.social_links_public === "string"
          ? (() => {
              try {
                return JSON.parse(apiUser.social_links_public);
              } catch {
                return {};
              }
            })()
          : apiUser.social_links_public && typeof apiUser.social_links_public === "object"
            ? apiUser.social_links_public
            : {};
      userData.personal_info = personal;
      // console.log("ProfileScreen - Setting user data:", userData);
      // console.log("ProfileScreen - Profile UID in userData:", userData.profile_uid);
      setUser(userData);
      // Seed chat open cache so ChatScreen can skip a duplicate userprofileinfo fetch.
      const cacheUid = String(userData.profile_uid || profileUID || "").trim();
      if (cacheUid) setViewedProfileCache(cacheUid, "user", apiUser);

      userData.ratings = apiUser.ratings_info || [];
      setUser(userData);
      const rawBusinessInfo = parseProfileJsonArray(apiUser.business_info);
      const moderationByUid = {};
      for (const bus of rawBusinessInfo) {
        const uid = resolveBusinessUidFromProfileRow(bus);
        if (!uid) continue;
        moderationByUid[uid] = {
          moderation: normalizeBusinessModeration(bus),
          business_moderated: bus.business_moderated,
        };
      }
      setBusinessModerationByUid(moderationByUid);

      const storedProfileUidForBusinesses = await AsyncStorage.getItem("profile_uid");
      if (storedProfileUidForBusinesses && profileUID === storedProfileUidForBusinesses) {
        setViewedProfileBusinesses([]);
      } else {
        setViewedProfileBusinesses(
          mapSessionBusinesses(rawBusinessInfo, {
            enrichEntry: (bus) => ({
              moderation: normalizeBusinessModeration(bus),
              business_moderated: bus.business_moderated,
            }),
          }),
        );
      }

      // Level 1 Connections = Circles rows with circle_num_nodes === 1 (exclude L2+)
      try {
        const circlesRes = await fetch(`${CIRCLES_ENDPOINT}/${encodeURIComponent(profileUID)}`);
        if (circlesRes.ok) {
          const circlesJson = await circlesRes.json().catch(() => ({}));
          const rows = Array.isArray(circlesJson?.data) ? circlesJson.data : Array.isArray(circlesJson) ? circlesJson : [];
          setLevel1ConnectionCount(rows.filter((row) => !isProfileDeleted(row) && isLevel1CircleRow(row)).length);
        } else {
          setLevel1ConnectionCount(null);
        }
      } catch (circlesErr) {
        console.warn("ProfileScreen - Level 1 connection count:", circlesErr);
        setLevel1ConnectionCount(null);
      }

      setLoading(false);
    } catch (error) {
      console.error("ProfileScreen - processProfileApiUser:", error);
      setUser(null);
      setLevel1ConnectionCount(null);
      setLoading(false);
    }
  }

  async function fetchUserData(profileUID) {
    try {
      const loggedInProfileUid = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
      const params = new URLSearchParams();
      if (loggedInProfileUid) {
        params.set("viewer_profile_uid", loggedInProfileUid);
      }
      const profileUrl = params.toString() ? `${ProfileScreenAPI}/${profileUID}?${params.toString()}` : `${ProfileScreenAPI}/${profileUID}`;
      console.log("ProfileScreen - Profile Endpoint call fetchUserData: ", profileUrl);
      const response = await fetch(profileUrl);
      const apiUser = normalizeUserProfileInfoResponse(await response.json());
      await processProfileApiUser(apiUser, profileUID, response);
    } catch (error) {
      console.error("ProfileScreen - fetchUserData:", error);
      // Keep existing UI on refresh failure; only clear on first load.
      if (!userRef.current) {
        setUser(null);
        setLoading(false);
      }
    }
  }

  // Handle clicking outside dropdown on web
  useEffect(() => {
    if (Platform.OS !== "web" || !showRelationshipDropdown) return;

    const handleClickOutside = (event) => {
      // Get the dropdown elements
      const dropdownButton = document.querySelector("[data-dropdown-button]");
      const dropdownMenu = document.querySelector("[data-dropdown-menu]");
      const target = event.target;

      // console.log("ProfileScreen - Click outside handler triggered");
      // console.log("ProfileScreen - Target:", target);
      // console.log("ProfileScreen - Dropdown button:", dropdownButton);
      // console.log("ProfileScreen - Dropdown menu:", dropdownMenu);

      // Check if click is inside the dropdown menu or button
      // Check if target or any of its parents is the dropdown button or menu
      let clickedButton = false;
      let clickedMenu = false;

      let element = target;
      while (element) {
        if (element === dropdownButton || element.getAttribute?.("data-dropdown-button")) {
          clickedButton = true;
          // console.log("ProfileScreen - Click detected on dropdown button");
          break;
        }
        if (element === dropdownMenu || element.getAttribute?.("data-dropdown-menu")) {
          clickedMenu = true;
          // console.log("ProfileScreen - Click detected on dropdown menu");
          break;
        }
        element = element.parentElement;
      }

      // Only close if click is completely outside both button and menu
      if (!clickedButton && !clickedMenu) {
        // console.log("ProfileScreen - Click outside detected, closing dropdown");
        setShowRelationshipDropdown(false);
      } else {
        console.log("ProfileScreen - Click inside dropdown, not closing");
      }
    };

    // Use click event with a delay to let onPress handlers fire first
    const timer = setTimeout(() => {
      document.addEventListener("click", handleClickOutside, false); // Use bubble phase, not capture
    }, 100);

    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", handleClickOutside, false);
    };
  }, [showRelationshipDropdown]);

  const fetchRelationship = async (loggedInProfileUID, viewedProfileUID) => {
    try {
      // console.log("ProfileScreen - Fetching relationship...");
      // console.log("ProfileScreen - Logged in profile UID:", loggedInProfileUID);
      // console.log("ProfileScreen - Viewed profile UID:", viewedProfileUID);

      const endpoint = `${CIRCLES_ENDPOINT}/${loggedInProfileUID}?circle_related_person_id=${viewedProfileUID}`;
      // console.log("ProfileScreen - Relationship endpoint:", endpoint);

      const response = await fetch(endpoint, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      });

      // console.log("ProfileScreen - Relationship response status:", response.status);
      // console.log("ProfileScreen - Relationship response ok:", response.ok);

      const result = await response.json();
      // console.log("ProfileScreen - ============================================");
      // console.log("ProfileScreen - ENDPOINT RETURN (GET Relationship):");
      // console.log("ProfileScreen - URL:", endpoint);
      // console.log("ProfileScreen - RESPONSE STATUS:", response.status);
      // console.log("ProfileScreen - RESPONSE BODY:", JSON.stringify(result, null, 2));
      // console.log("ProfileScreen - ============================================");

      if (response.ok && result && result.data && result.data.length > 0) {
        // Extract relationship data from the first item in the data array
        const relationshipData = result.data[0];
        const relationship = relationshipData.circle_relationship;
        const uid = relationshipData.circle_uid;

        // Store the full relationship data, relationship type, and circle_uid
        setExistingRelationship(relationshipData);
        setRelationshipType(relationship);
        setCircleUid(uid);

        // console.log("ProfileScreen - Relationship found:", relationshipData);
        // console.log("ProfileScreen - Relationship type extracted:", relationship);
        // console.log("ProfileScreen - Circle UID extracted:", uid);
        // console.log("ProfileScreen - Data passed to ProfileScreen - relationshipType:", relationship);
        // console.log("ProfileScreen - Data passed to ProfileScreen - circleUid:", uid);
      } else {
        // No relationship found or error
        setExistingRelationship(null);
        setRelationshipType(null);
        setCircleUid(null);
        // console.log("ProfileScreen - No relationship found or error");
        // console.log("ProfileScreen - Data passed to ProfileScreen - relationshipType: null");
        // console.log("ProfileScreen - Data passed to ProfileScreen - circleUid: null");
      }
    } catch (error) {
      console.error("ProfileScreen - Error fetching relationship:", error);
      setExistingRelationship(null);
      setRelationshipType(null);
      setCircleUid(null);
      // console.log("ProfileScreen - Data passed to ProfileScreen - relationshipType: null (error)");
      // console.log("ProfileScreen - Data passed to ProfileScreen - circleUid: null (error)");
    }
  };

  const openConnectWithMe = React.useCallback(() => {
    const viewedProfileUID = routeProfileUID || profileUID;
    if (!viewedProfileUID || !user) return;
    setShowRelationshipDropdown(false);
    navigation.navigate("ConnectWithMe", {
      profileUid: viewedProfileUID,
      profileData: user,
      mode: "edit",
      title: "Connection Details",
      actionLabel: "Save Connection",
      relationshipRequired: true,
      initialData: {
        relationship: relationshipType,
        date: existingRelationship?.circle_date || "",
        event: existingRelationship?.circle_event || "",
        note: existingRelationship?.circle_note || "",
        city: existingRelationship?.circle_city || "",
        state: existingRelationship?.circle_state || "",
        introducedBy: existingRelationship?.circle_introduced_by || "",
        remindFollowUp: parseCircleReminderEnabled(existingRelationship?.circle_reminder),
      },
      circleUid,
    });
  }, [routeProfileUID, profileUID, user, relationshipType, existingRelationship, circleUid, navigation]);

  useEffect(() => {
    if (!route.params?.connectionSaved) return;
    const savedCircleUid = route.params?.circleUid;
    const savedRelationship = route.params?.relationship;
    if (savedCircleUid) setCircleUid(savedCircleUid);
    if (savedRelationship) setRelationshipType(savedRelationship);
    (async () => {
      const loggedInProfileUID = await AsyncStorage.getItem("profile_uid");
      const viewedProfileUID = routeProfileUID || profileUID;
      if (loggedInProfileUID && viewedProfileUID && loggedInProfileUID !== viewedProfileUID) {
        await fetchRelationship(loggedInProfileUID, viewedProfileUID);
      }
    })();
    navigation.setParams({ connectionSaved: undefined, circleUid: undefined, relationship: undefined });
  }, [route.params?.connectionSaved, route.params?.circleUid, route.params?.relationship, routeProfileUID, profileUID, navigation]);

  const renderField = (label, value, isPublic) => {
    if (isPublic && value && value.trim() !== "") {
      return (
        <View style={styles.fieldContainer}>
          <Text style={styles.label}>{label}:</Text>
          <Text style={styles.plainText}>{value}</Text>
        </View>
      );
    }
    return null;
  };

  // Format date from YYYY-MM-DD to readable format
  const formatCircleDate = (dateString) => {
    if (!dateString) return null;
    try {
      const date = new Date(dateString);
      return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
    } catch (error) {
      console.error("Error formatting date:", error);
      return dateString; // Return original if parsing fails
    }
  };

  // Format geotag from "latitude,longitude" to "Latitude: X, Longitude: Y"
  const formatCircleGeotag = (geotag) => {
    if (!geotag) return null;
    try {
      const [lat, lon] = geotag.split(",");
      if (lat && lon) {
        return `Latitude: ${parseFloat(lat).toFixed(6)}, Longitude: ${parseFloat(lon).toFixed(6)}`;
      }
    } catch (error) {
      console.error("Error formatting geotag:", error);
    }
    return null;
  };

  const handleRelationshipSelect = async (relationship) => {
    // console.log("============================================");
    // console.log("ProfileScreen - handleRelationshipSelect CALLED");
    // console.log("ProfileScreen - Selected relationship:", relationship);
    // console.log("ProfileScreen - Current relationshipType:", relationshipType);
    // console.log("ProfileScreen - Current circleUid:", circleUid);
    // console.log("============================================");

    try {
      // Close dropdown immediately for better UX
      setShowRelationshipDropdown(false);

      // Check if the relationship has changed (handle null comparison)
      const currentRel = relationshipType === null || relationshipType === "null" ? null : normalizeRelationship(relationshipType) || relationshipType;
      const newRel = relationship === null || relationship === "null" ? null : relationship;
      if (currentRel === newRel) {
        console.log("ProfileScreen - Relationship unchanged, no update needed");
        return;
      }

      // Get the current logged-in user's profile_uid
      const loggedInProfileUID = await AsyncStorage.getItem("profile_uid");
      // console.log("ProfileScreen - loggedInProfileUID:", loggedInProfileUID);
      if (!loggedInProfileUID) {
        console.error("ProfileScreen - ERROR: User profile not found");
        Alert.alert("Error", "User profile not found. Please try again.");
        return;
      }

      // Get the profile_uid of the user being viewed
      const viewedProfileUID = routeProfileUID || profileUID;
      // console.log("ProfileScreen - viewedProfileUID:", viewedProfileUID);
      // console.log("ProfileScreen - routeProfileUID:", routeProfileUID);
      // console.log("ProfileScreen - profileUID:", profileUID);
      if (!viewedProfileUID) {
        console.error("ProfileScreen - ERROR: Profile information not found");
        Alert.alert("Error", "Profile information not found.");
        return;
      }

      // If a relationship already exists (circleUid exists), DELETE or PUT depending on selection
      if (circleUid) {
        const circleEndpoint = `${CIRCLES_ENDPOINT}/${circleUid}`;

        if (relationship === null) {
          // "Select None" — remove the connection entirely
          // console.log("ProfileScreen - ============================================");
          // console.log("ProfileScreen - MAKING API CALL: CIRCLES (DELETE — remove connection)");
          // console.log("ProfileScreen - URL:", circleEndpoint);
          // console.log("ProfileScreen - METHOD: DELETE");
          // console.log("ProfileScreen - circleUid:", circleUid);
          // console.log("ProfileScreen - ============================================");

          const response = await fetch(circleEndpoint, { method: "DELETE" });

          // console.log("ProfileScreen - DELETE RESPONSE STATUS:", response.status);
          const result = await response.json();
          // console.log("ProfileScreen - DELETE RESPONSE BODY:", JSON.stringify(result, null, 2));

          if (!response.ok) {
            throw new Error(result.message || "Failed to remove connection");
          }

          // Clear both relationship and circleUid — the row no longer exists
          setRelationshipType(null);
          setCircleUid(null);
          setExistingRelationship(null);
          await upsertReferralNetworkRelationship(viewedProfileUID, null);
          Alert.alert("Success", "Connection removed");
          return; // skip the refresh below — there is no circle row to re-fetch
        }

        // Changing to a different relationship label — use PUT
        const updateRequestBody = { circle_relationship: relationship };

        // console.log("ProfileScreen - ============================================");
        // console.log("ProfileScreen - MAKING API CALL: CIRCLES (UPDATE)");
        // console.log("ProfileScreen - URL:", circleEndpoint);
        // console.log("ProfileScreen - METHOD: PUT");
        // console.log("ProfileScreen - REQUEST BODY:", JSON.stringify(updateRequestBody, null, 2));
        // console.log("ProfileScreen - ============================================");

        const response = await fetch(circleEndpoint, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(updateRequestBody),
        });

        // console.log("ProfileScreen - UPDATE RESPONSE STATUS:", response.status);
        const result = await response.json();
        // console.log("ProfileScreen - UPDATE RESPONSE BODY:", JSON.stringify(result, null, 2));

        if (!response.ok) {
          throw new Error(result.message || "Failed to update relationship");
        }

        setRelationshipType(relationship);
        Alert.alert("Success", `Relationship updated to ${relationshipLabel(relationship)}!`);
      } else if (relationship !== null) {
        // No existing relationship, create new one with POST
        // Format current date (YYYY-MM-DD)
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        const day = String(now.getDate()).padStart(2, "0");
        const circleDate = `${year}-${month}-${day}`;

        // Prepare request body
        const requestBody = {
          circle_profile_id: loggedInProfileUID,
          circle_related_person_id: viewedProfileUID,
          circle_relationship: relationship,
          circle_date: circleDate,
        };

        // console.log("ProfileScreen - ============================================");
        // console.log("ProfileScreen - MAKING API CALL: CIRCLES (CREATE)");
        // console.log("ProfileScreen - URL:", CIRCLES_ENDPOINT);
        // console.log("ProfileScreen - METHOD: POST");
        // console.log("ProfileScreen - REQUEST BODY:", JSON.stringify(requestBody, null, 2));
        // console.log("ProfileScreen - loggedInProfileUID:", loggedInProfileUID);
        // console.log("ProfileScreen - viewedProfileUID:", viewedProfileUID);
        // console.log("ProfileScreen - ============================================");

        // Make the API call
        const response = await fetch(CIRCLES_ENDPOINT, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(requestBody),
        });

        // console.log("ProfileScreen - API CALL COMPLETED");
        // console.log("ProfileScreen - Response status:", response.status);

        // console.log("ProfileScreen - CREATE RESPONSE STATUS:", response.status);
        // console.log("ProfileScreen - CREATE RESPONSE OK:", response.ok);

        const result = await response.json();
        // console.log("ProfileScreen - CREATE RESPONSE BODY:", JSON.stringify(result, null, 2));

        if (!response.ok) {
          throw new Error(result.message || "Failed to save relationship");
        }

        // console.log("ProfileScreen - Relationship saved successfully");
        // Update state immediately for better UX
        setRelationshipType(relationship);
        if (result && result.data && result.data.circle_uid) {
          setCircleUid(result.data.circle_uid);
        } else if (result && result.circle_uid) {
          setCircleUid(result.circle_uid);
        }
        Alert.alert("Success", `Relationship saved as ${relationshipLabel(relationship)}!`);
      } else {
        // relationship is null and no circleUid exists - nothing to do
        // console.log("ProfileScreen - No relationship selected and no existing circle, nothing to do");
        setRelationshipType(null);
      }

      // Refresh the relationship data to ensure consistency
      if (loggedInProfileUID && viewedProfileUID) {
        await upsertReferralNetworkRelationship(viewedProfileUID, relationship);
        await fetchRelationship(loggedInProfileUID, viewedProfileUID);
        // console.log("ProfileScreen - Relationship refreshed after save/update");
        // console.log("ProfileScreen - Updated relationshipType:", relationshipType);
        // console.log("ProfileScreen - Updated circleUid:", circleUid);
      }
    } catch (error) {
      console.error("ProfileScreen - ============================================");
      console.error("ProfileScreen - ERROR in handleRelationshipSelect");
      console.error("ProfileScreen - Error message:", error.message);
      console.error("ProfileScreen - Error stack:", error.stack);
      console.error("ProfileScreen - Full error:", error);
      console.error("ProfileScreen - ============================================");
      Alert.alert("Error", error.message || "Failed to save relationship. Please try again.");
    }
  };

  const handleOfferingAddToCartConfirm = async (modalData) => {
    const row = offeringCartModalItem;
    if (!row?.expertiseData?.expertise_uid || !row.profile_uid) {
      Alert.alert("Error", "Missing offering or seller information.");
      setOfferingCartModalItem(null);
      return;
    }
    try {
      const { expertiseData, profileData, profile_uid } = row;
      const { quantity: qty, taxRatePct } = modalData;
      const cartKey = `cart_expertise_${expertiseData.expertise_uid}`;
      const sellerDisplayName = [profileData?.firstName, profileData?.lastName].filter(Boolean).join(" ").trim();
      const cartItemDraft = {
        expertise_uid: expertiseData.expertise_uid,
        title: expertiseData.title,
        description: expertiseData.description,
        cost: expertiseData.cost,
        bounty: expertiseData.bounty,
        profile_uid,
        profileData,
        business_name: sellerDisplayName || "",
        itemType: "expertise",
        quantity: qty,
        ...expertiseCartPersistedFields(expertiseData, { taxRatePct }),
        cart_key: cartKey,
        addedAt: new Date().toISOString(),
      };
      const { cartItem, addedQty, mergedQty, capped, maxQty } = await upsertExpertiseCartItem(cartItemDraft);
      setOfferingCartModalItem(null);
      refreshOfferingCart();
      const title = expertiseData?.title || "Item";
      const alertMessage =
        capped && maxQty != null ? `Only ${maxQty} available. ${title} is now at ${mergedQty} in your cart (added ${addedQty}).` : `${title}: added ${addedQty} — ${mergedQty} now in your cart.`;
      Alert.alert("Added to Cart", alertMessage, [
        { text: "Continue Browsing", style: "cancel" },
        {
          text: "View Cart",
          onPress: () =>
            navigation.navigate("ShoppingCart", {
              cartItems: [cartItem],
              businessName: sellerDisplayName || "Offering",
              business_uid: profile_uid,
            }),
        },
      ]);
    } catch (error) {
      console.error("ProfileScreen - Error adding offering to cart:", error);
      Alert.alert("Error", "Failed to add to cart. Please try again.");
    }
  };

  if (loading) {
    return (
      <View style={[styles.pageContainer, darkMode && styles.darkPageContainer, { flex: 1, justifyContent: "center", alignItems: "center" }]}>
        <ActivityIndicator size='large' color={darkMode ? "#ffffff" : "#007BFF"} style={{ marginTop: 50 }} />
      </View>
    );
  }

  if (!user) {
    return (
      <View style={[styles.pageContainer, darkMode && styles.darkPageContainer, { flex: 1, justifyContent: "center", alignItems: "center" }]}>
        <Text style={[styles.errorText, darkMode && styles.darkErrorText]}>No user data available. Please try again.</Text>
        <TouchableOpacity
          onPress={() => navigation.navigate("Home")}
          style={{
            backgroundColor: "#007AFF",
            padding: 12,
            borderRadius: 8,
          }}
        >
          <Text style={{ color: "#fff", fontWeight: "bold" }}>Go Home</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const profileModerationItem = user.profileModerationItem;
  const profileVisibilityBlocked = profileModerationItem && isProfileVisibilityBlocked(profileModerationItem);
  const isViewingOtherHint = !!(routeProfileUID || routePersonalUrl || (isGuestViewer && profileUID));
  const viewingDeletedProfile = isViewingOtherHint && !isCurrentUserProfile && user?.isDeleted;

  if (viewingDeletedProfile) {
    return (
      <View style={[styles.pageContainer, darkMode && styles.darkPageContainer]}>
        <SmartLinksBrandHeader
          screen='profile'
          pageTitle='Profile'
          onBackPress={
            isGuestViewer
              ? undefined
              : () => {
                  if (navigation.canGoBack()) navigation.goBack();
                  else navigation.navigate("Connect");
                }
          }
        />
        <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 24 }}>
          <Ionicons name='person-outline' size={48} color={darkMode ? "#888" : "#aaa"} style={{ marginBottom: 16, opacity: 0.6 }} />
          <Text style={[styles.errorText, darkMode && styles.darkErrorText, { textAlign: "center", marginBottom: 8 }]}>{DELETED_USER_LABEL}</Text>
          <Text style={{ color: darkMode ? "#bbb" : "#666", textAlign: "center", fontSize: 14, lineHeight: 20 }}>
            This person deleted their account. Their place in the network is kept as a placeholder, but profile details are no longer available.
          </Text>
        </View>
        {!isGuestViewer ? <BottomNavBar navigation={navigation} /> : null}
      </View>
    );
  }

  // Backend hides offerings/seekings for other viewers when moderated is 1, 2, or 3.
  // Owners use ProfileModerationScreen for 1/2; admins may still view full content.
  const viewingUnavailableProfile = isViewingOtherHint && !isCurrentUserProfile && profileVisibilityBlocked && !isAdminViewer;

  if (viewingUnavailableProfile) {
    return (
      <View style={[styles.pageContainer, darkMode && styles.darkPageContainer]}>
        <SmartLinksBrandHeader
          screen='profile'
          pageTitle='Profile'
          onBackPress={
            isGuestViewer
              ? undefined
              : () => {
                  if (navigation.canGoBack()) navigation.goBack();
                  else navigation.navigate("Connect");
                }
          }
        />
        <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 24 }}>
          <Ionicons name='eye-off-outline' size={48} color={darkMode ? "#aaa" : "#888"} style={{ marginBottom: 16 }} />
          <Text style={[styles.errorText, darkMode && styles.darkErrorText, { textAlign: "center", marginBottom: 8 }]}>This profile is unavailable.</Text>
          <Text style={{ color: darkMode ? "#bbb" : "#666", textAlign: "center", fontSize: 14, lineHeight: 20 }}>
            This profile has been taken down, is under review, or was acknowledged as removed and cannot be viewed right now.
          </Text>
        </View>
        {!isGuestViewer ? <BottomNavBar navigation={navigation} /> : null}
      </View>
    );
  }

  if (isCurrentUserProfile && profileModerationItem && isProfileOwnerRestricted(profileModerationItem)) {
    return (
      <View style={[styles.pageContainer, darkMode && styles.darkPageContainer, { flex: 1, justifyContent: "center", alignItems: "center" }]}>
        <ActivityIndicator size='large' color={darkMode ? "#ffffff" : "#007BFF"} />
      </View>
    );
  }

  const isWeb = Platform.OS === "web";
  const viewingOtherProfile = !isCurrentUserProfile && !!(routeProfileUID || routePersonalUrl || (isGuestViewer && profileUID));
  const shortBioBelowCard = (() => {
    if (!user.shortBioIsPublic) return "";
    const text = sanitizeText(user.shortBio);
    return text && text.trim() !== "" ? text : "";
  })();

  const overviewOfferItems = (user.expertise || [])
    .filter((exp) => isProfileOfferingVisible(exp, isCurrentUserProfile))
    .map((exp) => {
      const title = sanitizeText(exp.name) || sanitizeText(exp.profile_expertise_title) || "";
      if (!title) return null;
      return { uid: String(exp.profile_expertise_uid || "").trim(), title, exp };
    })
    .filter(Boolean);

  const overviewNeedItems = (user.wishes || [])
    .filter((wish) => (isCurrentUserProfile ? true : wish.isPublic) && !isWishEnded(wish))
    .map((wish) => {
      const title = sanitizeText(wish.helpNeeds) || "";
      if (!title) return null;
      return { uid: String(wish.profile_wish_uid || "").trim(), title, wish };
    })
    .filter(Boolean);

  const overviewInterestTags = (() => {
    const stored = (user.interests || [])
      .map((t) => sanitizeText(typeof t === "string" ? t : t?.label || t?.name || ""))
      .map((t) => String(t || "").trim())
      .filter(Boolean);
    return Array.from(new Set(stored));
  })();

  const profileTabHasContent = (() => {
    const hasExperience =
      !!user.experienceIsPublic &&
      (user.experience || []).some((exp) => exp.isPublic && (exp.title || exp.company || exp.profile_experience_uid));
    const hasEducation =
      !!user.educationIsPublic &&
      (user.education || []).some((edu) => edu.isPublic && (edu.school || edu.degree || edu.profile_education_uid));
    const hasCapabilities = !!user.expertiseIsPublic && overviewOfferItems.length > 0;
    const hasGifts = !!user.giftRegistryIsPublic && (user.giftRegistry || []).some((entry) => entry.isPublic);
    const hasSeeking = !!user.wishesIsPublic && overviewNeedItems.length > 0;
    const eventsUid = String(profileUID || "").trim();
    const eventsLoadedForProfile = !!eventsUid && profileEventsForUid === eventsUid;
    const hasEvents =
      !eventsLoadedForProfile || profileEventsCreated.length + profileEventsRegistered.length > 0;
    const hasBusinesses =
      !!user.businessIsPublic &&
      (Array.isArray(businessesData)
        ? businessesData.some((b) => {
            if (getBusinessModeratedState(b) === BUSINESS_MODERATED_ACKNOWLEDGED) return false;
            return isCurrentUserProfile ? b.individualIsPublic === true || isBusinessModeratedBlocked(b) : b.individualIsPublic === true;
          })
        : false);
    const hasReviews = Array.isArray(user.ratings) && user.ratings.length > 0;
    // Owner can always open editable tabs (header +) even when empty; visitors see grayed/disabled empty pills.
    return {
      overview: true,
      experience: isCurrentUserProfile || hasExperience || hasEducation,
      capabilities: isCurrentUserProfile || hasCapabilities,
      needs: isCurrentUserProfile || hasGifts || hasSeeking,
      events: isCurrentUserProfile || hasEvents,
      businesses: isCurrentUserProfile || hasBusinesses,
      reviews: isCurrentUserProfile || hasReviews,
    };
  })();

  const overviewStats = (() => {
    // Introductions / Bounties / Suggested counts await dedicated API metrics;
    // Reviews = count of reviews this profile has left (ratings_info).
    const ratings = Array.isArray(user.ratings) ? user.ratings : [];
    const eventsUid = String(profileUID || "").trim();
    const eventsLoadedForProfile = !!eventsUid && profileEventsForUid === eventsUid;
    const eventsCount = profileEventsCreated.length + profileEventsRegistered.length;
    return {
      connections: level1ConnectionCount != null ? String(level1ConnectionCount) : "—",
      events: eventsLoadedForProfile ? String(eventsCount) : "—",
      introductions: "—",
      bounties: "—",
      suggested: "—",
      reviews: String(ratings.length),
    };
  })();

  const openEditProfile = (focusSection, extraParams = {}) =>
    navigation.navigate("EditProfile", {
      user: user,
      profile_uid: profileUID,
      businessesData: businessesData,
      ...(focusSection ? { focusSection, focusAt: Date.now() } : {}),
      ...extraParams,
    });

  const openEditCapability = (expertiseUid) => {
    const uid = String(expertiseUid || "").trim();
    if (!uid) {
      navigation.navigate("EditCapability", {
        user,
        profile_uid: profileUID,
        createNew: true,
      });
      return;
    }
    navigation.navigate("EditCapability", {
      user,
      profile_uid: profileUID,
      focusExpertiseUid: uid,
    });
  };

  const openNewEditCapability = () => {
    navigation.navigate("EditCapability", {
      user,
      profile_uid: profileUID,
      createNew: true,
    });
  };

  const openEditNeed = (wishUid) => {
    const uid = String(wishUid || "").trim();
    if (!uid) {
      navigation.navigate("EditNeed", {
        user,
        profile_uid: profileUID,
        createNew: true,
      });
      return;
    }
    navigation.navigate("EditNeed", {
      user,
      profile_uid: profileUID,
      focusWishUid: uid,
    });
  };

  const openNewEditNeed = () => {
    navigation.navigate("EditNeed", {
      user,
      profile_uid: profileUID,
      createNew: true,
    });
  };

  const openEditGiftRegistry = () => {
    navigation.navigate("EditGiftRegistry", {
      user,
      profile_uid: profileUID,
    });
  };

  const openEditAbout = () => {
    navigation.navigate("EditAbout", {
      user,
      profile_uid: profileUID,
    });
  };

  const openEditExtras = (focusSection) => {
    navigation.navigate("EditExtras", {
      user,
      profile_uid: profileUID,
      ...(focusSection ? { focusSection } : {}),
    });
  };

  const handleOverviewEditSection = (section) => {
    if (section === "profile") {
      openEditAbout();
      return;
    }
    if (section === "social" || section === "interests" || section === "resume") {
      openEditExtras(section);
      return;
    }
    if (section === "capabilities") {
      openNewEditCapability();
      return;
    }
    if (section === "seeking") {
      openNewEditNeed();
      return;
    }
    openEditProfile(section);
  };

  const openOverviewOffering = (item) => {
    const exp = item?.exp;
    if (!exp) return;
    const offeringUid = String(item?.uid || exp.profile_expertise_uid || "").trim();
    // Owner: edit that offering (same as Capabilities row Edit). Moderated → detail only.
    if (isCurrentUserProfile && offeringUid && !isOfferingModeratedBlocked(exp)) {
      openEditCapability(offeringUid);
      return;
    }
    navigation.navigate("OfferingDetail", {
      expertiseData: expertiseDataForCartModal(exp, profileUID),
      profileData: profileDataForCartModal(user),
      profile_uid: profileUID,
      returnTo: "Profile",
      profileState: { profile_uid: profileUID, returnTo, searchState },
    });
  };

  const openOverviewNeed = (item) => {
    const wish = item?.wish;
    if (!wish) return;
    const wishUid = String(item?.uid || wish.profile_wish_uid || "").trim();
    // Owner: edit that need (same as Needs row Edit). Moderated → detail only.
    if (isCurrentUserProfile && wishUid && !isSeekingModeratedBlocked(wish)) {
      openEditNeed(wishUid);
      return;
    }
    const wishData = {
      wish_uid: wish.profile_wish_uid,
      title: wish.helpNeeds,
      description: wish.details,
      bounty: wish.amount,
      cost: wish.cost,
      profile_wish_quantity: wish.profile_wish_quantity,
      profile_wish_image: wish.profile_wish_image,
      profile_wish_image_is_public: wish.profile_wish_image_is_public,
      profile_wish_start: wish.profile_wish_start,
      profile_wish_end: wish.profile_wish_end,
      profile_wish_location: wish.profile_wish_location,
      profile_wish_city: wish.profile_wish_city,
      profile_wish_state: wish.profile_wish_state,
      profile_wish_zip: wish.profile_wish_zip,
      profile_wish_mode: wish.profile_wish_mode,
      ...pickSeekingListingCommerceFields(wish),
      profile_wish_updated_at: wish.profile_wish_updated_at ?? wish.updated_at,
      moderation: wish.moderation,
      profile_wish_moderated: wish.profile_wish_moderated,
    };
    const profileData = {
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      phone: user.phoneNumber,
      image: user.profileImage,
      tagLine: user.tagLine,
      city: user.city,
      state: user.state,
      emailIsPublic: user.emailIsPublic,
      phoneIsPublic: user.phoneIsPublic,
      imageIsPublic: user.imageIsPublic,
      tagLineIsPublic: user.tagLineIsPublic,
      locationIsPublic: user.locationIsPublic,
    };
    navigation.navigate("WishDetail", {
      wishData,
      profileData,
      profile_uid: profileUID,
      returnTo: "Profile",
      profileState: { profile_uid: profileUID, returnTo, searchState },
    });
  };

  const openEditExperience = (experienceUid) => {
    const uid = String(experienceUid || "").trim();
    if (!uid) {
      navigation.navigate("EditExperience", {
        user,
        profile_uid: profileUID,
        createNew: true,
      });
      return;
    }
    navigation.navigate("EditExperience", {
      user,
      profile_uid: profileUID,
      focusExperienceUid: uid,
    });
  };

  const openNewEditExperience = () => {
    navigation.navigate("EditExperience", {
      user,
      profile_uid: profileUID,
      createNew: true,
    });
  };

  const openEditEducation = (educationUid) => {
    const uid = String(educationUid || "").trim();
    if (!uid) {
      navigation.navigate("EditEducation", {
        user,
        profile_uid: profileUID,
        createNew: true,
      });
      return;
    }
    navigation.navigate("EditEducation", {
      user,
      profile_uid: profileUID,
      focusEducationUid: uid,
    });
  };

  const openNewEditEducation = () => {
    navigation.navigate("EditEducation", {
      user,
      profile_uid: profileUID,
      createNew: true,
    });
  };

  const moveCapabilityOnProfile = async (from, to) => {
    if (!isCurrentUserProfile || !user?.expertise) return;
    const visible = (user.expertise || []).filter((exp) => isProfileOfferingVisible(exp, true));
    if (to < 0 || to >= visible.length || from === to) return;

    const reorderedVisible = [...visible];
    const [moved] = reorderedVisible.splice(from, 1);
    reorderedVisible.splice(to, 0, moved);
    const visibleUids = new Set(reorderedVisible.map((e) => String(e.profile_expertise_uid || "").trim()).filter(Boolean));
    const rest = (user.expertise || []).filter((e) => !visibleUids.has(String(e.profile_expertise_uid || "").trim()));
    const nextExpertise = [...reorderedVisible, ...rest];
    const previousExpertise = user.expertise;

    setUser((prev) => (prev ? { ...prev, expertise: nextExpertise } : prev));

    try {
      const formItems = nextExpertise.map((e) => mapProfileOfferingToFormItem(e, profileUID));
      const payload = new FormData();
      payload.append("profile_uid", String(profileUID || "").trim());
      payload.append("expertise_info", JSON.stringify(formItems.map(mapOfferingFormToPayload)));
      const response = await fetch(`${ProfileScreenAPI}?profile_uid=${encodeURIComponent(String(profileUID || "").trim())}`, {
        method: "PUT",
        body: payload,
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(`Reorder failed (${response.status})`);
      }
    } catch (error) {
      console.warn("[ProfileScreen] moveCapabilityOnProfile failed:", error);
      setUser((prev) => (prev ? { ...prev, expertise: previousExpertise } : prev));
      Alert.alert("Error", "Could not update offering order. Please try again.");
    }
  };

  const moveNeedOnProfile = async (from, to) => {
    if (!isCurrentUserProfile || !user?.wishes) return;
    const visible = (user.wishes || []).filter((wish) => {
      if (getSeekingModeratedState(wish) === MODERATED_ACKNOWLEDGED) return false;
      if (isWishEnded(wish)) return false;
      return wish.isPublic || isSeekingModeratedBlocked(wish);
    });
    if (to < 0 || to >= visible.length || from === to) return;

    const reorderedVisible = [...visible];
    const [moved] = reorderedVisible.splice(from, 1);
    reorderedVisible.splice(to, 0, moved);
    const visibleUids = new Set(reorderedVisible.map((w) => String(w.profile_wish_uid || "").trim()).filter(Boolean));
    const rest = (user.wishes || []).filter((w) => !visibleUids.has(String(w.profile_wish_uid || "").trim()));
    const nextWishes = [...reorderedVisible, ...rest];
    const previousWishes = user.wishes;

    setUser((prev) => (prev ? { ...prev, wishes: nextWishes } : prev));

    try {
      const formItems = nextWishes.map((w) => mapProfileWishToFormItem(w, profileUID));
      const payload = new FormData();
      payload.append("profile_uid", String(profileUID || "").trim());
      payload.append("wishes_info", JSON.stringify(formItems.map(mapWishFormToPayload)));
      const response = await fetch(`${ProfileScreenAPI}?profile_uid=${encodeURIComponent(String(profileUID || "").trim())}`, {
        method: "PUT",
        body: payload,
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(`Reorder failed (${response.status})`);
      }
    } catch (error) {
      console.warn("[ProfileScreen] moveNeedOnProfile failed:", error);
      setUser((prev) => (prev ? { ...prev, wishes: previousWishes } : prev));
      Alert.alert("Error", "Could not update seeking order. Please try again.");
    }
  };

  const deleteCapabilityFromProfile = (expertiseUid, title) => {
    const uid = String(expertiseUid || "").trim();
    if (!uid || !isCurrentUserProfile) return;
    const label = sanitizeText(title) || "this offering";
    Alert.alert("Delete Offering", `Remove ${label} from your profile?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            const payload = new FormData();
            payload.append("delete_expertises", JSON.stringify([uid]));
            const response = await fetch(`${ProfileScreenAPI}?profile_uid=${encodeURIComponent(String(profileUID || "").trim())}`, {
              method: "PUT",
              body: payload,
              headers: { Accept: "application/json" },
            });
            if (!response.ok) {
              throw new Error(`Delete failed (${response.status})`);
            }
            setUser((prev) => {
              if (!prev) return prev;
              const nextExpertise = (prev.expertise || []).filter((exp) => String(exp.profile_expertise_uid || "").trim() !== uid);
              return { ...prev, expertise: nextExpertise };
            });
            fetchUserData(profileUID);
          } catch (error) {
            console.warn("[ProfileScreen] deleteCapabilityFromProfile failed:", error);
            Alert.alert("Error", "Could not delete this offering. Please try again.");
          }
        },
      },
    ]);
  };

  const deleteNeedFromProfile = (wishUid, title) => {
    const uid = String(wishUid || "").trim();
    if (!uid || !isCurrentUserProfile) return;
    const label = sanitizeText(title) || "this need";
    Alert.alert("Delete Seeking", `Remove ${label} from your profile?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            const payload = new FormData();
            payload.append("delete_wishes", JSON.stringify([uid]));
            const response = await fetch(`${ProfileScreenAPI}?profile_uid=${encodeURIComponent(String(profileUID || "").trim())}`, {
              method: "PUT",
              body: payload,
              headers: { Accept: "application/json" },
            });
            if (!response.ok) {
              throw new Error(`Delete failed (${response.status})`);
            }
            setUser((prev) => {
              if (!prev) return prev;
              const nextWishes = (prev.wishes || []).filter((wish) => String(wish.profile_wish_uid || "").trim() !== uid);
              return { ...prev, wishes: nextWishes };
            });
            fetchUserData(profileUID);
          } catch (error) {
            console.warn("[ProfileScreen] deleteNeedFromProfile failed:", error);
            Alert.alert("Error", "Could not delete this seeking post. Please try again.");
          }
        },
      },
    ]);
  };

  const deleteExperienceFromProfile = (experienceUid, title) => {
    const uid = String(experienceUid || "").trim();
    if (!uid || !isCurrentUserProfile) return;
    const label = sanitizeText(title) || "this experience";
    Alert.alert("Delete Experience", `Remove ${label} from your profile?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            const payload = new FormData();
            payload.append("delete_experiences", JSON.stringify([uid]));
            const response = await fetch(`${ProfileScreenAPI}?profile_uid=${encodeURIComponent(String(profileUID || "").trim())}`, {
              method: "PUT",
              body: payload,
              headers: { Accept: "application/json" },
            });
            if (!response.ok) {
              throw new Error(`Delete failed (${response.status})`);
            }
            setUser((prev) => {
              if (!prev) return prev;
              const nextExperience = (prev.experience || []).filter((exp) => String(exp.profile_experience_uid || "").trim() !== uid);
              return { ...prev, experience: nextExperience };
            });
            fetchUserData(profileUID);
          } catch (error) {
            console.warn("[ProfileScreen] deleteExperienceFromProfile failed:", error);
            Alert.alert("Error", "Could not delete this experience. Please try again.");
          }
        },
      },
    ]);
  };

  const deleteEducationFromProfile = (educationUid, title) => {
    const uid = String(educationUid || "").trim();
    if (!uid || !isCurrentUserProfile) return;
    const label = sanitizeText(title) || "this education";
    Alert.alert("Delete Education", `Remove ${label} from your profile?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            const payload = new FormData();
            payload.append("delete_educations", JSON.stringify([uid]));
            const response = await fetch(`${ProfileScreenAPI}?profile_uid=${encodeURIComponent(String(profileUID || "").trim())}`, {
              method: "PUT",
              body: payload,
              headers: { Accept: "application/json" },
            });
            if (!response.ok) {
              throw new Error(`Delete failed (${response.status})`);
            }
            setUser((prev) => {
              if (!prev) return prev;
              const nextEducation = (prev.education || []).filter((edu) => String(edu.profile_education_uid || "").trim() !== uid);
              return { ...prev, education: nextEducation };
            });
            fetchUserData(profileUID);
          } catch (error) {
            console.warn("[ProfileScreen] deleteEducationFromProfile failed:", error);
            Alert.alert("Error", "Could not delete this education. Please try again.");
          }
        },
      },
    ]);
  };

  const guestAuthParams = {
    ...(profileUID || routeProfileUID ? { profile_uid: profileUID || routeProfileUID } : {}),
    ...(routePersonalUrl || user?.profilePersonalUrl ? { profile_personal_url: routePersonalUrl || user.profilePersonalUrl } : {}),
    returnToPublicProfile: true,
    referralProfileUid: profileUID || routeProfileUID || undefined,
  };

  // Profile palette: page uses Edit Profile section-header blue; soft boxes/pills use the former page blue; lines match the page.
  const profilePageBg = darkMode ? "#1a1a1a" : "#D6E6FA";
  const profileSoftSurface = darkMode ? null : SL.pageBg;
  const profileLineColor = darkMode ? null : profilePageBg;
  // Capability item cards use soft blue; Cost/Bounty/mode pills use white for contrast on those cards.
  const capabilityCardSurface = darkMode ? null : SL.pageBg;
  const capabilitySoftSurface = darkMode ? null : SL.cardBg;

  return (
    <View style={[styles.pageContainer, { backgroundColor: profilePageBg }, darkMode && styles.darkPageContainer]}>
      {/* Close dropdown when clicking outside */}
      {showRelationshipDropdown && !isWeb && (
        <TouchableWithoutFeedback onPress={() => setShowRelationshipDropdown(false)}>
          <View style={styles.dropdownOverlay} />
        </TouchableWithoutFeedback>
      )}
      {/* SmartLinks360 brand header */}
      <SmartLinksBrandHeader
        screen='profile'
        pageTitle='Profile'
        onBackPress={
          isGuestViewer
            ? undefined
            : returnTo === "Account"
              ? () => navigation.navigate("Account")
              : viewingOtherProfile
                ? () => {
                    const wishDetailState = route.params?.wishDetailState;
                    const offeringDetailState = route.params?.offeringDetailState;
                    if (wishDetailState) {
                      if (navigation.canGoBack()) {
                        navigation.goBack();
                      } else {
                        navigation.navigate("WishDetail", {
                          wishData: wishDetailState.wishData,
                          profileData: wishDetailState.profileData,
                          profile_uid: wishDetailState.profile_uid,
                          searchState: wishDetailState.searchState,
                          returnTo: wishDetailState.returnTo,
                          profileState: wishDetailState.profileState,
                        });
                      }
                      return;
                    }
                    if (offeringDetailState) {
                      if (navigation.canGoBack()) {
                        navigation.goBack();
                      } else {
                        navigation.navigate("OfferingDetail", {
                          expertiseData: offeringDetailState.expertiseData,
                          profileData: offeringDetailState.profileData,
                          profile_uid: offeringDetailState.profile_uid,
                          searchState: offeringDetailState.searchState,
                          returnTo: offeringDetailState.returnTo,
                          profileState: offeringDetailState.profileState,
                        });
                      }
                      return;
                    }
                    if (returnTo === "Search" && searchState) {
                      navigation.navigate("Search", {
                        restoreState: true,
                        searchState: searchState,
                      });
                    } else if (returnTo === "WishResponses" && route.params?.wishResponsesState) {
                      const { wishData, profileData, profile_uid, profileState: wishResponsesProfileState } = route.params.wishResponsesState;
                      navigation.navigate("WishResponses", {
                        wishData,
                        profileData,
                        profile_uid,
                        profileState: wishResponsesProfileState,
                      });
                    } else if (returnTo === "OfferingResponses" && route.params?.offeringResponsesState) {
                      const { expertiseData, profileData, profile_uid, profileState: offeringResponsesProfileState } = route.params.offeringResponsesState;
                      navigation.navigate("OfferingResponses", {
                        expertiseData,
                        profileData,
                        profile_uid,
                        profileState: offeringResponsesProfileState,
                      });
                    } else if (returnTo === "Chat") {
                      if (navigation.canGoBack()) {
                        navigation.goBack();
                      } else if (route.params?.chatParams) {
                        navigation.navigate("Chat", route.params.chatParams);
                      } else {
                        navigation.navigate("Connect");
                      }
                    } else if (returnTo === "Connect" || returnTo === "Network") {
                      navigation.navigate("Connect");
                    } else if (returnTo === "Account") {
                      navigation.navigate("Account");
                    } else {
                      navigation.navigate("Connect");
                    }
                  }
                : undefined
        }
        onSearchPress={isGuestViewer ? undefined : () => navigation.navigate("Search")}
        onNotificationsPress={isGuestViewer ? undefined : () => navigation.navigate("Connect")}
        onSettingsPress={isGuestViewer ? undefined : () => navigation.navigate("Settings")}
        notificationCount={hasUnread ? unreadMessageCount || 1 : 0}
        rightExtra={
          !isGuestViewer && viewingOtherProfile ? (
            <View style={styles.dropdownWrapper} pointerEvents='box-none'>
              <Pressable
                style={[styles.addButton, { backgroundColor: "transparent" }]}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                accessibilityRole='button'
                accessibilityLabel='Add connection'
                onPress={(e) => {
                  if (Platform.OS === "web" && e?.nativeEvent) {
                    e.nativeEvent.stopPropagation?.();
                    e.nativeEvent.preventDefault?.();
                  }
                  if (e?.stopPropagation) e.stopPropagation();
                  setShowRelationshipDropdown(false);
                  openConnectWithMe();
                }}
                onPressIn={(e) => {
                  if (e?.stopPropagation) e.stopPropagation();
                }}
                onStartShouldSetResponder={() => true}
                onResponderTerminationRequest={() => false}
              >
                <Ionicons name='person-add-outline' size={22} color='#fff' />
              </Pressable>
              {showRelationshipDropdown &&
                (() => {
                  const headerColors = getHeaderColors("profileView");
                  const highlightColor = darkMode ? headerColors.darkModeBackgroundColor : headerColors.backgroundColor;
                  const isHighlighted = (rel) => {
                    if (rel === null) return relationshipType == null || relationshipType === "null" || !relationshipType;
                    return normalizeRelationship(relationshipType) === rel;
                  };
                  return (
                    <View style={[styles.dropdownMenu, darkMode && styles.darkDropdownMenu]} {...(isWeb && { "data-dropdown-menu": true })}>
                      {RELATIONSHIP_GROUPS.map((group) => (
                        <View key={group.key}>
                          <Text style={[styles.dropdownGroupLabel, darkMode && styles.darkDropdownGroupLabel]}>{group.label}</Text>
                          {group.options.map((option) => (
                            <Pressable
                              key={option.value}
                              style={styles.dropdownItem}
                              onPress={(e) => {
                                if (Platform.OS === "web" && e?.nativeEvent) e.nativeEvent.stopPropagation?.();
                                handleRelationshipSelect(option.value);
                              }}
                            >
                              <Text style={[styles.dropdownItemText, darkMode && styles.darkDropdownItemText, isHighlighted(option.value) && { color: highlightColor, fontWeight: "bold" }]}>
                                {option.label}
                              </Text>
                            </Pressable>
                          ))}
                          <View style={[styles.dropdownDivider, darkMode && styles.darkDropdownDivider]} />
                        </View>
                      ))}
                      <Pressable
                        style={styles.dropdownItem}
                        onPress={(e) => {
                          if (Platform.OS === "web" && e?.nativeEvent) e.nativeEvent.stopPropagation?.();
                          handleRelationshipSelect(null);
                        }}
                      >
                        <Text style={[styles.dropdownItemText, darkMode && styles.darkDropdownItemText, isHighlighted(null) && { color: highlightColor, fontWeight: "bold" }]}>Select None</Text>
                      </Pressable>
                    </View>
                  );
                })()}
            </View>
          ) : null
        }
      />

      <SafeAreaView style={[styles.safeArea, { backgroundColor: profilePageBg }, darkMode && styles.darkSafeArea]}>
        <ScrollView
          ref={scrollViewRef}
          style={[styles.scrollContainer, { backgroundColor: profilePageBg }, darkMode && styles.darkScrollContainer]}
          contentContainerStyle={{ padding: 16, paddingBottom: 100 }}
          {...(Platform.OS === "web" && {
            style: [styles.scrollContainer, { backgroundColor: profilePageBg }, darkMode && styles.darkScrollContainer, { zIndex: 1 }],
          })}
        >
          {routeProfileUID && !isCurrentUserProfile && isAdminViewer && profileVisibilityBlocked ? (
            <View
              style={{
                backgroundColor: darkMode ? "#3a2a2a" : "#FFF5F5",
                borderColor: darkMode ? "#664444" : "#F5C6C6",
                borderWidth: 1,
                borderRadius: 8,
                padding: 12,
                marginBottom: 14,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "700", color: darkMode ? "#ff8a80" : "#B71C1C", marginBottom: 4 }}>Admin view · {getProfileModerationStatusLabel(profileModerationItem)}</Text>
              <Text style={{ fontSize: 12, lineHeight: 17, color: darkMode ? "#ccc" : "#555" }}>
                This profile is hidden from other users (taken down, pending review, or acknowledged). Offerings and seekings are filtered at read time only.
              </Text>
            </View>
          ) : null}
          {/* <View style={[styles.cardContainer, darkMode && styles.darkCardContainer]}>
            <View style={styles.profileHeaderContainer}>
              <Image
                source={
                  user.profileImage && user.imageIsPublic && user.profileImage !== "" && String(user.profileImage).trim() !== ""
                    ? { uri: String(user.profileImage) }
                    : require("../assets/profile.png")
                }
                style={styles.profileImage}
                onError={(error) => {
                  console.log("ProfileScreen image failed to load:", error.nativeEvent.error);
                  console.log("Problematic profile image URI:", user.profileImage);
                }}
                defaultSource={require("../assets/profile.png")}
              />
              <Text style={[styles.nameText, darkMode && styles.darkNameText]}>
                {user.firstName} {user.lastName}
              </Text>
              <Text style={[styles.profileId, darkMode && styles.darkProfileId]}>Profile ID: {profileUID}</Text>
            </View>
            {(() => {
              // Only show relationship when viewing another user's profile
              if (routeProfileUID && !isCurrentUserProfile) {
                const relType = relationshipType ? String(relationshipType).trim() : "";
                if (relType && relType !== "." && relType !== "null") {
                  return <Text style={[styles.relationshipText, darkMode && styles.darkRelationshipText]}>Relationship: {relType.charAt(0).toUpperCase() + relType.slice(1)}</Text>;
                } else {
                  return <Text style={[styles.relationshipText, darkMode && styles.darkRelationshipText]}>Relationship: Relationship not Assigned</Text>;
                }
              }
              return null;
            })()}
            {(() => {
              // Display circle details when viewing another user's profile and relationship exists
              if (routeProfileUID && !isCurrentUserProfile && existingRelationship) {
                const circleDetails = [];

                // Format and add date if available
                const formattedDate = formatCircleDate(existingRelationship.circle_date);
                if (formattedDate) {
                  circleDetails.push(
                    <Text key='date' style={[styles.relationshipText, darkMode && styles.darkRelationshipText]}>
                      Date: {formattedDate}
                    </Text>
                  );
                }

                // Add event if available
                if (existingRelationship.circle_event) {
                  circleDetails.push(
                    <Text key='event' style={[styles.relationshipText, darkMode && styles.darkRelationshipText]}>
                      Event: {existingRelationship.circle_event}
                    </Text>
                  );
                }

                // Add note if available
                if (existingRelationship.circle_note) {
                  circleDetails.push(
                    <Text key='note' style={[styles.relationshipText, darkMode && styles.darkRelationshipText]}>
                      Note: {existingRelationship.circle_note}
                    </Text>
                  );
                }

                // Format and add geotag if available
                const formattedGeotag = formatCircleGeotag(existingRelationship.circle_geotag);
                if (formattedGeotag) {
                  circleDetails.push(
                    <Text key='geotag' style={[styles.relationshipText, darkMode && styles.darkRelationshipText]}>
                      Location: {formattedGeotag}
                    </Text>
                  );
                }

                // Add introduced_by if available
                if (existingRelationship.circle_introduced_by) {
                  circleDetails.push(
                    <Text key='introduced_by' style={[styles.relationshipText, darkMode && styles.darkRelationshipText]}>
                      Introduced By: {existingRelationship.circle_introduced_by}
                    </Text>
                  );
                }

                // Return View with all circle details if any exist
                if (circleDetails.length > 0) {
                  return <View>{circleDetails}</View>;
                }
              }
              return null;
            })()}
            {(() => {
              // Tagline hidden per user request
              return null;
              // const tagLine = user.tagLine && (isCurrentUserProfile || user.tagLineIsPublic) ? sanitizeText(user.tagLine) : "";
              // return tagLine ? <Text style={[styles.tagline, darkMode && styles.darkTagline]}>{tagLine}</Text> : null;
            })()}
            {(() => {
              // City and State hidden per user request
              return null;
              // const location = user.city && user.state && (isCurrentUserProfile || user.locationIsPublic) ? `${sanitizeText(user.city)}, ${sanitizeText(user.state)}` : "";
              // return location ? <Text style={[styles.tagline, darkMode && styles.darkTagline]}>{location}</Text> : null;
            })()}
            {(() => {
              // ShortBio moved below MiniCard
              return null;
            })()}
            {(() => {
              // Phone number hidden per user request
              return null;
              // const phoneNumber = user.phoneNumber && (isCurrentUserProfile || user.phoneIsPublic) ? sanitizeText(user.phoneNumber) : "";
              // const formattedPhone = phoneNumber ? formatPhoneNumberForDisplay(phoneNumber) : "";
              // return formattedPhone ? <Text style={[styles.contact, darkMode && styles.darkContact]}>{formattedPhone}</Text> : null;
            })()}
            {(() => {
              // Email hidden per user request
              return null;
              // const email = user.email && (isCurrentUserProfile || user.emailIsPublic) ? sanitizeText(user.email) : "";
              // return email ? <Text style={[styles.contact, darkMode && styles.darkContact]}>{email}</Text> : null;
            })()}
          </View> */}

          <ProfileOverview
            user={user}
            isCurrentUserProfile={isCurrentUserProfile}
            activeTab={profileTab}
            onTabChange={setProfileTab}
            onEditProfile={isCurrentUserProfile ? () => openEditProfile() : undefined}
            onEditSection={isCurrentUserProfile ? handleOverviewEditSection : undefined}
            stats={overviewStats}
            onLinksPress={isGuestViewer ? undefined : () => navigation.navigate("Connect")}
            onEventsPress={isGuestViewer ? undefined : () => navigation.navigate("Events")}
            offerTitles={overviewOfferItems}
            needTitles={overviewNeedItems}
            onOfferItemPress={openOverviewOffering}
            onNeedItemPress={openOverviewNeed}
            interestTags={overviewInterestTags}
            resume={user.resumeIsPublic ? overviewResume : null}
            onViewResume={openOverviewResume}
            websiteUrl={user.linkedin || ""}
            showOnline={isCurrentUserProfile}
            softSurfaceColor={profileSoftSurface}
            softLineColor={profileLineColor}
            tabHasContent={profileTabHasContent}
            belowTabs={
              <View style={styles.profileBelowTabs}>
                {/* Referral-tree connection chain: you → … → them (max 5 avatars) — hidden for guests */}
                {!isGuestViewer && viewingOtherProfile && viewerProfileUid && user ? (
                  <ConnectionPathChain
                    viewerUid={viewerProfileUid}
                    visitedUid={routeProfileUID || profileUID}
                    visitedFirstName={user.firstName}
                    visitedLastName={user.lastName}
                    visitedProfileImage={user.profileImage}
                    visitedImageIsPublic={user.imageIsPublic}
                    visitedPersonalPath={user.profilePersonalPath}
                    returnTo={returnTo || "Profile"}
                    style={styles.profileConnectionPath}
                  />
                ) : null}

                {/* Guest CTA: Sign Up / Login — same pill height/style as Connect / Message, width hugs content */}
                {isGuestViewer && viewingOtherProfile ? (
                  <View style={[styles.profileActionsRow, styles.profileActionsRowTight, styles.guestAuthActionsRow]}>
                    <TouchableOpacity
                      style={[styles.guestAuthButtonPill, { backgroundColor: getHeaderColors("profileView").backgroundColor }]}
                      activeOpacity={0.85}
                      onPress={() => navigation.navigate("SignUp", guestAuthParams)}
                      accessibilityRole='button'
                      accessibilityLabel='Sign up for SmartLinks360'
                    >
                      <Ionicons name='person-add-outline' size={14} color='#fff' style={styles.profileActionButtonIcon} />
                      <Text style={styles.guestAuthButtonText}>Sign up for SmartLinks360</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.guestAuthButtonPill, { backgroundColor: "#AF52DE" }]}
                      activeOpacity={0.8}
                      onPress={() => navigation.navigate("Login", guestAuthParams)}
                      accessibilityRole='button'
                      accessibilityLabel='Login to SmartLinks360'
                    >
                      <Ionicons name='log-in-outline' size={14} color='#fff' style={styles.profileActionButtonIcon} />
                      <Text style={styles.guestAuthButtonText}>Login to SmartLinks360</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}

                {/* Add / View Connection + Message — only when a logged-in user views someone else's profile */}
                {!isGuestViewer &&
                  viewingOtherProfile &&
                  (() => {
                    const relTypeTrim = relationshipType ? String(relationshipType).trim() : "";
                    const hasAssignedRelationship = (existingRelationship && existingRelationship.circle_uid) || (!!relTypeTrim && relTypeTrim !== "." && relTypeTrim !== "null");
                    const connectionLabel = hasAssignedRelationship ? "View Connection" : "Add Connection";
                    const profileViewColors = getHeaderColors("profileView");
                    const connectionBtnBg = darkMode ? profileViewColors.darkModeBackgroundColor : profileViewColors.backgroundColor;
                    const openConnectionPopup = () => {
                      openConnectWithMe();
                    };
                    return (
                      <View style={[styles.profileActionsRow, styles.profileActionsRowTight]}>
                        <TouchableOpacity
                          style={[styles.profileActionButtonPill, { backgroundColor: connectionBtnBg }]}
                          activeOpacity={0.85}
                          onPress={openConnectionPopup}
                          accessibilityRole='button'
                          accessibilityLabel={connectionLabel}
                        >
                          <Ionicons name={hasAssignedRelationship ? "eye-outline" : "person-add-outline"} size={14} color='#fff' style={styles.profileActionButtonIcon} />
                          <Text style={styles.connectionActionButtonText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                            {hasAssignedRelationship ? "View" : "Connect"}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.chatButton, styles.profileActionButtonPill]}
                          activeOpacity={0.8}
                          onPress={() =>
                            navigation.navigate("Chat", {
                              other_uid: routeProfileUID || profileUID,
                              other_name: `${user.firstName} ${user.lastName}`.trim() || (user.emailIsPublic ? String(user.email || "").trim() : "") || "Chat",
                              other_image: user.profileImage && user.imageIsPublic ? user.profileImage : null,
                            })
                          }
                          accessibilityRole='button'
                          accessibilityLabel='Message'
                        >
                          <Ionicons name='chatbubble-ellipses-outline' size={14} color='#fff' style={styles.profileActionButtonIcon} />
                          <Text style={styles.chatButtonText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                            Message
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.profileActionButtonPill, { backgroundColor: "#B71C1C" }]}
                          activeOpacity={0.85}
                          onPress={() => setShowFlagProfileModal(true)}
                          accessibilityRole='button'
                          accessibilityLabel='Report profile'
                        >
                          <Ionicons name='flag-outline' size={14} color='#fff' style={styles.profileActionButtonIcon} />
                          <Text style={styles.connectionActionButtonText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                            Report
                          </Text>
                        </TouchableOpacity>
                      </View>
                    );
                  })()}
              </View>
            }
          />
          <ResumeQuickLook url={resumeQuickLookUrl} file={overviewResume} onClose={() => setResumeQuickLookUrl(null)} darkMode={darkMode} />

          {/* Capabilities tab — offerings */}
          {/* Only show Expertise section if there are public expertise entries, or if viewing own profile */}
          {/*{(isCurrentUserProfile || (user.expertise && user.expertise.filter((exp) => exp.isPublic).length > 0)) && ( */}
          {profileTab === "capabilities" && (user.expertiseIsPublic || isCurrentUserProfile) && (
            <ExperienceOverviewCard
              title='Offering'
              icon='briefcase'
              iconColor={SL.green}
              iconBg={SL.greenSoft}
              expanded={showOffering}
              onToggle={() => setShowOffering(!showOffering)}
              onAdd={isCurrentUserProfile ? openNewEditCapability : undefined}
              addLabel='Add Offering'
              darkMode={darkMode}
              bare
              headerRight={
                <TouchableOpacity
                  style={styles.offeringCartButton}
                  onPress={openOfferingCart}
                  accessibilityRole='button'
                  accessibilityLabel='Go to checkout'
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name='cart-outline' size={20} color={darkMode ? "#e8e8e8" : SL.textPrimary} style={{ transform: [{ scaleX: -1 }] }} />
                  {offeringCartCount > 0 ? (
                    <View style={styles.offeringCartBadge}>
                      <Text style={styles.offeringCartBadgeText}>{offeringCartCount}</Text>
                    </View>
                  ) : null}
                </TouchableOpacity>
              }
            >
              {user.expertise && user.expertise.filter((exp) => isProfileOfferingVisible(exp, isCurrentUserProfile)).length > 0 ? (
                  (() => {
                    const visibleOfferings = user.expertise
                      .filter((exp) => isProfileOfferingVisible(exp, isCurrentUserProfile))
                      .sort((a, b) => {
                        if (!focusOfferingUid) return 0;
                        const aUid = String(a.profile_expertise_uid || "").trim();
                        const bUid = String(b.profile_expertise_uid || "").trim();
                        if (aUid === focusOfferingUid) return -1;
                        if (bUid === focusOfferingUid) return 1;
                        return 0;
                      });
                    const visibleOfferingCount = visibleOfferings.length;
                    return visibleOfferings.map((exp, index) => {
                      const offeringUid = String(exp.profile_expertise_uid || "").trim();
                      const expImageUri = resolveProfileItemImageUri(exp.profile_expertise_image, profileUID);
                      const offeringModeratedBlocked = isOfferingModeratedBlocked(exp);
                      const offeringTakenDown = getOfferingModeratedState(exp) === MODERATED_TAKEN_DOWN;
                      const openOfferingDetail = () => {
                        navigation.navigate("OfferingDetail", {
                          expertiseData: expertiseDataForCartModal(exp, profileUID),
                          profileData: profileDataForCartModal(user),
                          profile_uid: profileUID,
                          returnTo: "Profile",
                          profileState: { profile_uid: profileUID, returnTo, searchState },
                        });
                      };
                      const findSeekersBtn =
                        isCurrentUserProfile && !offeringModeratedBlocked ? (
                          <TouchableOpacity
                            style={[styles.profileMatchButton, styles.profileMatchButtonInOwnerRow, darkMode && styles.darkProfileMatchButton]}
                            activeOpacity={0.75}
                            onPress={() =>
                              setFindSeekersOffering({
                                title: sanitizeText(exp.name) || sanitizeText(exp.profile_expertise_title) || "",
                              })
                            }
                            accessibilityRole='button'
                            accessibilityLabel='Find people seeking this offering'
                          >
                            <Ionicons name='people-outline' size={14} color={darkMode ? "#e8d4ff" : "#5B2C8A"} style={{ marginRight: 5 }} />
                            <Text style={[styles.profileMatchButtonText, darkMode && styles.darkProfileMatchButtonText]}>Find seekers</Text>
                          </TouchableOpacity>
                        ) : null;
                      const salesCount = Number(exp.expertise_sales) || 0;
                      const offeringResponseCount = Number(exp.expertise_responses) || 0;
                      const salesStat = isCurrentUserProfile ? (
                        salesCount > 0 ? (
                          <TouchableOpacity
                            style={styles.ownerResponseStat}
                            onPress={() =>
                              navigation.navigate("Account", {
                                offeringSalesUid: exp.profile_expertise_uid,
                                offeringSalesToken: Date.now(),
                              })
                            }
                            activeOpacity={0.7}
                            accessibilityRole='button'
                            accessibilityLabel={`${salesCount} offering ${salesCount === 1 ? "sale" : "sales"}`}
                          >
                            <Ionicons name='cash-outline' size={14} color='#9C45F7' />
                            <Text style={[styles.ownerResponseStatValue, darkMode && styles.ownerResponseStatValueDark]}>{salesCount}</Text>
                            <Text style={styles.ownerResponseStatLabel}>{salesCount === 1 ? "sale" : "sales"}</Text>
                          </TouchableOpacity>
                        ) : (
                          <View style={styles.ownerResponseStat} accessibilityLabel='0 sales'>
                            <Ionicons name='cash-outline' size={14} color='#9C45F7' />
                            <Text style={[styles.ownerResponseStatValue, darkMode && styles.ownerResponseStatValueDark]}>0</Text>
                            <Text style={styles.ownerResponseStatLabel}>sales</Text>
                          </View>
                        )
                      ) : null;
                      const offeringResponsesStat = isCurrentUserProfile ? (
                        offeringResponseCount > 0 ? (
                          <TouchableOpacity
                            style={styles.ownerResponseStat}
                            onPress={() => {
                              navigation.navigate("OfferingResponses", {
                                expertiseData: expertiseDataForCartModal(exp, profileUID),
                                profileData: profileDataForCartModal(user),
                                profile_uid: profileUID,
                                profileState: { profile_uid: profileUID, returnTo, searchState },
                              });
                            }}
                            activeOpacity={0.7}
                            accessibilityRole='button'
                            accessibilityLabel={`${offeringResponseCount} offering ${offeringResponseCount === 1 ? "response" : "responses"}`}
                          >
                            <Ionicons name='people-outline' size={14} color='#9C45F7' />
                            <Text style={[styles.ownerResponseStatValue, darkMode && styles.ownerResponseStatValueDark]}>{offeringResponseCount}</Text>
                            <Text style={styles.ownerResponseStatLabel}>{offeringResponseCount === 1 ? "response" : "responses"}</Text>
                          </TouchableOpacity>
                        ) : (
                          <View style={styles.ownerResponseStat} accessibilityLabel='0 responses'>
                            <Ionicons name='people-outline' size={14} color='#9C45F7' />
                            <Text style={[styles.ownerResponseStatValue, darkMode && styles.ownerResponseStatValueDark]}>0</Text>
                            <Text style={styles.ownerResponseStatLabel}>responses</Text>
                          </View>
                        )
                      ) : null;
                      const offeringOwnerStatsExtras =
                        salesStat || offeringResponsesStat ? (
                          <>
                            {salesStat}
                            {offeringResponsesStat}
                          </>
                        ) : null;

                      const offeringBody = (
                        <>
                          {isCurrentUserProfile && offeringModeratedBlocked ? <OfferingModerationBanner item={exp} darkMode={darkMode} /> : null}
                          <View style={{ flexDirection: "row", alignItems: "flex-start", marginBottom: 8, gap: 10 }}>
                            <ProfileSectionItemImage section='offering' imageUri={expImageUri} imageIsPublic={exp.profile_expertise_image_is_public} size={56} darkMode={darkMode} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                              {sanitizeText(exp.name) ? (
                                <Text style={[styles.inputText, darkMode && styles.darkInputText, { fontWeight: "500", marginBottom: 2 }]}>{sanitizeText(exp.name)}</Text>
                              ) : null}
                              {sanitizeText(exp.description) ? (
                                <Text style={[styles.inputText, darkMode && styles.darkInputText, { marginLeft: 0, color: "#666" }]}>{sanitizeText(exp.description)}</Text>
                              ) : null}
                            </View>
                          </View>
                          <OfferingCardDetails
                            offering={exp}
                            darkMode={darkMode}
                            metaTextStyle={[styles.inputText, styles.seekingMetaText, darkMode && styles.darkSeekingMetaText]}
                            showSkedul
                            softSurfaceColor={profileSoftSurface}
                            softLineColor={profileLineColor}
                          />
                        </>
                      );
                      const messageAboutOfferingBtn =
                        routeProfileUID && !isCurrentUserProfile && !offeringModeratedBlocked ? (
                          <View style={styles.offeringActionRow}>
                            <View style={styles.offeringActionButtons}>
                              <TouchableOpacity
                                style={[styles.contextChatButton, styles.contextChatButtonInRow, darkMode && styles.darkContextChatButton]}
                                activeOpacity={0.8}
                                onPress={async () => {
                                  const expertiseUid = String(exp.profile_expertise_uid || "").trim();
                                  const responderUid = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
                                  let expertiseResponseUid = null;
                                  if (expertiseUid && responderUid && routeProfileUID !== responderUid) {
                                    try {
                                      const recordResult = await recordOfferingMessageResponse(expertiseUid, responderUid);
                                      expertiseResponseUid = recordResult?.expertise_response_uid || null;
                                    } catch (e) {
                                      console.warn("[ProfileScreen] recordOfferingMessageResponse failed:", e);
                                    }
                                  }
                                  navigation.navigate("Chat", {
                                    other_uid: routeProfileUID || profileUID,
                                    other_name: `${user.firstName} ${user.lastName}`.trim() || (user.emailIsPublic ? String(user.email || "").trim() : "") || "Chat",
                                    other_image: user.profileImage && user.imageIsPublic ? user.profileImage : null,
                                    reply_context: buildOfferingReplyContext({
                                      label: `Offering: ${sanitizeText(exp.name) || "Offering"}`,
                                      profileExpertiseUid: expertiseUid,
                                      expertiseResponseUid,
                                    }),
                                  });
                                }}
                              >
                                <Ionicons name='chatbubble-ellipses-outline' size={14} color='#fff' style={{ marginRight: 6 }} />
                                <Text style={styles.contextChatButtonText}>Message about this offering</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.contextChatButton, styles.contextChatButtonInRow, { backgroundColor: "#009e98" }, darkMode && { backgroundColor: "#009e98" }]}
                                activeOpacity={0.8}
                                onPress={() =>
                                  setOfferingCartModalItem({
                                    expertiseData: expertiseDataForCartModal(exp, profileUID),
                                    profileData: profileDataForCartModal(user),
                                    profile_uid: routeProfileUID,
                                  })
                                }
                              >
                                <Ionicons name='cart-outline' size={14} color='#fff' style={{ marginRight: 6 }} />
                                <Text style={styles.contextChatButtonText}>Add to Cart</Text>
                              </TouchableOpacity>
                            </View>
                            <TouchableOpacity
                              style={styles.offeringFlagButton}
                              onPress={() =>
                                setFlagModalOffering({
                                  uid: exp.profile_expertise_uid,
                                  title: sanitizeText(exp.name) || "Offering",
                                })
                              }
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                              accessibilityLabel='Report offering'
                            >
                              <Ionicons name='flag-outline' size={20} color={darkMode ? "#ff8a80" : "#B71C1C"} />
                            </TouchableOpacity>
                          </View>
                        ) : null;
                      const ownerCapabilityActions =
                        isCurrentUserProfile && offeringUid ? (
                          <View style={[styles.offeringOwnerActions, darkMode && styles.offeringOwnerActionsDark]}>
                            <PostOwnerStats kind='offering' uid={offeringUid} ownerUid={profileUID} variant='inline' extras={offeringOwnerStatsExtras} />
                            <View style={styles.offeringOwnerActionsSpacer} />
                            {findSeekersBtn}
                            {canOfferingBeEdited(exp) ? (
                              <>
                                <TouchableOpacity
                                  onPress={() => openEditCapability(offeringUid)}
                                  style={[styles.offeringOwnerActionButton, styles.offeringOwnerEditButton, darkMode && styles.offeringOwnerEditButtonDark]}
                                  activeOpacity={0.8}
                                  accessibilityRole='button'
                                  accessibilityLabel='Edit offering'
                                >
                                  <ProfileItemEditIcon size={18} tintColor={darkMode ? "#f0c0c0" : "#9e4545"} />
                                </TouchableOpacity>
                                <TouchableOpacity
                                  onPress={() => deleteCapabilityFromProfile(offeringUid, exp.name || exp.profile_expertise_title)}
                                  style={[styles.offeringOwnerActionButton, styles.offeringOwnerDeleteButton, darkMode && styles.offeringOwnerDeleteButtonDark]}
                                  activeOpacity={0.8}
                                  accessibilityRole='button'
                                  accessibilityLabel='Delete offering'
                                >
                                  <Ionicons name='trash-outline' size={16} color={darkMode ? "#f87171" : "#dc2626"} />
                                </TouchableOpacity>
                              </>
                            ) : null}
                          </View>
                        ) : null;
                      // White cards on page bg (2 layers) — same for own and other profiles.
                      const cardShellStyle = [
                        styles.capabilityItemCard,
                        styles.capabilityItemCardOnPage,
                        darkMode && styles.capabilityItemCardDark,
                        offeringTakenDown && (darkMode ? styles.darkTakenDownOfferingCard : styles.takenDownOfferingCard),
                      ];
                      const assignOfferingCardRef = (node) => {
                        if (offeringUid) offeringCardRefs.current[offeringUid] = node;
                      };
                      const reorderControls =
                        isCurrentUserProfile && visibleOfferingCount > 1 ? (
                          <ReorderArrows index={index} count={visibleOfferingCount} onMove={moveCapabilityOnProfile} darkMode={darkMode} />
                        ) : null;
                      const wrapOfferingCard = (card) => (
                        <View key={offeringUid || index} style={index > 0 ? styles.capabilityItemCardSpacing : null}>
                          {reorderControls}
                          {card}
                        </View>
                      );
                      // Taken-down offerings: view-only detail (no edit). Other own offerings stay non-navigating.
                      if (offeringTakenDown) {
                        return wrapOfferingCard(
                          <TouchableOpacity
                            ref={assignOfferingCardRef}
                            collapsable={false}
                            style={cardShellStyle}
                            onPress={openOfferingDetail}
                            activeOpacity={0.75}
                            accessibilityRole='button'
                            accessibilityLabel='View taken-down offering details'
                          >
                            {offeringBody}
                            {messageAboutOfferingBtn}
                          </TouchableOpacity>
                        );
                      }
                      if (routeProfileUID && !isCurrentUserProfile) {
                        return wrapOfferingCard(
                          <View ref={assignOfferingCardRef} collapsable={false} style={cardShellStyle}>
                            <View>{offeringBody}</View>
                            {messageAboutOfferingBtn}
                          </View>
                        );
                      }
                      return wrapOfferingCard(
                        <View ref={assignOfferingCardRef} collapsable={false} style={cardShellStyle}>
                          {offeringBody}
                          {ownerCapabilityActions}
                          {messageAboutOfferingBtn}
                        </View>
                      );
                    });
                  })()
                ) : (
                  <ProfileSectionEmpty darkMode={darkMode}>{isCurrentUserProfile ? "Add offerings with +." : "Nothing listed."}</ProfileSectionEmpty>
                )}
            </ExperienceOverviewCard>
          )}

          {/* Needs tab — gift registry (above seeking) */}
          {profileTab === "needs" && (user.giftRegistryIsPublic || isCurrentUserProfile) && (
            <ExperienceOverviewCard
              title='Gift Registry'
              icon='gift'
              iconColor={SL.pink}
              iconBg='#FCE4EC'
              expanded={showGiftRegistry}
              onToggle={() => setShowGiftRegistry(!showGiftRegistry)}
              onAdd={isCurrentUserProfile ? openEditGiftRegistry : undefined}
              addLabel='Edit Gift Registry'
              darkMode={darkMode}
              bare
            >
              {(() => {
                const publicGifts = (user.giftRegistry || []).filter((entry) => entry.isPublic);
                if (publicGifts.length === 0) {
                  return <ProfileSectionEmpty darkMode={darkMode}>{isCurrentUserProfile ? "Add gifts with +." : "No gifts yet."}</ProfileSectionEmpty>;
                }
                return (
                  <View style={[styles.giftTable, darkMode && styles.darkGiftTable]}>
                    <View style={[styles.giftTableRow, styles.giftTableHeaderRow, darkMode && styles.darkGiftTableHeaderRow]}>
                      <Text style={[styles.giftTableHeaderCell, styles.giftColTitle, darkMode && styles.darkGiftTableHeaderCell]}>Title</Text>
                      <Text style={[styles.giftTableHeaderCell, styles.giftColCost, darkMode && styles.darkGiftTableHeaderCell]}>Cost</Text>
                      <Text style={[styles.giftTableHeaderCell, styles.giftColQty, darkMode && styles.darkGiftTableHeaderCell]}>Qty</Text>
                      <Text style={[styles.giftTableHeaderCell, styles.giftColLink, darkMode && styles.darkGiftTableHeaderCell]}>Link</Text>
                      <Text style={[styles.giftTableHeaderCell, styles.giftColNote, darkMode && styles.darkGiftTableHeaderCell]}>Note</Text>
                    </View>
                    {publicGifts.map((entry, index) => {
                      const costLabel =
                        entry.approxCost !== "" && entry.approxCost != null && !Number.isNaN(Number(entry.approxCost))
                          ? `$${Number(entry.approxCost).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
                          : "—";
                      const qtyLabel = entry.quantity !== "" && entry.quantity != null ? String(entry.quantity) : "—";
                      const linkLabel = productLinkDisplayLabel(entry.productLink);
                      const openProductLink = () => {
                        const url = normalizeProductLinkUrl(entry.productLink);
                        if (!url) return;
                        Linking.openURL(url).catch(() => Alert.alert("Error", "Could not open product link."));
                      };
                      const isLast = index === publicGifts.length - 1;
                      return (
                        <View
                          key={entry.profile_gift_uid || index}
                          style={[
                            styles.giftTableRow,
                            index % 2 === 1 && styles.giftTableRowAlt,
                            darkMode && index % 2 === 1 && styles.darkGiftTableRowAlt,
                            isLast && styles.giftTableRowLast,
                          ]}
                        >
                          <Text style={[styles.giftTableCell, styles.giftColTitle, darkMode && styles.darkGiftTableCell]} numberOfLines={1} ellipsizeMode='tail'>
                            {entry.name || "—"}
                          </Text>
                          <Text style={[styles.giftTableCell, styles.giftColCost, darkMode && styles.darkGiftTableCell]} numberOfLines={1} ellipsizeMode='tail'>
                            {costLabel}
                          </Text>
                          <Text style={[styles.giftTableCell, styles.giftColQty, darkMode && styles.darkGiftTableCell]} numberOfLines={1} ellipsizeMode='tail'>
                            {qtyLabel}
                          </Text>
                          <View style={styles.giftColLink}>
                            {linkLabel ? (
                              <TouchableOpacity onPress={openProductLink} activeOpacity={0.7} hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}>
                                <Text style={[styles.giftTableCell, styles.giftLinkText]} numberOfLines={1} ellipsizeMode='tail'>
                                  {linkLabel}
                                </Text>
                              </TouchableOpacity>
                            ) : (
                              <Text style={[styles.giftTableCell, darkMode && styles.darkGiftTableCell]} numberOfLines={1}>
                                —
                              </Text>
                            )}
                          </View>
                          <Text style={[styles.giftTableCell, styles.giftColNote, darkMode && styles.darkGiftTableCell]} numberOfLines={1} ellipsizeMode='tail'>
                            {entry.description ? String(entry.description) : "—"}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                );
              })()}
            </ExperienceOverviewCard>
          )}

          {/* Needs tab — seeking */}
          {/* Only show Seeking section if there are public wishes, or if viewing own profile */}
          {/*{(isCurrentUserProfile || (user.wishes && user.wishes.filter((wish) => wish.isPublic).length > 0)) && ( */}
          {profileTab === "needs" && (user.wishesIsPublic || isCurrentUserProfile) && (
            <ExperienceOverviewCard
              title='Seeking'
              icon='locate'
              iconColor={SL.orange}
              iconBg={SL.orangeSoft}
              expanded={showSeeking}
              onToggle={() => setShowSeeking(!showSeeking)}
              onAdd={isCurrentUserProfile ? openNewEditNeed : undefined}
              addLabel='Add Seeking'
              darkMode={darkMode}
              bare
            >
              {user.wishes &&
                user.wishes.filter((wish) => {
                  if (getSeekingModeratedState(wish) === MODERATED_ACKNOWLEDGED) return false;
                  if (isWishEnded(wish)) return false;
                  return isCurrentUserProfile ? wish.isPublic || isSeekingModeratedBlocked(wish) : wish.isPublic;
                }).length > 0 ? (
                  user.wishes
                    .filter((wish) => {
                      if (getSeekingModeratedState(wish) === MODERATED_ACKNOWLEDGED) return false;
                      if (isWishEnded(wish)) return false;
                      return isCurrentUserProfile ? wish.isPublic || isSeekingModeratedBlocked(wish) : wish.isPublic;
                    })
                    .map((wish, index) => {
                      const wishImageUri = resolveProfileItemImageUri(wish.profile_wish_image, profileUID);
                      const wishUid = String(wish.profile_wish_uid || "").trim();
                      const wishKey = wishUid || String(index);
                      const seekingModeratedBlocked = isSeekingModeratedBlocked(wish);
                      const seekingTakenDown = getSeekingModeratedState(wish) === MODERATED_TAKEN_DOWN;

                      const findOfferersBtn =
                        isCurrentUserProfile && !seekingModeratedBlocked ? (
                          <TouchableOpacity
                            style={[styles.profileMatchButton, styles.profileMatchButtonInOwnerRow, darkMode && styles.darkProfileMatchButton]}
                            activeOpacity={0.75}
                            onPress={() =>
                              setFindOfferersSeeking({
                                title: sanitizeText(wish.helpNeeds) || sanitizeText(wish.profile_wish_title) || "",
                              })
                            }
                            accessibilityRole='button'
                            accessibilityLabel='Find people offering what you are seeking'
                          >
                            <Ionicons name='storefront-outline' size={14} color={darkMode ? "#e8d4ff" : "#5B2C8A"} style={{ marginRight: 5 }} />
                            <Text style={[styles.profileMatchButtonText, darkMode && styles.darkProfileMatchButtonText]}>Find offerers</Text>
                          </TouchableOpacity>
                        ) : null;

                      const openWishResponses = () => {
                        const wishDataForNavigation = {
                          wish_uid: wish.profile_wish_uid,
                          title: wish.helpNeeds,
                          description: wish.details,
                          bounty: wish.amount,
                          cost: wish.cost,
                          profile_wish_quantity: wish.profile_wish_quantity,
                          profile_wish_image: wish.profile_wish_image,
                          profile_wish_image_is_public: wish.profile_wish_image_is_public,
                          profile_wish_start: wish.profile_wish_start,
                          profile_wish_end: wish.profile_wish_end,
                          profile_wish_location: wish.profile_wish_location,
                          profile_wish_city: wish.profile_wish_city,
                          profile_wish_state: wish.profile_wish_state,
                          profile_wish_zip: wish.profile_wish_zip,
                          profile_wish_mode: wish.profile_wish_mode,
                          ...pickSeekingListingCommerceFields(wish),
                          profile_wish_updated_at: wish.profile_wish_updated_at ?? wish.updated_at,
                        };
                        const profileDataForNavigation = {
                          firstName: user.firstName,
                          lastName: user.lastName,
                          email: user.email,
                          phone: user.phoneNumber,
                          image: user.profileImage,
                          tagLine: user.tagLine,
                          city: user.city,
                          state: user.state,
                          emailIsPublic: user.emailIsPublic,
                          phoneIsPublic: user.phoneIsPublic,
                          imageIsPublic: user.imageIsPublic,
                          tagLineIsPublic: user.tagLineIsPublic,
                          locationIsPublic: user.locationIsPublic,
                        };
                        navigation.navigate("WishResponses", {
                          wishData: wishDataForNavigation,
                          profileData: profileDataForNavigation,
                          profile_uid: profileUID,
                          profileState: { profile_uid: profileUID, returnTo, searchState },
                        });
                      };

                      const responseCount = Number(wish.wish_responses) || 0;
                      const responsesStat =
                        isCurrentUserProfile && wish.wish_responses !== undefined ? (
                          <TouchableOpacity
                            style={styles.ownerResponseStat}
                            onPress={openWishResponses}
                            activeOpacity={0.7}
                            accessibilityRole='button'
                            accessibilityLabel={`${responseCount} seeking ${responseCount === 1 ? "response" : "responses"}`}
                          >
                            <Ionicons name='people-outline' size={14} color='#9C45F7' />
                            <Text style={[styles.ownerResponseStatValue, darkMode && styles.ownerResponseStatValueDark]}>{responseCount}</Text>
                            <Text style={styles.ownerResponseStatLabel}>{responseCount === 1 ? "response" : "responses"}</Text>
                          </TouchableOpacity>
                        ) : null;

                      const wishCardContent = (
                        <>
                          {isCurrentUserProfile && seekingModeratedBlocked ? <SeekingModerationBanner item={wish} darkMode={darkMode} /> : null}
                          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, marginBottom: 8 }}>
                            <ProfileSectionItemImage section='seeking' imageUri={wishImageUri} imageIsPublic={wish.profile_wish_image_is_public} size={56} darkMode={darkMode} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={[styles.inputText, darkMode && styles.darkInputText, { fontWeight: "500", marginBottom: 2 }]}>{wish.helpNeeds || ""}</Text>
                              {wish.details ? <Text style={[styles.inputText, darkMode && styles.darkInputText, { marginLeft: 0, color: "#666" }]}>{wish.details}</Text> : null}
                            </View>
                          </View>
                          <SeekingCardDetails
                            seeking={wish}
                            darkMode={darkMode}
                            metaTextStyle={[styles.inputText, styles.seekingMetaText, darkMode && styles.darkSeekingMetaText]}
                            softSurfaceColor={profileSoftSurface}
                            softLineColor={profileLineColor}
                          />
                        </>
                      );

                      const ownerNeedActions =
                        isCurrentUserProfile && wishUid ? (
                          <View style={[styles.offeringOwnerActions, darkMode && styles.offeringOwnerActionsDark]}>
                            <PostOwnerStats kind='seeking' uid={wishUid} ownerUid={profileUID} variant='inline' extras={responsesStat} />
                            <View style={styles.offeringOwnerActionsSpacer} />
                            {findOfferersBtn}
                            {canSeekingBeEdited(wish) ? (
                              <>
                                <TouchableOpacity
                                  onPress={() => openEditNeed(wishUid)}
                                  style={[styles.offeringOwnerActionButton, styles.offeringOwnerEditButton, darkMode && styles.offeringOwnerEditButtonDark]}
                                  activeOpacity={0.8}
                                  accessibilityRole='button'
                                  accessibilityLabel='Edit seeking'
                                >
                                  <ProfileItemEditIcon size={18} tintColor={darkMode ? "#f0c0c0" : "#9e4545"} />
                                </TouchableOpacity>
                                <TouchableOpacity
                                  onPress={() => deleteNeedFromProfile(wishUid, wish.helpNeeds || wish.profile_wish_title)}
                                  style={[styles.offeringOwnerActionButton, styles.offeringOwnerDeleteButton, darkMode && styles.offeringOwnerDeleteButtonDark]}
                                  activeOpacity={0.8}
                                  accessibilityRole='button'
                                  accessibilityLabel='Delete seeking'
                                >
                                  <Ionicons name='trash-outline' size={16} color={darkMode ? "#f87171" : "#dc2626"} />
                                </TouchableOpacity>
                              </>
                            ) : null}
                          </View>
                        ) : null;

                      // White cards on the page background (2 layers), same as Capabilities.
                      const cardShellStyle = [
                        styles.capabilityItemCard,
                        styles.capabilityItemCardOnPage,
                        darkMode && styles.capabilityItemCardDark,
                        seekingTakenDown && (darkMode ? styles.darkTakenDownOfferingCard : styles.takenDownOfferingCard),
                      ];
                      const visibleWishCount = user.wishes.filter((item) => {
                        if (getSeekingModeratedState(item) === MODERATED_ACKNOWLEDGED) return false;
                        if (isWishEnded(item)) return false;
                        return isCurrentUserProfile ? item.isPublic || isSeekingModeratedBlocked(item) : item.isPublic;
                      }).length;
                      const reorderControls =
                        isCurrentUserProfile && visibleWishCount > 1 ? (
                          <ReorderArrows index={index} count={visibleWishCount} onMove={moveNeedOnProfile} darkMode={darkMode} />
                        ) : null;
                      const wrapSeekingCard = (card) => (
                        <View key={wishKey} style={index > 0 ? styles.capabilityItemCardSpacing : null}>
                          {reorderControls}
                          {card}
                        </View>
                      );

                      const openWishDetail = () => {
                        const wishData = {
                          wish_uid: wish.profile_wish_uid,
                          title: wish.helpNeeds,
                          description: wish.details,
                          bounty: wish.amount,
                          cost: wish.cost,
                          profile_wish_quantity: wish.profile_wish_quantity,
                          profile_wish_image: wish.profile_wish_image,
                          profile_wish_image_is_public: wish.profile_wish_image_is_public,
                          profile_wish_start: wish.profile_wish_start,
                          profile_wish_end: wish.profile_wish_end,
                          profile_wish_location: wish.profile_wish_location,
                          profile_wish_city: wish.profile_wish_city,
                          profile_wish_state: wish.profile_wish_state,
                          profile_wish_zip: wish.profile_wish_zip,
                          profile_wish_mode: wish.profile_wish_mode,
                          ...pickSeekingListingCommerceFields(wish),
                          profile_wish_updated_at: wish.profile_wish_updated_at ?? wish.updated_at,
                          moderation: wish.moderation,
                          profile_wish_moderated: wish.profile_wish_moderated,
                        };
                        const profileData = {
                          firstName: user.firstName,
                          lastName: user.lastName,
                          email: user.email,
                          phone: user.phoneNumber,
                          image: user.profileImage,
                          tagLine: user.tagLine,
                          city: user.city,
                          state: user.state,
                          emailIsPublic: user.emailIsPublic,
                          phoneIsPublic: user.phoneIsPublic,
                          imageIsPublic: user.imageIsPublic,
                          tagLineIsPublic: user.tagLineIsPublic,
                          locationIsPublic: user.locationIsPublic,
                        };
                        navigation.navigate("WishDetail", {
                          wishData,
                          profileData,
                          profile_uid: profileUID,
                          returnTo: "Profile",
                          profileState: { profile_uid: profileUID, returnTo, searchState },
                        });
                      };

                      const messageAboutSeekingBtn =
                        routeProfileUID && !isCurrentUserProfile && !seekingModeratedBlocked ? (
                          <View style={styles.offeringActionRow}>
                            <View style={styles.offeringActionButtons}>
                              <TouchableOpacity
                                style={[styles.contextChatButton, styles.contextChatButtonInRow, darkMode && styles.darkContextChatButton]}
                                activeOpacity={0.8}
                                onPress={() => {
                                  const seekingLabel = sanitizeText(wish.helpNeeds) || "Seeking";
                                  navigation.navigate("Chat", {
                                    other_uid: routeProfileUID || profileUID,
                                    other_name: `${user.firstName} ${user.lastName}`.trim() || (user.emailIsPublic ? String(user.email || "").trim() : "") || "Chat",
                                    other_image: user.profileImage && user.imageIsPublic ? user.profileImage : null,
                                    reply_context: buildSeekingReplyContext({
                                      label: `Need: ${seekingLabel}`,
                                      profileWishUid: wish.profile_wish_uid,
                                      draftText: `Hi! About "${seekingLabel}": `,
                                    }),
                                  });
                                }}
                                accessibilityRole='button'
                                accessibilityLabel='Message about this need'
                              >
                                <Ionicons name='chatbubble-ellipses-outline' size={14} color='#fff' style={{ marginRight: 6 }} />
                                <Text style={styles.contextChatButtonText}>Message</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.contextChatButton, styles.contextChatButtonInRow, styles.helpSeekingButton, darkMode && styles.darkHelpSeekingButton]}
                                activeOpacity={0.8}
                                onPress={() =>
                                  setHelpModalSeeking({
                                    uid: wish.profile_wish_uid,
                                    title: sanitizeText(wish.helpNeeds) || "Seeking",
                                  })
                                }
                                accessibilityRole='button'
                                accessibilityLabel='I can help with this need'
                              >
                                <Ionicons name='hand-left-outline' size={14} color='#fff' style={{ marginRight: 6 }} />
                                <Text style={styles.contextChatButtonText}>I can help</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.contextChatButton, styles.contextChatButtonInRow, styles.referSeekingButton, darkMode && styles.darkReferSeekingButton]}
                                activeOpacity={0.8}
                                onPress={() =>
                                  setReferModalSeeking({
                                    uid: wish.profile_wish_uid,
                                    title: sanitizeText(wish.helpNeeds) || "Seeking",
                                  })
                                }
                                accessibilityRole='button'
                                accessibilityLabel='Refer someone for this need'
                              >
                                <Ionicons name='people-outline' size={14} color='#fff' style={{ marginRight: 6 }} />
                                <Text style={styles.contextChatButtonText}>Refer Someone</Text>
                              </TouchableOpacity>
                            </View>
                            <TouchableOpacity
                              style={styles.offeringFlagButton}
                              onPress={() =>
                                setFlagModalSeeking({
                                  uid: wish.profile_wish_uid,
                                  title: sanitizeText(wish.helpNeeds) || "Seeking",
                                })
                              }
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                              accessibilityLabel='Report seeking'
                            >
                              <Ionicons name='flag-outline' size={20} color={darkMode ? "#ff8a80" : "#B71C1C"} />
                            </TouchableOpacity>
                          </View>
                        ) : null;

                      if (routeProfileUID && !isCurrentUserProfile) {
                        return wrapSeekingCard(
                          <View style={cardShellStyle}>
                            <TouchableOpacity activeOpacity={0.7} onPress={openWishDetail}>
                              <View>{wishCardContent}</View>
                            </TouchableOpacity>
                            {messageAboutSeekingBtn}
                          </View>
                        );
                      }

                      if (isCurrentUserProfile && seekingTakenDown) {
                        return wrapSeekingCard(
                          <TouchableOpacity
                            style={cardShellStyle}
                            onPress={openWishDetail}
                            activeOpacity={0.75}
                            accessibilityRole='button'
                            accessibilityLabel='View taken-down seeking post details'
                          >
                            {wishCardContent}
                          </TouchableOpacity>
                        );
                      }

                      return wrapSeekingCard(
                        <View style={cardShellStyle}>
                          {wishCardContent}
                          {ownerNeedActions}
                        </View>
                      );
                    })
                ) : (
                  <ProfileSectionEmpty darkMode={darkMode}>{isCurrentUserProfile ? "Add needs with +." : "Nothing listed."}</ProfileSectionEmpty>
                )}
            </ExperienceOverviewCard>
          )}

          {/* Experience — Overview card, with job photos */}
          {profileTab === "experience" && (user.experienceIsPublic || isCurrentUserProfile) && (
            <ExperienceOverviewCard
              title='Experience'
              icon='briefcase'
              iconColor={SL.green}
              iconBg={SL.greenSoft}
              expanded={showExperience}
              onToggle={() => setShowExperience(!showExperience)}
              onAdd={isCurrentUserProfile ? openNewEditExperience : undefined}
              addLabel='Add Experience'
              darkMode={darkMode}
            >
              {user.experience && user.experience.filter((exp) => exp.isPublic).length > 0 ? (
                user.experience
                  .filter((exp) => exp.isPublic)
                  .map((exp, index) => {
                    const experienceUid = String(exp.profile_experience_uid || "").trim();
                    const expImageUri = resolveProfileItemImageUri(exp.profile_experience_image, profileUID);
                    const cardShellStyle = [
                      styles.capabilityItemCard,
                      darkMode && styles.capabilityItemCardDark,
                      !darkMode && capabilityCardSurface ? { backgroundColor: capabilityCardSurface } : null,
                      index > 0 && styles.capabilityItemCardSpacing,
                    ];
                    return (
                      <View key={experienceUid || index} style={cardShellStyle}>
                        <View style={styles.expOverviewItemHead}>
                          <ProfileSectionItemImage section='experience' imageUri={expImageUri} imageIsPublic={exp.profile_experience_image_is_public} size={56} darkMode={darkMode} />
                          <View style={{ flex: 1, minWidth: 0 }}>
                            {exp.title ? <Text style={[styles.expOverviewStrong, darkMode && styles.expOverviewStrongDark]}>{exp.title}</Text> : null}
                            {exp.company ? <Text style={[styles.expOverviewStrong, darkMode && styles.expOverviewStrongDark]}>{exp.company}</Text> : null}
                          </View>
                        </View>
                        {exp.description ? (
                          <Text style={[styles.expOverviewBodyText, darkMode && styles.expOverviewBodyTextDark, { marginTop: 8 }]}>{exp.description}</Text>
                        ) : null}
                        {exp.startDate || exp.endDate ? (
                          <Text style={[styles.expOverviewMeta, darkMode && styles.expOverviewMetaDark, { marginTop: 4 }]}>
                            {(exp.startDate || "") + (exp.startDate && exp.endDate ? " - " : "") + (exp.endDate || "")}
                          </Text>
                        ) : null}
                        {isCurrentUserProfile && experienceUid ? (
                          <View style={[styles.offeringOwnerActions, darkMode && styles.offeringOwnerActionsDark]}>
                            <View style={styles.offeringOwnerActionsSpacer} />
                            <TouchableOpacity
                              onPress={() => openEditExperience(experienceUid)}
                              style={[styles.offeringOwnerActionButton, styles.offeringOwnerEditButton, darkMode && styles.offeringOwnerEditButtonDark]}
                              activeOpacity={0.8}
                              accessibilityRole='button'
                              accessibilityLabel='Edit experience'
                            >
                              <ProfileItemEditIcon size={18} tintColor={darkMode ? "#f0c0c0" : "#9e4545"} />
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => deleteExperienceFromProfile(experienceUid, exp.title || exp.company)}
                              style={[styles.offeringOwnerActionButton, styles.offeringOwnerDeleteButton, darkMode && styles.offeringOwnerDeleteButtonDark]}
                              activeOpacity={0.8}
                              accessibilityRole='button'
                              accessibilityLabel='Delete experience'
                            >
                              <Ionicons name='trash-outline' size={16} color={darkMode ? "#f87171" : "#dc2626"} />
                            </TouchableOpacity>
                          </View>
                        ) : null}
                      </View>
                    );
                  })
              ) : (
                <ProfileSectionEmpty darkMode={darkMode}>{isCurrentUserProfile ? "Add experience with +." : "No experience yet."}</ProfileSectionEmpty>
              )}
            </ExperienceOverviewCard>
          )}

          {/* Education — Overview card, with school photos */}
          {profileTab === "experience" && (user.educationIsPublic || isCurrentUserProfile) && (
            <ExperienceOverviewCard
              title='Education'
              icon='school'
              iconColor={SL.orange}
              iconBg={SL.orangeSoft}
              expanded={showEducation}
              onToggle={() => setShowEducation(!showEducation)}
              onAdd={isCurrentUserProfile ? openNewEditEducation : undefined}
              addLabel='Add Education'
              darkMode={darkMode}
            >
              {user.education && user.education.filter((edu) => edu.isPublic).length > 0 ? (
                user.education
                  .filter((edu) => edu.isPublic)
                  .map((edu, index) => {
                    const educationUid = String(edu.profile_education_uid || "").trim();
                    const eduImageUri = resolveProfileItemImageUri(edu.profile_education_image, profileUID);
                    const cardShellStyle = [
                      styles.capabilityItemCard,
                      darkMode && styles.capabilityItemCardDark,
                      !darkMode && capabilityCardSurface ? { backgroundColor: capabilityCardSurface } : null,
                      index > 0 && styles.capabilityItemCardSpacing,
                    ];
                    return (
                      <View key={educationUid || index} style={cardShellStyle}>
                        <View style={styles.expOverviewItemHead}>
                          <ProfileSectionItemImage section='education' imageUri={eduImageUri} imageIsPublic={edu.profile_education_image_is_public} size={56} darkMode={darkMode} />
                          <View style={{ flex: 1, minWidth: 0 }}>
                            {edu.degree ? <Text style={[styles.expOverviewStrong, darkMode && styles.expOverviewStrongDark]}>{edu.degree}</Text> : null}
                            {edu.school ? <Text style={[styles.expOverviewStrong, darkMode && styles.expOverviewStrongDark]}>{edu.school}</Text> : null}
                          </View>
                        </View>
                        {edu.startDate || edu.endDate ? (
                          <Text style={[styles.expOverviewMeta, darkMode && styles.expOverviewMetaDark, { marginTop: 8 }]}>
                            {(edu.startDate || "") + (edu.startDate && edu.endDate ? "  to  " : "") + (edu.endDate || "")}
                          </Text>
                        ) : null}
                        {isCurrentUserProfile && educationUid ? (
                          <View style={[styles.offeringOwnerActions, darkMode && styles.offeringOwnerActionsDark]}>
                            <View style={styles.offeringOwnerActionsSpacer} />
                            <TouchableOpacity
                              onPress={() => openEditEducation(educationUid)}
                              style={[styles.offeringOwnerActionButton, styles.offeringOwnerEditButton, darkMode && styles.offeringOwnerEditButtonDark]}
                              activeOpacity={0.8}
                              accessibilityRole='button'
                              accessibilityLabel='Edit education'
                            >
                              <ProfileItemEditIcon size={18} tintColor={darkMode ? "#f0c0c0" : "#9e4545"} />
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => deleteEducationFromProfile(educationUid, edu.degree || edu.school)}
                              style={[styles.offeringOwnerActionButton, styles.offeringOwnerDeleteButton, darkMode && styles.offeringOwnerDeleteButtonDark]}
                              activeOpacity={0.8}
                              accessibilityRole='button'
                              accessibilityLabel='Delete education'
                            >
                              <Ionicons name='trash-outline' size={16} color={darkMode ? "#f87171" : "#dc2626"} />
                            </TouchableOpacity>
                          </View>
                        ) : null}
                      </View>
                    );
                  })
              ) : (
                <ProfileSectionEmpty darkMode={darkMode}>{isCurrentUserProfile ? "Add education with +." : "No education yet."}</ProfileSectionEmpty>
              )}
            </ExperienceOverviewCard>
          )}

          {/* Events tab — current hosted/registered + past sections */}
          {profileTab === "events" && profileEventsLoading ? (
            <ActivityIndicator color={EVENT_ACCENT} style={{ marginVertical: 16 }} />
          ) : null}
          {profileTab === "events" && profileEventsError ? (
            <View style={[styles.expOverviewCard, darkMode && styles.expOverviewCardDark, { gap: 8 }]}>
              <Text style={[styles.expOverviewBodyText, darkMode && styles.expOverviewBodyTextDark]}>{profileEventsError}</Text>
              <TouchableOpacity onPress={() => loadProfileEvents()} activeOpacity={0.7}>
                <Text style={{ color: EVENT_ACCENT, fontWeight: "600" }}>Try again</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {profileTab === "events" && !profileEventsLoading && !profileEventsError
            ? (() => {
                const hosted = splitProfileEventsCurrentAndPast(profileEventsCreated);
                const registered = splitProfileEventsCurrentAndPast(profileEventsRegistered);

                const renderEventCard = (event, index, keyPrefix, { isPast = false, variant = "hosted" } = {}) => {
                  const when = formatDateTimeCompactForDisplay(event.event_start);
                  const end = event.event_end ? formatDateTimeCompactForDisplay(event.event_end) : "";
                  const whenLine = when ? `${when}${end ? ` – ${end}` : ""}` : "";
                  const status = event.event_my_status === "waitlisted" ? "Waitlisted" : "Registered";
                  const hostName = [event.host_first_name, event.host_last_name].filter(Boolean).join(" ");
                  const statusLine = variant === "registered" ? `${status}${hostName ? ` · Hosted by ${hostName}` : ""}` : "";
                  const muted = isPast ? (darkMode ? "#888" : "#8a8a8a") : null;
                  const placeholderIcon = variant === "registered" ? "ticket-outline" : "calendar-outline";
                  const cardShellStyle = [
                    styles.capabilityItemCard,
                    darkMode && styles.capabilityItemCardDark,
                    !darkMode && !isPast && capabilityCardSurface ? { backgroundColor: capabilityCardSurface } : null,
                    index > 0 && styles.capabilityItemCardSpacing,
                    isPast && styles.pastEventCard,
                    isPast && darkMode && styles.darkPastEventCard,
                    isPast && styles.expOverviewFlaggedItem,
                  ];
                  return (
                    <TouchableOpacity
                      key={event.event_uid || `${keyPrefix}-${index}`}
                      style={cardShellStyle}
                      activeOpacity={0.7}
                      onPress={() => navigation.navigate("EventDetail", { event_uid: event.event_uid, event })}
                      accessibilityRole='button'
                      accessibilityLabel={event.event_title || "Event"}
                    >
                      <View style={styles.expOverviewItemHead}>
                        {event.event_image ? (
                          <Image source={{ uri: event.event_image }} style={[styles.eventThumb, isPast && styles.pastEventThumb]} />
                        ) : (
                          <View style={[styles.eventThumbPlaceholder, darkMode && styles.eventThumbPlaceholderDark]}>
                            <Ionicons name={placeholderIcon} size={24} color={muted || EVENT_ACCENT} />
                          </View>
                        )}
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={[styles.expOverviewStrong, darkMode && styles.expOverviewStrongDark, muted && { color: muted }]} numberOfLines={2}>
                            {sanitizeText(event.event_title) || "Untitled event"}
                          </Text>
                          {event.event_location && variant === "hosted" ? (
                            <Text style={[styles.expOverviewBodyText, darkMode && styles.expOverviewBodyTextDark, { marginTop: 4 }, muted && { color: muted }]} numberOfLines={1}>
                              {sanitizeText(event.event_location)}
                            </Text>
                          ) : null}
                          {statusLine ? (
                            <Text style={[styles.expOverviewBodyText, darkMode && styles.expOverviewBodyTextDark, { marginTop: 4 }, muted && { color: muted }]} numberOfLines={1}>
                              {statusLine}
                            </Text>
                          ) : null}
                        </View>
                        <Ionicons name='chevron-forward' size={18} color={muted || (darkMode ? "#888" : "#999")} />
                      </View>
                      {whenLine ? (
                        <View
                          style={[
                            styles.eventMetaPill,
                            darkMode && styles.eventMetaPillDark,
                            !darkMode && capabilitySoftSurface ? { backgroundColor: capabilitySoftSurface } : null,
                            profileLineColor ? { borderColor: profileLineColor } : null,
                          ]}
                        >
                          <Ionicons name='time-outline' size={14} color={muted || EVENT_ACCENT} />
                          <Text style={[styles.expOverviewMeta, darkMode && styles.expOverviewMetaDark, muted && { color: muted }]} numberOfLines={1}>
                            {whenLine}
                          </Text>
                        </View>
                      ) : null}
                    </TouchableOpacity>
                  );
                };

                const emptyText = (msg) => <ProfileSectionEmpty darkMode={darkMode}>{msg}</ProfileSectionEmpty>;

                return (
                  <>
                    <ExperienceOverviewCard
                      title={isCurrentUserProfile ? "My Events" : "Hosting"}
                      icon='calendar'
                      iconColor='#C2185B'
                      iconBg='#FCE4EC'
                      expanded={showEventsCreated}
                      onToggle={() => setShowEventsCreated(!showEventsCreated)}
                      onAdd={isCurrentUserProfile ? () => openEditProfile("events") : undefined}
                      addLabel='Edit Events'
                      darkMode={darkMode}
                    >
                      {hosted.current.length > 0
                        ? hosted.current.map((event, index) => renderEventCard(event, index, "created", { variant: "hosted" }))
                        : emptyText(isCurrentUserProfile ? "Add events in Edit Profile." : "No upcoming hosted events")}
                    </ExperienceOverviewCard>

                    {isCurrentUserProfile ? (
                      <ExperienceOverviewCard
                        title='Registered'
                        icon='ticket'
                        iconColor='#C2185B'
                        iconBg='#FCE4EC'
                        expanded={showEventsRegistered}
                        onToggle={() => setShowEventsRegistered(!showEventsRegistered)}
                        onAdd={() => openEditProfile("events")}
                        addLabel='Edit Events'
                        darkMode={darkMode}
                      >
                        {registered.current.length > 0
                          ? registered.current.map((event, index) => renderEventCard(event, index, "registered", { variant: "registered" }))
                          : emptyText("No upcoming registered events")}
                      </ExperienceOverviewCard>
                    ) : null}

                    <ExperienceOverviewCard
                      title={isCurrentUserProfile ? "My Past Events" : "Past Events"}
                      icon='time'
                      iconColor='#C2185B'
                      iconBg='#FCE4EC'
                      expanded={showEventsCreatedPast}
                      onToggle={() => setShowEventsCreatedPast(!showEventsCreatedPast)}
                      onAdd={isCurrentUserProfile ? () => openEditProfile("events") : undefined}
                      addLabel='Edit Events'
                      darkMode={darkMode}
                    >
                      {hosted.past.length > 0
                        ? hosted.past.map((event, index) => renderEventCard(event, index, "created-past", { isPast: true, variant: "hosted" }))
                        : emptyText("No past hosted events")}
                    </ExperienceOverviewCard>

                    {isCurrentUserProfile ? (
                      <ExperienceOverviewCard
                        title='Past Event Registrations'
                        icon='ticket'
                        iconColor='#C2185B'
                        iconBg='#FCE4EC'
                        expanded={showEventsRegisteredPast}
                        onToggle={() => setShowEventsRegisteredPast(!showEventsRegisteredPast)}
                        onAdd={() => openEditProfile("events")}
                        addLabel='Edit Events'
                        darkMode={darkMode}
                      >
                        {registered.past.length > 0
                          ? registered.past.map((event, index) => renderEventCard(event, index, "registered-past", { isPast: true, variant: "registered" }))
                          : emptyText("No past registrations")}
                      </ExperienceOverviewCard>
                    ) : null}
                  </>
                );
              })()
            : null}

          {/* Only show Businesses section if there are businesses, or if viewing own profile */}
          {/*{(isCurrentUserProfile || (businessesData && businessesData.length > 0)) && ( */}

          {profileTab === "businesses" && user.businessIsPublic && (
            <ExperienceOverviewCard
              title='Businesses'
              icon='business'
              iconColor={SL.blue}
              iconBg={SL.blueSoft}
              expanded={showBusiness}
              onToggle={() => setShowBusiness(!showBusiness)}
              onAdd={isCurrentUserProfile ? () => openEditProfile("businesses") : undefined}
              addLabel='Edit businesses'
              darkMode={darkMode}
            >
              {(() => {
                  const businessesToShow = Array.isArray(businessesData)
                    ? businessesData.filter((b) => {
                        if (getBusinessModeratedState(b) === BUSINESS_MODERATED_ACKNOWLEDGED) return false;
                        return isCurrentUserProfile ? b.individualIsPublic === true || isBusinessModeratedBlocked(b) : b.individualIsPublic === true;
                      })
                    : [];
                  return businessesToShow.length > 0 ? (
                    businessesToShow.map((business, index) => {
                      const businessModeratedBlocked = isCurrentUserProfile && isBusinessModeratedBlocked(business);
                      const businessTakenDown = getBusinessModeratedState(business) === MODERATED_TAKEN_DOWN;
                      const businessUid = business.business_uid || business.profile_business_uid;
                      const cardShellStyle = [
                        styles.capabilityItemCard,
                        darkMode && styles.capabilityItemCardDark,
                        !darkMode && capabilityCardSurface ? { backgroundColor: capabilityCardSurface } : null,
                        index > 0 && styles.capabilityItemCardSpacing,
                        businessTakenDown && (darkMode ? styles.darkTakenDownOfferingCard : styles.takenDownOfferingCard),
                        businessTakenDown && styles.expOverviewFlaggedItem,
                      ];
                      return (
                        <View key={`biz-${business.profile_business_uid || business.business_uid || "unknown"}-${index}`} style={cardShellStyle}>
                          {businessModeratedBlocked ? <BusinessModerationBanner item={business} darkMode={darkMode} /> : null}
                          <TouchableOpacity
                            onPress={() => {
                              if (businessUid) {
                                navigation.navigate("BusinessProfile", { business_uid: businessUid });
                              }
                            }}
                            activeOpacity={0.7}
                            accessibilityRole='button'
                            accessibilityLabel={`Open ${sanitizeText(business.business_name) || "business"} profile`}
                          >
                            <MiniCard business={mapBusinessToMiniCard(business)} embedded avatarSize={56} />
                          </TouchableOpacity>
                          {business.role ? (
                            <View
                              style={[
                                styles.businessRolePill,
                                darkMode && styles.businessRolePillDark,
                                !darkMode && capabilitySoftSurface ? { backgroundColor: capabilitySoftSurface } : null,
                                profileLineColor ? { borderColor: profileLineColor } : null,
                              ]}
                            >
                              <Text style={[styles.expOverviewMeta, darkMode && styles.expOverviewMetaDark]}>Role: {sanitizeText(business.role)}</Text>
                            </View>
                          ) : null}
                          {routeProfileUID && !isCurrentUserProfile && businessUid ? (
                            <TouchableOpacity
                              style={[styles.contextChatButton, darkMode && styles.darkContextChatButton, { marginTop: 10 }]}
                              activeOpacity={0.8}
                              onPress={() =>
                                navigation.navigate("Chat", {
                                  other_uid: businessUid,
                                  other_name: business.business_name || "Business",
                                  other_image: business.business_profile_img || null,
                                  reply_context: {
                                    label: `Business: ${sanitizeText(business.business_name || "Business")}`,
                                  },
                                })
                              }
                            >
                              <Ionicons name='chatbubble-ellipses-outline' size={14} color='#fff' style={{ marginRight: 6 }} />
                              <Text style={styles.contextChatButtonText}>Message this business</Text>
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      );
                    })
                  ) : (
                    <ProfileSectionEmpty darkMode={darkMode}>{isCurrentUserProfile ? "Add businesses in Edit Profile." : "No businesses yet."}</ProfileSectionEmpty>
                  );
                })()}
            </ExperienceOverviewCard>
          )}

          {/* Reviews — collapsible section */}
          {profileTab === "reviews" ? (
            <>
              {/* Review search overlay modal */}
              <Modal
                visible={reviewSearchVisible}
                transparent
                animationType='fade'
                onRequestClose={() => {
                  setReviewSearchVisible(false);
                  setPlaceSuggestions([]);
                }}
              >
                <TouchableWithoutFeedback
                  onPress={() => {
                    setReviewSearchVisible(false);
                    setPlaceSuggestions([]);
                  }}
                >
                  <View style={profileStyles.overlayBackdrop} />
                </TouchableWithoutFeedback>
                <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={profileStyles.overlayContainer} pointerEvents='box-none'>
                  <View style={[profileStyles.overlayCard, darkMode && profileStyles.darkOverlayCard]}>
                    {/* Header */}
                    <View style={profileStyles.overlayHeader}>
                      <Text style={[profileStyles.overlayTitle, darkMode && { color: "#fff" }]}>Add a Review</Text>
                      <TouchableOpacity
                        onPress={() => {
                          setReviewSearchVisible(false);
                          setPlaceSuggestions([]);
                        }}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Ionicons name='close' size={22} color={darkMode ? "#fff" : "#333"} />
                      </TouchableOpacity>
                    </View>
                    {/* Search row — matches SearchScreen layout */}
                    <View style={profileStyles.overlaySearchRow}>
                      <TextInput
                        style={[profileStyles.inlineSearchInput, darkMode && profileStyles.darkInlineSearchInput]}
                        placeholder='What are you looking for?'
                        placeholderTextColor={darkMode ? "#cccccc" : "#666"}
                        value={reviewSearchQuery}
                        onChangeText={setReviewSearchQuery}
                        onSubmitEditing={() => searchBusinessesForReview(reviewSearchQuery)}
                        returnKeyType='search'
                        autoCapitalize='none'
                        autoCorrect={false}
                        autoFocus={true}
                      />
                      <TouchableOpacity
                        style={[profileStyles.inlineSearchBtn, darkMode && profileStyles.darkInlineSearchBtn]}
                        onPress={() => searchBusinessesForReview(reviewSearchQuery)}
                        disabled={reviewSearchLoading}
                      >
                        {reviewSearchLoading ? <ActivityIndicator size='small' color={darkMode ? "#fff" : "#000"} /> : <Ionicons name='search' size={22} color={darkMode ? "#ffffff" : "#000000"} />}
                      </TouchableOpacity>
                    </View>
                    {/* Results — identical to SearchScreen renderResultItem */}
                    <FlatList
                      data={reviewSearchResults}
                      keyExtractor={(item) => item.id}
                      keyboardShouldPersistTaps='handled'
                      style={{ maxHeight: 340 }}
                      renderItem={({ item }) => (
                        <TouchableOpacity
                          style={[profileStyles.inlineResultCard, darkMode && profileStyles.darkInlineResultCard]}
                          onPress={() => {
                            setReviewSearchVisible(false);
                            navigation.navigate("ReviewBusiness", { business_uid: item.id, business_name: item.company });
                          }}
                          activeOpacity={0.7}
                        >
                          {/* Left: image + name/tagline — same as SearchScreen resultContent */}
                          <View style={profileStyles.resultContent}>
                            <View style={{ flexDirection: "row", alignItems: "center" }}>
                              <Image
                                source={item.business_profile_img ? { uri: encodeURI(item.business_profile_img.trim()) } : require("../assets/profile.png")}
                                style={{ width: 40, height: 40, borderRadius: 20, marginRight: 10 }}
                                defaultSource={require("../assets/profile.png")}
                              />
                              <View style={{ flex: 1 }}>
                                <Text style={[profileStyles.companyName, darkMode && profileStyles.darkCompanyName]} numberOfLines={1}>
                                  {item.company ? String(item.company).trim() : ""}
                                </Text>
                                {(() => {
                                  const tagLine = item.business_tag_line ? String(item.business_tag_line).trim() : "";
                                  if (tagLine && tagLine !== "." && tagLine.length > 0) {
                                    return (
                                      <Text style={[profileStyles.businessTagLine, darkMode && profileStyles.darkBusinessTagLine]} numberOfLines={1}>
                                        {tagLine}
                                      </Text>
                                    );
                                  }
                                  return null;
                                })()}
                              </View>
                            </View>
                          </View>
                          {/* Right: Rating | Bounty | Level — same as SearchScreen businessResultActions */}
                          <View style={profileStyles.businessResultActions}>
                            <View style={profileStyles.businessTableRatingCol}>
                              {Number.isFinite(item.rating) ? (
                                <View style={profileStyles.ratingContainer}>
                                  <Ionicons name='star' size={16} color='#FFCD3C' />
                                  <Text style={[profileStyles.ratingText, darkMode && profileStyles.darkRatingText]}>
                                    {item.rating.toFixed(1)}
                                    {item.ratingCount > 0 ? ` (${item.ratingCount})` : ""}
                                  </Text>
                                </View>
                              ) : (
                                <Text style={[profileStyles.metricPlaceholder, darkMode && profileStyles.darkMetricPlaceholder]}>—</Text>
                              )}
                            </View>
                            <View style={profileStyles.businessTableBountyCol}>
                              {item.max_bounty != null ? <Text style={[profileStyles.bountyEmojiIcon, profileStyles.bountyEmojiIconCompact]}>💰</Text> : <NoBountyIcon darkMode={darkMode} />}
                            </View>
                            <View style={profileStyles.businessTableLevelCol}>
                              <View style={profileStyles.levelButton}>
                                <View style={{ position: "relative" }}>
                                  <Image source={require("../assets/connect.png")} style={{ width: 22, height: 22, tintColor: darkMode ? "#ffffff" : "#000000" }} />
                                  {item.connection_degree != null && (
                                    <View style={profileStyles.connectionBadge}>
                                      <Text style={profileStyles.connectionBadgeText}>{item.connection_degree}</Text>
                                    </View>
                                  )}
                                </View>
                              </View>
                            </View>
                          </View>
                        </TouchableOpacity>
                      )}
                      ListEmptyComponent={
                        reviewSearchDone && !reviewSearchLoading && reviewSearchResults.length === 0 && placeSuggestions.length === 0 ? (
                          <Text style={[profileStyles.inlineEmptyText, darkMode && { color: "#aaa" }]}>No results found for "{reviewSearchQuery}"</Text>
                        ) : null
                      }
                    />
                    {/* Google Places — always shown below DB results when search has been done */}
                    {reviewSearchDone && placeSuggestions.length > 0 && (
                      <>
                        <View style={profileStyles.placesSeparator}>
                          <View style={profileStyles.placesSeparatorLine} />
                          <Text style={[profileStyles.placesSeparatorLabel, darkMode && { color: "#aaa" }]}>Also on Google</Text>
                          <View style={profileStyles.placesSeparatorLine} />
                        </View>
                        <FlatList
                          data={placeSuggestions}
                          keyExtractor={(item) => item.place_id}
                          keyboardShouldPersistTaps='handled'
                          style={{ maxHeight: 260 }}
                          renderItem={({ item }) => (
                            <TouchableOpacity
                              style={[profileStyles.inlineResultCard, darkMode && profileStyles.darkInlineResultCard]}
                              onPress={() => handleGooglePlaceSelect(item)}
                              activeOpacity={0.7}
                            >
                              {/* Left: pin icon + name + address — same layout as DB card */}
                              <View style={profileStyles.resultContent}>
                                <View style={{ flexDirection: "row", alignItems: "center" }}>
                                  <View
                                    style={{
                                      width: 40,
                                      height: 40,
                                      borderRadius: 20,
                                      marginRight: 10,
                                      backgroundColor: darkMode ? "#404040" : "#f0f0f0",
                                      justifyContent: "center",
                                      alignItems: "center",
                                    }}
                                  >
                                    <Ionicons name='location-outline' size={22} color={darkMode ? "#aaa" : "#666"} />
                                  </View>
                                  <View style={{ flex: 1 }}>
                                    <Text style={[profileStyles.companyName, darkMode && profileStyles.darkCompanyName]} numberOfLines={1}>
                                      {item.structured_formatting?.main_text || item.description}
                                    </Text>
                                    {item.structured_formatting?.secondary_text ? (
                                      <Text style={[profileStyles.businessTagLine, darkMode && profileStyles.darkBusinessTagLine]} numberOfLines={1}>
                                        📍 {item.structured_formatting.secondary_text}
                                      </Text>
                                    ) : null}
                                  </View>
                                </View>
                              </View>
                              {/* Right: same 3-column layout as DB card */}
                              <View style={profileStyles.businessResultActions}>
                                <View style={profileStyles.businessTableRatingCol}>
                                  <Text style={[profileStyles.metricPlaceholder, darkMode && profileStyles.darkMetricPlaceholder, { fontSize: 10, textAlign: "center" }]}>No{"\n"}reviews</Text>
                                </View>
                                <View style={profileStyles.businessTableBountyCol}>
                                  <NoBountyIcon darkMode={darkMode} />
                                </View>
                                <View style={profileStyles.businessTableLevelCol}>
                                  <View style={profileStyles.levelButton}>
                                    <Image source={require("../assets/connect.png")} style={{ width: 22, height: 22, tintColor: darkMode ? "#ffffff" : "#000000" }} />
                                  </View>
                                </View>
                              </View>
                            </TouchableOpacity>
                          )}
                        />
                      </>
                    )}
                  </View>
                </KeyboardAvoidingView>
              </Modal>
              <ExperienceOverviewCard
                title='My Reviews'
                icon='star'
                iconColor={SL.blue}
                iconBg={SL.blueSoft}
                expanded={showReviews}
                onToggle={() => setShowReviews(!showReviews)}
                onAdd={
                  isCurrentUserProfile
                    ? () => {
                        setReviewSearchQuery("");
                        setReviewSearchResults([]);
                        setReviewSearchDone(false);
                        setReviewSearchVisible(true);
                      }
                    : undefined
                }
                addLabel='Add a business review'
                darkMode={darkMode}
              >
                {user.ratings && user.ratings.length > 0 ? (
                  user.ratings.map((review, index) => {
                    const starCount = Math.max(0, Math.min(5, Number(review.rating_star) || 0));
                    const locationLine = [review.business_city, review.business_state].filter(Boolean).join(", ");
                    const cardShellStyle = [
                      styles.capabilityItemCard,
                      darkMode && styles.capabilityItemCardDark,
                      !darkMode && capabilityCardSurface ? { backgroundColor: capabilityCardSurface } : null,
                      index > 0 && styles.capabilityItemCardSpacing,
                    ];
                    return (
                      <TouchableOpacity
                        key={review.rating_uid || index}
                        style={cardShellStyle}
                        onPress={() => navigation.navigate("BusinessProfile", { business_uid: review.rating_business_id })}
                        activeOpacity={0.7}
                        accessibilityRole='button'
                        accessibilityLabel={`Open review for ${review.business_name || "business"}`}
                      >
                        <View style={styles.reviewCardHeader}>
                          <Text style={[styles.expOverviewStrong, darkMode && styles.expOverviewStrongDark, { flex: 1, marginBottom: 0 }]} numberOfLines={2}>
                            {review.business_name || review.rating_business_id}
                          </Text>
                          {review.rating_receipt_date ? (
                            <Text style={[styles.expOverviewMeta, darkMode && styles.expOverviewMetaDark]}>{review.rating_receipt_date}</Text>
                          ) : null}
                        </View>
                        {review.business_phone_number ? (
                          <Text style={[styles.expOverviewBodyText, darkMode && styles.expOverviewBodyTextDark, { marginTop: 6 }]}>{review.business_phone_number}</Text>
                        ) : null}
                        {locationLine ? (
                          <Text style={[styles.expOverviewMeta, darkMode && styles.expOverviewMetaDark, { marginTop: 4 }]}>{locationLine}</Text>
                        ) : null}
                        <View
                          style={[
                            styles.reviewRatingPill,
                            darkMode && styles.reviewRatingPillDark,
                            !darkMode && capabilitySoftSurface ? { backgroundColor: capabilitySoftSurface } : null,
                            profileLineColor ? { borderColor: profileLineColor } : null,
                          ]}
                        >
                          <View style={styles.reviewStarsRow}>
                            {[1, 2, 3, 4, 5].map((n) => (
                              <Ionicons key={n} name={n <= starCount ? "star" : "star-outline"} size={14} color='#FFCD3C' />
                            ))}
                          </View>
                          <Text style={[styles.expOverviewMeta, darkMode && styles.expOverviewMetaDark]}>
                            {starCount}/5
                          </Text>
                        </View>
                        {review.rating_description ? (
                          <Text style={[styles.expOverviewBodyText, darkMode && styles.expOverviewBodyTextDark, { marginTop: 8 }]}>{review.rating_description}</Text>
                        ) : null}
                        <ReviewImageStrip review={review} darkMode={darkMode} />
                      </TouchableOpacity>
                    );
                  })
                ) : (
                  <ProfileSectionEmpty darkMode={darkMode}>{isCurrentUserProfile ? "Add reviews with +." : "No reviews yet."}</ProfileSectionEmpty>
                )}
              </ExperienceOverviewCard>
            </>
          ) : null}
        </ScrollView>

        {!isGuestViewer ? <BottomNavBar navigation={navigation} /> : null}
      </SafeAreaView>
      <FeedbackPopup visible={showFeedbackPopup} onClose={() => setShowFeedbackPopup(false)} pageName='Profile' instructions={profileFeedbackInstructions} questions={profileFeedbackQuestions} />
      <AddToCartDetailsModal
        show={offeringCartModalItem != null}
        setShow={(v) => {
          if (!v) setOfferingCartModalItem(null);
        }}
        expertiseData={offeringCartModalItem?.expertiseData}
        profileData={offeringCartModalItem?.profileData}
        onAddToCart={handleOfferingAddToCartConfirm}
        onCancel={() => setOfferingCartModalItem(null)}
      />
      <FlagOfferingModal visible={flagModalOffering != null} onClose={() => setFlagModalOffering(null)} targetUid={flagModalOffering?.uid} offeringTitle={flagModalOffering?.title} />
      <FlagSeekingModal visible={flagModalSeeking != null} onClose={() => setFlagModalSeeking(null)} targetUid={flagModalSeeking?.uid} seekingTitle={flagModalSeeking?.title} />
      <ReferSeekingModal
        visible={referModalSeeking != null}
        onClose={() => setReferModalSeeking(null)}
        wishUid={referModalSeeking?.uid}
        seekingTitle={referModalSeeking?.title}
      />
      <HelpSeekingModal
        visible={helpModalSeeking != null}
        onClose={() => setHelpModalSeeking(null)}
        wishUid={helpModalSeeking?.uid}
        seekingTitle={helpModalSeeking?.title}
      />
      <FindSeekersModal
        visible={findSeekersOffering != null}
        onClose={() => setFindSeekersOffering(null)}
        offeringTitle={findSeekersOffering?.title}
        excludeProfileUid={profileUID}
        navigation={navigation}
      />
      <FindOfferersModal
        visible={findOfferersSeeking != null}
        onClose={() => setFindOfferersSeeking(null)}
        seekingTitle={findOfferersSeeking?.title}
        excludeProfileUid={profileUID}
        navigation={navigation}
      />
      <FlagProfileModal
        visible={showFlagProfileModal}
        onClose={() => setShowFlagProfileModal(false)}
        targetUid={routeProfileUID || profileUID}
        profileName={`${user.firstName || ""} ${user.lastName || ""}`.trim()}
      />
      {/* Full-screen spinner while saving a Google Place business to DB */}
      {savingGooglePlace && (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", zIndex: 9999 }}>
          <View style={{ backgroundColor: "#fff", borderRadius: 12, padding: 24, alignItems: "center", gap: 12 }}>
            <ActivityIndicator size='large' color='#9C45F7' />
            <Text style={{ fontSize: 14, color: "#333", fontWeight: "500" }}>Setting up business…</Text>
          </View>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  pageContainer: {
    flex: 1,
    backgroundColor: SL.pageBg,
    padding: 0,
    ...(Platform.OS === "web" && {
      position: "relative",
      zIndex: 1, // Lower z-index so dropdown can appear above
    }),
  },
  safeArea: { flex: 1, backgroundColor: SL.pageBg },
  scrollContainer: { flex: 1 },
  previewSection: {
    marginBottom: 12,
  },
  darkPreviewSection: {
    backgroundColor: "transparent",
  },
  shortBioBelowCard: {
    fontSize: 15,
    lineHeight: 22,
    color: "#444",
    marginTop: 12,
    paddingHorizontal: 4,
  },
  darkShortBioBelowCard: {
    color: "#ccc",
  },
  fieldContainer: {
    marginTop: 15,
    marginBottom: 0,
    backgroundColor: "#fff",
    // padding: 10,
  },
  label: {
    fontSize: 16,
    fontWeight: "bold",
    marginBottom: 5,
    paddingLeft: 10,
    paddingTop: 10,
  },
  inputContainer: {
    // borderWidth: 1,
    // borderColor: "#ccc",
    padding: 10,
    borderRadius: 5,
    backgroundColor: "#ffffff",
    marginBottom: 4,
  },
  inputText: { fontSize: 15, color: "#333", marginBottom: 4 },
  plainText: { fontSize: 15, color: "#333", marginBottom: 10 },
  editButton: {
    padding: 4,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
  },
  editIcon: { width: 20, height: 20 },
  dropdownWrapper: {
    zIndex: 10001,
    overflow: "visible", // IMPORTANT FOR WEB
  },
  addButton: {
    padding: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  dropdownMenu: {
    position: "absolute",
    top: 45,
    right: 0,
    width: 170,
    backgroundColor: "#fff",
    borderRadius: 8,
    paddingVertical: 6,
    boxShadow: "0px 2px 4px 0px rgba(0, 0, 0, 0.2)",
    ...(Platform.OS !== "web" && { elevation: 5 }),
    zIndex: 10002, // REQUIRED FOR WEB - must be above all content
    pointerEvents: "auto", // REQUIRED FOR WEB
    overflow: "visible", // Ensure all items are visible
  },
  darkDropdownMenu: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
    borderWidth: 1,
  },
  dropdownItem: {
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  dropdownItemText: {
    fontSize: 16,
    color: "#000",
  },
  darkDropdownItemText: {
    color: "#fff",
  },
  dropdownDivider: {
    height: 1,
    backgroundColor: "#ddd",
  },
  dropdownGroupLabel: {
    paddingTop: 8,
    paddingHorizontal: 12,
    fontSize: 12,
    fontWeight: "700",
    color: "#888",
    textTransform: "uppercase",
  },
  darkDropdownGroupLabel: {
    color: "#aaa",
  },
  darkDropdownDivider: {
    backgroundColor: "#404040",
  },
  dropdownOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9,
  },
  errorText: { fontSize: 18, color: "red", textAlign: "center", marginTop: 20 },
  cardContainer: {
    padding: 15,
    backgroundColor: "#fff",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#000",
    marginVertical: 5,
  },
  darkCardContainer: {
    backgroundColor: "#2d2d2d",
    borderColor: "#fff",
    borderWidth: 1,
  },
  profileHeaderContainer: {
    width: "100%",
    alignItems: "center",
    marginBottom: 8,
  },
  nameText: { fontSize: 26, fontWeight: "bold", color: "#000", marginBottom: 8, textAlign: "center" },
  profileId: {
    fontSize: 14,
    color: "#666",
    marginBottom: 8,
    fontStyle: "italic",
    textAlign: "center",
  },
  relationshipText: {
    fontSize: 14,
    color: "#666",
    marginBottom: 8,
    fontStyle: "italic",
  },
  darkRelationshipText: {
    color: "#cccccc",
  },
  tagline: {
    fontSize: 18,
    fontWeight: "600",
    color: "#777",
    marginBottom: 12,
  },

  bio: {
    fontSize: 16,
    color: "#777",
    marginBottom: 20,
  },
  contact: {
    fontSize: 16,
    color: "#555",
    marginBottom: 20,
  },
  profileImage: {
    width: 100,
    height: 100,
    borderRadius: 50,
    marginBottom: 10,
    backgroundColor: "#eee",
  },
  // Dark mode styles
  darkPageContainer: {
    backgroundColor: "#1a1a1a",
  },
  darkSafeArea: {
    backgroundColor: "#1a1a1a",
  },
  darkScrollContainer: {
    backgroundColor: "#1a1a1a",
  },
  darkNameText: {
    color: "#ffffff",
  },
  darkProfileId: {
    color: "#cccccc",
  },
  darkTagline: {
    color: "#cccccc",
  },
  darkBio: {
    color: "#cccccc",
  },
  darkContact: {
    color: "#cccccc",
  },
  darkLabel: {
    color: "#ffffff",
  },
  darkInputContainer: {
    // backgroundColor: "#2d2d2d",
    borderColor: "#fff",
  },
  darkInputText: {
    color: "#ffffff",
  },
  darkErrorText: {
    color: "#ff6b6b",
  },
  darkEditIcon: {
    // tintColor moved to Image prop
  },
  businessCardContainer: {
    marginBottom: 10,
    borderRadius: 10,
    overflow: "visible",
  },
  darkBusinessCardContainer: {
    backgroundColor: "transparent",
  },
  roleContainer: {
    marginTop: 8,
    paddingLeft: 10,
  },
  roleText: {
    fontSize: 14,
    fontStyle: "italic",
    color: "#666",
  },
  darkRoleText: {
    color: "#999",
  },
  businessRolePill: {
    marginTop: 10,
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    backgroundColor: SL.cardBg,
  },
  businessRolePillDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  reviewCardHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
  },
  reviewRatingPill: {
    marginTop: 10,
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    backgroundColor: SL.cardBg,
  },
  reviewRatingPillDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  reviewStarsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  moneyBagIconContainer: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#FFCD3C",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 6,
  },
  moneyBagDollarSymbol: {
    fontSize: 12,
    fontWeight: "bold",
    color: "#ffffff",
  },
  offeringStatsColumn: {
    alignItems: "flex-end",
    gap: 2,
  },
  wishResponseLinkText: {
    color: "#800000",
    fontSize: 14,
    fontWeight: "600",
  },
  darkWishResponseLinkText: {
    color: "#c77dff",
  },
  seekingMetaLineSpaceBetween: {
    justifyContent: "space-between",
  },
  seekingMetaSpacer: {
    flex: 1,
  },
  seekingMetaRow: {
    marginLeft: 0,
  },
  seekingMetaLine: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
  },
  seekingMetaText: {
    color: "#666",
    fontSize: 13,
  },
  darkSeekingMetaText: {
    color: "#999",
  },
  profileBelowTabs: {
    gap: 4,
  },
  profileConnectionPath: {
    marginBottom: 0,
  },
  profileActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 14,
    marginBottom: 4,
    alignSelf: "stretch",
    width: "100%",
  },
  profileActionsRowTight: {
    marginTop: 0,
  },
  profileActionButtonPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 20,
    minWidth: 0,
  },
  guestAuthActionsRow: {
    justifyContent: "center",
    flexWrap: "wrap",
  },
  guestAuthButtonPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 20,
  },
  guestAuthButtonText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 13,
  },
  profileActionButtonIcon: {
    marginRight: 4,
    flexShrink: 0,
  },
  connectionActionButtonText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 13,
    textAlign: "center",
    flexShrink: 1,
  },
  chatButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#AF52DE",
  },
  chatButtonText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 13,
    textAlign: "center",
    flexShrink: 1,
  },
  contextChatButton: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#AF52DE",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 16,
    marginTop: 8,
  },
  darkContextChatButton: {
    backgroundColor: "#8f47b5",
  },
  helpSeekingButton: {
    backgroundColor: "#18884A",
  },
  darkHelpSeekingButton: {
    backgroundColor: "#146b3a",
  },
  referSeekingButton: {
    backgroundColor: "#4F8A8B",
  },
  darkReferSeekingButton: {
    backgroundColor: "#3D6B6C",
  },
  contextChatButtonText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 12,
  },
  profileMatchButtonAboveBounty: {
    alignSelf: "flex-end",
    marginTop: 0,
  },
  profileMatchButtonInOwnerRow: {
    alignSelf: "flex-end",
    marginTop: 0,
  },
  ownerResponseStat: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  ownerResponseStatValue: {
    fontSize: 13,
    fontWeight: "700",
    color: "#222",
  },
  ownerResponseStatValueDark: {
    color: "#eee",
  },
  ownerResponseStatLabel: {
    fontSize: 12,
    color: "#666",
  },
  profileMatchButton: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    marginTop: 10,
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#C9A9E8",
    backgroundColor: "rgba(156, 69, 247, 0.08)",
  },
  darkProfileMatchButton: {
    borderColor: "#6B4A8A",
    backgroundColor: "rgba(156, 69, 247, 0.18)",
  },
  profileMatchButtonText: {
    color: "#5B2C8A",
    fontWeight: "600",
    fontSize: 12,
  },
  darkProfileMatchButtonText: {
    color: "#e8d4ff",
  },
  capabilityItemCard: {
    backgroundColor: SL.pageBg,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    borderRadius: 8,
    padding: 12,
  },
  /** Interests-style white card when sitting directly on page background (no outer shell). */
  capabilityItemCardOnPage: {
    backgroundColor: SL.cardBg,
    borderRadius: 18,
  },
  capabilityItemCardDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  capabilityItemCardSpacing: {
    marginTop: 10,
  },
  expOverviewBare: {
    marginTop: 12,
  },
  expOverviewBareHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 10,
  },
  offeringOwnerActions: {
    flexDirection: "row",
    alignItems: "flex-end",
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#e5e7eb",
    gap: 8,
  },
  offeringOwnerActionsDark: {
    borderTopColor: "#404040",
  },
  offeringOwnerActionsSpacer: {
    flex: 1,
  },
  offeringOwnerActionButton: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  offeringOwnerEditButton: {
    borderColor: "#e8bcbc",
    backgroundColor: "#fdf5f5",
  },
  offeringOwnerEditButtonDark: {
    borderColor: "#B46464",
    backgroundColor: "#3a2828",
  },
  offeringOwnerDeleteButton: {
    borderColor: "#fecaca",
    backgroundColor: "#fef2f2",
  },
  offeringOwnerDeleteButtonDark: {
    borderColor: "#991b1b",
    backgroundColor: "#3f1d1d",
  },
  offeringActionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 14,
  },
  offeringActionButtons: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  contextChatButtonInRow: {
    marginTop: 0,
  },
  offeringFlagButton: {
    justifyContent: "center",
    alignItems: "center",
    padding: 4,
    flexShrink: 0,
  },
  expOverviewCard: {
    backgroundColor: SL.cardBg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    padding: 14,
    marginTop: 12,
  },
  expOverviewCardDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  expOverviewHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  expOverviewHeaderOpen: {
    marginBottom: 8,
  },
  expOverviewIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  expOverviewTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    gap: 10,
  },
  expOverviewTitleHit: {
    flexShrink: 1,
  },
  expOverviewTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: SL.textPrimary,
  },
  expOverviewTitleDark: {
    color: "#ffffff",
  },
  expOverviewHeaderSpacer: {
    flex: 1,
  },
  expOverviewAddHit: {
    flexShrink: 0,
    transform: [{ translateY: -3 }],
  },
  expOverviewAddPlus: {
    color: SL.blue,
    fontSize: 28,
    fontWeight: "300",
    lineHeight: 28,
    includeFontPadding: false,
  },
  expOverviewStack: {
    gap: 8,
  },
  expOverviewSocialRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  expOverviewSocialTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: "700",
    color: SL.textPrimary,
  },
  expOverviewFlaggedItem: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
  },
  expOverviewItemDivider: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 4,
    borderTopColor: "#D6E6FA",
  },
  expOverviewItemDividerDark: {
    borderTopColor: "#404040",
  },
  expOverviewItemHead: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  expOverviewStrong: {
    fontSize: 15,
    fontWeight: "700",
    color: SL.textPrimary,
    marginBottom: 2,
  },
  expOverviewStrongDark: {
    color: "#ffffff",
  },
  expOverviewBodyText: {
    fontSize: 15,
    lineHeight: 22,
    color: SL.textSecondary,
  },
  expOverviewBodyTextDark: {
    color: "#d5dbe3",
  },
  expOverviewMeta: {
    fontSize: 15,
    lineHeight: 22,
    color: SL.textMuted,
  },
  expOverviewMetaDark: {
    color: "#aaaaaa",
  },
  expOverviewEmpty: {
    fontSize: 12,
    color: SL.textMuted,
    fontStyle: "italic",
  },
  expOverviewEmptyDark: {
    color: "#aaaaaa",
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#D6E6FA",
    padding: 12,
    borderRadius: 12,
    marginBottom: 8,
  },
  sectionHeaderText: {
    fontSize: 14,
    fontWeight: "800",
    color: SL.navyDeep,
    letterSpacing: 0.5,
  },
  giftTable: {
    borderWidth: 1,
    borderColor: SL.cardBorder,
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: SL.cardBg,
    marginBottom: 8,
  },
  darkGiftTable: {
    borderColor: "#404040",
    backgroundColor: "#252525",
  },
  giftTableRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: SL.cardBorder,
    backgroundColor: "transparent",
  },
  giftTableHeaderRow: {
    backgroundColor: SL.pageBg,
    borderBottomColor: SL.cardBorder,
  },
  darkGiftTableHeaderRow: {
    backgroundColor: "#2d2d2d",
    borderBottomColor: "#404040",
  },
  giftTableRowAlt: {
    backgroundColor: SL.pageBg,
  },
  darkGiftTableRowAlt: {
    backgroundColor: "rgba(255,255,255,0.04)",
  },
  giftTableRowLast: {
    borderBottomWidth: 0,
  },
  giftTableHeaderCell: {
    fontSize: 11,
    fontWeight: "700",
    color: "#555",
    textTransform: "uppercase",
    letterSpacing: 0.2,
  },
  darkGiftTableHeaderCell: {
    color: "#ccc",
  },
  giftTableCell: {
    fontSize: 13,
    color: "#222",
  },
  darkGiftTableCell: {
    color: "#eee",
  },
  giftLinkText: {
    color: "#1a73e8",
    textDecorationLine: "underline",
    fontWeight: "600",
  },
  giftColTitle: { flex: 2.2, paddingRight: 6, minWidth: 0 },
  giftColCost: { flex: 1, paddingRight: 4, minWidth: 0 },
  giftColQty: { flex: 0.7, paddingRight: 4, minWidth: 0 },
  giftColLink: { flex: 1.1, paddingRight: 4, minWidth: 0 },
  giftColNote: { flex: 2, minWidth: 0 },
  offeringCartButton: {
    justifyContent: "center",
    alignItems: "center",
  },
  offeringCartBadge: {
    position: "absolute",
    top: -6,
    right: -8,
    backgroundColor: "#FF3B30",
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 4,
  },
  offeringCartBadgeText: {
    color: "#fff",
    fontSize: 11,
    fontWeight: "bold",
  },
  sectionItemContainer: {
    borderWidth: 1,
    borderColor: "#000",
    borderRadius: 8,
    padding: 12,
    backgroundColor: "#fff",
    marginBottom: 8,
  },
  darkSectionItemContainer: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  pastEventCard: {
    backgroundColor: "#f0f0f0",
    borderColor: "#cfcfcf",
  },
  darkPastEventCard: {
    backgroundColor: "#242424",
    borderColor: "#3a3a3a",
  },
  pastEventThumb: {
    opacity: 0.45,
  },
  eventThumb: {
    width: 56,
    height: 56,
    borderRadius: 8,
    backgroundColor: "#eee",
  },
  eventThumbPlaceholder: {
    width: 56,
    height: 56,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#eee",
  },
  eventThumbPlaceholderDark: {
    backgroundColor: "#404040",
  },
  eventMetaPill: {
    marginTop: 10,
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    backgroundColor: SL.cardBg,
    maxWidth: "100%",
  },
  eventMetaPillDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  takenDownOfferingCard: {
    backgroundColor: "#FFF5F5",
    borderColor: "#E57373",
  },
  darkTakenDownOfferingCard: {
    backgroundColor: "#3a2a2a",
    borderColor: "#8B4545",
  },
  /** Empty-state lines: "No bio added yet", etc. */
  emptySectionPlaceholder: {
    marginLeft: 5,
  },
});

const profileStyles = StyleSheet.create({
  /* Overlay backdrop */
  overlayBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  overlayContainer: {
    flex: 1,
    justifyContent: "flex-start",
    paddingTop: Platform.OS === "ios" ? 80 : 60,
    paddingHorizontal: 16,
  },
  overlayCard: {
    backgroundColor: "#fff",
    borderRadius: 14,
    padding: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 10,
  },
  darkOverlayCard: { backgroundColor: "#1e1e1e" },
  overlayHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  overlayTitle: { fontSize: 16, fontWeight: "700", color: "#000" },
  /* Search bar — identical to SearchScreen */
  overlaySearchRow: { flexDirection: "row", alignItems: "center", marginBottom: 12 },
  inlineSearchInput: {
    flex: 1,
    backgroundColor: "#f0f0f0",
    borderRadius: 8,
    padding: 12,
    marginRight: 10,
    fontSize: 14,
    color: "#000",
  },
  darkInlineSearchInput: { backgroundColor: "#404040", color: "#fff" },
  /* search button — matches SearchScreen searchButton */
  inlineSearchBtn: { marginLeft: 10, backgroundColor: "#f0f0f0", borderRadius: 8, padding: 12, justifyContent: "center", alignItems: "center" },
  darkInlineSearchBtn: { backgroundColor: "#404040" },
  /* Result cards — exact copy of SearchScreen resultItem */
  inlineResultCard: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 15,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: "#000",
    backgroundColor: "#fff",
    borderRadius: 8,
    marginVertical: 4,
  },
  darkInlineResultCard: { backgroundColor: "#2d2d2d", borderBottomColor: "#404040" },
  resultContent: { flex: 1 },
  companyName: { fontSize: 16, fontWeight: "500", color: "#333" },
  darkCompanyName: { color: "#ffffff" },
  businessTagLine: { fontSize: 12, color: "#666", marginTop: 2, fontStyle: "italic" },
  darkBusinessTagLine: { color: "#cccccc" },
  /* Right-side actions — exact copy of SearchScreen */
  businessResultActions: { flexDirection: "row", alignItems: "center", flexShrink: 0 },
  businessTableRatingCol: { width: 100, justifyContent: "center", alignItems: "center" },
  businessTableBountyCol: { width: 40, justifyContent: "center", alignItems: "center" },
  businessTableLevelCol: { width: 52, justifyContent: "center", alignItems: "center" },
  levelButton: { padding: 4 },
  ratingContainer: { flexDirection: "row", alignItems: "center" },
  ratingText: { marginLeft: 4, fontSize: 14, fontWeight: "500", color: "#333" },
  darkRatingText: { color: "#cccccc" },
  metricPlaceholder: { fontSize: 16, color: "#999", fontWeight: "500" },
  darkMetricPlaceholder: { color: "#777777" },
  bountyEmojiIcon: { fontSize: 20, marginRight: 6 },
  bountyEmojiIconCompact: { fontSize: 20, marginRight: 0 },
  /* NoBountyIcon — exact copy of SearchScreen */
  noBountyIconWrap: { width: 24, height: 22, justifyContent: "center", alignItems: "center" },
  noBountyEmoji: { fontSize: 20 },
  noBountySlash: {
    position: "absolute",
    width: 26,
    height: 2,
    borderRadius: 1,
    backgroundColor: "#1a1a1a",
    transform: [{ rotate: "-42deg" }],
  },
  darkNoBountySlash: { backgroundColor: "#f0f0f0" },
  /* Connection badge — exact copy of SearchScreen */
  connectionBadge: {
    position: "absolute",
    top: -6,
    right: -6,
    backgroundColor: "#9C45F7",
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 3,
  },
  connectionBadgeText: { fontSize: 10, fontWeight: "700", color: "#ffffff", lineHeight: 12 },
  inlineEmptyText: { fontSize: 13, color: "#666", textAlign: "center", paddingVertical: 10 },
  placesSeparator: { flexDirection: "row", alignItems: "center", marginVertical: 10 },
  placesSeparatorLine: { flex: 1, height: 1, backgroundColor: "#ddd" },
  placesSeparatorLabel: { fontSize: 11, color: "#666", marginHorizontal: 8, fontWeight: "600" },
});

export default ProfileScreen;
