import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import SeekingCardDetails from "./SeekingCardDetails";
import SeekingModerationBanner from "./SeekingModerationBanner";
import ProfileSectionItemImage from "./ProfileSectionItemImage";
import ProfileItemEditIcon from "./ProfileItemEditIcon";
import PostOwnerStats from "./PostOwnerStats";
import SaveItemButton from "./SaveItemButton";
import { SL } from "../config/smartLinksTheme";
import { sanitizeText } from "../utils/textSanitizer";
import { resolveProfileItemImageUri } from "../utils/resolveProfileItemImageUri";
import { buildSeekingReplyContext } from "../utils/chatReplyContext";
import { profileDataForCartModal } from "../utils/offeringCartUtils";
import { canSeekingBeEdited, getSeekingModeratedState, isSeekingModeratedBlocked, MODERATED_TAKEN_DOWN } from "../utils/seekingModeration";

/**
 * One need card — the same card the Profile Needs tab renders.
 * The Seeking page uses this for the single selected need so later edits land in both places.
 */
const ProfileSeekingCard = React.forwardRef(function ProfileSeekingCard(
  {
    wish,
    profileUid,
    profileData,
    darkMode = false,
    isOwner = false,
    showVisitorActions = false,
    cardSurface = null,
    softSurface = null,
    softLineColor = null,
    spaced = false,
    reorder = null,
    navigation,
    onHelp,
    onRefer,
    onFlag,
    onFindOfferers,
    onEdit,
    onDelete,
    onResponses,
    onOpenDetail,
    responsesStat = null,
    saved = false,
    onToggleSave,
  },
  ref,
) {
  if (!wish) return null;

  const wishUid = String(wish.profile_wish_uid || wish.wish_uid || wish.profile_wish_id || "").trim();
  const seekingTitle = sanitizeText(wish.helpNeeds) || sanitizeText(wish.profile_wish_title) || sanitizeText(wish.title) || "";
  const seekingDetails = sanitizeText(wish.details) || sanitizeText(wish.description) || sanitizeText(wish.profile_wish_description) || "";
  const wishImageUri = resolveProfileItemImageUri(wish.profile_wish_image, profileUid);
  const seekingModeratedBlocked = isSeekingModeratedBlocked(wish);
  const seekingTakenDown = getSeekingModeratedState(wish) === MODERATED_TAKEN_DOWN;
  const responseCount = Number(wish.wish_responses) || 0;

  const messageAboutNeed = () => {
    if (!navigation || !profileUid) return;
    const seller = profileDataForCartModal(profileData);
    navigation.navigate("Chat", {
      other_uid: profileUid,
      other_name: [seller?.firstName, seller?.lastName].filter(Boolean).join(" ").trim() || (seller?.emailIsPublic ? String(seller?.email || "").trim() : "") || "Chat",
      other_image: seller?.profileImage && seller?.imageIsPublic ? seller.profileImage : null,
      reply_context: buildSeekingReplyContext({
        label: `Need: ${seekingTitle || "Seeking"}`,
        profileWishUid: wishUid,
        draftText: `Hi! About "${seekingTitle || "this need"}": `,
      }),
    });
  };

  const findOfferersBtn =
    isOwner && !seekingModeratedBlocked && typeof onFindOfferers === "function" ? (
      <TouchableOpacity
        style={[styles.profileMatchButton, styles.profileMatchButtonInOwnerRow, darkMode && styles.darkProfileMatchButton]}
        activeOpacity={0.75}
        onPress={() => onFindOfferers({ title: seekingTitle })}
        accessibilityRole='button'
        accessibilityLabel='Find people offering what you are seeking'
      >
        <Ionicons name='storefront-outline' size={14} color={darkMode ? "#e8d4ff" : "#5B2C8A"} style={{ marginRight: 5 }} />
        <Text style={[styles.profileMatchButtonText, darkMode && styles.darkProfileMatchButtonText]}>Find offerers</Text>
      </TouchableOpacity>
    ) : null;

  const defaultResponsesStat =
    isOwner && responseCount > 0 && typeof onResponses === "function" ? (
      <TouchableOpacity
        style={styles.ownerResponseStat}
        onPress={() => onResponses(wish)}
        activeOpacity={0.7}
        accessibilityRole='button'
        accessibilityLabel={`${responseCount} seeking ${responseCount === 1 ? "response" : "responses"}`}
      >
        <Ionicons name='people-outline' size={14} color='#9C45F7' />
        <Text style={[styles.ownerResponseStatValue, darkMode && styles.ownerResponseStatValueDark]}>{responseCount}</Text>
        <Text style={styles.ownerResponseStatLabel}>{responseCount === 1 ? "response" : "responses"}</Text>
      </TouchableOpacity>
    ) : null;

  const wishCardContent = (
    <>
      {isOwner && seekingModeratedBlocked ? <SeekingModerationBanner item={wish} darkMode={darkMode} /> : null}
      <View style={styles.topRow}>
        <ProfileSectionItemImage section='seeking' imageUri={wishImageUri} imageIsPublic={wish.profile_wish_image_is_public} size={56} darkMode={darkMode} />
        <View style={styles.textColumn}>
          {seekingTitle ? <Text style={[styles.inputText, darkMode && styles.darkInputText, styles.titleText]}>{seekingTitle}</Text> : null}
          {seekingDetails ? <Text style={[styles.inputText, darkMode && styles.darkInputText, styles.descriptionText]}>{seekingDetails}</Text> : null}
        </View>
      </View>
      <SeekingCardDetails
        seeking={wish}
        darkMode={darkMode}
        metaTextStyle={[styles.inputText, styles.seekingMetaText, darkMode && styles.darkSeekingMetaText]}
        softSurfaceColor={softSurface}
        softLineColor={softLineColor}
      />
    </>
  );

  const visitorActions =
    showVisitorActions && !seekingModeratedBlocked ? (
      <View style={styles.offeringActionRow}>
        <View style={styles.offeringActionButtons}>
          <TouchableOpacity
            style={[styles.contextChatButton, styles.contextChatButtonInRow, darkMode && styles.darkContextChatButton]}
            activeOpacity={0.8}
            onPress={messageAboutNeed}
            accessibilityRole='button'
            accessibilityLabel='Message about this need'
          >
            <Ionicons name='chatbubble-ellipses-outline' size={14} color='#fff' style={{ marginRight: 6 }} />
            <Text style={styles.contextChatButtonText}>Message</Text>
          </TouchableOpacity>
          {typeof onToggleSave === "function" ? <SaveItemButton saved={saved} onPress={onToggleSave} darkMode={darkMode} /> : null}
          <TouchableOpacity
            style={[styles.contextChatButton, styles.contextChatButtonInRow, styles.helpSeekingButton, darkMode && styles.darkHelpSeekingButton]}
            activeOpacity={0.8}
            onPress={() => onHelp?.({ uid: wishUid, title: seekingTitle || "Seeking" })}
            accessibilityRole='button'
            accessibilityLabel='I can help with this need'
          >
            <Ionicons name='hand-left-outline' size={14} color='#fff' style={{ marginRight: 6 }} />
            <Text style={styles.contextChatButtonText}>I can help</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.contextChatButton, styles.contextChatButtonInRow, styles.referSeekingButton, darkMode && styles.darkReferSeekingButton]}
            activeOpacity={0.8}
            onPress={() => onRefer?.({ uid: wishUid, title: seekingTitle || "Seeking" })}
            accessibilityRole='button'
            accessibilityLabel='Refer someone for this need'
          >
            <Ionicons name='people-outline' size={14} color='#fff' style={{ marginRight: 6 }} />
            <Text style={styles.contextChatButtonText}>Refer Someone</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          style={styles.offeringFlagButton}
          onPress={() => onFlag?.({ uid: wishUid, title: seekingTitle || "Seeking" })}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel='Report seeking'
        >
          <Ionicons name='flag-outline' size={20} color={darkMode ? "#ff8a80" : "#B71C1C"} />
        </TouchableOpacity>
      </View>
    ) : null;

  const ownerNeedActions =
    isOwner && wishUid ? (
      <View style={[styles.offeringOwnerActions, darkMode && styles.offeringOwnerActionsDark]}>
        <PostOwnerStats kind='seeking' uid={wishUid} ownerUid={profileUid} variant='inline' extras={responsesStat || defaultResponsesStat} />
        <View style={styles.offeringOwnerActionsSpacer} />
        {findOfferersBtn}
        {canSeekingBeEdited(wish) && typeof onEdit === "function" ? (
          <>
            <TouchableOpacity
              onPress={() => onEdit(wishUid)}
              style={[styles.offeringOwnerActionButton, styles.offeringOwnerEditButton, darkMode && styles.offeringOwnerEditButtonDark]}
              activeOpacity={0.8}
              accessibilityRole='button'
              accessibilityLabel='Edit seeking'
            >
              <ProfileItemEditIcon size={18} tintColor={darkMode ? "#f0c0c0" : "#9e4545"} />
            </TouchableOpacity>
            {typeof onDelete === "function" ? (
              <TouchableOpacity
                onPress={() => onDelete(wishUid, seekingTitle || wish.profile_wish_title)}
                style={[styles.offeringOwnerActionButton, styles.offeringOwnerDeleteButton, darkMode && styles.offeringOwnerDeleteButtonDark]}
                activeOpacity={0.8}
                accessibilityRole='button'
                accessibilityLabel='Delete seeking'
              >
                <Ionicons name='trash-outline' size={16} color={darkMode ? "#f87171" : "#dc2626"} />
              </TouchableOpacity>
            ) : null}
          </>
        ) : null}
      </View>
    ) : null;

  const cardShellStyle = [
    styles.capabilityItemCard,
    darkMode && styles.capabilityItemCardDark,
    !darkMode && cardSurface ? { backgroundColor: cardSurface } : null,
    spaced && styles.capabilityItemCardSpacing,
    seekingTakenDown && (darkMode ? styles.darkTakenDownOfferingCard : styles.takenDownOfferingCard),
  ];

  const body = typeof onOpenDetail === "function" ? (
    <TouchableOpacity activeOpacity={0.7} onPress={onOpenDetail} accessibilityRole='button'>
      {wishCardContent}
    </TouchableOpacity>
  ) : (
    wishCardContent
  );

  if (seekingTakenDown && typeof onOpenDetail === "function" && isOwner) {
    return (
      <TouchableOpacity
        ref={ref}
        collapsable={false}
        style={cardShellStyle}
        onPress={onOpenDetail}
        activeOpacity={0.75}
        accessibilityRole='button'
        accessibilityLabel='View taken-down seeking post details'
      >
        {reorder}
        {wishCardContent}
      </TouchableOpacity>
    );
  }

  return (
    <View ref={ref} collapsable={false} style={cardShellStyle}>
      {reorder}
      {body}
      {ownerNeedActions}
      {visitorActions}
    </View>
  );
});

