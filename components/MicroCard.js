/**
 * MicroCard — compact identity strip for Connect / Settings / Account tops
 * and connection list rows: ring avatar + bold name + phone + email.
 */
import React from "react";
import { View, Text, Image, StyleSheet, Platform } from "react-native";
import { useDarkMode } from "../contexts/DarkModeContext";
import { sanitizeText, isSafeForConditional } from "../utils/textSanitizer";
import { DELETED_USER_LABEL, isProfileDeleted } from "../utils/deletedProfile";
import PhoneVerifiedBadge, { resolvePhoneVerified } from "./PhoneVerifiedBadge";
import { resolvePersonalDisplayFlag, PERSONAL_AUDIENCE_KEYS } from "../utils/profileAudience";
import { formatUsPhoneDisplay } from "../utils/phoneVerification";
import { relationshipLabel } from "../utils/relationshipTypes";
import { emailLocalPartLabel } from "../utils/emailLocalPart";
import { SL } from "../config/smartLinksTheme";

let PROFILE_IMAGE_SOURCE;
try {
  PROFILE_IMAGE_SOURCE = require("../assets/profile.png");
} catch (e) {
  if (Platform.OS !== "web") {
    console.warn("Could not load profile.png on native");
  }
  PROFILE_IMAGE_SOURCE = null;
}

function getDefaultProfileImageSource() {
  if (PROFILE_IMAGE_SOURCE) return PROFILE_IMAGE_SOURCE;
  try {
    return require("../assets/profile.png");
  } catch (e) {
    return { uri: "" };
  }
}

