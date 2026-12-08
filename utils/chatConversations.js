/**
 * Chat list API helpers — GET /api/v1/chat/conversations/:profile_uid
 * and message rows from GET /api/v1/chat/messages/:conversation_uid
 * Mark-read: PUT /api/v1/chat/messages/:conversation_uid  body { message_uid, message_read_at? }
 */

import { CHAT_MESSAGES_ENDPOINT } from "../apiConfig";

/** Backend message timestamps use `YYYY-MM-DD HH:MM:SS` UTC. */
export function utcNowMessageTimestamp() {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

function isUnreadIncomingMessage(message, myUid) {
  if (!message || typeof message !== "object") return false;
  const mid = String(message.message_uid || "").trim();
  if (!mid || mid.startsWith("optimistic-")) return false;
  const my = String(myUid || "").trim();
  const sid = String(message.message_sender_uid || message.sender_uid || "").trim();
  if (!sid || (my && sid === my)) return false;
  const readAt = message.message_read_at ?? message.read_at;
  return readAt == null || String(readAt).trim() === "";
}

/**
 * PUT /api/v1/chat/messages/<conversation_uid>
 * Body: { message_uid, message_read_at? } — backend defaults message_read_at to now UTC.
 */
export async function markChatMessageRead(conversationUid, messageUid, { messageReadAt, fetchFn } = {}) {
  const cid = String(conversationUid || "").trim();
  const mid = String(messageUid || "").trim();
  const doFetch = fetchFn || fetch;
  if (!cid || !mid || mid.startsWith("optimistic-")) return { ok: false, message_read_at: null };

  const readAt = messageReadAt ? String(messageReadAt).trim() : utcNowMessageTimestamp();
  try {
    const res = await doFetch(`${CHAT_MESSAGES_ENDPOINT}/${encodeURIComponent(cid)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message_uid: mid, message_read_at: readAt }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, message_read_at: null, status: res.status, message: json?.message };
    }
    return {
      ok: true,
      message_uid: json.message_uid || mid,
      message_read_at: json.message_read_at || readAt,
    };
  } catch (e) {
    return { ok: false, message_read_at: null, message: e?.message || "mark read failed" };
  }
}

/** Mark all unread messages from the other party as read (fire-and-forget friendly). */
export async function markUnreadMessagesRead(conversationUid, messages, myUid, fetchFn) {
  const unread = (Array.isArray(messages) ? messages : []).filter((m) => isUnreadIncomingMessage(m, myUid));
  if (!unread.length) return { marked: 0, message_read_at: null };

  const readAt = utcNowMessageTimestamp();
  const results = await Promise.allSettled(
    unread.map((m) =>
      markChatMessageRead(conversationUid, m.message_uid, {
        messageReadAt: readAt,
        fetchFn,
      }),
    ),
  );
  const marked = results.filter((r) => r.status === "fulfilled" && r.value?.ok).length;
  return { marked, message_read_at: marked > 0 ? readAt : null, messageUids: unread.map((m) => m.message_uid) };
}

/** API typo "partipant" vs "participant" — accept both. */
function participantImage(conv, side /* 'a' | 'b' */) {
  if (side === "a") {
    return conv.partipant_a_image ?? conv.participant_a_image ?? null;
  }
  return conv.partipant_b_image ?? conv.participant_b_image ?? null;
}

function participantImageIsPublic(conv, side) {
  const v = side === "a" ? conv.partipant_a_image_is_public ?? conv.participant_a_image_is_public : conv.partipant_b_image_is_public ?? conv.participant_b_image_is_public;
  if (v === 0 || v === "0" || v === false) return false;
  return true;
}

function participantFirstName(conv, side) {
  if (side === "a") {
    return conv.partipant_a_first_name ?? conv.participant_a_first_name ?? null;
  }
  return conv.partipant_b_first_name ?? conv.participant_b_first_name ?? null;
}

function participantLastName(conv, side) {
  if (side === "a") {
    return conv.partipant_a_last_name ?? conv.participant_a_last_name ?? null;
  }
  return conv.partipant_b_last_name ?? conv.participant_b_last_name ?? null;
}

/** Best-effort email from conversation row (field names vary / may be absent). */
function participantEmail(conv, side) {
  const candidates =
    side === "a"
      ? [
          conv.partipant_a_email,
          conv.participant_a_email,
          conv.partipant_a_user_email,
          conv.participant_a_user_email,
          conv.partipant_a_user_email_id,
          conv.participant_a_user_email_id,
          conv.user_email_a,
          conv.participant_a_email_id,
          conv.other_email,
          conv.user_email,
        ]
      : [
          conv.partipant_b_email,
          conv.participant_b_email,
          conv.partipant_b_user_email,
          conv.participant_b_user_email,
          conv.partipant_b_user_email_id,
          conv.participant_b_user_email_id,
          conv.user_email_b,
          conv.participant_b_email_id,
          conv.other_email,
          conv.user_email,
        ];
  for (const v of candidates) {
    const s = v != null ? String(v).trim() : "";
    if (s && s.includes("@")) return s;
  }
  return "";
}

function initialsFromLabel(label, fallback = "?") {
  const s = String(label || "").trim();
  if (!s) return fallback;
  if (s.includes("@")) {
    return (s.charAt(0) || fallback).toUpperCase();
  }
  const parts = s.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
  }
  return (s.slice(0, 2) || fallback).toUpperCase();
}

/** True when the list/header label is still the generic placeholder. */
export function isGenericChatLabel(label) {
  const s = String(label || "").trim();
  return !s || s.toLowerCase() === "chat";
}

/**
 * Backend may send per-side business name (Option A), legacy `business_name`,
 * or dotted alias `bb.business_name`.
 */
function conversationBusinessDisplayName(conv, otherSide) {
  const sideKey = otherSide === "a" ? "participant_a_business_name" : "participant_b_business_name";
  const sideVal = conv?.[sideKey];
  if (sideVal != null && String(sideVal).trim() !== "") return String(sideVal).trim();
  const direct = conv?.business_name;
  if (direct != null && String(direct).trim() !== "") return String(direct).trim();
  const dotted = conv?.["bb.business_name"];
  if (dotted != null && String(dotted).trim() !== "") return String(dotted).trim();
  return "";
}

/**
 * One row from conversations GET → shape used by Inbox / Connect message list.
 * @param {object} conv — raw API row
 * @param {string} myProfileUid — logged-in personal profile uid
 */
export function normalizeConversationListItem(conv, myProfileUid) {
  if (!conv || typeof conv !== "object") {
    return {
      conversation_uid: "",
      other_uid: "",
      first_name: "",
      last_name: "",
      email: "",
      // Prefer name → email; never use the literal "Chat" placeholder.
      displayName: "",
      connectListTitle: "",
      connectListInitials: "?",
      image: null,
      last_message: "",
      last_sent_at: null,
      last_message_at: null,
      last_sender_uid: "",
      message_read_at: null,
      isUnread: false,
    };
  }
  const my = String(myProfileUid || "").trim();
  const a = String(conv.participant_a_uid ?? "").trim();
  const b = String(conv.participant_b_uid ?? "").trim();
  const otherUid = a === my ? b : a;
  const imA = a === my;
  const otherSide = imA ? "b" : "a";

  const otherImg = imA ? participantImage(conv, "b") : participantImage(conv, "a");
  const otherPublic = imA ? participantImageIsPublic(conv, "b") : participantImageIsPublic(conv, "a");
  let image = otherPublic && otherImg ? otherImg : null;

  const fn = participantFirstName(conv, otherSide);
  const ln = participantLastName(conv, otherSide);
  const fullName = [fn, ln].filter((x) => x != null && String(x).trim() !== "").map((x) => String(x).trim()).join(" ");
  const bizName = conversationBusinessDisplayName(conv, otherSide);
  const email = participantEmail(conv, otherSide);

  /** Human label: business → name → email (from Option A conversation fields). */
  let displayName = bizName || fullName || email || "";

  /** If other side has no direct image, try business-profile image fields (bpb_* when participant B is business). */
  if (!image) {
    const bpbImg = conv.bpb_partipant_a_image ?? conv.bpb_participant_a_image;
    const bpbPub = conv.bpb_partipant_a_image_is_public ?? conv.bpb_participant_a_image_is_public;
    const bpbOk = bpbPub !== 0 && bpbPub !== "0" && bpbPub !== false && bpbImg;
    if (otherSide === "b" && bpbOk) {
      image = bpbImg;
      if (!fullName && !bizName && !email) {
        const bpbFn = conv.bpb_first_name;
        const bpbLn = conv.bpb_last_name;
        const bpbFull = [bpbFn, bpbLn].filter((x) => x != null && String(x).trim() !== "").map((x) => String(x).trim()).join(" ");
        if (bpbFull) displayName = bpbFull;
      }
    }
  }

  /** Connect Messages list title — name/email only (no profile uid, no "Chat" placeholder). */
  const connectListTitle = bizName || fullName || email || displayName || "";

  const fnStr = fn != null ? String(fn).trim() : "";
  const lnStr = ln != null ? String(ln).trim() : "";
  let connectListInitials = "?";
  if (fnStr || lnStr) {
    connectListInitials = `${fnStr.charAt(0)}${lnStr.charAt(0) || ""}`.toUpperCase() || "?";
  } else if (bizName) {
    const letters = bizName.replace(/[^a-zA-Z0-9]/g, "");
    connectListInitials = (letters.slice(0, 2) || bizName.slice(0, 2)).toUpperCase();
  } else if (email) {
    connectListInitials = initialsFromLabel(email);
  }

  const lastSent = conv.message_sent_at || conv.last_message_at || null;
  const preview = conv.message_body != null ? String(conv.message_body) : "";

  // Last-message join includes message_sender_uid + message_read_at from the API.
  // Thread is unread when the latest message is from the other party and not yet read.
  const lastSender = String(
    conv.message_sender_uid || conv.last_message_sender_uid || conv.sender_uid || conv.last_sender_uid || "",
  ).trim();
  const lastReadAt = conv.message_read_at ?? conv.last_message_read_at ?? conv.read_at;
  const lastIsUnread = lastReadAt == null || String(lastReadAt).trim() === "";
  const isUnread = Boolean(lastSender && my && lastSender !== my && lastIsUnread);

  return {
    conversation_uid: conv.conversation_uid,
    other_uid: otherUid,
    first_name: fnStr,
    last_name: lnStr,
    email,
    displayName,
    connectListTitle,
    connectListInitials,
    image,
    last_message: preview,
    last_sent_at: lastSent,
    last_message_at: conv.last_message_at || lastSent,
    last_sender_uid: lastSender,
    message_read_at: lastReadAt ?? null,
    isUnread,
  };
}

/** Parse conversation last-activity time for sorting (matches ConnectScreen date display). */
function conversationListSortMillis(iso) {
  if (iso == null || iso === "") return 0;
  const s = String(iso).trim();
  if (!s) return 0;
  const normalized = s.includes("T") ? s : s.replace(" ", "T");
  const withZ = normalized.endsWith("Z") || /[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}Z`;
  const t = new Date(withZ).getTime();
  return Number.isFinite(t) ? t : 0;
}

function conversationActivityMillis(item) {
  if (!item || typeof item !== "object") return 0;
  return Math.max(conversationListSortMillis(item.last_sent_at), conversationListSortMillis(item.last_message_at));
}

/** Parse conversations GET JSON → normalized list, newest activity first. */
export function normalizeConversationsResponse(json, myProfileUid) {
  if (!json || typeof json !== "object") return [];
  const rows = Array.isArray(json.result) ? json.result : [];
  const seen = new Set();
  const list = rows
    .map((c) => normalizeConversationListItem(c, myProfileUid))
    .filter((item) => {
      const id = String(item.conversation_uid || "").trim();
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  return list.sort((a, b) => {
    const diff = conversationActivityMillis(b) - conversationActivityMillis(a);
    if (diff !== 0) return diff;
    return String(b.conversation_uid || "").localeCompare(String(a.conversation_uid || ""));
  });
}

/** Map a message row to UI fields used by ChatScreen (supports legacy keys). */
export function normalizeMessageForUi(m) {
  if (!m || typeof m !== "object") return m;
  const sender = m.message_sender_uid ?? m.sender_uid ?? "";
  const body = m.message_body ?? m.body ?? "";
  const sent = m.message_sent_at ?? m.sent_at ?? "";
  return {
    ...m,
    message_uid: m.message_uid,
    message_sender_uid: sender,
    sender_uid: sender,
    message_body: body,
    body,
    message_sent_at: sent,
    sent_at: sent,
    message_read_at: m.message_read_at ?? m.read_at ?? null,
  };
}

/**
 * API returns messages in DESC order (newest first). Chat UI expects oldest → newest for scrollToEnd.
 */
export function orderMessagesForChatList(messagesAscOrDesc) {
  const list = Array.isArray(messagesAscOrDesc) ? messagesAscOrDesc : [];
  return list.slice().reverse();
}
