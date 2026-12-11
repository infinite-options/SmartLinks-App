import React, { useState, useEffect } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, Platform, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import BottomNavBar from "../components/BottomNavBar";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import ExperienceOverviewCard, { SectionCartButton } from "../components/ExperienceOverviewCard";
import ProfileCapabilityOfferingCard from "../components/ProfileCapabilityOfferingCard";
import ProfileVisitorActions from "../components/ProfileVisitorActions";
import AddToCartDetailsModal from "../components/AddToCartDetailsModal";
import { useDarkMode } from "../contexts/DarkModeContext";
import FlagOfferingModal from "../components/FlagOfferingModal";
import { useHeaderCart } from "../components/HeaderCartButton";
import { SL } from "../config/smartLinksTheme";
import {
  acknowledgeOfferingModeration,
  canAcknowledgeTakenDownOffering,
  getOfferingModeratedState,
  isOfferingModeratedBlocked,
  MODERATED_ACKNOWLEDGED,
  MODERATED_TAKEN_DOWN,
} from "../utils/offeringModeration";
import { expertiseCartPersistedFields } from "../utils/offeringCartUtils";
import { upsertExpertiseCartItem } from "../utils/expertiseCartStorage";
import { recordPostView, setPostSaved } from "../utils/feedPost";

const OfferingDetailScreenContent = ({ route, navigation }) => {
  const { expertiseData: initialExpertiseData, profileData, profile_uid, searchState, returnTo, profileState } = route.params || {};
  const { darkMode } = useDarkMode();
  const { cartCount, refreshCart, openCart, headerCartButton } = useHeaderCart(navigation, { returnTo: "Search", searchState });
  const [sectionExpanded, setSectionExpanded] = useState(true);
  const [postSaved, setPostSavedState] = useState(!!route.params?.feedItem?.saved);
  const [currentProfileUid, setCurrentProfileUid] = useState(null);
  const [showCartModal, setShowCartModal] = useState(false);
  const [showFlagModal, setShowFlagModal] = useState(false);
  const [expertiseData, setExpertiseData] = useState(initialExpertiseData);
  const [acknowledging, setAcknowledging] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem("profile_uid").then((uid) => setCurrentProfileUid(uid));
  }, []);

  useEffect(() => {
    setExpertiseData(initialExpertiseData);
  }, [initialExpertiseData]);

  const isOwnExpertise = currentProfileUid && profile_uid === currentProfileUid;
  const moderatedState = getOfferingModeratedState(expertiseData);
  const offeringTakenDown = moderatedState === MODERATED_TAKEN_DOWN;
  const offeringAcknowledged = moderatedState === MODERATED_ACKNOWLEDGED;
  const offeringModeratedBlocked = isOfferingModeratedBlocked(expertiseData);
  const canAcknowledge = isOwnExpertise && canAcknowledgeTakenDownOffering(expertiseData);
  const offering = route.params?.offering || expertiseData;
  const offeringTitle = expertiseData?.title ? String(expertiseData.title).trim() : "";
  const expertiseUid = String(expertiseData?.expertise_uid || expertiseData?.profile_expertise_uid || offering?.profile_expertise_uid || "").trim();
  useEffect(() => { recordPostView("offering", expertiseUid, profile_uid); }, [expertiseUid, profile_uid]);

  const pageBg = darkMode ? "#1a1a1a" : "#D6E6FA";
  const capabilityCardSurface = darkMode ? null : SL.pageBg;
  const capabilitySoftSurface = darkMode ? null : SL.cardBg;

  const handleBack = () => {
    if (returnTo === "Profile" && profileState) {
      navigation.navigate("Profile", profileState);
    } else if (searchState) {
      navigation.navigate("Search", {
        restoreState: true,
        searchState,
      });
    } else {
      navigation.goBack();
    }
  };

  const navigateAfterAcknowledge = () => {
    if (returnTo === "Profile" && profileState) {
      navigation.navigate("Profile", profileState);
    } else if (searchState) {
      navigation.navigate("Search", {
        restoreState: true,
        searchState,
      });
    } else {
      navigation.goBack();
    }
  };

  const submitAcknowledgeTakeDown = async () => {
    if (acknowledging) return;
    setAcknowledging(true);
    try {
      const result = await acknowledgeOfferingModeration({
        profileExpertiseUid: expertiseUid,
        profileUid: profile_uid || currentProfileUid,
      });
      setExpertiseData((prev) => ({
        ...prev,
        profile_expertise_moderated: MODERATED_ACKNOWLEDGED,
        moderation: {
          ...(prev?.moderation || {}),
          moderated: MODERATED_ACKNOWLEDGED,
          status: "acknowledged",
        },
      }));
      const already = result?.already_acknowledged === true || result?.data?.already_acknowledged === true;
      const doneTitle = already ? "Already acknowledged" : "Acknowledged";
      const doneMessage = already
        ? "This offering was already acknowledged and has been removed from your profile."
        : "This offering has been acknowledged and removed from your profile.";
      // Web: Alert.alert button callbacks are unreliable — navigate after a simple alert/confirm.
      if (Platform.OS === "web") {
        window.alert(doneMessage);
        navigateAfterAcknowledge();
      } else {
        Alert.alert(doneTitle, doneMessage, [{ text: "OK", onPress: navigateAfterAcknowledge }]);
      }
    } catch (error) {
      console.error("OfferingDetailScreen - acknowledge failed:", error);
      const message = error?.message || "Failed to acknowledge offering. Please try again.";
      if (Platform.OS === "web") {
        window.alert(message);
      } else {
        Alert.alert("Error", message);
      }
    } finally {
      setAcknowledging(false);
    }
  };

  const handleAcknowledgeTakeDown = () => {
    if (!canAcknowledge || acknowledging) return;
    const confirmMessage =
      "By acknowledging, you confirm you understand this offering was removed for violating our policies. It will be removed from your profile.";
    // On web, Alert.alert multi-button onPress does not fire — same pattern as Settings logout.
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

  const handleAddToCartConfirm = async (modalData) => {
    if (!expertiseData?.expertise_uid || !profile_uid) {
      Alert.alert("Error", "Missing offering or seller information.");
      setShowCartModal(false);
      return;
    }
    try {
      const { quantity: qty, taxRatePct } = modalData;
      const cartKey = `cart_expertise_${expertiseData.expertise_uid}`;
      const sellerDisplayName = [profileData?.firstName, profileData?.lastName].filter(Boolean).join(" ").trim();
      const cartItemDraft = {
        expertise_uid: expertiseData.expertise_uid,
        title: expertiseData.title,
        description: expertiseData.description,
        cost: expertiseData.cost,
        bounty: expertiseData.bounty,
        profile_uid,
        profileData,
        business_name: sellerDisplayName || "",
        itemType: "expertise",
        quantity: qty,
        ...expertiseCartPersistedFields(expertiseData, { taxRatePct }),
        cart_key: cartKey,
        addedAt: new Date().toISOString(),
      };
      const { cartItem, addedQty, mergedQty, capped, maxQty } = await upsertExpertiseCartItem(cartItemDraft);
      await refreshCart();
      setShowCartModal(false);
      const title = expertiseData?.title || "Item";
      const alertMessage = capped && maxQty != null
        ? `Only ${maxQty} available. ${title} is now at ${mergedQty} in your cart (added ${addedQty}).`
        : `${title}: added ${addedQty} — ${mergedQty} now in your cart.`;
      Alert.alert("Added to Cart", alertMessage, [
        { text: "Continue Browsing", style: "cancel" },
        {
          text: "View Cart",
          onPress: () =>
            navigation.navigate("ShoppingCart", {
              cartItems: [cartItem],
              businessName: "Expertise",
              business_uid: profile_uid,
              returnTo: "Search",
              ...(searchState ? { searchState } : {}),
            }),
        },
      ]);
    } catch (error) {
      console.error("OfferingDetailScreen - add to cart failed:", error);
      Alert.alert("Error", "Failed to add to cart. Please try again.");
    }
  };

  const cardOffering = {
    ...(expertiseData || {}),
    ...(offering || {}),
    profile_expertise_moderated: expertiseData?.profile_expertise_moderated ?? offering?.profile_expertise_moderated,
    moderation: expertiseData?.moderation ?? offering?.moderation,
  };

  const saveUid = route.params?.feedItem?.uid || expertiseUid;
  const savePost = async (next) => {
    await setPostSaved({ kind: "offering", uid: saveUid }, next);
    setPostSavedState(next);
  };
  const toggleCardSave = () => {
    if (!saveUid) return;
    const next = !postSaved;
    setPostSavedState(next);
    setPostSaved({ kind: "offering", uid: saveUid }, next).catch(() => setPostSavedState(!next));
  };

  return (
    <View style={[styles.pageContainer, { backgroundColor: pageBg }]}>
      <SmartLinksBrandHeader screen='search' pageTitle='Offering' onBackPress={handleBack} rightButton={headerCartButton} />

      <SafeAreaView edges={["left", "right", "bottom"]} style={[styles.safeArea, { backgroundColor: pageBg }]}>
      <ScrollView style={[styles.container, { backgroundColor: pageBg }]} contentContainerStyle={[styles.content, { backgroundColor: pageBg, flexGrow: 1 }]}>
        {!isOwnExpertise ? (
          <ProfileVisitorActions
            profile={profileData}
            profileUid={profile_uid}
            darkMode={darkMode}
            returnTo='OfferingDetail'
            navigation={navigation}
            saveItem={
              expertiseUid
                ? {
                    kind: "offering",
                    uid: saveUid,
                    saved: postSaved,
                    onToggle: savePost,
                  }
                : null
            }
          />
        ) : null}

        <ExperienceOverviewCard
          title='Offering'
          icon='briefcase'
          iconColor={SL.green}
          iconBg={SL.greenSoft}
          expanded={sectionExpanded}
          onToggle={() => setSectionExpanded((open) => !open)}
          darkMode={darkMode}
          headerRight={<SectionCartButton count={cartCount} onPress={openCart} darkMode={darkMode} />}
        >
          <ProfileCapabilityOfferingCard
            exp={cardOffering}
            profileUid={profile_uid}
            profileData={profileData}
            darkMode={darkMode}
            isOwner={!!isOwnExpertise}
            showVisitorActions={!isOwnExpertise}
            saved={postSaved}
            onToggleSave={toggleCardSave}
            cardSurface={capabilityCardSurface}
            softSurface={capabilitySoftSurface}
            navigation={navigation}
            onAddToCart={() => setShowCartModal(true)}
            onFlag={() => setShowFlagModal(true)}
            onSales={(item) =>
              navigation.navigate("Account", {
                offeringSalesUid: item.profile_expertise_uid || item.expertise_uid,
                offeringSalesToken: Date.now(),
              })
            }
            onResponses={() =>
              navigation.navigate("OfferingResponses", {
                expertiseData,
                profileData,
                profile_uid,
                profileState,
              })
            }
          />
        </ExperienceOverviewCard>

        {isOwnExpertise || offeringModeratedBlocked ? (
          <View style={styles.ownerActionsBlock}>
            <Text style={[styles.ownNotice, darkMode && styles.darkOwnNotice]}>
              {offeringAcknowledged
                ? "You acknowledged this take-down. The offering has been removed from your profile."
                : offeringTakenDown
                  ? "This offering has been taken down. You can view details but cannot edit or sell it."
                  : offeringModeratedBlocked
                    ? "This offering is under moderation review. You can view details but cannot edit or sell it."
                    : "You cannot purchase your own expertise."}
            </Text>
            {isOwnExpertise && canAcknowledge ? (
              <View style={styles.moderationActionRow}>
                <TouchableOpacity
                  style={[styles.moderationActionButton, styles.acknowledgeButton, darkMode && styles.darkAcknowledgeButton, acknowledging && styles.actionDisabled]}
                  onPress={handleAcknowledgeTakeDown}
                  disabled={acknowledging}
                  activeOpacity={0.85}
                >
                  {acknowledging ? (
                    <ActivityIndicator size='small' color='#fff' style={styles.actionIcon} />
                  ) : (
                    <Ionicons name='checkmark-done-outline' size={17} color='#fff' style={styles.actionIcon} />
                  )}
                  <Text style={styles.actionButtonText} numberOfLines={1}>
                    Acknowledge
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.moderationActionButton, styles.termsButton, darkMode && styles.darkTermsButton]}
                  onPress={() => navigation.navigate("TermsAndConditions")}
                  activeOpacity={0.85}
                >
                  <Ionicons name='document-text-outline' size={17} color='#fff' style={styles.actionIcon} />
                  <Text style={styles.actionButtonText} numberOfLines={1}>
                    Terms & Conditions
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        ) : null}
        {!isOwnExpertise && (expertiseData?.profile_expertise_has_skedul || expertiseData?.profile_expertise_skedul_url) ? (
          <View style={styles.bookingNote}>
            <Ionicons name='calendar-outline' size={16} color={darkMode ? "#9cc4f0" : "#4A90E2"} style={styles.actionIcon} />
            <Text style={[styles.bookingNoteText, darkMode && styles.darkBookingNoteText]}>
              After purchasing, book a time from Account → Purchases → this order's receipt.
            </Text>
          </View>
        ) : null}
      </ScrollView>

      <BottomNavBar navigation={navigation} />
      </SafeAreaView>

      <AddToCartDetailsModal
        show={showCartModal}
        setShow={setShowCartModal}
        expertiseData={expertiseData}
        profileData={profileData}
        onAddToCart={handleAddToCartConfirm}
        onCancel={() => setShowCartModal(false)}
      />

      <FlagOfferingModal
        visible={showFlagModal}
        onClose={() => setShowFlagModal(false)}
        targetUid={expertiseUid}
        offeringTitle={offeringTitle}
      />
    </View>
  );
};

