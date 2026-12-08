/**
 * Venue-scoped Connect With Me "Event" (+ city/state) cache.
 * While the device stays near where the event was saved, reopen Connect With Me
 * and prefill those fields. Cleared when the user is farther than the radius
 * (or when the TTL expires).
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getDeviceCoords } from "./resolveMeetingLocationFromGeo";

export const NEARBY_MEETING_EVENT_CACHE_KEY = "nearby_meeting_event_cache_v1";

/**
 * ~200 m ≈ 650 ft. Tighter than a city block, looser than 500 ft so indoor GPS
 * drift (~50–100 m) does not drop a still-at-the-venue user.
 * 500 ft ≈ 152 m if you want a stricter “same room/building” feel.
 */
export const NEARBY_MEETING_EVENT_RADIUS_METERS = 200;

/** Drop abandoned event names after this TTL even if the user never leaves. */
export const NEARBY_MEETING_EVENT_TTL_MS = 18 * 60 * 60 * 1000;

function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function normalizeCache(raw) {
  if (!raw || typeof raw !== "object") return null;
  const event = String(raw.event || "").trim();
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  const savedAt = Number(raw.savedAt) || 0;
  if (!event || !Number.isFinite(lat) || !Number.isFinite(lng) || !savedAt) return null;
  return {
    event,
    city: String(raw.city || "").trim(),
    state: String(raw.state || "").trim(),
    lat,
    lng,
    savedAt,
  };
}

export async function clearNearbyMeetingEventCache() {
  try {
    await AsyncStorage.removeItem(NEARBY_MEETING_EVENT_CACHE_KEY);
  } catch (_) {
    /* ignore */
  }
}

/**
 * Persist Event (+ optional city/state) with the device's current coordinates.
 * No-op if Event is empty or location is unavailable.
 */
export async function saveNearbyMeetingEventCache({ event, city, state } = {}) {
  const eventText = String(event || "").trim();
  if (!eventText) return false;

  try {
    const coords = await getDeviceCoords();
    if (!coords) return false;

    const payload = {
      event: eventText,
      city: String(city || "").trim(),
      state: String(state || "").trim(),
      lat: coords.lat,
      lng: coords.lng,
      savedAt: Date.now(),
    };
    await AsyncStorage.setItem(NEARBY_MEETING_EVENT_CACHE_KEY, JSON.stringify(payload));
    return true;
  } catch (e) {
    console.warn("saveNearbyMeetingEventCache:", e?.message || e);
    return false;
  }
}

/**
 * Return cached Event fields when the device is still within the venue radius.
 * Clears storage when expired or the user has moved beyond the radius.
 * @returns {Promise<{ event: string, city: string, state: string } | null>}
 */
export async function loadNearbyMeetingEventIfHere() {
  try {
    const raw = await AsyncStorage.getItem(NEARBY_MEETING_EVENT_CACHE_KEY);
    if (!raw) return null;

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (_) {
      await clearNearbyMeetingEventCache();
      return null;
    }

    const cache = normalizeCache(parsed);
    if (!cache) {
      await clearNearbyMeetingEventCache();
      return null;
    }

    if (Date.now() - cache.savedAt > NEARBY_MEETING_EVENT_TTL_MS) {
      await clearNearbyMeetingEventCache();
      return null;
    }

    const coords = await getDeviceCoords();
    if (!coords) {
      // Keep cache; we just can't confirm proximity yet.
      return null;
    }

    const distance = haversineMeters(coords.lat, coords.lng, cache.lat, cache.lng);
    if (distance > NEARBY_MEETING_EVENT_RADIUS_METERS) {
      await clearNearbyMeetingEventCache();
      return null;
    }

    return {
      event: cache.event,
      city: cache.city,
      state: cache.state,
    };
  } catch (e) {
    console.warn("loadNearbyMeetingEventIfHere:", e?.message || e);
    return null;
  }
}
