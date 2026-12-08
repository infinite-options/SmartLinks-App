/**
 * Circle relationship types — mirrors SmartLinks360-Backend/relationship_types.py.
 *
 * circles.circle_relationship stores one of six "<group>_<subtype>" values. Privacy /
 * visibility filters (nearby, messages, profile audience circles) work on the two groups
 * "professional" and "personal". Legacy values (friend / colleague / family and their
 * plural filter keys) are still recognized and mapped onto the matching group.
 */

export const RELATIONSHIP_GROUPS = [
  {
    key: "professional",
    label: "Professional",
    options: [
      { value: "professional_just_met", label: "Professional: Just Met", shortLabel: "Just Met" },
      { value: "professional_colleague", label: "Professional: Colleague", shortLabel: "Colleague" },
      { value: "professional_referral", label: "Professional: Referral", shortLabel: "Referral" },
    ],
  },
  {
    key: "personal",
    label: "Personal",
    options: [
      { value: "personal_just_met", label: "Personal: Just Met", shortLabel: "Just Met" },
      { value: "personal_friend", label: "Personal: Friend", shortLabel: "Friend" },
      { value: "personal_family", label: "Personal: Family", shortLabel: "Family" },
    ],
  },
];

/** Flat list of the six options, in display order. */
export const RELATIONSHIP_OPTIONS = RELATIONSHIP_GROUPS.flatMap((g) => g.options);

export const RELATIONSHIP_VALUES = RELATIONSHIP_OPTIONS.map((o) => o.value);

/** Group keys used by privacy / visibility filters. */
export const CIRCLE_GROUP_KEYS = RELATIONSHIP_GROUPS.map((g) => g.key);

/** [{ key: "professional", label: "Professional" }, { key: "personal", label: "Personal" }] */
export const CIRCLE_GROUP_OPTIONS = RELATIONSHIP_GROUPS.map(({ key, label }) => ({ key, label }));

export const DEFAULT_RELATIONSHIP = "professional_just_met";

const LEGACY_TO_VALUE = {
  friend: "personal_friend",
  family: "personal_family",
  colleague: "professional_colleague",
};

const LEGACY_TO_GROUP = {
  friend: "personal",
  friends: "personal",
  family: "personal",
  colleague: "professional",
  colleagues: "professional",
};

/** Stored value (new or legacy) -> one of the six values, or null. */
export function normalizeRelationship(value) {
  const v = String(value ?? "").trim().toLowerCase();
  if (!v) return null;
  if (RELATIONSHIP_VALUES.includes(v)) return v;
  return LEGACY_TO_VALUE[v] || null;
}

/** Relationship value or filter token -> "professional" | "personal" | null. */
export function relationshipGroup(value) {
  const v = String(value ?? "").trim().toLowerCase();
  if (!v) return null;
  if (CIRCLE_GROUP_KEYS.includes(v)) return v;
  const normalized = normalizeRelationship(v);
  if (normalized) return normalized.split("_")[0];
  return LEGACY_TO_GROUP[v] || null;
}

/** Array or CSV of filter tokens -> unique group keys in display order. */
export function normalizeCircleGroups(tokens) {
  const list = Array.isArray(tokens) ? tokens : String(tokens ?? "").split(",");
  const found = new Set(list.map(relationshipGroup).filter(Boolean));
  return CIRCLE_GROUP_KEYS.filter((k) => found.has(k));
}

/** "Professional: Just Met" etc.; unknown non-empty values are shown capitalized; empty -> null. */
export function relationshipLabel(value) {
  const normalized = normalizeRelationship(value);
  if (normalized) return RELATIONSHIP_OPTIONS.find((o) => o.value === normalized).label;
  const text = String(value ?? "").trim();
  if (!text || text.toLowerCase() === "none") return null;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function circleGroupLabel(key) {
  return RELATIONSHIP_GROUPS.find((g) => g.key === key)?.label || null;
}
