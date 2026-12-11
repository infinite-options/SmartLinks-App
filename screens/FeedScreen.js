/**
 * Feed: Offering and Seeking posts from everyone, your own, or the ones you saved.
 * Data: GET /api/v1/feed (SmartLinks360-Backend/feed.py). Layout follows SearchScreen:
 *   1. Offering / Seeking / Events tabs (Events: coming soon)
 *   2. Search box, Search, Filters (inline panel with Clear all / Apply) and Map buttons
 *   3. Small chips: Everyone / Mine / Saved. Sort (Newest / Nearest / Lowest price / Top bounty) is
 *      its own button beside Filters.
 * Cards are short on purpose (who, how you're connected, when, title, price, where); the full post
 * is one tap away (OfferingDetail / WishDetail, which also show what the card showed).
 * Someone else's post: Message (when their settings allow), Refer (when there's a bounty), Save.
 * Your own post: views, saves, messages (and responses for Seeking), Edit, Hide / Show, Mark sold /
 * filled, Relist. The Assistant button creates a post (reviewed and saved in Edit Profile).
 * Staying fresh (like Instagram): the Feed reloads quietly when you come back to it (from a post,
 * Edit Profile, Chat...) and every 30 s while you're at the top of the list; scrolled down, a
 * "new posts" pill appears instead. Pull down or tap the footer's Feed button to refresh any time.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "@react-navigation/native";
import { getSavedEventUids } from "../utils/savedEvents";
import { Ionicons } from "@expo/vector-icons";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import BottomNavBar from "../components/BottomNavBar";
import FormAssistant from "../components/FormAssistant";
import { FEED_ENDPOINT } from "../apiConfig";
import { useDarkMode } from "../contexts/DarkModeContext";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { registerTabRefreshHandler } from "../utils/tabRefreshRegistry";
import { getSessionProfile } from "../utils/sessionProfile";
import { eventGroups, openExternalRegistration, eventIsOver, eventWhen, fetchFeedEvents, goingLabel, matchEvents, mixEvents, registrationAction, registrationErrorMessage, rememberEvent, setEventRegistration } from "../utils/feedEvents";
import { messagePoster, openPostDetail, referLabel, referPost, setPostSaved, updateOwnPost } from "../utils/feedPost";
import { connectionLabel, formatAgo, formatMiles } from "../utils/feedFormat";
import ProfileSectionItemImage from "../components/ProfileSectionItemImage";
import { resolveProfileItemImageUri } from "../utils/resolveProfileItemImageUri";
import { formatExpertiseModeForDisplay } from "../utils/expertiseMode";
import { getOfferingListMetricColumns } from "../utils/offeringDisplayLines";
import { getSeekingMetricColumns } from "../utils/seekingDisplayLines";
import { SL } from "../config/smartLinksTheme";

const PURPLE = "#9C45F7";
const PURPLE_LIGHT = "#F3EAFE";
// Press fade on phones only. On the web, a card or button that navigates away keeps its faded
// (grey) look when you come back, because the browser never sends the "press ended" event.
const PRESS_OPACITY = Platform.OS === "web" ? 1 : 0.85;

// Posts you've opened are shown greyed, like visited links. Remembered on this device per profile
// (AsyncStorage "feed_opened_<profile_uid>"), and the backend's "viewed" flag adds posts opened elsewhere.
const opened = { uid: null, keys: new Set() };
async function loadOpenedPosts() {
  const uid = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
  if (uid === opened.uid) return opened.keys;
  opened.uid = uid;
  opened.keys = new Set();
  try {
    JSON.parse((await AsyncStorage.getItem(`feed_opened_${uid}`)) || "[]").forEach((k) => opened.keys.add(k));
  } catch {
    // nothing remembered yet
  }
  return opened.keys;
}
function rememberOpenedPost(key) {
  if (opened.keys.has(key)) return;
  opened.keys.add(key);
  AsyncStorage.setItem(`feed_opened_${opened.uid}`, JSON.stringify([...opened.keys].slice(-1000))).catch(() => {});
}
const markOpened = (list, keys) => (list || []).map((p) => (keys.has(`${p.kind}-${p.uid}`) ? { ...p, viewed: true } : p));
const PAGE_SIZE = 20;
const MAP_LIMIT = 50;
const AUTO_REFRESH_MS = 30 * 1000; // while the Feed is on screen
const AT_TOP_PX = 80; // "at the top of the list": scrolled less than this
const KIND_LABEL = { offering: "Offering", seeking: "Seeking" };
const KIND_COLORS = { offering: { bg: "#E8F5E9", fg: "#2E7D32" }, seeking: { bg: "#E3F2FD", fg: "#1565C0" }, event: { bg: "#FCE4EC", fg: "#C2185B" } };

const SCOPES = [
  ["everyone", "Everyone"],
  ["mine", "Mine"],
  ["saved", "Saved"],
];
const SORTS = [
  ["newest", "Newest"],
  ["nearest", "Nearest"],
  ["price", "Lowest price"],
  ["bounty", "Top bounty"],
];
const DISTANCES = [null, 5, 10, 25, 50, 100]; // miles; null = any distance
const MODES = [
  ["in_person", "In-Person"],
  ["virtual", "Virtual"],
  ["delivered", "Delivered"],
];
const OFFERING_FLAGS = [
  ["free_shipping", "Free shipping"],
  ["returnable", "Returnable"],
  ["new_customers", "New customers only"],
];
const SHOW_OPTIONS = [
  ["everyone", "Everyone"],
  ["degree1", "1st-degree connections"],
  ["degree2", "Up to 2nd degree"],
  ["degree3", "Up to 3rd degree"],
];
const QUANTITY_OPTIONS = [
  ["unlimited", "No limit"],
  [1, "1"],
  [2, "2"],
  [5, "5"],
  [10, "10"],
];
const DEFAULT_FILTERS = { maxMiles: null, circlesFirst: true, modes: [], free_shipping: false, returnable: false, new_customers: false, condition: null };

const isUnderModeration = (item) => [1, 2].includes(Number(item.moderated || 0));
const soldLabel = (item) => (item.kind === "seeking" ? "Filled" : "Sold");
const plural = (n, word) => `${n || 0} ${word}${n === 1 ? "" : "s"}`;

const isOn = (v) => v === 1 || v === "1" || v === true || String(v).toLowerCase() === "true";

const METRIC_ALIGN = { Cost: "left", Rate: "left", Qty: "center", "Desired Qty": "center", Bounty: "right" };

/** Cost/Rate · Qty · Bounty boxes — same helpers the Offering / Seeking detail pages use. */
function feedMetricColumns(item) {
  const bountyType = String(item.bounty_type || item.profile_expertise_bounty_type || item.profile_wish_bounty_type || "").trim();
  const hasBounty = !!String(item.bounty || "").trim();
  if (item.kind === "seeking") {
    return getSeekingMetricColumns({
      ...item,
      profile_wish_cost: item.profile_wish_cost ?? item.cost,
      profile_wish_quantity: item.profile_wish_quantity ?? item.quantity,
      profile_wish_bounty: item.profile_wish_bounty ?? item.bounty,
      profile_wish_bounty_type: bountyType || (hasBounty ? "per_item" : "none"),
    });
  }
  return getOfferingListMetricColumns({
    ...item,
    profile_expertise_cost: item.profile_expertise_cost ?? item.cost,
    profile_expertise_quantity: item.profile_expertise_quantity ?? item.quantity,
    profile_expertise_bounty: item.profile_expertise_bounty ?? item.bounty,
    profile_expertise_bounty_type: bountyType || (hasBounty ? "per_item" : "none"),
  });
}