export default ProfileSeekingCard;

const styles = StyleSheet.create({
  capabilityItemCard: {
    backgroundColor: SL.pageBg,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    borderRadius: 8,
    padding: 12,
  },
  capabilityItemCardDark: {
    backgroundColor: "#252525",
    borderColor: "#404040",
  },
  capabilityItemCardSpacing: {
    marginTop: 10,
  },
  takenDownOfferingCard: {
    backgroundColor: "#FFF5F5",
    borderColor: "#E57373",
  },
  darkTakenDownOfferingCard: {
    backgroundColor: "#3a2a2a",
    borderColor: "#8B4545",
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginBottom: 8,
  },
  textColumn: {
    flex: 1,
    minWidth: 0,
  },
  titleText: {
    fontWeight: "500",
    marginBottom: 2,
  },
  descriptionText: {
    marginLeft: 0,
    color: "#666",
  },
  inputText: {
    fontSize: 15,
    color: "#333",
    marginBottom: 4,
  },
  darkInputText: {
    color: "#ffffff",
  },
  seekingMetaText: {
    color: "#666",
    fontSize: 13,
  },
  darkSeekingMetaText: {
    color: "#999",
  },
  offeringActionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 14,
  },
  offeringActionButtons: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  contextChatButton: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#AF52DE",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 16,
  },
  contextChatButtonInRow: {
    marginTop: 0,
  },
  darkContextChatButton: {
    backgroundColor: "#8f47b5",
  },
  helpSeekingButton: {
    backgroundColor: "#18884A",
  },
  darkHelpSeekingButton: {
    backgroundColor: "#146b3a",
  },
  referSeekingButton: {
    backgroundColor: "#4F8A8B",
  },
  darkReferSeekingButton: {
    backgroundColor: "#3D6B6C",
  },
  contextChatButtonText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 12,
  },
  offeringFlagButton: {
    justifyContent: "center",
    alignItems: "center",
    padding: 4,
    flexShrink: 0,
  },
  offeringOwnerActions: {
    flexDirection: "row",
    alignItems: "flex-end",
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#e5e7eb",
    gap: 8,
  },
  offeringOwnerActionsDark: {
    borderTopColor: "#404040",
  },
  offeringOwnerActionsSpacer: {
    flex: 1,
  },
  offeringOwnerActionButton: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  offeringOwnerEditButton: {
    borderColor: "#e8bcbc",
    backgroundColor: "#fdf5f5",
  },
  offeringOwnerEditButtonDark: {
    borderColor: "#B46464",
    backgroundColor: "#3a2828",
  },
  offeringOwnerDeleteButton: {
    borderColor: "#fecaca",
    backgroundColor: "#fef2f2",
  },
  offeringOwnerDeleteButtonDark: {
    borderColor: "#991b1b",
    backgroundColor: "#3f1d1d",
  },
  profileMatchButton: {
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
  profileMatchButtonInOwnerRow: {
    alignSelf: "flex-end",
    marginTop: 0,
  },
  darkProfileMatchButton: {
    borderColor: "#6B4A8A",
    backgroundColor: "rgba(156, 69, 247, 0.18)",
  },
  profileMatchButtonText: {
    color: "#5B2C8A",
    fontWeight: "600",
    fontSize: 12,
  },
  darkProfileMatchButtonText: {
    color: "#e8d4ff",
  },
  ownerResponseStat: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  ownerResponseStatValue: {
    fontSize: 13,
    fontWeight: "700",
    color: "#222",
  },
  ownerResponseStatValueDark: {
    color: "#eee",
  },
  ownerResponseStatLabel: {
    fontSize: 12,
    color: "#666",
  },
});
