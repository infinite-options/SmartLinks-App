import AsyncStorage from "@react-native-async-storage/async-storage";
import { API_STAGE } from "../apiConfig";
import { verifyEncryptionRoundTrip } from "./encryption";

export const PRIVACY_MODE_KEY = "privacy_mode";

/**
 * Encrypt Data (Admin Settings toggle; non-admins forced on):
 * - On: request bodies wrapped as { encrypted_data }; X-Privacy-Mode: true; BE returns ciphertext
 *   (FE decrypts for UI). Network tab shows encrypted_data.
 * - Off: plaintext request bodies; FE sends Postman-Secret so BE returns plaintext JSON
 *   (readable in Network). UI works either way.
 * - AsyncStorage is NEVER encrypted by this flag.
 * - Legacy Google / Apple / email hosts (mrle52rri4 …) are outside API_BASE_URL — unchanged.
 */

let _enabled = true;

export function isPrivacyModeEnabled() {
  return _enabled;
}

export async function loadPrivacyMode() {
  try {
    const stored = await AsyncStorage.getItem(PRIVACY_MODE_KEY);
    if (stored === null) {
      _enabled = true;
      // Persist as a plain string so a later read never depends on transport encryption.
      await AsyncStorage.setItem(PRIVACY_MODE_KEY, "true");
    } else {
      _enabled = stored === "true";
    }
  } catch (_) {
    _enabled = true;
  }

  // Always self-check: store builds previously shipped without EXPO_PUBLIC_ENCRYPTION_KEY.
  try {
    const check = verifyEncryptionRoundTrip();
    if (!check.ok) {
      console.warn("[privacyMode] encryption self-check failed:", check.message);
    } else if (typeof __DEV__ !== "undefined" && __DEV__) {
      console.log("[privacyMode] encryption self-check:", check.message);
    }
    if (API_STAGE === "production" && !check.keyConfigured) {
      console.error(
        "[privacyMode] EXPO_PUBLIC_ENCRYPTION_KEY is empty while API_STAGE=production. " +
          "Encrypted API responses will fail to decrypt. Set EXPO_PUBLIC_ENCRYPTION_KEY in the local .env, or in the EAS production environment for a store build, and rebuild.",
      );
    }
  } catch (e) {
    console.warn("[privacyMode] encryption self-check error:", e?.message || e);
  }

  return _enabled;
}

export async function setPrivacyMode(enabled) {
  _enabled = Boolean(enabled);
  try {
    await AsyncStorage.setItem(PRIVACY_MODE_KEY, String(_enabled));
  } catch (_) {}
}
