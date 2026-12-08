import AsyncStorage from "@react-native-async-storage/async-storage";
import { BUSINESS_INFO_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "./httpMiddleware";
import { fetchPublicProfileCard } from "./fetchPublicProfileCard";
import { mapBusinessToMiniCard } from "./mapBusinessToMiniCard";

/** Device-local Search banner target until a shared admin-config API exists. */
export const SEARCH_BANNER_AD_KEY = "search_banner_ad_target";

const listeners = new Set();

function notifyListeners(target) {
  listeners.forEach((listener) => {
    try {
      listener(target);
    } catch (_) {}
  });
}

/** @returns {"profile"|"business"|null} */
export function classifyBannerAdUid(uid) {
  const s = String(uid || "").trim();
  if (!s) return null;
  // Accept 110-… / 200-… and bare 110… / 200… prefixes.
  if (/^110([-_]|\d)/i.test(s) || /^110$/i.test(s)) return "profile";
  if (/^200([-_]|\d)/i.test(s) || /^200$/i.test(s)) return "business";
  return null;
}

export function normalizeBannerAdUid(uid) {
  return String(uid || "").trim();
}

function parseStoredTarget(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const uid = normalizeBannerAdUid(parsed?.uid);
    const type = parsed?.type === "profile" || parsed?.type === "business" ? parsed.type : classifyBannerAdUid(uid);
    if (!uid || !type) return null;
    return {
      uid,
      type,
      // Optional cached MiniCard props so Search can render even if a refresh fails.
      user: parsed?.user && typeof parsed.user === "object" ? parsed.user : null,
      business: parsed?.business && typeof parsed.business === "object" ? parsed.business : null,
    };
  } catch (_) {
    return null;
  }
}

/** @returns {Promise<{ uid: string, type: "profile"|"business", user?: object|null, business?: object|null }|null>} */
export async function loadSearchBannerAdTarget() {
  try {
    const raw = await AsyncStorage.getItem(SEARCH_BANNER_AD_KEY);
    return parseStoredTarget(raw);
  } catch (_) {
    return null;
  }
}

async function persistTarget(card, { notify = true } = {}) {
  const target = {
    uid: card.uid,
    type: card.type,
    user: card.user || null,
    business: card.business || null,
    savedAt: new Date().toISOString(),
  };
  await AsyncStorage.setItem(SEARCH_BANNER_AD_KEY, JSON.stringify(target));
  if (notify) notifyListeners(target);
  return target;
}

/** Validate + persist UID (and MiniCard snapshot) for Search. */
export async function saveSearchBannerAdTarget(uid) {
  const card = await fetchSearchBannerAdCard(uid);
  return persistTarget(card);
}

export async function clearSearchBannerAdTarget() {
  await AsyncStorage.removeItem(SEARCH_BANNER_AD_KEY);
  notifyListeners(null);
}

export function subscribeSearchBannerAdTarget(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Load MiniCard props for a Search banner target.
 * Reuses GET /userprofileinfo/:uid (110) and GET /businessinfo/:uid (200).
 * @returns {Promise<{ uid: string, type: "profile"|"business", user: object|null, business: object|null }>}
 */
export async function fetchSearchBannerAdCard(uid) {
  const normalized = normalizeBannerAdUid(uid);
  const type = classifyBannerAdUid(normalized);
  if (!type) {
    throw new Error("UID must start with 110 (person) or 200 (business)");
  }

  if (type === "profile") {
    const user = await fetchPublicProfileCard(normalized);
    return { uid: normalized, type, user, business: null };
  }

  const response = await fetch(`${BUSINESS_INFO_ENDPOINT}/${encodeURIComponent(normalized)}`);
  if (!response.ok) {
    throw new Error("Business not found");
  }
  const result = await response.json().catch(() => ({}));
  const rawBusiness = result?.business || result?.result?.business || result;
  const business = mapBusinessToMiniCard(rawBusiness);
  if (!business?.business_name) {
    throw new Error("Business not found or missing name");
  }
  return {
    uid: normalized,
    type,
    user: null,
    business: {
      ...business,
      business_uid: normalized,
    },
  };
}

/**
 * Prefer a live fetch; fall back to the cached snapshot from Admin save.
 * @returns {Promise<{ uid: string, type: "profile"|"business", user: object|null, business: object|null }|null>}
 */
export async function resolveSearchBannerAdCard() {
  const stored = await loadSearchBannerAdTarget();
  if (!stored?.uid) return null;

  try {
    const fresh = await fetchSearchBannerAdCard(stored.uid);
    // Quietly refresh the cached MiniCard snapshot (no listener loop).
    await persistTarget(fresh, { notify: false });
    return fresh;
  } catch (e) {
    if (stored.user || stored.business) {
      console.warn("[searchBannerAd] live fetch failed; using cached MiniCard:", e?.message || e);
      return {
        uid: stored.uid,
        type: stored.type,
        user: stored.user || null,
        business: stored.business || null,
      };
    }
    throw e;
  }
}
