/**
 * Profile personal privacy: `*_audience` is the source of truth.
 * Do not read `profile_personal_*_is_public` for display gating on full profile payloads.
 *
 * Audience: null → Only Me (hidden); { degree, circles } → visible to someone.
 *
 * Circles / network list APIs may still omit `*_audience` and only send legacy
 * `profile_personal_image_is_public` — use `resolvePersonalImageIsPublic` there.
 */

import { isApiPublicFlag } from "./apiPublicFlag";

export const EVERYONE_AUDIENCE = { degree: "all", circles: [] };

/** Legacy image visibility flag still returned by some list/network endpoints. */
export const PERSONAL_IMAGE_IS_PUBLIC_KEY = "profile_personal_image_is_public";

export const PERSONAL_AUDIENCE_KEYS = {
  email: "profile_personal_email_audience",
  phone: "profile_personal_phone_number_audience",
  city: "profile_personal_city_audience",
  state: "profile_personal_state_audience",
  tagLine: "profile_personal_tag_line_audience",
  shortBio: "profile_personal_short_bio_audience",
  image: "profile_personal_image_audience",
  resume: "profile_personal_resume_audience",
  experience: "profile_personal_experience_audience",
  education: "profile_personal_education_audience",
  expertise: "profile_personal_expertise_audience",
  wishes: "profile_personal_wishes_audience",
  business: "profile_personal_business_audience",
  social: "profile_personal_social_audience",
  giftRegistry: "profile_personal_gift_registry_audience",
};

/**
 * Fields / sections that default to Visible:Everyone when the user has never set audience
 * (signup + Edit Profile empty defaults). Explicit Only Me (null audience) still wins.
 */
export const DEFAULT_VISIBLE_EVERYONE_AUDIENCE_KEYS = [
  PERSONAL_AUDIENCE_KEYS.phone,
  PERSONAL_AUDIENCE_KEYS.tagLine,
  PERSONAL_AUDIENCE_KEYS.shortBio,
  PERSONAL_AUDIENCE_KEYS.expertise,
  PERSONAL_AUDIENCE_KEYS.wishes,
];

/** Append Visible:Everyone audience fields for signup / new-user defaults. */
export function appendDefaultVisibleEveryoneAudienceFields(formData) {
  if (!formData) return;
  for (const key of DEFAULT_VISIBLE_EVERYONE_AUDIENCE_KEYS) {
    formData.append(key, audienceJsonForForm(EVERYONE_AUDIENCE));
  }
}

/** True when audience means visible to someone (not Only Me). */
export function isAudienceVisible(audience) {
  if (audience == null || audience === "" || audience === "null") return false;
  let parsed = audience;
  if (typeof audience === "string") {
    try {
      parsed = JSON.parse(audience);
    } catch {
      return false;
    }
  }
  if (parsed == null) return false;
  if (typeof parsed !== "object" || Array.isArray(parsed)) return false;
  return true;
}

function pickAudienceSource(source) {
  if (!source || typeof source !== "object") return {};
  if (source.personal_info && typeof source.personal_info === "object") {
    return { ...source, ...source.personal_info };
  }
  return source;
}

/** True when `source` has the audience key and it is not Only Me. */
export function isPersonalAudienceFieldVisible(source, audienceKey) {
  const p = pickAudienceSource(source);
  if (!audienceKey || !Object.prototype.hasOwnProperty.call(p, audienceKey)) return false;
  return isAudienceVisible(p[audienceKey]);
}

/**
 * Resolve a display flag: audience on the object wins; otherwise an already-mapped
 * boolean/1/"1" prop (from a caller that derived audience). Never reads *_is_public.
 */
export function resolvePersonalDisplayFlag(explicitProp, source, audienceKey) {
  const p = pickAudienceSource(source);
  if (audienceKey && Object.prototype.hasOwnProperty.call(p, audienceKey)) {
    return isAudienceVisible(p[audienceKey]);
  }
  if (explicitProp !== undefined && explicitProp !== null) {
    return explicitProp === true || explicitProp === 1 || explicitProp === "1" || explicitProp === "true";
  }
  return false;
}

/** City/state: visible if either audience is not Only Me. */
export function isPersonalLocationAudienceVisible(source) {
  const p = pickAudienceSource(source);
  const hasCity = Object.prototype.hasOwnProperty.call(p, PERSONAL_AUDIENCE_KEYS.city);
  const hasState = Object.prototype.hasOwnProperty.call(p, PERSONAL_AUDIENCE_KEYS.state);
  if (hasCity || hasState) {
    return (
      (hasCity && isAudienceVisible(p[PERSONAL_AUDIENCE_KEYS.city])) ||
      (hasState && isAudienceVisible(p[PERSONAL_AUDIENCE_KEYS.state]))
    );
  }
  return false;
}

/** Location display flag: audience on city/state wins; else flattened prop. */
export function resolveLocationDisplayFlag(explicitProp, source) {
  const p = pickAudienceSource(source);
  const hasCity = Object.prototype.hasOwnProperty.call(p, PERSONAL_AUDIENCE_KEYS.city);
  const hasState = Object.prototype.hasOwnProperty.call(p, PERSONAL_AUDIENCE_KEYS.state);
  if (hasCity || hasState) {
    return isPersonalLocationAudienceVisible(p);
  }
  if (explicitProp !== undefined && explicitProp !== null) {
    return explicitProp === true || explicitProp === 1 || explicitProp === "1" || explicitProp === "true";
  }
  return false;
}

/**
 * Flattened MiniCard-style flags derived only from `*_audience`.
 * Location uses city/state audiences (no location_audience column).
 */
export function getPersonalDisplayFlags(source) {
  const p = pickAudienceSource(source);
  return {
    emailIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.email),
    phoneIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.phone),
    tagLineIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.tagLine),
    imageIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.image),
    locationIsPublic: isPersonalLocationAudienceVisible(p),
    shortBioIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.shortBio),
    /** True when resume audience is visible to the current viewer (owner always sees own). */
    resumeIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.resume),
    experienceIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.experience),
    educationIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.education),
    expertiseIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.expertise),
    wishesIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.wishes),
    businessIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.business),
    socialLinksIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.social),
    giftRegistryIsPublic: isPersonalAudienceFieldVisible(p, PERSONAL_AUDIENCE_KEYS.giftRegistry),
  };
}

/**
 * Image visibility for Connect Circles/Connections nodes (and similar list payloads).
 * Prefer `profile_personal_image_audience` when present; otherwise fall back to legacy
 * `profile_personal_image_is_public`. Missing both → private (do not infer from URL alone —
 * Circles has historically returned private image URLs).
 */
export function resolvePersonalImageIsPublic(source) {
  const p = pickAudienceSource(source);
  if (Object.prototype.hasOwnProperty.call(p, PERSONAL_AUDIENCE_KEYS.image)) {
    return isAudienceVisible(p[PERSONAL_AUDIENCE_KEYS.image]);
  }
  if (Object.prototype.hasOwnProperty.call(p, PERSONAL_IMAGE_IS_PUBLIC_KEY)) {
    return isApiPublicFlag(p[PERSONAL_IMAGE_IS_PUBLIC_KEY]);
  }
  return false;
}

/** FormData / JSON body value for an audience field. */
export function audienceJsonForForm(audience) {
  return JSON.stringify(audience == null ? null : audience);
}
