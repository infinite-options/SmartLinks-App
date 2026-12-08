import { Alert, Linking, Platform } from "react-native";
import { SKEDUL_BOOKING_ENDPOINT } from "../apiConfig";
import { fetchMiddleware } from "./httpMiddleware";

function showMessage(title, message) {
  if (Platform.OS === "web") {
    window.alert(message);
  } else {
    Alert.alert(title, message);
  }
}

/** `{ url, allowed, used, remaining }` for a purchased offering line; used/remaining may be null if Skedul is unreachable. */
export async function fetchSkedulBookingStatus(tiUid) {
  const response = await fetchMiddleware(`${SKEDUL_BOOKING_ENDPOINT}?ti_uid=${encodeURIComponent(tiUid)}`, { method: "GET" });
  const data = await response.json();
  if (!response.ok || !data?.result?.url) {
    throw new Error(data?.message || "Could not open Skedul");
  }
  return data.result;
}

/**
 * Open Skedul to book a time for a purchased offering line (ti_uid).
 * The backend returns a link with a signed booking token; Skedul allows as many
 * bookings as units purchased (minus returns/cancels).
 */
export async function openSkedulBooking(tiUid) {
  // Web: open the tab before the request, or the popup blocker eats window.open after the await.
  const webTab = Platform.OS === "web" && typeof window !== "undefined" ? window.open("", "_blank") : null;

  try {
    const result = await fetchSkedulBookingStatus(tiUid);
    if (result.remaining === 0) {
      if (webTab) webTab.close();
      showMessage("Skedul", `You've used all ${result.allowed} booking${result.allowed === 1 ? "" : "s"} for this purchase.`);
      return;
    }

    if (webTab) {
      webTab.location.href = result.url;
    } else {
      await Linking.openURL(result.url);
    }
  } catch (error) {
    console.log("openSkedulBooking error:", error);
    if (webTab) webTab.close();
    showMessage("Skedul", error?.message || "Could not open Skedul. Please try again.");
  }
}
