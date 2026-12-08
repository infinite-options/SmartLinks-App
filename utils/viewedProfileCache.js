/**
 * Short-lived cache of profiles already loaded on Profile / BusinessProfile.
 * ChatScreen uses this (or nav params) instead of re-hitting userprofileinfo.
 */

const DEFAULT_TTL_MS = 2 * 60 * 1000;

/** @type {Map<string, { at: number, kind: 'user'|'business', payload: object }>} */
const cacheByUid = new Map();

export function setViewedProfileCache(uid, kind, payload) {
  const key = String(uid || "").trim();
  if (!key || !payload || (kind !== "user" && kind !== "business")) return;
  cacheByUid.set(key, { at: Date.now(), kind, payload });
}

export function getViewedProfileCache(uid, maxAgeMs = DEFAULT_TTL_MS) {
  const key = String(uid || "").trim();
  if (!key) return null;
  const hit = cacheByUid.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > maxAgeMs) {
    cacheByUid.delete(key);
    return null;
  }
  return hit;
}

export function invalidateViewedProfileCache(uid) {
  const key = String(uid || "").trim();
  if (!key) {
    cacheByUid.clear();
    return;
  }
  cacheByUid.delete(key);
}
