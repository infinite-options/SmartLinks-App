//components/MiniCard.js — canonical business-card layout for people (and businesses).
import React from "react";
import { View, Text, Image, StyleSheet, Platform, Linking, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useDarkMode } from "../contexts/DarkModeContext";
import { sanitizeText, isSafeForConditional } from "../utils/textSanitizer";
import { DELETED_USER_LABEL, isProfileDeleted } from "../utils/deletedProfile";
import PhoneVerifiedBadge, { resolvePhoneVerified } from "./PhoneVerifiedBadge";
import { resolvePersonalDisplayFlag, resolveLocationDisplayFlag, PERSONAL_AUDIENCE_KEYS } from "../utils/profileAudience";
import { formatUsPhoneDisplay } from "../utils/phoneVerification";
import { relationshipLabel } from "../utils/relationshipTypes";
import { emailLocalPartLabel } from "../utils/emailLocalPart";
import { SL } from "../config/smartLinksTheme";
import { getCurrentJobTitleLine } from "../utils/mapExperienceForMiniCard";
import { mapSocialLinksForMiniCard, formatSocialUrlLabel } from "../utils/mapSocialLinksForMiniCard";

let PROFILE_IMAGE_SOURCE;
try {
  PROFILE_IMAGE_SOURCE = require("../assets/profile.png");
} catch (e) {
  if (Platform.OS !== "web") {
    console.warn("Could not load profile.png on native");
  }
  PROFILE_IMAGE_SOURCE = null;
}

function VisibilityBadge({ label, darkMode }) {
  if (!label) return null;
  return (
    <View style={[styles.visibilityBadge, darkMode && styles.darkVisibilityBadge]}>
      <Text style={[styles.visibilityBadgeText, darkMode && styles.darkVisibilityBadgeText]}>{label}</Text>
    </View>
  );
}

function getDefaultProfileImageSource() {
  if (PROFILE_IMAGE_SOURCE) return PROFILE_IMAGE_SOURCE;
  try {
    return require("../assets/profile.png");
  } catch (e) {
    return { uri: "" };
  }
}

/** SmartLinks360 multicolor ring avatar; green dot = online. MiniCard default = 88. */
function MulticolorRingAvatar({ uri, size = 88, online = false }) {
  const ring = size + 8;
  return (
    <View style={{ width: ring, height: ring, alignItems: "center", justifyContent: "center" }}>
      <View
        style={{
          position: "absolute",
          width: ring,
          height: ring,
          borderRadius: ring / 2,
          borderWidth: 3,
          borderTopColor: SL.blue,
          borderRightColor: SL.orange,
          borderBottomColor: SL.green,
          borderLeftColor: SL.sky,
        }}
      />
      <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", backgroundColor: SL.blueSoft }}>
        <Image
          source={uri ? { uri } : getDefaultProfileImageSource()}
          style={{ width: size, height: size }}
          resizeMode='cover'
          defaultSource={getDefaultProfileImageSource()}
        />
      </View>
      {online ? <View style={styles.onlineDot} /> : null}
    </View>
  );
}

function openExternalUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return;
  const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  Linking.openURL(href).catch(() => {});
}

function FieldRow({ children, style }) {
  return <View style={[styles.fieldRow, style]}>{children}</View>;
}

/**
 * Canonical person MiniCard (business-card layout).
 * Field visibility follows Edit Profile audience flags on the user object.
 */
