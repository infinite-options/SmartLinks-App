/**
 * App-global in-memory cache for GET /api/v1/blocked-users/:viewerUid.
 * Shared by ConnectScreen and ChatScreen so opening chat does not refetch
 * what Connect (or a prior chat) already loaded.
 */

const DEFAULT_TTL_MS = 5 * 60 * 1000;

/** @type {Map<string, { at: number, list: object[] }>} */
const cacheByViewer = new Map();

function normalizeList(list) {
  const rows = Array.isArray(list) ? list : [];
  const seen = new Set();
  return rows.filter((entry) => {
    const id = String(entry?.blocked_uid || "").trim();
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function getCachedBlockedUsers(viewerUid, maxAgeMs = DEFAULT_TTL_MS) {
  const key = String(viewerUid || "").trim();
  if (!key) return null;
  const hit = cacheByViewer.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > maxAgeMs) return null;
  return hit.list;
}

export function setCachedBlockedUsers(viewerUid, list) {
  const key = String(viewerUid || "").trim();
  if (!key) return;
  cacheByViewer.set(key, { at: Date.now(), list: normalizeList(list) });
}

/** Drop cache after block/unblock so the next read is fresh. */
export function invalidateBlockedUsersCache(viewerUid) {
  const key = String(viewerUid || "").trim();
  if (!key) {
    cacheByViewer.clear();
    return;
  }
  cacheByViewer.delete(key);
}

export function isUidBlockedInCache(viewerUid, otherUid, maxAgeMs = DEFAULT_TTL_MS) {
  const list = getCachedBlockedUsers(viewerUid, maxAgeMs);
  if (!list) return null;
  const other = String(otherUid || "").trim();
  if (!other) return false;
  return list.some((b) => String(b?.blocked_uid || "").trim() === other);
}
