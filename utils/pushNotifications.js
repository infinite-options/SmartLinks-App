import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import Constants from "expo-constants";
import { StackActions } from "@react-navigation/native";
import { PUSH_TOKEN_ENDPOINT } from "../apiConfig";
import { fetchMiddleware } from "./httpMiddleware";

const isNative = Platform.OS === "android" || Platform.OS === "ios";

/** Last token successfully sent to the backend, as `${userUid}|${token}` — skips redundant POSTs. */
const REGISTERED_KEY = "push_token_registered";
/** Latest Expo token for this device (kept so logout can delete it even if it can't be re-fetched). */
const TOKEN_KEY = "push_token_current";

/** Conversation open in ChatScreen — its pushes are silenced while the app is in the foreground. */
let activePushConversationUid = null;

export function setActivePushConversation(convUid) {
  activePushConversationUid = convUid ? String(convUid) : null;
}

if (isNative) {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification?.request?.content?.data || {};
      const convUid = String(data.conversation_uid || data.params?.conversation_uid || "");
      const isOpenChat = Boolean(activePushConversationUid) && convUid === activePushConversationUid;
      return {
        shouldShowBanner: !isOpenChat,
        shouldShowList: !isOpenChat,
        shouldPlaySound: !isOpenChat,
        shouldSetBadge: false,
      };
    },
  });
}

/** Ask for permission and return this device's Expo push token, or null if unavailable/denied. */
export async function registerForPush() {
  if (!isNative || !Device.isDevice) return null;
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "default",
        importance: Notifications.AndroidImportance.MAX,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") {
      ({ status } = await Notifications.requestPermissionsAsync());
    }
    if (status !== "granted") return null;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return data || null;
  } catch (e) {
    console.warn("registerForPush failed", e?.message || e);
    return null;
  }
}

let inFlight = null;

/**
 * Bind this device's push token to the logged-in user. Safe to call repeatedly
 * (login, token refresh, app launch); no-ops when nothing changed.
 */
export function registerPushTokenWithBackend() {
  if (!isNative) return Promise.resolve(false);
  if (!inFlight) {
    inFlight = doRegister().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function doRegister() {
  try {
    const userUid = String((await AsyncStorage.getItem("user_uid")) || "").trim();
    if (!userUid) return false;
    const token = await registerForPush();
    if (!token) return false;
    await AsyncStorage.setItem(TOKEN_KEY, token);

    const marker = `${userUid}|${token}`;
    if ((await AsyncStorage.getItem(REGISTERED_KEY)) === marker) return true;

    const res = await fetchMiddleware(PUSH_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expo_push_token: token, platform: Platform.OS }),
    });
    if (!res.ok) return false;
    await AsyncStorage.setItem(REGISTERED_KEY, marker);
    return true;
  } catch (e) {
    console.warn("registerPushTokenWithBackend failed", e?.message || e);
    return false;
  }
}

/** Best-effort: tell the backend to drop this device's token. Call BEFORE clearing auth tokens. */
export async function unregisterPushTokenFromBackend() {
  if (!isNative) return;
  try {
    const token = await AsyncStorage.getItem(TOKEN_KEY);
    await AsyncStorage.multiRemove([REGISTERED_KEY, TOKEN_KEY]);
    if (!token) return;
    await fetchMiddleware(PUSH_TOKEN_ENDPOINT, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expo_push_token: token }),
    });
    await Notifications.dismissAllNotificationsAsync();
    await Notifications.setBadgeCountAsync(0);
  } catch (e) {
    console.warn("unregisterPushTokenFromBackend failed", e?.message || e);
  }
}

/**
 * Route a tapped notification. Backend sends `data: { screen, params }`; for messages:
 * `{ type: "message", screen: "Chat", conversation_uid, params: { conversation_uid, other_uid, other_name, other_image } }`.
 */
function handleNotificationTap(response, navigationRef) {
  const data = response?.notification?.request?.content?.data || {};
  const nav = navigationRef?.current;
  if (!nav || !data.screen) return;
  try {
    const params = data.params || {};
    if (data.screen === "Chat") {
      // push (not navigate) so a fresh ChatScreen mounts for the tapped conversation.
      nav.dispatch(StackActions.push("Chat", params));
    } else {
      nav.navigate(data.screen, params);
    }
  } catch (e) {
    console.warn("push tap navigation failed", e?.message || e);
  }
}

/** Subscribe to notification taps (incl. cold start). Returns an unsubscribe function. */
export function subscribeToNotificationTaps(navigationRef) {
  if (!isNative) return () => {};
  const sub = Notifications.addNotificationResponseReceivedListener((r) => handleNotificationTap(r, navigationRef));
  Notifications.getLastNotificationResponseAsync()
    .then((r) => r && handleNotificationTap(r, navigationRef))
    .catch(() => {});
  return () => sub.remove();
}
