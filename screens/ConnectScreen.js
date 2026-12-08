// ConnectScreen.js - Connect tab (QR, network graph, messages, nearby)
import React, { useEffect, useState, useRef, useMemo, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  ActivityIndicator,
  Platform,
  Switch,
  InteractionManager,
  Image,
  Modal,
  PanResponder,
  Alert,
  Dimensions,
  Keyboard,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import BottomNavBar from "../components/BottomNavBar";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import { SL, getScreenTheme } from "../config/smartLinksTheme";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useDarkMode } from "../contexts/DarkModeContext";
import { useUnread } from "../contexts/UnreadContext";
import { useSessionBusinesses } from "../contexts/SessionProfileContext";
import { useFocusEffect, useRoute } from "@react-navigation/native";
import { useTabRefresh } from "../hooks/useTabRefresh";
import { API_BASE_URL, USER_PROFILE_INFO_ENDPOINT, CIRCLES_ENDPOINT, CHAT_CONVERSATIONS_ENDPOINT, NEARBY_USERS_ENDPOINT, PROFILE_VIEWS_ENDPOINT, BLOCKED_USERS_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import MiniCard from "../components/MiniCard";
import MicroCard from "../components/MicroCard";
import WebTextInput from "../components/WebTextInput";
import { sanitizeText, isSafeForConditional } from "../utils/textSanitizer";
import { DELETED_USER_LABEL, isProfileDeleted } from "../utils/deletedProfile";
import { setCachedBlockedUsers, invalidateBlockedUsersCache, getCachedBlockedUsers } from "../utils/blockedUsersCache";

import FeedbackPopup from "../components/FeedbackPopup";
import ReferralSearch from "../components/ReferralSearch";
import { getHeaderColors, getHeaderColor } from "../config/headerColors";
import { SHOW_NETWORK_DEBUG_UI, SETTINGS_NETWORK_DEBUG_MODE_KEY } from "../config/networkDebug";
import { createAblyRealtimeClient, getAblyTokenObscuredIfStillValid, markAblyTokenNoLongerActive } from "../utils/ablyClient";
import { publishNewConnectionOpened } from "../utils/publishNewConnectionOpened";
import { getSessionProfile, patchSessionPersonalInfoField, saveSessionProfilePayload, subscribeSessionProfile } from "../utils/sessionProfile";
import { buildConnectScanUrlFromProfile } from "../utils/profilePersonalUrl";
import { mergePendingOauthIdentityIntoPayload } from "../utils/oauthPendingProfileImage";
import { miniCardUserFromSession, messagesOffFromSession } from "../utils/connectProfileHydration";
import { mapExperienceForMiniCard } from "../utils/mapExperienceForMiniCard";
import { getPersonalDisplayFlags, isPersonalAudienceFieldVisible, resolvePersonalDisplayFlag, resolvePersonalImageIsPublic, PERSONAL_AUDIENCE_KEYS } from "../utils/profileAudience";
import { normalizeConversationsResponse } from "../utils/chatConversations";
import { daysSinceProfileView, formatProfileViewedDate, getLatestProfileViewTimestamp } from "../utils/profileViewTimestamp";
import { emailLocalPartLabel } from "../utils/emailLocalPart";
import NearbyPeopleMapView from "../components/NearbyPeopleMapView";
import NearbyLocationPrivacyModal from "../components/NearbyLocationPrivacyModal";
import NearbyLocationPickerModal from "../components/NearbyLocationPickerModal";
import { isNearbySharingActive } from "../utils/nearbySharing";
import {
  startLiveLocationSharing,
  stopLiveLocationSharing,
  subscribeLiveLocationSharingStatus,
  getLiveLocationSharingStatus,
  refreshLiveLocationIfActive,
  formatShareLocationDurationLabel,
  getLastLiveLocationError,
} from "../utils/liveLocationSharing";
import { DEFAULT_NEARBY_SETTINGS as INITIAL_NEARBY_SETTINGS, loadNearbySettings, subscribeNearbySettings, formatNearbyPrivacySummary } from "../utils/nearbySettings";
import { subscribeStoredNearbyCoords, formatStoredNearbyCoordsSummary } from "../utils/nearbyLocationUpdate";
import { parseCoordinateValue } from "../utils/validateCoordinates";
import { nearbyPeopleToMapMarkers } from "../utils/nearbyPeopleToMapMarkers";
import { searchReferralProfiles } from "../utils/searchReferralProfiles";
import { isNewConnection } from "../utils/isNewConnection";
import { CIRCLE_GROUP_OPTIONS, RELATIONSHIP_OPTIONS, normalizeRelationship, relationshipGroup, relationshipLabel } from "../utils/relationshipTypes";
// Web-compatible QR code - react-native-qrcode-svg works on both web and native
let QRCodeComponent = null;
try {
  QRCodeComponent = require("react-native-qrcode-svg").default;
} catch (e) {
  console.warn("QRCode not available:", e.message);
}

let WebViewComponent = null;
if (Platform.OS !== "web") {
  try {
    WebViewComponent = require("react-native-webview").WebView;
  } catch (e) {
    WebViewComponent = null;
  }
}

/** Short label for filter dropdown button when value is long (e.g. notes). */
function formatFilterButtonLabel(value) {
  if (value == null || value === "All") return "All";
  const s = String(value);
  return s.length > 28 ? `${s.slice(0, 28)}…` : s;
}

function toYmd(date) {
  if (!date || !(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Parse circle_date / YYYY-MM-DD (or datetime prefix) to local calendar Date at midnight. */
function parseFilterDate(value) {
  if (value == null || value === "") return null;
  const trimmed = String(value).trim();
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function formatFilterDateLabel(ymd) {
  const d = parseFilterDate(ymd);
  if (!d) return "Any";
  return `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;
}

/** Rolling calendar windows for Connection Date chips (inclusive of today). */
const DATE_PRESET_OPTIONS = [
  { key: "all", label: "All Time", icon: "time-outline" },
  { key: "day", label: "Last Day", icon: "sunny-outline" },
  { key: "week", label: "Last Week", icon: "view-column-outline", iconSet: "mci" },
  { key: "month", label: "Last Month", icon: "calendar-outline" },
];

/** Visual 1st / 2nd / 3rd-degree network depth picker. */
const DEGREE_LEVEL_OPTIONS = [
  { key: "1", label: "1st", hint: "Direct connections" },
  { key: "2", label: "2nd", hint: "Friends of friends" },
  { key: "3", label: "3rd", hint: "Extended network" },
];

/** Mini chain diagram for degree depth (You → …). */
function DegreeChainDiagram({ levels, selected, darkMode }) {
  const youColor = selected ? "#fff" : SL.navy;
  const nodeColor = selected ? "rgba(255,255,255,0.85)" : SL.blue;
  const lineColor = selected ? "rgba(255,255,255,0.55)" : SL.cardBorder;
  const nodes = Math.max(1, Math.min(3, Number(levels) || 1));
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", height: 22 }}>
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: youColor }} />
      {Array.from({ length: nodes }).map((_, i) => (
        <React.Fragment key={`deg-node-${i}`}>
          <View style={{ width: 8, height: 2, backgroundColor: lineColor, marginHorizontal: 1 }} />
          <View
            style={{
              width: i === nodes - 1 ? 9 : 8,
              height: i === nodes - 1 ? 9 : 8,
              borderRadius: 5,
              backgroundColor: nodeColor,
              opacity: 1 - i * 0.15,
            }}
          />
        </React.Fragment>
      ))}
    </View>
  );
}

const CONNECTION_LIMIT_OPTIONS = [
  { key: "10", label: "10" },
  { key: "25", label: "25" },
  { key: "50", label: "50" },
  { key: "100", label: "100" },
  { key: "all", label: "All" },
];

/** Who Viewed My Profile — keep views from the last N days (inclusive of today). */
const VIEWERS_DAYS_AGO_OPTIONS = [
  { key: "1", label: "1" },
  { key: "7", label: "7" },
  { key: "30", label: "30" },
  { key: "90", label: "90" },
  { key: "all", label: "All" },
];

function dateRangeForPreset(preset) {
  if (!preset || preset === "all" || preset === "custom") return { from: "", to: "" };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const from = new Date(today);
  if (preset === "day") from.setDate(from.getDate() - 1);
  else if (preset === "week") from.setDate(from.getDate() - 7);
  else if (preset === "month") from.setDate(from.getDate() - 30);
  else return { from: "", to: "" };
  return { from: toYmd(from), to: toYmd(today) };
}

function connectionSortTime(node) {
  const d = parseFilterDate(node?.circle_date || node?.profile_personal_joined_timestamp);
  return d ? d.getTime() : 0;
}

function sortConnectionsNewestFirst(nodes) {
  return [...(Array.isArray(nodes) ? nodes : [])].sort((a, b) => connectionSortTime(b) - connectionSortTime(a));
}

// DateTimePicker only works on native (not web)
let DateTimePicker = null;
if (Platform.OS !== "web") {
  try {
    DateTimePicker = require("@react-native-community/datetimepicker").default;
  } catch (e) {
    console.warn("DateTimePicker not available:", e.message);
  }
}

function viewerFlagPublic(value) {
  return value === true || value === 1 || value === "1" || value === "true";
}

/** Undefined when the viewers API omits the flag (do not treat missing as Only Me). */
function optionalViewerFlag(viewer, key) {
  if (!viewer || !Object.prototype.hasOwnProperty.call(viewer, key)) return undefined;
  return viewerFlagPublic(viewer[key]);
}

function viewerToCardUser(viewer) {
  return {
    firstName: viewer.viewer_first_name || "",
    lastName: viewer.viewer_last_name || "",
    email: viewer.viewer_email || "",
    phoneNumber: viewer.viewer_phone || "",
    tagLine: viewer.viewer_tag_line || "",
    city: viewer.viewer_city || "",
    state: viewer.viewer_state || "",
    profileImage: viewer.viewer_image || "",
    emailIsPublic: optionalViewerFlag(viewer, "viewer_email_is_public"),
    phoneIsPublic: optionalViewerFlag(viewer, "viewer_phone_is_public"),
    tagLineIsPublic: optionalViewerFlag(viewer, "viewer_tag_line_is_public"),
    imageIsPublic: optionalViewerFlag(viewer, "viewer_image_is_public"),
    locationIsPublic: optionalViewerFlag(viewer, "viewer_location_is_public"),
    relationship: viewer.circle_relationship || viewer.viewer_relationship || viewer.relationship || null,
  };
}

/** Prefer Connections/network card fields when the viewers API omits image/contact data. */
function enrichViewerCardFromNetwork(cardUser, networkNode) {
  if (!cardUser || !networkNode) return cardUser;
  const mc = networkNode.__mc || {};
  const next = { ...cardUser };
  if (!String(next.firstName || "").trim() && mc.firstName) next.firstName = mc.firstName;
  if (!String(next.lastName || "").trim() && mc.lastName) next.lastName = mc.lastName;
  if (!String(next.email || "").trim() && mc.email) next.email = mc.email;
  if (!String(next.phoneNumber || "").trim() && mc.phoneNumber) next.phoneNumber = mc.phoneNumber;
  if (!String(next.profileImage || "").trim() && mc.profileImage) next.profileImage = mc.profileImage;
  // Viewers payload often omits/zeros visibility; reuse network-resolved flags when present.
  if (mc.emailIsPublic != null && String(next.email || "").trim()) next.emailIsPublic = !!mc.emailIsPublic;
  if (mc.phoneIsPublic != null && String(next.phoneNumber || "").trim()) next.phoneIsPublic = !!mc.phoneIsPublic;
  if (mc.imageIsPublic != null && String(next.profileImage || "").trim()) next.imageIsPublic = !!mc.imageIsPublic;
  if (!next.relationship && (networkNode.circle_relationship || mc.relationship)) {
    next.relationship = networkNode.circle_relationship || mc.relationship;
  }
  return next;
}

/** One filter field: opens its own list (replaces multi-column “Filter Connections” popup). */
function ConnectionFilterModal({ visible, title, options, selected, onSelect, onClose, darkMode }) {
  const accent = "#535db7";
  const bg = darkMode ? "#1e1e2e" : "#ffffff";
  const borderColor = darkMode ? "#3a3a5c" : "#e0e4f7";
  const labelColor = darkMode ? "#a0a8d0" : "#5060a0";
  const textColor = darkMode ? "#e8eaf6" : "#1a1a2e";

  return (
    <Modal visible={visible} transparent animationType='fade' onRequestClose={onClose}>
      <TouchableOpacity style={connectionFilterModalStyles.overlay} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity activeOpacity={1} onPress={(e) => e.stopPropagation()} style={[connectionFilterModalStyles.sheet, { backgroundColor: bg, borderColor }]}>
          <View style={[connectionFilterModalStyles.header, { borderBottomColor: borderColor, backgroundColor: darkMode ? "#252538" : "#f0f2ff" }]}>
            <Text style={[connectionFilterModalStyles.headerTitle, { color: textColor }]}>{title}</Text>
            <TouchableOpacity onPress={onClose} style={{ padding: 4 }} accessibilityRole='button' accessibilityLabel='Close'>
              <Ionicons name='close-circle' size={26} color={darkMode ? "#7880c0" : "#8890c8"} />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps='handled'>
            {options.map((opt, idx) => {
              const isActive = selected === opt;
              const rowLabel = opt === "All" ? "All" : opt.length > 120 ? `${opt.slice(0, 120)}…` : opt;
              return (
                <TouchableOpacity
                  key={`conn-filter-${idx}-${opt.length}`}
                  onPress={() => {
                    onSelect(opt);
                    onClose();
                  }}
                  style={{
                    paddingVertical: 12,
                    paddingHorizontal: 16,
                    borderBottomWidth: 1,
                    borderBottomColor: borderColor,
                    backgroundColor: isActive ? accent : "transparent",
                  }}
                >
                  <Text style={{ fontSize: 14, color: isActive ? "#fff" : textColor, fontWeight: isActive ? "700" : "400" }} numberOfLines={opt === "All" ? 1 : 4}>
                    {rowLabel}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          <Text style={{ fontSize: 12, color: labelColor, padding: 12, textAlign: "center" }}>Tap a row to apply</Text>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

/**
 * Popover for a single conversation row's "..." menu (Block/Unblock), anchored just under the
 * tapped button via measured screen coordinates. Renders in a top-level Modal so it floats above
 * everything and isn't clipped by the accordion's overflow:hidden.
 */
function RowActionModal({ visible, name, isBlocked, anchor, onToggleBlock, onClose, darkMode }) {
  const bg = darkMode ? "#1e1e2e" : "#ffffff";
  const borderColor = darkMode ? "#3a3a5c" : "#e0e4f7";
  const textColor = darkMode ? "#e8eaf6" : "#1a1a2e";
  const screenWidth = Dimensions.get("window").width;
  const popupWidth = 200;
  const top = (anchor?.y ?? 0) + (anchor?.height ?? 0) + 4;
  const right = Math.max(8, screenWidth - ((anchor?.x ?? 0) + (anchor?.width ?? 0)));

  return (
    <Modal visible={visible} transparent animationType='fade' onRequestClose={onClose}>
      <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity
          activeOpacity={1}
          onPress={(e) => e.stopPropagation()}
          style={{ position: "absolute", top, right, width: popupWidth, backgroundColor: bg, borderRadius: 10, borderWidth: 1, borderColor, overflow: "hidden" }}
        >
          <TouchableOpacity
            style={{ paddingVertical: 12, paddingHorizontal: 16 }}
            onPress={() => {
              onToggleBlock();
              onClose();
            }}
          >
            <Text style={{ fontSize: 14, color: textColor, fontWeight: "600" }}>{isBlocked ? `Unblock ${name}` : `Block ${name}`}</Text>
          </TouchableOpacity>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

/** Lists blocked people with an Unblock action for each. Modeled on ConnectionFilterModal. */
function BlockedPeopleModal({ visible, blockedList, onUnblock, onClose, darkMode }) {
  const bg = darkMode ? "#1e1e2e" : "#ffffff";
  const borderColor = darkMode ? "#3a3a5c" : "#e0e4f7";
  const textColor = darkMode ? "#e8eaf6" : "#1a1a2e";

  return (
    <Modal visible={visible} transparent animationType='fade' onRequestClose={onClose}>
      <TouchableOpacity style={connectionFilterModalStyles.overlay} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity activeOpacity={1} onPress={(e) => e.stopPropagation()} style={[connectionFilterModalStyles.sheet, { backgroundColor: bg, borderColor }]}>
          <View style={[connectionFilterModalStyles.header, { borderBottomColor: borderColor, backgroundColor: darkMode ? "#252538" : "#f0f2ff" }]}>
            <Text style={[connectionFilterModalStyles.headerTitle, { color: textColor }]}>Blocked People</Text>
            <TouchableOpacity onPress={onClose} style={{ padding: 4 }} accessibilityRole='button' accessibilityLabel='Close'>
              <Ionicons name='close-circle' size={26} color={darkMode ? "#7880c0" : "#8890c8"} />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps='handled'>
            {blockedList.length === 0 ? (
              <Text style={{ fontSize: 14, color: textColor, padding: 16, textAlign: "center" }}>You haven't blocked anyone.</Text>
            ) : (
              blockedList.map((person, blockedIdx) => {
                const name = `${person.first_name || ""} ${person.last_name || ""}`.trim() || person.blocked_uid;
                const initials = `${(person.first_name || "?")[0]}${(person.last_name || "?")[0]}`.toUpperCase();
                return (
                  <View
                    key={`blocked-${person.blocked_uid || "user"}-${blockedIdx}`}
                    style={{ flexDirection: "row", alignItems: "center", paddingVertical: 10, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: borderColor }}
                  >
                    {person.image ? (
                      <Image source={{ uri: person.image }} style={{ width: 36, height: 36, borderRadius: 18, marginRight: 10 }} />
                    ) : (
                      <View style={{ width: 36, height: 36, borderRadius: 18, marginRight: 10, backgroundColor: "#AF52DE", alignItems: "center", justifyContent: "center" }}>
                        <Text style={{ color: "#fff", fontWeight: "700", fontSize: 13 }}>{initials}</Text>
                      </View>
                    )}
                    <Text style={{ flex: 1, fontSize: 14, color: textColor }} numberOfLines={1}>
                      {name}
                    </Text>
                    <TouchableOpacity onPress={() => onUnblock(person.blocked_uid)} style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 14, backgroundColor: "#AF52DE" }}>
                      <Text style={{ color: "#fff", fontSize: 12, fontWeight: "600" }}>Unblock</Text>
                    </TouchableOpacity>
                  </View>
                );
              })
            )}
          </ScrollView>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

/**
 * Circles multi-select chips, ordered as:
 * Professional → Just Met, Colleague, Referral → Personal → Just Met, Friend, Family.
 * Selecting a group covers all of its subtypes (no need to also tap subsections).
 * Chip state is stored by id (two "Just Met" chips stay distinct).
 */
const RELATIONSHIP_CHIP_DEFS = [
  {
    id: "professional",
    label: "Professional",
    kind: "group",
    groupKey: "professional",
    groups: ["professional"],
    values: [],
    childIds: ["professional_just_met", "professional_colleague", "professional_referral"],
  },
  {
    id: "professional_just_met",
    label: "Just Met",
    kind: "subtype",
    groupKey: "professional",
    groups: [],
    values: ["professional_just_met"],
    childIds: [],
  },
  {
    id: "professional_colleague",
    label: "Colleague",
    kind: "subtype",
    groupKey: "professional",
    groups: [],
    values: ["professional_colleague"],
    childIds: [],
  },
  {
    id: "professional_referral",
    label: "Referral",
    kind: "subtype",
    groupKey: "professional",
    groups: [],
    values: ["professional_referral"],
    childIds: [],
  },
  {
    id: "personal",
    label: "Personal",
    kind: "group",
    groupKey: "personal",
    groups: ["personal"],
    values: [],
    childIds: ["personal_just_met", "personal_friend", "personal_family"],
  },
  {
    id: "personal_just_met",
    label: "Just Met",
    kind: "subtype",
    groupKey: "personal",
    groups: [],
    values: ["personal_just_met"],
    childIds: [],
  },
  {
    id: "personal_friend",
    label: "Friend",
    kind: "subtype",
    groupKey: "personal",
    groups: [],
    values: ["personal_friend"],
    childIds: [],
  },
  {
    id: "personal_family",
    label: "Family",
    kind: "subtype",
    groupKey: "personal",
    groups: [],
    values: ["personal_family"],
    childIds: [],
  },
];
const RELATIONSHIP_CHIP_OPTIONS = RELATIONSHIP_CHIP_DEFS.map((d) => d.id);
const RELATIONSHIP_CHIP_BY_ID = Object.fromEntries(RELATIONSHIP_CHIP_DEFS.map((d) => [d.id, d]));
/** Circles list sections: the six relationship types, then anything unassigned. */
const RELATIONSHIP_SECTION_LABELS = [...RELATIONSHIP_OPTIONS.map((o) => o.label), "Other"];

function normalizeRelationshipFilterIds(raw) {
  const list = Array.isArray(raw) ? raw.filter(Boolean) : [];
  if (list.length === 0) return [];
  // Already id-based.
  if (list.every((item) => RELATIONSHIP_CHIP_BY_ID[item])) return list;
  // Legacy label-based ("Professional", "Personal", …).
  const ids = new Set();
  for (const item of list) {
    const byId = RELATIONSHIP_CHIP_BY_ID[item];
    if (byId) {
      ids.add(byId.id);
      continue;
    }
    const byLabel = RELATIONSHIP_CHIP_DEFS.filter((d) => d.label === item);
    if (byLabel.length === 1) {
      ids.add(byLabel[0].id);
      continue;
    }
    const group = relationshipGroup(item);
    if (group && RELATIONSHIP_CHIP_BY_ID[group]) ids.add(group);
    const normalized = normalizeRelationship(item);
    if (normalized && RELATIONSHIP_CHIP_BY_ID[normalized]) ids.add(normalized);
  }
  return RELATIONSHIP_CHIP_OPTIONS.filter((id) => ids.has(id));
}
const EVERY_CIRCLE_ZERO_NODE_UID = "110-000001";
const NETWORK_GRAPH_PURPLE = "#9C45F7";
const NETWORK_GRAPH_PURPLE_FILL_50 = "rgba(156, 69, 247, 0.5)";
const NETWORK_GRAPH_NEW_GREEN = "#22c55e";
const LEGACY_DATE_FILTER_PRESETS = new Set(["All", "This Week", "This Month", "This Year"]);

function escapeVisHtmlLabel(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Persist connections graph and circles separately so one fetch does not wipe the other. */
const ASYNC_NETWORK_DATA_CONNECTIONS = "network_data_connections";
const ASYNC_NETWORK_GROUPED_CONNECTIONS = "network_grouped_connections";
const ASYNC_NETWORK_DATA_CIRCLES = "network_data_circles";
const ASYNC_NETWORK_GROUPED_CIRCLES = "network_grouped_circles";
/** Accordion / degree expand-collapse UI (Messages, Nearby, degree headers, etc.). */
const ASYNC_CONNECT_UI_EXPAND = "network_connectUiExpand";

/**
 * In-session cache so Connect UI expand state survives screen remount
 * (e.g. Chat → Connect) before AsyncStorage hydrates.
 * @type {null | {
 *   expandedDegrees?: Record<string, boolean>,
 *   showMessages?: boolean,
 *   showNearby?: boolean,
 *   showProfileViewers?: boolean,
 *   showAdvancedFilters?: boolean,
 * }}
 */
let connectUiExpandMemory = null;

function readConnectUiExpandMemory() {
  return connectUiExpandMemory && typeof connectUiExpandMemory === "object" ? connectUiExpandMemory : null;
}

function writeConnectUiExpandMemory(partial) {
  if (!partial || typeof partial !== "object") return;
  connectUiExpandMemory = { ...(connectUiExpandMemory || {}), ...partial };
}

/** Merge connections + circles for Connect Directly / referral lookup (dedupe by profile uid, prefer richer node). */
function mergeNetworkNodesForReferral(connectionsList, circlesList) {
  const score = (n) => {
    let s = 0;
    const rel = n.circle_relationship;
    if (rel != null && String(rel).trim() !== "") s += 2;
    if (n.degree != null && String(n.degree).trim() !== "") s += 1;
    return s;
  };
  const pick = (a, b) => (score(b) > score(a) ? b : a);
  const map = new Map();
  for (const n of connectionsList || []) {
    const u = n.network_profile_personal_uid;
    if (u) map.set(u, n);
  }
  for (const n of circlesList || []) {
    const u = n.network_profile_personal_uid;
    if (!u) continue;
    map.set(u, map.has(u) ? pick(map.get(u), n) : n);
  }
  return Array.from(map.values());
}

function groupNetworkByDegree(data) {
  const grouped = {};
  (data || []).forEach((item) => {
    const deg = Number(item.degree) || 0;
    if (!grouped[deg]) grouped[deg] = [];
    const uid = String(item.network_profile_personal_uid || item.profile_personal_uid || item.profile_uid || "").trim();
    if (uid && grouped[deg].some((existing) => String(existing.network_profile_personal_uid || existing.profile_personal_uid || existing.profile_uid || "").trim() === uid)) {
      return;
    }
    grouped[deg].push(item);
  });
  return grouped;
}

/** Group Circles list rows by relationship label (Professional: Just Met … Personal: Family / Other). */
function groupNetworkByRelationship(data) {
  const grouped = Object.fromEntries(RELATIONSHIP_SECTION_LABELS.map((label) => [label, []]));
  (data || []).forEach((item) => {
    const uid = String(item.network_profile_personal_uid || item.profile_personal_uid || item.profile_uid || "").trim();
    const rel = normalizeRelationship(item.circle_relationship);
    const label = rel ? relationshipLabel(rel) : "Other";
    if (uid && grouped[label].some((existing) => String(existing.network_profile_personal_uid || existing.profile_personal_uid || existing.profile_uid || "").trim() === uid)) {
      return;
    }
    grouped[label].push(item);
  });
  return grouped;
}

/**
 * Normalize GET /api/network/{uid}/{degree} response.
 * Contract: `{ nodes: [...], edges: [...] }` (structured) or a legacy flat array of nodes.
 */
function extractNetworkNodesAndEdges(payload) {
  if (Array.isArray(payload)) {
    return { nodes: payload, edges: null };
  }
  if (!payload || typeof payload !== "object") {
    return { nodes: [], edges: null };
  }
  if (Array.isArray(payload.nodes)) {
    return {
      nodes: payload.nodes,
      edges: Array.isArray(payload.edges) ? payload.edges : null,
    };
  }
  return { nodes: [], edges: null };
}

/** Map BE edges onto nodes as parent_uid; ensure network_profile_personal_uid is set. */
function normalizeNetworkApiNodes(nodes, edges) {
  const list = Array.isArray(nodes) ? nodes : [];
  const edgesByTo = new Map();
  if (Array.isArray(edges)) {
    for (const e of edges) {
      const to = String(e?.to || "").trim();
      const from = String(e?.from || "").trim();
      if (to && from) edgesByTo.set(to, from);
    }
  }

  return list
    .map((node) => {
      if (!node || typeof node !== "object") return null;
      const profileUid = String(node.profile_uid || node.network_profile_personal_uid || "").trim();
      if (!profileUid) return null;
      const parentFromEdge = edgesByTo.get(profileUid);
      const parent_uid = String(node.parent_uid || parentFromEdge || "").trim() || null;
      return {
        ...node,
        profile_uid: profileUid,
        network_profile_personal_uid: profileUid,
        parent_uid,
      };
    })
    .filter(Boolean);
}

function applyConnectionFilters(nodes, filters) {
  const {
    relationshipFilters = [],
    relationshipFilter,
    dateFrom = "",
    dateTo = "",
    locationFilter,
    eventFilter,
    notesFilter,
    introducedByFilter,
    searchMatchUids = null,
  } = filters;

  let filtered = Array.isArray(nodes) ? nodes : [];

  // Circles chips: array means filter is active.
  //   [] → no categories selected → show nobody (graph still shows "you")
  //   all chips on → everyone in Circles (including uncategorized)
  //   subset → group chips cover whole professional/personal; subtype chips match exact values
  // null/undefined → skip (Connections view)
  if (Array.isArray(relationshipFilters)) {
    let selectedIds = normalizeRelationshipFilterIds(relationshipFilters);
    // Legacy single-select ("All" | Professional | …) still accepted.
    if (selectedIds.length === 0 && relationshipFilter && relationshipFilter !== "All") {
      selectedIds = normalizeRelationshipFilterIds([relationshipFilter]);
    }
    // Both parent groups on ⇒ full Circles (including uncategorized "Other").
    const bothGroupsSelected = selectedIds.includes("professional") && selectedIds.includes("personal");
    const allCategoriesSelected = RELATIONSHIP_CHIP_OPTIONS.every((id) => selectedIds.includes(id));
    if (selectedIds.length === 0) {
      filtered = [];
    } else if (!bothGroupsSelected && !allCategoriesSelected) {
      const allowedGroups = new Set();
      const allowedValues = new Set();
      for (const id of selectedIds) {
        const def = RELATIONSHIP_CHIP_BY_ID[id];
        if (!def) continue;
        def.groups.forEach((g) => allowedGroups.add(g));
        def.values.forEach((v) => allowedValues.add(v));
      }
      filtered = filtered.filter((node) => {
        const value = normalizeRelationship(node.circle_relationship);
        const group = relationshipGroup(node.circle_relationship);
        // Group chip alone is enough — no need to also select its subsections.
        if (group && allowedGroups.has(group)) return true;
        if (value && allowedValues.has(value)) return true;
        return false;
      });
    }
  }

  const fromDate = parseFilterDate(dateFrom);
  const toDate = parseFilterDate(dateTo);
  if (fromDate || toDate) {
    filtered = filtered.filter((node) => {
      const circleDate = parseFilterDate(node.circle_date || node.profile_personal_joined_timestamp);
      if (!circleDate) return false;
      if (fromDate && circleDate < fromDate) return false;
      if (toDate && circleDate > toDate) return false;
      return true;
    });
  }

  const locationQuery = String(locationFilter || "")
    .trim()
    .toLowerCase();
  if (locationQuery) {
    filtered = filtered.filter((node) => {
      const city = (node.circle_city || "").trim();
      const state = (node.circle_state || "").trim();
      const combined = [city, state].filter(Boolean).join(", ");
      const haystack = [city, state, combined].join(" ").toLowerCase();
      return haystack.includes(locationQuery);
    });
  }

  if (eventFilter !== "All") {
    filtered = filtered.filter((node) => (node.circle_event || "").trim() === eventFilter);
  }

  const notesQuery = String(notesFilter || "")
    .trim()
    .toLowerCase();
  if (notesQuery) {
    filtered = filtered.filter((node) => (node.circle_note || "").toLowerCase().includes(notesQuery));
  }

  if (introducedByFilter !== "All") {
    filtered = filtered.filter((node) => (node.circle_introduced_by || "").trim() === introducedByFilter);
  }

  if (searchMatchUids) {
    filtered = filtered.filter((node) => searchMatchUids.has(String(node.network_profile_personal_uid || "").trim()));
  }

  return filtered;
}

async function resolveProfileUidForNetwork(overrideUid, profileUidState) {
  let uid = overrideUid;
  if (!uid) {
    try {
      const directUid = await AsyncStorage.getItem("profile_uid");
      if (directUid) {
        try {
          const parsed = JSON.parse(directUid);
          uid = typeof parsed === "string" ? parsed : String(parsed);
        } catch (e) {
          uid = String(directUid).trim();
        }
      } else {
        uid = profileUidState;
      }
    } catch (e) {
      uid = profileUidState;
    }
  }
  return String(uid || "").trim();
}

function networkListFetchOptions() {
  return Platform.OS === "web"
    ? {
        method: "GET",
        mode: "cors",
        credentials: "omit",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        cache: "no-cache",
      }
    : {
        method: "GET",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
      };
}

const connectionFilterModalStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  sheet: {
    borderRadius: 16,
    width: "100%",
    maxWidth: 420,
    borderWidth: 1,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "800",
    flex: 1,
    paddingRight: 8,
  },
});

const NEARBY_RADIUS_MIN = 1;
const NEARBY_RADIUS_MAX = 12500; // ~half Earth circumference in miles
const NEARBY_THUMB = 22;
const LOG_MIN = Math.log(NEARBY_RADIUS_MIN);
const LOG_MAX = Math.log(NEARBY_RADIUS_MAX);

function snapMiles(raw) {
  if (raw < 10) return Math.round(raw);
  if (raw < 100) return Math.round(raw / 5) * 5;
  if (raw < 1000) return Math.round(raw / 25) * 25;
  return Math.round(raw / 100) * 100;
}

function formatMiles(miles) {
  return miles >= 1000 ? `${miles.toLocaleString()} mi` : `${miles} mi`;
}

function NearbyRadiusSlider({ value, onChange, onRelease, darkMode }) {
  const trackRef = useRef(200);
  const startXRef = useRef(0);
  const grantedRef = useRef(false);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onReleaseRef = useRef(onRelease);
  useEffect(() => {
    valueRef.current = value;
  });
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onReleaseRef.current = onRelease;
  });

  const mileToX = (miles) => {
    if (miles == null) return 0;
    const usable = Math.max(1, trackRef.current - NEARBY_THUMB);
    return ((Math.log(Math.max(NEARBY_RADIUS_MIN, miles)) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * usable;
  };

  const xToMile = (x) => {
    const usable = Math.max(1, trackRef.current - NEARBY_THUMB);
    const pct = x / usable;
    if (pct <= 0.005) return null;
    return snapMiles(Math.exp(LOG_MIN + Math.max(0, Math.min(1, pct)) * (LOG_MAX - LOG_MIN)));
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        grantedRef.current = true;
        const tapX = e.nativeEvent.locationX - NEARBY_THUMB / 2;
        const clamped = Math.max(0, Math.min(trackRef.current - NEARBY_THUMB, tapX));
        startXRef.current = clamped;
        onChangeRef.current(xToMile(clamped));
      },
      onPanResponderMove: (_, gs) => {
        const newX = Math.max(0, Math.min(trackRef.current - NEARBY_THUMB, startXRef.current + gs.dx));
        onChangeRef.current(xToMile(newX));
      },
      onPanResponderRelease: () => {
        if (!grantedRef.current) return;
        grantedRef.current = false;
        onReleaseRef.current?.();
      },
      // MapView / layout on web steals the responder; do not treat that as a slider change.
      onPanResponderTerminate: () => {
        grantedRef.current = false;
      },
    }),
  ).current;

  const thumbX = mileToX(value);

  return (
    <View
      style={nearbySliderStyles.track}
      onLayout={(e) => {
        trackRef.current = e.nativeEvent.layout.width;
      }}
      {...panResponder.panHandlers}
    >
      <View style={[nearbySliderStyles.rail, darkMode && nearbySliderStyles.railDark]} />
      {value != null && <View style={[nearbySliderStyles.fill, { width: thumbX + NEARBY_THUMB / 2 }]} />}
      <View style={[nearbySliderStyles.thumb, { left: thumbX }, darkMode && nearbySliderStyles.thumbDark]} />
    </View>
  );
}

const nearbySliderStyles = StyleSheet.create({
  track: { flex: 1, height: NEARBY_THUMB, justifyContent: "center", position: "relative" },
  rail: { height: 4, backgroundColor: "#ddd", borderRadius: 2, position: "absolute", left: 0, right: 0 },
  railDark: { backgroundColor: "#444" },
  fill: { height: 4, backgroundColor: "#AF52DE", borderRadius: 2, position: "absolute", left: 0 },
  thumb: {
    width: NEARBY_THUMB,
    height: NEARBY_THUMB,
    borderRadius: NEARBY_THUMB / 2,
    backgroundColor: "#AF52DE",
    borderWidth: 2,
    borderColor: "#fff",
    position: "absolute",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.3,
    shadowRadius: 2,
    elevation: 3,
  },
  thumbDark: { borderColor: "#2a2a2a" },
});

/** Pretty-print AsyncStorage values when JSON; otherwise return as string. */
function formatAsyncStorageDisplayValue(raw) {
  if (raw == null) return "null";
  const asString = String(raw);
  try {
    return JSON.stringify(JSON.parse(asString), null, 2);
  } catch {
    return asString;
  }
}

const NEARBY_LOCATION_EXPIRED_MSG = "Your location has expired. Use the menu above to update your nearby location.";
const EXCHANGE_CONTACT_INFO_STORAGE_KEY = "exchange_contact_info_enabled";

function isExchangeContactInfoEnabled(storedValue) {
  return storedValue !== "false";
}

const ConnectScreen = ({ navigation }) => {
  const route = useRoute();
  const { darkMode } = useDarkMode();
  const { unreadMessageCount, syncUnreadFromConversations, refreshUnreadFromServer } = useUnread();
  const unreadMessageCountRef = useRef(0);
  unreadMessageCountRef.current = unreadMessageCount;
  const { businesses, refreshFromSession } = useSessionBusinesses();
  const [storageData, setStorageData] = useState([]);
  const [networkData, setNetworkData] = useState([]);
  const [groupedNetwork, setGroupedNetwork] = useState({});
  /** Last loaded connections graph (persists separately from circles). */
  const [connectionsNetworkCache, setConnectionsNetworkCache] = useState([]);
  /** Last loaded circles list. */
  const [circlesNetworkCache, setCirclesNetworkCache] = useState([]);
  const [connectDirectlyPrepareLoading, setConnectDirectlyPrepareLoading] = useState(false);
  const [profileUid, setProfileUid] = useState("");
  const [degree, setDegree] = useState("2");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [viewMode, setViewMode] = useState("list");
  const [userProfileData, setUserProfileData] = useState(null);
  const [qrCodeData, setQrCodeData] = useState("");
  const [qrCodeDataObject, setQrCodeDataObject] = useState(null); // Store parsed QR code data object for display
  const [qrLinkCopied, setQrLinkCopied] = useState(false);
  /** Ably `connection.state` and `Channel.state` (exact strings from the SDK) */
  const [ablyConnectionStatus, setAblyConnectionStatus] = useState("—");
  const [ablyChannelStatus, setAblyChannelStatus] = useState("—");
  /** Channel name this screen subscribed to, e.g. /110-000016 */
  const [ablyListeningChannel, setAblyListeningChannel] = useState("");
  /** `null` = no active token for display; string = obscured credential from Ably auth. */
  const [ablyTokenObscured, setAblyTokenObscured] = useState(null);
  const [ablyMessageReceived, setAblyMessageReceived] = useState(null); // Store Ably message received info: { channel, message, timestamp }
  const ablyNewConnectionHandlerRef = useRef(null);
  const ablyAnyMessageHandlerRef = useRef(null);
  const ablyNetworkChannelRef = useRef(null);
  const ablyStateSyncCleanupRef = useRef(null);
  const qrLinkCopiedTimeoutRef = useRef(null);
  const [formSwitchEnabled, setFormSwitchEnabled] = useState(true); // Exchange Contact Info: on by default when others scan your QR code
  const formSwitchEnabledRef = React.useRef(true); // Ref to track current value for Ably callback
  const [showDebugBlocks, setShowDebugBlocks] = useState(false); // Toggle visibility of QR Code Contains and Ably Messages Received blocks
  const [settingsDebugModeEnabled, setSettingsDebugModeEnabled] = useState(false); // Settings → Debug Mode (requires SHOW_NETWORK_DEBUG_UI)
  const [showAsyncStorage, setShowAsyncStorage] = useState(false);
  /** Per-key expand/collapse for Async Storage debug rows (key → expanded). */
  const [expandedStorageKeys, setExpandedStorageKeys] = useState({});
  /** Circles multi-select: Professional / Personal. Empty = show only you. */
  /** Default Circles: both groups on (covers all subtypes without selecting each). */
  const [relationshipFilters, setRelationshipFilters] = useState(() => ["professional", "personal"]);
  const [dateFrom, setDateFrom] = useState(""); // YYYY-MM-DD or ""
  const [dateTo, setDateTo] = useState(""); // YYYY-MM-DD or ""
  /** all | day | week | month | custom — drives Connection Date chips. */
  const [datePreset, setDatePreset] = useState("all");
  /** "all" or numeric string — max connections shown after filters (newest first). */
  const [connectionLimit, setConnectionLimit] = useState("25");
  const [activeDatePicker, setActiveDatePicker] = useState(null); // "from" | "to" | null
  const [locationFilter, setLocationFilter] = useState("");
  const [eventFilter, setEventFilter] = useState("All");
  const [availableEvents, setAvailableEvents] = useState([]);
  const [notesFilter, setNotesFilter] = useState("");
  const [introducedByFilter, setIntroducedByFilter] = useState("All");
  const [availableIntroducedBy, setAvailableIntroducedBy] = useState([]);
  /** Which single filter list is open: event | introduced */
  const [filterModalKind, setFilterModalKind] = useState(null);
  /** Advanced filters start collapsed; most people use Connection Date + search. */
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  const applyDatePreset = useCallback((preset) => {
    setDatePreset(preset);
    const { from, to } = dateRangeForPreset(preset);
    setDateFrom(from);
    setDateTo(to);
  }, []);

  const onDateFromChange = useCallback((value) => {
    setDateFrom(value);
    setDatePreset(value || dateTo ? "custom" : "all");
  }, [dateTo]);

  const onDateToChange = useCallback((value) => {
    setDateTo(value);
    setDatePreset(value || dateFrom ? "custom" : "all");
  }, [dateFrom]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatchUids, setSearchMatchUids] = useState(null);
  const [networkSearchLoading, setNetworkSearchLoading] = useState(false);
  const [activeView, setActiveView] = useState("connections"); // "connections" or "circles" - default to connections
  const activeViewRef = React.useRef(activeView);
  activeViewRef.current = activeView;
  const graphIframeContainerRef = useRef(null);
  const graphIframeRef = useRef(null);
  const graphWebViewRef = useRef(null);
  const connectScrollRef = useRef(null);
  const networkSearchBarRef = useRef(null);
  const connectScrollOffsetRef = useRef(0);
  const networkSearchFocusedRef = useRef(false);

  const [showFeedbackPopup, setShowFeedbackPopup] = useState(false);
  const openConnectWithMeRef = useRef(null);
  const [showViewMyNetwork, setShowViewMyNetwork] = useState(true);
  /** Bumped on each screen focus so debounced fetch runs once per visit (avoids duplicate immediate refetch). */
  const [focusTick, setFocusTick] = useState(0);
  const [showMessages, setShowMessages] = useState(() => readConnectUiExpandMemory()?.showMessages === true);
  const showMessagesRef = useRef(false);
  const [conversations, setConversations] = useState([]);
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [showMessagesMenu, setShowMessagesMenu] = useState(false);
  const [messagesOff, setMessagesOff] = useState(false);
  const [blockedUids, setBlockedUids] = useState(new Set());
  const [blockedList, setBlockedList] = useState([]);
  const [showBlockedManager, setShowBlockedManager] = useState(false);
  const [openRowMenuUid, setOpenRowMenuUid] = useState(null);
  const [rowMenuAnchor, setRowMenuAnchor] = useState(null);
  const rowMenuButtonRefs = useRef({});

  const [showNearby, setShowNearby] = useState(() => readConnectUiExpandMemory()?.showNearby === true);
  const [showNearbyMenu, setShowNearbyMenu] = useState(false);
  const [showNearbyPrivacyModal, setShowNearbyPrivacyModal] = useState(false);
  const [showNearbyLocationPickerModal, setShowNearbyLocationPickerModal] = useState(false);
  const [shareLocationWarningVisible, setShareLocationWarningVisible] = useState(false);
  const [storedNearbyCoords, setStoredNearbyCoords] = useState({ lat: null, lng: null, updatedAt: null });
  const [nearbySettings, setNearbySettings] = useState(INITIAL_NEARBY_SETTINGS);
  const [nearbyUsers, setNearbyUsers] = useState([]);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [nearbyError, setNearbyError] = useState(null);
  const [nearbySharingActive, setNearbySharingActive] = useState(false);
  const [myNearbyLocation, setMyNearbyLocation] = useState(null);
  const [ignoredNearbyUids, setIgnoredNearbyUids] = useState(new Set());
  const [nearbyRadiusMiles, setNearbyRadiusMiles] = useState(null);
  const [nearbySearchQuery, setNearbySearchQuery] = useState("");
  const nearbyRadiusMilesRef = useRef(null);
  const showNearbyRef = useRef(false);
  const fetchNearbyUsersRef = useRef(async () => {});
  const nearbyFetchInFlightRef = useRef(false);
  const nearbyFetchQueuedRef = useRef(null);
  const nearbySharingActiveRef = useRef(false);
  // { [deg]: boolean } - undefined/true = expanded; seeded from session memory when Connect remounts
  const [expandedDegrees, setExpandedDegrees] = useState(() => {
    const m = readConnectUiExpandMemory()?.expandedDegrees;
    return m && typeof m === "object" ? m : {};
  });

  // Who Viewed My Profile
  const [profileViewers, setProfileViewers] = useState([]);
  const [viewersLoading, setViewersLoading] = useState(false);
  const [showProfileViewers, setShowProfileViewers] = useState(() => readConnectUiExpandMemory()?.showProfileViewers === true);
  const [viewersSelectedAccount, setViewersSelectedAccount] = useState("personal");
  const [showViewersAccountDropdown, setShowViewersAccountDropdown] = useState(false);
  const [showProfileViewersMenu, setShowProfileViewersMenu] = useState(false);
  const [profileViewersCardMode, setProfileViewersCardMode] = useState("micro");
  const [viewersDaysAgo, setViewersDaysAgo] = useState("30");
  const [connectDirectlyVisible, setConnectDirectlyVisible] = useState(false);

  const connectDirectlyMergedNetworkData = useMemo(() => mergeNetworkNodesForReferral(connectionsNetworkCache, circlesNetworkCache), [connectionsNetworkCache, circlesNetworkCache]);

  const filteredProfileViewers = useMemo(() => {
    const maxDays = viewersDaysAgo === "all" ? null : Math.max(0, parseInt(viewersDaysAgo, 10) || 0);
    if (maxDays == null) return profileViewers;
    return profileViewers.filter((viewer) => {
      const days = daysSinceProfileView(viewer.view_timestamp);
      return days != null && days <= maxDays;
    });
  }, [profileViewers, viewersDaysAgo]);

  const fetchProfileViewers = async (accountId) => {
    try {
      setViewersLoading(true);
      const id = accountId || (await AsyncStorage.getItem("profile_uid"));
      if (!id) return;
      const response = await fetch(`${PROFILE_VIEWS_ENDPOINT}/${id}`);
      if (response.ok) {
        const data = await response.json();
        setProfileViewers(() => {
          const raw = data.viewers || [];
          const seen = new Set();
          return raw.filter((viewer) => {
            const id = String(viewer.view_viewer_id || "").trim();
            if (!id || seen.has(id)) return false;
            seen.add(id);
            return true;
          });
        });
      } else {
        setProfileViewers([]);
      }
    } catch (e) {
      console.warn("ConnectScreen - Failed to fetch viewers:", e);
      setProfileViewers([]);
    } finally {
      setViewersLoading(false);
    }
  };

  const networkFeedbackInstructions = "Instructions for Connect";

  //Define custom questions for the Network page
  const networkFeedbackQuestions = ["Connect - Question 1?", "Connect - Question 2?", "Connect - Question 3?"];

  // Load persisted Network screen settings
  const loadNetworkSettings = async () => {
    try {
      console.log("📥 Loading Network screen settings from AsyncStorage...");
      const [
        showAsyncStorageValue,
        degreeValue,
        viewModeValue,
        networkDataValue,
        groupedNetworkValue,
        activeViewValue,
        showViewMyNetworkValue,
        dateFilterValue,
        dateFromValue,
        dateToValue,
        locationFilterValue,
        eventFilterValue,
        notesFilterValue,
        introducedByFilterValue,
        connectionLimitValue,
        datePresetValue,
        settingsDebugModeValue,
        connectionsDataStr,
        circlesDataStr,
        groupedConnectionsStr,
        groupedCirclesStr,
        connectUiExpandStr,
      ] = await Promise.all([
        AsyncStorage.getItem("network_showAsyncStorage"),
        AsyncStorage.getItem("network_degree"),
        AsyncStorage.getItem("network_viewMode"),
        AsyncStorage.getItem("network_data"),
        AsyncStorage.getItem("network_grouped"),
        AsyncStorage.getItem("network_activeView"),
        AsyncStorage.getItem("network_showViewMyNetwork"),
        AsyncStorage.getItem("network_dateFilter"),
        AsyncStorage.getItem("network_dateFrom"),
        AsyncStorage.getItem("network_dateTo"),
        AsyncStorage.getItem("network_locationFilter"),
        AsyncStorage.getItem("network_eventFilter"),
        AsyncStorage.getItem("network_notesFilter"),
        AsyncStorage.getItem("network_introducedByFilter"),
        AsyncStorage.getItem("network_connectionLimit"),
        AsyncStorage.getItem("network_datePreset"),
        AsyncStorage.getItem(SETTINGS_NETWORK_DEBUG_MODE_KEY),
        AsyncStorage.getItem(ASYNC_NETWORK_DATA_CONNECTIONS),
        AsyncStorage.getItem(ASYNC_NETWORK_DATA_CIRCLES),
        AsyncStorage.getItem(ASYNC_NETWORK_GROUPED_CONNECTIONS),
        AsyncStorage.getItem(ASYNC_NETWORK_GROUPED_CIRCLES),
        AsyncStorage.getItem(ASYNC_CONNECT_UI_EXPAND),
      ]);

      console.log("📥 Loaded values:", {
        showAsyncStorage: showAsyncStorageValue,
        degree: degreeValue,
        viewMode: viewModeValue,
        hasNetworkData: networkDataValue !== null,
        hasGroupedNetwork: groupedNetworkValue !== null,
        hasConnectionsKey: connectionsDataStr !== null,
        hasCirclesKey: circlesDataStr !== null,
      });

      if (showAsyncStorageValue !== null) {
        const parsedValue = JSON.parse(showAsyncStorageValue);
        console.log("📥 Setting showAsyncStorage to:", parsedValue);
        setShowAsyncStorage(parsedValue);
      } else {
        console.log("📥 No persisted showAsyncStorage value, using default: false (collapsed)");
      }
      if (degreeValue !== null) {
        console.log("📥 Setting degree to:", degreeValue);
        setDegree(degreeValue);
      } else {
        console.log("📥 No persisted degree value, using default: 2");
      }
      if (viewModeValue === "list" || viewModeValue === "graph") {
        console.log("📥 Setting viewMode to:", viewModeValue);
        setViewMode(viewModeValue);
      } else {
        setViewMode("list");
      }

      if (dateFromValue != null && dateFromValue !== "" && !LEGACY_DATE_FILTER_PRESETS.has(dateFromValue)) {
        setDateFrom(dateFromValue);
      } else if (dateFilterValue != null && dateFilterValue !== "" && !LEGACY_DATE_FILTER_PRESETS.has(dateFilterValue) && parseFilterDate(dateFilterValue)) {
        // Migrate accidental single YYYY-MM-DD stored in old key
        setDateFrom(dateFilterValue);
      }
      if (dateToValue != null && dateToValue !== "" && !LEGACY_DATE_FILTER_PRESETS.has(dateToValue)) {
        setDateTo(dateToValue);
      }
      if (datePresetValue && DATE_PRESET_OPTIONS.some((o) => o.key === datePresetValue)) {
        setDatePreset(datePresetValue);
        if (datePresetValue !== "custom" && datePresetValue !== "all") {
          const { from, to } = dateRangeForPreset(datePresetValue);
          setDateFrom(from);
          setDateTo(to);
        }
      } else if ((dateFromValue && dateFromValue !== "") || (dateToValue && dateToValue !== "")) {
        setDatePreset("custom");
      }
      if (connectionLimitValue && CONNECTION_LIMIT_OPTIONS.some((o) => o.key === connectionLimitValue)) {
        setConnectionLimit(connectionLimitValue);
      }

      if (locationFilterValue !== null) {
        // Legacy exact-match dropdown stored "All"; treat that as empty searchable text.
        setLocationFilter(locationFilterValue === "All" ? "" : locationFilterValue);
      }

      if (eventFilterValue !== null) {
        console.log("📥 Setting eventFilter to:", eventFilterValue);
        setEventFilter(eventFilterValue);
      } else {
        console.log("📥 No persisted eventFilter value, using default: All");
      }

      if (notesFilterValue !== null) {
        setNotesFilter(notesFilterValue === "All" ? "" : notesFilterValue);
      }
      if (introducedByFilterValue !== null) {
        setIntroducedByFilter(introducedByFilterValue);
      }

      const parseNetworkJson = (s) => {
        if (s == null) return null;
        try {
          return JSON.parse(s);
        } catch (e) {
          console.error("❌ Error parsing persisted network JSON:", e);
          return null;
        }
      };

      let connectionsParsed = connectionsDataStr != null ? parseNetworkJson(connectionsDataStr) : null;
      let circlesParsed = circlesDataStr != null ? parseNetworkJson(circlesDataStr) : null;
      let groupedConnectionsParsed = groupedConnectionsStr != null ? parseNetworkJson(groupedConnectionsStr) : null;
      let groupedCirclesParsed = groupedCirclesStr != null ? parseNetworkJson(groupedCirclesStr) : null;

      const legacyParsed = networkDataValue != null ? parseNetworkJson(networkDataValue) : null;
      const legacyGrouped = groupedNetworkValue != null ? parseNetworkJson(groupedNetworkValue) : null;
      const activeForMigrate = activeViewValue === "circles" ? "circles" : "connections";

      if (connectionsParsed == null && legacyParsed != null && Array.isArray(legacyParsed) && activeForMigrate !== "circles") {
        connectionsParsed = legacyParsed;
        groupedConnectionsParsed = legacyGrouped && typeof legacyGrouped === "object" ? legacyGrouped : groupNetworkByDegree(legacyParsed);
        try {
          await AsyncStorage.multiSet([
            [ASYNC_NETWORK_DATA_CONNECTIONS, JSON.stringify(connectionsParsed)],
            [ASYNC_NETWORK_GROUPED_CONNECTIONS, JSON.stringify(groupedConnectionsParsed)],
          ]);
        } catch (migrateErr) {
          console.warn("Network migration to connections keys failed:", migrateErr);
        }
      }
      if (circlesParsed == null && legacyParsed != null && Array.isArray(legacyParsed) && activeForMigrate === "circles") {
        circlesParsed = legacyParsed;
        groupedCirclesParsed = legacyGrouped && typeof legacyGrouped === "object" ? legacyGrouped : { 1: legacyParsed };
        try {
          await AsyncStorage.multiSet([
            [ASYNC_NETWORK_DATA_CIRCLES, JSON.stringify(circlesParsed)],
            [ASYNC_NETWORK_GROUPED_CIRCLES, JSON.stringify(groupedCirclesParsed)],
          ]);
        } catch (migrateErr) {
          console.warn("Network migration to circles keys failed:", migrateErr);
        }
      }

      const connectionsList = Array.isArray(connectionsParsed) ? connectionsParsed : [];
      const circlesList = Array.isArray(circlesParsed) ? circlesParsed : [];
      setConnectionsNetworkCache(connectionsList);
      setCirclesNetworkCache(circlesList);

      const view = activeViewValue === "circles" ? "circles" : "connections";
      if (view === "circles") {
        if (circlesList.length > 0 || circlesDataStr != null) {
          setNetworkData(circlesList);
          setGroupedNetwork(groupedCirclesParsed && typeof groupedCirclesParsed === "object" && Object.keys(groupedCirclesParsed).length > 0 ? groupedCirclesParsed : { 1: circlesList });
        } else if (legacyParsed != null && Array.isArray(legacyParsed) && activeForMigrate === "circles") {
          setNetworkData(legacyParsed);
          setGroupedNetwork(legacyGrouped && typeof legacyGrouped === "object" ? legacyGrouped : { 1: legacyParsed });
        } else {
          setNetworkData([]);
          setGroupedNetwork({});
        }
      } else if (connectionsList.length > 0 || connectionsDataStr != null) {
        setNetworkData(connectionsList);
        setGroupedNetwork(
          groupedConnectionsParsed && typeof groupedConnectionsParsed === "object" && Object.keys(groupedConnectionsParsed).length > 0
            ? groupedConnectionsParsed
            : groupNetworkByDegree(connectionsList),
        );
      } else if (legacyParsed != null && Array.isArray(legacyParsed)) {
        setNetworkData(legacyParsed);
        setGroupedNetwork(legacyGrouped && typeof legacyGrouped === "object" ? legacyGrouped : groupNetworkByDegree(legacyParsed));
      } else {
        setNetworkData([]);
        setGroupedNetwork({});
      }

      if (activeViewValue === "connections" || activeViewValue === "circles") {
        console.log("📥 Loading activeView:", activeViewValue);
        setActiveView(activeViewValue);
      } else {
        console.log("📥 No persisted activeView, using default: connections");
      }

      let persistedShowViewMyNetwork = true;
      if (showViewMyNetworkValue !== null) {
        try {
          persistedShowViewMyNetwork = JSON.parse(showViewMyNetworkValue) === true;
        } catch (e) {
          /* keep default */
        }
      }

      if (settingsDebugModeValue !== null) {
        try {
          setSettingsDebugModeEnabled(JSON.parse(settingsDebugModeValue) === true);
        } catch (e) {
          setSettingsDebugModeEnabled(false);
        }
      } else {
        setSettingsDebugModeEnabled(false);
      }

      // Accordion / degree expand: in-session memory wins (Chat → Connect remount / pre-hydrate
      // toggles). AsyncStorage is only used on cold start when memory is empty.
      const memExpand = readConnectUiExpandMemory();
      let storedExpand = null;
      if (connectUiExpandStr) {
        try {
          const parsed = JSON.parse(connectUiExpandStr);
          if (parsed && typeof parsed === "object") storedExpand = parsed;
        } catch (e) {
          /* keep defaults */
        }
      }
      const expand = memExpand || storedExpand;
      // Inbox-first only when there is unread — do not treat "has any conversation" as unread.
      const hasUnread = unreadMessageCountRef.current > 0;
      if (expand) {
        if (expand.expandedDegrees && typeof expand.expandedDegrees === "object") {
          setExpandedDegrees(expand.expandedDegrees);
        }
        if (!hasUnread && typeof expand.showMessages === "boolean") setShowMessages(expand.showMessages);
        if (!hasUnread && typeof expand.showNearby === "boolean") setShowNearby(expand.showNearby);
        if (typeof expand.showProfileViewers === "boolean") setShowProfileViewers(expand.showProfileViewers);
        // Advanced filters stay collapsed by default (do not restore expanded).
        writeConnectUiExpandMemory(expand);
      }

      if (hasUnread) {
        setShowMessages(true);
        setShowViewMyNetwork(false);
        setShowNearby(false);
      } else {
        setShowViewMyNetwork(persistedShowViewMyNetwork);
      }

      // Mark settings as loaded so we can start saving changes
      setSettingsLoaded(true);
      console.log("✅ Settings loaded, now tracking changes for persistence");
    } catch (e) {
      console.error("❌ Error loading network settings:", e);
    }
  };

  // Track if settings have been loaded to avoid saving defaults
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  /**
   * One-shot flag: when navigating onto Connect, open Messages if there is unread.
   * Cleared after apply so conversation refreshes while staying on Connect do not
   * collapse View My Network.
   */
  const applyUnreadFocusLayoutOnceRef = useRef(false);

  const applyUnreadFocusLayoutIfNeeded = useCallback((unreadCount) => {
    if (!applyUnreadFocusLayoutOnceRef.current) return;
    applyUnreadFocusLayoutOnceRef.current = false;
    if (!(unreadCount > 0)) return;
    setShowMessages(true);
    setShowViewMyNetwork(false);
    setShowNearby(false);
  }, []);

  // Keep in-session expand cache current so Chat → Connect remounts restore UI immediately.
  // Skip the first run on a cold mount (no memory yet) so default {} does not block AsyncStorage hydrate.
  const connectUiExpandSeedSkipRef = useRef(!readConnectUiExpandMemory());
  useEffect(() => {
    if (connectUiExpandSeedSkipRef.current) {
      connectUiExpandSeedSkipRef.current = false;
      return;
    }
    writeConnectUiExpandMemory({
      expandedDegrees,
      showMessages,
      showNearby,
      showProfileViewers,
      showAdvancedFilters,
    });
  }, [expandedDegrees, showMessages, showNearby, showProfileViewers, showAdvancedFilters]);

  // Save Network screen settings when they change (but only after initial load)
  useEffect(() => {
    if (!settingsLoaded) {
      // Don't save on initial render before settings are loaded
      return;
    }
    const connectUiExpand = {
      expandedDegrees,
      showMessages,
      showNearby,
      showProfileViewers,
      showAdvancedFilters,
    };
    writeConnectUiExpandMemory(connectUiExpand);
    const saveSettings = async () => {
      try {
        console.log("💾 Saving Network screen settings:", {
          showAsyncStorage,
          degree,
          viewMode,
          showViewMyNetwork,
          connectUiExpand,
        });
        await Promise.all([
          AsyncStorage.setItem("network_showAsyncStorage", JSON.stringify(showAsyncStorage)),
          AsyncStorage.setItem("network_degree", degree),
          AsyncStorage.setItem("network_viewMode", viewMode),
          AsyncStorage.setItem("network_showViewMyNetwork", JSON.stringify(showViewMyNetwork)),
          AsyncStorage.setItem("network_dateFrom", dateFrom),
          AsyncStorage.setItem("network_dateTo", dateTo),
          AsyncStorage.setItem("network_datePreset", datePreset),
          AsyncStorage.setItem("network_connectionLimit", connectionLimit),
          AsyncStorage.setItem("network_locationFilter", locationFilter),
          AsyncStorage.setItem("network_eventFilter", eventFilter),
          AsyncStorage.setItem("network_notesFilter", notesFilter),
          AsyncStorage.setItem("network_introducedByFilter", introducedByFilter),
          AsyncStorage.setItem(ASYNC_CONNECT_UI_EXPAND, JSON.stringify(connectUiExpand)),
        ]);
        console.log("✅ Network screen settings saved successfully");
      } catch (e) {
        console.error("❌ Error saving network settings:", e);
      }
    };
    saveSettings();
  }, [
    showAsyncStorage,
    degree,
    viewMode,
    showViewMyNetwork,
    dateFrom,
    dateTo,
    datePreset,
    connectionLimit,
    locationFilter,
    eventFilter,
    notesFilter,
    introducedByFilter,
    expandedDegrees,
    showMessages,
    showNearby,
    showProfileViewers,
    showAdvancedFilters,
    settingsLoaded,
  ]);

  // Debounced GET /api/network: settings ready, panel open, connections view, focus/degree change.
  useEffect(() => {
    if (!settingsLoaded || !showViewMyNetwork || activeViewRef.current !== "connections") return;
    const deg = String(degree || "").trim();
    if (!deg || Number(deg) < 1) return;

    const timer = setTimeout(() => {
      fetchNetwork(null, deg);
    }, 400);

    return () => clearTimeout(timer);
  }, [degree, settingsLoaded, showViewMyNetwork, focusTick]);

  useEffect(() => {
    if (!__DEV__) return;
    console.log("🔵 ConnectScreen - data/state changed", {
      profileUid: profileUid || null,
      activeView,
      networkCount: Array.isArray(networkData) ? networkData.length : 0,
      degree,
      loading,
      error: error || null,
    });
  }, [profileUid, activeView, networkData, degree, loading, error]);

  // Extract unique events from network data (unfiltered) for filter dropdowns
  useEffect(() => {
    if (networkData && networkData.length > 0) {
      const events = new Set();
      networkData.forEach((node) => {
        const event = node.circle_event;
        if (event && event.trim() !== "") events.add(event.trim());
      });
      setAvailableEvents(Array.from(events).sort());
    } else {
      setAvailableEvents([]);
    }
  }, [networkData]);

  useEffect(() => {
    if (networkData && networkData.length > 0) {
      const intros = new Set();
      networkData.forEach((node) => {
        const i = (node.circle_introduced_by || "").trim();
        if (i) intros.add(i);
      });
      setAvailableIntroducedBy(Array.from(intros).sort());
    } else {
      setAvailableIntroducedBy([]);
    }
  }, [networkData]);

  const introducedOptionsForModal = useMemo(() => {
    const s = new Set(availableIntroducedBy);
    if (introducedByFilter !== "All") s.add(introducedByFilter);
    return ["All", ...Array.from(s).sort((a, b) => a.localeCompare(b))];
  }, [availableIntroducedBy, introducedByFilter]);

  const locationFilterActive = locationFilter.trim() !== "";
  const notesFilterActive = notesFilter.trim() !== "";
  const dateFilterActive = Boolean(dateFrom || dateTo);

  const activeNetworkFilterChips = useMemo(() => {
    const chips = [];
    if (datePreset !== "all" && datePreset !== "custom") {
      const opt = DATE_PRESET_OPTIONS.find((o) => o.key === datePreset);
      chips.push({
        id: "datePreset",
        label: opt?.label || "Date",
        onClear: () => applyDatePreset("all"),
      });
    } else if (datePreset === "custom" && (dateFrom || dateTo)) {
      const fromLabel = dateFrom ? formatFilterDateLabel(dateFrom) : "…";
      const toLabel = dateTo ? formatFilterDateLabel(dateTo) : "…";
      chips.push({
        id: "dateCustom",
        label: `${fromLabel} – ${toLabel}`,
        onClear: () => applyDatePreset("all"),
      });
    }
    if (locationFilterActive) {
      chips.push({
        id: "location",
        label: locationFilter.trim(),
        onClear: () => setLocationFilter(""),
      });
    }
    if (eventFilter !== "All") {
      chips.push({
        id: "event",
        label: eventFilter,
        onClear: () => setEventFilter("All"),
      });
    }
    if (notesFilterActive) {
      chips.push({
        id: "notes",
        label: `Notes: ${notesFilter.trim()}`,
        onClear: () => setNotesFilter(""),
      });
    }
    if (introducedByFilter !== "All") {
      chips.push({
        id: "introduced",
        label: `Introduced by ${introducedByFilter}`,
        onClear: () => setIntroducedByFilter("All"),
      });
    }
    if (connectionLimit !== "25" && connectionLimit !== "all") {
      chips.push({
        id: "limit",
        label: `Show ${connectionLimit}`,
        onClear: () => setConnectionLimit("25"),
      });
    } else if (connectionLimit === "all") {
      chips.push({
        id: "limit",
        label: "Show all",
        onClear: () => setConnectionLimit("25"),
      });
    }
    return chips;
  }, [
    datePreset,
    dateFrom,
    dateTo,
    locationFilter,
    locationFilterActive,
    eventFilter,
    notesFilter,
    notesFilterActive,
    introducedByFilter,
    connectionLimit,
    applyDatePreset,
  ]);

  const sortedStorageData = useMemo(() => [...storageData].sort(([keyA], [keyB]) => String(keyA).localeCompare(String(keyB))), [storageData]);

  const toggleStorageKeyExpanded = useCallback((key) => {
    setExpandedStorageKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  useEffect(() => {
    const loadAsyncStorage = async () => {
      try {
        const keys = await AsyncStorage.getAllKeys();
        const stores = await AsyncStorage.multiGet(keys);
        setStorageData(stores);
        const profileEntry = stores.find(([key]) => key === "profile_uid");
        if (profileEntry) {
          let uid = profileEntry[1];
          // AsyncStorage.multiGet returns values as strings, but handle edge cases
          if (uid === null || uid === undefined) {
            uid = "";
          } else {
            // Try to parse if it's a JSON string
            try {
              const parsed = JSON.parse(uid);
              if (typeof parsed === "string") {
                uid = parsed;
              } else if (typeof parsed === "object" && parsed !== null) {
                // Extract UID from object
                uid = parsed.profile_uid || parsed.uid || parsed.id || parsed.profile_personal_uid || "";
                console.warn("⚠️ profile_uid was stored as JSON object, extracted:", uid);
              } else {
                uid = String(parsed);
              }
            } catch (e) {
              // Not JSON, use as string
              uid = String(uid).trim();
            }
          }

          uid = String(uid || "").trim();
          console.log("📋 Loaded profile_uid from AsyncStorage:", uid, "Type:", typeof uid);

          if (uid && uid !== "[object Object]") {
            setProfileUid(uid);
          } else {
            console.warn("⚠️ Invalid profile_uid loaded:", uid);
          }
        }

        // Exchange Contact Info: on unless the user has explicitly turned it off
        const exchangeContactSetting = await AsyncStorage.getItem(EXCHANGE_CONTACT_INFO_STORAGE_KEY);
        const isEnabled = isExchangeContactInfoEnabled(exchangeContactSetting);
        setFormSwitchEnabled(isEnabled);
        formSwitchEnabledRef.current = isEnabled;
        if (exchangeContactSetting === null) {
          await AsyncStorage.setItem(EXCHANGE_CONTACT_INFO_STORAGE_KEY, "true");
        }
        console.log("📋 Loaded exchange_contact_info_enabled from AsyncStorage:", isEnabled, "stored:", exchangeContactSetting);
      } catch (e) {
        setStorageData([["error", e.message]]);
      }
    };
    loadAsyncStorage();
  }, []);

  const applyQrFromProfile = useCallback((profileUID, personalUrl) => {
    if (!profileUID && !personalUrl) return;
    const scanUrl = buildConnectScanUrlFromProfile({ profileUid: profileUID, personalUrl });
    if (!scanUrl) return;
    setQrCodeData(scanUrl);
    setQrCodeDataObject({
      type: "everycircle",
      profile_uid: profileUID || null,
      profile_personal_url: personalUrl || null,
      version: "1.0",
      url: scanUrl,
      form_switch_enabled: formSwitchEnabledRef.current,
    });
    console.log("🔗 QR Code URL:", scanUrl);
  }, []);

  const copyQrLink = useCallback(async () => {
    if (!qrCodeData) return;
    try {
      await Clipboard.setStringAsync(qrCodeData);
      setQrLinkCopied(true);
      if (qrLinkCopiedTimeoutRef.current) clearTimeout(qrLinkCopiedTimeoutRef.current);
      qrLinkCopiedTimeoutRef.current = setTimeout(() => setQrLinkCopied(false), 2000);
    } catch (e) {
      Alert.alert("Error", "Could not copy link.");
    }
  }, [qrCodeData]);

  useEffect(() => {
    return () => {
      if (qrLinkCopiedTimeoutRef.current) clearTimeout(qrLinkCopiedTimeoutRef.current);
    };
  }, []);

  const hydrateMyProfileFromSession = useCallback(async () => {
    try {
      let session = await refreshFromSession({ forceRefresh: true });
      const profileId = String(session?.profileUid || profileUid || (await AsyncStorage.getItem("profile_uid")) || "").trim();
      if (!profileId) return;

      let userUid = "";
      try {
        userUid = String((await AsyncStorage.getItem("user_uid")) || "").trim();
      } catch (_) {}

      // Always merge pending OAuth name + photo so Connect with Me shows identity after signup.
      let raw = session?.rawProfile;
      if (!raw || typeof raw !== "object") {
        raw = {
          personal_info: { profile_personal_uid: profileId },
          user_email: session?.userEmail || "",
        };
      }
      let merged = await mergePendingOauthIdentityIntoPayload(raw);
      const pi = merged?.personal_info || {};
      const hasName = Boolean(String(pi.profile_personal_first_name || "").trim() || String(pi.profile_personal_last_name || "").trim());
      const hasPublicImage = Boolean(pi.profile_personal_image && String(pi.profile_personal_image).trim()) && isPersonalAudienceFieldVisible(pi, PERSONAL_AUDIENCE_KEYS.image);

      // If session is still incomplete, refresh from API once and merge OAuth identity again.
      if (!hasName || !hasPublicImage) {
        try {
          const res = await fetch(`${USER_PROFILE_INFO_ENDPOINT}/${profileId}`);
          if (res.ok) {
            const apiUser = await res.json();
            merged = await mergePendingOauthIdentityIntoPayload(apiUser);
          }
        } catch (e) {
          console.warn("ConnectScreen - live profile refresh for MiniCard failed:", e?.message || e);
        }
      }

      if (merged?.personal_info) {
        session = (await saveSessionProfilePayload(merged)) || session;
      }

      const userData = miniCardUserFromSession(session, profileId, userUid);
      if (userData) {
        console.log("[GooglePhoto] Connect MiniCard", {
          firstName: userData.firstName,
          lastName: userData.lastName,
          profileImage: userData.profileImage,
          imageIsPublic: userData.imageIsPublic,
        });
        setUserProfileData(userData);
      }
      setMessagesOff(messagesOffFromSession(session));
      const personalUrl =
        session?.personalInfo?.profile_personal_url ||
        merged?.personal_info?.profile_personal_url ||
        "";
      applyQrFromProfile(profileId, personalUrl);
      initializeAblyChannel(profileId);
    } catch (e) {
      console.warn("ConnectScreen - Failed to hydrate profile from session:", e);
    }
  }, [profileUid, refreshFromSession, applyQrFromProfile]);

  // Load settings + session profile when Connect tab is focused (or re-tapped in footer).
  const reloadConnectScreen = useCallback(() => {
    console.log("Connect screen focused - loading settings...");
    loadNetworkSettings();
    setFocusTick((t) => t + 1);

    const syncProfileUidFromStorage = async () => {
      let currentProfileUid = await AsyncStorage.getItem("profile_uid");
      if (currentProfileUid) {
        try {
          const parsed = JSON.parse(currentProfileUid);
          currentProfileUid = typeof parsed === "string" ? parsed : String(parsed);
        } catch (e) {
          currentProfileUid = String(currentProfileUid).trim();
        }
      } else {
        currentProfileUid = "";
      }
      if (currentProfileUid && currentProfileUid !== profileUid) {
        console.log("Updating profileUid from AsyncStorage:", currentProfileUid);
        setProfileUid(currentProfileUid);
      }
    };
    syncProfileUidFromStorage();
    void hydrateMyProfileFromSession();
  }, [hydrateMyProfileFromSession, profileUid]);

  useFocusEffect(
    React.useCallback(() => {
      reloadConnectScreen();
    }, [reloadConnectScreen]),
  );

  useTabRefresh("Connect", reloadConnectScreen);

  useEffect(() => {
    return subscribeSessionProfile((session) => {
      if (!session?.profileUid) return;
      void (async () => {
        let userUid = "";
        try {
          userUid = String((await AsyncStorage.getItem("user_uid")) || "").trim();
        } catch (_) {}
        const userData = miniCardUserFromSession(session, session.profileUid, userUid);
        if (userData) setUserProfileData(userData);
        setMessagesOff(messagesOffFromSession(session));
      })();
    });
  }, []);

  const initializeAblyChannel = async (profileUidForAbly) => {
    if (!profileUidForAbly) {
      console.warn("⚠️ ConnectScreen - Cannot initialize Ably: no profile_uid");
      return;
    }

    try {
      if (ablyStateSyncCleanupRef.current) {
        try {
          ablyStateSyncCleanupRef.current();
        } catch (_) {}
        ablyStateSyncCleanupRef.current = null;
      }
      // Remove previous handlers before setting a new channel subscription.
      try {
        const prevCh = ablyNetworkChannelRef.current;
        if (prevCh) {
          if (ablyNewConnectionHandlerRef.current) {
            prevCh.unsubscribe("new-connection-opened", ablyNewConnectionHandlerRef.current);
          }
          if (ablyAnyMessageHandlerRef.current) {
            prevCh.unsubscribe(ablyAnyMessageHandlerRef.current);
          }
        }
      } catch (_) {}
      ablyNetworkChannelRef.current = null;

      // Dynamically import Ably - handle web vs native differently
      let Ably;
      const isWeb = Platform.OS === "web";

      try {
        if (isWeb) {
          // On web, try dynamic import or use Ably from window if available
          if (typeof window !== "undefined" && window.Ably) {
            Ably = window.Ably;
            // console.log("✅ ConnectScreen - Ably loaded from window.Ably (web)");
          } else {
            // Try require for web (might work with bundler)
            try {
              Ably = require("ably");
              // console.log("✅ ConnectScreen - Ably module loaded via require (web)");
            } catch (requireError) {
              // Try dynamic import for web
              console.warn("⚠️ ConnectScreen - require() failed on web, trying dynamic import");
              throw new Error("Ably package not available on web. Please install: npm install ably");
            }
          }
        } else {
          // On native, use require
          Ably = require("ably");
          // console.log("✅ ConnectScreen - Ably module loaded (native)");
        }
      } catch (e) {
        const errorMessage = e.message || String(e);
        console.warn("⚠️ ConnectScreen - Ably not available:", errorMessage);
        console.error("❌ ConnectScreen - Ably import error details:", e);
        console.error("❌ ConnectScreen - Platform:", Platform.OS);
        console.error("❌ ConnectScreen - Is Web:", isWeb);

        setAblyMessageReceived({
          channel: `/${profileUidForAbly}`,
          message: "Error: Ably module not found",
          timestamp: new Date().toISOString(),
          error: `Ably not installed or not available on ${Platform.OS}. Please run: npm install ably`,
        });
        return;
      }

      // Verify Ably is actually available
      if (!Ably || !Ably.Realtime) {
        const errorMsg = "Ably module loaded but Realtime class not found";
        console.error("❌ ConnectScreen -", errorMsg);
        setAblyMessageReceived({
          channel: `/${profileUidForAbly}`,
          message: "Error: Ably module incomplete",
          timestamp: new Date().toISOString(),
          error: errorMsg,
        });
        return;
      }

      // console.log("🔵 ConnectScreen - Initializing Ably channel for profile_uid:", profileUid);

      // Old key-based auth (kept for reference):
      // const ablyApiKey = Constants.expoConfig?.extra?.ablyApiKey || process.env.EXPO_PUBLIC_ABLY_API_KEY || EXPO_PUBLIC_ABLY_API_KEY || "";
      // if (!ablyApiKey) {
      //   console.warn("⚠️ ConnectScreen - Ably API key not configured. Please add EXPO_PUBLIC_ABLY_API_KEY to your .env file");
      //   return;
      // }
      // const client = new Ably.Realtime({ key: ablyApiKey });
      const client = createAblyRealtimeClient(profileUidForAbly, {
        onTokenObtained: (obscured) => setAblyTokenObscured(obscured),
      });

      // Create channel name using profile_uid (e.g., /110-000014)
      const channelName = `/${profileUidForAbly}`;
      setAblyListeningChannel(channelName);

      const channel = client.channels.get(channelName);
      ablyNetworkChannelRef.current = channel;

      // Mirror exact Ably `connection.state` and `Channel.state` (see ably-js ConnectionState / ChannelState)
      const onConnectionStateChange = (stateChange) => {
        const state = String(stateChange && stateChange.current != null ? stateChange.current : client.connection.state);
        if (state === "failed" || state === "closed") {
          markAblyTokenNoLongerActive();
          setAblyTokenObscured(null);
        }
        setAblyConnectionStatus(state);
      };
      const onChannelStateChange = (stateChange) => {
        setAblyChannelStatus(String(stateChange && stateChange.current != null ? stateChange.current : channel.state));
      };
      client.connection.on(onConnectionStateChange);
      channel.on(onChannelStateChange);
      setAblyConnectionStatus(String(client.connection.state));
      setAblyChannelStatus(String(channel.state));

      ablyStateSyncCleanupRef.current = () => {
        try {
          client.connection.off(onConnectionStateChange);
        } catch (_) {}
        try {
          channel.off(onChannelStateChange);
        } catch (_) {}
      };

      // Attach to channel
      console.log("🔵 ConnectScreen - Initial channel state:", channel.state);
      console.log("🔵 ConnectScreen - Attaching to channel:", channelName);

      channel.attach((err) => {
        if (err) {
          const msg = String(err?.message || err || "");
          // Intentional teardown / navigation — not actionable.
          if (/connection closed/i.test(msg)) {
            setAblyChannelStatus(String(channel.state));
            return;
          }
          console.error("❌ ConnectScreen - Error attaching to Ably channel:", err);
        } else {
          console.log("✅ ConnectScreen - Ready to receive messages on channel:", channelName);
        }
        setAblyChannelStatus(String(channel.state));
      });

      // Subscribe to messages on this channel
      const newConnectionHandler = async (message) => {
        console.log("📨 ConnectScreen - Received message on channel:", channelName);
        // console.log("📨 ConnectScreen - Message data:", JSON.stringify(message.data, null, 2));
        // console.log("📨 ConnectScreen - Message name:", message.name);

        if (message.data && message.data.message) {
          // console.log("✅ ConnectScreen -", message.data.message);

          // Update state to display message info
          setAblyMessageReceived({
            channel: channelName,
            message: message.data.message,
            timestamp: message.data.timestamp || new Date().toISOString(),
            scanner_profile_uid: message.data.scanner_profile_uid || null,
          });

          // Exchange Contact Info: show same connect modal as the scanner (stay on Network)
          if (formSwitchEnabledRef.current && message.data.scanner_profile_uid) {
            const scannerProfileUid = message.data.scanner_profile_uid;
            const scannerIsNewSignup = Boolean(message.data.scanner_is_new_signup);
            InteractionManager.runAfterInteractions(() => {
              openConnectWithMeRef.current?.(scannerProfileUid, { scannerIsNewSignup });
            });
          } else {
            console.log("🔵 ConnectScreen - Form Switch is OFF or no scanner_profile_uid, not opening connect modal");
          }
        } else {
          console.warn("⚠️ ConnectScreen - Message received but data structure unexpected:", message.data);
        }
      };
      ablyNewConnectionHandlerRef.current = newConnectionHandler;
      channel.subscribe("new-connection-opened", newConnectionHandler);

      // Also subscribe to all messages for debugging
      const anyMessageHandler = (message) => {
        console.log("📨 ConnectScreen - Received ANY message on channel:", channelName);
        // console.log("📨 ConnectScreen - Message name:", message.name);
        // console.log("📨 ConnectScreen - Message data:", JSON.stringify(message.data, null, 2));
      };
      ablyAnyMessageHandlerRef.current = anyMessageHandler;
      channel.subscribe(anyMessageHandler);
    } catch (error) {
      console.error("❌ ConnectScreen - Error initializing Ably:", error);
    }
  };

  // Unsubscribe and remove this screen's state listeners on unmount only (do not close shared client).
  useEffect(() => {
    return () => {
      if (ablyStateSyncCleanupRef.current) {
        try {
          ablyStateSyncCleanupRef.current();
        } catch (_) {}
        ablyStateSyncCleanupRef.current = null;
      }
      const ch = ablyNetworkChannelRef.current;
      try {
        if (ch) {
          if (ablyNewConnectionHandlerRef.current) {
            ch.unsubscribe("new-connection-opened", ablyNewConnectionHandlerRef.current);
          }
          if (ablyAnyMessageHandlerRef.current) {
            ch.unsubscribe(ablyAnyMessageHandlerRef.current);
          }
        }
      } catch (_) {}
      ablyNetworkChannelRef.current = null;
      setAblyConnectionStatus("—");
      setAblyChannelStatus("—");
      setAblyListeningChannel("");
      setAblyTokenObscured(null);
    };
  }, []);

  // Keep token row in sync when JWT `exp` passes (Ably may refresh in the background separately).
  useEffect(() => {
    if (!ablyListeningChannel) {
      return undefined;
    }
    const id = setInterval(() => {
      setAblyTokenObscured(getAblyTokenObscuredIfStillValid());
    }, 5000);
    return () => clearInterval(id);
  }, [ablyListeningChannel]);

  const openConnectWithMe = useCallback(
    (profileUid, options = {}) => {
      if (!profileUid) return;
      navigation.navigate("ConnectWithMe", {
        profileUid,
        mode: "scan",
        scannerIsNewSignup: Boolean(options.scannerIsNewSignup),
      });
    },
    [navigation],
  );

  useEffect(() => {
    openConnectWithMeRef.current = openConnectWithMe;
  }, [openConnectWithMe]);

  const lastHandledScanConnectKeyRef = useRef(null);

  const openConnectFromScanParam = useCallback(
    (uid, scanConnectToken) => {
      if (!uid) return;
      const key = `${uid}:${scanConnectToken ?? ""}`;
      if (lastHandledScanConnectKeyRef.current === key) return;
      lastHandledScanConnectKeyRef.current = key;
      openConnectWithMe(uid);
      navigation.setParams({ scannedProfileUid: undefined, scanConnectToken: undefined });
    },
    [openConnectWithMe, navigation],
  );

  const scanUid = route.params?.scannedProfileUid;
  const scanToken = route.params?.scanConnectToken;

  // Legacy Connect params from older callers — Ably publish is done in goToNetworkForScanConnect or handleQRScanComplete
  useEffect(() => {
    openConnectFromScanParam(scanUid, scanToken);
  }, [scanUid, scanToken, openConnectFromScanParam]);

  useFocusEffect(
    useCallback(() => {
      openConnectFromScanParam(scanUid, scanToken);
    }, [scanUid, scanToken, openConnectFromScanParam]),
  );

  const handleQRScanComplete = async (scanData) => {
    try {
      if (!scanData || !scanData.profile_uid) {
        console.error("Invalid scan data:", scanData);
        return;
      }

      openConnectWithMe(scanData.profile_uid);

      publishNewConnectionOpened(scanData.profile_uid, { message: "QR Code Scanned" }).then((result) => {
        if (result.ok) {
          console.log("✅ ConnectScreen - Ably new-connection-opened published for reciprocal exchange");
        }
      });
    } catch (error) {
      console.error("Error opening Connect With Me after scan:", error);
    }
  };

  // Create vCard format (standard contact card format that QR scanners recognize)
  const createVCard = (data) => {
    const lines = ["BEGIN:VCARD", "VERSION:3.0"];

    // Name (required)
    const fullName = `${data.firstName} ${data.lastName}`.trim();
    if (fullName) {
      lines.push(`FN:${fullName}`);
      lines.push(`N:${data.lastName || ""};${data.firstName || ""};;;`);
    }

    // Organization/Title (using tagLine)
    if (data.tagLine) {
      lines.push(`ORG:${escapeVCardValue(data.tagLine)}`);
    }

    // Location (city, state)
    if (data.city || data.state) {
      lines.push(`ADR;TYPE=home:;;${data.city || ""};${data.state || ""};;;`);
    }

    // Email
    if (data.email) {
      lines.push(`EMAIL:${data.email}`);
    }

    // Phone
    if (data.phoneNumber) {
      // Remove any non-digit characters for phone
      const phone = data.phoneNumber.replace(/\D/g, "");
      lines.push(`TEL:${phone}`);
    }

    // Profile UID as a note
    if (data.profile_uid) {
      lines.push(`NOTE:Profile ID: ${data.profile_uid}`);
    }

    // User UID (the 110 number) as a note - important for identifying the user
    if (data.user_uid) {
      lines.push(`NOTE:User ID: ${data.user_uid}`);
    }

    // Profile Image URL (if available)
    if (data.profileImage) {
      lines.push(`PHOTO;TYPE=URL:${data.profileImage}`);
    }

    lines.push("END:VCARD");
    return lines.join("\n");
  };

  // Escape special characters in vCard values
  const escapeVCardValue = (value) => {
    if (!value) return "";
    return String(value).replace(/\\/g, "\\\\").replace(/,/g, "\\,").replace(/;/g, "\\;").replace(/\n/g, "\\n");
  };

  const pluckMiniCardFields = (apiUser) => {
    const p = apiUser?.personal_info || {};
    const flags = getPersonalDisplayFlags(apiUser);
    let linkedin = "";
    let socialLinks = apiUser?.social_links;
    try {
      if (typeof socialLinks === "string") socialLinks = JSON.parse(socialLinks);
      if (socialLinks && typeof socialLinks === "object") linkedin = String(socialLinks.linkedin || "").trim();
    } catch (_) {
      socialLinks = null;
    }
    return {
      firstName: sanitizeText(p.profile_personal_first_name),
      lastName: sanitizeText(p.profile_personal_last_name),
      tagLine: sanitizeText(p.profile_personal_tag_line || p.profile_personal_tagline),
      city: sanitizeText(p.profile_personal_city || ""),
      state: sanitizeText(p.profile_personal_state || ""),
      email: sanitizeText(apiUser?.user_email),
      phoneNumber: sanitizeText(p.profile_personal_phone_number),
      phoneVerified: p.phone_verified === true || p.phone_verified === 1 || apiUser?.phoneVerified === true,
      profileImage: sanitizeText(p.profile_personal_image ? String(p.profile_personal_image) : ""),
      experience: mapExperienceForMiniCard(apiUser?.experience_info),
      links_info: Array.isArray(apiUser?.links_info) ? apiUser.links_info : [],
      social_links: socialLinks && typeof socialLinks === "object" ? socialLinks : null,
      linkedin,
      showOnline: true,
      ...flags,
    };
  };

  const getParentUid = (n) => {
    if (!n) return null;
    const tryJsonArray = (val) => {
      try {
        const arr = typeof val === "string" ? JSON.parse(val) : val;
        return Array.isArray(arr) && arr.length >= 2 ? arr[arr.length - 2] : null;
      } catch {
        return null;
      }
    };
    return (
      n.parent_uid ||
      n.via_uid ||
      n.source_uid ||
      n.connection_uid ||
      (Array.isArray(n.path) ? (n.path.length >= 2 ? n.path[n.path.length - 2] : null) : null) ||
      tryJsonArray(n.path) ||
      tryJsonArray(n.connection_path) ||
      null
    );
  };

  const fetchConnectionsPayload = useCallback(
    async (overrideProfileUid = null, overrideDegree = null) => {
      const uid = await resolveProfileUidForNetwork(overrideProfileUid, profileUid);
      const deg = String(overrideDegree ?? degree ?? "1").trim();
      if (!uid) {
        throw new Error("No profile UID available");
      }
      const response = await fetch(`${API_BASE_URL}/api/network/${uid}/${deg}`, networkListFetchOptions());
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`HTTP ${response.status}: ${errorText}`);
      }
      const data = await response.json();
      const { nodes: rawNodes, edges } = extractNetworkNodesAndEdges(data);
      if (!Array.isArray(rawNodes)) {
        throw new Error(`Network response missing nodes array (keys: ${data && typeof data === "object" ? Object.keys(data).join(",") : typeof data})`);
      }
      const normalizedNodes = normalizeNetworkApiNodes(rawNodes, edges);
      return normalizedNodes.map((node) => {
        const deleted = isProfileDeleted(node);
        const flags = deleted ? { emailIsPublic: false, phoneIsPublic: false, tagLineIsPublic: false, locationIsPublic: false, imageIsPublic: false } : getPersonalDisplayFlags(node);
        const imageIsPublic = deleted ? false : resolvePersonalImageIsPublic(node);
        const audienceFields = deleted
          ? {}
          : Object.fromEntries(
              Object.values(PERSONAL_AUDIENCE_KEYS)
                .filter((key) => Object.prototype.hasOwnProperty.call(node, key))
                .map((key) => [key, node[key]]),
            );
        const isNew = !deleted && isNewConnection(node);
        const emailRaw = deleted ? "" : node.user_email_id ?? node.user_email ?? node.profile_email_id ?? node.profile_personal_email ?? "";
        return {
          ...node,
          __mc: {
            isDeleted: deleted,
            isNew,
            firstName: deleted ? "" : sanitizeText(node.profile_personal_first_name || ""),
            lastName: deleted ? "" : sanitizeText(node.profile_personal_last_name || ""),
            tagLine: deleted ? "" : sanitizeText(node.profile_personal_tag_line || ""),
            city: deleted ? "" : sanitizeText(node.profile_personal_city || ""),
            state: deleted ? "" : sanitizeText(node.profile_personal_state || ""),
            email: sanitizeText(emailRaw || ""),
            phoneNumber: deleted ? "" : sanitizeText(node.profile_personal_phone_number || ""),
            phoneVerified: !deleted && (node.phone_verified === true || node.phone_verified === 1 || node.phoneVerified === true),
            profileImage: deleted ? "" : sanitizeText(node.profile_personal_image || ""),
            relationship: node.circle_relationship || null,
            experience: deleted ? [] : mapExperienceForMiniCard(node.experience_info || node.experience),
            links_info: deleted ? [] : Array.isArray(node.links_info) ? node.links_info : [],
            social_links: deleted ? null : node.social_links || null,
            emailIsPublic: flags.emailIsPublic,
            phoneIsPublic: flags.phoneIsPublic,
            tagLineIsPublic: flags.tagLineIsPublic,
            locationIsPublic: flags.locationIsPublic,
            experienceIsPublic: flags.experienceIsPublic,
            socialLinksIsPublic: flags.socialLinksIsPublic,
            imageIsPublic,
            personal_info: {
              profile_personal_first_name: deleted ? "" : sanitizeText(node.profile_personal_first_name || ""),
              profile_personal_last_name: deleted ? "" : sanitizeText(node.profile_personal_last_name || ""),
              profile_personal_tag_line: deleted ? "" : sanitizeText(node.profile_personal_tag_line || ""),
              profile_personal_phone_number: deleted ? "" : sanitizeText(node.profile_personal_phone_number || ""),
              profile_personal_image: deleted ? "" : sanitizeText(node.profile_personal_image || ""),
              ...audienceFields,
            },
            is_deleted: deleted,
          },
        };
      });
    },
    [profileUid, degree],
  );

  const fetchCirclesPayload = useCallback(
    async (overrideProfileUid = null) => {
      const uid = await resolveProfileUidForNetwork(overrideProfileUid, profileUid);
      if (!uid) {
        throw new Error("No profile UID available");
      }
      const response = await fetch(`${CIRCLES_ENDPOINT}/${uid}`, networkListFetchOptions());
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`HTTP ${response.status}: ${errorText}`);
      }
      const result = await response.json();
      if (result && result.data && Array.isArray(result.data)) {
        return result.data.map((circle) => {
          const p = circle;
          const deleted = isProfileDeleted(p) || isProfileDeleted(circle);
          const tagLineRaw = deleted ? "" : p.profile_personal_tag_line || p.profile_personal_tagline || "";
          const emailRaw = deleted ? "" : (p.user_email_id ?? p.user_email ?? "");
          const flags = deleted ? { emailIsPublic: false, phoneIsPublic: false, tagLineIsPublic: false, locationIsPublic: false, imageIsPublic: false } : getPersonalDisplayFlags(p);
          const imageIsPublic = deleted ? false : resolvePersonalImageIsPublic(p);
          const audienceFields = deleted
            ? {}
            : Object.fromEntries(
                Object.values(PERSONAL_AUDIENCE_KEYS)
                  .filter((key) => Object.prototype.hasOwnProperty.call(p, key))
                  .map((key) => [key, p[key]]),
              );
          const isNew = !deleted && isNewConnection(circle);
          return {
            ...circle,
            degree: 1,
            __mc: {
              isDeleted: deleted,
              isNew,
              firstName: deleted ? "" : sanitizeText(p.profile_personal_first_name || ""),
              lastName: deleted ? "" : sanitizeText(p.profile_personal_last_name || ""),
              tagLine: sanitizeText(tagLineRaw || ""),
              city: deleted ? "" : sanitizeText(p.profile_personal_city || ""),
              state: deleted ? "" : sanitizeText(p.profile_personal_state || ""),
              email: sanitizeText(emailRaw || ""),
              phoneNumber: deleted ? "" : sanitizeText(p.profile_personal_phone_number || ""),
              phoneVerified: !deleted && (p.phone_verified === true || p.phone_verified === 1 || circle.phoneVerified === true),
              profileImage: deleted ? "" : sanitizeText(p.profile_personal_image ? String(p.profile_personal_image) : ""),
              relationship: circle.circle_relationship || null,
              experience: deleted ? [] : mapExperienceForMiniCard(p.experience_info || p.experience || circle.experience_info),
              links_info: deleted ? [] : Array.isArray(p.links_info) ? p.links_info : [],
              social_links: deleted ? null : p.social_links || null,
              emailIsPublic: flags.emailIsPublic,
              phoneIsPublic: flags.phoneIsPublic,
              tagLineIsPublic: flags.tagLineIsPublic,
              locationIsPublic: flags.locationIsPublic,
              experienceIsPublic: flags.experienceIsPublic,
              socialLinksIsPublic: flags.socialLinksIsPublic,
              imageIsPublic,
              personal_info: {
                profile_personal_first_name: deleted ? "" : sanitizeText(p.profile_personal_first_name || ""),
                profile_personal_last_name: deleted ? "" : sanitizeText(p.profile_personal_last_name || ""),
                profile_personal_tag_line: sanitizeText(tagLineRaw || ""),
                profile_personal_tagline: sanitizeText(tagLineRaw || ""),
                profile_personal_phone_number: deleted ? "" : sanitizeText(p.profile_personal_phone_number || ""),
                profile_personal_image: deleted ? "" : sanitizeText(p.profile_personal_image || ""),
                profile_personal_city: deleted ? "" : sanitizeText(p.profile_personal_city || ""),
                profile_personal_state: deleted ? "" : sanitizeText(p.profile_personal_state || ""),
                ...audienceFields,
              },
              is_deleted: deleted,
            },
            // Circles are all direct contacts — parent is always YOU so the shared graph edge builder works.
            parent_uid: uid,
            network_profile_personal_uid: circle.circle_related_person_id || circle.profile_personal_uid,
          };
        });
      }
      return [];
    },
    [profileUid],
  );

  const fetchNetwork = async (overrideProfileUid = null, overrideDegree = null) => {
    if (__DEV__) {
      console.log("🔵 ConnectScreen - fetchNetwork", { degree: overrideDegree ?? degree });
    }
    // Keep filters / accordion expand state — focus refresh and degree changes must not wipe UI.
    setActiveView("connections");
    setLoading(true);
    setError(null);

    try {
      const formatted = await fetchConnectionsPayload(overrideProfileUid, overrideDegree);
      const grouped = groupNetworkByDegree(formatted);
      setNetworkData(formatted);
      setGroupedNetwork(grouped);
      setConnectionsNetworkCache(formatted);
      try {
        await AsyncStorage.multiSet([
          [ASYNC_NETWORK_DATA_CONNECTIONS, JSON.stringify(formatted)],
          [ASYNC_NETWORK_GROUPED_CONNECTIONS, JSON.stringify(grouped)],
          ["network_data", JSON.stringify(formatted)],
          ["network_grouped", JSON.stringify(grouped)],
          ["network_activeView", "connections"],
        ]);
      } catch (e) {
        console.error("❌ Error saving network data:", e);
      }
    } catch (err) {
      console.error("❌ Fetch failed:", err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const fetchCircle = async () => {
    if (__DEV__) console.log("🔵 ConnectScreen - fetchCircle");
    setActiveView("circles");

    try {
      setLoading(true);
      setError(null);
      const formatted = await fetchCirclesPayload(null);
      const grouped = { 1: formatted };
      setNetworkData(formatted);
      setGroupedNetwork(grouped);
      setCirclesNetworkCache(formatted);
      setError(null);
      try {
        await AsyncStorage.multiSet([
          [ASYNC_NETWORK_DATA_CIRCLES, JSON.stringify(formatted)],
          [ASYNC_NETWORK_GROUPED_CIRCLES, JSON.stringify(grouped)],
          ["network_data", JSON.stringify(formatted)],
          ["network_grouped", JSON.stringify(grouped)],
          ["network_activeView", "circles"],
        ]);
      } catch (e) {
        console.error("❌ Error saving circles data:", e);
      }
    } catch (err) {
      console.error("Error fetching circles:", err);
      setError(err.message || "Failed to fetch circles");
      setNetworkData([]);
      setGroupedNetwork({});
    } finally {
      setLoading(false);
    }
  };

  // When Connect Directly opens, ensure both connections and circles snapshots exist (fetch missing side).
  useEffect(() => {
    if (!connectDirectlyVisible || !settingsLoaded) return;
    let cancelled = false;
    (async () => {
      setConnectDirectlyPrepareLoading(true);
      try {
        const uid = await resolveProfileUidForNetwork(null, profileUid);
        if (!uid) return;

        const degStored = await AsyncStorage.getItem("network_degree");
        const deg = String(degStored || degree || "2").trim() || "2";

        const [connStr, circStr] = await Promise.all([AsyncStorage.getItem(ASYNC_NETWORK_DATA_CONNECTIONS), AsyncStorage.getItem(ASYNC_NETWORK_DATA_CIRCLES)]);

        let connections = null;
        let circles = null;
        if (connStr != null) {
          try {
            connections = JSON.parse(connStr);
          } catch {
            connections = null;
          }
        }
        if (circStr != null) {
          try {
            circles = JSON.parse(circStr);
          } catch {
            circles = null;
          }
        }

        if (connections === null) {
          try {
            const fetched = await fetchConnectionsPayload(null, deg);
            if (cancelled) return;
            connections = fetched;
            const grouped = groupNetworkByDegree(fetched);
            await AsyncStorage.multiSet([
              [ASYNC_NETWORK_DATA_CONNECTIONS, JSON.stringify(fetched)],
              [ASYNC_NETWORK_GROUPED_CONNECTIONS, JSON.stringify(grouped)],
            ]);
            setConnectionsNetworkCache(fetched);
          } catch (e) {
            console.warn("Connect Directly — connections prefetch failed:", e);
            if (!cancelled) {
              await AsyncStorage.multiSet([
                [ASYNC_NETWORK_DATA_CONNECTIONS, "[]"],
                [ASYNC_NETWORK_GROUPED_CONNECTIONS, JSON.stringify({})],
              ]);
              setConnectionsNetworkCache([]);
            }
          }
        } else if (!cancelled) {
          setConnectionsNetworkCache(Array.isArray(connections) ? connections : []);
        }

        if (circles === null) {
          try {
            const fetchedCircles = await fetchCirclesPayload(null);
            if (cancelled) return;
            circles = fetchedCircles;
            const groupedC = { 1: fetchedCircles };
            await AsyncStorage.multiSet([
              [ASYNC_NETWORK_DATA_CIRCLES, JSON.stringify(fetchedCircles)],
              [ASYNC_NETWORK_GROUPED_CIRCLES, JSON.stringify(groupedC)],
            ]);
            setCirclesNetworkCache(fetchedCircles);
          } catch (e) {
            console.warn("Connect Directly — circles prefetch failed:", e);
            if (!cancelled) {
              await AsyncStorage.multiSet([
                [ASYNC_NETWORK_DATA_CIRCLES, "[]"],
                [ASYNC_NETWORK_GROUPED_CIRCLES, JSON.stringify({ 1: [] })],
              ]);
              setCirclesNetworkCache([]);
            }
          }
        } else if (!cancelled) {
          setCirclesNetworkCache(Array.isArray(circles) ? circles : []);
        }
      } catch (outer) {
        console.warn("Connect Directly — prepare failed:", outer);
      } finally {
        if (!cancelled) setConnectDirectlyPrepareLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connectDirectlyVisible, settingsLoaded, profileUid, degree, fetchConnectionsPayload, fetchCirclesPayload]);

  const degreeLabel = (deg) => {
    if (deg === 1) return "1st-Level Connections";
    if (deg === 2) return "2nd-Level Connections";
    if (deg === 3) return "3rd-Level Connections";
    return `${deg}-Level Connections`;
  };

  /** ✅ Build vis-network HTML (hierarchical layout by degree) */
  const generateVisHTML = (data, youId) => {
    const rows = Array.isArray(data) ? data : [];
    const youKey = youId ? String(youId) : "YOU";

    // Get user's profile image if available
    const userImage = userProfileData?.profileImage || "";
    const hasUserImage = userImage && String(userImage).trim() !== "";

    // Visible image for graph nodes: URL present + audience allows display (same as Profile/list).
    // Zero-node logo is branding and stays visible whenever a URL is present.
    const nodeShowsImage = (n) => {
      const nodeUid = String(n?.network_profile_personal_uid || n?.profile_uid || "").trim();
      if (isProfileDeleted(n) || n?.__mc?.isDeleted) return false;
      const img = n?.__mc?.personal_info?.profile_personal_image || n?.__mc?.profileImage || n?.profile_image || "";
      if (!img || String(img).trim() === "") return false;
      if (nodeUid === EVERY_CIRCLE_ZERO_NODE_UID) return true;
      return resolvePersonalDisplayFlag(n?.__mc?.imageIsPublic, n?.__mc || n, PERSONAL_AUDIENCE_KEYS.image);
    };

    // Calculate base size for other nodes (max of image nodes or dot nodes)
    const otherNodeSizes = rows.map((n) => (nodeShowsImage(n) ? 18 : 10));
    const maxOtherSize = otherNodeSizes.length > 0 ? Math.max(...otherNodeSizes) : 18;

    // User's node should be 150% of the max other node size
    const userNodeSize = Math.round(maxOtherSize * 1.5);
    const userNodeBorderWidth = Math.round(userNodeSize * 0.15);

    const userDisplayName = [userProfileData?.firstName, userProfileData?.lastName].filter(Boolean).join(" ").trim() || "You";
    const userNodeLabel = `<b>${escapeVisHtmlLabel(userDisplayName)}</b>`;

    // Current user: purple border ring; image nodes get the ring via borderWidth
    const userNodeColor = { border: NETWORK_GRAPH_PURPLE, background: "#e53935" };

    const nodes = [
      {
        id: youKey,
        label: userNodeLabel,
        shape: hasUserImage ? "circularImage" : "dot",
        image: hasUserImage ? userImage : undefined,
        size: userNodeSize,
        borderWidth: userNodeBorderWidth,
        color: userNodeColor,
        font: { multi: "html", color: "#000000", size: 10 },
        level: 0,
      },
    ];

    const allUids = new Set([youKey]);
    rows.forEach((n) => {
      const uid = String(n.network_profile_personal_uid || n.profile_uid || "").trim();
      if (uid) allUids.add(uid);
    });

    const addedNodeIds = new Set([youKey]);
    rows.forEach((n) => {
      const nodeUid = String(n.network_profile_personal_uid || n.profile_uid || "").trim();
      if (!nodeUid || nodeUid === youKey || addedNodeIds.has(nodeUid)) {
        return;
      }
      addedNodeIds.add(nodeUid);
      const isDeleted = isProfileDeleted(n) || n.__mc?.isDeleted;
      const name = isDeleted ? DELETED_USER_LABEL : n.__mc?.personal_info?.profile_personal_first_name || n.__mc?.firstName || "";
      const last = isDeleted ? "" : n.__mc?.personal_info?.profile_personal_last_name || n.__mc?.lastName || "";
      const emailFallback = isDeleted
        ? ""
        : emailLocalPartLabel(n.__mc?.email || n.user_email_id || n.user_email || n.profile_email_id || n.profile_personal_email);
      const label = isDeleted ? DELETED_USER_LABEL : [name, last].filter(Boolean).join(" ") || emailFallback || "???";

      const img = isDeleted ? "" : n.__mc?.personal_info?.profile_personal_image || n.__mc?.profileImage || n.profile_image || "";
      const isZeroNode = nodeUid === EVERY_CIRCLE_ZERO_NODE_UID;
      const useImage = nodeShowsImage(n);
      const isNew = !isDeleted && !isZeroNode && isNewConnection(n);
      const newBorderWidth = Math.max(3, Math.round((isZeroNode ? userNodeSize : useImage ? 18 : 10) * 0.2));

      let nodeColor;
      if (isZeroNode) {
        nodeColor = { border: NETWORK_GRAPH_PURPLE, background: useImage ? "#ffffff" : NETWORK_GRAPH_PURPLE_FILL_50 };
      } else if (isDeleted) {
        nodeColor = { border: "#bbb", background: "#ccc" };
      } else if (isNew) {
        nodeColor = { border: NETWORK_GRAPH_NEW_GREEN, background: useImage ? "#ffffff" : "#dcfce7" };
      } else if (useImage) {
        nodeColor = undefined;
      } else {
        nodeColor = { border: "#FFFFFF", background: "#e9d4ff" };
      }

      nodes.push({
        id: nodeUid,
        label,
        shape: useImage ? "circularImage" : "dot",
        image: useImage ? img : undefined,
        size: isZeroNode ? userNodeSize : isDeleted ? 10 : useImage ? 18 : 10,
        borderWidth: isZeroNode ? userNodeBorderWidth : isNew ? newBorderWidth : undefined,
        color: nodeColor,
        font: { size: 11, color: isDeleted ? "#888" : "#444" },
        level: Number(n.degree) || 1,
      });
    });

    const edges = [];
    const addedEdgeKeys = new Set();
    rows.forEach((n) => {
      const deg = Number(n.degree) || 1;
      const nodeUid = String(n.network_profile_personal_uid || n.profile_uid || "").trim();
      if (!nodeUid || nodeUid === youKey) {
        return;
      }

      let parent = null;
      const parentCandidate = String(n.parent_uid || "").trim();

      // Prefer BE-provided parent_uid / edges (normalized onto each node).
      if (parentCandidate && parentCandidate !== nodeUid && (allUids.has(parentCandidate) || parentCandidate === youKey)) {
        parent = parentCandidate;
      }

      // Legacy fallbacks only if BE did not supply parent_uid.
      const referredBy = String(n.profile_personal_referred_by || "").trim();
      if (!parent && referredBy && referredBy !== nodeUid && allUids.has(referredBy)) {
        const referredByNode = rows.find((x) => String(x.network_profile_personal_uid || x.profile_uid || "").trim() === referredBy);
        if (referredByNode) {
          const referredByDeg = Number(referredByNode.degree) || 1;
          if (deg === 1) {
            if (referredBy === youKey || referredByDeg === 1) {
              parent = referredBy;
            }
          } else if (referredByDeg === deg - 1) {
            parent = referredBy;
          }
        } else if (referredBy === youKey) {
          parent = youKey;
        }
      }

      if (!parent) {
        try {
          const p = getParentUid(n);
          const pKey = p ? String(p).trim() : "";
          // Reject self-parents (Circles often put the contact uid in connection_uid/etc.).
          if (pKey && pKey !== nodeUid && allUids.has(pKey)) parent = pKey;
        } catch (_) {
          /* ignore */
        }
      }

      if (!parent && deg === 1) {
        parent = youKey;
      }

      if (!parent && deg > 1) {
        const fallbackParent = rows.find((x) => Number(x.degree) === deg - 1);
        const fallbackUid = String(fallbackParent?.network_profile_personal_uid || fallbackParent?.profile_uid || "").trim();
        parent = fallbackUid && allUids.has(fallbackUid) ? fallbackUid : youKey;
      }

      if (parent && parent !== nodeUid) {
        const edgeKey = `${parent}->${nodeUid}`;
        if (addedEdgeKeys.has(edgeKey)) return;
        addedEdgeKeys.add(edgeKey);
        edges.push({
          from: parent,
          to: nodeUid,
          color: { color: deg === 1 ? "#bbbbbb" : "#cccccc" },
          width: deg === 1 ? 3 : 2,
          smooth: true,
        });
      }
    });

    const payload = { nodes, edges };

    // For web, we need to handle message passing differently
    const messageHandler =
      Platform.OS === "web"
        ? `window.addEventListener('message', function(event) {
          if (event.data && event.data.type === 'nodeClick') {
            window.parent.postMessage({ type: 'nodeClick', uid: event.data.uid }, '*');
          }
        });`
        : "";

    return `
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"/>
<style>
  html, body { margin:0; padding:0; width:100%; height:100%; overflow:hidden; background:#ffffff; }
  #mynetwork { width:100%; height:100%; background:#ffffff; }
</style>
<script src="https://unpkg.com/vis-network/standalone/umd/vis-network.min.js"></script>
</head>
<body>
  <div id="mynetwork"></div>
  <script>
    (function() {
      const data = ${JSON.stringify(payload)};
      const container = document.getElementById('mynetwork');

      const options = {
        layout: {
          improvedLayout: true,
          randomSeed: 58  // for consistent layout
        },
        nodes: {
          shapeProperties: { useBorderWithImage: true }
        },
        physics: {
          enabled: true,
          solver: "repulsion",
          repulsion: {
            nodeDistance: 180,     // controls how far apart the rings are
            centralGravity: 0.3,
            springLength: 100,
            springConstant: 0.02,
            damping: 0.15
          },
          stabilization: {
            iterations: 200,
            updateInterval: 25
          }
        },

        edges: {
          color: '#cccccc',
          width: 0.5,
          smooth: { enabled: true, type: 'continuous', roundness: 0.3 }
        },
        interaction: {
          hover: true,
          zoomView: true,
          dragView: true,
          dragNodes: true
        }
      };

      const network = new vis.Network(container, data, options);
      window.__ecNetwork = network;

      network.once('stabilizationIterationsDone', () => {
        network.fit({ animation: { duration: 200 }});
      });

      network.on('click', function(params) {
        if (params && params.nodes && params.nodes.length > 0) {
          const id = params.nodes[0];
          ${
            Platform.OS === "web"
              ? `window.parent.postMessage({ type: 'nodeClick', uid: String(id) }, '*');`
              : `if (id && window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
            window.ReactNativeWebView.postMessage(String(id));
          }`
          }
        }
      });

      window.__ecGraphControl = function(data) {
        if (!data || !window.__ecNetwork) return;
        if (data.type === 'centerGraph') {
          window.__ecNetwork.fit({ animation: { duration: 200 } });
          return;
        }
        if (data.type === 'zoomGraph') {
          var factor = Number(data.factor);
          if (!factor || !isFinite(factor)) return;
          var scale = window.__ecNetwork.getScale() * factor;
          // Keep zoom usable — avoid vanishing / exploding the graph.
          if (scale < 0.05) scale = 0.05;
          if (scale > 8) scale = 8;
          window.__ecNetwork.moveTo({ scale: scale, animation: { duration: 150 } });
        }
      };

      window.addEventListener('message', function(event) {
        window.__ecGraphControl(event && event.data);
      });

      window.addEventListener('resize', () => {
        network.fit({ animation: false });
      });
    })();
  </script>
</body>
</html>
`;
  };

  const filteredNetworkMatches = applyConnectionFilters(networkData, {
    // Circles: pass the chip array (empty = nobody). Connections: null = no relationship filter.
    relationshipFilters: activeView === "circles" ? relationshipFilters : null,
    dateFrom,
    dateTo,
    locationFilter,
    eventFilter,
    notesFilter,
    introducedByFilter,
    searchMatchUids,
  });
  const filteredNetworkSorted = sortConnectionsNewestFirst(filteredNetworkMatches);
  const connectionLimitN = connectionLimit === "all" ? 0 : Math.max(0, parseInt(connectionLimit, 10) || 0);
  const filteredNetworkData = connectionLimitN > 0 ? filteredNetworkSorted.slice(0, connectionLimitN) : filteredNetworkSorted;
  const networkMatchTotal = filteredNetworkMatches.length;
  const networkShowingCount = filteredNetworkData.length;
  const filteredGroupedNetwork = groupNetworkByDegree(filteredNetworkData);
  const filteredGroupedByRelationship = groupNetworkByRelationship(filteredNetworkData);
  const graphHtml = profileUid ? generateVisHTML(filteredNetworkData, profileUid || "YOU") : "";
  const graphHeight = Math.round(Dimensions.get("window").height * 0.75);

  const networkSearchRequestIdRef = useRef(0);

  const runNetworkSearch = useCallback(async (rawQuery) => {
    const q = String(rawQuery || "").trim();
    const requestId = ++networkSearchRequestIdRef.current;
    if (!q) {
      setSearchMatchUids(null);
      setNetworkSearchLoading(false);
      return;
    }
    if (q.length < 2) {
      setSearchMatchUids(new Set());
      setNetworkSearchLoading(false);
      return;
    }
    setNetworkSearchLoading(true);
    try {
      const profiles = await searchReferralProfiles(q);
      if (requestId !== networkSearchRequestIdRef.current) return;
      setSearchMatchUids(new Set(profiles.map((p) => String(p.profile_personal_uid || "").trim()).filter(Boolean)));
    } catch (error) {
      if (requestId !== networkSearchRequestIdRef.current) return;
      console.error("Connect network search failed:", error);
      setSearchMatchUids(new Set());
    } finally {
      if (requestId === networkSearchRequestIdRef.current) {
        setNetworkSearchLoading(false);
      }
    }
  }, []);

  const onNetworkSearch = useCallback(() => {
    void runNetworkSearch(searchQuery);
  }, [runNetworkSearch, searchQuery]);

  // Auto-search as the user types (debounced).
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      networkSearchRequestIdRef.current += 1;
      setSearchMatchUids(null);
      setNetworkSearchLoading(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      void runNetworkSearch(searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, runNetworkSearch]);

  const scrollNetworkSearchToTop = useCallback(() => {
    const bar = networkSearchBarRef.current;
    const scroll = connectScrollRef.current;
    if (!bar || !scroll || typeof bar.measureInWindow !== "function" || typeof scroll.measureInWindow !== "function") {
      return;
    }
    bar.measureInWindow((_x, barY) => {
      scroll.measureInWindow((_sx, scrollY) => {
        const currentOffset = connectScrollOffsetRef.current || 0;
        const targetY = Math.max(0, currentOffset + (barY - scrollY) - 8);
        scroll.scrollTo({ y: targetY, animated: true });
      });
    });
  }, []);

  const onNetworkSearchFocus = useCallback(() => {
    networkSearchFocusedRef.current = true;
    // Wait a beat for the keyboard / layout, then pin the search bar to the top of the scroll view.
    requestAnimationFrame(() => {
      scrollNetworkSearchToTop();
      setTimeout(scrollNetworkSearchToTop, 120);
      setTimeout(scrollNetworkSearchToTop, 320);
    });
  }, [scrollNetworkSearchToTop]);

  const onNetworkSearchBlur = useCallback(() => {
    networkSearchFocusedRef.current = false;
  }, []);

  useEffect(() => {
    const sub = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () => {
      if (networkSearchFocusedRef.current) {
        setTimeout(scrollNetworkSearchToTop, 50);
      }
    });
    return () => sub.remove();
  }, [scrollNetworkSearchToTop]);

  const toggleRelationshipChip = useCallback((chipId) => {
    setRelationshipFilters((prevRaw) => {
      const prev = new Set(normalizeRelationshipFilterIds(prevRaw));
      const def = RELATIONSHIP_CHIP_BY_ID[chipId];
      if (!def) return normalizeRelationshipFilterIds(prevRaw);

      if (def.kind === "group") {
        if (prev.has(chipId)) {
          // Turning a group off also clears its subsections.
          prev.delete(chipId);
          def.childIds.forEach((id) => prev.delete(id));
        } else {
          // Group alone covers subsections — no need to also tap them.
          prev.add(chipId);
          def.childIds.forEach((id) => prev.delete(id));
        }
      } else {
        if (prev.has(chipId)) {
          prev.delete(chipId);
        } else {
          prev.add(chipId);
          // If the parent group is on, drop it so subtype selection is precise.
          const parent = RELATIONSHIP_CHIP_DEFS.find((d) => d.kind === "group" && d.childIds.includes(chipId));
          if (parent) prev.delete(parent.id);
        }
      }

      return RELATIONSHIP_CHIP_OPTIONS.filter((id) => prev.has(id));
    });
  }, []);

  const selectNetworkView = useCallback(
    (view) => {
      if (view !== "connections" && view !== "circles") return;
      if (view === activeView) return;
      setActiveView(view);
      if (view === "circles") {
        // Full Circles graph ↔ both groups selected (covers all subtypes).
        setRelationshipFilters(["professional", "personal"]);
        fetchCircle();
      } else {
        fetchNetwork(null, degree);
      }
    },
    [activeView, degree, fetchCircle, fetchNetwork],
  );

  const openNetworkProfile = useCallback(
    (uid) => {
      if (!uid || uid === (profileUid || "YOU")) return;
      navigation.navigate("Profile", {
        profile_uid: uid,
        returnTo: "Connect",
      });
    },
    [navigation, profileUid],
  );

  const centerNetworkGraph = useCallback(() => {
    if (Platform.OS === "web") {
      try {
        graphIframeRef.current?.contentWindow?.postMessage({ type: "centerGraph" }, "*");
      } catch (_) {}
      return;
    }
    try {
      graphWebViewRef.current?.injectJavaScript(`
        (function() {
          try {
            if (typeof window.__ecGraphControl === "function") {
              window.__ecGraphControl({ type: "centerGraph" });
            }
          } catch (e) {}
          true;
        })();
      `);
    } catch (_) {}
  }, []);

  // Web Focus graph: mount iframe when graphHtml / viewMode changes.
  useEffect(() => {
    if (Platform.OS !== "web" || viewMode !== "graph" || !graphHtml || typeof document === "undefined") return undefined;
    let cancelled = false;
    let rafId = 0;
    const attach = () => {
      if (cancelled) return;
      const domElement = graphIframeContainerRef.current;
      if (!domElement || !domElement.nodeName) {
        rafId = requestAnimationFrame(attach);
        return;
      }
      while (domElement.firstChild) domElement.removeChild(domElement.firstChild);
      const iframe = document.createElement("iframe");
      iframe.setAttribute("srcDoc", graphHtml);
      iframe.setAttribute("title", "Network Graph");
      iframe.style.width = "100%";
      iframe.style.height = "100%";
      iframe.style.border = "none";
      graphIframeRef.current = iframe;
      domElement.appendChild(iframe);
    };
    attach();
    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      graphIframeRef.current = null;
      const domElement = graphIframeContainerRef.current;
      if (domElement && domElement.nodeName) {
        while (domElement.firstChild) domElement.removeChild(domElement.firstChild);
      }
    };
  }, [graphHtml, viewMode]);

  useEffect(() => {
    if (Platform.OS !== "web" || viewMode !== "graph") return undefined;
    const handleMessage = (event) => {
      if (event.data && event.data.type === "nodeClick") {
        openNetworkProfile(event.data.uid);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [openNetworkProfile, viewMode]);

  // Filters "Who's Nearby" results by name against nearbySearchQuery
  const nearbySearchLower = nearbySearchQuery.trim().toLowerCase();
  const matchesNearbySearch = (u) => {
    if (!nearbySearchLower) return true;
    const searchableText = [u.profile_personal_first_name, u.profile_personal_last_name, u.profile_personal_tag_line, u.profile_personal_short_bio].filter(Boolean).join(" ").toLowerCase();
    return searchableText.includes(nearbySearchLower);
  };

  const nearbyMapCenter = useMemo(() => {
    const lat = parseCoordinateValue(myNearbyLocation?.lat ?? storedNearbyCoords?.lat);
    const lng = parseCoordinateValue(myNearbyLocation?.lng ?? storedNearbyCoords?.lng);
    if (lat == null || lng == null) return null;
    return { lat, lng };
  }, [myNearbyLocation, storedNearbyCoords]);

  const NEARBY_IGNORED_KEY = "nearby_ignored_uids";

  const showNearbyExpiredState = useCallback(() => {
    setNearbyError(NEARBY_LOCATION_EXPIRED_MSG);
    setNearbyUsers([]);
    setMyNearbyLocation(null);
    setNearbyLoading(false);
  }, []);

  const fetchNearbyUsers = useCallback(
    async (radiusMiles, { retryOnExpired = true } = {}) => {
      if (nearbyFetchInFlightRef.current) {
        nearbyFetchQueuedRef.current = { radiusMiles, retryOnExpired };
        return;
      }
      nearbyFetchInFlightRef.current = true;
      try {
        const uid = profileUid || (await AsyncStorage.getItem("profile_uid"));
        if (!uid) return;

        const sharingActive = await isNearbySharingActive();
        nearbySharingActiveRef.current = sharingActive;
        setNearbySharingActive(sharingActive);

        if (!sharingActive) {
          if (radiusMiles == null) showNearbyExpiredState();
          return;
        }

        // Reuse the same privacy settings that SettingsScreen persists
        let mode = "everyone";
        try {
          const s = await loadNearbySettings();
          mode = s.receiveFrom || "everyone";
        } catch (_) {}

        // Load ignored UIDs from storage
        try {
          const raw = await AsyncStorage.getItem(NEARBY_IGNORED_KEY);
          if (raw) setIgnoredNearbyUids(new Set(JSON.parse(raw)));
        } catch (_) {}

        const isRadiusRefresh = radiusMiles != null;
        if (!isRadiusRefresh) {
          setNearbyLoading(true);
          setNearbyError(null);
          setNearbyUsers([]);
          setMyNearbyLocation(null);
        }

        // Server nearby TTL can expire while the local 1-hour share session is still on.
        // Refresh GPS first so GET /nearby is not treated as "location expired".
        if (retryOnExpired && !isRadiusRefresh) {
          await refreshLiveLocationIfActive();
        }

        try {
          const radiusMeters = radiusMiles != null ? Math.round(radiusMiles * 1609) : null;
          const radiusParam = radiusMeters != null ? `&radius_meters=${radiusMeters}` : "";
          const res = await fetch(`${NEARBY_USERS_ENDPOINT}/${uid}?mode=${mode}${radiusParam}`);
          const json = await res.json();
          const expiredOnServer = Number(json.code) === 410 || res.status === 410;
          if (Number(json.code) === 200) {
            const raw = json.result || [];
            const seen = new Set();
            const deduped = raw.filter((u) => {
              const id = String(u.profile_personal_uid || "").trim();
              if (!id || seen.has(id)) return false;
              seen.add(id);
              return true;
            });
            setNearbyUsers(deduped);
            const viewer = json.viewer_location;
            const viewerLat = parseCoordinateValue(viewer?.lat ?? viewer?.latitude);
            const viewerLng = parseCoordinateValue(viewer?.lng ?? viewer?.longitude);
            if (viewerLat != null && viewerLng != null) {
              setMyNearbyLocation({ lat: viewerLat, lng: viewerLng });
            }
            setNearbyError(null);
          } else if (expiredOnServer) {
            if (sharingActive && retryOnExpired) {
              nearbyFetchInFlightRef.current = false;
              const patched = await refreshLiveLocationIfActive();
              if (patched) {
                await new Promise((r) => setTimeout(r, 500));
                await fetchNearbyUsers(radiusMiles, { retryOnExpired: false });
                return;
              }
              if (!isRadiusRefresh) {
                setNearbyError(getLastLiveLocationError() || "Couldn't get your location. Turn share live location off and on again.");
              }
            } else if (!isRadiusRefresh) {
              if (sharingActive) {
                setNearbyError(
                  retryOnExpired
                    ? getLastLiveLocationError() || "Couldn't get your location. Turn share live location off and on again."
                    : "Your location was sent, but nearby people aren't available yet. Close and reopen Who's Nearby.",
                );
              } else {
                setNearbyError(NEARBY_LOCATION_EXPIRED_MSG);
              }
            }
          } else {
            if (!isRadiusRefresh) setNearbyError(json.message || "Could not fetch nearby users.");
          }
        } catch (_) {
          if (!isRadiusRefresh) setNearbyError("Network error. Please try again.");
        }
        if (!isRadiusRefresh) setNearbyLoading(false);
      } finally {
        nearbyFetchInFlightRef.current = false;
        const queued = nearbyFetchQueuedRef.current;
        nearbyFetchQueuedRef.current = null;
        if (queued) {
          void fetchNearbyUsers(queued.radiusMiles, { retryOnExpired: queued.retryOnExpired });
        }
      }
    },
    [profileUid, showNearbyExpiredState],
  );

  useEffect(() => {
    fetchNearbyUsersRef.current = fetchNearbyUsers;
  }, [fetchNearbyUsers]);

  useEffect(() => {
    showNearbyRef.current = showNearby;
  }, [showNearby]);

  useEffect(() => {
    return subscribeNearbySettings(setNearbySettings);
  }, []);

  useEffect(() => {
    return subscribeStoredNearbyCoords(setStoredNearbyCoords);
  }, []);

  useEffect(() => {
    return subscribeLiveLocationSharingStatus(({ active }) => {
      const wasActive = nearbySharingActiveRef.current;
      nearbySharingActiveRef.current = active;
      setNearbySharingActive(active);
      if (!showNearbyRef.current) return;
      if (!active && wasActive) {
        showNearbyExpiredState();
      }
    });
  }, [showNearbyExpiredState]);

  const ignoreNearbyUser = async (uid) => {
    const next = new Set(ignoredNearbyUids);
    next.add(uid);
    setIgnoredNearbyUids(next);
    try {
      await AsyncStorage.setItem(NEARBY_IGNORED_KEY, JSON.stringify([...next]));
    } catch (_) {}
  };

  const unignoreNearbyUser = async (uid) => {
    const next = new Set(ignoredNearbyUids);
    next.delete(uid);
    setIgnoredNearbyUids(next);
    try {
      await AsyncStorage.setItem(NEARBY_IGNORED_KEY, JSON.stringify([...next]));
    } catch (_) {}
  };

  const toggleShareLiveLocation = async () => {
    setShowNearbyMenu(false);
    if (nearbySharingActive) {
      await stopLiveLocationSharing();
    } else {
      setShareLocationWarningVisible(true);
    }
  };

  const confirmShareLiveLocation = async () => {
    setNearbyError(null);
    if (showNearbyRef.current) setNearbyLoading(true);
    const patched = await startLiveLocationSharing();
    setShareLocationWarningVisible(false);
    if (showNearbyRef.current) {
      if (patched) {
        void fetchNearbyUsersRef.current(nearbyRadiusMilesRef.current);
      } else {
        setNearbyLoading(false);
        setNearbyError(getLastLiveLocationError() || "Couldn't get your location. Allow location when prompted, then try again.");
      }
    }
  };

  const conversationsFetchIdRef = useRef(0);

  const fetchConversations = useCallback(async () => {
    const session = await getSessionProfile();
    const uid = (profileUid || session?.profileUid || (await AsyncStorage.getItem("profile_uid")) || "").trim();
    if (!uid) return;
    const fetchId = ++conversationsFetchIdRef.current;
    // Only spin when we have nothing to show — keep existing threads visible during refresh.
    if (conversationsRef.current.length === 0) {
      setConversationsLoading(true);
    }
    try {
      const res = await fetch(`${CHAT_CONVERSATIONS_ENDPOINT}/${encodeURIComponent(uid)}`, {
        headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
      });
      if (fetchId !== conversationsFetchIdRef.current) return;
      if (!res.ok) {
        // Keep the current list; a failed refresh must not wipe Messages.
        return;
      }
      const json = await res.json();
      if (fetchId !== conversationsFetchIdRef.current) return;
      // Option A: BE embeds peer name/email/image on each row — no per-peer userprofileinfo.
      const list = normalizeConversationsResponse(json, uid);
      if (fetchId !== conversationsFetchIdRef.current) return;
      setConversations(list);
      // Conversations list is the thread-level source of truth for the red-dot / "(N Unread)" badge.
      syncUnreadFromConversations?.(list);
      // Only auto-open Messages when arriving on Connect with unread — not on every refresh.
      const unreadThreads = list.filter((c) => c && c.isUnread === true).length;
      applyUnreadFocusLayoutIfNeeded(unreadThreads > 0 ? unreadThreads : unreadMessageCountRef.current);
    } catch (_) {
      // Keep existing conversations — do not clear on network/parse errors.
    } finally {
      if (fetchId === conversationsFetchIdRef.current) {
        setConversationsLoading(false);
      }
    }
  }, [profileUid, syncUnreadFromConversations, applyUnreadFocusLayoutIfNeeded]);

  const resolveMyUid = async () => {
    if (profileUid) return profileUid.trim();
    const session = await getSessionProfile();
    if (session?.profileUid) return String(session.profileUid).trim();
    const stored = await AsyncStorage.getItem("profile_uid");
    if (!stored) return "";
    try {
      const parsed = JSON.parse(stored);
      return (typeof parsed === "string" ? parsed : String(parsed)).trim();
    } catch (e) {
      return String(stored).trim();
    }
  };

  const fetchBlockedUsers = useCallback(
    async (isRetry = false) => {
      const uid = await resolveMyUid();
      if (!uid) return;
      if (!isRetry) {
        const cached = getCachedBlockedUsers(uid);
        if (cached) {
          setBlockedList(cached);
          setBlockedUids(new Set(cached.map((b) => b.blocked_uid)));
          return;
        }
      }
      try {
        const res = await fetch(`${BLOCKED_USERS_ENDPOINT}/${encodeURIComponent(uid)}`);
        if (!res.ok) throw new Error(`Blocked-users fetch failed: ${res.status}`);
        const json = await res.json();
        const list = Array.isArray(json.result) ? json.result : [];
        const seen = new Set();
        const deduped = list.filter((entry) => {
          const id = String(entry.blocked_uid || "").trim();
          if (!id || seen.has(id)) return false;
          seen.add(id);
          return true;
        });
        setCachedBlockedUsers(uid, deduped);
        setBlockedList(deduped);
        setBlockedUids(new Set(deduped.map((b) => b.blocked_uid)));
      } catch (e) {
        console.warn("fetchBlockedUsers failed", isRetry ? "(retry)" : "", e);
        // Local dev server can briefly restart on file changes — retry once after a short delay
        // instead of silently leaving stale/empty blocked state on screen.
        if (!isRetry) setTimeout(() => fetchBlockedUsers(true), 1500);
      }
    },
    [profileUid],
  );

  const fetchConversationsRef = useRef(fetchConversations);
  const fetchBlockedUsersRef = useRef(fetchBlockedUsers);
  fetchConversationsRef.current = fetchConversations;
  fetchBlockedUsersRef.current = fetchBlockedUsers;

  const toggleMessagesOff = async () => {
    const uid = await resolveMyUid();
    if (!uid) return;
    const next = !messagesOff;
    setMessagesOff(next);
    setShowMessagesMenu(false);
    try {
      const formData = new FormData();
      formData.append("profile_uid", uid);
      formData.append("profile_personal_messages_off", next ? "1" : "0");
      const res = await fetch(`${USER_PROFILE_INFO_ENDPOINT}?profile_uid=${encodeURIComponent(uid)}`, {
        method: "PUT",
        body: formData,
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || (result.code != null && result.code !== 200)) {
        throw new Error(result.message || "Failed to update");
      }
      await patchSessionPersonalInfoField("profile_personal_messages_off", next ? 1 : 0);
    } catch (e) {
      setMessagesOff(!next);
      Alert.alert("Error", "Could not update your messages setting.");
    }
  };

  const toggleBlock = async (otherUid) => {
    const uid = await resolveMyUid();
    if (!uid || !otherUid) return;
    const wasBlocked = blockedUids.has(otherUid);
    setOpenRowMenuUid(null);
    setBlockedUids((prev) => {
      const next = new Set(prev);
      if (wasBlocked) next.delete(otherUid);
      else next.add(otherUid);
      return next;
    });
    try {
      // Omit blocker_uid — backend fills the JWT profile as the actor.
      const res = await fetch(BLOCKED_USERS_ENDPOINT, {
        method: wasBlocked ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blocked_uid: otherUid }),
      });
      if (!res.ok) throw new Error("Failed to update block status");
      invalidateBlockedUsersCache(uid);
      fetchBlockedUsers(true);
    } catch (e) {
      setBlockedUids((prev) => {
        const next = new Set(prev);
        if (wasBlocked) next.add(otherUid);
        else next.delete(otherUid);
        return next;
      });
      Alert.alert("Error", "Could not update block status.");
    }
  };

  showMessagesRef.current = showMessages;

  // When returning from Chat, refresh the list so the just-sent message appears immediately
  // and the unread badge matches thread truth (do not blind-clearUnread — that fought auth/me).
  // Always fetch conversations on focus (even if Messages is collapsed) so the red-dot /
  // "(N Unread)" badge can sync from thread-level isUnread — auth/me count alone can lag at 0.
  // Auto-open Messages only on this focus entry when unread > 0 (not while already on Connect).
  useFocusEffect(
    useCallback(() => {
      applyUnreadFocusLayoutOnceRef.current = true;
      if (unreadMessageCountRef.current > 0) {
        applyUnreadFocusLayoutIfNeeded(unreadMessageCountRef.current);
      }
      void refreshUnreadFromServer?.();
      fetchConversationsRef.current();
      // Always keep block/mute status current on focus (not gated on the accordion being open),
      // so the "Blocked" badge is correct as soon as Messages is expanded — no stale state after
      // a refresh, sign-out/sign-in, or navigating back from elsewhere in the app.
      // Refs avoid re-running this effect when profileUid hydrates (which recreates the fetch callbacks).
      fetchBlockedUsersRef.current();
      return () => {
        // Leaving Connect: drop any pending one-shot so a mid-flight fetch cannot flip UI later.
        applyUnreadFocusLayoutOnceRef.current = false;
      };
    }, [refreshUnreadFromServer, applyUnreadFocusLayoutIfNeeded]),
  );

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        const { active } = await getLiveLocationSharingStatus();
        nearbySharingActiveRef.current = active;
        setNearbySharingActive(active);
        if (!showNearbyRef.current) return;
        if (active) {
          void fetchNearbyUsersRef.current(nearbyRadiusMilesRef.current);
        } else {
          showNearbyExpiredState();
        }
      })();
    }, [showNearbyExpiredState]),
  );

  const _convRelTime = (iso) => {
    if (!iso) return "";
    const d = new Date(iso.replace(" ", "T") + "Z");
    const diffMs = Date.now() - d;
    const m = Math.floor(diffMs / 60000);
    if (m < 1) return "just now";
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const days = Math.floor(h / 24);
    if (days < 7) return `${days}d ago`;
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  };

  return (
    <View style={[styles.pageContainer, { backgroundColor: darkMode ? "#1a1a1a" : getScreenTheme("connect").pageBg }, darkMode && styles.darkPageContainer]}>
      {/* Header */}
      <SmartLinksBrandHeader
        screen='connect'
        pageTitle='Connect'
        onTitlePress={() => setShowFeedbackPopup(true)}
        onSearchPress={() => navigation.navigate("Search")}
        onNotificationsPress={() => navigation.navigate("Connect")}
        onSettingsPress={() => navigation.navigate("Settings")}
        notificationCount={unreadMessageCount || 0}
      />

      <SafeAreaView style={[styles.safeArea, { backgroundColor: darkMode ? "#1a1a1a" : getScreenTheme("connect").pageBg }, darkMode && styles.darkSafeArea]}>
        <ScrollView
          ref={connectScrollRef}
          style={[styles.scrollContainer, { backgroundColor: darkMode ? "#1a1a1a" : getScreenTheme("connect").pageBg }, darkMode && styles.darkScrollContainer]}
          contentContainerStyle={{ padding: 15, paddingBottom: 120 }}
          keyboardShouldPersistTaps='handled'
          showsVerticalScrollIndicator
          nestedScrollEnabled={true}
          onScroll={(e) => {
            connectScrollOffsetRef.current = e.nativeEvent.contentOffset.y;
          }}
          scrollEventThrottle={16}
          keyboardDismissMode='on-drag'
        >
          {userProfileData && (
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => {
                const uid = userProfileData.profile_uid || profileUid;
                if (uid) {
                  navigation.navigate("Profile", { profile_uid: uid, returnTo: "Connect" });
                } else {
                  navigation.navigate("Profile");
                }
              }}
            >
              <View style={{ marginBottom: 16 }}>
                <MicroCard user={userProfileData} showRelationship={false} showSocialLinks={false} showOnline />
              </View>
            </TouchableOpacity>
          )}

          {/* QR Code Section */}
          {(() => {
            // if (__DEV__) console.log("🔵 ConnectScreen - Rendering QR Code Section");
            if (qrCodeData && userProfileData && QRCodeComponent) {
              // if (__DEV__) console.log("🔵 ConnectScreen - QR Code data exists, rendering QR section");
              return (
                <View style={styles.qrCodeContainer}>
                  <Text accessibilityRole='header' style={[styles.qrCodeTitle, darkMode && styles.darkQrCodeTitle]}>
                    Connect with Me!
                  </Text>
                  <Text style={[styles.qrCodeSubtitle, darkMode && styles.darkQrCodeSubtitle]}>SCAN My QR Code</Text>

                  {/* QR at original 220px; form rows wider (286px) */}
                  <View style={styles.qrCodeSectionWrapper}>
                    <TouchableOpacity
                      style={[styles.qrCodeWrapper, darkMode && styles.darkQrCodeWrapper]}
                      onPress={copyQrLink}
                      activeOpacity={0.7}
                      accessibilityRole='button'
                      accessibilityLabel='Copy connect link'
                      accessibilityHint='Copies your QR code link to the clipboard'
                    >
                      <QRCodeComponent value={qrCodeData} size={200} color={darkMode ? "#ffffff" : "#000000"} backgroundColor={darkMode ? "#1a1a1a" : "#ffffff"} />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={copyQrLink} activeOpacity={0.7} accessibilityRole='button' accessibilityLabel='Copy connect link'>
                      <Text style={[styles.qrCodeSubtitle, darkMode && styles.darkQrCodeSubtitle, { marginTop: 10, marginBottom: 10 }]}>Click to Copy Link</Text>
                    </TouchableOpacity>
                    {qrLinkCopied ? <Text style={[styles.qrCodeInfoText, darkMode && styles.darkQrCodeInfoText, { marginBottom: 10 }]}>Link copied!</Text> : null}

                    {/* Form Switch Toggle */}
                    <View style={[styles.formSwitchContainer, darkMode && styles.darkFormSwitchContainer]}>
                      <View style={styles.formSwitchTextContainer}>
                        {/* <Text style={[styles.formSwitchDescription, darkMode && styles.darkFormSwitchDescription]}>Automatically add user scanning my QR Code to my Circles of Influence</Text> */}
                        <Text style={[styles.formSwitchDescription, darkMode && styles.darkFormSwitchDescription]}>Exchange Contact Info</Text>
                      </View>
                      <Switch
                        value={formSwitchEnabled}
                        onValueChange={async (value) => {
                          setFormSwitchEnabled(value);
                          formSwitchEnabledRef.current = value; // Update ref
                          // Persist the setting
                          await AsyncStorage.setItem(EXCHANGE_CONTACT_INFO_STORAGE_KEY, value ? "true" : "false");
                          console.log("🔵 ConnectScreen - Form Switch set to:", value);
                          // Update QR code with new setting (keep vanity slug when available)
                          if (profileUid) {
                            applyQrFromProfile(profileUid, qrCodeDataObject?.profile_personal_url);
                          }
                        }}
                        trackColor={{ false: "#767577", true: "rgba(36, 52, 194, 0.5)" }}
                        thumbColor={formSwitchEnabled ? getHeaderColor("network") : "#f4f3f4"}
                        ios_backgroundColor='#767577'
                        activeThumbColor={getHeaderColor("network")}
                        activeTrackColor='rgba(36, 52, 194, 0.5)'
                        accessibilityRole='switch'
                        accessibilitylabel='Exchange contact info'
                        accessibilityHint='Turns contact info exchange on or off when someone scans your QR code'
                        accessibilityState={{ checked: formSwitchEnabled }}
                      />
                    </View>

                    {/* Scan Other's QR Code Button */}
                    <TouchableOpacity
                      style={[styles.formSwitchContainer, darkMode && styles.darkFormSwitchContainer]}
                      onPress={() =>
                        navigation.navigate("QRScanner", {
                          onScanComplete: handleQRScanComplete,
                        })
                      }
                      activeOpacity={0.7}
                    >
                      <View style={styles.formSwitchTextContainer}>
                        <Text style={[styles.formSwitchDescription, darkMode && styles.darkFormSwitchDescription]}>Scan Other's QR Code</Text>
                      </View>
                      <Ionicons name='camera-outline' size={28} color={darkMode ? "#ffffff" : "#000000"} />
                    </TouchableOpacity>

                    <TouchableOpacity style={[styles.formSwitchContainer, darkMode && styles.darkFormSwitchContainer]} onPress={() => setConnectDirectlyVisible(true)} activeOpacity={0.7}>
                      <View style={styles.formSwitchTextContainer}>
                        <Text style={[styles.formSwitchDescription, darkMode && styles.darkFormSwitchDescription]}>Search & Follow</Text>
                      </View>
                      <Ionicons name='person-add-outline' size={28} color={darkMode ? "#ffffff" : "#000000"} />
                    </TouchableOpacity>
                  </View>
                </View>
              );
            }
            // if (__DEV__) console.log("🔵 ConnectScreen - QR Code section not rendered (missing data)");
            return null;
          })()}

          {(() => {
            // if (__DEV__) console.log("🔵 ConnectScreen - Rendering Network Section");
            return (
              <>
                {/* View My Network — same accordion chrome as Nearby / Messages / Who Viewed */}
                <TouchableOpacity
                  style={[styles.viewMyNetworkHeader, darkMode && styles.darkViewMyNetworkHeader, { marginTop: 20 }]}
                  onPress={() => {
                    const willExpand = !showViewMyNetwork;
                    setShowViewMyNetwork(willExpand);
                    if (willExpand) {
                      setDegree((prev) => (String(prev || "").trim() ? String(prev) : "2"));
                    }
                  }}
                  activeOpacity={0.7}
                  accessibilityRole='button'
                  accessibilityState={{ expanded: showViewMyNetwork }}
                  accessibilityLabel={`View My Network, ${showViewMyNetwork ? "collapse" : "expand"}`}
                >
                  <Text style={[styles.viewMyNetworkHeaderText, darkMode && styles.darkViewMyNetworkHeaderText]}>VIEW MY NETWORK</Text>
                  <Ionicons name={showViewMyNetwork ? "chevron-up" : "chevron-down"} size={20} color={darkMode ? "#e8f0ff" : SL.navyDeep} />
                </TouchableOpacity>

                {showViewMyNetwork && (
                  <View style={styles.networkSectionBody}>
                    <View ref={networkSearchBarRef} collapsable={false} style={{ width: "100%", marginBottom: 12 }}>
                      <View style={[styles.searchInputWrapper, darkMode && styles.darkSearchInputWrapper, { flexDirection: "row", alignItems: "center", gap: 8 }]}>
                        <Ionicons name='search' size={18} color={darkMode ? "#888" : SL.textMuted} />
                        <WebTextInput
                          style={[styles.searchInputInner, { flex: 1 }, darkMode && { color: "#fff" }]}
                          value={searchQuery}
                          onChangeText={setSearchQuery}
                          placeholder='Search your network...'
                          placeholderTextColor={darkMode ? "#888" : "#999"}
                          borderless
                          returnKeyType='search'
                          onSubmitEditing={onNetworkSearch}
                          onFocus={onNetworkSearchFocus}
                          onBlur={onNetworkSearchBlur}
                          accessibilitylabel='Search connections'
                          accessibilityHint='Results update as you type; search by name, email, notes, events, or location'
                          accessibilityRole='search'
                          aria-label='Search connections'
                        />
                        <TouchableOpacity onPress={onNetworkSearch} accessibilityRole='button' accessibilityLabel='Search' style={{ padding: 4 }}>
                          {networkSearchLoading ? <ActivityIndicator size='small' color={darkMode ? "#fff" : SL.navyDeep} /> : <Ionicons name='search' size={20} color={darkMode ? "#fff" : SL.navyDeep} />}
                        </TouchableOpacity>
                      </View>
                    </View>

                    {/* List / Graph (layout) + Circles / Connections (data) */}
                    <View style={[styles.viewModeGrid, darkMode && styles.viewModeGridDark]}>
                      <TouchableOpacity
                        onPress={() => setViewMode("list")}
                        style={[styles.viewModeCard, viewMode === "list" && styles.viewModeCardOn]}
                        accessibilityRole='button'
                        accessibilityState={{ selected: viewMode === "list" }}
                        accessibilityLabel='View as List'
                      >
                        <Ionicons name='list' size={18} color={viewMode === "list" ? "#fff" : darkMode ? "#9ec5ff" : SL.blue} />
                        <Text style={[styles.viewModeCardText, darkMode && styles.viewModeCardTextDark, viewMode === "list" && styles.viewModeCardTextOn]}>List</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => setViewMode("graph")}
                        style={[styles.viewModeCard, viewMode === "graph" && styles.viewModeCardOn]}
                        accessibilityRole='button'
                        accessibilityState={{ selected: viewMode === "graph" }}
                        accessibilityLabel='View as Graph'
                      >
                        <Ionicons name='git-network-outline' size={18} color={viewMode === "graph" ? "#fff" : darkMode ? "#9ec5ff" : SL.blue} />
                        <Text style={[styles.viewModeCardText, darkMode && styles.viewModeCardTextDark, viewMode === "graph" && styles.viewModeCardTextOn]}>Graph</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => selectNetworkView("circles")}
                        style={[styles.viewModeCard, activeView === "circles" && styles.viewModeCardOn]}
                        accessibilityRole='button'
                        accessibilityState={{ selected: activeView === "circles" }}
                        accessibilityLabel='360s'
                        accessibilityHint='Shows relationship groups in your network'
                      >
                        <Ionicons name='people-circle-outline' size={18} color={activeView === "circles" ? "#fff" : darkMode ? "#9ec5ff" : SL.blue} />
                        <Text style={[styles.viewModeCardText, darkMode && styles.viewModeCardTextDark, activeView === "circles" && styles.viewModeCardTextOn]}>360s</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => selectNetworkView("connections")}
                        style={[styles.viewModeCard, activeView === "connections" && styles.viewModeCardOn]}
                        accessibilityRole='button'
                        accessibilityState={{ selected: activeView === "connections" }}
                        accessibilityLabel='Links'
                        accessibilityHint='Shows your individual connection relationships'
                      >
                        <Image
                          source={require("../assets/connect.png")}
                          style={{
                            width: 18,
                            height: 18,
                            tintColor: activeView === "connections" ? "#fff" : darkMode ? "#9ec5ff" : SL.blue,
                          }}
                          resizeMode='contain'
                          accessibilityIgnoresInvertColors
                        />
                        <Text style={[styles.viewModeCardText, darkMode && styles.viewModeCardTextDark, activeView === "connections" && styles.viewModeCardTextOn]}>Links</Text>
                      </TouchableOpacity>
                    </View>

                    {activeView === "circles" ? (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
                        {RELATIONSHIP_CHIP_DEFS.map((chip) => {
                          const selectedIds = normalizeRelationshipFilterIds(relationshipFilters);
                          const parentSelected =
                            chip.kind === "subtype" &&
                            selectedIds.includes(
                              RELATIONSHIP_CHIP_DEFS.find((d) => d.kind === "group" && d.childIds.includes(chip.id))?.id
                            );
                          // Parent group covers subsections — show them as selected too.
                          const selected = selectedIds.includes(chip.id) || parentSelected;
                          return (
                            <TouchableOpacity
                              key={chip.id}
                              onPress={() => toggleRelationshipChip(chip.id)}
                              style={[
                                styles.filterChip,
                                chip.kind === "group" && styles.relationshipGroupChip,
                                selected && styles.filterChipOn,
                                darkMode && !selected && styles.filterChipDark,
                              ]}
                              accessibilityRole='button'
                              accessibilityState={{ selected }}
                              accessibilityLabel={
                                chip.kind === "group"
                                  ? `${chip.label} (includes all ${chip.label.toLowerCase()} subtypes)`
                                  : `${chip.groupKey === "professional" ? "Professional" : "Personal"} ${chip.label}`
                              }
                            >
                              <Text style={[styles.filterChipText, selected && styles.filterChipTextOn, darkMode && !selected && styles.filterChipTextDark]}>
                                {chip.label}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    ) : (
                      <View style={{ marginBottom: 12 }}>
                        <Text style={[styles.filterGroupLabel, darkMode && styles.filterGroupLabelDark]}>Network depth</Text>
                        <View style={styles.degreePickerRow}>
                          {DEGREE_LEVEL_OPTIONS.map((opt) => {
                            const degN = Math.min(3, Math.max(1, parseInt(String(degree || "2"), 10) || 2));
                            const selected = String(degN) === opt.key;
                            return (
                              <TouchableOpacity
                                key={opt.key}
                                onPress={() => setDegree(opt.key)}
                                style={[styles.degreePickerCard, selected && styles.degreePickerCardOn, darkMode && !selected && styles.degreePickerCardDark]}
                                accessibilityRole='button'
                                accessibilityState={{ selected }}
                                accessibilityLabel={`${opt.label} degree — ${opt.hint}`}
                              >
                                <Text style={[styles.degreePickerLabel, selected && styles.degreePickerLabelOn, darkMode && !selected && { color: "#c5d4e8" }]}>
                                  {opt.label}
                                </Text>
                                <DegreeChainDiagram levels={opt.key} selected={selected} darkMode={darkMode} />
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>
                    )}

                    <Text style={[styles.filterGroupLabel, darkMode && styles.filterGroupLabelDark]}>Connection Date</Text>
                    <View style={styles.datePresetRow}>
                      {DATE_PRESET_OPTIONS.map((opt) => {
                        const selected = datePreset === opt.key;
                        return (
                          <TouchableOpacity
                            key={opt.key}
                            onPress={() => applyDatePreset(opt.key)}
                            style={[styles.datePresetCard, selected && styles.datePresetCardOn, darkMode && !selected && styles.datePresetCardDark]}
                            accessibilityRole='button'
                            accessibilityState={{ selected }}
                            accessibilityLabel={opt.label}
                          >
                            {opt.iconSet === "mci" ? (
                              <MaterialCommunityIcons name={opt.icon} size={16} color={selected ? "#fff" : darkMode ? "#9ec5ff" : SL.blue} />
                            ) : (
                              <Ionicons name={opt.icon} size={16} color={selected ? "#fff" : darkMode ? "#9ec5ff" : SL.blue} />
                            )}
                            <Text style={[styles.datePresetCardText, selected && styles.datePresetCardTextOn, darkMode && !selected && { color: "#c5d4e8" }]} numberOfLines={2}>
                              {opt.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    {datePreset === "custom" ? (
                      <View style={[styles.activeFilterChip, styles.activeFilterChipOn, { alignSelf: "flex-start", marginBottom: 10 }]}>
                        <Text style={[styles.activeFilterChipText, { color: "#fff" }]}>Custom range</Text>
                      </View>
                    ) : null}

                    <View style={styles.showAndDateRow}>
                      <View style={styles.showLimitCol}>
                        <Text style={[styles.filterGroupLabel, darkMode && styles.filterGroupLabelDark]}>Show</Text>
                        <View style={[styles.chipRow, { marginBottom: 0 }]}>
                          {CONNECTION_LIMIT_OPTIONS.map((opt) => {
                            const selected = connectionLimit === opt.key;
                            return (
                              <TouchableOpacity
                                key={opt.key}
                                onPress={() => setConnectionLimit(opt.key)}
                                style={[styles.filterChip, selected && styles.filterChipOn, darkMode && !selected && styles.filterChipDark]}
                                accessibilityRole='button'
                                accessibilityState={{ selected }}
                                accessibilityLabel={`Show ${opt.label}`}
                              >
                                <Text style={[styles.filterChipText, selected && styles.filterChipTextOn, darkMode && !selected && styles.filterChipTextDark]}>{opt.label}</Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>

                      <View style={styles.fromToCol}>
                        <View style={styles.fromToFieldsRow}>
                          <View style={[styles.dateFilterBlock, styles.fromToFieldBlock]}>
                            <Text style={[styles.filterGroupLabel, darkMode && styles.filterGroupLabelDark, { marginTop: 0, marginBottom: 6 }]}>From</Text>
                            <View style={[styles.fromToCompactField, darkMode && styles.darkFilterTextInputWrap, dateFrom ? styles.filterTextInputWrapActive : null]}>
                              {Platform.OS === "web" ? (
                                <WebTextInput
                                  style={[styles.fromToCompactInput, darkMode && { color: "#fff" }]}
                                  type='date'
                                  value={dateFrom}
                                  onChangeText={onDateFromChange}
                                  borderless
                                  accessibilitylabel='From date'
                                  aria-label='From date'
                                />
                              ) : (
                                <TouchableOpacity style={styles.fromToCompactHit} onPress={() => setActiveDatePicker("from")} activeOpacity={0.7}>
                                  <Text style={[styles.fromToCompactInput, darkMode && { color: "#fff" }, !dateFrom && { color: darkMode ? "#888" : "#999" }]}>{formatFilterDateLabel(dateFrom)}</Text>
                                </TouchableOpacity>
                              )}
                              {dateFrom ? (
                                <TouchableOpacity
                                  onPress={() => onDateFromChange("")}
                                  style={styles.fromToCompactClear}
                                  accessibilityLabel='Clear from date'
                                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                >
                                  <Ionicons name='close-circle' size={16} color={darkMode ? "#aaa" : "#666"} />
                                </TouchableOpacity>
                              ) : null}
                            </View>
                          </View>
                          <View style={[styles.dateFilterBlock, styles.fromToFieldBlock]}>
                            <Text style={[styles.filterGroupLabel, darkMode && styles.filterGroupLabelDark, { marginTop: 0, marginBottom: 6 }]}>To</Text>
                            <View style={[styles.fromToCompactField, darkMode && styles.darkFilterTextInputWrap, dateTo ? styles.filterTextInputWrapActive : null]}>
                              {Platform.OS === "web" ? (
                                <WebTextInput
                                  style={[styles.fromToCompactInput, darkMode && { color: "#fff" }]}
                                  type='date'
                                  value={dateTo}
                                  onChangeText={onDateToChange}
                                  borderless
                                  accessibilitylabel='To date'
                                  aria-label='To date'
                                />
                              ) : (
                                <TouchableOpacity style={styles.fromToCompactHit} onPress={() => setActiveDatePicker("to")} activeOpacity={0.7}>
                                  <Text style={[styles.fromToCompactInput, darkMode && { color: "#fff" }, !dateTo && { color: darkMode ? "#888" : "#999" }]}>{formatFilterDateLabel(dateTo)}</Text>
                                </TouchableOpacity>
                              )}
                              {dateTo ? (
                                <TouchableOpacity onPress={() => onDateToChange("")} style={styles.fromToCompactClear} accessibilityLabel='Clear to date' hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                                  <Ionicons name='close-circle' size={16} color={darkMode ? "#aaa" : "#666"} />
                                </TouchableOpacity>
                              ) : null}
                            </View>
                          </View>
                        </View>
                      </View>
                    </View>

                    {activeNetworkFilterChips.length > 0 ? (
                      <View style={styles.activeFilterChipsRow}>
                        {activeNetworkFilterChips.map((chip) => (
                          <TouchableOpacity
                            key={chip.id}
                            onPress={chip.onClear}
                            style={[styles.activeFilterChip, darkMode && styles.activeFilterChipDark]}
                            accessibilityRole='button'
                            accessibilityLabel={`Remove filter ${chip.label}`}
                          >
                            <Text style={[styles.activeFilterChipText, darkMode && { color: "#e8f0ff" }]} numberOfLines={1}>
                              {chip.label}
                            </Text>
                            <Ionicons name='close' size={14} color={darkMode ? "#e8f0ff" : SL.navyDeep} />
                          </TouchableOpacity>
                        ))}
                      </View>
                    ) : null}

                    {!loading && networkMatchTotal > 0 ? (
                      <Text style={[styles.networkCountText, darkMode && styles.networkCountTextDark]}>
                        Showing {networkShowingCount}
                        {connectionLimitN > 0 && networkShowingCount < networkMatchTotal ? ` of ${networkMatchTotal}` : ""}{" "}
                        {activeView === "circles" ? "circle" : "connection"}
                        {networkShowingCount === 1 ? "" : "s"}
                        {connectionLimitN > 0 ? " (newest first)" : ""}
                      </Text>
                    ) : null}

                    <TouchableOpacity
                      style={[styles.advancedFiltersHeader, darkMode && styles.darkAdvancedFiltersHeader]}
                      onPress={() => setShowAdvancedFilters((prev) => !prev)}
                      activeOpacity={0.7}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                        <Ionicons name='options-outline' size={16} color={darkMode ? "#e8f0ff" : SL.navyDeep} />
                        <Text style={[styles.advancedFiltersHeaderText, darkMode && styles.darkAdvancedFiltersHeaderText]}>
                          Advanced Filters
                          {activeNetworkFilterChips.some((c) => c.id !== "datePreset" && c.id !== "limit") || datePreset === "custom" ? " · active" : ""}
                        </Text>
                      </View>
                      <Ionicons name={showAdvancedFilters ? "chevron-up" : "chevron-down"} size={18} color={darkMode ? "#e8f0ff" : SL.navyDeep} />
                    </TouchableOpacity>

                    {showAdvancedFilters && (
                      <View style={[styles.advancedFiltersBody, darkMode && styles.advancedFiltersBodyDark]}>
                        <View style={styles.advancedFilterRow}>
                          <View style={styles.advancedFilterLabel}>
                            <Ionicons name='location-outline' size={16} color={darkMode ? "#aaa" : SL.textMuted} />
                            <Text style={[styles.advancedFilterLabelText, darkMode && { color: "#e0e0e0" }]} numberOfLines={1}>
                              Location
                            </Text>
                          </View>
                          <View style={[styles.advancedFilterInput, styles.filterTextInputWrap, darkMode && styles.darkFilterTextInputWrap, locationFilterActive && styles.filterTextInputWrapActive]}>
                            <WebTextInput
                              style={[styles.pullDownButtonInputInner, darkMode && { color: "#fff" }]}
                              value={locationFilter}
                              onChangeText={setLocationFilter}
                              placeholder='Search city or state'
                              placeholderTextColor={darkMode ? "#888" : "#999"}
                              borderless
                              accessibilitylabel='Filter by meeting location'
                              accessibilityHint='Type to filter connections by meeting city or state'
                              aria-label='Filter by meeting location'
                            />
                          </View>
                        </View>

                        <View style={styles.advancedFilterRow}>
                          <View style={styles.advancedFilterLabel}>
                            <Ionicons name='calendar-outline' size={16} color={darkMode ? "#aaa" : SL.textMuted} />
                            <Text style={[styles.advancedFilterLabelText, darkMode && { color: "#e0e0e0" }]} numberOfLines={1}>
                              Event(s)
                            </Text>
                          </View>
                          <TouchableOpacity
                            style={[styles.advancedFilterInput, styles.advancedFilterDropdown, eventFilter !== "All" && styles.pullDownButtonActive]}
                            onPress={() => setFilterModalKind("event")}
                          >
                            <Text style={[styles.pullDownButtonText, styles.advancedFilterDropdownText, eventFilter !== "All" && styles.pullDownButtonTextActive]} numberOfLines={1}>
                              {eventFilter === "All" ? "All Events" : eventFilter}
                            </Text>
                            <Ionicons name='chevron-down' size={16} color={eventFilter !== "All" ? "#fff" : darkMode ? "#aaa" : SL.textMuted} />
                          </TouchableOpacity>
                        </View>

                        <View style={styles.advancedFilterRow}>
                          <View style={styles.advancedFilterLabel}>
                            <Ionicons name='document-text-outline' size={16} color={darkMode ? "#aaa" : SL.textMuted} />
                            <Text style={[styles.advancedFilterLabelText, darkMode && { color: "#e0e0e0" }]} numberOfLines={1}>
                              Notes
                            </Text>
                          </View>
                          <View style={[styles.advancedFilterInput, styles.filterTextInputWrap, darkMode && styles.darkFilterTextInputWrap, notesFilterActive && styles.filterTextInputWrapActive]}>
                            <WebTextInput
                              style={[styles.pullDownButtonInputInner, darkMode && { color: "#fff" }]}
                              value={notesFilter}
                              onChangeText={setNotesFilter}
                              placeholder='Search notes...'
                              placeholderTextColor={darkMode ? "#888" : "#999"}
                              borderless
                              accessibilitylabel='Filter by notes'
                              accessibilityHint='Type to filter connections by note text'
                              aria-label='Filter by notes'
                            />
                          </View>
                        </View>

                        <View style={styles.advancedFilterRow}>
                          <View style={styles.advancedFilterLabel}>
                            <Ionicons name='people-outline' size={16} color={darkMode ? "#aaa" : SL.textMuted} />
                            <Text style={[styles.advancedFilterLabelText, darkMode && { color: "#e0e0e0" }]} numberOfLines={1}>
                              Introduced by
                            </Text>
                          </View>
                          <TouchableOpacity
                            style={[styles.advancedFilterInput, styles.advancedFilterDropdown, introducedByFilter !== "All" && styles.pullDownButtonActive]}
                            onPress={() => setFilterModalKind("introduced")}
                          >
                            <Text style={[styles.pullDownButtonText, styles.advancedFilterDropdownText, introducedByFilter !== "All" && styles.pullDownButtonTextActive]} numberOfLines={1}>
                              {formatFilterButtonLabel(introducedByFilter)}
                            </Text>
                            <Ionicons name='chevron-down' size={16} color={introducedByFilter !== "All" ? "#fff" : darkMode ? "#aaa" : SL.textMuted} />
                          </TouchableOpacity>
                        </View>

                        <TouchableOpacity
                          onPress={() => {
                            applyDatePreset("all");
                            setLocationFilter("");
                            setEventFilter("All");
                            setNotesFilter("");
                            setIntroducedByFilter("All");
                            setActiveDatePicker(null);
                            setFilterModalKind(null);
                          }}
                          style={{ alignSelf: "center", marginTop: 8, paddingVertical: 8, paddingHorizontal: 14 }}
                        >
                          <Text style={{ color: getScreenTheme("connect").accent, fontWeight: "700", fontSize: 13 }}>Reset advanced filters</Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    <TouchableOpacity
                      style={styles.applyFiltersBtn}
                      onPress={() => {
                        setShowAdvancedFilters(false);
                        onNetworkSearch();
                      }}
                      accessibilityRole='button'
                      accessibilityLabel='Apply Filters'
                      activeOpacity={0.85}
                    >
                      <Ionicons name='search' size={18} color="#fff" />
                      <Text style={styles.applyFiltersBtnText}>Apply Filters</Text>
                    </TouchableOpacity>

                    {loading && <ActivityIndicator size='large' color={getScreenTheme("connect").accent} style={{ marginVertical: 12 }} />}
                    {error && <Text style={[styles.errorText, darkMode && styles.darkErrorText]}>{error}</Text>}

                    {viewMode === "list" &&
                      (activeView === "circles"
                        ? RELATIONSHIP_SECTION_LABELS.some((k) => (filteredGroupedByRelationship[k] || []).length > 0)
                        : Object.keys(filteredGroupedNetwork).length > 0) && (
                        <View style={{ marginTop: 10 }}>
                          {(activeView === "circles"
                            ? RELATIONSHIP_SECTION_LABELS
                                .filter((label) => (filteredGroupedByRelationship[label] || []).length > 0)
                                .map((label) => ({ key: label, label, list: filteredGroupedByRelationship[label] }))
                            : Object.keys(filteredGroupedNetwork)
                                .map((d) => Number(d))
                                .sort((a, b) => a - b)
                                .map((deg) => ({
                                  key: String(deg),
                                  label: degreeLabel(Number(deg)),
                                  list: filteredGroupedNetwork[deg],
                                }))
                          ).map(({ key, label, list }) => {
                            if (!list || list.length === 0) return null;
                            const isExpanded = expandedDegrees[key] !== false;
                            return (
                              <View key={key} style={{ marginBottom: 12 }}>
                                <TouchableOpacity
                                  style={[styles.degreeLevelHeader, darkMode && styles.darkDegreeLevelHeader]}
                                  onPress={() => setExpandedDegrees((prev) => ({ ...prev, [key]: !(prev[key] !== false) }))}
                                  activeOpacity={0.7}
                                >
                                  <Text style={[styles.degreeLevelHeaderText, darkMode && styles.darkDegreeLevelHeaderText]}>{label}</Text>
                                  <Ionicons name={isExpanded ? "chevron-up" : "chevron-down"} size={24} color={darkMode ? "#e0e0e0" : "#333"} />
                                </TouchableOpacity>

                                {isExpanded && (
                                  <View style={{ marginTop: 8 }}>
                                    {list.map((node, index) => {
                                      if (!node.__mc) {
                                        return null;
                                      }
                                      return (
                                        <TouchableOpacity
                                          key={`conn-${key}-${node.network_profile_personal_uid || "node"}-${index}`}
                                          onPress={() =>
                                            navigation.navigate("Profile", {
                                              profile_uid: node.network_profile_personal_uid,
                                              returnTo: "Connect",
                                            })
                                          }
                                          style={{ marginVertical: 2 }}
                                        >
                                          <MicroCard isNew={isNewConnection(node)} user={node.__mc} showSocialLinks={false} avatarSize={48} style={{ marginVertical: 2 }} />
                                        </TouchableOpacity>
                                      );
                                    })}
                                  </View>
                                )}
                              </View>
                            );
                          })}
                        </View>
                      )}

                    {viewMode === "graph" && (
                      <View style={[styles.focusGraphWrap, { height: graphHeight }, darkMode && styles.focusGraphWrapDark]}>
                        {loading ? (
                          <View style={styles.focusGraphEmpty}>
                            <ActivityIndicator size='large' color='#AF52DE' />
                            <Text style={[styles.noDataText, darkMode && styles.darkNoDataText]}>Updating graph…</Text>
                          </View>
                        ) : Platform.OS === "web" ? (
                          graphHtml ? (
                            <View ref={graphIframeContainerRef} style={styles.focusGraphCanvas} />
                          ) : (
                            <View style={styles.focusGraphEmpty}>
                              <Text style={[styles.noDataText, darkMode && styles.darkNoDataText]}>Loading graph view…</Text>
                            </View>
                          )
                        ) : WebViewComponent ? (
                          graphHtml ? (
                            <WebViewComponent
                              ref={graphWebViewRef}
                              style={styles.focusGraphCanvas}
                              originWhitelist={["*"]}
                              source={{ html: graphHtml }}
                              onMessage={(event) => openNetworkProfile(event?.nativeEvent?.data)}
                              javaScriptEnabled
                              incognito
                              sharedCookiesEnabled={false}
                              thirdPartyCookiesEnabled={false}
                              automaticallyAdjustContentInsets
                              allowsInlineMediaPlayback
                              setSupportMultipleWindows={false}
                              nestedScrollEnabled
                              androidLayerType={Platform.OS === "android" ? "hardware" : "none"}
                            />
                          ) : (
                            <View style={styles.focusGraphEmpty}>
                              <Text style={[styles.noDataText, darkMode && styles.darkNoDataText]}>Loading graph view…</Text>
                            </View>
                          )
                        ) : (
                          <View style={styles.focusGraphEmpty}>
                            <Text style={[styles.errorText, darkMode && styles.darkErrorText, { textAlign: "center" }]}>
                              WebView is not available. Rebuild the native app (`npx expo run:android` / `run:ios`).
                            </Text>
                          </View>
                        )}
                        {!loading && graphHtml ? (
                          <TouchableOpacity
                            style={[styles.focusGraphCenterBtn, darkMode && styles.focusGraphCenterBtnDark]}
                            onPress={centerNetworkGraph}
                            accessibilityRole='button'
                            accessibilityLabel='Center graph'
                            accessibilityHint='Fits the network graph back into view'
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          >
                            <Ionicons name='locate-outline' size={22} color={darkMode ? "#e8eaf6" : "#2434C2"} />
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    )}

                    {!loading && !error && viewMode === "list" && networkData.length > 0 && filteredNetworkData.length === 0 ? (
                      <Text style={[styles.degreeLevelHeaderText, darkMode && styles.darkDegreeLevelHeaderText]}>
                        {activeView === "circles" ? "No Circles match these filters." : "No Connections match these filters."}
                      </Text>
                    ) : null}
                    {!loading && !error && Object.keys(groupedNetwork).length === 0 ? (
                      <Text style={[styles.noDataText, darkMode && styles.darkNoDataText]}>{activeView === "circles" ? "No circles found." : "No network connections found."}</Text>
                    ) : null}
                  </View>
                )}
              </>
            );
          })()}
          {/* ── Who's Nearby Accordion ───────────────────────────────── */}
          <View style={[styles.viewMyNetworkHeader, darkMode && styles.darkViewMyNetworkHeader, { marginTop: 8, flexDirection: "row" }]}>
            <TouchableOpacity
              style={{ flex: 1, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
              onPress={() => {
                const willExpand = !showNearby;
                setShowNearby(willExpand);
                if (willExpand) {
                  void (async () => {
                    const { active } = await getLiveLocationSharingStatus();
                    setNearbySharingActive(active);
                    fetchNearbyUsers(nearbyRadiusMilesRef.current);
                  })();
                } else {
                  setShowNearbyMenu(false);
                }
              }}
              activeOpacity={0.7}
            >
              <Text style={[styles.viewMyNetworkHeaderText, darkMode && styles.darkViewMyNetworkHeaderText]}>WHO'S NEARBY?</Text>
              <Ionicons name={showNearby ? "chevron-up" : "chevron-down"} size={20} color={darkMode ? "#e8f0ff" : SL.navyDeep} />
            </TouchableOpacity>
            {showNearby && (
              <TouchableOpacity
                onPress={() => setShowNearbyMenu((p) => !p)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={{ marginLeft: 10, justifyContent: "center" }}
                accessibilityLabel='Nearby location options'
              >
                <Ionicons name='ellipsis-vertical' size={20} color={darkMode ? "#e0e0e0" : "#333"} />
              </TouchableOpacity>
            )}
          </View>

          {showNearby && showNearbyMenu && (
            <View style={[styles.viewersDropdownMenu, darkMode && { backgroundColor: "#2a2a2a", borderColor: "#444" }]}>
              <TouchableOpacity style={styles.viewersDropdownItem} onPress={toggleShareLiveLocation}>
                <Text style={[styles.viewersDropdownItemText, darkMode && { color: "#e0e0e0" }]}>
                  {nearbySharingActive ? "Turn off share live location" : `Turn on share live location (Share for ${formatShareLocationDurationLabel()})`}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.viewersDropdownItem}
                onPress={() => {
                  setShowNearbyMenu(false);
                  setShowNearbyLocationPickerModal(true);
                }}
              >
                <Text style={[styles.viewersDropdownItemText, darkMode && { color: "#e0e0e0" }]}>Update nearby location</Text>
                <Text style={[styles.viewersDropdownItemSubtext, darkMode && styles.viewersDropdownItemSubtextDark]}>{formatStoredNearbyCoordsSummary(storedNearbyCoords)}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.viewersDropdownItem}
                onPress={() => {
                  setShowNearbyMenu(false);
                  setShowNearbyPrivacyModal(true);
                }}
              >
                <Text style={[styles.viewersDropdownItemText, darkMode && { color: "#e0e0e0" }]}>Location privacy</Text>
                <Text style={[styles.viewersDropdownItemSubtext, darkMode && styles.viewersDropdownItemSubtextDark]}>{formatNearbyPrivacySummary(nearbySettings)}</Text>
              </TouchableOpacity>
            </View>
          )}

          {showNearby && (
            <View style={[styles.messagesAccordionBody, darkMode && styles.messagesAccordionBodyDark]}>
              {nearbyUsers.length > 0 && (
                <View style={{ width: "100%", marginBottom: 12 }}>
                  <View style={[styles.searchInputWrapper, darkMode && styles.darkSearchInputWrapper]}>
                    <WebTextInput
                      style={[styles.searchInputInner, darkMode && { color: "#fff" }]}
                      value={nearbySearchQuery}
                      onChangeText={setNearbySearchQuery}
                      placeholder='Search Nearby...'
                      placeholderTextColor={darkMode ? "#888" : "#999"}
                      borderless
                      accessibilitylabel='Search nearby profiles'
                      accessibilityHint='Type to search nearby profiles by name, tagline, or bio'
                      accessibilityRole='search'
                      aria-label='search nearby profiles'
                    />
                  </View>
                </View>
              )}
              {nearbyMapCenter && !nearbyLoading && !nearbyError && (
                <View style={styles.nearbyMapWrap}>
                  <NearbyPeopleMapView
                    mapCenter={nearbyMapCenter}
                    people={nearbyPeopleToMapMarkers(
                      nearbyUsers
                        .filter((u) => !ignoredNearbyUids.has(u.profile_personal_uid))
                        .filter((u) => nearbyRadiusMiles == null || u.distance_meters == null || u.distance_meters / 1609 <= nearbyRadiusMiles)
                        .filter(matchesNearbySearch),
                    )}
                    radiusMiles={nearbyRadiusMiles}
                    onPersonPress={(person) => navigation.navigate("Profile", { profile_uid: person.uid })}
                  />
                </View>
              )}
              {/* Radius slider — keep mounted during refresh so web responder steal does not re-fetch */}
              {!nearbyError && (
                <View style={[styles.nearbyRadiusRow, darkMode && styles.nearbyRadiusRowDark]}>
                  <Text style={[styles.nearbyRadiusLabel, darkMode && styles.nearbyRadiusLabelDark]}>Within:</Text>
                  <NearbyRadiusSlider
                    value={nearbyRadiusMiles}
                    onChange={(v) => {
                      nearbyRadiusMilesRef.current = v;
                      setNearbyRadiusMiles(v);
                    }}
                    onRelease={() => fetchNearbyUsers(nearbyRadiusMilesRef.current)}
                    darkMode={darkMode}
                  />
                  <View style={styles.nearbyRadiusValueWrap}>
                    {nearbyRadiusMiles != null ? (
                      <TouchableOpacity
                        onPress={() => {
                          nearbyRadiusMilesRef.current = null;
                          setNearbyRadiusMiles(null);
                          fetchNearbyUsers(null);
                        }}
                        style={styles.nearbyRadiusClearBtn}
                        accessibilityLabel='Clear radius filter'
                      >
                        <Text style={styles.nearbyRadiusValueActive}>{formatMiles(nearbyRadiusMiles)}</Text>
                        <Text style={styles.nearbyRadiusClearIcon}> ✕</Text>
                      </TouchableOpacity>
                    ) : (
                      <Text style={styles.nearbyRadiusValueText}>All</Text>
                    )}
                  </View>
                </View>
              )}

              {nearbyLoading ? (
                <ActivityIndicator size='small' color='#AF52DE' style={{ paddingVertical: 20 }} />
              ) : nearbyError ? (
                <View style={styles.messagesEmpty}>
                  <Ionicons name='location-outline' size={40} color={darkMode ? "#555" : "#ccc"} />
                  <Text style={[styles.messagesEmptyText, darkMode && styles.messagesEmptyTextDark, { textAlign: "center", paddingHorizontal: 16 }]}>{nearbyError}</Text>
                </View>
              ) : nearbyUsers.filter((u) => !ignoredNearbyUids.has(u.profile_personal_uid)).length === 0 && nearbyUsers.filter((u) => ignoredNearbyUids.has(u.profile_personal_uid)).length === 0 ? (
                <View style={styles.messagesEmpty}>
                  <Ionicons name='people-outline' size={40} color={darkMode ? "#555" : "#ccc"} />
                  <Text style={[styles.messagesEmptyText, darkMode && styles.messagesEmptyTextDark]}>No one nearby right now</Text>
                </View>
              ) : (
                <>
                  {/* Active (non-ignored) users, filtered by radius and search */}
                  {nearbySearchLower &&
                    nearbyUsers
                      .filter((u) => !ignoredNearbyUids.has(u.profile_personal_uid))
                      .filter((u) => nearbyRadiusMiles == null || u.distance_meters == null || u.distance_meters / 1609 <= nearbyRadiusMiles)
                      .filter(matchesNearbySearch).length === 0 && (
                      <View style={styles.messagesEmpty}>
                        <Ionicons name='search-outline' size={40} color={darkMode ? "#555" : "#ccc"} />
                        <Text style={[styles.messagesEmptyText, darkMode && styles.messagesEmptyTextDark]}>No matches for "{nearbySearchQuery.trim()}"</Text>
                      </View>
                    )}
                  {nearbyUsers
                    .filter((u) => !ignoredNearbyUids.has(u.profile_personal_uid))
                    .filter((u) => nearbyRadiusMiles == null || u.distance_meters == null || u.distance_meters / 1609 <= nearbyRadiusMiles)
                    .filter(matchesNearbySearch)
                    .map((item, idx) => {
                      const fullName = `${item.profile_personal_first_name || ""} ${item.profile_personal_last_name || ""}`.trim();
                      const initials = `${(item.profile_personal_first_name || "?")[0]}${(item.profile_personal_last_name || "?")[0]}`.toUpperCase();
                      const distMiles = item.distance_meters != null ? (item.distance_meters / 1609).toFixed(1) : "?";
                      return (
                        <View
                          key={`nearby-active-${item.profile_personal_uid}-${idx}`}
                          style={[styles.nearbyRow, darkMode && styles.nearbyRowDark, idx > 0 && (darkMode ? styles.messagesRowBorderDark : styles.messagesRowBorder)]}
                        >
                          {item.profile_personal_image ? (
                            <Image source={{ uri: item.profile_personal_image }} style={styles.nearbyAvatar} />
                          ) : (
                            <View style={[styles.nearbyAvatar, styles.nearbyAvatarFallback]}>
                              <Text style={styles.nearbyAvatarText}>{initials}</Text>
                            </View>
                          )}
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.messagesName, darkMode && styles.messagesNameDark]} numberOfLines={1}>
                              {fullName}
                            </Text>
                            <Text style={[styles.nearbyDist, darkMode && styles.nearbyDistDark]}>{distMiles} mi away</Text>
                          </View>
                          {/* View profile */}
                          <TouchableOpacity
                            style={styles.nearbyBtn}
                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            onPress={() => navigation.navigate("Profile", { profile_uid: item.profile_personal_uid })}
                          >
                            <Ionicons name='person-outline' size={16} color='#4B2E83' />
                          </TouchableOpacity>
                          {/* Chat */}
                          <TouchableOpacity
                            style={[styles.nearbyBtn, styles.nearbyBtnChat]}
                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            onPress={() =>
                              navigation.navigate("Chat", {
                                other_uid: item.profile_personal_uid,
                                other_name: fullName || String(item.user_email_id || item.user_email || "").trim() || "Chat",
                                other_image: item.profile_personal_image || null,
                              })
                            }
                          >
                            <Ionicons name='chatbubble-ellipses-outline' size={16} color='#fff' />
                          </TouchableOpacity>
                          {/* Ignore */}
                          <TouchableOpacity
                            style={[styles.nearbyBtn, styles.nearbyBtnIgnore]}
                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            onPress={() => ignoreNearbyUser(item.profile_personal_uid)}
                          >
                            <Ionicons name='eye-off-outline' size={16} color='#fff' />
                          </TouchableOpacity>
                        </View>
                      );
                    })}

                  {/* Ignored section */}
                  {nearbyUsers.filter((u) => ignoredNearbyUids.has(u.profile_personal_uid)).filter(matchesNearbySearch).length > 0 && (
                    <>
                      <View style={[styles.nearbyIgnoredHeader, darkMode && styles.nearbyIgnoredHeaderDark]}>
                        <Ionicons name='eye-off-outline' size={13} color={darkMode ? "#888" : "#aaa"} style={{ marginRight: 5 }} />
                        <Text style={[styles.nearbyIgnoredTitle, darkMode && styles.nearbyIgnoredTitleDark]}>
                          Ignored ({nearbyUsers.filter((u) => ignoredNearbyUids.has(u.profile_personal_uid)).filter(matchesNearbySearch).length})
                        </Text>
                      </View>
                      {nearbyUsers
                        .filter((u) => ignoredNearbyUids.has(u.profile_personal_uid))
                        .filter(matchesNearbySearch)
                        .map((item, ignoredIdx) => {
                          const iName = `${(item.profile_personal_first_name || "?")[0]}${(item.profile_personal_last_name || "?")[0]}`.toUpperCase();
                          const iFullName = `${item.profile_personal_first_name || ""} ${item.profile_personal_last_name || ""}`.trim();
                          return (
                            <View key={`nearby-ignored-${item.profile_personal_uid}-${ignoredIdx}`} style={[styles.nearbyRow, styles.nearbyRowIgnored, darkMode && styles.nearbyRowDark]}>
                              {item.profile_personal_image ? (
                                <Image source={{ uri: item.profile_personal_image }} style={[styles.nearbyAvatar, { opacity: 0.4 }]} />
                              ) : (
                                <View style={[styles.nearbyAvatar, styles.nearbyAvatarFallback, { opacity: 0.4 }]}>
                                  <Text style={styles.nearbyAvatarText}>{iName}</Text>
                                </View>
                              )}
                              <View style={{ flex: 1 }}>
                                <Text style={[styles.messagesName, { opacity: 0.5 }, darkMode && styles.messagesNameDark]} numberOfLines={1}>
                                  {iFullName}
                                </Text>
                              </View>
                              {/* Unignore */}
                              <TouchableOpacity
                                style={[styles.nearbyBtn, styles.nearbyBtnUnignore]}
                                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                                onPress={() => unignoreNearbyUser(item.profile_personal_uid)}
                              >
                                <Ionicons name='eye-outline' size={16} color='#fff' />
                              </TouchableOpacity>
                            </View>
                          );
                        })}
                    </>
                  )}
                </>
              )}
            </View>
          )}

          {/* ── Messages Accordion ─────────────────────────────────────── */}
          <View style={[styles.viewMyNetworkHeader, darkMode && styles.darkViewMyNetworkHeader, { marginTop: 8, flexDirection: "row" }]}>
            <TouchableOpacity
              style={{ flex: 1, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
              onPress={() => {
                const willExpand = !showMessages;
                setShowMessages(willExpand);
                if (willExpand) {
                  fetchConversations();
                } else {
                  setShowMessagesMenu(false);
                  setOpenRowMenuUid(null);
                }
              }}
              activeOpacity={0.7}
            >
              <Text style={[styles.viewMyNetworkHeaderText, darkMode && styles.darkViewMyNetworkHeaderText]}>
                MESSAGES{unreadMessageCount > 0 ? ` (${unreadMessageCount} Unread)` : ""}
              </Text>
              <Ionicons name={showMessages ? "chevron-up" : "chevron-down"} size={24} color={darkMode ? "#e0e0e0" : "#333"} />
            </TouchableOpacity>
            {showMessages && (
              <TouchableOpacity
                onPress={() => setShowMessagesMenu((p) => !p)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={{ marginLeft: 10, justifyContent: "center" }}
                accessibilityLabel='Messages options'
              >
                <Ionicons name='ellipsis-vertical' size={20} color={darkMode ? "#e0e0e0" : "#333"} />
              </TouchableOpacity>
            )}
          </View>

          {showMessages && showMessagesMenu && (
            <View style={[styles.viewersDropdownMenu, darkMode && { backgroundColor: "#2a2a2a", borderColor: "#444" }]}>
              <TouchableOpacity style={styles.viewersDropdownItem} onPress={toggleMessagesOff}>
                <Text style={[styles.viewersDropdownItemText, darkMode && { color: "#e0e0e0" }]}>{messagesOff ? "Turn on all messages" : "Turn off all messages"}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.viewersDropdownItem}
                onPress={() => {
                  setShowMessagesMenu(false);
                  setShowBlockedManager(true);
                  fetchBlockedUsers();
                }}
              >
                <Text style={[styles.viewersDropdownItemText, darkMode && { color: "#e0e0e0" }]}>Manage blocked people</Text>
              </TouchableOpacity>
            </View>
          )}

          {showMessages && (
            <View style={[styles.messagesAccordionBody, darkMode && styles.messagesAccordionBodyDark]}>
              {conversationsLoading && conversations.length === 0 ? (
                <ActivityIndicator size='small' color='#AF52DE' style={{ paddingVertical: 20 }} />
              ) : conversations.length === 0 ? (
                <View style={styles.messagesEmpty}>
                  <Ionicons name='chatbubbles-outline' size={40} color={darkMode ? "#555" : "#ccc"} />
                  <Text style={[styles.messagesEmptyText, darkMode && styles.messagesEmptyTextDark]}>No conversations yet</Text>
                </View>
              ) : (
                conversations.map((conv, idx) => {
                  const listTitle =
                    conv.connectListTitle ||
                    conv.displayName ||
                    `${conv.first_name || ""} ${conv.last_name || ""}`.trim() ||
                    String(conv.email || "").trim() ||
                    "";
                  const initials =
                    conv.connectListInitials ||
                    ((conv.first_name || "").charAt(0) + (conv.last_name || "").charAt(0)).toUpperCase() ||
                    (String(conv.email || "").trim().charAt(0) || "?").toUpperCase();
                  const preview = conv.last_message || "No messages yet";
                  const time = _convRelTime(conv.last_sent_at || conv.last_message_at);
                  const chatHeaderName = conv.displayName || listTitle;
                  const isBlocked = blockedUids.has(conv.other_uid);
                  const isUnread = conv.isUnread === true;
                  return (
                    <View
                      key={`conv-${conv.conversation_uid || conv.other_uid || "chat"}-${idx}`}
                      style={[
                        styles.messagesRow,
                        darkMode && styles.messagesRowDark,
                        isUnread && styles.messagesRowUnread,
                        isUnread && darkMode && styles.messagesRowUnreadDark,
                        idx > 0 && (darkMode ? styles.messagesRowBorderDark : styles.messagesRowBorder),
                      ]}
                    >
                      <TouchableOpacity
                        style={{ flex: 1, flexDirection: "row", alignItems: "center" }}
                        onPress={() => {
                          navigation.navigate("Chat", {
                            conversation_uid: conv.conversation_uid,
                            other_uid: conv.other_uid,
                            other_name: chatHeaderName,
                            other_image: conv.image || null,
                          });
                        }}
                        activeOpacity={0.7}
                      >
                        <View style={styles.messagesAvatar}>
                          {conv.image ? (
                            <Image source={{ uri: conv.image }} style={[styles.messagesAvatarImg, isBlocked && { opacity: 0.4 }]} />
                          ) : (
                            <View style={[styles.messagesAvatarImg, styles.messagesAvatarFallback, isBlocked && { opacity: 0.4 }]}>
                              <Text style={styles.messagesAvatarText}>{initials}</Text>
                            </View>
                          )}
                        </View>
                        <View style={styles.messagesTextBlock}>
                          <View style={styles.messagesNameRow}>
                            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", marginRight: 8 }}>
                              <Text style={[styles.messagesName, darkMode && styles.messagesNameDark, { marginRight: 0, flexShrink: 1 }]} numberOfLines={2}>
                                {listTitle}
                              </Text>
                              {isBlocked && (
                                <View style={styles.blockedBadge}>
                                  <Text style={styles.blockedBadgeText}>Blocked</Text>
                                </View>
                              )}
                            </View>
                            <Text style={[styles.messagesTime, darkMode && styles.messagesTimeDark]}>{time}</Text>
                          </View>
                          <Text style={[styles.messagesPreview, darkMode && styles.messagesPreviewDark]} numberOfLines={1}>
                            {preview}
                          </Text>
                        </View>
                      </TouchableOpacity>
                      <TouchableOpacity
                        ref={(el) => {
                          rowMenuButtonRefs.current[conv.other_uid] = el;
                        }}
                        onPress={() => {
                          const node = rowMenuButtonRefs.current[conv.other_uid];
                          if (node && node.measureInWindow) {
                            node.measureInWindow((x, y, width, height) => {
                              setRowMenuAnchor({ x, y, width, height });
                              setOpenRowMenuUid(conv.other_uid);
                            });
                          } else {
                            setRowMenuAnchor(null);
                            setOpenRowMenuUid(conv.other_uid);
                          }
                        }}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={{ marginLeft: 6, paddingHorizontal: 4 }}
                        accessibilityLabel={`Options for ${listTitle}`}
                      >
                        <Ionicons name='ellipsis-vertical' size={18} color={darkMode ? "#888" : "#999"} />
                      </TouchableOpacity>
                    </View>
                  );
                })
              )}
            </View>
          )}

          {/* ── Who Viewed My Profile ─────────────────────────────── */}
          <View style={[styles.viewMyNetworkHeader, darkMode && styles.darkViewMyNetworkHeader, { marginTop: 8, flexDirection: "row" }]}>
            <TouchableOpacity
              style={{ flex: 1, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
              onPress={() => {
                const willExpand = !showProfileViewers;
                setShowProfileViewers(willExpand);
                if (willExpand) fetchProfileViewers(viewersSelectedAccount === "personal" ? null : viewersSelectedAccount);
                else {
                  setShowProfileViewersMenu(false);
                  setShowViewersAccountDropdown(false);
                }
              }}
              activeOpacity={0.7}
            >
              <Text style={[styles.viewMyNetworkHeaderText, darkMode && styles.darkViewMyNetworkHeaderText]}>WHO VIEWED MY PROFILE</Text>
              <Ionicons name={showProfileViewers ? "chevron-up" : "chevron-down"} size={24} color={darkMode ? "#e0e0e0" : "#333"} />
            </TouchableOpacity>
            {showProfileViewers && (
              <TouchableOpacity
                onPress={() => setShowProfileViewersMenu((p) => !p)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={{ marginLeft: 10, justifyContent: "center" }}
                accessibilityLabel='Profile viewers options'
              >
                <Ionicons name='ellipsis-vertical' size={20} color={darkMode ? "#e0e0e0" : "#333"} />
              </TouchableOpacity>
            )}
          </View>

          {showProfileViewers && showProfileViewersMenu && (
            <View style={[styles.viewersDropdownMenu, darkMode && { backgroundColor: "#2a2a2a", borderColor: "#444" }]}>
              <TouchableOpacity
                style={styles.viewersDropdownItem}
                onPress={() => {
                  setProfileViewersCardMode("mini");
                  setShowProfileViewersMenu(false);
                }}
              >
                <Text style={[styles.viewersDropdownItemText, profileViewersCardMode === "mini" && styles.viewersDropdownItemActive, darkMode && { color: "#e0e0e0" }]}>View Mini Cards</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.viewersDropdownItem}
                onPress={() => {
                  setProfileViewersCardMode("micro");
                  setShowProfileViewersMenu(false);
                }}
              >
                <Text style={[styles.viewersDropdownItemText, profileViewersCardMode === "micro" && styles.viewersDropdownItemActive, darkMode && { color: "#e0e0e0" }]}>View Micro Cards</Text>
              </TouchableOpacity>
            </View>
          )}

          {showProfileViewers && (
            <View style={[styles.messagesAccordionBody, darkMode && styles.messagesAccordionBodyDark]}>
              <View style={{ paddingHorizontal: 14, paddingTop: 10, paddingBottom: 4 }}>
                <TouchableOpacity style={styles.viewersDropdownBtn} onPress={() => setShowViewersAccountDropdown((p) => !p)} activeOpacity={0.7}>
                  <Text style={[styles.viewersDropdownBtnText, darkMode && { color: "#e0e0e0" }]}>
                    {viewersSelectedAccount === "personal" ? "Personal" : businesses.find((b) => (b.business_uid || b.profile_business_uid) === viewersSelectedAccount)?.business_name || "Business"}
                  </Text>
                  <Ionicons name={showViewersAccountDropdown ? "chevron-up" : "chevron-down"} size={16} color={darkMode ? "#e0e0e0" : "#333"} />
                </TouchableOpacity>
                {showViewersAccountDropdown && (
                  <View style={[styles.viewersDropdownMenu, darkMode && { backgroundColor: "#2a2a2a", borderColor: "#444" }]}>
                    <TouchableOpacity
                      style={styles.viewersDropdownItem}
                      onPress={() => {
                        setViewersSelectedAccount("personal");
                        setShowViewersAccountDropdown(false);
                        fetchProfileViewers(null);
                      }}
                    >
                      <Text style={[styles.viewersDropdownItemText, viewersSelectedAccount === "personal" && styles.viewersDropdownItemActive, darkMode && { color: "#e0e0e0" }]}>Personal</Text>
                    </TouchableOpacity>
                    {businesses.map((b, idx) => {
                      const bId = b.business_uid || b.profile_business_uid;
                      const bName = b.business_name || b.profile_business_name || `Business ${idx + 1}`;
                      return (
                        <TouchableOpacity
                          key={`viewer-biz-${bId}-${idx}`}
                          style={styles.viewersDropdownItem}
                          onPress={() => {
                            setViewersSelectedAccount(bId);
                            setShowViewersAccountDropdown(false);
                            fetchProfileViewers(bId);
                          }}
                        >
                          <Text style={[styles.viewersDropdownItemText, viewersSelectedAccount === bId && styles.viewersDropdownItemActive, darkMode && { color: "#e0e0e0" }]}>{bName}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
                <Text style={[styles.filterGroupLabel, darkMode && styles.filterGroupLabelDark, { marginTop: 4 }]}>Days ago</Text>
                <View style={[styles.chipRow, { marginBottom: 8 }]}>
                  {VIEWERS_DAYS_AGO_OPTIONS.map((opt) => {
                    const selected = viewersDaysAgo === opt.key;
                    return (
                      <TouchableOpacity
                        key={opt.key}
                        onPress={() => setViewersDaysAgo(opt.key)}
                        style={[styles.filterChip, selected && styles.filterChipOn, darkMode && !selected && styles.filterChipDark]}
                        accessibilityRole='button'
                        accessibilityState={{ selected }}
                        accessibilityLabel={opt.key === "all" ? "Show all profile views" : `Show views from the last ${opt.label} days`}
                      >
                        <Text style={[styles.filterChipText, selected && styles.filterChipTextOn, darkMode && !selected && styles.filterChipTextDark]}>{opt.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
              {viewersLoading ? (
                <ActivityIndicator size='small' color='#AF52DE' style={{ paddingVertical: 20 }} />
              ) : filteredProfileViewers.length > 0 ? (
                filteredProfileViewers.map((viewer, index) => {
                  const viewerUid = String(viewer.view_viewer_id || "").trim();
                  const networkNode = viewerUid
                    ? connectDirectlyMergedNetworkData.find((n) => String(n.network_profile_personal_uid || n.profile_personal_uid || "").trim() === viewerUid)
                    : null;
                  const cardUser = enrichViewerCardFromNetwork(viewerToCardUser(viewer), networkNode);
                  const viewedDateText = getLatestProfileViewTimestamp(viewer.view_timestamp) ? formatProfileViewedDate(viewer.view_timestamp) || "—" : null;
                  const relationshipText = relationshipLabel(cardUser.relationship) || "";
                  const viewedMetaAccessory =
                    relationshipText || viewedDateText ? (
                      <View style={styles.viewedMetaCol}>
                        {relationshipText ? (
                          <Text style={[styles.viewedRelationshipAccessory, darkMode && styles.viewedDateAccessoryDark]} numberOfLines={1}>
                            {relationshipText}
                          </Text>
                        ) : null}
                        {viewedDateText ? (
                          <Text style={[styles.viewedDateAccessory, darkMode && styles.viewedDateAccessoryDark]} numberOfLines={1}>
                            {viewedDateText}
                          </Text>
                        ) : null}
                      </View>
                    ) : null;
                  return (
                    <TouchableOpacity
                      key={`viewer-${viewer.view_viewer_id || "anon"}-${index}`}
                      activeOpacity={0.7}
                      onPress={() => navigation.navigate("Profile", { profile_uid: viewer.view_viewer_id, returnTo: "Connect" })}
                      style={{ marginVertical: 2 }}
                    >
                      {profileViewersCardMode === "mini" ? (
                        <MiniCard user={cardUser} showSocialLinks={false} showRelationship={false} headerAccessory={viewedMetaAccessory} />
                      ) : (
                        <MicroCard
                          showRelationship={false}
                          user={cardUser}
                          showSocialLinks={false}
                          avatarSize={48}
                          style={{ marginVertical: 2 }}
                          headerAccessory={viewedMetaAccessory}
                        />
                      )}
                    </TouchableOpacity>
                  );
                })
              ) : (
                <View style={styles.messagesEmpty}>
                  <Ionicons name='eye-outline' size={40} color={darkMode ? "#555" : "#ccc"} />
                  <Text style={[styles.messagesEmptyText, darkMode && styles.messagesEmptyTextDark]}>
                    {profileViewers.length > 0
                      ? "No views in that time range"
                      : viewersSelectedAccount === "personal"
                        ? "No profile views yet"
                        : "No business profile views yet"}
                  </Text>
                </View>
              )}
            </View>
          )}

          {SHOW_NETWORK_DEBUG_UI !== 0 && settingsDebugModeEnabled && (
            <>
              {/* QR / ABLY DEBUG Dropdown */}
              <TouchableOpacity style={[styles.debugDropdownHeader, darkMode && styles.darkDebugDropdownHeader]} onPress={() => setShowDebugBlocks((prev) => !prev)} activeOpacity={0.7}>
                <Text style={[styles.debugDropdownHeaderText, darkMode && styles.darkDebugDropdownHeaderText]}>QR / ABLY DEBUG</Text>
                <Ionicons name={showDebugBlocks ? "chevron-up" : "chevron-down"} size={24} color={darkMode ? "#e0e0e0" : "#333"} />
              </TouchableOpacity>
              {showDebugBlocks && (
                <>
                  {/* Display QR Code Contains Block */}
                  {qrCodeDataObject && (
                    <View style={[styles.qrCodeContainsContainer, darkMode && styles.darkQrCodeContainsContainer]}>
                      <Text style={[styles.qrCodeContainsTitle, darkMode && styles.darkQrCodeContainsTitle]}>📋 QR Code Contains:</Text>
                      <View style={[styles.qrCodeContainsContent, darkMode && styles.darkQrCodeContainsContent]}>
                        {Object.entries(qrCodeDataObject).map(([key, value]) => (
                          <View key={key} style={styles.qrCodeContainsRow}>
                            <Text style={[styles.qrCodeContainsKey, darkMode && styles.darkQrCodeContainsKey]}>{key}:</Text>
                            <Text style={[styles.qrCodeContainsValue, darkMode && styles.darkQrCodeContainsValue]}>{typeof value === "object" ? JSON.stringify(value) : String(value)}</Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  )}

                  {/* Display Ably Messages Received Block */}
                  <View style={[styles.ablyMessageContainer, darkMode && styles.darkAblyMessageContainer]}>
                    <Text style={[styles.ablyMessageTitle, darkMode && styles.darkAblyMessageTitle]}>📨 Ably Messages Received:</Text>
                    <View style={[styles.ablyMessageContent, darkMode && styles.darkAblyMessageContent]}>
                      {ablyMessageReceived ? (
                        <>
                          <View style={styles.ablyMessageRow}>
                            <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Channel:</Text>
                            <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>{ablyMessageReceived.channel}</Text>
                          </View>
                          <View style={styles.ablyMessageRow}>
                            <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Message:</Text>
                            <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>{ablyMessageReceived.message}</Text>
                          </View>
                          <View style={styles.ablyMessageRow}>
                            <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Timestamp:</Text>
                            <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>{new Date(ablyMessageReceived.timestamp).toLocaleString()}</Text>
                          </View>
                        </>
                      ) : (
                        <View style={styles.ablyMessageRow}>
                          <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue, { fontStyle: "italic", color: "#999" }]}>
                            No messages received yet. Listening for messages...
                          </Text>
                        </View>
                      )}
                      {qrCodeDataObject?.profile_uid && (
                        <>
                          <View style={styles.ablyMessageRow}>
                            <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Listening on channel:</Text>
                            <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>{ablyListeningChannel || `/${String(qrCodeDataObject.profile_uid)}`}</Text>
                          </View>
                          <View style={styles.ablyMessageRow}>
                            <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Connection state (Ably):</Text>
                            <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>{ablyConnectionStatus}</Text>
                          </View>
                          <View style={styles.ablyMessageRow}>
                            <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Channel state (Ably):</Text>
                            <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>{ablyChannelStatus}</Text>
                          </View>
                          <View style={styles.ablyMessageRow}>
                            <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Token (obscured):</Text>
                            <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>{ablyTokenObscured == null ? "null" : ablyTokenObscured}</Text>
                          </View>
                        </>
                      )}
                    </View>
                  </View>
                </>
              )}

              {(() => {
                return (
                  <View>
                    <TouchableOpacity
                      style={[styles.debugDropdownHeader, darkMode && styles.darkDebugDropdownHeader]}
                      onPress={() => {
                        const newValue = !showAsyncStorage;
                        console.log("👁️ Toggling AsyncStorage visibility from", showAsyncStorage, "to", newValue);
                        setShowAsyncStorage(newValue);
                      }}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.debugDropdownHeaderText, darkMode && styles.darkDebugDropdownHeaderText]}>ASYNC STORAGE</Text>
                      <Ionicons name={showAsyncStorage ? "chevron-up" : "chevron-down"} size={24} color={darkMode ? "#e0e0e0" : "#333"} />
                    </TouchableOpacity>
                    {(() => {
                      if (showAsyncStorage) {
                        return (
                          <>
                            {sortedStorageData.length === 0 ? (
                              <Text style={[styles.noDataText, darkMode && styles.darkNoDataText]}>No data in AsyncStorage.</Text>
                            ) : (
                              sortedStorageData
                                .map(([key, value]) => {
                                  const sanitizedKey = sanitizeText(key, "Unknown");
                                  if (!isSafeForConditional(sanitizedKey)) return null;
                                  const formattedValue = formatAsyncStorageDisplayValue(value);
                                  const sanitizedValue = sanitizeText(formattedValue, "N/A");
                                  if (!isSafeForConditional(sanitizedValue)) return null;
                                  const isExpanded = !!expandedStorageKeys[key];
                                  return (
                                    <View key={key} style={styles.storageKeyBlock}>
                                      <TouchableOpacity style={[styles.storageKeyHeader, darkMode && styles.darkStorageKeyHeader]} onPress={() => toggleStorageKeyExpanded(key)} activeOpacity={0.7}>
                                        <Text style={[styles.storageKeyHeaderText, darkMode && styles.darkStorageKeyHeaderText]} numberOfLines={1}>
                                          {sanitizedKey}
                                        </Text>
                                        <Ionicons name={isExpanded ? "chevron-up" : "chevron-down"} size={20} color={darkMode ? "#e0e0e0" : "#333"} />
                                      </TouchableOpacity>
                                      {isExpanded ? (
                                        <View style={[styles.storageKeyValueContainer, darkMode && styles.darkStorageKeyValueContainer]}>
                                          <Text style={[styles.valueText, darkMode && styles.darkValueText, styles.storageValueText]} selectable>
                                            {sanitizedValue}
                                          </Text>
                                        </View>
                                      ) : null}
                                    </View>
                                  );
                                })
                                .filter(Boolean)
                            )}
                          </>
                        );
                      }
                      return null;
                    })()}
                  </View>
                );
              })()}
            </>
          )}
        </ScrollView>

        <BottomNavBar navigation={navigation} />
      </SafeAreaView>
      <FeedbackPopup visible={showFeedbackPopup} onClose={() => setShowFeedbackPopup(false)} pageName='Connect' instructions={networkFeedbackInstructions} questions={networkFeedbackQuestions} />
      <ReferralSearch
        visible={connectDirectlyVisible}
        onClose={() => setConnectDirectlyVisible(false)}
        onSelectUser={(user) => {
          const uid = user.profile_personal_uid || user.profile_uid;
          if (uid) {
            setConnectDirectlyVisible(false);
            navigation.navigate("Profile", { profile_uid: uid, returnTo: "Connect" });
          }
        }}
        showNewUserButton={false}
        modalTitle='Search & Follow'
        helperText='Connecting with someone allows you to See and Follow their recommendations. They get added to your Circle and their recommendations, offers and wishes rank higher in your search results. Connecting with someone does not add you to their Circles. They must add you independently.'
        instructionText='Type a name, email, or location — matching people appear as you type.'
        searchPlaceholder='Email, location, or name'
        noResultsSubtext='Try another spelling, city, or email.'
        networkData={connectDirectlyMergedNetworkData}
        preparingNetwork={connectDirectlyPrepareLoading}
      />
      {activeDatePicker != null && (
        <Modal visible transparent animationType='fade' onRequestClose={() => setActiveDatePicker(null)}>
          <TouchableOpacity style={styles.datePickerModalOverlay} activeOpacity={1} onPress={() => setActiveDatePicker(null)}>
            <TouchableOpacity
              activeOpacity={1}
              onPress={(e) => e.stopPropagation()}
              style={[styles.datePickerModalSheet, { backgroundColor: darkMode ? "#1e1e2e" : "#fff", borderColor: darkMode ? "#3a3a5c" : "#e0e4f7" }]}
            >
              <Text style={[styles.datePickerModalTitle, { color: darkMode ? "#e8eaf6" : "#1a1a2e" }]}>{activeDatePicker === "from" ? "From date" : "To date"}</Text>
              {Platform.OS === "web" ? (
                <WebTextInput
                  style={[styles.dateFilterFullInput, { height: 36, minHeight: 36, lineHeight: 36 }, darkMode && { color: "#fff" }]}
                  type='date'
                  value={activeDatePicker === "from" ? dateFrom : dateTo}
                  onChangeText={(v) => {
                    if (activeDatePicker === "from") onDateFromChange(v);
                    else onDateToChange(v);
                  }}
                  borderless
                  accessibilitylabel={activeDatePicker === "from" ? "From date" : "To date"}
                />
              ) : DateTimePicker ? (
                <DateTimePicker
                  value={parseFilterDate(activeDatePicker === "from" ? dateFrom : dateTo) || new Date()}
                  mode='date'
                  display={Platform.OS === "ios" ? "spinner" : "default"}
                  onChange={(_, selectedDate) => {
                    if (Platform.OS === "android") setActiveDatePicker(null);
                    if (!selectedDate) return;
                    const ymd = toYmd(selectedDate);
                    if (activeDatePicker === "from") onDateFromChange(ymd);
                    else onDateToChange(ymd);
                  }}
                />
              ) : (
                <WebTextInput
                  style={[styles.dateFilterFullInput, darkMode && { color: "#fff" }]}
                  value={activeDatePicker === "from" ? dateFrom : dateTo}
                  onChangeText={(v) => {
                    if (activeDatePicker === "from") onDateFromChange(v);
                    else onDateToChange(v);
                  }}
                  placeholder='YYYY-MM-DD'
                  placeholderTextColor={darkMode ? "#666" : "#999"}
                  borderless
                />
              )}
              <TouchableOpacity style={styles.datePickerDone} onPress={() => setActiveDatePicker(null)}>
                <Text style={styles.datePickerDoneText}>Done</Text>
              </TouchableOpacity>
            </TouchableOpacity>
          </TouchableOpacity>
        </Modal>
      )}
      {filterModalKind === "event" && (
        <ConnectionFilterModal
          visible
          title='Event(s)'
          options={["All", ...availableEvents]}
          selected={eventFilter}
          onSelect={setEventFilter}
          onClose={() => setFilterModalKind(null)}
          darkMode={darkMode}
        />
      )}
      {filterModalKind === "introduced" && (
        <ConnectionFilterModal
          visible
          title='Introduced by'
          options={introducedOptionsForModal}
          selected={introducedByFilter}
          onSelect={setIntroducedByFilter}
          onClose={() => setFilterModalKind(null)}
          darkMode={darkMode}
        />
      )}
      {showBlockedManager && <BlockedPeopleModal visible blockedList={blockedList} onUnblock={toggleBlock} onClose={() => setShowBlockedManager(false)} darkMode={darkMode} />}
      <Modal visible={shareLocationWarningVisible} transparent animationType='fade' onRequestClose={() => setShareLocationWarningVisible(false)}>
        <View style={styles.shareLocationModalOverlay}>
          <View style={[styles.shareLocationModalBox, darkMode && { backgroundColor: "#2a2a2a" }]}>
            <Ionicons name='warning' size={40} color='#c0392b' style={{ marginBottom: 12 }} />
            <Text style={[styles.shareLocationModalTitle, darkMode && { color: "#fff" }]}>Share Live Location</Text>
            <Text style={[styles.shareLocationModalText, darkMode && { color: "#ccc" }]}>
              Turning this on will share your live location for the next {formatShareLocationDurationLabel()}. You can turn off sharing anytime here or in Settings.
            </Text>
            <View style={styles.shareLocationModalButtons}>
              <TouchableOpacity onPress={() => setShareLocationWarningVisible(false)} style={[styles.shareLocationModalBtn, styles.shareLocationModalCancel]}>
                <Text style={styles.shareLocationModalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={confirmShareLiveLocation} style={[styles.shareLocationModalBtn, styles.shareLocationModalConfirm]}>
                <Text style={styles.shareLocationModalConfirmText}>I Understand</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <NearbyLocationPrivacyModal
        visible={showNearbyPrivacyModal}
        onClose={() => setShowNearbyPrivacyModal(false)}
        darkMode={darkMode}
        sharingActive={nearbySharingActive}
        onStopSharing={() => {
          void stopLiveLocationSharing();
        }}
        onConfirmEnable={async () => {
          return Boolean(await startLiveLocationSharing());
        }}
        onSettingsChange={() => {
          if (showNearby && nearbySharingActive) void fetchNearbyUsers(nearbyRadiusMilesRef.current);
        }}
      />
      <NearbyLocationPickerModal
        visible={showNearbyLocationPickerModal}
        onClose={() => setShowNearbyLocationPickerModal(false)}
        darkMode={darkMode}
        onLocationUpdated={(coords) => {
          if (coords?.lat != null && coords?.lng != null) {
            setMyNearbyLocation({ lat: coords.lat, lng: coords.lng });
          }
          if (showNearby) void fetchNearbyUsers(nearbyRadiusMilesRef.current);
        }}
      />
      {openRowMenuUid != null &&
        (() => {
          const conv = conversations.find((c) => c.other_uid === openRowMenuUid);
          const name =
            conv?.connectListTitle ||
            conv?.displayName ||
            `${conv?.first_name || ""} ${conv?.last_name || ""}`.trim() ||
            String(conv?.email || "").trim() ||
            "";
          return (
            <RowActionModal
              visible
              name={name}
              isBlocked={blockedUids.has(openRowMenuUid)}
              anchor={rowMenuAnchor}
              onToggleBlock={() => toggleBlock(openRowMenuUid)}
              onClose={() => setOpenRowMenuUid(null)}
              darkMode={darkMode}
            />
          );
        })()}
    </View>
  );
};

const styles = StyleSheet.create({
  pageContainer: { flex: 1, backgroundColor: "#fff" },
  scrollContainer: { flex: 1, backgroundColor: "#fff" },
  darkScrollContainer: { backgroundColor: "#d4d4d4" },
  pageContainer: { flex: 1, backgroundColor: "#fff" },
  safeArea: { flex: 1 },
  networkSectionBody: {
    paddingTop: 4,
    marginBottom: 4,
  },
  viewMyNetworkHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#D6E6FA",
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    // With next header marginTop: 8 → 20px gap (Messages → Who Viewed).
    marginBottom: 12,
    ...(Platform.OS === "web" ? { outlineStyle: "none" } : null),
  },
  darkViewMyNetworkHeader: {
    backgroundColor: "#2a3a52",
  },
  viewMyNetworkHeaderText: {
    fontSize: 14,
    fontWeight: "800",
    color: SL.navyDeep,
    letterSpacing: 0.5,
  },
  darkViewMyNetworkHeaderText: {
    color: "#e8f0ff",
  },
  degreeLevelHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#E8F1FE",
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    marginBottom: 4,
  },
  darkDegreeLevelHeader: {
    backgroundColor: "#243448",
  },
  degreeLevelHeaderText: {
    fontSize: 14,
    fontWeight: "700",
    color: SL.navyDeep,
    letterSpacing: 0.3,
  },
  darkDegreeLevelHeaderText: {
    color: "#e8f0ff",
  },
  segmentRow: {
    flexDirection: "row",
    backgroundColor: "#EEF3FA",
    borderRadius: 12,
    padding: 4,
    marginBottom: 10,
    gap: 4,
  },
  segmentRowDark: {
    backgroundColor: "#1e2836",
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentBtnOn: {
    backgroundColor: SL.navy,
  },
  segmentText: {
    fontSize: 13,
    fontWeight: "600",
    color: SL.textSecondary,
  },
  segmentTextDark: {
    color: "#a8b8cc",
  },
  segmentTextOn: {
    color: "#fff",
    fontWeight: "700",
  },
  viewModeGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  viewModeGridDark: {},
  viewModeCard: {
    width: "23%",
    flexGrow: 1,
    minWidth: 72,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    backgroundColor: "#fff",
    gap: 4,
  },
  viewModeCardOn: {
    backgroundColor: SL.navy,
    borderColor: SL.navy,
  },
  viewModeCardText: {
    fontSize: 11,
    fontWeight: "700",
    color: SL.navyText,
    textAlign: "center",
  },
  viewModeCardTextDark: {
    color: "#c5d4e8",
  },
  viewModeCardTextOn: {
    color: "#fff",
  },
  viewModeCardHint: {
    fontSize: 9,
    fontWeight: "600",
    color: SL.textMuted,
    textAlign: "center",
  },
  viewModeCardHintOn: {
    color: "rgba(255,255,255,0.85)",
  },
  degreePickerRow: {
    flexDirection: "row",
    gap: 8,
  },
  degreePickerCard: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    backgroundColor: "#fff",
  },
  degreePickerCardDark: {
    backgroundColor: "#2a2a2a",
    borderColor: "#404040",
  },
  degreePickerCardOn: {
    backgroundColor: "#1A7AB8",
    borderColor: "#1A7AB8",
  },
  degreePickerLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: SL.navyText,
  },
  degreePickerLabelOn: {
    color: "#fff",
  },
  datePresetRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  datePresetCard: {
    width: "22%",
    flexGrow: 1,
    minWidth: 70,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    backgroundColor: SL.blueSoft,
  },
  datePresetCardDark: {
    backgroundColor: "#243448",
    borderColor: "#404040",
  },
  datePresetCardOn: {
    backgroundColor: SL.navy,
    borderColor: SL.navy,
  },
  datePresetCardText: {
    fontSize: 11,
    fontWeight: "700",
    color: SL.navyText,
    textAlign: "center",
  },
  datePresetCardTextOn: {
    color: "#fff",
  },
  activeFilterChipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  activeFilterChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "100%",
    paddingVertical: 6,
    paddingLeft: 10,
    paddingRight: 8,
    borderRadius: 16,
    backgroundColor: SL.blueSoft,
    borderWidth: 1,
    borderColor: SL.cardBorder,
  },
  activeFilterChipDark: {
    backgroundColor: "#243448",
    borderColor: "#404040",
  },
  activeFilterChipOn: {
    backgroundColor: SL.navy,
    borderColor: SL.navy,
  },
  activeFilterChipText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "700",
    color: SL.navyDeep,
  },
  applyFiltersBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: SL.navy,
    borderRadius: 14,
    paddingVertical: 14,
    marginBottom: 12,
    marginTop: 4,
  },
  applyFiltersBtnText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "700",
  },
  showAndDateRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginBottom: 12,
    width: "100%",
  },
  showLimitCol: {
    flexShrink: 0,
    flexGrow: 0,
  },
  fromToCol: {
    flex: 1,
    minWidth: 0,
  },
  fromToFieldsRow: {
    flexDirection: "row",
    gap: 8,
    alignItems: "flex-start",
    width: "100%",
  },
  fromToFieldBlock: {
    flex: 1,
    marginBottom: 0,
    minWidth: 0,
    paddingVertical: 0,
  },
  fromToCompactField: {
    flexDirection: "row",
    alignItems: "center",
    width: "100%",
    borderWidth: 1,
    borderColor: SL.cardBorder,
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 10,
    backgroundColor: "#fff",
    minHeight: 34,
  },
  fromToCompactInput: {
    flex: 1,
    minWidth: 0,
    width: "100%",
    borderWidth: 0,
    paddingVertical: 0,
    paddingHorizontal: 0,
    fontSize: 13,
    fontWeight: "600",
    height: 18,
    lineHeight: 18,
    minHeight: 18,
    color: SL.navyText,
    backgroundColor: "transparent",
  },
  fromToCompactHit: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
  },
  fromToCompactClear: {
    marginLeft: 4,
    padding: 0,
    flexShrink: 0,
  },
  advancedDateRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 10,
  },
  filterGroupLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: SL.textSecondary,
    letterSpacing: 0.4,
    textTransform: "uppercase",
    marginBottom: 6,
    marginTop: 2,
  },
  filterGroupLabelDark: {
    color: "#a8b8cc",
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  filterChip: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    backgroundColor: "#fff",
  },
  filterChipDark: {
    backgroundColor: "#2a2a2a",
    borderColor: "#404040",
  },
  filterChipOn: {
    backgroundColor: "#1A7AB8",
    borderColor: "#1A7AB8",
  },
  relationshipGroupChip: {
    borderColor: SL.navy,
  },
  filterChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: SL.navyText,
  },
  filterChipTextDark: {
    color: "#e0e0e0",
  },
  filterChipTextOn: {
    color: "#fff",
  },
  networkCountText: {
    fontSize: 12,
    color: SL.textMuted,
    marginBottom: 10,
    marginTop: -4,
  },
  networkCountTextDark: {
    color: "#9aa8bc",
  },
  levelsInput: {
    width: 72,
    minWidth: 72,
    height: 36,
    overflow: "hidden",
  },
  advancedFiltersBody: {
    marginBottom: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: "#F7FAFE",
    borderWidth: 1,
    borderColor: SL.cardBorder,
  },
  advancedFiltersBodyDark: {
    backgroundColor: "#1a222e",
    borderColor: "#404040",
  },
  // ── Messages accordion ───────────────────────────────────────
  messagesAccordionBody: {
    backgroundColor: "#fff",
    borderRadius: 8,
    marginBottom: 8,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#eee",
  },
  messagesAccordionBodyDark: {
    backgroundColor: "#1e1e1e",
    borderColor: "#2a2a2a",
  },
  messagesRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 14,
    backgroundColor: "#fff",
    position: "relative",
  },
  messagesRowDark: { backgroundColor: "#1e1e1e" },
  // Same green treatment as MicroCard "new connection" rows.
  messagesRowUnread: {
    backgroundColor: "#f0fdf4",
    borderColor: "#86efac",
  },
  messagesRowUnreadDark: {
    backgroundColor: "#14532d33",
    borderColor: "#166534",
  },
  messagesRowBorder: { borderTopWidth: 1, borderTopColor: "#f0f0f0" },
  messagesRowBorderDark: { borderTopWidth: 1, borderTopColor: "#2a2a2a" },
  messagesAvatar: { marginRight: 12 },
  messagesAvatarImg: { width: 44, height: 44, borderRadius: 22 },
  messagesAvatarFallback: {
    backgroundColor: "#AF52DE",
    alignItems: "center",
    justifyContent: "center",
  },
  messagesAvatarText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  messagesTextBlock: { flex: 1 },
  messagesNameRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 3,
  },
  messagesName: { fontSize: 14, fontWeight: "600", color: "#222", flex: 1, marginRight: 8 },
  messagesNameDark: { color: "#fff" },
  messagesTime: { fontSize: 11, color: "#999" },
  messagesTimeDark: { color: "#666" },
  messagesPreview: { fontSize: 12, color: "#666" },
  messagesPreviewDark: { color: "#aaa" },
  blockedBadge: {
    marginLeft: 6,
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 8,
    backgroundColor: "#ffe0e0",
  },
  blockedBadgeText: { fontSize: 10, fontWeight: "700", color: "#c0392b" },
  viewersDropdownBtn: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 20,
    paddingVertical: 8,
    paddingHorizontal: 14,
    backgroundColor: "#f5f5f5",
    marginBottom: 4,
  },
  viewersDropdownBtnText: { fontSize: 14, color: "#333" },
  viewersDropdownMenu: {
    backgroundColor: "#fff",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#ddd",
    marginBottom: 8,
  },
  viewersDropdownItem: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#f0f0f0",
  },
  viewersDropdownItemText: { fontSize: 14, color: "#333" },
  viewersDropdownItemSubtext: { fontSize: 12, color: "#666", marginTop: 2 },
  viewersDropdownItemSubtextDark: { color: "#aaa" },
  viewersDropdownItemActive: { color: "#AF52DE", fontWeight: "600" },
  viewedTimestamp: { fontSize: 11, color: "#999", paddingHorizontal: 12, paddingBottom: 6 },
  viewedMetaCol: {
    alignItems: "flex-end",
    justifyContent: "center",
    flexShrink: 0,
    maxWidth: "48%",
    gap: 2,
  },
  viewedRelationshipAccessory: {
    fontSize: 11,
    fontWeight: "600",
    fontStyle: "italic",
    color: SL.textMuted,
    textAlign: "right",
  },
  viewedDateAccessory: {
    fontSize: 11,
    fontWeight: "600",
    color: SL.textMuted,
    flexShrink: 0,
    textAlign: "right",
  },
  viewedDateAccessoryDark: {
    color: "#9aa7b8",
  },
  messagesEmpty: { alignItems: "center", paddingVertical: 28 },
  messagesEmptyText: { marginTop: 10, fontSize: 14, color: "#aaa" },
  messagesEmptyTextDark: { color: "#666" },

  // ── Nearby accordion ─────────────────────────────────────────
  nearbyMapWrap: {
    marginBottom: 12,
    borderRadius: 10,
    overflow: "hidden",
    minHeight: 220,
    backgroundColor: "#e8eaed",
  },
  nearbyRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: "#fff",
    gap: 10,
  },
  nearbyRowDark: { backgroundColor: "#1e1e1e" },
  nearbyRowIgnored: { opacity: 0.6 },
  nearbyAvatar: { width: 40, height: 40, borderRadius: 20 },
  nearbyAvatarFallback: {
    backgroundColor: "#AF52DE",
    alignItems: "center",
    justifyContent: "center",
  },
  nearbyAvatarText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  nearbyDist: { fontSize: 11, color: "#888", marginTop: 2 },
  nearbyDistDark: { color: "#666" },
  nearbyBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: "#4B2E83",
    alignItems: "center",
    justifyContent: "center",
  },
  nearbyBtnChat: { backgroundColor: "#AF52DE", borderColor: "#AF52DE" },
  nearbyBtnIgnore: { backgroundColor: "#e57373", borderColor: "#e57373" },
  nearbyBtnUnignore: { backgroundColor: "#66bb6a", borderColor: "#66bb6a" },
  nearbyIgnoredHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: "#f0f0f0",
    backgroundColor: "#fafafa",
  },
  nearbyIgnoredHeaderDark: { backgroundColor: "#252525", borderTopColor: "#2a2a2a" },
  nearbyIgnoredTitle: { fontSize: 12, color: "#aaa" },
  nearbyIgnoredTitleDark: { color: "#666" },

  debugDropdownHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "rgba(36, 52, 194, 0.5)", // 50% of Connect header (#2434C2)
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 8,
    marginTop: 12,
    marginBottom: 8,
  },
  darkDebugDropdownHeader: {
    backgroundColor: "rgba(28, 40, 153, 0.5)", // 50% of Connect dark mode (#1C2899)
  },
  debugDropdownHeaderText: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#333",
    letterSpacing: 0.5,
  },
  darkDebugDropdownHeaderText: {
    color: "#e0e0e0",
  },
  storageKeyBlock: {
    marginBottom: 6,
  },
  storageKeyHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#eef0fb",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#d8dcf5",
  },
  darkStorageKeyHeader: {
    backgroundColor: "#2a2d3d",
    borderColor: "#3a3f55",
  },
  storageKeyHeaderText: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600",
    color: "#2434C2",
    marginRight: 8,
  },
  darkStorageKeyHeaderText: {
    color: "#b8c0ff",
  },
  storageKeyValueContainer: {
    marginTop: 4,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: "#f7f8fc",
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#e8eaf5",
  },
  darkStorageKeyValueContainer: {
    backgroundColor: "#1e1f28",
    borderColor: "#333",
  },
  storageValueText: {
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
    fontSize: 12,
  },
  darkValueText: {
    color: "#ccc",
  },
  darkKeyText: {
    color: "#e0e0e0",
  },
  sectionTitleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#e0e0e0",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#bbb",
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  sectionTitle: {
    fontWeight: "900",
    fontSize: 15,
    color: "#111",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  asyncStorageTitle: {
    fontWeight: "300",
    fontSize: 20,
    textAlign: "center",
    flex: 1,
    borderRadius: 8,
    padding: 10,
    height: 40,
  },
  eyeIconButton: {
    padding: 4,
  },
  keyText: { fontWeight: "bold", color: "#333" },
  valueText: { color: "#555", fontSize: 13 },
  inputRow: { flexDirection: "row", alignItems: "center", marginTop: 10 },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 8,
    padding: 8,
    marginRight: 8,
  },
  networkControlsRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
    flexWrap: "wrap",
    gap: 8,
  },
  networkControlLabel: {
    fontSize: 14,
    color: "#333",
    marginRight: 8,
  },
  darkNetworkControlLabel: {
    color: "#cccccc",
  },
  networkInput: {
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 4,
    width: 35,
    textAlign: "center",
    backgroundColor: "#fff",
    ...(Platform.OS === "web" &&
      {
        // Web-specific styles are handled in WebTextInput component
      }),
  },
  darkNetworkInput: {
    backgroundColor: "#444",
    color: "#fff",
    borderColor: "#666",
  },
  fetchButton: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 8,
  },
  fetchButtonActive: {
    backgroundColor: "#2434C2", // Blue color like Connect header
  },
  fetchButtonInactive: {
    backgroundColor: "#AF52DE", // Purple color
  },
  fetchButtonText: { color: "#fff", fontWeight: "600" },
  toggleContainer: {
    flexDirection: "row",
    justifyContent: "center",
    marginVertical: 12,
  },
  toggleButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
    backgroundColor: "#fff",
  },
  toggleButtonActive: {
    borderColor: "#2434C2",
    backgroundColor: "#2434C2",
  },
  toggleButtonText: {
    fontSize: 14,
    color: "#333",
    fontWeight: "500",
  },
  toggleButtonTextActive: {
    color: "#fff",
  },
  focusGraphWrap: {
    marginTop: 10,
    width: "100%",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#d0d4e8",
    overflow: "hidden",
    backgroundColor: "#fff",
    position: "relative",
  },
  focusGraphWrapDark: {
    borderColor: "#3a3a5c",
    backgroundColor: "#12121a",
  },
  focusGraphCanvas: {
    flex: 1,
    width: "100%",
    height: "100%",
  },
  focusGraphEmpty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  focusGraphCenterBtn: {
    position: "absolute",
    top: 10,
    right: 10,
    zIndex: 5,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.92)",
    borderWidth: 1,
    borderColor: "#d0d4e8",
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 3,
  },
  focusGraphCenterBtnDark: {
    backgroundColor: "rgba(30,30,46,0.92)",
    borderColor: "#3a3a5c",
  },
  qrCodeContainer: {
    alignItems: "center",
    marginBottom: 20,
  },
  qrCodeTitle: {
    fontSize: 30,
    fontWeight: "600",
    color: "#333",
    marginBottom: 5,
    fontStyle: "italic",
  },
  darkQrCodeTitle: {
    color: "#ffffff",
  },
  qrCodeSubtitle: {
    fontSize: 18,
    fontWeight: "400",
    color: "#000",
    marginBottom: 15,
    textAlign: "center",
  },
  darkQrCodeSubtitle: {
    color: "#aaa",
  },
  qrCodeSectionWrapper: {
    alignItems: "center",
    alignSelf: "center",
    width: "100%",
  },
  qrCodeWrapper: {
    width: 220,
    alignSelf: "center",
    padding: 10,
    backgroundColor: "#fff",
    borderRadius: 8,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: "#000",
  },
  darkQrCodeWrapper: {
    backgroundColor: "#1a1a1a",
  },
  qrCodeInfo: {
    marginTop: 10,
    alignItems: "center",
  },
  qrCodeInfoText: {
    fontSize: 18,
    color: "#333",
    marginBottom: 4,
  },
  darkQrCodeInfoText: {
    color: "#cccccc",
  },
  qrCodeMiniCardContainer: {
    // marginTop: 15,
    // marginBottom: 15,
    width: "100%",
    // borderWidth: 1,
    // borderColor: "#000",
    // borderRadius: 10,
    //overflow: "hidden",
  },
  debugToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 16,
    marginBottom: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: "#f5f5f5",
    borderRadius: 8,
    width: "100%",
  },
  darkDebugToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 8,
    marginBottom: 4,
    paddingVertical: 14,
    paddingHorizontal: 16,
    backgroundColor: "#e0e0e0",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#bbb",
    width: "100%",
  },
  debugToggleLabel: {
    fontWeight: "300",
    fontSize: 20,
    textAlign: "center",
    flex: 1,
    borderRadius: 8,
    padding: 10,
  },
  darkDebugToggleLabel: {
    color: "#b0b0b0",
  },
  eyeToggleButton: {
    padding: 8,
  },
  darkEyeToggleButton: {
    padding: 8,
  },
  qrCodeContainsContainer: {
    marginTop: 16,
    marginBottom: 16,
    padding: 12,
    backgroundColor: "#f0f8ff",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#4a90e2",
    width: "100%",
  },
  darkQrCodeContainsContainer: {
    backgroundColor: "#1a2332",
    borderColor: "#4a90e2",
  },
  qrCodeContainsTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#2c5282",
    marginBottom: 10,
  },
  darkQrCodeContainsTitle: {
    color: "#90cdf4",
  },
  qrCodeContainsContent: {
    backgroundColor: "#ffffff",
    borderRadius: 4,
    padding: 10,
    borderWidth: 1,
    borderColor: "#cbd5e0",
  },
  darkQrCodeContainsContent: {
    backgroundColor: "#0f172a",
    borderColor: "#334155",
  },
  qrCodeContainsRow: {
    flexDirection: "row",
    marginBottom: 8,
    flexWrap: "wrap",
  },
  qrCodeContainsKey: {
    fontSize: 12,
    fontWeight: "600",
    color: "#4a5568",
    marginRight: 8,
    minWidth: 120,
  },
  darkQrCodeContainsKey: {
    color: "#cbd5e0",
  },
  qrCodeContainsValue: {
    fontSize: 12,
    fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    color: "#1a202c",
    flex: 1,
  },
  darkQrCodeContainsValue: {
    color: "#e2e8f0",
  },
  ablyMessageContainer: {
    marginTop: 16,
    marginBottom: 16,
    padding: 12,
    backgroundColor: "#fef3c7",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#f59e0b",
    width: "100%",
  },
  darkAblyMessageContainer: {
    backgroundColor: "#2e1f0a",
    borderColor: "#f59e0b",
  },
  ablyMessageTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#92400e",
    marginBottom: 10,
  },
  darkAblyMessageTitle: {
    color: "#fcd34d",
  },
  ablyMessageContent: {
    backgroundColor: "#ffffff",
    borderRadius: 4,
    padding: 10,
    borderWidth: 1,
    borderColor: "#cbd5e0",
  },
  darkAblyMessageContent: {
    backgroundColor: "#0f172a",
    borderColor: "#334155",
  },
  ablyMessageRow: {
    flexDirection: "row",
    marginBottom: 8,
    flexWrap: "wrap",
  },
  ablyMessageKey: {
    fontSize: 12,
    fontWeight: "600",
    color: "#4a5568",
    marginRight: 8,
    minWidth: 100,
  },
  darkAblyMessageKey: {
    color: "#cbd5e0",
  },
  ablyMessageValue: {
    fontSize: 12,
    fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    color: "#1a202c",
    flex: 1,
  },
  darkAblyMessageValue: {
    color: "#e2e8f0",
  },
  filterContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginBottom: 15,
    marginTop: 15,
    gap: 8,
    zIndex: 9998,
  },
  filterButton: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    minWidth: 100,
    alignItems: "center",
  },
  filterButtonActive: {
    backgroundColor: "#2434C2",
    borderColor: "#2434C2",
  },
  filterButtonDisabled: {
    opacity: 0.5,
  },
  filterButtonText: {
    fontSize: 14,
    color: "#333",
    fontWeight: "500",
  },
  filterButtonTextActive: {
    color: "#fff",
    fontWeight: "600",
  },
  filterButtonTextDisabled: {
    color: "#999",
  },
  darkFilterButton: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  darkFilterButtonActive: {
    backgroundColor: "#AF52DE",
    borderColor: "#AF52DE",
  },
  darkFilterButtonDisabled: {
    opacity: 0.5,
  },
  darkFilterButtonText: {
    color: "#cccccc",
  },
  darkFilterButtonTextActive: {
    color: "#fff",
  },
  darkFilterButtonTextDisabled: {
    color: "#666",
  },
  dropdownContainer: {
    position: "relative",
    zIndex: 9999,
  },
  dropdownMenu: {
    position: "absolute",
    top: 40,
    left: 0,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 8,
    minWidth: 150,
    maxHeight: 200,
    boxShadow: "0px 2px 4px 0px rgba(0,0,0,0.1)",
    elevation: 10,
    zIndex: 10000,
  },
  darkDropdownMenu: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  dropdownItem: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
  },
  darkDropdownItem: {
    borderBottomColor: "#404040",
  },
  dropdownItemText: {
    fontSize: 14,
    color: "#333",
  },
  darkDropdownItemText: {
    color: "#cccccc",
  },
  dropdownItemSelected: {
    backgroundColor: "#f0f0f0",
  },
  darkDropdownItemSelected: {
    backgroundColor: "#404040",
  },
  searchContainer: {
    flexDirection: "row",
    marginTop: 10,
    alignItems: "center",
    position: "relative",
    minWidth: 200,
    width: "100%",
    flex: 1,
  },
  searchInputWrapper: {
    width: "100%",
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 16,
    backgroundColor: "#fff",
    overflow: "hidden",
  },
  searchInputInner: {
    borderWidth: 0,
    width: "100%",
    paddingVertical: 0,
    paddingHorizontal: 0,
    fontSize: 14,
    lineHeight: 18,
    color: "#333",
    backgroundColor: "transparent",
    minWidth: 0,
  },
  darkSearchInputWrapper: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  clearSearchButton: {
    position: "absolute",
    right: 10,
    padding: 5,
  },
  // Form Switch styles
  formSwitchContainer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#f8f9fa",
    borderRadius: 10,
    paddingHorizontal: 15,
    paddingVertical: 0,
    height: 56,
    marginTop: 6,
    marginBottom: 4,
    borderWidth: 1,
    borderColor: "#e0e0e0",
    alignSelf: "center",
    width: 286,
  },
  darkFormSwitchContainer: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  formSwitchTextContainer: {
    flex: 1,
    marginRight: 10,
  },
  formSwitchLabel: {
    fontSize: 16,
    fontWeight: "600",
    color: "#333",
    marginBottom: 4,
  },
  darkFormSwitchLabel: {
    color: "#fff",
  },
  formSwitchDescription: {
    fontSize: 13,
    color: "#666",
  },
  darkFormSwitchDescription: {
    color: "#aaa",
  },
  advancedFiltersHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#E8F1FE",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    marginTop: 2,
    marginBottom: 8,
  },
  darkAdvancedFiltersHeader: {
    backgroundColor: "#243448",
  },
  advancedFiltersHeaderText: {
    fontSize: 13,
    fontWeight: "700",
    color: SL.navyDeep,
    letterSpacing: 0.2,
  },
  darkAdvancedFiltersHeaderText: {
    color: "#e8f0ff",
  },
  controlRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 10,
    borderBottomWidth: 0,
    minWidth: 150,
  },
  controlRowLabel: {
    fontSize: 15,
    color: "#333",
    flex: 1,
  },
  advancedFilterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    width: "100%",
  },
  advancedFilterLabel: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
    width: 128,
  },
  advancedFilterLabelText: {
    flex: 0,
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: "auto",
    fontSize: 14,
    color: "#333",
  },
  advancedFilterInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: "stretch",
    justifyContent: "center",
    backgroundColor: "#fff",
  },
  advancedFilterDropdown: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  advancedFilterDropdownText: {
    flex: 1,
    minWidth: 0,
    textAlign: "left",
  },
  pullDownButton: {
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 16,
    width: 180,
    minWidth: 180,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#fff",
  },
  filterTextInputWrap: {
    alignItems: "stretch",
    paddingVertical: 6,
  },
  filterTextInputWrapActive: {
    borderColor: "#2434C2",
  },
  darkFilterTextInputWrap: {
    backgroundColor: "#2d2d2d",
    borderColor: "#555",
  },
  dateFilterBlock: {
    width: "100%",
    paddingVertical: 8,
  },
  dateFilterBlockLabel: {
    flex: 0,
    marginBottom: 6,
  },
  dateFilterFullField: {
    width: "100%",
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: "#fff",
    overflow: "hidden",
  },
  dateFilterFullInput: {
    flex: 1,
    minWidth: 0,
    width: "100%",
    borderWidth: 0,
    paddingVertical: 0,
    paddingHorizontal: 0,
    fontSize: 14,
    height: 24,
    lineHeight: 24,
    minHeight: 24,
    color: "#333",
    backgroundColor: "transparent",
    textAlign: "left",
  },
  dateFilterNativeHit: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
  },
  dateFilterClear: {
    marginLeft: 8,
    padding: 2,
  },
  datePickerModalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  datePickerModalSheet: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  datePickerModalTitle: {
    fontSize: 16,
    fontWeight: "600",
    marginBottom: 10,
    alignSelf: "stretch",
    textAlign: "center",
  },
  datePickerDone: {
    alignSelf: "center",
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  datePickerDoneText: {
    color: "#535db7",
    fontWeight: "600",
    fontSize: 14,
  },
  pullDownButtonCompact: {
    paddingVertical: 4,
    paddingHorizontal: 16,
  },
  pullDownButtonInputInner: {
    borderWidth: 0,
    width: "100%",
    paddingVertical: 0,
    paddingHorizontal: 0,
    fontSize: 14,
    height: 18,
    lineHeight: 18,
    color: "#333",
    backgroundColor: "transparent",
    minWidth: 0,
  },
  pullDownButtonActive: {
    borderColor: "#2434C2",
    backgroundColor: "#2434C2",
  },
  pullDownButtonText: {
    fontSize: 14,
    color: "#333",
    minWidth: 150,
  },
  pullDownButtonTextActive: {
    color: "#fff",
  },
  nearbyRadiusRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#efefef",
    backgroundColor: "#fff",
  },
  nearbyRadiusRowDark: {
    backgroundColor: "#1e1e1e",
    borderBottomColor: "#333",
  },
  nearbyRadiusLabel: {
    fontSize: 13,
    fontWeight: "500",
    color: "#555",
    marginRight: 10,
    flexShrink: 0,
  },
  nearbyRadiusLabelDark: {
    color: "#aaa",
  },
  nearbyRadiusValueWrap: {
    marginLeft: 10,
    minWidth: 76,
    alignItems: "flex-end",
    flexShrink: 0,
  },
  nearbyRadiusClearBtn: {
    flexDirection: "row",
    alignItems: "center",
  },
  nearbyRadiusValueActive: {
    fontSize: 13,
    fontWeight: "600",
    color: "#AF52DE",
  },
  nearbyRadiusClearIcon: {
    fontSize: 12,
    color: "#AF52DE",
  },
  nearbyRadiusValueText: {
    fontSize: 13,
    fontWeight: "500",
    color: "#555",
  },
  shareLocationModalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  shareLocationModalBox: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#fff",
    borderRadius: 12,
    padding: 22,
    alignItems: "center",
  },
  shareLocationModalTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#111",
    marginBottom: 10,
    textAlign: "center",
  },
  shareLocationModalText: {
    fontSize: 15,
    lineHeight: 22,
    color: "#444",
    textAlign: "center",
    marginBottom: 18,
  },
  shareLocationModalButtons: {
    flexDirection: "row",
    gap: 10,
    width: "100%",
  },
  shareLocationModalBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center",
  },
  shareLocationModalCancel: {
    backgroundColor: "#ccc",
  },
  shareLocationModalConfirm: {
    backgroundColor: "#AF52DE",
  },
  shareLocationModalCancelText: {
    color: "#333",
    fontWeight: "600",
    fontSize: 15,
  },
  shareLocationModalConfirmText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 15,
  },
});

export default ConnectScreen;
