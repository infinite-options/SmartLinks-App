// WishDetailScreen.js
import React, { useState, useEffect, useRef } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import PostHostCard from "../components/PostHostCard";
import BottomNavBar from "../components/BottomNavBar";
import { useDarkMode } from "../contexts/DarkModeContext";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { PROFILE_WISH_RESPONSE_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { resolveProfileItemImageUri } from "../utils/resolveProfileItemImageUri";
import ProfileSectionItemImage from "../components/ProfileSectionItemImage";
import SeekingCardDetails from "../components/SeekingCardDetails";
import FlagSeekingModal from "../components/FlagSeekingModal";
import HelpSeekingModal from "../components/HelpSeekingModal";
import ReferSeekingModal from "../components/ReferSeekingModal";
import { buildSeekingReplyContext } from "../utils/chatReplyContext";
import { SL } from "../config/smartLinksTheme";
import SeekingModerationBanner from "../components/SeekingModerationBanner";
import { useHeaderCart } from "../components/HeaderCartButton";
import { wishResponseDisplayMessage } from "../utils/wishResponseMessage";
import FeedPostContext from "../components/FeedPostContext";
import { recordPostView } from "../utils/feedPost";
import PostOwnerStats from "../components/PostOwnerStats";
import {
  acknowledgeSeekingModeration,
  canAcknowledgeTakenDownSeeking,
  fetchSeekingModerationDetail,
  getSeekingModeratedState,
  isSeekingModeratedBlocked,
  MODERATED_ACKNOWLEDGED,
  MODERATED_TAKEN_DOWN,
  normalizeSeekingReviewDetail,
} from "../utils/seekingModeration";

const formatDateForDisplay = (value) => {
  if (!value || typeof value !== "string" || value.trim() === "") return "";
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const [, y, m, d] = match;
    return `${parseInt(m, 10)}/${parseInt(d, 10)}/${y}`;
  }
  return trimmed;
};