/** Same SmartLinks360 ring as MiniCard; green dot = online. MicroCard default = 72 (smaller than MiniCard). */
function MulticolorRingAvatar({ uri, size = 72, online = false }) {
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

const MicroCard = ({
  user,
  business,
  showRelationship = false,
  embedded = false,
  nameSuffix = null,
  headerAccessory = null,
  relationshipFooter = null,
  relationshipMeta = null,
  isNew = false,
  showOnline = undefined,
  // Accepted for call-site compatibility; MicroCard never shows social links.
  showSocialLinks: _showSocialLinks = false,
  /** Override ring avatar size. Default: 72 full / 56 embedded (smaller than MiniCard). */
  avatarSize: avatarSizeProp,
  style: styleProp,
}) => {
  const { darkMode } = useDarkMode();

  // --------------------------
  // BUSINESS (name / phone / email)
  // --------------------------
  if (business) {
    const businessName = sanitizeText(business.business_name);
    const phone = sanitizeText(business.business_phone_number);
    const email = sanitizeText(business.business_email || business.business_email_id || "");
    const phoneIsPublic = business.phoneIsPublic !== false;
    const emailIsPublic = business.emailIsPublic !== false;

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
    const avatarSize = typeof avatarSizeProp === "number" ? avatarSizeProp : embedded ? 56 : 72;

    return (
      <View
        style={[
          styles.cardContainer,
          embedded && styles.embeddedCardContainer,
          darkMode && styles.darkCardContainer,
          embedded && darkMode && styles.darkEmbeddedCardContainer,
          styleProp,
        ]}
      >
        <View style={styles.identityTop}>
          <MulticolorRingAvatar uri={photoUri} size={avatarSize} online={false} />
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
              <Text style={[styles.detailLine, darkMode && styles.darkText]} numberOfLines={1}>
                {formatUsPhoneDisplay(phone) || phone}
              </Text>
            ) : null}
            {emailIsPublic && isSafeForConditional(email) && email !== "." && email.trim() !== "" ? (
              <Text style={[styles.detailLine, darkMode && styles.darkText]} numberOfLines={1} ellipsizeMode='middle'>
                {email}
              </Text>
            ) : null}
          </View>
        </View>
      </View>
    );
  }

  // --------------------------
  // PERSON (name / phone / email)
  // --------------------------
  const deleted = isProfileDeleted(user);
  const firstName = deleted ? "" : sanitizeText(user?.firstName || user?.personal_info?.profile_personal_first_name);
  const lastName = deleted ? "" : sanitizeText(user?.lastName || user?.personal_info?.profile_personal_last_name);
  const email = sanitizeText(user?.email || user?.user_email || user?.personal_info?.profile_personal_email);
  const phone = sanitizeText(user?.phoneNumber || user?.phone || user?.personal_info?.profile_personal_phone_number);
  const phoneVerified = resolvePhoneVerified(user);
  const profileImageRaw = user?.profileImage ?? user?.personal_info?.profile_personal_image ?? "";
  const profileImage = sanitizeText(typeof profileImageRaw === "string" ? profileImageRaw : String(profileImageRaw || ""));

  const emailIsPublic = resolvePersonalDisplayFlag(user?.emailIsPublic, user, PERSONAL_AUDIENCE_KEYS.email);
  const phoneIsPublic = resolvePersonalDisplayFlag(user?.phoneIsPublic, user, PERSONAL_AUDIENCE_KEYS.phone);
  const imageIsPublic = resolvePersonalDisplayFlag(user?.imageIsPublic, user, PERSONAL_AUDIENCE_KEYS.image);

  const hasUploadedImage = !deleted && profileImage && String(profileImage).trim() !== "" && isSafeForConditional(profileImage);
  // List payloads sometimes include values but omit audience; treat present values as visible
  // unless an explicit false/Only Me flag was provided.
  const listFieldVisible = (flag, explicitProp, audienceKey) =>
    flag ||
    (explicitProp == null &&
      !Object.prototype.hasOwnProperty.call(user || {}, audienceKey) &&
      !Object.prototype.hasOwnProperty.call(user?.personal_info || {}, audienceKey));
  const photoUri = hasUploadedImage && listFieldVisible(imageIsPublic, user?.imageIsPublic, PERSONAL_AUDIENCE_KEYS.image) ? String(profileImage) : null;

  const nameParts = [firstName, lastName].filter((part) => part && part !== "." && part.trim() !== "" && !part.match(/^[\s.,;:!?\-_=+]*$/));
  const showPhone =
    !deleted &&
    isSafeForConditional(phone) &&
    phone !== "." &&
    phone.trim() !== "" &&
    listFieldVisible(phoneIsPublic, user?.phoneIsPublic, PERSONAL_AUDIENCE_KEYS.phone);
  const showEmail =
    !deleted &&
    isSafeForConditional(email) &&
    email !== "." &&
    email.trim() !== "" &&
    listFieldVisible(emailIsPublic, user?.emailIsPublic, PERSONAL_AUDIENCE_KEYS.email);

  // No name → local-part@ only when the full email line is privacy-gated; otherwise the email shows below.
  const emailTitle = !showEmail && isSafeForConditional(email) ? emailLocalPartLabel(email) : "";
  const displayName = deleted ? DELETED_USER_LABEL : nameParts.length ? nameParts.join(" ") : emailTitle || "No Name Provided";

  const online =
    showOnline !== undefined
      ? !!showOnline
      : !!(user?.showOnline || user?.isOnline || user?.online || user?.is_online);

  const avatarSize = typeof avatarSizeProp === "number" ? avatarSizeProp : embedded ? 56 : 72;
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
        styleProp,
      ]}
    >
      <View style={styles.identityTop}>
        <MulticolorRingAvatar uri={photoUri} size={avatarSize} online={online} />
        <View style={styles.identityTextCol}>
          <View style={[styles.nameRow, headerAccessory ? styles.nameRowWithAccessory : null]}>
            <Text
              style={[
                styles.identityName,
                embedded && styles.embeddedName,
                deleted && styles.deletedName,
                darkMode && styles.darkName,
                deleted && darkMode && styles.darkDeletedName,
                nameSuffix ? styles.nameWithSuffix : null,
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

          {showPhone ? (
            <View style={styles.fieldRow}>
              <Text style={[styles.detailLine, darkMode && styles.darkText]} numberOfLines={1}>
                {formatUsPhoneDisplay(phone) || phone}
              </Text>
              {phoneVerified ? <PhoneVerifiedBadge size={14} /> : null}
            </View>
          ) : null}

          {showEmail ? (
            <Text style={[styles.detailLine, darkMode && styles.darkText]} numberOfLines={1} ellipsizeMode='middle'>
              {email}
            </Text>
          ) : null}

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
      </View>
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
  identityTop: {
    flexDirection: "row",
    gap: 14,
    alignItems: "flex-start",
  },
  identityTextCol: {
    flex: 1,
    minWidth: 0,
  },
  identityName: {
    fontSize: 18,
    fontWeight: "800",
    color: SL.textPrimary,
    flexShrink: 1,
  },
  detailLine: {
    marginTop: 3,
    fontSize: 13,
    color: SL.textSecondary,
    flexShrink: 1,
    minWidth: 0,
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

export default MicroCard;
