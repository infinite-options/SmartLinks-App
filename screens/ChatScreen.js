import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { View, Text, FlatList, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Keyboard, Platform, Alert } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation, useRoute } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import BottomNavBar from "../components/BottomNavBar";
import MiniCard from "../components/MiniCard";
import { useDarkMode } from "../contexts/DarkModeContext";
import { useUnread } from "../contexts/UnreadContext";
import { CHAT_CONVERSATIONS_ENDPOINT, CHAT_MESSAGES_ENDPOINT, USER_PROFILE_INFO_ENDPOINT, BUSINESS_INFO_ENDPOINT, BLOCKED_USERS_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { createAblyRealtimeClient } from "../utils/ablyClient";
import { setActivePushConversation } from "../utils/pushNotifications";
import { isGenericChatLabel, markChatMessageRead, markUnreadMessagesRead, normalizeMessageForUi, orderMessagesForChatList } from "../utils/chatConversations";
import { buildChatMessagePostBody } from "../utils/chatReplyContext";
import { sanitizeText } from "../utils/textSanitizer";
import { mapBusinessToMiniCard } from "../utils/mapBusinessToMiniCard";
import { getPersonalDisplayFlags } from "../utils/profileAudience";
import { setCachedBlockedUsers, isUidBlockedInCache } from "../utils/blockedUsersCache";
import { getViewedProfileCache } from "../utils/viewedProfileCache";

// ─── helpers ─────────────────────────────────────────────────────────────────

function formatTime(isoString) {
  if (!isoString) return "";
  const d = new Date(isoString.replace(" ", "T") + "Z");
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function sameDay(a, b) {
  if (!a || !b) return false;
  const da = new Date(String(a).replace(" ", "T") + "Z");
  const db = new Date(String(b).replace(" ", "T") + "Z");
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

function formatDayLabel(isoString) {
  if (!isoString) return "";
  const d = new Date(String(isoString).replace(" ", "T") + "Z");
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);

  if (sameDay(isoString, today.toISOString())) return "Today";
  if (sameDay(isoString, yesterday.toISOString())) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
}

/** Nav label that is clearly an email (not a person name). */
function looksLikeEmailLabel(value) {
  const s = String(value || "").trim();
  return s.includes("@") && !/\s/.test(s);
}

/**
 * Fallback MiniCard props from navigation params when the live profile fetch fails.
 * Emails must go in `email` (not firstName) so layout matches the final MiniCard.
 */
function miniCardUserFromParams(displayName, imageUri) {
  const n = (displayName || "").trim();
  const img = imageUri && String(imageUri).trim() !== "" ? sanitizeText(String(imageUri)) : "";

  if (looksLikeEmailLabel(n)) {
    return {
      firstName: "",
      lastName: "",
      tagLine: "",
      email: sanitizeText(n),
      phoneNumber: "",
      profileImage: img,
      city: "",
      state: "",
      tagLineIsPublic: false,
      emailIsPublic: true,
      phoneIsPublic: false,
      locationIsPublic: false,
      imageIsPublic: !!img,
    };
  }

  const parts = n.split(/\s+/).filter(Boolean);
  const firstName = parts.length > 1 ? parts.slice(0, -1).join(" ") : n;
  const lastName = parts.length > 1 ? parts[parts.length - 1] : "";
  // Leave name empty when missing — MiniCard shows "Unknown" (same as fetched profile).
  const safeFirst = sanitizeText(firstName);
  const isPlaceholder = !safeFirst || isGenericChatLabel(safeFirst);
  return {
    firstName: isPlaceholder ? "" : safeFirst,
    lastName: isPlaceholder ? "" : sanitizeText(lastName),
    tagLine: "",
    email: "",
    phoneNumber: "",
    profileImage: img,
    city: "",
    state: "",
    tagLineIsPublic: false,
    emailIsPublic: false,
    phoneIsPublic: false,
    locationIsPublic: false,
    imageIsPublic: !!img,
  };
}

function mapUserProfileApiToMiniCardUser(apiUser) {
  const p = apiUser?.personal_info || {};
  const { tagLineIsPublic, emailIsPublic, phoneIsPublic, imageIsPublic, locationIsPublic } = getPersonalDisplayFlags(p);
  return {
    firstName: sanitizeText(p.profile_personal_first_name || ""),
    lastName: sanitizeText(p.profile_personal_last_name || ""),
    tagLine: tagLineIsPublic ? sanitizeText(p.profile_personal_tag_line || p.profile_personal_tagline || "") : "",
    email: emailIsPublic ? sanitizeText(apiUser?.user_email || "") : "",
    phoneNumber: phoneIsPublic ? sanitizeText(p.profile_personal_phone_number || "") : "",
    phoneVerified: phoneIsPublic && (p.phone_verified === true || p.phone_verified === 1),
    profileImage: imageIsPublic && p.profile_personal_image ? sanitizeText(String(p.profile_personal_image)) : "",
    city: locationIsPublic ? sanitizeText(p.profile_personal_city || "") : "",
    state: locationIsPublic ? sanitizeText(p.profile_personal_state || "") : "",
    emailIsPublic,
    phoneIsPublic,
    tagLineIsPublic,
    locationIsPublic,
    imageIsPublic,
  };
}


// ─── component ───────────────────────────────────────────────────────────────

export default function ChatScreen() {
  const navigation = useNavigation();
  const route = useRoute();
  const { darkMode } = useDarkMode();
  const { setActiveChat, clearActiveChat, enterChatView, leaveChatView, refreshUnreadFromServer } = useUnread();
  const insets = useSafeAreaInsets();
  // BottomNavBar content height (paddingTop 6 + icon 28 + marginBottom 2 + paddingVertical 4×2 + border 1)
  // plus the device's bottom safe-area inset that the navbar's own SafeAreaView also adds.
  const NAV_BAR_HEIGHT = 45 + insets.bottom;
  /** Extra space above keyboard so the composer fully clears the IME (reported height is often slightly low). */
  const KEYBOARD_COMPOSER_EXTRA_PAD = 20;

  // Params — either pass an existing conversation_uid or just other_uid to create one.
  // my_uid_override is set when a business owner opens a conversation as their business entity.
  const { conversation_uid: initialConvUid, other_uid, other_name: paramOtherName, other_image: paramOtherImage, my_uid_override, reply_context } = route.params || {};

  const [myUid, setMyUid] = useState(null);
  const [signedOut, setSignedOut] = useState(false);
  const [convUid, setConvUid] = useState(initialConvUid || null);
  const [otherName, setOtherName] = useState(paramOtherName || "Chat");
  const [otherImage, setOtherImage] = useState(paramOtherImage || null);
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState(reply_context?.draftText ? String(reply_context.draftText) : "");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [keyboardBottomInset, setKeyboardBottomInset] = useState(0);
  const [pendingReplyContext, setPendingReplyContext] = useState(reply_context || null);
  /** Fetched profile for MiniCard; when null after load, `paramMiniCardUser` is used. */
  const [fetchedMiniCard, setFetchedMiniCard] = useState(null);
  /** False until profile fetch finishes — avoids flashing a stub MiniCard that reshuffles fields. */
  const [miniCardReady, setMiniCardReady] = useState(false);
  /** True when the other participant has blocked me or turned off all messages. */
  const [recipientMessagesDisabled, setRecipientMessagesDisabled] = useState(false);
  /** True when I have blocked other_uid. */
  const [isBlocked, setIsBlocked] = useState(false);

  const flatListRef = useRef(null);
  const ablyClientRef = useRef(null);
  const ablyChannelRef = useRef(null);
  const ablyMessageHandlerRef = useRef(null);
  // Keep a live ref to myUid so Ably callbacks can read it without stale closure
  const myUidRef = useRef(null);
  /** Monotonic id so in-flight message fetches from a prior conversation are ignored. */
  const messagesRequestIdRef = useRef(0);
  /** Prevents overlapping GET messages for the same conversation_uid. */
  const messagesInFlightCidRef = useRef(null);

  const paramMiniCardUser = useMemo(() => {
    if (!other_uid) return null;
    return miniCardUserFromParams(paramOtherName || "Chat", paramOtherImage || null);
  }, [other_uid, paramOtherName, paramOtherImage]);

  const openOtherPartyProfile = useCallback(() => {
    if (!other_uid) return;
    const replyToPass = pendingReplyContext || reply_context;
    const chatParams = {
      ...(convUid || initialConvUid ? { conversation_uid: convUid || initialConvUid } : {}),
      other_uid,
      other_name: otherName || "Chat",
      other_image: otherImage ?? paramOtherImage ?? null,
      ...(my_uid_override ? { my_uid_override } : {}),
      ...(replyToPass ? { reply_context: replyToPass } : {}),
    };
    const fromChat = { returnTo: "Chat", chatParams };
    if (fetchedMiniCard?.business) {
      navigation.navigate("BusinessProfile", { business_uid: other_uid, ...fromChat });
      return;
    }
    navigation.navigate("Profile", { profile_uid: other_uid, ...fromChat });
  }, [
    navigation,
    other_uid,
    fetchedMiniCard,
    convUid,
    initialConvUid,
    otherName,
    otherImage,
    paramOtherImage,
    my_uid_override,
    reply_context,
    pendingReplyContext,
  ]);

  // ─── bootstrap ──────────────────────────────────────────────────────────

  useEffect(() => {
    (async () => {
      // If coming from InboxScreen as a business owner, use the override UID
      const uid = my_uid_override || (await AsyncStorage.getItem("profile_uid"));
      setMyUid(uid);
      myUidRef.current = uid;
      if (!uid) {
        setSignedOut(true);
        setLoading(false);
      }
    })();
  }, [my_uid_override]);

  // Keep local chat state in sync if this screen instance is reused
  // with new navigation params (prevents stale conversation routing).
  useEffect(() => {
    messagesRequestIdRef.current += 1;
    messagesInFlightCidRef.current = null;
    setConvUid(initialConvUid || null);
    setOtherName(paramOtherName || "Chat");
    setOtherImage(paramOtherImage || null);
    setPendingReplyContext(reply_context || null);
    setInputText(reply_context?.draftText ? String(reply_context.draftText) : "");
    setMessages([]);
    setError(null);
    setLoading(true);
    setFetchedMiniCard(null);
    setMiniCardReady(false);
  }, [initialConvUid, other_uid, paramOtherName, paramOtherImage, reply_context]);

  /** Prefer real name, then public email, over the generic "Chat" placeholder. */
  const applyLabelFromMiniCard = useCallback((card) => {
    if (!card) return;
    if (card.business) {
      const bizName = String(card.business.business_name || "").trim();
      if (bizName) setOtherName(bizName);
      return;
    }
    const user = card.user;
    if (!user) return;
    const name = [user.firstName, user.lastName].filter((x) => x && String(x).trim()).map((x) => String(x).trim()).join(" ");
    const email = String(user.email || "").trim();
    if (name) {
      setOtherName(name);
      return;
    }
    if (email) {
      setOtherName((prev) => (isGenericChatLabel(prev) || looksLikeEmailLabel(prev) || !String(prev || "").trim() ? email : prev));
    }
  }, []);

  // Load other party profile for MiniCard once — do not paint a stub first (avoids email↔name ghost).
  useEffect(() => {
    let cancelled = false;
    if (!other_uid) {
      setFetchedMiniCard(null);
      setMiniCardReady(false);
      return;
    }

    const finish = (card) => {
      if (cancelled) return;
      setFetchedMiniCard(card);
      if (card) applyLabelFromMiniCard(card);
      setMiniCardReady(true);
    };

    const cached = getViewedProfileCache(other_uid);
    if (cached?.kind === "user" && cached.payload) {
      finish({ user: mapUserProfileApiToMiniCardUser(cached.payload) });
      return;
    }
    if (cached?.kind === "business" && cached.payload) {
      finish({ business: cached.payload });
      return;
    }

    (async () => {
      try {
        const userRes = await fetch(`${USER_PROFILE_INFO_ENDPOINT}/${encodeURIComponent(other_uid)}`);
        if (cancelled) return;
        if (userRes.ok) {
          const apiUser = await userRes.json();
          if (cancelled) return;
          if (apiUser?.personal_info != null && typeof apiUser.personal_info === "object") {
            finish({ user: mapUserProfileApiToMiniCardUser(apiUser) });
            return;
          }
        }
      } catch (_) {
        if (cancelled) return;
      }
      try {
        const busRes = await fetch(`${BUSINESS_INFO_ENDPOINT}/${encodeURIComponent(other_uid)}`);
        if (cancelled) return;
        if (busRes.ok) {
          const json = await busRes.json();
          const raw = json?.business;
          const mapped = mapBusinessToMiniCard(raw);
          if (mapped) {
            finish({ business: mapped });
            return;
          }
        }
      } catch (_) {
        /* fall through to param fallback */
      }
      finish(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [other_uid, applyLabelFromMiniCard]);

  // Blocked banner — reuse Connect/Chat in-memory cache; only network when cold.
  useEffect(() => {
    let cancelled = false;
    if (!myUid || !other_uid) {
      setIsBlocked(false);
      return;
    }
    const cachedBlocked = isUidBlockedInCache(myUid, other_uid);
    if (cachedBlocked != null) {
      setIsBlocked(cachedBlocked);
      return;
    }
    (async () => {
      try {
        const res = await fetch(`${BLOCKED_USERS_ENDPOINT}/${encodeURIComponent(myUid)}`);
        if (!res.ok || cancelled) return;
        const json = await res.json();
        if (cancelled) return;
        const list = Array.isArray(json.result) ? json.result : [];
        setCachedBlockedUsers(myUid, list);
        setIsBlocked(list.some((b) => b.blocked_uid === other_uid));
      } catch (_) {
        /* keep previous state on failure */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [myUid, other_uid]);

  const applyLocalReadAt = useCallback((messageUids, readAt) => {
    if (!readAt || !Array.isArray(messageUids) || messageUids.length === 0) return;
    const ids = new Set(messageUids.map((id) => String(id || "").trim()).filter(Boolean));
    setMessages((prev) =>
      prev.map((m) => {
        const mid = String(m.message_uid || "").trim();
        if (!ids.has(mid)) return m;
        return { ...m, message_read_at: readAt, read_at: readAt };
      }),
    );
  }, []);

  const loadMessages = useCallback(async (cid) => {
    const key = String(cid || "").trim();
    const viewer = myUidRef.current;
    if (!key || !viewer) return;
    // Same conversation already fetching — drop the duplicate (createOrGet + effect race).
    if (messagesInFlightCidRef.current === key) return;

    const requestId = ++messagesRequestIdRef.current;
    messagesInFlightCidRef.current = key;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${CHAT_MESSAGES_ENDPOINT}/${encodeURIComponent(key)}?viewer_uid=${encodeURIComponent(viewer)}`);
      const json = await res.json();
      if (requestId !== messagesRequestIdRef.current) return;
      const raw = Array.isArray(json.result) ? json.result : [];
      const mapped = orderMessagesForChatList(raw.map(normalizeMessageForUi));
      setMessages(mapped);
      setRecipientMessagesDisabled(!!json.recipient_messages_disabled);

      // Conversation opened: mark unread incoming messages read, then refresh badge from auth/me.
      markUnreadMessagesRead(key, mapped, viewer, fetch)
        .then(({ marked, message_read_at, messageUids }) => {
          if (requestId !== messagesRequestIdRef.current) return;
          if (marked > 0) applyLocalReadAt(messageUids, message_read_at);
          refreshUnreadFromServer?.().catch(() => {});
        })
        .catch(() => {});
    } catch (e) {
      if (requestId === messagesRequestIdRef.current) {
        setError("Could not load messages.");
      }
    } finally {
      if (messagesInFlightCidRef.current === key) {
        messagesInFlightCidRef.current = null;
      }
      if (requestId === messagesRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [applyLocalReadAt, refreshUnreadFromServer]);

  // Once we have myUid: reuse conversation_uid when known; otherwise POST once, then one GET messages.
  // createOrGet must NOT call loadMessages itself — setConvUid alone triggers a single load below.
  useEffect(() => {
    if (!myUid) return;
    if (!other_uid && !convUid) {
      setError("No chat target specified.");
      setLoading(false);
      return;
    }

    let cancelled = false;

    if (convUid) {
      loadMessages(convUid);
      return () => {
        cancelled = true;
      };
    }

    (async () => {
      try {
        const res = await fetch(CHAT_CONVERSATIONS_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ uid_a: myUid, uid_b: other_uid }),
        });
        const json = await res.json();
        if (cancelled) return;
        const cid = json.conversation_uid;
        if (!cid) {
          setError("Could not open conversation.");
          setLoading(false);
          return;
        }
        setConvUid(cid);
      } catch (e) {
        if (!cancelled) {
          setError("Could not open conversation.");
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [myUid, other_uid, convUid, loadMessages]);

  // Tell UnreadContext we're on a chat screen so it suppresses both the banner
  // and the unread dot for this specific conversation.
  useEffect(() => {
    enterChatView();
    return () => leaveChatView();
  }, []);

  useEffect(() => {
    if (!convUid) return;
    setActiveChat(convUid);
    setActivePushConversation(convUid);
    // Do not clearUnread() here — that wiped the global Connect badge for *all* threads
    // when opening one chat. Mark-read + refreshUnreadFromServer / conversations sync
    // update the badge after this thread is actually read.
    return () => {
      clearActiveChat();
      setActivePushConversation(null);
    };
  }, [convUid]);

  // Subscribe to real-time messages once convUid and myUid are both ready.
  // This avoids creating a shared Ably client with a fallback ID ("chat-client"),
  // which can force a disconnect/recreate cycle for other screens.
  useEffect(() => {
    if (!convUid || !myUid) return;
    subscribeAbly(convUid);
    return () => unsubscribeAbly();
  }, [convUid, myUid]);

  // Scroll to bottom whenever messages change
  useEffect(() => {
    if (messages.length > 0) {
      setTimeout(() => flatListRef.current?.scrollToEnd({ animated: false }), 100);
    }
  }, [messages.length]);

  useEffect(() => {
    const showEvt = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvt = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const onShow = (e) => {
      const h = e?.endCoordinates?.height;
      if (typeof h === "number" && h > 0) setKeyboardBottomInset(h);
      setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 120);
    };
    const onHide = () => setKeyboardBottomInset(0);
    const subShow = Keyboard.addListener(showEvt, onShow);
    const subHide = Keyboard.addListener(hideEvt, onHide);
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

  // ─── ably ────────────────────────────────────────────────────────────────

  const subscribeAbly = useCallback((cid) => {
    try {
      // Old key-based auth (kept for reference):
      // let Ably;
      // if (Platform.OS === "web" && typeof window !== "undefined" && window.Ably) {
      //   Ably = window.Ably;
      // } else {
      //   Ably = require("ably");
      // }
      // const apiKey =
      //   Constants.expoConfig?.extra?.ablyApiKey ||
      //   process.env.EXPO_PUBLIC_ABLY_API_KEY ||
      //   EXPO_PUBLIC_ABLY_API_KEY ||
      //   "";
      // if (!apiKey) return;
      // const client = new Ably.Realtime({ key: apiKey });
      const stableClientId = myUidRef.current || myUid;
      if (!stableClientId) return;
      const client = createAblyRealtimeClient(stableClientId);
      ablyClientRef.current = client;

      // Subscribe directly — Ably queues messages until the connection is ready,
      // so we don't need to wait for the "connected" event.
      const channel = client.channels.get(`chat::${cid}`);
      ablyChannelRef.current = channel;
      const handler = (msg) => {
        const data = msg.data || {};
        const incoming = normalizeMessageForUi(data);
        const sid = incoming.message_sender_uid || incoming.sender_uid;
        if (sid === myUidRef.current) return;
        setMessages((prev) => {
          if (prev.some((m) => m.message_uid === incoming.message_uid)) return prev;
          return [...prev, incoming];
        });
        // Chat is open — mark the newly arrived message read immediately.
        const mid = String(incoming.message_uid || "").trim();
        if (mid) {
          markChatMessageRead(cid, mid, { fetchFn: fetch })
            .then((result) => {
              if (result?.ok && result.message_read_at) {
                applyLocalReadAt([mid], result.message_read_at);
              }
            })
            .catch(() => {});
        }
      };
      ablyMessageHandlerRef.current = handler;
      channel.subscribe("new-message", handler);
    } catch (e) {
      console.warn("ChatScreen Ably error:", e);
    }
  }, []);

  const unsubscribeAbly = useCallback(() => {
    try {
      if (ablyChannelRef.current && ablyMessageHandlerRef.current) {
        ablyChannelRef.current.unsubscribe("new-message", ablyMessageHandlerRef.current);
      } else {
        ablyChannelRef.current?.unsubscribe();
      }
      // Do not close shared client here; other screens reuse it.
    } catch (_) {}
    ablyChannelRef.current = null;
    ablyClientRef.current = null;
    ablyMessageHandlerRef.current = null;
  }, []);

  // ─── send ────────────────────────────────────────────────────────────────

  /**
   * Contextual replies store `↪ label\\n` + user text so both parties see the Seeking/Offering
   * header after reload. Never embed the quoted original response in message_body.
   * Legacy bodies may still be `↪ label\\nquote\\ntext` — parseReplyBody keeps working for those.
   */
  const buildReplyBody = (text, context) => {
    const label = context?.label ? String(context.label).trim() : "";
    if (!label) return text;
    return `↪ ${label}\n${text}`;
  };

  const parseReplyBody = (rawBody) => {
    const body = typeof rawBody === "string" ? rawBody : String(rawBody || "");
    const match = body.match(/^↪\s+([^\n]+)\n([\s\S]*)$/);
    if (!match) return { isReply: false, contextLabel: null, text: body };
    return {
      isReply: true,
      contextLabel: match[1]?.trim() || null,
      text: match[2] ?? "",
    };
  };

  const sendMessage = async () => {
    const text = inputText.trim();
    if (!text || !convUid || !myUid || sending) return;
    const bodyToSend = buildReplyBody(text, pendingReplyContext);

    const sentStamp = new Date().toISOString().replace("T", " ").slice(0, 19);
    const optimistic = normalizeMessageForUi({
      message_uid: `optimistic-${Date.now()}`,
      message_conversation_id: convUid,
      message_sender_uid: myUid,
      message_body: bodyToSend,
      message_sent_at: sentStamp,
      message_read_at: null,
    });

    setInputText("");
    setSending(true);
    setMessages((prev) => [...prev, optimistic]);

    try {
      const res = await fetch(CHAT_MESSAGES_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          buildChatMessagePostBody({
            conversationUid: convUid,
            senderUid: my_uid_override ? myUid : "",
            body: bodyToSend,
            replyContext: pendingReplyContext,
          }),
        ),
      });
      const json = await res.json();
      if (typeof json.recipient_messages_disabled === "boolean") {
        setRecipientMessagesDisabled(json.recipient_messages_disabled);
      }
      if (!res.ok) {
        throw new Error(json?.message || "Could not send message.");
      }
      setMessages((prev) => {
        const confirmed = normalizeMessageForUi({
          ...optimistic,
          message_uid: json.message_uid ?? json.message?.message_uid,
          message_sent_at: json.sent_at ?? json.message_sent_at ?? optimistic.message_sent_at,
        });
        const mid = confirmed.message_uid;
        const without = prev.filter((m) => m.message_uid !== optimistic.message_uid && m.message_uid !== mid);
        return [...without, confirmed];
      });
      if (pendingReplyContext) {
        setPendingReplyContext(null);
      }
    } catch (e) {
      // Remove optimistic on failure
      setMessages((prev) => prev.filter((m) => m.message_uid !== optimistic.message_uid));
      setInputText(text);
      const why = e.message || "Could not send message.";
      console.warn("[Chat] message not sent:", why);
      if (Platform.OS === "web") window.alert(`Message not sent: ${why}`);
      else Alert.alert("Message not sent", why);
    } finally {
      setSending(false);
    }
  };

  const renderReplyContextHeader = () => {
    if (!pendingReplyContext?.label && !pendingReplyContext?.quote) return null;
    return (
      <View style={styles.replyContextRow}>
        <View style={[styles.replyContextBanner, darkMode && styles.replyContextBannerDark]}>
          {pendingReplyContext.label ? (
            <Text style={[styles.replyContextLabel, darkMode && styles.replyContextLabelDark]}>{pendingReplyContext.label}</Text>
          ) : null}
          {pendingReplyContext.quote ? (
            <Text style={[styles.replyContextQuote, darkMode && styles.replyContextQuoteDark]}>{pendingReplyContext.quote}</Text>
          ) : null}
        </View>
      </View>
    );
  };

  // ─── render helpers ───────────────────────────────────────────────────────

  /** Business-recommendation messages are tappable — jump to the business, crediting the sender as recommender. */
  const openRecommendedBusiness = useCallback(
    (item) => {
      const businessUid = item.message_context_uid;
      if (!businessUid) return;
      const sender = item.message_sender_uid ?? item.sender_uid;
      const senderIsMe = sender === myUid;
      navigation.navigate("BusinessProfile", {
        business_uid: businessUid,
        // Only credit the sender as recommender when *I'm* the one following the link —
        // not when the sender taps their own message (no self-referral bounty).
        ...(senderIsMe ? {} : { recommended_by_uid: sender, recommended_by_name: otherName || "" }),
        returnTo: "Chat",
        chatParams: {
          ...(convUid || initialConvUid ? { conversation_uid: convUid || initialConvUid } : {}),
          other_uid,
          other_name: otherName || "Chat",
          other_image: otherImage ?? paramOtherImage ?? null,
          ...(my_uid_override ? { my_uid_override } : {}),
        },
      });
    },
    [navigation, myUid, otherName, otherImage, paramOtherImage, other_uid, convUid, initialConvUid, my_uid_override],
  );

  const renderMessage = ({ item, index }) => {
    const sender = item.message_sender_uid ?? item.sender_uid;
    const isMine = sender === myUid;
    const bodyText = item.message_body ?? item.body ?? "";
    const sentAt = item.message_sent_at ?? item.sent_at ?? "";
    const parsedBody = parseReplyBody(bodyText);
    const prevSent = index > 0 ? messages[index - 1].message_sent_at ?? messages[index - 1].sent_at : null;
    const showDayLabel = index === 0 || !sameDay(prevSent, sentAt);
    const isBusinessRecommendation = parsedBody.isReply && item.message_context_type === "business" && !!item.message_context_uid;

    return (
      <>
        {showDayLabel && (
          <View style={styles.dayLabelWrap}>
            <Text style={[styles.dayLabel, darkMode && styles.dayLabelDark]}>{formatDayLabel(sentAt)}</Text>
          </View>
        )}
        <View style={[styles.msgRow, isMine ? styles.msgRowMine : styles.msgRowTheirs]}>
          <View style={[styles.bubble, parsedBody.isReply && styles.bubbleReply, isMine ? styles.bubbleMine : [styles.bubbleTheirs, darkMode && styles.bubbleTheirsDark]]}>
            {parsedBody.isReply && parsedBody.contextLabel ? (
              isBusinessRecommendation ? (
                <TouchableOpacity
                  style={[styles.replyHeader, isMine ? styles.replyHeaderMine : styles.replyHeaderTheirs, !isMine && darkMode && styles.replyHeaderTheirsDark]}
                  onPress={() => openRecommendedBusiness(item)}
                  accessibilityRole='button'
                  accessibilityLabel={`View business: ${parsedBody.contextLabel}`}
                >
                  <Text style={[styles.replyHeaderText, isMine ? styles.replyHeaderTextMine : styles.replyHeaderTextTheirs, !isMine && darkMode && styles.replyHeaderTextTheirsDark]} numberOfLines={2}>
                    {parsedBody.contextLabel}
                  </Text>
                  <Ionicons name='chevron-forward' size={14} color={isMine ? "#fff" : darkMode ? "#ccc" : "#666"} style={{ marginLeft: 4 }} />
                </TouchableOpacity>
              ) : (
                <View style={[styles.replyHeader, isMine ? styles.replyHeaderMine : styles.replyHeaderTheirs, !isMine && darkMode && styles.replyHeaderTheirsDark]}>
                  <Text style={[styles.replyHeaderText, isMine ? styles.replyHeaderTextMine : styles.replyHeaderTextTheirs, !isMine && darkMode && styles.replyHeaderTextTheirsDark]} numberOfLines={2}>
                    {parsedBody.contextLabel}
                  </Text>
                </View>
              )
            ) : null}
            <Text style={[styles.bubbleText, isMine ? styles.bubbleTextMine : darkMode && styles.bubbleTextDark]}>{parsedBody.text}</Text>
          </View>
          <Text style={[styles.msgTime, isMine ? styles.msgTimeMine : darkMode && styles.msgTimeDark]}>{formatTime(sentAt)}</Text>
        </View>
      </>
    );
  };

  // ─── layout ───────────────────────────────────────────────────────────────

  return (
    <SafeAreaView edges={["top"]} style={[styles.container, darkMode && styles.containerDark]}>
      <SmartLinksBrandHeader
        screen='messages'
        pageTitle={otherName}
        onBackPress={() => {
          if (navigation.canGoBack()) {
            navigation.goBack();
          } else {
            navigation.navigate("Connect");
          }
        }}
        rightButton={
          other_uid ? (
            <TouchableOpacity onPress={openOtherPartyProfile} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name='person-circle-outline' size={26} color='#fff' />
            </TouchableOpacity>
          ) : null
        }
      />

      {isBlocked && (
        <View style={styles.blockedTopBanner}>
          <Ionicons name='hand-left' size={14} color='#c0392b' />
          <Text style={styles.blockedTopBannerText}>You've blocked {otherName}</Text>
        </View>
      )}

      {other_uid && miniCardReady && (fetchedMiniCard?.business || fetchedMiniCard?.user || paramMiniCardUser) ? (
        <View style={[styles.chatMiniCardOuter, darkMode && styles.chatMiniCardOuterDark]}>
          <TouchableOpacity
            activeOpacity={0.88}
            onPress={openOtherPartyProfile}
            accessibilityRole='button'
            accessibilityLabel={`Open ${otherName} profile`}
          >
            {fetchedMiniCard?.business ? (
              <MiniCard business={fetchedMiniCard.business} />
            ) : (
              <MiniCard user={fetchedMiniCard?.user || paramMiniCardUser} />
            )}
          </TouchableOpacity>
        </View>
      ) : null}

      {/*
        Do not wrap list + input in a full-screen KeyboardAvoidingView on iOS — it often collapses flex
        and hides the composer. Use minHeight:0 + flex list, and pad by keyboard height when open.
      */}
      <View
        style={{
          flex: 1,
          minHeight: 0,
          paddingBottom: keyboardBottomInset > 0 ? keyboardBottomInset + KEYBOARD_COMPOSER_EXTRA_PAD : NAV_BAR_HEIGHT,
        }}
      >
        {signedOut ? (
          <View style={styles.center}>
            <Text style={[styles.errorText, darkMode && styles.errorTextDark]}>Log in to see this conversation.</Text>
            <TouchableOpacity style={styles.loginBtn} onPress={() => navigation.navigate("Login")} accessibilityRole='button'>
              <Text style={styles.loginBtnText}>Log In</Text>
            </TouchableOpacity>
          </View>
        ) : loading ? (
          <View style={styles.center}>
            <ActivityIndicator size='large' color='#AF52DE' />
          </View>
        ) : error ? (
          <View style={styles.center}>
            <Text style={[styles.errorText, darkMode && styles.errorTextDark]}>{error}</Text>
          </View>
        ) : (
          <FlatList
            ref={flatListRef}
            style={styles.messageListFlex}
            data={messages}
            keyExtractor={(item) => item.message_uid}
            renderItem={renderMessage}
            ListHeaderComponent={renderReplyContextHeader}
            contentContainerStyle={styles.messageList}
            keyboardShouldPersistTaps='handled'
            keyboardDismissMode='on-drag'
            ListEmptyComponent={
              <View style={styles.emptyMessages}>
                <Ionicons name='chatbubble-ellipses-outline' size={48} color={darkMode ? "#555" : "#ccc"} />
                <Text style={[styles.emptyText, darkMode && styles.emptyTextDark]}>No messages yet. Say hi!</Text>
              </View>
            }
            onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: false })}
          />
        )}

        {recipientMessagesDisabled && (
          <View style={styles.dayLabelWrap}>
            <Text style={[styles.dayLabel, styles.messagesOffBanner, darkMode && styles.dayLabelDark]}>{otherName} has messages turned off</Text>
          </View>
        )}

        <View style={[styles.inputBar, darkMode && styles.inputBarDark]}>
          {pendingReplyContext?.label || pendingReplyContext?.quote ? (
            <View style={[styles.pendingReplyChip, darkMode && styles.pendingReplyChipDark]}>
              <Text style={[styles.pendingReplyChipText, darkMode && styles.pendingReplyChipTextDark]} numberOfLines={3}>
                {pendingReplyContext.label ? `Replying to ${pendingReplyContext.label}` : "Replying to response"}
                {pendingReplyContext.quote ? `: "${pendingReplyContext.quote}"` : ""}
              </Text>
              <TouchableOpacity onPress={() => setPendingReplyContext(null)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
                <Ionicons name='close' size={16} color={darkMode ? "#ddd" : "#666"} />
              </TouchableOpacity>
            </View>
          ) : null}
          <TextInput
            style={[styles.input, darkMode && styles.inputDark]}
            placeholder='Type a message...'
            placeholderTextColor={darkMode ? "#666" : "#aaa"}
            value={inputText}
            onChangeText={setInputText}
            multiline
            maxLength={1000}
            returnKeyType='default'
          />
          <TouchableOpacity style={[styles.sendBtn, (!inputText.trim() || sending) && styles.sendBtnDisabled]} onPress={sendMessage} disabled={!inputText.trim() || sending}>
            {sending ? <ActivityIndicator size='small' color='#fff' /> : <Ionicons name='send' size={20} color='#fff' />}
          </TouchableOpacity>
        </View>
      </View>
      <BottomNavBar navigation={navigation} />
    </SafeAreaView>
  );
}

// ─── styles ──────────────────────────────────────────────────────────────────

const PURPLE = "#AF52DE";

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  containerDark: { backgroundColor: "#121212" },
  /** Reserve space above absolute BottomNavBar */
  screenWithBottomNav: { paddingBottom: 88 },

  blockedTopBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 6,
    backgroundColor: "#ffe0e0",
  },
  blockedTopBannerText: { fontSize: 12, fontWeight: "600", color: "#c0392b" },

  chatMiniCardOuter: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
    backgroundColor: "#fff",
  },
  chatMiniCardOuterDark: {
    backgroundColor: "#121212",
    borderBottomColor: "#2a2a2a",
  },

  center: { flex: 1, alignItems: "center", justifyContent: "center" },

  messageListFlex: { flex: 1, minHeight: 0 },
  // Message list
  messageList: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 16, flexGrow: 1 },

  replyContextRow: {
    alignSelf: "flex-start",
    maxWidth: "80%",
    marginBottom: 12,
  },
  replyContextBanner: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: "#d8b7eb",
    backgroundColor: "#f9f3fd",
  },
  replyContextBannerDark: {
    backgroundColor: "#2f2240",
    borderColor: "#6a4f80",
  },
  replyContextLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#5a2e79",
    marginBottom: 4,
  },
  replyContextLabelDark: {
    color: "#e8d9f7",
  },
  replyContextQuote: {
    fontSize: 14,
    lineHeight: 20,
    color: "#444",
  },
  replyContextQuoteDark: {
    color: "#ddd",
  },

  // Day labels
  dayLabelWrap: { alignItems: "center", marginVertical: 8 },
  dayLabel: {
    fontSize: 11,
    color: "#999",
    backgroundColor: "#f5f5f5",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
    overflow: "hidden",
  },
  dayLabelDark: { backgroundColor: "#2a2a2a", color: "#666" },

  // Message rows
  msgRow: { marginBottom: 4, maxWidth: "80%" },
  msgRowMine: { alignSelf: "flex-end", alignItems: "flex-end" },
  msgRowTheirs: { alignSelf: "flex-start", alignItems: "flex-start" },

  // Bubbles
  bubble: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18 },
  bubbleReply: { borderWidth: 1, borderColor: "#d5b5e6" },
  bubbleMine: {
    backgroundColor: PURPLE,
    borderBottomRightRadius: 4,
  },
  bubbleTheirs: {
    backgroundColor: "#f0f0f0",
    borderBottomLeftRadius: 4,
  },
  bubbleTheirsDark: { backgroundColor: "#2a2a2a" },

  bubbleText: { fontSize: 15, color: "#222", lineHeight: 20 },
  bubbleTextMine: { color: "#fff" },
  bubbleTextDark: { color: "#eee" },
  replyHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 6,
    paddingBottom: 6,
    borderBottomWidth: 1,
  },
  replyHeaderMine: { borderBottomColor: "rgba(255,255,255,0.35)" },
  replyHeaderTheirs: { borderBottomColor: "rgba(0,0,0,0.16)" },
  replyHeaderTheirsDark: { borderBottomColor: "rgba(255,255,255,0.18)" },
  replyHeaderText: { fontSize: 11, fontWeight: "600", flexShrink: 1 },
  replyHeaderTextMine: { color: "#f6eefe" },
  replyHeaderTextTheirs: { color: "#4d2f63" },
  replyHeaderTextTheirsDark: { color: "#d9c4ea" },

  // Time stamps
  msgTime: { fontSize: 10, color: "#bbb", marginTop: 2, marginHorizontal: 4 },
  msgTimeMine: { textAlign: "right" },
  msgTimeDark: { color: "#555" },
  messagesOffBanner: { color: "#c0392b", backgroundColor: "#ffe0e0", fontWeight: "600" },

  // Empty messages
  emptyMessages: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 80,
  },
  emptyText: { marginTop: 12, fontSize: 14, color: "#aaa" },
  emptyTextDark: { color: "#555" },

  // Input bar
  inputBar: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    borderTopWidth: 1,
    borderTopColor: "#eee",
    backgroundColor: "#fff",
  },
  inputBarDark: { backgroundColor: "#1e1e1e", borderTopColor: "#2a2a2a" },
  pendingReplyChip: {
    position: "absolute",
    top: -34,
    left: 12,
    right: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#f3e8fb",
    borderColor: "#d8b7eb",
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  pendingReplyChipDark: { backgroundColor: "#2f2240", borderColor: "#6a4f80" },
  pendingReplyChipText: { flex: 1, fontSize: 12, color: "#5a2e79", marginRight: 8 },
  pendingReplyChipTextDark: { color: "#e8d9f7" },

  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    backgroundColor: "#f5f5f5",
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 9,
    fontSize: 15,
    color: "#222",
    marginRight: 8,
  },
  inputDark: { backgroundColor: "#2a2a2a", color: "#eee" },

  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: PURPLE,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtnDisabled: { backgroundColor: "#ccc" },

  // Error
  errorText: { fontSize: 14, color: "#888", textAlign: "center" },
  errorTextDark: { color: "#666" },
  loginBtn: { marginTop: 14, backgroundColor: "#AF52DE", paddingHorizontal: 22, paddingVertical: 9, borderRadius: 20 },
  loginBtnText: { color: "#fff", fontWeight: "700", fontSize: 14 },
});
