/**
 * Offering / Seeking in Search:
 * - Section = Visible / Hidden toggle (profile_*_audience null = Hidden).
 * - Item = audience (everyone / degrees / circles) — viewer must match.
 *
 * Missing section audience does not hide a listing (item audience decides).
 * Explicit section Hidden still hides everything in that section.
 */
import { isApiPublicFlag } from "./apiPublicFlag";
import { isAudienceVisible, PERSONAL_AUDIENCE_KEYS } from "./profileAudience";
import { parseVisibilityValue, resolveVisibilityLevel } from "../components/ConnectionVisibilityPicker";
import { relationshipGroup } from "./relationshipTypes";
import { normalizeCircleTokens } from "../components/ConnectionVisibilityPicker";

function pickAudienceSource(source) {
  if (!source || typeof source !== "object") return {};
  if (source.personal_info && typeof source.personal_info === "object") {
    return { ...source, ...source.personal_info };
  }
  return source;
}

/** Viewer's circle relationship -> "professional" | "personal" | "". */
function normalizeCircleRelationship(value) {
  return relationshipGroup(value) || "";
}

/**
 * Section Visible/Hidden toggle.
 * @returns {boolean} false only when the section is explicitly Hidden; true if Visible or unset.
 */
export function isSearchSectionToggleVisible(item, audienceKey, flattenedFlagName) {
  const p = pickAudienceSource(item);
  if (flattenedFlagName && Object.prototype.hasOwnProperty.call(p, flattenedFlagName)) {
    // Explicit false/0 from a mapped flag means Hidden.
    if (p[flattenedFlagName] === false || p[flattenedFlagName] === 0 || p[flattenedFlagName] === "0") return false;
    if (isApiPublicFlag(p[flattenedFlagName])) return true;
  }
  if (audienceKey && Object.prototype.hasOwnProperty.call(p, audienceKey)) {
    return isAudienceVisible(p[audienceKey]);
  }
  // Unset section toggle → do not block; item audience is the filter.
  return true;
}

export function isSearchOfferingSectionVisible(item) {
  return isSearchSectionToggleVisible(item, PERSONAL_AUDIENCE_KEYS.expertise, "expertiseIsPublic");
}

export function isSearchSeekingSectionVisible(item) {
  return isSearchSectionToggleVisible(item, PERSONAL_AUDIENCE_KEYS.wishes, "wishesIsPublic");
}

/** True when the item is not Only Me (legacy is_public / visibility). */
export function isSearchOfferingItemNotOnlyMe(item) {
  const p = pickAudienceSource(item);
  const visibility = resolveVisibilityLevel(
    p,
    "profile_expertise_visibility",
    "profile_expertise_is_public",
    "profile_expertise_visibility_circles",
    "profile_expertise_visibility_degrees",
  );
  if (parseVisibilityValue(visibility).level === "only_me") return false;
  if (Object.prototype.hasOwnProperty.call(p, "profile_expertise_is_public") || Object.prototype.hasOwnProperty.call(p, "isPublic")) {
    return isApiPublicFlag(p.profile_expertise_is_public) || isApiPublicFlag(p.isPublic);
  }
  // Visibility string present and not only_me.
  return visibility !== "only_me";
}

export function isSearchSeekingItemNotOnlyMe(item) {
  const p = pickAudienceSource(item);
  const visibility = resolveVisibilityLevel(
    p,
    "profile_wish_visibility",
    "profile_wish_is_public",
    "profile_wish_visibility_circles",
    "profile_wish_visibility_degrees",
  );
  if (parseVisibilityValue(visibility).level === "only_me") return false;
  if (Object.prototype.hasOwnProperty.call(p, "profile_wish_is_public") || Object.prototype.hasOwnProperty.call(p, "isPublic")) {
    return isApiPublicFlag(p.profile_wish_is_public) || isApiPublicFlag(p.isPublic);
  }
  return visibility !== "only_me";
}

/**
 * Does the viewer satisfy this item's audience (degrees / circles)?
 * @param {object} item — raw or mapped listing (visibility fields on item or nested *Data)
 * @param {{ connectionDegree?: number|null, circleRelationship?: string|null }} viewer
 * @param {"expertise"|"wish"} kind
 */
