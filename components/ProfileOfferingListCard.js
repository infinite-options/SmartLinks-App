import React from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import ProfileSectionItemImage from "./ProfileSectionItemImage";
import OfferingCardDetails from "./OfferingCardDetails";
import OfferingModerationBanner from "./OfferingModerationBanner";
import ProfileItemEditIcon from "./ProfileItemEditIcon";
import { SEEKING_FORM_ACCENT, SEEKING_FORM_ACCENT_DARK } from "../utils/profileItemCardFormStyles";
import { resolveProfileItemImageUri } from "../utils/resolveProfileItemImageUri";
import { buildOfferingCardModel } from "../utils/offeringResubmission";
import ConnectionVisibilityPicker from "./ConnectionVisibilityPicker";
import { SL } from "../config/smartLinksTheme";

function resolveDisplayUri(item, profileUid) {
  const pending = item?._expNewImageUri;
  if (pending != null && String(pending).trim() !== "") return String(pending).trim();
  return resolveProfileItemImageUri(item?.profile_expertise_image, profileUid);
}

/** Collapsed offering row — Edit Profile list, or Profile Capabilities card preview. */
export default function ProfileOfferingListCard({
  item,
  profileUid = "",
  darkMode = false,
  onEdit,
  onDelete,
  showActions = true,
  showModerationBanner = true,
  onVisibilityChange,
  /** Match ProfileScreen Capabilities card chrome (soft blue card, white Cost/Bounty, detail layout). */
  profileMatch = false,
  showFindSeekersPreview = false,
}) {
  const title = String(item?.name || item?.profile_expertise_title || "").trim() || "Untitled offering";
  const description = String(item?.description || item?.profile_expertise_description || "").trim();
  const imageUri = resolveDisplayUri(item, profileUid);
  const offering = buildOfferingCardModel(item, profileUid);
  const showFooter = showActions && (onEdit || onDelete);

  const softSurfaceColor = profileMatch && !darkMode ? SL.cardBg : null;
  const softLineColor = profileMatch && !darkMode ? "#D6E6FA" : null;

  const findSeekersPreview =
    profileMatch && showFindSeekersPreview ? (
      <View style={[styles.findSeekersBtn, darkMode && styles.findSeekersBtnDark]} pointerEvents='none'>
        <Ionicons name='people-outline' size={14} color={darkMode ? "#e8d4ff" : "#5B2C8A"} style={{ marginRight: 5 }} />
        <Text style={[styles.findSeekersText, darkMode && styles.findSeekersTextDark]}>Find seekers</Text>
      </View>
    ) : null;

  return (
    <View style={[styles.card, darkMode && styles.cardDark, profileMatch && styles.cardProfile, profileMatch && darkMode && styles.cardProfileDark]}>
      {showModerationBanner ? <OfferingModerationBanner item={item} darkMode={darkMode} compact /> : null}
      <View style={[styles.topRow, profileMatch && styles.topRowProfile]}>
        <ProfileSectionItemImage section='offering' imageUri={imageUri} imageIsPublic={item?.profile_expertise_image_is_public} size={56} darkMode={darkMode} />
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
      <OfferingCardDetails
        offering={offering}
        darkMode={darkMode}
        variant={profileMatch ? "detail" : "list"}
        metaTextStyle={[styles.metaText, darkMode && styles.metaTextDark]}
        showSkedul
        aboveBounty={findSeekersPreview}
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
              <TouchableOpacity onPress={onDelete} style={[styles.actionButton, styles.deleteButton, darkMode && styles.deleteButtonDark]} activeOpacity={0.8} accessibilityLabel='Delete offering'>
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
    borderColor: "#ccc",
    borderRadius: 8,
    padding: 12,
    backgroundColor: "#F5F5F5",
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
  findSeekersBtn: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    marginTop: 10,
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#C9A9E8",
    backgroundColor: "rgba(156, 69, 247, 0.08)",
  },
  findSeekersBtnDark: {
    borderColor: "#6B4A8A",
    backgroundColor: "rgba(156, 69, 247, 0.18)",
  },
  findSeekersText: {
    color: "#5B2C8A",
    fontWeight: "600",
    fontSize: 12,
  },
  findSeekersTextDark: {
    color: "#e8d4ff",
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
