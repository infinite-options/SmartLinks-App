import { Alert, Linking, Platform } from "react-native";
import { SKEDUL_LAUNCH_ENDPOINT } from "../apiConfig";
import { fetchMiddleware } from "./httpMiddleware";

/**
 * Open Skedul signed in as the current SmartLinks 360 user.
 * GET /api/v1/skedul/launch (Bearer) → { result: { url } } with a short-lived sign-in token.
 */
export async function openSkedul() {
  // Web: open the tab before the request, or the popup blocker eats window.open after the await.
  const webTab = Platform.OS === "web" && typeof window !== "undefined" ? window.open("", "_blank") : null;

  try {
    const response = await fetchMiddleware(SKEDUL_LAUNCH_ENDPOINT, { method: "GET" });
    const data = await response.json();
    const url = data?.result?.url;
    if (!response.ok || !url) {
      throw new Error(data?.message || "Could not open Skedul");
    }

    if (webTab) {
      webTab.location.href = url;
    } else {
      await Linking.openURL(url);
    }
  } catch (error) {
    console.log("openSkedul error:", error);
    if (webTab) webTab.close();
    const message = error?.message || "Could not open Skedul. Please try again.";
    if (Platform.OS === "web") {
      window.alert(message);
    } else {
      Alert.alert("Skedul", message);
    }
  }
}
