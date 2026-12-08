/**
 * Personal interests helpers for `profile_personal.profile_personal_interests`.
 * Stored shape: `{ items: string[] }`.
 */

/**
 * Normalize `profile_personal_interests` into a clean string[].
 * Accepts `{ items: [...] }`, a plain string array, or comma-separated string.
 */
export function normalizePersonalInterests(raw) {
  if (raw == null || raw === "") return [];
  let value = raw;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      value = JSON.parse(trimmed);
    } catch {
      return trimmed
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  let list = [];
  if (Array.isArray(value)) {
    list = value;
  } else if (value && typeof value === "object") {
    if (Array.isArray(value.items)) list = value.items;
    else if (Array.isArray(value.interests)) list = value.interests;
    else if (Array.isArray(value.tags)) list = value.tags;
  }
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    const label =
      typeof entry === "string"
        ? entry.trim()
        : String(entry?.label || entry?.name || entry?.title || "").trim();
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out;
}

/** Persist shape for `profile_personal_interests` (JSON object column). */
export function personalInterestsToPayload(interests) {
  return { items: normalizePersonalInterests(interests) };
}
