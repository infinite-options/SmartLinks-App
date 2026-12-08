import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import QRCode from "qrcode";
import { sanitizeText } from "./textSanitizer";
import { buildConnectScanUrlFromProfile } from "./profilePersonalUrl";

export const CONNECT_QR_WIDGET_NAME = "ConnectQr";
export const CONNECT_QR_WIDGET_SNAPSHOT_KEY = "connect_qr_widget_snapshot_v1";

/**
 * @typedef {{
 *   profileUid: string,
 *   displayName: string,
 *   firstName: string,
 *   photoUrl: string,
 *   qrUrl: string,
 *   qrSvg: string,
 *   qrImageUri: string,
 *   updatedAt: number,
 * }} ConnectQrWidgetSnapshot
 */

/** @deprecated Prefer buildConnectScanUrlFromProfile — kept for callers that only have a uid. */
export function buildConnectQrUrl(profileUid, personalUrl) {
  return buildConnectScanUrlFromProfile({ profileUid, personalUrl });
}

async function generateQrSvg(qrUrl) {
  const url = String(qrUrl || "").trim();
  if (!url) return "";
  try {
    return await QRCode.toString(url, {
      type: "svg",
      margin: 1,
      width: 400,
      color: { dark: "#000000", light: "#ffffff" },
    });
  } catch (e) {
    console.warn("connectQrWidget: QR SVG failed", e?.message || e);
    return "";
  }
}

/** PNG data URI for iOS WidgetKit Image (uiImage); Android keeps using SVG. */
async function generateQrPngDataUri(qrUrl) {
  const url = String(qrUrl || "").trim();
  if (!url) return "";
  try {
    return await QRCode.toDataURL(url, {
      type: "image/png",
      margin: 1,
      width: 400,
      color: { dark: "#000000", light: "#ffffff" },
    });
  } catch (e) {
    console.warn("connectQrWidget: QR PNG failed", e?.message || e);
    return "";
  }
}

/**
 * Build snapshot fields from a session-like object (getSessionProfile shape).
 * @param {object|null} session
 * @returns {Promise<ConnectQrWidgetSnapshot|null>}
 */
export async function buildConnectQrWidgetSnapshot(session) {
  const profileUid = String(session?.profileUid || session?.personalInfo?.profile_personal_uid || "").trim();
  if (!profileUid) return null;

  const p = session?.personalInfo || session?.rawProfile?.personal_info || {};
  const firstName = sanitizeText(p.profile_personal_first_name || "");
  const lastName = sanitizeText(p.profile_personal_last_name || "");
  const displayName = [firstName, lastName].filter(Boolean).join(" ").trim() || firstName;
  const rawPhoto = sanitizeText(p.profile_personal_image ? String(p.profile_personal_image) : "");
  // ImageWidget only accepts http(s) / data URIs for remote photos.
  const photoUrl = /^https?:\/\//i.test(rawPhoto) ? rawPhoto : "";
  const personalUrl = p.profile_personal_url || "";
  const qrUrl = buildConnectScanUrlFromProfile({ profileUid, personalUrl });
  const [qrSvg, qrImageUri] = await Promise.all([generateQrSvg(qrUrl), generateQrPngDataUri(qrUrl)]);
  // Android needs SVG; iOS needs PNG. Require the platform-relevant asset when possible.
  if (Platform.OS === "android" && !qrSvg) return null;
  if (Platform.OS === "ios" && !qrImageUri) return null;
  if (!qrSvg && !qrImageUri) return null;

  return {
    profileUid,
    displayName,
    firstName,
    photoUrl,
    qrUrl,
    qrSvg: qrSvg || "",
    qrImageUri: qrImageUri || "",
    updatedAt: Date.now(),
  };
}

export async function readConnectQrWidgetSnapshot() {
  try {
    const raw = await AsyncStorage.getItem(CONNECT_QR_WIDGET_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.profileUid) return null;
    if (Platform.OS === "ios") {
      if (!parsed?.qrImageUri) return null;
    } else if (!parsed?.qrSvg) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function writeSnapshot(snapshot) {
  if (!snapshot) {
    await AsyncStorage.removeItem(CONNECT_QR_WIDGET_SNAPSHOT_KEY);
    return;
  }
  await AsyncStorage.setItem(CONNECT_QR_WIDGET_SNAPSHOT_KEY, JSON.stringify(snapshot));
}

async function requestAndroidWidgetRedraw() {
  if (Platform.OS !== "android") return;
  try {
    const { requestWidgetUpdate } = require("react-native-android-widget");
    const { renderConnectQrWidget } = require("../widgets/ConnectQrWidget");
    await requestWidgetUpdate({
      widgetName: CONNECT_QR_WIDGET_NAME,
      renderWidget: async (widgetInfo) => {
        const snapshot = await readConnectQrWidgetSnapshot();
        return renderConnectQrWidget(widgetInfo, snapshot);
      },
    });
  } catch (e) {
    console.warn("connectQrWidget: requestWidgetUpdate failed", e?.message || e);
  }
}

async function requestIosWidgetRedraw(snapshot) {
  if (Platform.OS !== "ios") return;
  try {
    const ConnectQrWidget = require("../widgets/ios/ConnectQrWidget").default;
    ConnectQrWidget.updateSnapshot({
      firstName: snapshot?.firstName || "",
      qrImageUri: snapshot?.qrImageUri || "",
      hasQr: Boolean(snapshot?.qrImageUri),
    });
  } catch (e) {
    console.warn("connectQrWidget: iOS updateSnapshot failed", e?.message || e);
  }
}

/**
 * Persist Connect QR widget data from the logged-in session and refresh home-screen widgets.
 * Safe to call on any platform (no-ops redraw off Android/iOS widget platforms).
 */
export async function syncConnectQrWidgetFromSession(session) {
  try {
    const snapshot = await buildConnectQrWidgetSnapshot(session);
    if (!snapshot) {
      await writeSnapshot(null);
      await requestAndroidWidgetRedraw();
      await requestIosWidgetRedraw(null);
      return null;
    }
    await writeSnapshot(snapshot);
    await requestAndroidWidgetRedraw();
    await requestIosWidgetRedraw(snapshot);
    return snapshot;
  } catch (e) {
    console.warn("connectQrWidget: sync failed", e?.message || e);
    return null;
  }
}

/** Clear widget snapshot (logout) and show the logged-out placeholder on Android/iOS. */
export async function clearConnectQrWidgetSnapshot() {
  try {
    await writeSnapshot(null);
    await requestAndroidWidgetRedraw();
    await requestIosWidgetRedraw(null);
  } catch (e) {
    console.warn("connectQrWidget: clear failed", e?.message || e);
  }
}
