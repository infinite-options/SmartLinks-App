import React, { createContext, useContext, useState, useRef, useEffect, useCallback, useMemo } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AUTH_ME_ENDPOINT } from "../apiConfig";
import { createAblyRealtimeClient } from "../utils/ablyClient";
import { extractAuthUnreadState, setApplyAuthUnreadImpl } from "../utils/authUnread";

export { applyAuthUnreadFromOutside, extractAuthUnreadState } from "../utils/authUnread";

const UnreadContext = createContext({
  hasUnread: false,
  unreadMessageCount: 0,
  notification: null,
  clearUnread: () => {},
  dismissNotification: () => {},
  setActiveChat: () => {},
  clearActiveChat: () => {},
  enterChatView: () => {},
  leaveChatView: () => {},
  reinitialize: () => {},
  applyAuthUnreadState: () => {},
  refreshUnreadFromServer: async () => {},
  syncUnreadFromConversations: () => {},
});

/** Set by UnreadProvider each render. Lets App.js auth handlers (outside the provider’s child tree) resubscribe Ably after AsyncStorage changes. */
let reinitializeUnreadImpl = async () => {};

/** Call after login / logout when you cannot use `useUnread().reinitialize` (e.g. handlers defined in App.js before NavigationContainer). */
export function reinitializeUnreadFromOutside() {
  return reinitializeUnreadImpl();
}