export default function OfferingDetailScreen({ route, navigation }) {
  return <OfferingDetailScreenContent route={route} navigation={navigation} />;
}

const styles = StyleSheet.create({
  pageContainer: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 20,
    paddingBottom: 100,
    width: "100%",
    maxWidth: 1100,
    alignSelf: "center",
  },
  card: {
    backgroundColor: "#fff",
    padding: 20,
    marginBottom: 15,
    borderRadius: 12,
    boxShadow: "0px 2px 4px rgba(0, 0, 0, 0.05)",
    ...(Platform.OS !== "web" && { elevation: 2 }),
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: "bold",
    marginBottom: 15,
    color: "#333",
  },
  heroImage: {
    width: "100%",
    height: 180,
    borderRadius: 8,
    marginBottom: 12,
  },
  offeringTitle: {
    fontSize: 24,
    fontWeight: "bold",
    marginBottom: 10,
    color: "#333",
  },
  offeringDescription: {
    fontSize: 16,
    color: "#666",
    lineHeight: 24,
    marginBottom: 12,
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
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    paddingHorizontal: 28,
    borderRadius: 24,
  },
  actionIcon: {
    marginRight: 6,
  },
  messageButton: {
    backgroundColor: "#AF52DE",
  },
  darkMessageButton: {
    backgroundColor: "#8f47b5",
  },
  cartButton: {
    backgroundColor: "#00C7BE",
  },
  darkCartButton: {
    backgroundColor: "#009e98",
  },
  bookingNote: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    marginTop: -8,
    marginBottom: 20,
    paddingHorizontal: 16,
  },
  bookingNoteText: {
    fontSize: 13,
    color: "#4A90E2",
    flexShrink: 1,
  },
  darkBookingNoteText: {
    color: "#9cc4f0",
  },
  actionDisabled: {
    opacity: 0.45,
  },
  actionButtonText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 15,
  },
  ownerActionsBlock: {
    marginTop: 4,
    marginBottom: 20,
  },
  ownNotice: {
    fontSize: 13,
    color: "#6e1010",
    fontStyle: "italic",
    textAlign: "center",
  },
  darkOwnNotice: {
    color: "#e8a0a0",
  },
  moderationActionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 10,
    marginTop: 14,
  },
  moderationActionButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 24,
    minWidth: 150,
  },
  acknowledgeButton: {
    backgroundColor: "#B71C1C",
  },
  darkAcknowledgeButton: {
    backgroundColor: "#8B4545",
  },
  termsButton: {
    backgroundColor: "#AF52DE",
  },
  darkTermsButton: {
    backgroundColor: "#8f47b5",
  },
  darkPageContainer: {
    backgroundColor: "#1a1a1a",
  },
  darkCard: {
    backgroundColor: "#2d2d2d",
  },
  takenDownCard: {
    backgroundColor: "#FFF5F5",
    borderWidth: 1,
    borderColor: "#E57373",
  },
  darkTakenDownCard: {
    backgroundColor: "#3a2a2a",
    borderWidth: 1,
    borderColor: "#8B4545",
  },
  darkCardTitle: {
    color: "#fff",
  },
  darkOfferingTitle: {
    color: "#fff",
  },
  darkOfferingDescription: {
    color: "#cccccc",
  },
  darkDetailsTitle: {
    color: "#fff",
  },
  darkDetailsText: {
    color: "#cccccc",
  },
});