const WishDetailScreenContent = ({ route, navigation }) => {
  const { wishData: initialWishData, profileData, profile_uid, searchState, returnTo, profileState } = route.params;
  const { darkMode } = useDarkMode();
  const { headerCartButton } = useHeaderCart(navigation, { returnTo: "Search", searchState });
  const [currentProfileUid, setCurrentProfileUid] = useState(null);
  const [wishData, setWishData] = useState(initialWishData);
  const [showFlagModal, setShowFlagModal] = useState(false);
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [referModalOpen, setReferModalOpen] = useState(false);
  const [acknowledging, setAcknowledging] = useState(false);
  const [existingResponses, setExistingResponses] = useState([]);
  const [responsesVersion, setResponsesVersion] = useState(0);
  const openedInitialHelp = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem("profile_uid").then((uid) => setCurrentProfileUid(uid));
  }, []);

  useEffect(() => {
    setWishData(initialWishData);
  }, [initialWishData]);

  const isOwnWish = currentProfileUid && profile_uid === currentProfileUid;
  const moderatedState = getSeekingModeratedState(wishData);
  const seekingTakenDown = moderatedState === MODERATED_TAKEN_DOWN;
  const seekingAcknowledged = moderatedState === MODERATED_ACKNOWLEDGED;
  const seekingModeratedBlocked = isSeekingModeratedBlocked(wishData);
  const canAcknowledge = isOwnWish && canAcknowledgeTakenDownSeeking(wishData);
  const wishUid = String(wishData?.wish_uid || wishData?.profile_wish_uid || wishData?.profile_wish_id || "").trim();
  const seekingTitle = wishData?.title ? String(wishData.title).trim() : "";
  useEffect(() => { recordPostView("seeking", wishUid, profile_uid); }, [wishUid, profile_uid]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const wishId = String(wishData?.wish_uid || wishData?.profile_wish_id || "").trim();
      const profileUid = (await AsyncStorage.getItem("profile_uid"))?.trim();
      if (!wishId || !profileUid) {
        if (!cancelled) setExistingResponses([]);
        return;
      }
      try {
        const res = await fetch(`${PROFILE_WISH_RESPONSE_ENDPOINT}/${encodeURIComponent(profileUid)}`);
        const json = await res.json();
        const rows = Array.isArray(json?.data) ? json.data : [];
        const matches = rows.filter((row) => String(row.wr_profile_wish_id || "").trim() === wishId).sort((a, b) => String(b.wr_datetime || "").localeCompare(String(a.wr_datetime || "")));
        if (!cancelled) setExistingResponses(matches);
      } catch (e) {
        console.warn("[WishDetailScreen] fetchMyWishResponse failed:", e);
        if (!cancelled) setExistingResponses([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [wishData?.wish_uid, wishData?.profile_wish_id, wishData?.profile_wish_uid, responsesVersion]);

  useEffect(() => {
    if (!currentProfileUid || !profile_uid || currentProfileUid !== profile_uid || !wishUid) return;
    if (getSeekingModeratedState(wishData) !== MODERATED_TAKEN_DOWN) return;
    if (canAcknowledgeTakenDownSeeking(wishData)) return;

    const mod = wishData?.moderation || {};
    const hasRejectionMeta =
      mod?.resubmissionStatus ||
      mod?.resubmission_status ||
      mod?.status === "rejected" ||
      mod?.rejectionNote ||
      mod?.rejection_note;
    if (hasRejectionMeta) return;

    let cancelled = false;
    (async () => {
      try {
        const detail = await fetchSeekingModerationDetail(wishUid);
        if (cancelled) return;
        const { seeking, moderation } = normalizeSeekingReviewDetail(detail);
        setWishData((prev) => ({
          ...prev,
          profile_wish_moderated: seeking?.profile_wish_moderated ?? prev?.profile_wish_moderated,
          moderation: {
            ...(prev?.moderation || {}),
            ...(seeking?.moderation || {}),
            ...(moderation || {}),
          },
        }));
      } catch (e) {
        console.warn("[WishDetailScreen] fetch moderation detail failed:", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentProfileUid, profile_uid, wishUid, wishData?.profile_wish_moderated, wishData?.moderation]);

  const navigateAfterAcknowledge = () => {
    if (returnTo === "Profile" && profileState) {
      navigation.navigate("Profile", profileState);
    } else if (searchState) {
      navigation.navigate("Search", { restoreState: true, searchState });
    } else {
      navigation.goBack();
    }
  };

  const submitAcknowledgeTakeDown = async () => {
    if (acknowledging) return;
    setAcknowledging(true);
    try {
      const result = await acknowledgeSeekingModeration({
        profileWishUid: wishUid,
        profileUid: profile_uid || currentProfileUid,
      });
      setWishData((prev) => ({
        ...prev,
        profile_wish_moderated: MODERATED_ACKNOWLEDGED,
        moderation: {
          ...(prev?.moderation || {}),
          moderated: MODERATED_ACKNOWLEDGED,
          status: "acknowledged",
        },
      }));
      const already = result?.already_acknowledged === true || result?.data?.already_acknowledged === true;
      const doneTitle = already ? "Already acknowledged" : "Acknowledged";
      const doneMessage = already
        ? "This seeking post was already acknowledged and has been removed from your profile."
        : "This seeking post has been acknowledged and removed from your profile.";
      if (Platform.OS === "web") {
        window.alert(doneMessage);
        navigateAfterAcknowledge();
      } else {
        Alert.alert(doneTitle, doneMessage, [{ text: "OK", onPress: navigateAfterAcknowledge }]);
      }
    } catch (error) {
      console.error("WishDetailScreen - acknowledge failed:", error);
      Alert.alert("Error", error?.message || "Failed to acknowledge take-down.");
    } finally {
      setAcknowledging(false);
    }
  };

  const handleAcknowledgeTakeDown = () => {
    if (!canAcknowledge || acknowledging) return;
    const confirmMessage =
      "By acknowledging, you confirm you understand this seeking post was removed for violating our policies. It will be removed from your profile.";
    if (Platform.OS === "web") {
      if (window.confirm(`Acknowledge take-down\n\n${confirmMessage}`)) {
        submitAcknowledgeTakeDown();
      }
      return;
    }
    Alert.alert("Acknowledge take-down", confirmMessage, [
      { text: "Cancel", style: "cancel" },
      { text: "Acknowledge", style: "destructive", onPress: submitAcknowledgeTakeDown },
    ]);
  };

  // Create user object for MiniCard
  const userForMiniCard = {
    firstName: profileData?.firstName || "",
    lastName: profileData?.lastName || "",
    email: profileData?.email || "",
    phoneNumber: profileData?.phone || "",
    profileImage: profileData?.image || "",
    tagLine: profileData?.tagLine || "",
    emailIsPublic: profileData?.emailIsPublic || false,
    phoneIsPublic: profileData?.phoneIsPublic || false,
    tagLineIsPublic: profileData?.tagLineIsPublic || false,
    imageIsPublic: profileData?.imageIsPublic || false,
  };

  useEffect(() => {
    if (openedInitialHelp.current || !currentProfileUid || currentProfileUid === profile_uid || seekingModeratedBlocked) return;
    const initial = route.params?.initialHelpType;
    if (initial !== "refer" && initial !== "help") return;
    openedInitialHelp.current = true;
    if (initial === "refer") setReferModalOpen(true);
    else setHelpModalOpen(true);
  }, [currentProfileUid, profile_uid, seekingModeratedBlocked, route.params?.initialHelpType]);

  const handleMessagePress = () => {
    if (!profile_uid) return;
    const seekingLabel = seekingTitle || "Seeking";
    navigation.navigate("Chat", {
      other_uid: profile_uid,
      other_name: [profileData?.firstName, profileData?.lastName].filter(Boolean).join(" ").trim() || "Chat",
      other_image: profileData?.imageIsPublic && profileData?.image ? profileData.image : null,
      reply_context: buildSeekingReplyContext({
        label: `Need: ${seekingLabel}`,
        profileWishUid: wishUid,
        draftText: `Hi! About "${seekingLabel}": `,
      }),
    });
  };


  const handleBack = () => {
    // Return to Profile screen if that's where we came from
    if (returnTo === "Profile" && profileState) {
      console.log("🔙 Returning to Profile with preserved state:", profileState);
      navigation.navigate("Profile", profileState);
    } else if (searchState) {
      // Return to Search screen with preserved state
      console.log("🔙 Returning to Search with preserved state:", searchState);
      navigation.navigate("Search", {
        restoreState: true,
        searchState: searchState,
      });
    } else {
      navigation.goBack();
    }
  };

  return (
    <View style={[styles.pageContainer, darkMode && styles.darkPageContainer]}>
      <SmartLinksBrandHeader screen='profile' pageTitle='Seeking' onBackPress={handleBack} rightButton={headerCartButton} />

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* User MiniCard - Clickable */}
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() => {
            console.log("🏢 Navigating to Profile from MiniCard in WishDetail");
            if (profile_uid) {
              navigation.navigate("Profile", {
                profile_uid: profile_uid,
                returnTo: returnTo === "Profile" ? "WishDetail" : "WishDetail",
                wishDetailState: {
                  wishData,
                  profileData,
                  profile_uid,
                  searchState,
                  returnTo,
                  profileState,
                },
              });
            }
          }}
        >
          <PostHostCard user={userForMiniCard} subtitle='Seeking' isOwn={isOwnWish} />
        </TouchableOpacity>
        {route.params?.feedItem ? <FeedPostContext item={route.params.feedItem} navigation={navigation} /> : null}
        <PostOwnerStats kind='seeking' uid={wishUid} ownerUid={profile_uid} />

        {/* Wish Description */}
        <View
          style={[
            styles.card,
            darkMode && styles.darkCard,
            seekingTakenDown && (darkMode ? styles.darkTakenDownCard : styles.takenDownCard),
          ]}
        >
          {isOwnWish && seekingModeratedBlocked ? <SeekingModerationBanner item={wishData} darkMode={darkMode} /> : null}

          <View style={styles.seekingHead}>
            <ProfileSectionItemImage
              section='seeking'
              imageUri={resolveProfileItemImageUri(wishData?.profile_wish_image, profile_uid)}
              imageIsPublic={wishData?.profile_wish_image_is_public}
              size={56}
              darkMode={darkMode}
            />
            <View style={styles.seekingHeadText}>
              {wishData?.title ? <Text style={[styles.wishTitle, darkMode && styles.darkWishTitle]}>{wishData.title}</Text> : null}
              {wishData?.description ? <Text style={[styles.wishDescription, darkMode && styles.darkWishDescription]}>{wishData.description}</Text> : null}
            </View>
          </View>

          {/* Wish Details */}
          {wishData?.details && (
            <View style={styles.detailsContainer}>
              <Text style={[styles.detailsTitle, darkMode && styles.darkDetailsTitle]}>Seeking Details</Text>
              <Text style={[styles.detailsText, darkMode && styles.darkDetailsText]}>{wishData.details}</Text>
            </View>
          )}

          <SeekingCardDetails seeking={wishData} darkMode={darkMode} softSurfaceColor={darkMode ? null : SL.pageBg} />

          {isOwnWish || seekingModeratedBlocked ? (
            <View style={styles.ownerActionsBlock}>
              <Text style={[styles.ownNotice, darkMode && styles.darkOwnNotice]}>
                {seekingAcknowledged
                  ? "You acknowledged this take-down. The seeking post has been removed from your profile."
                  : seekingTakenDown
                    ? "This seeking post has been taken down. You can view details but cannot edit or receive responses."
                    : seekingModeratedBlocked
                      ? "This seeking post is under moderation review. You can view details but cannot edit or receive responses."
                      : "You cannot respond to your own seeking post."}
              </Text>
              {isOwnWish && canAcknowledge ? (
                <View style={styles.moderationActionRow}>
                  <TouchableOpacity
                    style={[styles.moderationActionButton, styles.acknowledgeButton, darkMode && styles.darkAcknowledgeButton, acknowledging && styles.actionDisabled]}
                    onPress={handleAcknowledgeTakeDown}
                    disabled={acknowledging}
                    activeOpacity={0.85}
                  >
                    {acknowledging ? (
                      <ActivityIndicator size='small' color='#fff' style={{ marginRight: 6 }} />
                    ) : (
                      <Ionicons name='checkmark-done-outline' size={17} color='#fff' style={{ marginRight: 6 }} />
                    )}
                    <Text style={styles.moderationActionButtonText}>Acknowledge</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.moderationActionButton, styles.termsButton, darkMode && styles.darkTermsButton]}
                    onPress={() => navigation.navigate("TermsAndConditions")}
                    activeOpacity={0.85}
                  >
                    <Ionicons name='document-text-outline' size={17} color='#fff' style={{ marginRight: 6 }} />
                    <Text style={styles.moderationActionButtonText}>Terms & Conditions</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          ) : (
            <View style={styles.seekingActionRow}>
              <View style={styles.seekingActionButtons}>
                <TouchableOpacity
                  style={[styles.pillButton, darkMode && styles.darkMessageButton, !profile_uid && styles.actionDisabled]}
                  onPress={handleMessagePress}
                  disabled={!profile_uid}
                  activeOpacity={0.85}
                  accessibilityRole='button'
                  accessibilityLabel='Message about this need'
                >
                  <Ionicons name='chatbubble-ellipses-outline' size={14} color='#fff' style={styles.pillIcon} />
                  <Text style={styles.pillButtonText}>Message</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.pillButton, styles.helpButton, darkMode && styles.darkHelpButton]}
                  onPress={() => setHelpModalOpen(true)}
                  activeOpacity={0.85}
                  accessibilityRole='button'
                  accessibilityLabel='I can help with this need'
                >
                  <Ionicons name='hand-left-outline' size={14} color='#fff' style={styles.pillIcon} />
                  <Text style={styles.pillButtonText}>I can help</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.pillButton, styles.referButton, darkMode && styles.darkReferButton]}
                  onPress={() => setReferModalOpen(true)}
                  activeOpacity={0.85}
                  accessibilityRole='button'
                  accessibilityLabel='Refer someone for this need'
                >
                  <Ionicons name='people-outline' size={14} color='#fff' style={styles.pillIcon} />
                  <Text style={styles.pillButtonText}>Refer Someone</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={styles.flagButton}
                onPress={() => setShowFlagModal(true)}
                disabled={!wishUid}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole='button'
                accessibilityLabel='Report seeking'
              >
                <Ionicons name='flag-outline' size={20} color={darkMode ? "#ff8a80" : "#B71C1C"} />
              </TouchableOpacity>
            </View>
          )}
        </View>

        {existingResponses.length > 0 && (
          <View style={[styles.card, darkMode && styles.darkCard]}>
            <Text style={[styles.cardTitle, darkMode && styles.darkCardTitle]}>
              {existingResponses.length === 1 ? "Your Response" : "Your Responses"}
              {existingResponses.length === 1 && existingResponses[0].wr_datetime ? ` · ${formatDateForDisplay(existingResponses[0].wr_datetime)}` : ""}
            </Text>
            {existingResponses.map((response, index) => (
              <View
                key={response.wish_response_uid || `${response.wr_datetime || "response"}-${index}`}
                style={[styles.existingResponseEntry, index > 0 && styles.existingResponseEntryBorder, darkMode && index > 0 && styles.darkExistingResponseEntryBorder]}
              >
                {existingResponses.length > 1 && response.wr_datetime ? (
                  <Text style={[styles.existingResponseDate, darkMode && styles.darkExistingResponseDate]}>{formatDateForDisplay(response.wr_datetime)}</Text>
                ) : null}
                <Text style={[styles.existingResponseType, darkMode && styles.darkExistingResponseType]}>{response.wr_type === "refer" ? "I am referring someone else" : "I can help"}</Text>
                {(() => {
                  const messageText = wishResponseDisplayMessage(response.wr_responder_note);
                  return messageText ? (
                    <Text style={[styles.existingResponseNote, darkMode && styles.darkExistingResponseNote]}>{messageText}</Text>
                  ) : (
                    <Text style={[styles.existingResponseNote, styles.existingResponseNoteMuted, darkMode && styles.darkExistingResponseNoteMuted]}>No message</Text>
                  );
                })()}
              </View>
            ))}
          </View>
        )}

      </ScrollView>

      <FlagSeekingModal
        visible={showFlagModal}
        onClose={() => setShowFlagModal(false)}
        targetUid={wishUid}
        seekingTitle={seekingTitle}
      />
      <HelpSeekingModal
        visible={helpModalOpen}
        onClose={() => setHelpModalOpen(false)}
        wishUid={wishUid}
        seekingTitle={seekingTitle}
        onSubmitted={() => setResponsesVersion((n) => n + 1)}
      />
      <ReferSeekingModal
        visible={referModalOpen}
        onClose={() => setReferModalOpen(false)}
        wishUid={wishUid}
        seekingTitle={seekingTitle}
        onSubmitted={() => setResponsesVersion((n) => n + 1)}
      />

      <BottomNavBar navigation={navigation} />
    </View>
  );
};

