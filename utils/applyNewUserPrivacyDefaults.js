import AsyncStorage from "@react-native-async-storage/async-storage";
import { USER_PROFILE_INFO_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "./httpMiddleware";
import { DEFAULT_NEARBY_SETTINGS, persistNearbySettings } from "./nearbySettings";
import { startLiveLocationSharing } from "./liveLocationSharing";
import { refreshSessionProfileFromNetwork } from "./sessionProfile";
import { appendDefaultVisibleEveryoneAudienceFields } from "./profileAudience";

/** Message Privacy defaults for a brand-new account. */
export const NEW_USER_MESSAGES_DEFAULTS = {
  receiveFrom: "everyone",
  receiveFromTypes: "professional,personal",
  off: false,
  allowTransaction: true,
};

/** Append Message Privacy Everyone fields onto a profile create/update FormData. */
export function appendNewUserMessagesPrivacyFields(formData) {
  if (!formData) return;
  formData.append("profile_personal_messages_receive_from", NEW_USER_MESSAGES_DEFAULTS.receiveFrom);
  formData.append("profile_personal_messages_receive_types", NEW_USER_MESSAGES_DEFAULTS.receiveFromTypes);
  formData.append("profile_personal_messages_off", NEW_USER_MESSAGES_DEFAULTS.off ? "1" : "0");
  formData.append("profile_personal_messages_allow_transaction", NEW_USER_MESSAGES_DEFAULTS.allowTransaction ? "1" : "0");
}

/**
 * Profile display defaults for a brand-new account:
 * Phone, Tagline, Bio, Offering section, Seeking section → Visible:Everyone.
 */
export function appendNewUserProfileVisibilityDefaults(formData) {
  appendDefaultVisibleEveryoneAudienceFields(formData);
}

/**
 * Apply new-user privacy defaults after signup:
 * - Message Privacy → Everyone
 * - Phone / Tagline / Bio / Offering / Seeking audience → Visible:Everyone
 * - Location Privacy (share) → Everyone
 * - Receive Notifications From → Everyone
 * - Start live location sharing for the standard 1-hour window (best-effort; may need GPS permission)
 *
 * @param {string} [profileUidOptional]
 * @param {{ coords?: { lat: number, lng: number } | null }} [options] — optional pre-fetched GPS (preserves web user-gesture)
 * Never throws — signup navigation must not depend on this.
 */
export async function applyNewUserPrivacyDefaults(profileUidOptional, { coords = null } = {}) {
  const uid = String(profileUidOptional || (await AsyncStorage.getItem("profile_uid")) || "").trim();
  if (!uid) {
    return { messages: false, nearby: false, liveShare: false };
  }

  let messagesOk = false;
  let nearbyOk = false;
  let liveShareOk = false;

  try {
    const formData = new FormData();
    formData.append("profile_uid", uid);
    appendNewUserMessagesPrivacyFields(formData);
    appendNewUserProfileVisibilityDefaults(formData);
    const res = await fetch(`${USER_PROFILE_INFO_ENDPOINT}?profile_uid=${encodeURIComponent(uid)}`, {
      method: "PUT",
      body: formData,
    });
    messagesOk = res.ok;
    if (!messagesOk) {
      console.warn("applyNewUserPrivacyDefaults: messages PUT failed", res.status);
    } else {
      try {
        await refreshSessionProfileFromNetwork(uid);
      } catch (_) {
        /* optional cache refresh */
      }
    }
  } catch (e) {
    console.warn("applyNewUserPrivacyDefaults: messages failed", e?.message || e);
  }

  try {
    await persistNearbySettings({ ...DEFAULT_NEARBY_SETTINGS });
    nearbyOk = true;
  } catch (e) {
    console.warn("applyNewUserPrivacyDefaults: nearby settings failed", e?.message || e);
  }

  try {
    // Quiet: don't interrupt signup with location alerts if permission is denied.
    liveShareOk = Boolean(await startLiveLocationSharing({ quiet: true, coords }));
  } catch (e) {
    console.warn("applyNewUserPrivacyDefaults: live share failed", e?.message || e);
  }

  return { messages: messagesOk, nearby: nearbyOk, liveShare: liveShareOk };
}