export function UnreadProvider({ children }) {
  const [hasUnread, setHasUnread] = useState(false);
  const [unreadMessageCount, setUnreadMessageCount] = useState(0);
  // notification: { senderName, senderImage, body, conversationUid, senderUid } | null
  const [notification, setNotification] = useState(null);

  const ablyClientRef = useRef(null);
  // All subscribed channels (personal + owned businesses)
  const ablyChannelsRef = useRef([]);
  // The user's own personal channel — tracked separately so we can enter/leave
  // Ably Presence on it as the app foregrounds/backgrounds (see presence effect
  // below). The backend checks this presence before sending an SMS fallback
  // notification (notifications_service.is_uid_present) — entering it here is
  // what tells the backend "the app is open, don't bother texting me".
  const personalChannelRef = useRef(null);
  // Tracks the specific conversation_uid the user is in → suppresses the unread dot
  const activeChatRef = useRef(null);
  // True whenever the user is on ChatScreen or InboxScreen → suppresses the banner
  const inChatViewRef = useRef(false);
  // Track currently-subscribed personal UID and business UIDs to detect changes
  const subscribedUidRef = useRef(null);
  const subscribedBizUidsRef = useRef([]);
  // Lets mount/AppState setup always call the latest refresh without putting it in effect deps.
  const refreshUnreadFromServerRef = useRef(async () => {});
  const setupRef = useRef(async () => false);
  const ablyRefreshTimerRef = useRef(null);
  /** Timestamp of last Ably `new-message` optimistic bump — auth/me count 0 must not wipe this immediately. */
  const lastAblyBumpAtRef = useRef(0);
  /** Last unread thread count from GET conversations (thread-level source of truth). */
  const lastConversationsUnreadRef = useRef(0);

  // Ably only allows presence.leave() while the channel is attached. From
  // "detached"/"initialized"/"failed" there is nothing to leave (SDK already
  // cleared membership). leave() returns a Promise — catch rejections so they
  // don't surface as uncaught "Unable to leave presence channel while in
  // detached state" errors on Android.
  const leavePresence = useCallback(() => {
    const channel = personalChannelRef.current;
    if (!channel?.presence) return;
    if (channel.state !== "attached") return;
    try {
      Promise.resolve(channel.presence.leave()).catch(() => {});
    } catch (_) {}
  }, []);

  const enterPresence = useCallback((channel = personalChannelRef.current) => {
    if (!channel?.presence) return;
    try {
      Promise.resolve(channel.presence.enter()).catch(() => {});
    } catch (_) {}
  }, []);

  const teardown = useCallback(() => {
    leavePresence();
    if (ablyRefreshTimerRef.current) {
      clearTimeout(ablyRefreshTimerRef.current);
      ablyRefreshTimerRef.current = null;
    }
    ablyChannelsRef.current.forEach((ch) => {
      try {
        ch.unsubscribe("new-message");
      } catch (_) {}
    });
    ablyChannelsRef.current = [];
    // Do not close the shared Ably client here; other screens reuse it.
    ablyClientRef.current = null;
    personalChannelRef.current = null;
    subscribedUidRef.current = null;
    subscribedBizUidsRef.current = [];
  }, [leavePresence]);

  /** Owned business UIDs for Ably — written by login/profile flows from the same userprofileinfo response (no duplicate fetch here). */
  const readBizUidsFromStorage = async () => {
    try {
      const raw = await AsyncStorage.getItem("my_business_uids");
      const parsed = JSON.parse(raw || "[]");
      return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
    } catch (_) {
      return [];
    }
  };

  // Stable identities — Chat/Inbox put these in effect deps; recreating them each
  // render re-fired GET conversations / GET messages on any parent re-render.
  const applyAuthUnreadState = useCallback((payload) => {
    const { found, hasUnread: next, unreadCount } = extractAuthUnreadState(payload);
    if (!found) return;
    // auth/me unread_message_count:0 often lags behind a real inbound message (and behind Ably).
    // Do not wipe a fresh Ably bump or a conversations-list unread count with a stale zero.
    if (!next) {
      const ablyRecent = Date.now() - lastAblyBumpAtRef.current < 20000;
      if (ablyRecent || lastConversationsUnreadRef.current > 0) {
        if (__DEV__) {
          console.log("UnreadContext: ignoring auth/me unread 0 (ablyRecent=", ablyRecent, "convUnread=", lastConversationsUnreadRef.current, ")");
        }
        return;
      }
    }
    setHasUnread(next);
    setUnreadMessageCount(next ? unreadCount : 0);
  }, []);

  /** Session restore / after mark-read — login & auth/me share the same unread query. */
  const refreshUnreadFromServer = useCallback(async () => {
    try {
      const { hasCircleAuthTokens } = require("../utils/authSession");
      if (!(await hasCircleAuthTokens())) return;
      const { fetchMiddleware } = require("../utils/httpMiddleware");
      const res = await fetchMiddleware(AUTH_ME_ENDPOINT, {
        method: "GET",
        headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
      });
      if (!res?.ok) return;
      const json = await res.json().catch(() => null);
      if (json) applyAuthUnreadState(json);
    } catch (e) {
      if (__DEV__) console.warn("UnreadContext: auth/me unread hydrate failed:", e?.message || e);
    }
  }, [applyAuthUnreadState]);

  /**
   * When Connect/Inbox loads conversations, sync the badge to thread-level unread
   * (last message from other party with null message_read_at).
   * This is the authoritative client source when the list is available.
   */
  const syncUnreadFromConversations = useCallback((conversations) => {
    const list = Array.isArray(conversations) ? conversations : [];
    const unreadThreads = list.filter((c) => c && c.isUnread === true).length;
    lastConversationsUnreadRef.current = unreadThreads;
    // Conversations list is verified — clear Ably grace so auth/me can agree afterward.
    lastAblyBumpAtRef.current = 0;
    setHasUnread(unreadThreads > 0);
    setUnreadMessageCount(unreadThreads);
  }, []);

  const clearUnread = useCallback(() => {
    lastAblyBumpAtRef.current = 0;
    lastConversationsUnreadRef.current = 0;
    setHasUnread(false);
    setUnreadMessageCount(0);
  }, []);
  const dismissNotification = useCallback(() => setNotification(null), []);
  const setActiveChat = useCallback((convUid) => {
    activeChatRef.current = convUid;
  }, []);
  const clearActiveChat = useCallback(() => {
    activeChatRef.current = null;
  }, []);
  const enterChatView = useCallback(() => {
    inChatViewRef.current = true;
  }, []);
  const leaveChatView = useCallback(() => {
    inChatViewRef.current = false;
  }, []);

  refreshUnreadFromServerRef.current = refreshUnreadFromServer;

  const setup = useCallback(async () => {
    const uid = await AsyncStorage.getItem("profile_uid");
    const { hasCircleAuthTokens } = require("../utils/authSession");
    const hasTokens = await hasCircleAuthTokens();
    if (!uid || !hasTokens) {
      teardown();
      setHasUnread(false);
      setUnreadMessageCount(0);
      setNotification(null);
      return false;
    }

    const bizUids = await readBizUidsFromStorage();

    // Check if anything has actually changed before rebuilding the Ably connection
    const sameUid = subscribedUidRef.current === uid;
    const prevBiz = subscribedBizUidsRef.current;
    const sameBiz = bizUids.length === prevBiz.length && bizUids.every((u) => prevBiz.includes(u));

    if (sameUid && sameBiz) {
      // Already subscribed — still re-check auth/me on foreground so a cleared inbox
      // cannot leave a stale red-dot / "(N Unread)" from an older auth hydrate or Ably bump.
      refreshUnreadFromServerRef.current();
      return true;
    }

    teardown();

    try {
      // Old key-based auth (kept for reference):
      // let Ably;
      // if (Platform.OS === "web" && typeof window !== "undefined" && window.Ably) {
      //   Ably = window.Ably;
      // } else {
      //   Ably = require("ably");
      // }
      // const apiKey = Constants.expoConfig?.extra?.ablyApiKey || process.env.EXPO_PUBLIC_ABLY_API_KEY || EXPO_PUBLIC_ABLY_API_KEY || "";
      // if (!apiKey) return false;
      // const client = new Ably.Realtime({ key: apiKey });
      const client = createAblyRealtimeClient(uid);
      ablyClientRef.current = client;

      // Shared message handler for all channels (personal + business)
      const handler = (msg) => {
        const data = msg.data || {};
        if (activeChatRef.current === data.conversation_uid) return;
        lastAblyBumpAtRef.current = Date.now();
        setHasUnread(true);
        // Optimistic bump. Soft-reconcile with auth/me, but applyAuthUnreadState will not
        // clear a fresh bump when auth still returns unread_message_count: 0.
        setUnreadMessageCount((prev) => Math.max(1, (prev || 0) + 1));
        if (ablyRefreshTimerRef.current) clearTimeout(ablyRefreshTimerRef.current);
        ablyRefreshTimerRef.current = setTimeout(() => {
          ablyRefreshTimerRef.current = null;
          refreshUnreadFromServerRef.current();
        }, 800);
        if (!inChatViewRef.current) {
          setNotification({
            senderUid: data.sender_uid,
            senderName: data.sender_name || "New message",
            senderImage: data.sender_image || null,
            body: data.body || "",
            conversationUid: data.conversation_uid,
          });
        }
      };

      // Subscribe to personal channel
      const personalCh = client.channels.get(`/${uid}`);
      personalCh.subscribe("new-message", handler);
      ablyChannelsRef.current.push(personalCh);
      personalChannelRef.current = personalCh;

      // Enter presence immediately if the app is already in the foreground
      // (e.g. this setup ran because of a fresh login, not an AppState change).
      if (AppState.currentState === "active") {
        enterPresence(personalCh);
      }

      // Subscribe to each owned business channel
      bizUids.forEach((bizUid) => {
        const bizCh = client.channels.get(`/${bizUid}`);
        bizCh.subscribe("new-message", handler);
        ablyChannelsRef.current.push(bizCh);
      });

      subscribedUidRef.current = uid;
      subscribedBizUidsRef.current = bizUids;

      // Cold start / session restore (no login response): one auth/me for badge.
      // Lazy-require fetchMiddleware to avoid import cycles with authSession.
      refreshUnreadFromServerRef.current();

      return true;
    } catch (e) {
      console.warn("UnreadContext: Ably subscribe failed:", e.message);
      return false;
    }
  }, [teardown, enterPresence]);

  setupRef.current = setup;

  useEffect(() => {
    let cancelled = false;

    const trySetup = async () => {
      if (cancelled) return;
      await setupRef.current();
    };

    trySetup();

    // Re-check when app returns to foreground (e.g. logged in elsewhere, or storage updated) — no periodic polling
    const sub = AppState.addEventListener("change", (next) => {
      if (cancelled) return;
      if (next === "active") {
        trySetup();
        enterPresence();
      } else {
        // "background" or "inactive" — leave presence so the backend's SMS
        // fallback (notifications_service.is_uid_present) kicks in for any
        // event that happens while we're not in the foreground.
        leavePresence();
      }
    });

    return () => {
      cancelled = true;
      sub.remove();
      teardown();
    };
  }, [enterPresence, leavePresence, teardown]);

  // Call after login / account switch: tears down Ably and re-subscribes using my_business_uids from AsyncStorage.
  // Does not affect Search API results — search hits search endpoints, not this list.
  const reinitialize = useCallback(async () => {
    subscribedUidRef.current = null; // force re-subscription
    await setupRef.current();
  }, []);

  useEffect(() => {
    reinitializeUnreadImpl = reinitialize;
    setApplyAuthUnreadImpl(applyAuthUnreadState);
    return () => {
      reinitializeUnreadImpl = async () => {};
      setApplyAuthUnreadImpl(() => {});
    };
  }, [reinitialize, applyAuthUnreadState]);

  const value = useMemo(
    () => ({
      hasUnread,
      unreadMessageCount,
      notification,
      clearUnread,
      dismissNotification,
      setActiveChat,
      clearActiveChat,
      enterChatView,
      leaveChatView,
      reinitialize,
      applyAuthUnreadState,
      refreshUnreadFromServer,
      syncUnreadFromConversations,
    }),
    [
      hasUnread,
      unreadMessageCount,
      notification,
      clearUnread,
      dismissNotification,
      setActiveChat,
      clearActiveChat,
      enterChatView,
      leaveChatView,
      reinitialize,
      applyAuthUnreadState,
      refreshUnreadFromServer,
      syncUnreadFromConversations,
    ],
  );

  return <UnreadContext.Provider value={value}>{children}</UnreadContext.Provider>;
}

export function useUnread() {
  return useContext(UnreadContext);
}