const MiniCard = ({
  user,
  business,
  showRelationship = false,
  nameSuffix = null,
  headerAccessory = null,
  /** Rendered under the ring avatar (e.g. Edit Profile on ProfileScreen). */
  underAvatar = null,
  /** Third column on the right (e.g. owner-only Connect QR on ProfileScreen). */
  rightAccessory = null,
  /** Full-width block below the identity row. */
  footer = null,
  embedded = false,
  relationshipMeta = null,
  relationshipFooter = null,
  isNew = false,
  /** Force online green dot (Edit Profile / own profile preview). */
  showOnline = undefined,
  /** When false, hide social media links (Account / Connect / Settings top cards). */
  showSocialLinks = true,
  /** Override ring avatar size. Default: 88 full / 72 embedded (larger than MicroCard). */
  avatarSize: avatarSizeProp,
  /** Put name + title above the avatar (Profile mobile layout). */
  nameAboveImage = false,
}) => {
  const { darkMode } = useDarkMode();

  // --------------------------
  // BUSINESS CARD (same chrome + left avatar)
  // --------------------------
  if (business) {
    const businessName = sanitizeText(business.business_name);
    const tagline = sanitizeText(business.tagline || business.business_tag_line || "");
    const addressLine1 = sanitizeText(business.business_address_line_1 || "");
    const city = sanitizeText(business.business_city || "");
    const state = sanitizeText(business.business_state || "");
    const phone = sanitizeText(business.business_phone_number);
    const email = sanitizeText(business.business_email || business.business_email_id || "");
    const website = sanitizeText(business.business_website || "");
    const phoneIsPublic = business.phoneIsPublic !== false;
    const emailIsPublic = business.emailIsPublic !== false;
    const taglineIsPublic = business.taglineIsPublic !== false;
    const locationIsPublic = business.locationIsPublic !== undefined ? business.locationIsPublic : true;

    let businessImage = null;
    if (business.business_profile_img && typeof business.business_profile_img === "string" && business.business_profile_img.trim() !== "") {
      businessImage = business.business_profile_img;
    } else if (business.first_image) {
      if (typeof business.first_image === "string") businessImage = business.first_image;
      else if (business.first_image.url) businessImage = business.first_image.url;
      else if (business.first_image.photo_url) businessImage = business.first_image.photo_url;
    } else if (business.business_image) {
      if (typeof business.business_image === "string") businessImage = business.business_image;
      else if (business.business_image.url) businessImage = business.business_image.url;
      else if (business.business_image.photo_url) businessImage = business.business_image.photo_url;
    }

    const hasProfileImage = businessImage && typeof businessImage === "string" && businessImage.trim() !== "";
    const shouldShowProfileImage = hasProfileImage && (business.imageIsPublic === true || business.imageIsPublic === "1" || business.imageIsPublic === 1);
    const photoUri = shouldShowProfileImage ? businessImage : null;

    const name = businessName && businessName !== "." && businessName.trim() !== "" ? businessName : "Business";
    const cityState = [city, state].filter((p) => p && p !== "." && p.trim() !== "").join(", ");
    const avatarSize = typeof avatarSizeProp === "number" ? avatarSizeProp : embedded ? 72 : 88;

    return (
      <View
        style={[
          styles.cardContainer,
          embedded && styles.embeddedCardContainer,
          darkMode && styles.darkCardContainer,
          embedded && darkMode && styles.darkEmbeddedCardContainer,
        ]}
      >
        <View style={styles.identityTop}>
          <View style={styles.avatarCol}>
            <MulticolorRingAvatar uri={photoUri} size={avatarSize} online={false} />
            {underAvatar}
          </View>
          <View style={styles.identityTextCol}>
            <View style={styles.nameRow}>
              <Text
                style={[styles.identityName, embedded && styles.embeddedName, darkMode && styles.darkName, nameSuffix ? styles.nameWithSuffix : null]}
                numberOfLines={2}
                ellipsizeMode='tail'
              >
                {name}
                {nameSuffix ? <Text style={[styles.nameSuffix, darkMode && styles.darkNameSuffix]}>{` ${nameSuffix}`}</Text> : null}
              </Text>
              {headerAccessory}
            </View>

            {phoneIsPublic && isSafeForConditional(phone) && phone !== "." && phone.trim() !== "" ? (
              <FieldRow>
                <Text style={[styles.detailLine, darkMode && styles.darkText]} numberOfLines={1}>
                  {formatUsPhoneDisplay(phone) || phone}
                </Text>
              </FieldRow>
            ) : null}

            {emailIsPublic && isSafeForConditional(email) && email !== "." && email.trim() !== "" ? (
              <FieldRow>
                <Text style={[styles.detailLine, darkMode && styles.darkText]} numberOfLines={1} ellipsizeMode='middle'>
                  {email}
                </Text>
              </FieldRow>
            ) : null}

            {locationIsPublic && addressLine1 && addressLine1 !== "." && addressLine1.trim() !== "" ? (
              <Text style={[styles.detailLine, darkMode && styles.darkText]} numberOfLines={2}>
                {addressLine1}
              </Text>
            ) : null}

            {locationIsPublic && cityState ? (
              <Text style={[styles.detailLine, darkMode && styles.darkText]} numberOfLines={1}>
                {cityState}
              </Text>
            ) : null}

            {taglineIsPublic && isSafeForConditional(tagline) && tagline !== "." && tagline.trim() !== "" ? (
              <Text style={[styles.tagline, darkMode && styles.darkText]} numberOfLines={2}>
                “{tagline}”
              </Text>
            ) : null}

            {website && website !== "." && website.trim() !== "" ? (
              <TouchableOpacity onPress={() => openExternalUrl(website)} accessibilityRole='link'>
                <Text style={[styles.socialLinkText, darkMode && styles.darkSocialLink]} numberOfLines={1}>
                  {formatSocialUrlLabel(website)}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
          {rightAccessory ? <View style={styles.rightCol}>{rightAccessory}</View> : null}
        </View>
        {footer}
      </View>
    );
  }

  // --------------------------
  // PERSON BUSINESS CARD
  // --------------------------
  const deleted = isProfileDeleted(user);
  const firstName = deleted ? "" : sanitizeText(user?.firstName || user?.personal_info?.profile_personal_first_name);
  const lastName = deleted ? "" : sanitizeText(user?.lastName || user?.personal_info?.profile_personal_last_name);
  const tagLine = sanitizeText(user?.tagLine || user?.personal_info?.profile_personal_tag_line || user?.personal_info?.profile_personal_tagline);
  const email = sanitizeText(user?.email || user?.user_email || user?.personal_info?.profile_personal_email);
  const phone = sanitizeText(user?.phoneNumber || user?.phone || user?.personal_info?.profile_personal_phone_number);
  const phoneVerified = resolvePhoneVerified(user);
  const profileImageRaw = user?.profileImage ?? user?.personal_info?.profile_personal_image ?? "";
  const profileImage = sanitizeText(typeof profileImageRaw === "string" ? profileImageRaw : String(profileImageRaw || ""));
  const city = sanitizeText(user?.personal_info?.profile_personal_city || user?.city || "");
  const state = sanitizeText(user?.personal_info?.profile_personal_state || user?.state || "");

  // Visibility — Edit Profile audience / flattened flags.
  // When a list/API payload already includes field data but omits audience keys, treat present
  // values as visible to this viewer (server already filtered). Explicit Only Me / false wins.
  const emailIsPublic = resolvePersonalDisplayFlag(user?.emailIsPublic, user, PERSONAL_AUDIENCE_KEYS.email);
  const phoneIsPublic = resolvePersonalDisplayFlag(user?.phoneIsPublic, user, PERSONAL_AUDIENCE_KEYS.phone);
  const tagLineIsPublic = resolvePersonalDisplayFlag(user?.tagLineIsPublic, user, PERSONAL_AUDIENCE_KEYS.tagLine);
  const imageIsPublic = resolvePersonalDisplayFlag(user?.imageIsPublic, user, PERSONAL_AUDIENCE_KEYS.image);
  const locationIsPublic = resolveLocationDisplayFlag(user?.locationIsPublic, user);
  const experienceFlag = resolvePersonalDisplayFlag(user?.experienceIsPublic, user, PERSONAL_AUDIENCE_KEYS.experience);
  const socialFlag = resolvePersonalDisplayFlag(user?.socialLinksIsPublic, user, PERSONAL_AUDIENCE_KEYS.social);
  const experienceIsPublic =
    experienceFlag ||
    (user?.experienceIsPublic == null &&
      !Object.prototype.hasOwnProperty.call(user || {}, PERSONAL_AUDIENCE_KEYS.experience) &&
      !Object.prototype.hasOwnProperty.call(user?.personal_info || {}, PERSONAL_AUDIENCE_KEYS.experience) &&
      Array.isArray(user?.experience) &&
      user.experience.length > 0);
  const socialLinksIsPublic =
    socialFlag ||
    (user?.socialLinksIsPublic == null &&
      !Object.prototype.hasOwnProperty.call(user || {}, PERSONAL_AUDIENCE_KEYS.social) &&
      !Object.prototype.hasOwnProperty.call(user?.personal_info || {}, PERSONAL_AUDIENCE_KEYS.social) &&
      (Array.isArray(user?.socialLinks) || Array.isArray(user?.links_info) || user?.social_links || user?.linkedin));

  const hasUploadedImage = !deleted && profileImage && String(profileImage).trim() !== "" && isSafeForConditional(profileImage);
  const photoUri = hasUploadedImage && imageIsPublic ? String(profileImage) : null;

  const nameParts = [firstName, lastName].filter((part) => part && part !== "." && part.trim() !== "" && !part.match(/^[\s.,;:!?\-_=+]*$/));
  const emailTitle = isSafeForConditional(email) ? emailLocalPartLabel(email) : "";
  const displayName = deleted ? DELETED_USER_LABEL : nameParts.length ? nameParts.join(" ") : emailTitle || "Unknown";

  const jobTitle = !deleted && experienceIsPublic ? getCurrentJobTitleLine(user?.experience) : "";

  const locationText = (() => {
    if (deleted || !locationIsPublic) return "";
    const parts = [];
    if (city && city !== "." && city.trim() !== "") parts.push(city);
    if (state && state !== "." && state.trim() !== "") parts.push(state);
    return parts.join(", ");
  })();

  const showPhone = !deleted && phoneIsPublic && isSafeForConditional(phone) && phone !== "." && phone.trim() !== "";
  const showEmail = !deleted && emailIsPublic && isSafeForConditional(email) && email !== "." && email.trim() !== "";
  const showTagline =
    !deleted && tagLineIsPublic && isSafeForConditional(tagLine) && tagLine !== "." && tagLine.trim() !== "" && tagLine !== jobTitle;

  const socialLinks = showSocialLinks && !deleted && socialLinksIsPublic ? mapSocialLinksForMiniCard(user) : [];

  const online =
    showOnline !== undefined
      ? !!showOnline
      : !!(user?.showOnline || user?.isOnline || user?.online || user?.is_online);

  const avatarSize = typeof avatarSizeProp === "number" ? avatarSizeProp : embedded ? 72 : 88;
  const showAsNew = !deleted && (isNew || user?.isNew === true);

  const metaColumns = Array.isArray(relationshipMeta)
    ? relationshipMeta.map((part) => (part == null ? "" : String(part).trim()))
    : relationshipMeta != null && String(relationshipMeta).trim() !== ""
      ? [String(relationshipMeta).trim()]
      : [];
  const hasMeta = metaColumns.some((p) => p !== "");
  const relationshipText = showRelationship
    ? relationshipLabel(user?.relationship || user?.circle_relationship) || "Relationship not Assigned"
    : "";

  const nameBlock = (
    <View style={[styles.nameRow, nameAboveImage && styles.nameRowAboveImage, headerAccessory ? styles.nameRowWithAccessory : null]}>
      <Text
        style={[
          styles.identityName,
          embedded && styles.embeddedName,
          deleted && styles.deletedName,
          darkMode && styles.darkName,
          deleted && darkMode && styles.darkDeletedName,
          nameSuffix ? styles.nameWithSuffix : null,
          nameAboveImage && styles.nameAboveImageText,
          headerAccessory ? styles.nameWithAccessory : null,
        ]}
        numberOfLines={2}
        ellipsizeMode='tail'
      >
        {displayName}
        {nameSuffix ? <Text style={[styles.nameSuffix, darkMode && styles.darkNameSuffix]}>{` ${nameSuffix}`}</Text> : null}
      </Text>
      {headerAccessory}
    </View>
  );

  const titleBlock = jobTitle ? (
    <Text style={[styles.jobTitle, darkMode && styles.darkJobTitle, nameAboveImage && styles.jobTitleAboveImage]} numberOfLines={2}>
      {jobTitle}
    </Text>
  ) : null;

  return (
    <View
      style={[
        styles.cardContainer,
        embedded && styles.embeddedCardContainer,
        deleted && styles.deletedCardContainer,
        showAsNew && styles.newCardContainer,
        darkMode && styles.darkCardContainer,
        deleted && darkMode && styles.darkDeletedCardContainer,
        embedded && darkMode && styles.darkEmbeddedCardContainer,
        showAsNew && darkMode && styles.darkNewCardContainer,
      ]}
    >
      {nameAboveImage ? (
        <View style={styles.nameAboveBlock}>
          {nameBlock}
          {titleBlock}
        </View>
      ) : null}

      <View style={styles.identityTop}>
        <View style={styles.avatarCol}>
          <MulticolorRingAvatar uri={photoUri} size={avatarSize} online={online} />
          {underAvatar}
        </View>
        <View style={styles.identityTextCol}>
          {!nameAboveImage ? (
            <>
              {nameBlock}
              {titleBlock}
            </>
          ) : null}

          {/* Phone */}
          {showPhone ? (
            <FieldRow>
              <Text style={[styles.detailLine, darkMode && styles.darkText]} numberOfLines={1}>
                {formatUsPhoneDisplay(phone) || phone}
              </Text>
              {phoneVerified ? <PhoneVerifiedBadge size={14} /> : null}
              <VisibilityBadge label={user?.phoneVisibilityLabel} darkMode={darkMode} />
            </FieldRow>
          ) : null}

          {/* Email */}
          {showEmail ? (
            <FieldRow>
              <Text style={[styles.detailLine, darkMode && styles.darkText]} numberOfLines={1} ellipsizeMode='middle'>
                {email}
              </Text>
              <VisibilityBadge label={user?.emailVisibilityLabel} darkMode={darkMode} />
            </FieldRow>
          ) : null}

          {/* City, State */}
          {locationText ? (
            <FieldRow>
              <Text style={[styles.detailLine, darkMode && styles.darkText]} numberOfLines={1}>
                {locationText}
              </Text>
              <VisibilityBadge label={user?.locationVisibilityLabel} darkMode={darkMode} />
            </FieldRow>
          ) : null}

          {/* Tagline */}
          {showTagline ? (
            <FieldRow>
              <Text style={[styles.tagline, darkMode && styles.darkText]} numberOfLines={2} ellipsizeMode='tail'>
                “{tagLine}”
              </Text>
              <VisibilityBadge label={user?.tagLineVisibilityLabel} darkMode={darkMode} />
            </FieldRow>
          ) : null}

          {/* Social Media Links */}
          {socialLinks.length > 0 ? (
            <View style={styles.socialBlock}>
              {socialLinks.map((link) => {
                const title = String(link.title || link.label || "").trim();
                const displayText = title || formatSocialUrlLabel(link.url);
                return (
                  <TouchableOpacity
                    key={`${link.platform}-${title}-${link.url}`}
                    style={styles.socialRow}
                    onPress={() => openExternalUrl(link.url)}
                    accessibilityRole='link'
                    accessibilityLabel={displayText}
                  >
                    <Ionicons name={link.icon} size={14} color={SL.blue} />
                    <Text style={[styles.socialLinkText, darkMode && styles.darkSocialLink]} numberOfLines={1}>
                      {displayText}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null}

          {/* Optional relationship / list meta (Connect / Search) */}
          {relationshipText ? <Text style={[styles.relationship, darkMode && styles.darkText]}>{relationshipText}</Text> : null}
          {hasMeta
            ? metaColumns.map((part, idx) =>
                part ? (
                  <Text key={`meta-${idx}`} style={[styles.metaExtra, darkMode && styles.darkText]} numberOfLines={1}>
                    {part}
                  </Text>
                ) : null,
              )
            : null}
          {relationshipFooter}
        </View>
        {rightAccessory ? <View style={styles.rightCol}>{rightAccessory}</View> : null}
      </View>
      {footer}
    </View>
  );
};

const styles = StyleSheet.create({
  cardContainer: {
    padding: 16,
    backgroundColor: SL.cardBg,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    marginVertical: 5,
  },
  nameAboveBlock: {
    marginBottom: 10,
    width: "100%",
  },
  nameRowAboveImage: {
    flexWrap: "nowrap",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  nameAboveImageText: {
    fontSize: 22,
    flex: 1,
  },
  jobTitleAboveImage: {
    marginTop: 4,
    marginBottom: 0,
    paddingRight: 8,
  },
  identityTop: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 14,
    alignItems: "stretch",
  },
  avatarCol: {
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 8,
    alignSelf: "flex-start",
  },
  identityTextCol: {
    flex: 1,
    minWidth: 140,
  },
  rightCol: {
    marginLeft: "auto",
    alignItems: "center",
    justifyContent: "space-between",
    minWidth: 112,
    maxWidth: 140,
  },
  identityName: {
    fontSize: 20,
    fontWeight: "800",
    color: SL.textPrimary,
    flexShrink: 1,
  },
  jobTitle: {
    marginTop: 2,
    marginBottom: 4,
    fontSize: 13,
    fontWeight: "600",
    color: SL.blueMuted,
  },
  darkJobTitle: {
    color: SL.sky,
  },
  detailLine: {
    fontSize: 13,
    color: SL.textSecondary,
    flexShrink: 1,
    minWidth: 0,
  },
  tagline: {
    marginTop: 4,
    fontSize: 13,
    fontStyle: "italic",
    color: SL.textPrimary,
    flexShrink: 1,
  },
  socialBlock: {
    marginTop: 6,
    gap: 4,
  },
  socialRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  socialLinkText: {
    fontSize: 12,
    color: SL.blue,
    flexShrink: 1,
  },
  darkSocialLink: {
    color: SL.sky,
  },
  onlineDot: {
    position: "absolute",
    right: 2,
    bottom: 2,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: SL.online,
    borderWidth: 2,
    borderColor: SL.white,
  },
  fieldRow: {
    flexDirection: "row",
    flexWrap: "nowrap",
    alignItems: "center",
    marginTop: 3,
    gap: 4,
  },
  visibilityBadge: {
    marginLeft: 4,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
    backgroundColor: "#eee",
    flexShrink: 0,
  },
  darkVisibilityBadge: {
    backgroundColor: "#444",
  },
  visibilityBadgeText: {
    fontSize: 10,
    fontWeight: "600",
    color: "#555",
  },
  darkVisibilityBadgeText: {
    color: "#ccc",
  },
  relationship: {
    fontSize: 12,
    color: SL.textSecondary,
    marginTop: 6,
    fontStyle: "italic",
  },
  metaExtra: {
    fontSize: 12,
    color: SL.textMuted,
    marginTop: 2,
  },
  darkCardContainer: {
    backgroundColor: "#2d2d2d",
    borderColor: "#444",
  },
  darkName: {
    color: "#ffffff",
  },
  darkText: {
    color: "#cccccc",
  },
  embeddedCardContainer: {
    padding: 0,
    backgroundColor: "transparent",
    borderWidth: 0,
    marginVertical: 0,
    borderRadius: 0,
  },
  darkEmbeddedCardContainer: {
    backgroundColor: "transparent",
    borderWidth: 0,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    flexWrap: "wrap",
  },
  nameRowWithAccessory: {
    flexWrap: "nowrap",
    alignItems: "center",
  },
  nameWithAccessory: {
    flex: 1,
    marginRight: 8,
  },
  embeddedName: {
    flex: 1,
    flexShrink: 1,
    fontSize: 16,
  },
  nameWithSuffix: {
    flexWrap: "wrap",
  },
  nameSuffix: {
    fontSize: 12,
    fontWeight: "normal",
    color: "#666",
  },
  darkNameSuffix: {
    color: "#aaaaaa",
  },
  deletedCardContainer: {
    opacity: 0.72,
    backgroundColor: "#f0f0f0",
    borderColor: "#ccc",
  },
  darkDeletedCardContainer: {
    backgroundColor: "#2a2a2a",
    borderColor: "#555",
  },
  deletedName: {
    color: "#888",
    fontStyle: "italic",
  },
  darkDeletedName: {
    color: "#aaa",
  },
  newCardContainer: {
    borderColor: SL.green,
    borderWidth: 1.5,
  },
  darkNewCardContainer: {
    borderColor: SL.green,
  },
});

export default MiniCard;
