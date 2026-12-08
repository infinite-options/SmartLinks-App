/** API public/visibility flags may be number 1, string "1", or boolean. */
export function isApiPublicFlag(value) {
  return value === 1 || value === "1" || value === true || value === "true";
}

/**
 * Profile section visibility for the viewer. Newer backends return `<field>_audience` (null = hidden)
 * and drop `<field>_is_public`; the production stage still returns the legacy flag.
 */
export function isProfileSectionPublic(personal, audienceKey, legacyKey) {
  if (personal && Object.prototype.hasOwnProperty.call(personal, audienceKey)) {
    return personal[audienceKey] != null;
  }
  return isApiPublicFlag(personal?.[legacyKey]);
}

/** Explicitly hidden / Display off. */
export function isApiExplicitlyPrivate(value) {
  return value === 0 || value === "0" || value === false || value === "false";
}

/**
 * Shared MiniCard photo (QR / Connect landing): show when a URL exists unless Display is explicitly off.
 * Treats null/undefined flags as public so OAuth-stored URLs still appear for scanners.
 */
export function isSharedProfileImagePublic(flag) {
  if (isApiExplicitlyPrivate(flag)) return false;
  return true;
}
