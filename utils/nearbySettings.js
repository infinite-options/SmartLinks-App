import AsyncStorage from "@react-native-async-storage/async-storage";
import { fetchMiddleware as fetch } from "./httpMiddleware";
import { CIRCLE_GROUP_KEYS, CIRCLE_GROUP_OPTIONS, relationshipGroup } from "./relationshipTypes";

export const NEARBY_SETTINGS_KEY = "nearby_share_settings";

/** Default Location Privacy: share & receive with Everyone. */
export const DEFAULT_NEARBY_SETTINGS = {
  shareWith: "everyone",
  shareWithTypes: { professional: true, personal: true },
  receiveFrom: "everyone",
  receiveFromTypes: { professional: true, personal: true },
};

export const NEARBY_PRIVACY_LABELS = {
  everyone: "Everyone",
  // Legacy key — UI no longer offers this; treat as My Circles (all types).
  all_circles: "My Circles",
  specific: "My Circles",
  no_one: "Do not share",
};

const ALL_CIRCLE_TYPES = { professional: true, personal: true };

/**
 * { professional, personal } checkbox map from a stored map, array, or CSV. Legacy
 * { friends, colleagues, family } maps fold into their group (on if any member was on).
 * Missing / empty input → all groups on.
 */
export function normalizeCircleTypesMap(types) {
  let active;
  if (Array.isArray(types) || typeof types === "string") {
    const list = Array.isArray(types) ? types : types.split(",");
    active = list.map(relationshipGroup).filter(Boolean);
    if (list.filter((t) => String(t).trim()).length === 0) return { ...ALL_CIRCLE_TYPES };
  } else if (types && typeof types === "object" && Object.keys(types).length > 0) {
    active = Object.keys(types)
      .filter((k) => types[k])
      .map(relationshipGroup)
      .filter(Boolean);
  } else {
    return { ...ALL_CIRCLE_TYPES };
  }
  return Object.fromEntries(CIRCLE_GROUP_KEYS.map((k) => [k, active.includes(k)]));
}

/** Map legacy `all_circles` → `specific` with all circle types selected. */
export function normalizeNearbyAudience(key, types) {
  if (key === "all_circles") {
    return { key: "specific", types: { ...ALL_CIRCLE_TYPES } };
  }
  return {
    key: key || "everyone",
    types: normalizeCircleTypesMap(types),
  };
}

function formatCircleTypesSummary(types) {
  const selected = CIRCLE_GROUP_OPTIONS.filter((g) => types?.[g.key]).map((g) => g.label);
  return selected.length > 0 ? selected.join(", ") : "My Circles";
}

function formatShareAudienceLabel(shareWith, shareWithTypes) {
  if (shareWith === "specific") return formatCircleTypesSummary(shareWithTypes);
  return NEARBY_PRIVACY_LABELS[shareWith] || shareWith || "Everyone";
}

function formatReceiveAudienceLabel(receiveFrom, receiveFromTypes) {
  if (receiveFrom === "specific") return formatCircleTypesSummary(receiveFromTypes);
  return NEARBY_PRIVACY_LABELS[receiveFrom] || receiveFrom || "Everyone";
}

/** Human-readable summary matching Settings → Location Privacy subtext (audience prefs only). */
export function formatNearbyPrivacySummary(settings) {
  const shareLabel = formatShareAudienceLabel(settings?.shareWith, settings?.shareWithTypes);
  const receiveLabel = formatReceiveAudienceLabel(settings?.receiveFrom, settings?.receiveFromTypes);
  return `Share: ${shareLabel} · Receive: ${receiveLabel}`;
}

/** Settings row subtext: off state matches the new "Do not share my location" radio. */
export function formatLocationPrivacySettingsSummary(settings, sharingActive, shareUntil) {
  if (!sharingActive) return "Do not share my location";
  const shareLabel = formatShareAudienceLabel(settings?.shareWith, settings?.shareWithTypes);
  const receiveLabel = formatReceiveAudienceLabel(settings?.receiveFrom, settings?.receiveFromTypes);
  const expires =
    shareUntil instanceof Date
      ? ` · expires at ${shareUntil.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      : "";
  return `Share: ${shareLabel} · Receive: ${receiveLabel}${expires}`;
}

const settingsListeners = new Set();

export async function loadNearbySettings() {
  try {
    const raw = await AsyncStorage.getItem(NEARBY_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const share = normalizeNearbyAudience(parsed.shareWith, parsed.shareWithTypes);
      const receive = normalizeNearbyAudience(parsed.receiveFrom, parsed.receiveFromTypes);
      return {
        ...DEFAULT_NEARBY_SETTINGS,
        ...parsed,
        shareWith: share.key,
        shareWithTypes: share.types,
        receiveFrom: receive.key,
        receiveFromTypes: receive.types,
      };
    }
  } catch (_) {}
  return { ...DEFAULT_NEARBY_SETTINGS };
}

function notifyNearbySettingsListeners(settings) {
  settingsListeners.forEach((listener) => {
    try {
      listener(settings);
    } catch (_) {}
  });
}

/** Push prefs to backend (no lat/lng). */
export async function syncNearbySettingsToServer(settings) {
  try {
    const { NEARBY_LOCATION_ENDPOINT } = require("../apiConfig");
    const uid = await AsyncStorage.getItem("profile_uid");
    if (!uid) return;
    await fetch(NEARBY_LOCATION_ENDPOINT, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        profile_uid: uid,
        share_with: settings.shareWith,
        share_with_types: Object.keys(settings.shareWithTypes).filter((k) => settings.shareWithTypes[k]),
        receive_from: settings.receiveFrom,
        receive_from_types: Object.keys(settings.receiveFromTypes).filter((k) => settings.receiveFromTypes[k]),
      }),
    });
  } catch (_) {}
}

/** Persist locally and to the server; notifies all subscribers (Connect + Settings). */
export async function persistNearbySettings(newSettings) {
  try {
    await AsyncStorage.setItem(NEARBY_SETTINGS_KEY, JSON.stringify(newSettings));
  } catch (_) {}
  notifyNearbySettingsListeners(newSettings);
  await syncNearbySettingsToServer(newSettings);
}

/** Subscribe to nearby privacy changes. Fires immediately with current settings. */
export function subscribeNearbySettings(listener) {
  settingsListeners.add(listener);
  void loadNearbySettings().then(listener);
  return () => settingsListeners.delete(listener);
}
