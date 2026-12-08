/**
 * Auth-payload unread inbox helpers for the Connect badge.
 * Kept outside UnreadContext so authSession / phoneVerification can call in without cycles.
 */

/** Set by UnreadProvider on mount. */
let applyAuthUnreadImpl = () => {};

export function setApplyAuthUnreadImpl(fn) {
  applyAuthUnreadImpl = typeof fn === "function" ? fn : () => {};
}

/**
 * Hydrate Connect unread badge from an auth payload.
 * No-op when both unread fields are missing (older backends).
 */
export function applyAuthUnreadFromOutside(payload) {
  return applyAuthUnreadImpl(payload);
}

/**
 * Read unread inbox fields from login / social / refresh / auth/me / reactivate payloads.
 * When `unread_message_count` is present, it is the source of truth (avoids phantom "1"
 * when `has_unread_messages` is stale true with count 0).
 * @returns {{ found: boolean, hasUnread: boolean, unreadCount: number }}
 */
export function extractAuthUnreadState(payload) {
  if (!payload || typeof payload !== "object") {
    return { found: false, hasUnread: false, unreadCount: 0 };
  }
  const candidates = [payload, payload.result, payload.data];
  for (const obj of candidates) {
    if (!obj || typeof obj !== "object") continue;
    const hasFlag = Object.prototype.hasOwnProperty.call(obj, "has_unread_messages");
    const hasCount = Object.prototype.hasOwnProperty.call(obj, "unread_message_count");
    if (!hasFlag && !hasCount) continue;

    const countRaw = Number(obj.unread_message_count);
    const unreadCount = Number.isFinite(countRaw) && countRaw > 0 ? Math.floor(countRaw) : 0;

    if (hasCount) {
      // Explicit count wins — including 0, so a stale has_unread_messages flag cannot force a badge.
      return { found: true, hasUnread: unreadCount > 0, unreadCount };
    }

    const flag = obj.has_unread_messages;
    const hasUnread = flag === true || flag === 1 || flag === "1";
    // Flag only (no count field): show at most a generic "1" when true.
    return { found: true, hasUnread, unreadCount: hasUnread ? 1 : 0 };
  }
  return { found: false, hasUnread: false, unreadCount: 0 };
}
