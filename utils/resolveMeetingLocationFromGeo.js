/**
 * Resolve current device location to { city, state } for Connect With Me
 * "Where you met" autofill (not used for Connection Details edit).
 */
import { Platform } from "react-native";
import * as Location from "expo-location";
import { reverseGeocodeLatLng } from "./googlePlaces";

const isWeb = Platform.OS === "web";

/** US state/territory full name → 2-letter postal abbreviation. */
const US_STATE_ABBREV = {
  alabama: "AL",
  alaska: "AK",
  arizona: "AZ",
  arkansas: "AR",
  california: "CA",
  colorado: "CO",
  connecticut: "CT",
  delaware: "DE",
  "district of columbia": "DC",
  florida: "FL",
  georgia: "GA",
  hawaii: "HI",
  idaho: "ID",
  illinois: "IL",
  indiana: "IN",
  iowa: "IA",
  kansas: "KS",
  kentucky: "KY",
  louisiana: "LA",
  maine: "ME",
  maryland: "MD",
  massachusetts: "MA",
  michigan: "MI",
  minnesota: "MN",
  mississippi: "MS",
  missouri: "MO",
  montana: "MT",
  nebraska: "NE",
  nevada: "NV",
  "new hampshire": "NH",
  "new jersey": "NJ",
  "new mexico": "NM",
  "new york": "NY",
  "north carolina": "NC",
  "north dakota": "ND",
  ohio: "OH",
  oklahoma: "OK",
  oregon: "OR",
  pennsylvania: "PA",
  "rhode island": "RI",
  "south carolina": "SC",
  "south dakota": "SD",
  tennessee: "TN",
  texas: "TX",
  utah: "UT",
  vermont: "VT",
  virginia: "VA",
  washington: "WA",
  "west virginia": "WV",
  wisconsin: "WI",
  wyoming: "WY",
  "american samoa": "AS",
  guam: "GU",
  "northern mariana islands": "MP",
  "puerto rico": "PR",
  "u.s. virgin islands": "VI",
  "united states virgin islands": "VI",
};

/**
 * Prefer 2-letter US postal codes (California → CA). Leaves unknown/non-US values as-is.
 * @param {string} raw
 * @returns {string}
 */
export function toStateAbbreviation(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  // Nominatim ISO3166-2-lvl4: "US-CA"
  const iso = s.match(/^US-([A-Za-z]{2})$/i);
  if (iso) return iso[1].toUpperCase();
  const mapped = US_STATE_ABBREV[s.toLowerCase()];
  return mapped || s;
}

/** OpenStreetMap Nominatim fallback when Google Geocoder is unavailable / blocked. */
async function reverseGeocodeNominatim(lat, lng) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        // Nominatim usage policy expects a identifying User-Agent; browsers set their own.
      },
    });
    if (!res.ok) return null;
    const json = await res.json();
    const addr = json?.address || {};
    const city = String(addr.city || addr.town || addr.village || addr.municipality || addr.county || "").trim();
    // Prefer ISO code (US-CA) when present; otherwise full state name (normalized later).
    const state = String(addr["ISO3166-2-lvl4"] || addr.state_code || addr.state || "").trim();
    if (!city && !state) return null;
    return { city, state };
  } catch (e) {
    console.warn("reverseGeocodeNominatim:", e?.message || e);
    return null;
  }
}

/** @returns {Promise<{ lat: number, lng: number } | null>} */
export async function getDeviceCoords() {
  if (isWeb) {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      console.warn("getDeviceCoords: geolocation unavailable");
      return null;
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        (err) => {
          console.warn("getDeviceCoords: geolocation error", err?.code, err?.message || err);
          resolve(null);
        },
        { enableHighAccuracy: false, maximumAge: 120000, timeout: 20000 },
      );
    });
  }

  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== "granted") {
    console.warn("getDeviceCoords: location permission not granted", status);
    return null;
  }
  const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { lat: loc.coords.latitude, lng: loc.coords.longitude };
}

async function reverseGeocodeExpo(lat, lng) {
  try {
    const places = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
    const p = places?.[0];
    if (!p) return null;
    const city = String(p.city || p.subregion || p.district || "").trim();
    // expo-location `region` is often the full name (California); toStateAbbreviation maps it.
    const state = String(p.region || "").trim();
    if (!city && !state) return null;
    return { city, state };
  } catch (_) {
    return null;
  }
}

/**
 * @returns {Promise<{ city: string, state: string } | null>}
 */
export async function resolveMeetingCityStateFromDevice() {
  try {
    const coords = await getDeviceCoords();
    if (!coords) return null;

    let result = await reverseGeocodeLatLng(coords.lat, coords.lng);
    if (!result?.city && !result?.state) {
      if (!isWeb) {
        result = await reverseGeocodeExpo(coords.lat, coords.lng);
      }
      if (!result?.city && !result?.state) {
        result = await reverseGeocodeNominatim(coords.lat, coords.lng);
      }
    }

    if (!result) return null;
    const city = String(result.city || "").trim();
    const state = toStateAbbreviation(result.state);
    if (!city && !state) return null;
    return { city, state };
  } catch (e) {
    console.warn("resolveMeetingCityStateFromDevice:", e?.message || e);
    return null;
  }
}
