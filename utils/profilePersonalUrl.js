import { PROFILE_BY_PERSONAL_URL_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "./httpMiddleware";
import { normalizeUserProfileInfoResponse } from "./normalizeUserProfileInfoResponse";

export const PERSONAL_URL_MIN_LEN = 2;
export const PERSONAL_URL_MAX_LEN = 45;

/** Public web origin for shareable profile links. */
export const PUBLIC_WEB_ORIGIN = "https://smartlinks360.com";

/** Trim + lowercase vanity slug. Strips a mistaken leading `ec/` if present. */
export function normalizePersonalUrl(value) {
  let slug = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^\/+/, "");
  // Guard against contaminated values / relative URL bugs producing "ec/ec/slug".
  while (slug.startsWith("ec/")) {
    slug = slug.slice(3);
  }
  return slug;
}

/** Length 2–45 lowercase; letters, digits, hyphen, underscore only. */
export function isValidPersonalUrl(value) {
  const slug = normalizePersonalUrl(value);
  if (slug.length < PERSONAL_URL_MIN_LEN || slug.length > PERSONAL_URL_MAX_LEN) return false;
  return /^[a-z0-9_-]+$/.test(slug);
}

/** Path only: `/ec/lorbegoso1` */
export function buildPublicProfilePath(personalUrl) {
  const slug = normalizePersonalUrl(personalUrl);
  if (!slug) return "";
  return `/ec/${encodeURIComponent(slug)}`;
}

/** Absolute share URL: `https://smartlinks360.com/ec/lorbegoso1` */
export function buildPublicProfileUrl(personalUrl) {
  const path = buildPublicProfilePath(personalUrl);
  return path ? `${PUBLIC_WEB_ORIGIN}${path}` : "";
}

/**
 * SmartLinks360 profile_uids look like `110-000288` (digits-dash-digits).
 * Vanity slugs are lowercase letters/digits/hyphen/underscore without that shape.
 */
export function looksLikeProfileUid(value) {
  return /^\d{2,4}-\d+$/.test(String(value ?? "").trim());
}

/** Path only: `/scan/pmarathay` (prefer vanity) or `/scan/110-000288` (fallback). */
export function buildConnectScanPath(personalUrlOrUid) {
  const raw = String(personalUrlOrUid ?? "").trim();
  if (!raw) return "";
  if (looksLikeProfileUid(raw)) {
    return `/scan/${encodeURIComponent(raw)}`;
  }
  const slug = normalizePersonalUrl(raw);
  if (!slug || !isValidPersonalUrl(slug)) return "";
  return `/scan/${encodeURIComponent(slug)}`;
}

/** Absolute QR / share URL: `https://smartlinks360.com/scan/pmarathay` */
export function buildConnectScanUrl(personalUrlOrUid) {
  const path = buildConnectScanPath(personalUrlOrUid);
  return path ? `${PUBLIC_WEB_ORIGIN}${path}` : "";
}

/**
 * Prefer vanity slug for Connect QR links; fall back to profile_uid when unset.
 * @param {{ personalUrl?: string, profileUid?: string }} opts
 */
export function buildConnectScanUrlFromProfile({ personalUrl, profileUid } = {}) {
  const slug = normalizePersonalUrl(personalUrl);
  if (slug && isValidPersonalUrl(slug)) {
    return buildConnectScanUrl(slug);
  }
  const uid = String(profileUid ?? "").trim();
  return uid ? buildConnectScanUrl(uid) : "";
}

/**
 * GET /api/v1/userprofileinfo/ec/:profile_personal_url
 * Returns the same unwrapped profile payload as GET by profile_uid.
 */
export async function fetchProfileByPersonalUrl(personalUrl) {
  const slug = normalizePersonalUrl(personalUrl);
  if (!isValidPersonalUrl(slug)) {
    throw new Error("Invalid profile URL");
  }
  const response = await fetch(`${PROFILE_BY_PERSONAL_URL_ENDPOINT}/${encodeURIComponent(slug)}`);
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(json?.message || `Profile not found (${response.status})`);
  }
  const apiUser = normalizeUserProfileInfoResponse(json);
  const profileUid = String(
    apiUser?.personal_info?.profile_personal_uid || apiUser?.profile_uid || apiUser?.personal_info?.profile_uid || "",
  ).trim();
  if (!profileUid) {
    throw new Error("Profile not found");
  }
  return { apiUser, profileUid, personalUrl: slug, response };
}