function FeedMetricBox({ columnLabel, value, subtext, darkMode, align = "left" }) {
  if (!value && !subtext && columnLabel !== "Bounty") return null;
  const alignStyle = align === "center" ? styles.metricAlignCenter : align === "right" ? styles.metricAlignRight : null;
  return (
    <View style={[styles.metricBox, darkMode && styles.metricBoxDark, alignStyle]}>
      {!!columnLabel && <Text style={[styles.metricLabel, darkMode && styles.metricLabelDark]}>{columnLabel}</Text>}
      {!!value && (
        <Text style={[styles.metricValue, darkMode && styles.textLight, align === "center" && styles.metricTextCenter, align === "right" && styles.metricTextRight]} numberOfLines={1}>
          {value}
        </Text>
      )}
      {!!subtext && <Text style={[styles.metricSubtext, darkMode && styles.metaTextDark]}>{subtext}</Text>}
    </View>
  );
}

/** Mode / location / fulfillment pills under the metrics (Qty lives in the Cost/Qty/Bounty row). */
function postChips(item, where) {
  const chips = [];
  if (where) chips.push({ key: "where", value: where, icon: "location-outline" });
  const mode = formatExpertiseModeForDisplay(item.mode);
  if (mode) chips.push({ key: "mode", value: mode, accent: true });
  if (item.kind === "offering") {
    const condition = String(item.profile_expertise_condition_type || "").trim().toLowerCase();
    if (condition === "new" || condition === "used") chips.push({ key: "condition", label: "Condition", value: condition === "new" ? "New" : "Used" });
    if (isOn(item.profile_expertise_free_shipping)) chips.push({ key: "shipping", value: "Free shipping" });
    if (isOn(item.profile_expertise_is_returnable)) chips.push({ key: "returnable", label: "Returnable", value: "Yes" });
  }
  return chips;
}

function statusLabel(item) {
  const moderated = Number(item.moderated || 0);
  if (moderated === 2) return "Under review";
  if (moderated === 1) return "Taken down";
  if (String(item.is_public) === "0") return "Hidden";
  return "";
}

/** How many filters in the panel differ from the defaults (shown on the Filters button). */
function filterCount(f, offeringOn) {
  return (
    (f.maxMiles != null ? 1 : 0) +
    (f.circlesFirst ? 0 : 1) +
    f.modes.length +
    (offeringOn ? OFFERING_FLAGS.filter(([k]) => f[k]).length + (f.condition ? 1 : 0) : 0)
  );
}

// ---------------------------------------------------------------------------
// Small building blocks (sized like SearchScreen's)
// ---------------------------------------------------------------------------

function Pill({ label, selected, onPress, darkMode, icon }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={[styles.pill, darkMode && styles.pillDark, selected && styles.pillSelected]}
      accessibilityRole='button'
      accessibilityState={{ selected }}
    >
      {!!icon && <Ionicons name={icon} size={12} color={selected ? "#fff" : darkMode ? "#ddd" : "#333"} />}
      <Text style={[styles.pillText, darkMode && styles.pillTextDark, selected && styles.pillTextSelected]}>{label}</Text>
    </TouchableOpacity>
  );
}

function FilterChip({ label, selected, onPress, darkMode }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={[styles.filterChip, darkMode && styles.filterChipDark, selected && styles.filterChipSelected]}
      accessibilityRole='button'
      accessibilityState={{ selected }}
    >
      <Text style={[styles.filterChipText, darkMode && styles.textLight, selected && styles.filterChipTextSelected]}>{label}</Text>
    </TouchableOpacity>
  );
}

function PanelSection({ title, hint, children, darkMode }) {
  return (
    <View style={styles.panelSection}>
      <Text style={[styles.panelSectionTitle, darkMode && styles.textLight]}>{title}</Text>
      {!!hint && <Text style={styles.panelHint}>{hint}</Text>}
      <View style={styles.panelChips}>{children}</View>
    </View>
  );
}