export default function WishDetailScreen({ route, navigation }) {
  return <WishDetailScreenContent route={route} navigation={navigation} />;
}

const styles = StyleSheet.create({
  pageContainer: {
    flex: 1,
    backgroundColor: "#F5F5F5",
  },
  container: {
    flex: 1,
    backgroundColor: "#F5F5F5",
  },
  content: {
    padding: 20,
    paddingBottom: 100,
    width: "100%",
    maxWidth: 1100,
    alignSelf: "center",
  },
  card: {
    backgroundColor: SL.cardBg,
    padding: 16,
    marginBottom: 15,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: SL.cardBorder,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: "bold",
    marginBottom: 15,
    color: "#333",
  },
  seekingHead: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginBottom: 8,
  },
  seekingHeadText: {
    flex: 1,
    minWidth: 0,
  },
  wishTitle: {
    fontSize: 16,
    fontWeight: "600",
    marginBottom: 2,
    color: "#333",
  },
  wishDescription: {
    fontSize: 15,
    color: "#666",
    lineHeight: 22,
  },
  pricingContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 10,
  },
  pricingRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  wishBountyContainer: {
    flexDirection: "row",
    alignItems: "center",
  },
  moneyBagIconContainer: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#FFCD3C",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 6,
  },
  moneyBagDollarSymbol: {
    fontSize: 12,
    fontWeight: "bold",
    color: "#ffffff",
  },
  bountyEmojiIcon: {
    fontSize: 20,
    marginRight: 6,
  },
  pricingLabel: {
    fontSize: 16,
    color: "#666",
    fontWeight: "500",
  },
  detailsContainer: {
    marginTop: 8,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: "#eee",
    marginBottom: 4,
  },
  detailsTitle: {
    fontSize: 16,
    fontWeight: "bold",
    marginBottom: 10,
    color: "#333",
  },
  detailsText: {
    fontSize: 14,
    color: "#666",
    lineHeight: 20,
  },
  existingResponseType: {
    fontSize: 15,
    fontWeight: "600",
    color: "#4F8A8B",
    marginBottom: 10,
  },
  existingResponseEntry: {
    marginBottom: 4,
  },
  existingResponseEntryBorder: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: "#eee",
  },
  existingResponseDate: {
    fontSize: 14,
    fontWeight: "600",
    color: "#666",
    marginBottom: 6,
  },
  existingResponseNote: {
    fontSize: 15,
    color: "#333",
    lineHeight: 22,
  },
  existingResponseNoteMuted: {
    color: "#888",
    fontStyle: "italic",
  },
  seekingActionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 14,
  },
  seekingActionButtons: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  pillButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#AF52DE",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 16,
  },
  darkMessageButton: {
    backgroundColor: "#8f47b5",
  },
  helpButton: {
    backgroundColor: "#18884A",
  },
  darkHelpButton: {
    backgroundColor: "#146b3a",
  },
  referButton: {
    backgroundColor: "#4F8A8B",
  },
  darkReferButton: {
    backgroundColor: "#3D6B6C",
  },
  pillIcon: {
    marginRight: 6,
  },
  pillButtonText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 12,
    flexShrink: 1,
  },
  flagButton: {
    justifyContent: "center",
    alignItems: "center",
    padding: 4,
    flexShrink: 0,
  },
  actionDisabled: {
    opacity: 0.45,
  },
  // Dark mode styles
  darkPageContainer: {
    backgroundColor: "#1a1a1a",
  },
  darkCard: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  darkCardTitle: {
    color: "#fff",
  },
  darkWishTitle: {
    color: "#fff",
  },
  darkWishDescription: {
    color: "#cccccc",
  },
  darkPricingLabel: {
    color: "#cccccc",
  },
  darkDetailsTitle: {
    color: "#fff",
  },
  darkDetailsText: {
    color: "#cccccc",
  },
  darkExistingResponseType: {
    color: "#7eb8b9",
  },
  darkExistingResponseEntryBorder: {
    borderTopColor: "#404040",
  },
  darkExistingResponseDate: {
    color: "#aaa",
  },
  darkExistingResponseNote: {
    color: "#e0e0e0",
  },
  darkExistingResponseNoteMuted: {
    color: "#888",
  },
  takenDownCard: {
    borderWidth: 1,
    borderColor: "#F5C6C6",
    backgroundColor: "#FFFAFA",
  },
  darkTakenDownCard: {
    borderColor: "#664444",
    backgroundColor: "#3a2a2a",
  },
  ownerActionsBlock: {
    marginTop: 14,
  },
  ownNotice: {
    fontSize: 14,
    lineHeight: 20,
    color: "#555",
    marginBottom: 12,
    textAlign: "center",
  },
  darkOwnNotice: {
    color: "#ccc",
  },
  moderationActionRow: {
    flexDirection: "row",
    gap: 10,
    justifyContent: "center",
  },
  moderationActionButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  moderationActionButtonText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 13,
  },
  acknowledgeButton: {
    backgroundColor: "#18884A",
  },
  darkAcknowledgeButton: {
    backgroundColor: "#2E7D32",
  },
  termsButton: {
    backgroundColor: "#4B2E83",
  },
  darkTermsButton: {
    backgroundColor: "#6A4C9C",
  },
});
