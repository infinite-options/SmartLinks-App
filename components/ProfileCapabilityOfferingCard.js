import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import OfferingCardDetails from "./OfferingCardDetails";
import OfferingModerationBanner from "./OfferingModerationBanner";
import ProfileSectionItemImage from "./ProfileSectionItemImage";
import ProfileItemEditIcon from "./ProfileItemEditIcon";
import PostOwnerStats from "./PostOwnerStats";
import SaveItemButton from "./SaveItemButton";
import { SL } from "../config/smartLinksTheme";
import { sanitizeText } from "../utils/textSanitizer";
import { resolveProfileItemImageUri } from "../utils/resolveProfileItemImageUri";
import { recordOfferingMessageResponse } from "../utils/offeringMessageResponse";
import { buildOfferingReplyContext } from "../utils/chatReplyContext";
import { expertiseDataForCartModal, profileDataForCartModal } from "../utils/offeringCartUtils";
import { canOfferingBeEdited, getOfferingModeratedState, isOfferingModeratedBlocked, MODERATED_TAKEN_DOWN } from "../utils/offeringModeration";

/**
 * One capability card — the same card the Profile Capabilities tab renders.
 * Offering detail uses this for the single selected capability so later edits land in both places.
 */
const ProfileCapabilityOfferingCard = React.forwardRef(function ProfileCapabilityOfferingCard(
  {
    exp,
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
    onAddToCart,
    onFlag,
    onFindSeekers,
    onEdit,
    onDelete,
    onSales,
    onResponses,
    onOpenDetail,
    saved = false,
    onToggleSave,
  },
  ref,
) {
  if (!exp) return null;

  const offeringUid = String(exp.profile_expertise_uid || exp.expertise_uid || "").trim();
  const offeringName = sanitizeText(exp.name) || sanitizeText(exp.profile_expertise_title) || sanitizeText(exp.title) || "";
  const offeringDescription = sanitizeText(exp.description) || sanitizeText(exp.profile_expertise_description) || "";
  const expImageUri = resolveProfileItemImageUri(exp.profile_expertise_image, profileUid);
  const offeringModeratedBlocked = isOfferingModeratedBlocked(exp);
  const offeringTakenDown = getOfferingModeratedState(exp) === MODERATED_TAKEN_DOWN;
  const salesCount = Number(exp.expertise_sales) || 0;
  const responseCount = Number(exp.expertise_responses) || 0;

  const messageAboutOffering = async () => {
    if (!navigation || !profileUid) return;
    const responderUid = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
    let expertiseResponseUid = null;
    if (offeringUid && responderUid && profileUid !== responderUid) {
      try {
        const recordResult = await recordOfferingMessageResponse(offeringUid, responderUid);
        expertiseResponseUid = recordResult?.expertise_response_uid || null;
      } catch (e) {
        console.warn("[ProfileCapabilityOfferingCard] recordOfferingMessageResponse failed:", e);
      }
    }
    const seller = profileDataForCartModal(profileData);
    navigation.navigate("Chat", {
      other_uid: profileUid,
      other_name: [seller?.firstName, seller?.lastName].filter(Boolean).join(" ").trim() || (seller?.emailIsPublic ? String(seller?.email || "").trim() : "") || "Chat",
      other_image: seller?.profileImage && seller?.imageIsPublic ? seller.profileImage : null,
      reply_context: buildOfferingReplyContext({
        label: `Offering: ${offeringName || "Offering"}`,
        profileExpertiseUid: offeringUid,
        expertiseResponseUid,
      }),
    });
  };

  const findSeekersBtn =
    isOwner && !offeringModeratedBlocked && typeof onFindSeekers === "function" ? (
      <TouchableOpacity
        style={[styles.profileMatchButton, styles.profileMatchButtonInOwnerRow, darkMode && styles.darkProfileMatchButton]}
        activeOpacity={0.75}
        onPress={() => onFindSeekers({ title: offeringName })}
        accessibilityRole='button'
        accessibilityLabel='Find people seeking this offering'
      >
        <Ionicons name='people-outline' size={14} color={darkMode ? "#e8d4ff" : "#5B2C8A"} style={{ marginRight: 5 }} />
        <Text style={[styles.profileMatchButtonText, darkMode && styles.darkProfileMatchButtonText]}>Find seekers</Text>
      </TouchableOpacity>
    ) : null;

  const offeringBody = (
    <>
      {isOwner && offeringModeratedBlocked ? <OfferingModerationBanner item={exp} darkMode={darkMode} /> : null}
      <View style={styles.topRow}>
        <ProfileSectionItemImage section='offering' imageUri={expImageUri} imageIsPublic={exp.profile_expertise_image_is_public} size={56} darkMode={darkMode} />
        <View style={styles.textColumn}>
          <View style={styles.titleRow}>
            {offeringName ? <Text style={[styles.inputText, darkMode && styles.darkInputText, styles.titleText]}>{offeringName}</Text> : <View style={styles.titleSpacer} />}
            {isOwner && (salesCount > 0 || responseCount > 0) ? (
              <View style={styles.offeringStatsColumn}>
                {salesCount > 0 && typeof onSales === "function" ? (
                  <TouchableOpacity onPress={() => onSales(exp)} activeOpacity={0.7}>
                    <Text style={[styles.wishResponseLinkText, darkMode && styles.darkWishResponseLinkText]}>Sales: {salesCount}</Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={[styles.wishResponseLinkText, darkMode && styles.darkWishResponseLinkText]}>Sales: {salesCount > 0 ? salesCount : 0}</Text>
                )}
                {responseCount > 0 && typeof onResponses === "function" ? (
                  <TouchableOpacity onPress={() => onResponses(exp)} activeOpacity={0.7}>
                    <Text style={[styles.wishResponseLinkText, darkMode && styles.darkWishResponseLinkText]}>Responses: {responseCount}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
          </View>
          {offeringDescription ? <Text style={[styles.inputText, darkMode && styles.darkInputText, styles.descriptionText]}>{offeringDescription}</Text> : null}
        </View>
      </View>
      <OfferingCardDetails
        offering={exp}
        darkMode={darkMode}
        metaTextStyle={[styles.inputText, styles.seekingMetaText, darkMode && styles.darkSeekingMetaText]}
        showSkedul
        softSurfaceColor={softSurface}
        softLineColor={softLineColor}
      />
    </>
  );

  const messageAboutOfferingBtn =
    showVisitorActions && !offeringModeratedBlocked ? (
      <View style={styles.offeringActionRow}>
        <View style={styles.offeringActionButtons}>
          <TouchableOpacity style={[styles.contextChatButton, styles.contextChatButtonInRow, darkMode && styles.darkContextChatButton]} activeOpacity={0.8} onPress={messageAboutOffering}>
            <Ionicons name='chatbubble-ellipses-outline' size={14} color='#fff' style={{ marginRight: 6 }} />
            <Text style={styles.contextChatButtonText}>Message about this offering</Text>
          </TouchableOpacity>
          {typeof onToggleSave === "function" ? <SaveItemButton saved={saved} onPress={onToggleSave} darkMode={darkMode} /> : null}
          <TouchableOpacity
            style={[styles.contextChatButton, styles.contextChatButtonInRow, styles.cartActionButton]}
            activeOpacity={0.8}
            onPress={() =>
              onAddToCart?.({
                expertiseData: expertiseDataForCartModal(exp, profileUid),
                profileData: profileDataForCartModal(profileData),
                profile_uid: profileUid,
              })
            }
          >
            <Ionicons name='cart-outline' size={14} color='#fff' style={{ marginRight: 6 }} />
            <Text style={styles.contextChatButtonText}>Add to Cart</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          style={styles.offeringFlagButton}
          onPress={() => onFlag?.({ uid: offeringUid, title: offeringName || "Offering" })}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel='Report offering'
        >
          <Ionicons name='flag-outline' size={20} color={darkMode ? "#ff8a80" : "#B71C1C"} />
        </TouchableOpacity>
      </View>
    ) : null;

  const ownerCapabilityActions =
    isOwner && offeringUid ? (
      <View style={[styles.offeringOwnerActions, darkMode && styles.offeringOwnerActionsDark]}>
        <PostOwnerStats kind='offering' uid={offeringUid} ownerUid={profileUid} variant='inline' />
        <View style={styles.offeringOwnerActionsSpacer} />
        {findSeekersBtn}
        {canOfferingBeEdited(exp) && typeof onEdit === "function" ? (
          <>
            <TouchableOpacity
              onPress={() => onEdit(offeringUid)}
              style={[styles.offeringOwnerActionButton, styles.offeringOwnerEditButton, darkMode && styles.offeringOwnerEditButtonDark]}
              activeOpacity={0.8}
              accessibilityRole='button'
              accessibilityLabel='Edit offering'
            >
              <ProfileItemEditIcon size={18} tintColor={darkMode ? "#f0c0c0" : "#9e4545"} />
            </TouchableOpacity>
            {typeof onDelete === "function" ? (
              <TouchableOpacity
                onPress={() => onDelete(offeringUid, offeringName || exp.profile_expertise_title)}
                style={[styles.offeringOwnerActionButton, styles.offeringOwnerDeleteButton, darkMode && styles.offeringOwnerDeleteButtonDark]}
                activeOpacity={0.8}
                accessibilityRole='button'
                accessibilityLabel='Delete offering'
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
    offeringTakenDown && (darkMode ? styles.darkTakenDownOfferingCard : styles.takenDownOfferingCard),
  ];

  if (offeringTakenDown && typeof onOpenDetail === "function") {
    return (
      <TouchableOpacity
        ref={ref}
        collapsable={false}
        style={cardShellStyle}
        onPress={onOpenDetail}
        activeOpacity={0.75}
        accessibilityRole='button'
        accessibilityLabel='View taken-down offering details'
      >
        {reorder}
        {offeringBody}
        {messageAboutOfferingBtn}
      </TouchableOpacity>
    );
  }

  return (
    <View ref={ref} collapsable={false} style={cardShellStyle}>
      {reorder}
      {offeringBody}
      {ownerCapabilityActions}
      {messageAboutOfferingBtn}
    </View>
  );
});

export default ProfileCapabilityOfferingCard;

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
    marginBottom: 8,
    gap: 10,
  },
  textColumn: {
    flex: 1,
    minWidth: 0,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 2,
  },
  titleText: {
    fontWeight: "500",
    flex: 1,
  },
  titleSpacer: {
    flex: 1,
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
  offeringStatsColumn: {
    alignItems: "flex-end",
    gap: 2,
  },
  wishResponseLinkText: {
    color: "#800000",
    fontSize: 14,
    fontWeight: "600",
  },
  darkWishResponseLinkText: {
    color: "#c77dff",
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
    marginTop: 8,
  },
  contextChatButtonInRow: {
    marginTop: 0,
  },
  darkContextChatButton: {
    backgroundColor: "#8f47b5",
  },
  cartActionButton: {
    backgroundColor: "#009e98",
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
});