/** A short list of choices that slides up (Show… / Relist…). */
function OptionSheet({ visible, title, options, onPick, onClose, darkMode }) {
  return (
    <Modal visible={visible} transparent animationType='fade' onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose}>
        <Pressable style={[styles.sheet, darkMode && styles.cardDark]}>
          <Text style={[styles.sheetTitle, darkMode && styles.textLight]}>{title}</Text>
          {options.map(([key, label]) => (
            <TouchableOpacity
              key={String(key)}
              style={styles.sheetRow}
              onPress={() => {
                onPick(key);
                onClose();
              }}
            >
              <Text style={[styles.sheetRowText, darkMode && styles.textLight]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function SmallButton({ icon, label, onPress, filled, disabled }) {
  return (
    <TouchableOpacity
      style={[styles.smallButton, filled && styles.smallButtonFilled, disabled && { opacity: 0.5 }]}
      activeOpacity={PRESS_OPACITY}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole='button'
    >
      <Ionicons name={icon} size={14} color={filled ? "#fff" : PURPLE} />
      <Text style={[styles.smallButtonText, filled && styles.smallButtonTextFilled]} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

/** An event (from the Events tab), laid out like a post card. Tap opens its EventDetail screen. */
function EventCard({ event, darkMode, viewed, mine, busy, onOpen, onHost, onRegister }) {
  const host = [event.host_first_name, event.host_last_name].filter(Boolean).join(" ") || "SmartLinks360 member";
  const going = Number(event.event_attendee_count) || 0;
  const action = registrationAction(event);
  const over = eventIsOver(event);
  const when = eventWhen(event.event_start, event.event_end);
  const colors = KIND_COLORS.event;
  return (
    <TouchableOpacity onPress={onOpen} activeOpacity={PRESS_OPACITY} style={[styles.card, darkMode && styles.cardDark, viewed && styles.cardViewed]}>
      <View style={styles.cardTop}>
        <TouchableOpacity style={styles.poster} activeOpacity={PRESS_OPACITY} onPress={onHost} accessibilityRole='link' accessibilityLabel={`Open ${host}'s profile`}>
          {event.host_image ? (
            <Image source={{ uri: event.host_image }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, styles.avatarEmpty]}>
              <Ionicons name='person' size={18} color='#999' />
            </View>
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.name, darkMode && styles.textLight]} numberOfLines={1}>
              {host}
              <Text style={styles.ago}> · {mine ? "your event" : "hosting"}</Text>
            </Text>
            {event.event_visibility === "connections" && (
              <View style={styles.connection}>
                <Ionicons name='people-outline' size={11} color={PURPLE} />
                <Text style={styles.connectionText}>Connections only</Text>
              </View>
            )}
          </View>
        </TouchableOpacity>
        <View style={[styles.kindBadge, { backgroundColor: colors.bg }]}>
          <Text style={[styles.kindBadgeText, { color: colors.fg }]}>Event</Text>
        </View>
      </View>

      <Text style={[styles.title, styles.eventTitle, darkMode && styles.textLight]} numberOfLines={2}>
        {event.event_title || "Untitled event"}
      </Text>

      <View style={styles.metaBlock}>
        {!!when && (
          <View style={styles.metaRow}>
            <Ionicons name='time-outline' size={16} color={colors.fg} />
            <Text style={[styles.metaText, darkMode && styles.metaTextDark]}>{when}</Text>
          </View>
        )}
        {!!event.event_location && (
          <View style={styles.metaRow}>
            <Ionicons name='location-outline' size={16} color={colors.fg} />
            <Text style={[styles.metaText, darkMode && styles.metaTextDark]} numberOfLines={1}>
              {event.event_location}
            </Text>
          </View>
        )}
      </View>

      <View style={[styles.footer, styles.footerRow, darkMode && styles.footerDark]}>
        <View style={styles.buttons}>
          {over ? (
            <Text style={styles.stats}>Ended</Text>
          ) : mine ? (
            <SmallButton icon='create-outline' label='Details' onPress={onOpen} />
          ) : (
            <SmallButton icon={action.icon} label={action.label} onPress={onRegister} filled={action.filled} disabled={busy || action.disabled} />
          )}
        </View>
        {(going > 0 || event.event_capacity != null) && <Text style={styles.stats}>{goingLabel(event)}</Text>}
      </View>
    </TouchableOpacity>
  );
}

function PostCard({ item, mine, darkMode, onOpen, onPoster, onMessage, onRefer, onSave, onEdit, onOwnerAction, busy }) {
  const own = mine || item.is_own;
  const name = [item.first_name, item.last_name].filter(Boolean).join(" ") || "SmartLinks360 member";
  const ago = formatAgo(item.age_seconds);
  const connection = own ? "" : connectionLabel(item);
  const where = [[item.city, item.state].filter(Boolean).join(", "), formatMiles(item.distance_miles)].filter(Boolean).join(" · ");
  const kindColors = KIND_COLORS[item.kind];
  const status = own ? statusLabel(item) : "";
  const refer = own ? "" : referLabel(item, { short: true });
  const hidden = String(item.is_public) === "0";
  const locked = isUnderModeration(item);
  const st = item.stats;
  const description = String(item.description || "").trim();
  const imageUri = resolveProfileItemImageUri(item.image, item.profile_uid);
  const metrics = feedMetricColumns(item);
  const chips = postChips(item, where);

  return (
    <TouchableOpacity onPress={onOpen} activeOpacity={PRESS_OPACITY} style={[styles.card, darkMode && styles.cardDark, item.viewed && styles.cardViewed]}>
      <View style={styles.cardTop}>
        <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={onPoster} accessibilityRole='link' accessibilityLabel={`Open ${name}'s profile`} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
          {item.profile_image ? (
            <Image source={{ uri: item.profile_image }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, styles.avatarEmpty]}>
              <Ionicons name='person' size={14} color='#999' />
            </View>
          )}
        </TouchableOpacity>
        <Text style={[styles.name, darkMode && styles.textLight]} numberOfLines={1}>
          {name}
          {!!ago && <Text style={styles.ago}> · {ago}</Text>}
        </Text>
        {!!connection && (
          <View style={styles.connection}>
            <Ionicons name='people-outline' size={11} color={PURPLE} />
            <Text style={styles.connectionText} numberOfLines={1}>
              {connection}
            </Text>
          </View>
        )}
        <View style={[styles.kindBadge, { backgroundColor: kindColors.bg }]}>
          <Text style={[styles.kindBadgeText, { color: kindColors.fg }]}>{KIND_LABEL[item.kind]}</Text>
        </View>
      </View>

      <View style={styles.body}>
        <ProfileSectionItemImage section={item.kind} imageUri={imageUri} imageIsPublic={item.image_is_public} size={56} darkMode={darkMode} />
        <View style={styles.bodyText}>
          <Text style={[styles.title, darkMode && styles.textLight]} numberOfLines={1}>
            {item.title || "Untitled"}
          </Text>
          {!!description && (
            <Text style={[styles.description, darkMode && styles.metaTextDark]} numberOfLines={1}>
              {description}
            </Text>
          )}
        </View>
      </View>

      {metrics.length > 0 ? (
        <View style={styles.metricsRow}>
          {metrics.map((col) => (
            <FeedMetricBox key={col.label} columnLabel={col.label} value={col.value} subtext={col.subtext} darkMode={darkMode} align={METRIC_ALIGN[col.label] || "left"} />
          ))}
        </View>
      ) : null}

      {(chips.length > 0 || item.sold || !!status) && (
        <View style={styles.chips}>
          {item.sold && <Text style={styles.soldBadge}>{soldLabel(item)}</Text>}
          {!!status && <Text style={styles.statusBadge}>{status}</Text>}
          {chips.map((c) => (
            <View key={c.key} style={[styles.chip, c.accent && styles.chipAccent, darkMode && styles.chipDark]}>
              {!!c.icon && <Ionicons name={c.icon} size={12} color={c.accent ? "#1565C0" : SL.textSecondary} style={{ marginRight: 3 }} />}
              {!!c.label && <Text style={[styles.chipLabel, darkMode && styles.metaTextDark]}>{c.label} </Text>}
              <Text style={[styles.chipValue, c.accent && styles.chipValueAccent, darkMode && styles.textLight]} numberOfLines={1}>
                {c.value}
              </Text>
            </View>
          ))}
        </View>
      )}

      {own ? (
        <View style={[styles.footer, darkMode && styles.footerDark]}>
          {!!st && (
            <View style={styles.footerRow}>
              <Text style={[styles.stats, { flexShrink: 1 }]}>
                {[plural(st.views, "view"), plural(st.saves, "save"), plural(st.messages, "message")].filter(Boolean).join("  ·  ")}
              </Text>
            </View>
          )}
          <View style={styles.buttons}>
            <SmallButton icon='create-outline' label='Edit' onPress={onEdit} />
            {!locked && (
              <SmallButton
                icon={hidden ? "eye-outline" : "eye-off-outline"}
                label={hidden ? "Show…" : "Hide"}
                onPress={() => onOwnerAction(hidden ? "show" : "hide")}
                disabled={busy}
              />
            )}
            <SmallButton
              icon={item.sold ? "refresh-outline" : "checkmark-done-outline"}
              label={item.sold ? (item.kind === "seeking" ? "Reopen…" : "Relist…") : `Mark ${soldLabel(item).toLowerCase()}`}
              onPress={() => onOwnerAction(item.sold ? "relist" : "sold")}
              disabled={busy}
            />
            {busy && <ActivityIndicator size='small' color={PURPLE} />}
          </View>
        </View>
      ) : (
        <View style={[styles.footer, styles.footerRow, darkMode && styles.footerDark]}>
          <View style={styles.buttons}>
            {item.can_message !== false && <SmallButton icon='chatbubble-ellipses-outline' label='Message' onPress={onMessage} />}
            {!!refer && <SmallButton icon='gift-outline' label={refer} onPress={onRefer} filled />}
          </View>
          <TouchableOpacity
            onPress={onSave}
            accessibilityRole='button'
            accessibilityLabel={item.saved ? "Remove from saved" : "Save"}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name={item.saved ? "heart" : "heart-outline"} size={21} color={item.saved ? "#E0245E" : "#999"} />
          </TouchableOpacity>
        </View>
      )}
    </TouchableOpacity>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export default function FeedScreen({ navigation }) {
  const { darkMode } = useDarkMode();
  const [kinds, setKinds] = useState({ offering: true, seeking: true, events: true });
  const [scope, setScope] = useState("everyone");
  const [sort, setSort] = useState("newest");
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(DEFAULT_FILTERS); // applied
  const [draft, setDraft] = useState(DEFAULT_FILTERS); // being edited in the panel
  const [panelOpen, setPanelOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);

  const [items, setItems] = useState([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [origin, setOrigin] = useState(undefined); // undefined until loaded; null = no home location
  const [loadedAt, setLoadedAt] = useState(null);
  const [newCount, setNewCount] = useState(0);

  const [notice, setNotice] = useState("");
  const [openingMap, setOpeningMap] = useState(false);
  const [ownerSheet, setOwnerSheet] = useState(null); // { type: "show" | "relist", item }
  const [busyKey, setBusyKey] = useState(null);
  const [events, setEvents] = useState([]); // upcoming events from the Events tab, mixed into Everyone
  const [myUid, setMyUid] = useState("");
  const [openedTick, setOpenedTick] = useState(0); // bumps when an event is opened, so it shows greyed
  const [showAssistant, setShowAssistant] = useState(false);
  const [profileAddress, setProfileAddress] = useState({ city: "", state: "" });

  const requestId = useRef(0);
  const lastLoadRef = useRef(0); // when page 0 last loaded (ms)
  const atTopRef = useRef(true); // list scrolled to (near) the top
  const noticeTimer = useRef(null);
  const listRef = useRef(null);

  const kind = kinds.offering === kinds.seeking ? "all" : kinds.offering ? "offering" : "seeking";
  const showPosts = kinds.offering || kinds.seeking;
  const appliedCount = filterCount(filters, kinds.offering);

  const showNotice = useCallback((text) => {
    setNotice(text);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 2800);
  }, []);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  // Search after a short pause in typing (or right away with the Search button / Enter).
  useEffect(() => {
    const t = setTimeout(() => setQuery(queryInput.trim()), 400);
    return () => clearTimeout(t);
  }, [queryInput]);

  // The assistant prefills the location from the profile, as it does in Edit Profile.
  useEffect(() => {
    getSessionProfile()
      .then((s) => {
        const pi = s?.personalInfo || s?.rawProfile?.personal_info || {};
        setProfileAddress({ city: pi.profile_personal_city || "", state: pi.profile_personal_state || "" });
      })
      .catch(() => {});
  }, []);

  const buildParams = useCallback(
    async (pageToLoad, limit) => {
      const profileUid = (await AsyncStorage.getItem("profile_uid")) || "";
      const params = new URLSearchParams({ kind, scope, sort, page: String(pageToLoad), limit: String(limit) });
      if (profileUid) params.set("viewer_uid", profileUid);
      if (query) params.set("q", query);
      if (filters.maxMiles != null) params.set("max_miles", String(filters.maxMiles));
      if (!filters.circlesFirst) params.set("circles_first", "0");
      if (filters.modes.length) params.set("mode", filters.modes.join(","));
      if (kinds.offering) {
        OFFERING_FLAGS.forEach(([k]) => filters[k] && params.set(k, "1"));
        if (filters.condition) params.set("condition", filters.condition);
      }
      return params;
    },
    [kind, kinds.offering, scope, sort, query, filters],
  );

  // Events (from the Events tab) shown among the posts. A failure just leaves them out.
  // Everyone: upcoming events you may see. Mine: the events you host. Saved: upcoming events saved on this device.
  const loadEvents = useCallback(async () => {
    try {
      const [list, me, savedUids] = await Promise.all([
        fetchFeedEvents(scope === "mine" ? "mine" : "upcoming"),
        AsyncStorage.getItem("profile_uid"),
        scope === "saved" ? getSavedEventUids() : Promise.resolve(null),
      ]);
      setEvents(savedUids ? list.filter((ev) => savedUids.includes(String(ev.event_uid))) : list);
      setMyUid(String(me || "").trim());
    } catch (e) {
      console.warn("Feed: couldn't load events", e?.message || e);
    }
  }, [scope]);

  const load = useCallback(
    async (pageToLoad = 0, { refresh = false, silent = false } = {}) => {
      const id = ++requestId.current;
      if (!silent) (refresh ? setRefreshing : setLoading)(true);
      setError("");
      try {
        const params = await buildParams(pageToLoad, PAGE_SIZE);
        const res = await fetch(`${FEED_ENDPOINT}?${params.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (id !== requestId.current) return;
        if (!res.ok) throw new Error(data?.message || "Couldn't load the feed.");
        const openedKeys = await loadOpenedPosts();
        if (id !== requestId.current) return;
        const fresh = markOpened(data.items, openedKeys);
        setItems((prev) => (pageToLoad === 0 ? fresh : [...prev, ...fresh]));
        setHasMore(!!data.has_more);
        setOrigin(data.origin ?? null);
        setPage(pageToLoad);
        if (pageToLoad === 0) {
          loadEvents();
          setLoadedAt(data.server_time || null);
          setNewCount(0);
          lastLoadRef.current = Date.now();
        }
      } catch (e) {
        // A quiet background refresh that fails keeps what's on screen.
        if (id === requestId.current && !silent) setError(e instanceof TypeError ? "Couldn't reach the server. Pull down to try again." : e.message);
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [buildParams, loadEvents],
  );

  useEffect(() => {
    setItems([]);
    load(0);
  }, [load]);

  useEffect(() => registerTabRefreshHandler("Feed", () => load(0, { refresh: true })), [load]);

  // Coming back to the Feed (from a post, Edit Profile, Chat...): reload quietly, so posts you
  // removed or changed elsewhere are gone or updated right away.
  useFocusEffect(
    useCallback(() => {
      if (lastLoadRef.current && Date.now() - lastLoadRef.current > 1500) load(0, { silent: true });
    }, [load]),
  );

  // While the Feed is on screen: every 30 s, at the top of the list reload quietly (new, edited and
  // removed posts all show up); scrolled down, show a "new posts" pill instead of moving the list.
  useFocusEffect(
    useCallback(() => {
      if (!loadedAt) return undefined;
      let cancelled = false;
      const tick = async () => {
        if (atTopRef.current) {
          load(0, { silent: true });
          return;
        }
        if (scope === "saved" || sort !== "newest") return;
        try {
          const params = await buildParams(0, 1);
          params.set("count_only", "1");
          params.set("newer_than", loadedAt);
          const res = await fetch(`${FEED_ENDPOINT}?${params.toString()}`);
          const data = await res.json().catch(() => ({}));
          if (!cancelled && res.ok) setNewCount(Number(data.new_count) || 0);
        } catch {
          // background check: stay quiet
        }
      };
      const timer = setInterval(tick, AUTO_REFRESH_MS);
      return () => {
        cancelled = true;
        clearInterval(timer);
      };
    }, [loadedAt, load, buildParams, scope, sort]),
  );

  // ---- header actions
  const toggleKind = (key) => {
    setKinds((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      return next.offering || next.seeking || next.events ? next : prev; // keep at least one
    });
  };
  const openPanel = () => {
    if (panelOpen) return setPanelOpen(false);
    setSortOpen(false);
    setDraft(filters);
    setPanelOpen(true);
  };
  const openSort = () => {
    setPanelOpen(false);
    setSortOpen((v) => !v);
  };
  const pickSort = (key) => {
    setSort(key);
    setSortOpen(false);
  };
  const applyPanel = () => {
    setFilters(draft);
    setPanelOpen(false);
  };
  const toggleDraftMode = (key) => setDraft((d) => ({ ...d, modes: d.modes.includes(key) ? d.modes.filter((m) => m !== key) : [...d.modes, key] }));

  // ---- card actions
  const keyOf = (item) => `${item.kind}-${item.uid}`;
  const openPoster = (item) => {
    const uid = String(item.profile_uid || "").trim();
    if (!uid) return;
    // Push so Back returns to the Feed. navigate() would reuse the Profile already under the Feed and drop this screen.
    navigation.push("Profile", { profile_uid: uid, returnTo: "Feed", fromConnection: true });
  };
  const message = (item) => messagePoster(navigation, item).catch(() => showNotice("Couldn't open the chat. Please try again."));
  const refer = async (item) => {
    try {
      const me = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
      const result = await referPost(navigation, item, me);
      if (result === "copied") showNotice("Link copied. Share it with a friend who might want this.");
    } catch {
      showNotice("Couldn't share this post. Please try again.");
    }
  };
  const toggleSave = async (item) => {
    const next = !item.saved;
    setItems((prev) => prev.map((p) => (keyOf(p) === keyOf(item) ? { ...p, saved: next } : p)));
    try {
      await setPostSaved(item, next);
      if (next) showNotice("Saved. Find it under Saved.");
    } catch (e) {
      setItems((prev) => prev.map((p) => (keyOf(p) === keyOf(item) ? { ...p, saved: !next } : p)));
      showNotice(e.message || "Couldn't update saved posts.");
    }
  };
  const runOwnerAction = async (item, action, extra = {}) => {
    setBusyKey(keyOf(item));
    try {
      const updated = await updateOwnPost(item, action, extra);
      if (updated) setItems((prev) => prev.map((p) => (keyOf(p) === keyOf(item) ? { ...p, ...updated, stats: p.stats } : p)));
      showNotice(
        {
          hide: "Hidden. Only you can see it now.",
          show: "Visible again.",
          sold: `Marked ${soldLabel(item).toLowerCase()}. It's off the Feed until you relist it.`,
          relist: "Back on the Feed.",
        }[action],
      );
    } catch (e) {
      showNotice(e.message || "Couldn't update the post.");
    } finally {
      setBusyKey(null);
    }
  };
  const ownerAction = (item, action) => (action === "show" || action === "relist" ? setOwnerSheet({ type: action, item }) : runOwnerAction(item, action));

  // ---- assistant: same one as Edit Profile; the new post opens there to review and save
  const assistantDone = (assistantKind, assistantDraft) => {
    setShowAssistant(false);
    navigation.navigate("EditProfile", { assistantDraft: { kind: assistantKind, draft: assistantDraft, at: Date.now() } });
  };

  // ---- map: the Feed map shows the same posts (search, filters, scope) as pins
  const openMap = async () => {
    if (openingMap) return;
    setOpeningMap(true);
    try {
      const params = await buildParams(0, MAP_LIMIT);
      navigation.navigate("FeedMap", { feedQuery: params.toString(), origin: origin || null });
    } finally {
      setOpeningMap(false);
    }
  };

  const showNewPosts = () => {
    listRef.current?.scrollToOffset?.({ offset: 0, animated: true });
    setNewCount(0);
    load(0, { refresh: true });
  };

  // Events appear in Everyone when the feed isn't narrowed to something events don't have
  // (only Offering or only Seeking, distance, mode or offering-only filters). Search applies to them too.
  const showEvents =
    kinds.events &&
    filters.maxMiles == null &&
    !filters.modes.length &&
    !OFFERING_FLAGS.some(([k]) => filters[k]) &&
    !filters.condition;
  const listData = useMemo(() => {
    const posts = showPosts ? items : [];
    if (!showEvents) return posts;
    const evs = matchEvents(events, query);
    return showPosts ? mixEvents(posts, evs, hasMore) : mixEvents([], evs, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openedTick: re-render after opening an event
  }, [showPosts, showEvents, items, events, query, hasMore, openedTick]);
  const openEvent = (ev) => {
    rememberOpenedPost(`event-${ev.event_uid}`);
    setOpenedTick((t) => t + 1);
    rememberEvent(ev);
    navigation.navigate("EventDetail", { event_uid: ev.event_uid });
  };
  const toggleRegister = async (ev) => {
    const key = `event-${ev.event_uid}`;
    if (busyKey) return;
    const act = registrationAction(ev);
    if (act.external) {
      openExternalRegistration(ev); // imported from Luma / Meetup: guests register there
      return;
    }
    const cancels = act.cancels;
    if (!cancels && eventGroups(ev).length) {
      openEvent(ev); // the event has groups (Recruiter / Attendee ...): register on its page, where you pick one
      return;
    }
    const patch = (fields) => setEvents((prev) => prev.map((e) => (e.event_uid === ev.event_uid ? { ...e, ...fields } : e)));
    setBusyKey(key);
    // No optimistic update: whether you get a seat or a waitlist place is decided by the server.
    try {
      const summary = await setEventRegistration(ev.event_uid, !cancels);
      if (summary) patch(summary);
      if (!cancels && summary?.event_my_status === "waitlisted") showNotice("You're on the waitlist. The host will let you know if you're approved.");
    } catch (e) {
      if (e?.status === 409 || e?.status === 403) loadEvents(); // the event filled up (or the host declined you) since this card loaded
      showNotice(registrationErrorMessage(e, cancels));
    } finally {
      setBusyKey(null);
    }
  };

  const empty = !loading && !refreshing && !error && listData.length === 0;
  const needsHome = origin === null && (sort === "nearest" || filters.maxMiles != null);

  const header = (
    <View style={[styles.header, darkMode && styles.headerDark]}>
      {/* 1. What to show */}
      <View style={styles.tabs}>
        {[
          ["offering", "Offering", "offering"],
          ["seeking", "Seeking", "seeking"],
          ["events", "Events", "event"],
        ].map(([key, label, colorKey]) => {
          const on = kinds[key];
          const colors = KIND_COLORS[colorKey];
          return (
            <TouchableOpacity
              key={key}
              style={[styles.tab, darkMode && styles.tabDark, on && { backgroundColor: colors.bg }]}
              onPress={() => toggleKind(key)}
              accessibilityRole='button'
              accessibilityState={{ selected: on }}
            >
              <Text style={[styles.tabText, darkMode && styles.textLight, on && { color: colors.fg }]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* 2. Search, Filters, Map */}
      <View style={styles.searchRow}>
        <TextInput
          value={queryInput}
          onChangeText={setQueryInput}
          onSubmitEditing={() => setQuery(queryInput.trim())}
          placeholder='What are you looking for?'
          placeholderTextColor='#888'
          style={[styles.searchInput, darkMode && styles.searchInputDark]}
          returnKeyType='search'
          autoCapitalize='none'
          autoCorrect={false}
        />
        <TouchableOpacity
          style={[styles.iconButton, darkMode && styles.iconButtonDark]}
          onPress={() => setQuery(queryInput.trim())}
          accessibilityLabel='Search'
        >
          <Ionicons name='search' size={20} color={darkMode ? "#fff" : "#333"} />
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.iconButton, darkMode && styles.iconButtonDark, (panelOpen || appliedCount > 0) && styles.iconButtonActive]}
          onPress={openPanel}
          accessibilityLabel='Filters'
        >
          <Ionicons name='filter' size={20} color={darkMode ? "#fff" : "#333"} />
          {appliedCount > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{appliedCount}</Text>
            </View>
          )}
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.iconButton, darkMode && styles.iconButtonDark, (sortOpen || sort !== "newest") && styles.iconButtonActive]}
          onPress={openSort}
          accessibilityLabel={`Sort: ${SORTS.find(([k]) => k === sort)[1]}`}
        >
          <Ionicons name='swap-vertical' size={20} color={darkMode ? "#fff" : "#333"} />
          {sort !== "newest" && <View style={styles.dot} />}
        </TouchableOpacity>
        <TouchableOpacity style={[styles.iconButton, darkMode && styles.iconButtonDark]} onPress={openMap} accessibilityLabel='Show on map'>
          {openingMap ? <ActivityIndicator size='small' color={PURPLE} /> : <Ionicons name='map-outline' size={20} color={darkMode ? "#fff" : "#333"} />}
        </TouchableOpacity>
      </View>

      {/* 3. Whose posts (and the current order, when it isn't Newest) */}
      <View style={styles.pillRow}>
        {SCOPES.map(([key, label]) => (
          <Pill key={key} label={label} selected={scope === key} onPress={() => setScope(key)} darkMode={darkMode} />
        ))}
        {sort !== "newest" && (
          <TouchableOpacity onPress={openSort} style={styles.sortedBy} accessibilityRole='button'>
            <Text style={styles.sortedByText}>Sorted: {SORTS.find(([k]) => k === sort)[1]}</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity onPress={() => navigation.navigate("CreateEvent")} style={styles.createEvent} activeOpacity={PRESS_OPACITY} accessibilityRole='button' accessibilityLabel='Create an event'>
          <Ionicons name='add' size={15} color='#fff' />
          <Text style={styles.createEventText}>Event</Text>
        </TouchableOpacity>
      </View>

      {/* Sort menu */}
      {sortOpen && (
        <View style={[styles.panel, darkMode && styles.cardDark]}>
          <View style={[styles.panelHeader, darkMode && styles.footerDark]}>
            <Text style={[styles.panelTitle, darkMode && styles.textLight]}>Sort by</Text>
            <TouchableOpacity onPress={() => setSortOpen(false)} accessibilityLabel='Close sort'>
              <Ionicons name='close' size={22} color={darkMode ? "#fff" : "#333"} />
            </TouchableOpacity>
          </View>
          {SORTS.map(([key, label]) => (
            <TouchableOpacity
              key={key}
              style={styles.sortRow}
              onPress={() => pickSort(key)}
              accessibilityRole='button'
              accessibilityState={{ selected: sort === key }}
            >
              <Text style={[styles.sortRowText, darkMode && styles.textLight, sort === key && styles.sortRowTextOn]}>{label}</Text>
              {sort === key && <Ionicons name='checkmark' size={18} color={PURPLE} />}
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Filters panel */}
      {panelOpen && (
        <View style={[styles.panel, darkMode && styles.cardDark]}>
          <View style={[styles.panelHeader, darkMode && styles.footerDark]}>
            <Text style={[styles.panelTitle, darkMode && styles.textLight]}>Filters</Text>
            <TouchableOpacity onPress={() => setPanelOpen(false)} accessibilityLabel='Close filters'>
              <Ionicons name='close' size={22} color={darkMode ? "#fff" : "#333"} />
            </TouchableOpacity>
          </View>
          <ScrollView style={styles.panelBody}>
            <PanelSection title='Distance' hint='Measured from the home location on your profile.' darkMode={darkMode}>
              {DISTANCES.map((m) => (
                <FilterChip
                  key={String(m)}
                  label={m == null ? "Any distance" : `${m} mi`}
                  selected={draft.maxMiles === m}
                  onPress={() => setDraft((d) => ({ ...d, maxMiles: m }))}
                  darkMode={darkMode}
                />
              ))}
            </PanelSection>
            <PanelSection title='Show first' hint='Posts from your 1st-degree connections and circles, then 2nd degree.' darkMode={darkMode}>
              <FilterChip
                label='My circles first'
                selected={draft.circlesFirst}
                onPress={() => setDraft((d) => ({ ...d, circlesFirst: true }))}
                darkMode={darkMode}
              />
              <FilterChip
                label='Everyone equally'
                selected={!draft.circlesFirst}
                onPress={() => setDraft((d) => ({ ...d, circlesFirst: false }))}
                darkMode={darkMode}
              />
            </PanelSection>
            <PanelSection title='Mode' hint='Posts offered in any of the ones you pick.' darkMode={darkMode}>
              {MODES.map(([key, label]) => (
                <FilterChip key={key} label={label} selected={draft.modes.includes(key)} onPress={() => toggleDraftMode(key)} darkMode={darkMode} />
              ))}
            </PanelSection>
            {kinds.offering && (
              <>
                <PanelSection title='Offering details' hint='When any of these is on, only Offerings are shown.' darkMode={darkMode}>
                  {OFFERING_FLAGS.map(([key, label]) => (
                    <FilterChip
                      key={key}
                      label={label}
                      selected={!!draft[key]}
                      onPress={() => setDraft((d) => ({ ...d, [key]: !d[key] }))}
                      darkMode={darkMode}
                    />
                  ))}
                </PanelSection>
                <PanelSection title='Condition' darkMode={darkMode}>
                  {[
                    [null, "Any"],
                    ["new", "New"],
                    ["used", "Used"],
                  ].map(([value, label]) => (
                    <FilterChip
                      key={label}
                      label={label}
                      selected={draft.condition === value}
                      onPress={() => setDraft((d) => ({ ...d, condition: value }))}
                      darkMode={darkMode}
                    />
                  ))}
                </PanelSection>
              </>
            )}
          </ScrollView>
          <View style={[styles.panelFooter, darkMode && styles.footerDark]}>
            <TouchableOpacity onPress={() => setDraft(DEFAULT_FILTERS)}>
              <Text style={styles.clearAll}>Clear all</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.applyButton} onPress={applyPanel}>
              <Text style={styles.applyText}>Apply</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {needsHome && (
        <TouchableOpacity style={styles.hint} onPress={() => navigation.navigate("EditProfile")}>
          <Ionicons name='home-outline' size={14} color='#8a5a00' />
          <Text style={styles.hintText}>Add your home location in Edit Profile to see what's near you.</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  return (
    <View style={[styles.container, darkMode && styles.containerDark]}>
      <SmartLinksBrandHeader screen='feed' pageTitle='Feed' />
      <View style={styles.headerWrap}>{header}</View>

      <View style={styles.listWrap}>
        {newCount > 0 && (
          <TouchableOpacity style={styles.newPosts} onPress={showNewPosts} accessibilityRole='button'>
            <Ionicons name='arrow-up' size={14} color='#fff' />
            <Text style={styles.newPostsText}>
              {newCount} new {newCount === 1 ? "post" : "posts"}
            </Text>
          </TouchableOpacity>
        )}
        <FlatList
          ref={listRef}
          data={listData}
          keyExtractor={keyOf}
          ListHeaderComponent={error ? <Text style={styles.error}>{error}</Text> : null}
          renderItem={({ item }) =>
            item.kind === "event" ? (
              <EventCard
                event={item.event}
                darkMode={darkMode}
                viewed={opened.keys.has(keyOf(item))}
                mine={!!myUid && String(item.event.event_host_uid || "") === myUid}
                busy={busyKey === keyOf(item)}
                onOpen={() => openEvent(item.event)}
                onHost={() => item.event.event_host_uid && navigation.navigate("Profile", { profile_uid: item.event.event_host_uid })}
                onRegister={() => toggleRegister(item.event)}
              />
            ) : (
            <PostCard
              item={item}
              mine={scope === "mine"}
              darkMode={darkMode}
              onOpen={() => {
                // Opened posts look greyed when you come back, like visited links.
                rememberOpenedPost(keyOf(item));
                if (!item.viewed) setItems((prev) => prev.map((p) => (keyOf(p) === keyOf(item) ? { ...p, viewed: true } : p)));
                openPostDetail(navigation, item);
              }}
              onPoster={() => openPoster(item)}
              onMessage={() => message(item)}
              onRefer={() => refer(item)}
              onSave={() => toggleSave(item)}
              onEdit={() => navigation.navigate("EditProfile")}
              onOwnerAction={(action) => ownerAction(item, action)}
              busy={busyKey === keyOf(item)}
            />
            )
          }
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(0, { refresh: true })} tintColor={PURPLE} />}
          onEndReached={() => showPosts && !loading && !refreshing && hasMore && load(page + 1)}
          onEndReachedThreshold={0.5}
          onScroll={(e) => {
            atTopRef.current = e.nativeEvent.contentOffset.y < AT_TOP_PX;
          }}
          scrollEventThrottle={200}
          keyboardShouldPersistTaps='handled'
          ListEmptyComponent={
            empty ? (
              <View style={styles.empty}>
                <Ionicons name='newspaper-outline' size={40} color='#bbb' />
                <Text style={styles.emptyText}>
                  {scope === "mine"
                    ? "Nothing here yet. Tap Assistant to post an Offering or Seeking, or + Event to host an event."
                    : scope === "saved"
                      ? "Nothing saved yet. Tap the heart on a post to keep it here."
                      : query || appliedCount
                        ? "No posts match. Try other words or fewer filters."
                        : "No posts to show yet."}
                </Text>
              </View>
            ) : null
          }
          ListFooterComponent={loading ? <ActivityIndicator color={PURPLE} style={{ marginVertical: 16 }} /> : null}
        />
      </View>

      {/* Same Assistant as Edit Profile: creates an Offering or Seeking post by asking questions */}
      <TouchableOpacity onPress={() => setShowAssistant(true)} accessibilityLabel='Open assistant' activeOpacity={PRESS_OPACITY} style={styles.assistantButton}>
        <Ionicons name='sparkles' size={18} color='#fff' />
        <Text style={styles.assistantText}>Assistant</Text>
      </TouchableOpacity>
      <FormAssistant
        visible={showAssistant}
        profileAddress={profileAddress}
        onClose={() => setShowAssistant(false)}
        onComplete={assistantDone}
        darkMode={darkMode}
      />

      <OptionSheet
        visible={ownerSheet?.type === "show"}
        title='Who can see it?'
        options={SHOW_OPTIONS}
        onPick={(level) => runOwnerAction(ownerSheet.item, "show", { visibility: level })}
        onClose={() => setOwnerSheet(null)}
        darkMode={darkMode}
      />
      <OptionSheet
        visible={ownerSheet?.type === "relist"}
        title={ownerSheet?.item?.kind === "seeking" ? "How many do you need?" : "How many are available?"}
        options={QUANTITY_OPTIONS}
        onPick={(qty) => runOwnerAction(ownerSheet.item, "relist", { quantity: qty === "unlimited" ? null : qty })}
        onClose={() => setOwnerSheet(null)}
        darkMode={darkMode}
      />

      {!!notice && (
        <View style={styles.notice} pointerEvents='none'>
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      )}

      <BottomNavBar navigation={navigation} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f5f5f7" },
  containerDark: { backgroundColor: "#121212" },
  listWrap: { flex: 1 },
  list: { paddingHorizontal: 16, paddingBottom: 150, width: "100%" },
  textLight: { color: "#eee" },

  // Header (sizes follow SearchScreen)
  headerWrap: { paddingHorizontal: 16, width: "100%", zIndex: 5 },
  header: { paddingTop: 16, paddingBottom: 4, gap: 10 },
  headerDark: {},
  tabs: { flexDirection: "row", gap: 4 },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#f0f0f0", borderRadius: 16, paddingVertical: 7 },
  tabDark: { backgroundColor: "#2a2a2a" },
  tabText: { fontSize: 12, fontWeight: "600", color: "#333" },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  searchInput: { flex: 1, minWidth: 0, backgroundColor: "#f0f0f0", borderRadius: 8, paddingVertical: 10, paddingHorizontal: 10, fontSize: 14, color: "#222" },
  searchInputDark: { backgroundColor: "#2a2a2a", color: "#fff" },
  iconButton: { backgroundColor: "#f0f0f0", borderRadius: 8, padding: 8, alignItems: "center", justifyContent: "center" },
  iconButtonDark: { backgroundColor: "#2a2a2a" },
  iconButtonActive: { backgroundColor: PURPLE_LIGHT },
  badge: {
    position: "absolute",
    top: -4,
    right: -4,
    backgroundColor: PURPLE,
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  badgeText: { color: "#fff", fontSize: 10, fontWeight: "700" },
  pillRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  createEvent: { marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: PURPLE, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  createEventText: { color: "#fff", fontWeight: "700", fontSize: 12 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#f0f0f0",
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 10,
    minWidth: 56,
    justifyContent: "center",
  },
  pillDark: { backgroundColor: "#2a2a2a" },
  pillSelected: { backgroundColor: PURPLE },
  pillText: { fontSize: 12, fontWeight: "500", color: "#333" },
  pillTextDark: { color: "#ddd" },
  pillTextSelected: { color: "#fff" },
  sortedBy: { marginLeft: "auto", paddingVertical: 6, paddingHorizontal: 4 },
  sortedByText: { fontSize: 12, color: PURPLE, fontWeight: "600" },
  dot: { position: "absolute", top: 4, right: 4, width: 8, height: 8, borderRadius: 4, backgroundColor: PURPLE },
  sortRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#f3f3f3",
  },
  sortRowText: { fontSize: 14, color: "#333" },
  sortRowTextOn: { color: PURPLE, fontWeight: "700" },

  // Filters panel (as SearchScreen's)
  panel: { backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: "#e0e0e0", overflow: "hidden" },
  panelHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
  },
  panelTitle: { fontSize: 16, fontWeight: "600", color: "#222" },
  panelBody: { maxHeight: 320 },
  panelSection: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4, gap: 6 },
  panelSectionTitle: { fontSize: 13, fontWeight: "600", color: "#444" },
  panelHint: { fontSize: 12, color: "#777", lineHeight: 16 },
  panelChips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  filterChip: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#ddd", borderRadius: 16, paddingVertical: 6, paddingHorizontal: 12 },
  filterChipDark: { backgroundColor: "#333", borderColor: "#555" },
  filterChipSelected: { backgroundColor: PURPLE, borderColor: PURPLE },
  filterChipText: { fontSize: 13, color: "#333", fontWeight: "500" },
  filterChipTextSelected: { color: "#fff" },
  panelFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: "#eee",
  },
  clearAll: { color: PURPLE, fontWeight: "600", fontSize: 14 },
  applyButton: { backgroundColor: PURPLE, borderRadius: 8, paddingVertical: 9, paddingHorizontal: 22 },
  applyText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  hint: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#FFF4D6", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  hintText: { color: "#8a5a00", fontSize: 12, flex: 1 },

  // Card
  card: {
    backgroundColor: "#fff",
    borderRadius: 14,
    padding: 12,
    marginTop: 10,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    shadowColor: "#000",
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  cardViewed: { opacity: 0.55 },
  cardDark: { backgroundColor: "#1e1e1e", borderColor: "#333" },
  cardTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  poster: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 },
  avatar: { width: 28, height: 28, borderRadius: 14 },
  avatarEmpty: { backgroundColor: "#eee", alignItems: "center", justifyContent: "center" },
  // Name absorbs leftover space and truncates so the connection + kind pills keep their full width.
  name: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: "700", color: "#222" },
  ago: { fontSize: 12, fontWeight: "400", color: "#888" },
  connection: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: PURPLE_LIGHT,
  },
  connectionText: { fontSize: 11, color: PURPLE, fontWeight: "600" },
  kindBadge: { flexShrink: 0, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  kindBadgeText: { fontSize: 11, fontWeight: "700" },
  title: { fontSize: 16, fontWeight: "600", color: SL.textPrimary, lineHeight: 20 },
  eventTitle: { marginTop: 10 },
  body: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10 },
  bodyText: { flex: 1, minWidth: 0, gap: 2 },
  description: { fontSize: 13, color: "#666", lineHeight: 18 },
  metricsRow: { flexDirection: "row", alignItems: "stretch", gap: Platform.OS === "web" ? 8 : 6, marginTop: 10 },
  metricBox: { flex: 1, minWidth: 0, backgroundColor: "#f7f7f8", borderRadius: 10, paddingVertical: 8, paddingHorizontal: Platform.OS === "web" ? 12 : 8 },
  metricBoxDark: { backgroundColor: "#2a2a2a" },
  metricAlignCenter: { alignItems: "center" },
  metricAlignRight: { alignItems: "flex-end" },
  metricTextCenter: { textAlign: "center" },
  metricTextRight: { textAlign: "right" },
  metricLabel: { fontSize: 11, fontWeight: "600", color: "#8A9BB5", marginBottom: 2 },
  metricLabelDark: { color: "#9aa3b2" },
  metricValue: { fontSize: 15, fontWeight: "700", color: SL.textPrimary },
  metricSubtext: { fontSize: 11, color: "#666", marginTop: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 8 },
  chip: { flexDirection: "row", alignItems: "center", maxWidth: "100%", backgroundColor: SL.pageBg, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 3 },
  chipDark: { backgroundColor: "#2a2a2a" },
  chipAccent: { backgroundColor: SL.blueSoft },
  chipLabel: { fontSize: 12, color: "#555" },
  chipValue: { flexShrink: 1, fontSize: 12, fontWeight: "600", color: "#222" },
  chipValueAccent: { color: "#1565C0" },
  metaBlock: { marginTop: 6, gap: 4 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  metaText: { flexShrink: 1, fontSize: 14, color: "#333" },
  metaTextDark: { color: "#ddd" },
  soldBadge: {
    fontSize: 11,
    fontWeight: "700",
    color: "#fff",
    backgroundColor: "#616161",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    overflow: "hidden",
  },
  statusBadge: {
    fontSize: 11,
    fontWeight: "700",
    color: "#c62828",
    backgroundColor: "#FDECEA",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    overflow: "hidden",
  },
  footer: { marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#f0f0f0", gap: 8 },
  footerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  footerDark: { borderTopColor: "#333", borderBottomColor: "#333" },
  buttons: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, flexShrink: 1 },
  smallButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderColor: PURPLE,
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 10,
    flexShrink: 1,
  },
  smallButtonFilled: { backgroundColor: PURPLE },
  smallButtonText: { color: PURPLE, fontWeight: "600", fontSize: 12 },
  smallButtonTextFilled: { color: "#fff" },
  stats: { fontSize: 12, color: "#666" },

  // Overlays
  newPosts: {
    position: "absolute",
    top: 10,
    alignSelf: "center",
    zIndex: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: PURPLE,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 18,
    elevation: 4,
  },
  newPostsText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  assistantButton: {
    position: "absolute",
    right: 16,
    bottom: 90,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: PURPLE,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 24,
    boxShadow: "0 2px 8px rgba(0, 0, 0, 0.25)",
    elevation: 4,
  },
  assistantText: { color: "#fff", fontWeight: "700" },
  notice: { position: "absolute", left: 16, right: 16, bottom: 150, alignItems: "center" },
  noticeText: {
    backgroundColor: "rgba(30,30,30,0.92)",
    color: "#fff",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    overflow: "hidden",
    fontSize: 13,
  },
  sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)", justifyContent: "flex-end", alignItems: "center" },
  sheet: { width: "100%", maxWidth: 560, backgroundColor: "#fff", borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingVertical: 12, paddingBottom: 28 },
  sheetTitle: { fontSize: 15, fontWeight: "700", color: "#222", paddingHorizontal: 20, paddingBottom: 6 },
  sheetRow: { paddingHorizontal: 20, paddingVertical: 12 },
  sheetRowText: { fontSize: 15, color: "#222" },
  error: { color: "#c62828", textAlign: "center", marginTop: 10 },
  empty: { alignItems: "center", marginTop: 60, gap: 10 },
  emptyText: { color: "#888", textAlign: "center", paddingHorizontal: 30 },
});
