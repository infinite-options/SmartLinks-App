/**
 * Edit a single Need (seeking) from Profile → Needs.
 * Cancel discards; Save persists wishes_info and returns to Profile Needs.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Platform,
  KeyboardAvoidingView,
  Modal,
  BackHandler,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import BottomNavBar from "../components/BottomNavBar";
import SeekingSection, {
  validateSeeking,
  validateSeekingShipping,
  validateSeekingReturnWindow,
  RETURN_WINDOW_VALIDATION_MESSAGE,
  isSeekingItemReadyToFinish,
} from "../components/SeekingSection";
import { useDarkMode } from "../contexts/DarkModeContext";
import { SL } from "../config/smartLinksTheme";
import { EDIT_PROFILE_PILL, EDIT_PROFILE_PILL_TEXT } from "../utils/editProfileFormChrome";
import { USER_PROFILE_INFO_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { refreshSessionProfileFromNetwork } from "../utils/sessionProfile";
import { getSeekingModeratedState, isSeekingModeratedBlocked, MODERATED_ACKNOWLEDGED } from "../utils/seekingModeration";
import { mapWishFormToPayload, mapProfileWishToFormItem } from "../utils/wishResubmission";
import { resolveAudienceLevel, visibilityValueToAudience } from "../components/ConnectionVisibilityPicker";

const PROFILE_PAGE_BG = "#D6E6FA";
const LEAVE_WARNING = "You have unsaved changes. Are you sure you want to leave this page?";
const ProfileScreenAPI = USER_PROFILE_INFO_ENDPOINT;

function splitModeratedWishes(user, profileUid) {
  const uid = String(profileUid || user?.profile_uid || "").trim();
  const mapped = (user?.wishes || []).map((w) => mapProfileWishToFormItem(w, uid));
  const moderated = mapped.filter((w) => isSeekingModeratedBlocked(w) && getSeekingModeratedState(w) !== MODERATED_ACKNOWLEDGED);
  const editable = mapped.filter((w) => !isSeekingModeratedBlocked(w));
  return { moderated, wishes: editable };
}

function appendAudience(payload, audienceKey, value) {
  payload.append(audienceKey, JSON.stringify(visibilityValueToAudience(value)));
}

function createEmptyWishFormItem() {
  return {
    profile_wish_uid: "",
    helpNeeds: "",
    details: "",
    amount: "",
    cost: "",
    profile_wish_quantity: "",
    profile_wish_image: "",
    profile_wish_image_is_public: 1,
    profile_wish_start: "",
    profile_wish_end: "",
    profile_wish_bounty_type: "none",
    profile_wish_location: "",
    profile_wish_latitude: null,
    profile_wish_longitude: null,
    profile_wish_city: "",
    profile_wish_state: "",
    profile_wish_zip: "",
    profile_wish_mode: "",
    profile_wish_is_returnable: 0,
    profile_wish_return_window_days: "",
    profile_wish_shipping: null,
    profile_wish_shipping_amount: "",
    profile_wish_shipping_refundable: 0,
    profile_wish_free_shipping: 0,
    profile_wish_buyer_pays_shipping: 0,
    profile_wish_shipping_cost_type: "",
    isPublic: true,
    visibility: "everyone",
    _wishNewImageUri: "",
    _wishWebImageFile: null,
    _wishOriginalImage: "",
    _wishDeleteImageUrl: "",
    _wishImageError: false,
  };
}

export default function EditNeedScreen({ route, navigation }) {
  const { user: routeUser, profile_uid: routeProfileUid, focusWishUid: focusWishUidParam, createNew: createNewParam } = route.params || {};
  const { darkMode } = useDarkMode();

  const profileUID = String(routeProfileUid || routeUser?.profile_uid || "").trim();
  const focusWishUid = String(focusWishUidParam || "").trim();
  const createNew = !!createNewParam || !focusWishUid;

  const initialSplit = useMemo(() => splitModeratedWishes(routeUser, profileUID), [routeUser, profileUID]);
  const allWishesRef = useRef(initialSplit.wishes);
  const moderatedRef = useRef(initialSplit.moderated);
  const suppressLeavePromptRef = useRef(false);
  const pendingRemoveActionRef = useRef(null);

  const focusedInitial = useMemo(() => {
    if (createNew) return createEmptyWishFormItem();
    const list = initialSplit.wishes || [];
    if (focusWishUid) {
      const match = list.find((w) => String(w.profile_wish_uid || "").trim() === focusWishUid);
      if (match) return match;
    }
    return null;
  }, [initialSplit.wishes, focusWishUid, createNew]);

  const [wishes, setWishesState] = useState(() => (focusedInitial ? [JSON.parse(JSON.stringify(focusedInitial))] : []));
  const [isChanged, setIsChanged] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showUnsavedChangesModal, setShowUnsavedChangesModal] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState(null);
  const [wishesVisibility] = useState(() => resolveAudienceLevel(routeUser?.personal_info || routeUser || {}, "profile_personal_wishes_audience", "everyone"));

  const setWishes = useCallback((next) => {
    setWishesState((prev) => (typeof next === "function" ? next(prev) : next));
    setIsChanged(true);
  }, []);

  const profileDefaultAddress = useMemo(
    () => ({
      homeAddress: routeUser?.personal_info?.profile_personal_home_address || routeUser?.homeAddress || "",
      city: routeUser?.city || routeUser?.personal_info?.profile_personal_city || "",
      state: routeUser?.state || routeUser?.personal_info?.profile_personal_state || "",
    }),
    [routeUser],
  );

  const leaveToNeeds = useCallback(() => {
    suppressLeavePromptRef.current = true;
    setIsChanged(false);
    navigation.replace("Profile", {
      profile_uid: profileUID,
      initialTab: "needs",
    });
  }, [navigation, profileUID]);

  const confirmLeave = useCallback(() => {
    const action = pendingRemoveActionRef.current;
    const dest = pendingNavigation;
    setShowUnsavedChangesModal(false);
    setPendingNavigation(null);
    pendingRemoveActionRef.current = null;
    suppressLeavePromptRef.current = true;
    setIsChanged(false);
    setTimeout(() => {
      if (action) {
        navigation.dispatch(action);
      } else if (dest) {
        navigation.navigate(dest);
      } else if (navigation.canGoBack()) {
        navigation.goBack();
      } else {
        leaveToNeeds();
      }
    }, 0);
  }, [navigation, pendingNavigation, leaveToNeeds]);

  const requestLeave = useCallback(() => {
    if (suppressLeavePromptRef.current) return;
    if (!isChanged) {
      if (navigation.canGoBack()) navigation.goBack();
      else leaveToNeeds();
      return;
    }
    pendingRemoveActionRef.current = null;
    setPendingNavigation(null);
    setShowUnsavedChangesModal(true);
  }, [isChanged, navigation, leaveToNeeds]);

  useEffect(() => {
    const unsubscribe = navigation.addListener("beforeRemove", (e) => {
      if (suppressLeavePromptRef.current) return;
      if (!isChanged) return;
      e.preventDefault();
      pendingRemoveActionRef.current = e.data.action;
      setShowUnsavedChangesModal(true);
    });
    return unsubscribe;
  }, [navigation, isChanged]);

  useEffect(() => {
    const handleHardwareBack = () => {
      if (suppressLeavePromptRef.current) return false;
      if (!isChanged) return false;
      pendingRemoveActionRef.current = null;
      setPendingNavigation(null);
      setShowUnsavedChangesModal(true);
      return true;
    };
    if (Platform.OS === "android") {
      const sub = BackHandler.addEventListener("hardwareBackPress", handleHardwareBack);
      return () => sub.remove();
    }
  }, [isChanged]);

  const canSave =
    isChanged &&
    !isLoading &&
    wishes.length > 0 &&
    isSeekingItemReadyToFinish(wishes[0]) &&
    validateSeeking(wishes) &&
    validateSeekingShipping(wishes) &&
    validateSeekingReturnWindow(wishes);

  const handleSave = async () => {
    if (!profileUID) {
      Alert.alert("Error", "Profile ID is missing.");
      return;
    }
    if (!wishes[0]) {
      Alert.alert("Error", "Nothing to save.");
      return;
    }
    if (!isChanged) return;
    if (!validateSeeking(wishes)) {
      if (!validateSeekingShipping(wishes)) {
        Alert.alert(
          "Required Field",
          "Seeking posts with Delivered mode must have Delivery charge set (Free delivery charge, Buyer pays fixed, or Buyer pays actual). Fixed delivery charge also requires an amount.",
        );
      } else {
        Alert.alert("Required Field", "Please fill in title, description, and unit before saving.");
      }
      return;
    }
    if (!validateSeekingReturnWindow(wishes)) {
      Alert.alert("Validation", RETURN_WINDOW_VALIDATION_MESSAGE);
      return;
    }

    const edited = wishes[0];
    const editedUid = String(edited.profile_wish_uid || "").trim();
    let allEditable = (allWishesRef.current || []).map((item) => {
      const uid = String(item.profile_wish_uid || "").trim();
      return uid && uid === editedUid ? edited : item;
    });
    if (!editedUid) {
      allEditable = [...allEditable, edited];
    } else if (!allEditable.some((item) => String(item.profile_wish_uid || "").trim() === editedUid)) {
      allEditable.push(edited);
    }

    const moderatedUids = new Set((moderatedRef.current || []).map((w) => w.profile_wish_uid).filter(Boolean));
    const mergedWishes = allEditable.filter((w) => !w.profile_wish_uid || !moderatedUids.has(w.profile_wish_uid));
    const wishesPayload = mergedWishes.map(mapWishFormToPayload);

    setIsLoading(true);
    try {
      const payload = new FormData();
      payload.append("profile_uid", profileUID);
      appendAudience(payload, "profile_personal_wishes_audience", wishesVisibility);
      payload.append("wishes_info", JSON.stringify(wishesPayload));

      const isBlobOrDataUri = (uri) => uri && (uri.startsWith("blob:") || uri.startsWith("data:"));
      for (let index = 0; index < mergedWishes.length; index++) {
        const w = mergedWishes[index];
        if (w._wishDeleteImageUrl) {
          payload.append(`delete_profile_wish_image_${index}`, w._wishDeleteImageUrl);
        }
        const newUri = w._wishNewImageUri;
        const webFile = w._wishWebImageFile;
        if (!newUri && !(Platform.OS === "web" && webFile)) continue;

        let fileToAppend = null;
        if (Platform.OS === "web" && webFile) {
          fileToAppend = webFile;
        } else if (Platform.OS === "web" && newUri && isBlobOrDataUri(newUri)) {
          try {
            const response = await fetch(newUri);
            const blob = await response.blob();
            fileToAppend = new File([blob], `profile_wish_image_${index}.jpg`, { type: blob.type || "image/jpeg" });
          } catch (err) {
            console.error("Failed to prepare seeking image (web):", err);
          }
        } else if (newUri && (newUri.startsWith("file:") || newUri.startsWith("content:"))) {
          const uriParts = newUri.split(".");
          const fileType = uriParts.length > 1 ? uriParts[uriParts.length - 1].split(/[?#]/)[0] : "jpg";
          const mimeType = ["jpg", "jpeg", "png", "gif", "webp"].includes(fileType.toLowerCase()) ? `image/${fileType === "jpg" ? "jpeg" : fileType}` : "image/jpeg";
          fileToAppend = { uri: newUri, type: mimeType, name: `profile_wish_image_${index}.${fileType}` };
        } else if (newUri && newUri.startsWith("data:")) {
          try {
            const response = await fetch(newUri);
            const blob = await response.blob();
            fileToAppend = new File([blob], `profile_wish_image_${index}.jpg`, { type: blob.type || "image/jpeg" });
          } catch (err) {
            console.error("Failed to prepare seeking image:", err);
          }
        }
        if (fileToAppend) {
          payload.append(`profile_wish_image_${index}`, fileToAppend);
        }
      }

      for (let index = 0; index < mergedWishes.length; index++) {
        const w = mergedWishes[index];
        const imgPublic = w.profile_wish_image_is_public === 1 || w.profile_wish_image_is_public === "1" || w.profile_wish_image_is_public === true;
        payload.append(`profile_wish_image_${index}_is_public`, imgPublic ? "1" : "0");
      }

      const response = await fetch(`${ProfileScreenAPI}?profile_uid=${encodeURIComponent(profileUID)}`, {
        method: "PUT",
        body: payload,
        headers: { Accept: "application/json" },
      });
      const responseJson = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(responseJson?.message || responseJson?.error || `Save failed (${response.status})`);
      }

      try {
        await refreshSessionProfileFromNetwork(profileUID);
      } catch (e) {
        console.warn("EditNeedScreen - refreshSessionProfileFromNetwork failed:", e);
      }

      suppressLeavePromptRef.current = true;
      setIsChanged(false);
      navigation.replace("Profile", {
        profile_uid: profileUID,
        initialTab: "needs",
      });
    } catch (err) {
      console.error("EditNeedScreen save error:", err);
      Alert.alert("Error", err?.message || "Could not save this need.");
    } finally {
      setIsLoading(false);
    }
  };

  const unsavedModal = (
    <Modal
      visible={showUnsavedChangesModal}
      transparent
      animationType='fade'
      onRequestClose={() => {
        setShowUnsavedChangesModal(false);
        setPendingNavigation(null);
        pendingRemoveActionRef.current = null;
      }}
    >
      <View style={styles.modalOverlay}>
        <View style={[styles.modalContainer, darkMode && styles.darkModalContainer]}>
          <Text style={[styles.modalText, darkMode && styles.darkModalText]}>{LEAVE_WARNING}</Text>
          <View style={styles.modalActions}>
            <TouchableOpacity
              style={[styles.modalButton, { backgroundColor: "#999" }]}
              onPress={() => {
                setShowUnsavedChangesModal(false);
                setPendingNavigation(null);
                pendingRemoveActionRef.current = null;
              }}
            >
              <Text style={styles.modalButtonText}>No</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.modalButton, darkMode && styles.darkModalButton]} onPress={confirmLeave}>
              <Text style={styles.modalButtonText}>Yes</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  if (!focusedInitial) {
    return (
      <View style={[styles.page, { backgroundColor: darkMode ? "#1a1a1a" : PROFILE_PAGE_BG }]}>
        <SmartLinksBrandHeader screen='profile' pageTitle='Edit Need' onBackPress={requestLeave} />
        <View style={styles.emptyWrap}>
          <Text style={[styles.emptyText, darkMode && styles.emptyTextDark]}>This need could not be found.</Text>
          <TouchableOpacity style={[styles.cancelPill, darkMode && styles.cancelPillDark]} onPress={requestLeave} activeOpacity={0.8}>
            <Text style={[styles.cancelPillText, darkMode && styles.cancelPillTextDark]}>Back</Text>
          </TouchableOpacity>
        </View>
        <BottomNavBar navigation={navigation} />
        {unsavedModal}
      </View>
    );
  }

  return (
    <View style={[styles.page, { backgroundColor: darkMode ? "#1a1a1a" : PROFILE_PAGE_BG }]}>
      <SmartLinksBrandHeader screen='profile' pageTitle={createNew ? "Add Need" : "Edit Need"} onBackPress={requestLeave} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps='handled'>
          <View style={[styles.sectionCard, darkMode && styles.sectionCardDark]}>
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionIcon, { backgroundColor: SL.orangeSoft }]}>
                <Ionicons name='locate' size={16} color={SL.orange} />
              </View>
              <Text style={[styles.sectionTitle, darkMode && styles.sectionTitleDark]}>Seeking</Text>
            </View>
            <SeekingSection
              wishes={wishes}
              setWishes={setWishes}
              visibilityLevel={wishesVisibility}
              onVisibilityChange={() => {}}
              handleDelete={() => {}}
              profileUid={profileUID}
              profileDefaultAddress={profileDefaultAddress}
              darkMode={darkMode}
              singleItemMode
              disableDelete
              hideFormFooterButtons
              focusWishUid={createNew ? undefined : focusWishUid || focusedInitial.profile_wish_uid}
            />
          </View>

          <View style={styles.footerRow}>
            <TouchableOpacity style={[styles.cancelPill, darkMode && styles.cancelPillDark]} onPress={requestLeave} activeOpacity={0.8} disabled={isLoading}>
              <Text style={[styles.cancelPillText, darkMode && styles.cancelPillTextDark]}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.savePill, (!canSave || isLoading) && styles.savePillDisabled, darkMode && canSave && styles.savePillDark]}
              onPress={handleSave}
              activeOpacity={0.8}
              disabled={!canSave || isLoading}
              accessibilityRole='button'
              accessibilityLabel='Save need'
            >
              {isLoading ? <ActivityIndicator size='small' color='#fff' /> : <Text style={styles.savePillText}>Save</Text>}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <SafeAreaView edges={["bottom"]} style={styles.navSafe}>
        <BottomNavBar
          navigation={navigation}
          onBeforeNavigate={(destination) => {
            if (isChanged) {
              pendingRemoveActionRef.current = null;
              setPendingNavigation(destination);
              setShowUnsavedChangesModal(true);
              return false;
            }
            return true;
          }}
        />
      </SafeAreaView>
      {unsavedModal}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: PROFILE_PAGE_BG },
  flex: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 120 },
  sectionCard: {
    backgroundColor: SL.cardBg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    padding: 14,
  },
  sectionCardDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 12,
  },
  sectionIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: "700",
    color: SL.textPrimary,
  },
  sectionTitleDark: {
    color: "#f5f5f5",
  },
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  emptyText: { fontSize: 15, color: "#666", marginBottom: 16, textAlign: "center" },
  emptyTextDark: { color: "#aaa" },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    marginTop: 16,
    marginBottom: 24,
  },
  cancelPill: {
    ...EDIT_PROFILE_PILL,
    paddingVertical: 8,
    paddingHorizontal: 18,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    backgroundColor: SL.cardBg,
    minWidth: 96,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelPillDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  cancelPillText: {
    ...EDIT_PROFILE_PILL_TEXT,
    fontSize: 13,
    color: "#374151",
  },
  cancelPillTextDark: {
    color: "#e5e7eb",
  },
  savePill: {
    ...EDIT_PROFILE_PILL,
    paddingVertical: 8,
    paddingHorizontal: 22,
    borderRadius: 20,
    backgroundColor: SL.navyDeep,
    minWidth: 96,
    alignItems: "center",
    justifyContent: "center",
  },
  savePillDark: {
    backgroundColor: SL.blue,
  },
  savePillDisabled: {
    backgroundColor: "#ccc",
  },
  savePillText: {
    ...EDIT_PROFILE_PILL_TEXT,
    fontSize: 13,
    color: "#fff",
  },
  navSafe: { backgroundColor: "transparent" },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    justifyContent: "center",
    alignItems: "center",
  },
  modalContainer: {
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 24,
    width: "85%",
    maxWidth: 400,
    alignItems: "center",
  },
  darkModalContainer: {
    backgroundColor: "#2d2d2d",
  },
  modalText: {
    fontSize: 16,
    marginBottom: 16,
    textAlign: "center",
    color: "#000",
  },
  darkModalText: {
    color: "#ffffff",
  },
  modalActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 10,
  },
  modalButton: {
    marginTop: 10,
    backgroundColor: SL.navyDeep,
    borderRadius: 25,
    paddingVertical: 12,
    paddingHorizontal: 30,
    minWidth: 100,
    alignItems: "center",
    justifyContent: "center",
  },
  darkModalButton: {
    backgroundColor: "#4a9eff",
  },
  modalButtonText: {
    color: "#fff",
    fontWeight: "bold",
    fontSize: 16,
  },
});
