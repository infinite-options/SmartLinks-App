import React from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import ProfileSectionItemImage from "./ProfileSectionItemImage";
import SeekingCardDetails from "./SeekingCardDetails";
import SeekingModerationBanner from "./SeekingModerationBanner";
import ProfileItemEditIcon from "./ProfileItemEditIcon";
import { SEEKING_FORM_ACCENT, SEEKING_FORM_ACCENT_DARK } from "../utils/profileItemCardFormStyles";
import { resolveProfileItemImageUri } from "../utils/resolveProfileItemImageUri";
import { pickSeekingListingCommerceFields } from "../utils/wishResubmission";
import ConnectionVisibilityPicker from "./ConnectionVisibilityPicker";
import { SL } from "../config/smartLinksTheme";

function toSeekingPreview(item) {
  return {
    helpNeeds: item?.helpNeeds,
    details: item?.details,
    cost: item?.cost,
    amount: item?.amount,
    bounty: item?.amount,
    profile_wish_quantity: item?.profile_wish_quantity,
    profile_wish_bounty_type: item?.profile_wish_bounty_type,
    profile_wish_start: item?.profile_wish_start,
    profile_wish_end: item?.profile_wish_end,
    profile_wish_location: item?.profile_wish_location,
    profile_wish_mode: item?.profile_wish_mode,
    ...pickSeekingListingCommerceFields(item),
    moderation: item?.moderation,
    profile_wish_moderated: item?.profile_wish_moderated,
  };
}

function resolveDisplayUri(item, profileUid) {
  const pending = item?._wishNewImageUri;
  if (pending != null && String(pending).trim() !== "") return String(pending).trim();
  return resolveProfileItemImageUri(item?.profile_wish_image, profileUid);
}

/** Collapsed seeking row — Edit Profile list, or Profile Needs card preview. */
export default function ProfileSeekingListCard({
  item,
  profileUid = "",
  darkMode = false,
  onEdit,
  onDelete,
  showActions = true,
  showModerationBanner = true,
  onVisibilityChange,
  /** Match ProfileScreen Needs seeking card chrome. */
  profileMatch = false,
}) {
  const title = String(item?.helpNeeds || item?.profile_wish_title || "").trim() || "Untitled seeking post";
  const description = String(item?.details || item?.profile_wish_description || "").trim();
  const imageUri = resolveDisplayUri(item, profileUid);
  const seeking = toSeekingPreview(item);
  const showFooter = showActions && (onEdit || onDelete);

  const softSurfaceColor = profileMatch && !darkMode ? SL.cardBg : null;
  const softLineColor = profileMatch && !darkMode ? "#D6E6FA" : null;

  return (
    <View style={[styles.card, darkMode && styles.cardDark, profileMatch && styles.cardProfile, profileMatch && darkMode && styles.cardProfileDark]}>
      {showModerationBanner ? <SeekingModerationBanner item={item} darkMode={darkMode} compact /> : null}
      <View style={[styles.topRow, profileMatch && styles.topRowProfile]}>
        <ProfileSectionItemImage section='seeking' imageUri={imageUri} imageIsPublic={item?.profile_wish_image_is_public} size={56} darkMode={darkMode} />
        <View style={styles.textColumn}>
          <View style={styles.titleRow}>
            <Text style={[styles.title, darkMode && styles.titleDark, profileMatch && styles.titleProfile]} numberOfLines={profileMatch ? undefined : 2}>
              {title}
            </Text>
            {!profileMatch && onVisibilityChange ? (
              <ConnectionVisibilityPicker value={item?.visibility} onChange={onVisibilityChange} darkMode={darkMode} allowCircleLevel allowMultiDegree />
            ) : !profileMatch && item?.isPublic === false ? (
              <View style={[styles.hiddenBadge, darkMode && styles.hiddenBadgeDark]}>
                <Text style={styles.hiddenBadgeText}>Hidden</Text>
              </View>
            ) : null}
          </View>
          {description ? (
            <Text style={[styles.description, darkMode && styles.descriptionDark, profileMatch && styles.descriptionProfile]} numberOfLines={profileMatch ? undefined : 2}>
              {description}
            </Text>
          ) : null}
        </View>
      </View>
      <SeekingCardDetails
        seeking={seeking}
        darkMode={darkMode}
        metaTextStyle={[styles.metaText, darkMode && styles.metaTextDark]}
        softSurfaceColor={softSurfaceColor}
        softLineColor={softLineColor}
      />
      {showFooter ? (
        <View style={[styles.footer, darkMode && styles.footerDark]}>
          <View style={styles.footerSpacer} />
          <View style={styles.footerActions}>
            {onEdit ? (
              <TouchableOpacity onPress={onEdit} style={[styles.actionButton, styles.editButton, darkMode && styles.editButtonDark]} activeOpacity={0.8}>
                <ProfileItemEditIcon size={18} tintColor={darkMode ? "#f0c0c0" : "#9e4545"} />
              </TouchableOpacity>
            ) : null}
            {onDelete ? (
              <TouchableOpacity onPress={onDelete} style={[styles.actionButton, styles.deleteButton, darkMode && styles.deleteButtonDark]} activeOpacity={0.8} accessibilityLabel='Delete seeking post'>
                <Ionicons name='trash-outline' size={16} color={darkMode ? "#f87171" : "#dc2626"} />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: "#e5e7eb",
    borderRadius: 12,
    padding: 12,
    backgroundColor: "#fff",
  },
  cardDark: {
    borderColor: "#404040",
    backgroundColor: "#2d2d2d",
  },
  cardProfile: {
    backgroundColor: SL.cardBg,
    borderColor: SL.cardBorder,
    borderRadius: 18,
  },
  cardProfileDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginBottom: 4,
  },
  topRowProfile: {
    marginBottom: 8,
  },
  textColumn: {
    flex: 1,
    minWidth: 0,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 2,
  },
  title: {
    flex: 1,
    fontSize: 16,
    fontWeight: "600",
    color: "#111827",
  },
  titleProfile: {
    fontWeight: "500",
  },
  titleDark: {
    color: "#f9fafb",
  },
  description: {
    fontSize: 14,
    color: "#4b5563",
    lineHeight: 20,
  },
  descriptionProfile: {
    color: "#666",
  },
  descriptionDark: {
    color: "#d1d5db",
  },
  hiddenBadge: {
    backgroundColor: "#fee2e2",
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  hiddenBadgeDark: {
    backgroundColor: "#4a2020",
  },
  hiddenBadgeText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#b91c1c",
  },
  metaText: {
    fontSize: 13,
    color: "#666",
  },
  metaTextDark: {
    color: "#bbb",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#e5e7eb",
  },
  footerDark: {
    borderTopColor: "#404040",
  },
  footerSpacer: {
    flex: 1,
  },
  footerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  actionButton: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  editButton: {
    borderColor: "#e8bcbc",
    backgroundColor: "#fdf5f5",
  },
  editButtonDark: {
    borderColor: SEEKING_FORM_ACCENT_DARK,
    backgroundColor: "#3a2828",
  },
  deleteButton: {
    borderColor: "#fecaca",
    backgroundColor: "#fef2f2",
  },
  deleteButtonDark: {
    borderColor: "#991b1b",
    backgroundColor: "#450a0a",
  },
});
