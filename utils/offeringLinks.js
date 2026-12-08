import { Linking, Alert } from "react-native";

export const OFFERING_LINK_LABEL_MAX_LENGTH = 50;

/** Coerce one stored link (legacy plain URL string or { label, url }) into { label, url }. */
function toOfferingLink(entry) {
  if (entry && typeof entry === "object") {
    return { label: String(entry.label ?? ""), url: String(entry.url ?? "") };
  }
  return { label: "", url: String(entry ?? "") };
}

/** Parse the stored profile_expertise_links value (JSON array string, array, or legacy plain URL) into [{ label, url }]. */
export function parseOfferingLinks(raw) {
  if (Array.isArray(raw)) return raw.map(toOfferingLink);
  const str = String(raw ?? "").trim();
  if (!str) return [];
  try {
    const parsed = JSON.parse(str);
    if (Array.isArray(parsed)) return parsed.map(toOfferingLink);
  } catch {
    // not JSON — treat as a single URL
  }
  return [toOfferingLink(str)];
}

/** Serialize form links for the API — trimmed, entries without a URL dropped. Empty string clears the column. */
export function serializeOfferingLinks(links) {
  const cleaned = (Array.isArray(links) ? links : [])
    .map(toOfferingLink)
    .map((l) => ({ label: l.label.trim().slice(0, OFFERING_LINK_LABEL_MAX_LENGTH), url: l.url.trim() }))
    .filter((l) => l.url);
  return cleaned.length ? JSON.stringify(cleaned) : "";
}

/** Text shown for a link: its description when set, otherwise the URL itself. */
export function getOfferingLinkDisplayText(link) {
  const { label, url } = toOfferingLink(link);
  return label.trim() || url.trim();
}

export function normalizeOfferingLinkUrl(url) {
  const trimmed = String(url ?? "").trim();
  if (!trimmed) return "";
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function openOfferingLink(url) {
  const target = normalizeOfferingLinkUrl(url);
  if (!target) return;
  Linking.openURL(target).catch(() => Alert.alert("Error", "Could not open link."));
}