export function viewerMeetsItemAudience(item, viewer, kind) {
  const p = pickAudienceSource(item);
  const nested = kind === "expertise" ? item?.expertiseData : item?.wishData;
  const source = nested && typeof nested === "object" ? { ...p, ...pickAudienceSource(nested) } : p;

  const visibilityKey = kind === "expertise" ? "profile_expertise_visibility" : "profile_wish_visibility";
  const isPublicKey = kind === "expertise" ? "profile_expertise_is_public" : "profile_wish_is_public";
  const circlesKey = kind === "expertise" ? "profile_expertise_visibility_circles" : "profile_wish_visibility_circles";
  const degreesKey = kind === "expertise" ? "profile_expertise_visibility_degrees" : "profile_wish_visibility_degrees";

  const visibility =
    source.visibility ||
    resolveVisibilityLevel(source, visibilityKey, isPublicKey, circlesKey, degreesKey);
  const { level, degrees, circleTypes } = parseVisibilityValue(visibility);

  if (level === "only_me") return false;
  if (Object.prototype.hasOwnProperty.call(source, isPublicKey) || Object.prototype.hasOwnProperty.call(source, "isPublic")) {
    if (!isApiPublicFlag(source[isPublicKey]) && !isApiPublicFlag(source.isPublic)) return false;
  }

  // Everyone (no degree / circle restriction).
  if (level === "everyone") return true;

  if (degrees.length > 0) {
    const deg = viewer?.connectionDegree != null && viewer.connectionDegree !== "" ? Number(viewer.connectionDegree) : null;
    if (deg == null || !Number.isFinite(deg) || !degrees.includes(deg)) return false;
  }

  if (circleTypes.length > 0) {
    // Post allows a group ("professional") and/or exact types ("professional_colleague").
    const raw = viewer?.circleRelationship;
    const viewerType = normalizeCircleTokens([raw])[0] || null; // e.g. "professional_colleague"
    const viewerGroup = relationshipGroup(raw); // "professional" | "personal"
    if (!viewerType && !viewerGroup) return false;
    const allowed = normalizeCircleTokens(circleTypes);
    if (!allowed.some((t) => t === viewerType || t === viewerGroup)) return false;
  }

  return true;
}

function viewerContextFromItem(item) {
  return {
    connectionDegree: item?.owner_connection_degree ?? item?.connection_degree ?? null,
    circleRelationship:
      item?.owner_circle_relationship ??
      item?.circle_relationship ??
      item?.profileData?.circle_relationship ??
      item?.profileData?.relationship ??
      null,
  };
}

/** Section Visible + item audience matches the viewer. */
export function isSearchOfferingListingVisibleToViewer(item, viewer = viewerContextFromItem(item)) {
  if (!isSearchOfferingSectionVisible(item)) return false;
  return viewerMeetsItemAudience(item, viewer, "expertise");
}

export function isSearchSeekingListingVisibleToViewer(item, viewer = viewerContextFromItem(item)) {
  if (!isSearchSeekingSectionVisible(item)) return false;
  return viewerMeetsItemAudience(item, viewer, "wish");
}

/** @deprecated Prefer isSearchOfferingListingVisibleToViewer — kept for early qty/moderation filters. */
export function isSearchOfferingListingVisible(item) {
  return isSearchOfferingSectionVisible(item) && isSearchOfferingItemNotOnlyMe(item);
}

/** @deprecated Prefer isSearchSeekingListingVisibleToViewer */
export function isSearchSeekingListingVisible(item) {
  return isSearchSeekingSectionVisible(item) && isSearchSeekingItemNotOnlyMe(item);
}

/** Drop Offering/Seeking rows the viewer is not allowed to see (call after degree/circle enrich). */
export function filterSearchListingsForViewer(items) {
  return (items || []).filter((item) => {
    if (item?.itemType === "expertise") return isSearchOfferingListingVisibleToViewer(item);
    if (item?.itemType === "seeking") return isSearchSeekingListingVisibleToViewer(item);
    return true;
  });
}
