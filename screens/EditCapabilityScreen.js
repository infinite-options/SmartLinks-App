/**
 * Edit a single Capability (offering) from Profile → Capabilities.
 * Cancel discards; Save persists expertise_info and returns to Profile Capabilities.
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
import ExpertiseSection, {
  validateExpertise,
  validateExpertiseTax,
  validateExpertiseShipping,
  validateExpertiseReturnWindow,
  RETURN_WINDOW_VALIDATION_MESSAGE,
  isOfferingItemReadyToFinish,
} from "../components/ExpertiseSection";
import { TAX_RATE_VALIDATION_MESSAGE } from "../utils/taxValidation";
import { useDarkMode } from "../contexts/DarkModeContext";
import { SL } from "../config/smartLinksTheme";
import { EDIT_PROFILE_PILL, EDIT_PROFILE_PILL_TEXT } from "../utils/editProfileFormChrome";
import { USER_PROFILE_INFO_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { refreshSessionProfileFromNetwork } from "../utils/sessionProfile";
import { getOfferingModeratedState, isOfferingModeratedBlocked, MODERATED_ACKNOWLEDGED } from "../utils/offeringModeration";
import { mapOfferingFormToPayload, mapProfileOfferingToFormItem } from "../utils/offeringResubmission";
import { resolveAudienceLevel, visibilityValueToAudience } from "../components/ConnectionVisibilityPicker";

const PROFILE_PAGE_BG = "#D6E6FA";
const LEAVE_WARNING = "You have unsaved changes. Are you sure you want to leave this page?";
const ProfileScreenAPI = USER_PROFILE_INFO_ENDPOINT;

function splitModeratedExpertise(user, profileUid) {
  const uid = String(profileUid || user?.profile_uid || "").trim();
  const mapped = (user?.expertise || []).map((e) => mapProfileOfferingToFormItem(e, uid));
  const moderated = mapped.filter((e) => isOfferingModeratedBlocked(e) && getOfferingModeratedState(e) !== MODERATED_ACKNOWLEDGED);
  const editable = mapped.filter((e) => !isOfferingModeratedBlocked(e));
  return { moderated, expertise: editable };
}

function appendAudience(payload, audienceKey, value) {
  payload.append(audienceKey, JSON.stringify(visibilityValueToAudience(value)));
}

function createEmptyOfferingFormItem() {
  return {
    profile_expertise_uid: "",
    name: "",
    description: "",
    links: [],
    quantity: "",
    cost: "",
    bounty: "",
    profile_expertise_image: "",
    profile_expertise_image_is_public: 1,
    profile_expertise_start: "",
    profile_expertise_end: "",
    profile_expertise_location: "",
    profile_expertise_latitude: null,
    profile_expertise_longitude: null,
    profile_expertise_city: "",
    profile_expertise_state: "",
    profile_expertise_zip: "",
    profile_expertise_mode: "",
    profile_expertise_is_taxable: 0,
    profile_expertise_tax_rate: "",
    profile_expertise_condition_type: "na",
    profile_expertise_condition_detail: "",
    profile_expertise_bounty_type: "total",
    profile_expertise_new_customers_only: 0,
    profile_expertise_is_returnable: 0,
    profile_expertise_return_window_days: "",
    profile_expertise_shipping: null,
    profile_expertise_shipping_amount: "",
    profile_expertise_shipping_refundable: 0,
    profile_expertise_free_shipping: 0,
    profile_expertise_buyer_pays_shipping: 0,
    profile_expertise_shipping_cost_type: "",
    profile_expertise_qty_unlimited: 1,
    profile_expertise_refund_policy: "",
    isPublic: true,
    visibility: "everyone",
    _expNewImageUri: "",
    _expWebImageFile: null,
    _expOriginalImage: "",
    _expDeleteImageUrl: "",
    _expImageError: false,
  };
}

export default function EditCapabilityScreen({ route, navigation }) {
  const { user: routeUser, profile_uid: routeProfileUid, focusExpertiseUid: focusExpertiseUidParam, createNew: createNewParam } = route.params || {};
  const { darkMode } = useDarkMode();

  const profileUID = String(routeProfileUid || routeUser?.profile_uid || "").trim();
  const focusExpertiseUid = String(focusExpertiseUidParam || "").trim();
  const createNew = !!createNewParam || !focusExpertiseUid;

  const initialSplit = useMemo(() => splitModeratedExpertise(routeUser, profileUID), [routeUser, profileUID]);
  const allExpertiseRef = useRef(initialSplit.expertise);
  const moderatedRef = useRef(initialSplit.moderated);
  const suppressLeavePromptRef = useRef(false);
  const pendingRemoveActionRef = useRef(null);

  const focusedInitial = useMemo(() => {
    if (createNew) return createEmptyOfferingFormItem();
    const list = initialSplit.expertise || [];
    if (focusExpertiseUid) {
      const match = list.find((e) => String(e.profile_expertise_uid || "").trim() === focusExpertiseUid);
      if (match) return match;
    }
    return null;
  }, [initialSplit.expertise, focusExpertiseUid, createNew]);

  const [expertise, setExpertiseState] = useState(() => (focusedInitial ? [JSON.parse(JSON.stringify(focusedInitial))] : []));
  const [isChanged, setIsChanged] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showUnsavedChangesModal, setShowUnsavedChangesModal] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState(null);
  const [expertiseVisibility] = useState(() => resolveAudienceLevel(routeUser?.personal_info || routeUser || {}, "profile_personal_expertise_audience", "everyone"));

  const setExpertise = useCallback((next) => {
    setExpertiseState((prev) => (typeof next === "function" ? next(prev) : next));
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

  const leaveToCapabilities = useCallback(() => {
    suppressLeavePromptRef.current = true;
    setIsChanged(false);
    navigation.replace("Profile", {
      profile_uid: profileUID,
      initialTab: "capabilities",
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
        leaveToCapabilities();
      }
    }, 0);
  }, [navigation, pendingNavigation, leaveToCapabilities]);

  const requestLeave = useCallback(() => {
    if (suppressLeavePromptRef.current) return;
    if (!isChanged) {
      if (navigation.canGoBack()) navigation.goBack();
      else leaveToCapabilities();
      return;
    }
    pendingRemoveActionRef.current = null;
    setPendingNavigation(null);
    setShowUnsavedChangesModal(true);
  }, [isChanged, navigation, leaveToCapabilities]);

  // Same leave guard as EditProfile / Edit Business Profile.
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
    expertise.length > 0 &&
    isOfferingItemReadyToFinish(expertise[0]) &&
    validateExpertise(expertise) &&
    validateExpertiseShipping(expertise) &&
    validateExpertiseTax(expertise) &&
    validateExpertiseReturnWindow(expertise);

  const handleSave = async () => {
    if (!profileUID) {
      Alert.alert("Error", "Profile ID is missing.");
      return;
    }
    if (!expertise[0]) {
      Alert.alert("Error", "Nothing to save.");
      return;
    }
    if (!isChanged) return;
    if (!validateExpertise(expertise)) {
      if (!validateExpertiseShipping(expertise)) {
        Alert.alert(
          "Required Field",
          "Offerings with Delivered mode must have Delivery charge set (Free delivery charge, Buyer pays fixed, or Buyer pays actual). Fixed delivery charge also requires an amount.",
        );
      } else {
        Alert.alert("Required Field", "Please fill in title, description, unit, and Mode (Virtual, Delivered, or In-Person) before saving.");
      }
      return;
    }
    if (!validateExpertiseTax(expertise)) {
      Alert.alert("Required Field", TAX_RATE_VALIDATION_MESSAGE);
      return;
    }
    if (!validateExpertiseReturnWindow(expertise)) {
      Alert.alert("Validation", RETURN_WINDOW_VALIDATION_MESSAGE);
      return;
    }

    const edited = expertise[0];
    const editedUid = String(edited.profile_expertise_uid || "").trim();
    let allEditable = (allExpertiseRef.current || []).map((item) => {
      const uid = String(item.profile_expertise_uid || "").trim();
      return uid && uid === editedUid ? edited : item;
    });
    if (!editedUid) {
      allEditable = [...allEditable, edited];
    } else if (!allEditable.some((item) => String(item.profile_expertise_uid || "").trim() === editedUid)) {
      allEditable.push(edited);
    }

    const moderatedUids = new Set((moderatedRef.current || []).map((e) => e.profile_expertise_uid).filter(Boolean));
    const mergedExpertise = allEditable.filter((e) => !e.profile_expertise_uid || !moderatedUids.has(e.profile_expertise_uid));
    const expertisePayload = mergedExpertise.map(mapOfferingFormToPayload);

    setIsLoading(true);
    try {
      const payload = new FormData();
      payload.append("profile_uid", profileUID);
      appendAudience(payload, "profile_personal_expertise_audience", expertiseVisibility);
      payload.append("expertise_info", JSON.stringify(expertisePayload));

      const isBlobOrDataUri = (uri) => uri && (uri.startsWith("blob:") || uri.startsWith("data:"));
      for (let index = 0; index < mergedExpertise.length; index++) {
        const e = mergedExpertise[index];
        if (e._expDeleteImageUrl) {
          payload.append(`delete_profile_expertise_image_${index}`, e._expDeleteImageUrl);
        }
        const newUri = e._expNewImageUri;
        const webFile = e._expWebImageFile;
        if (!newUri && !(Platform.OS === "web" && webFile)) continue;

        let fileToAppend = null;
        if (Platform.OS === "web" && webFile) {
          fileToAppend = webFile;
        } else if (Platform.OS === "web" && newUri && isBlobOrDataUri(newUri)) {
          try {
            const response = await fetch(newUri);
            const blob = await response.blob();
            fileToAppend = new File([blob], `profile_expertise_image_${index}.jpg`, { type: blob.type || "image/jpeg" });
          } catch (err) {
            console.error("Failed to prepare offering image (web):", err);
          }
        } else if (newUri && (newUri.startsWith("file:") || newUri.startsWith("content:"))) {
          const uriParts = newUri.split(".");
          const fileType = uriParts.length > 1 ? uriParts[uriParts.length - 1].split(/[?#]/)[0] : "jpg";
          const mimeType = ["jpg", "jpeg", "png", "gif", "webp"].includes(fileType.toLowerCase()) ? `image/${fileType === "jpg" ? "jpeg" : fileType}` : "image/jpeg";
          fileToAppend = { uri: newUri, type: mimeType, name: `profile_expertise_image_${index}.${fileType}` };
        } else if (newUri && newUri.startsWith("data:")) {
          try {
            const response = await fetch(newUri);
            const blob = await response.blob();
            fileToAppend = new File([blob], `profile_expertise_image_${index}.jpg`, { type: blob.type || "image/jpeg" });
          } catch (err) {
            console.error("Failed to prepare offering image:", err);
          }
        }
        if (fileToAppend) {
          payload.append(`profile_expertise_image_${index}`, fileToAppend);
        }
      }

      for (let index = 0; index < mergedExpertise.length; index++) {
        const e = mergedExpertise[index];
        const imgPublic = e.profile_expertise_image_is_public === 1 || e.profile_expertise_image_is_public === "1" || e.profile_expertise_image_is_public === true;
        payload.append(`profile_expertise_image_${index}_is_public`, imgPublic ? "1" : "0");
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
        console.warn("EditCapabilityScreen - refreshSessionProfileFromNetwork failed:", e);
      }

      suppressLeavePromptRef.current = true;
      setIsChanged(false);
      navigation.replace("Profile", {
        profile_uid: profileUID,
        initialTab: "capabilities",
      });
    } catch (err) {
      console.error("EditCapabilityScreen save error:", err);
      Alert.alert("Error", err?.message || "Could not save this capability.");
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
        <SmartLinksBrandHeader screen='profile' pageTitle='Edit Capability' onBackPress={requestLeave} />
        <View style={styles.emptyWrap}>
          <Text style={[styles.emptyText, darkMode && styles.emptyTextDark]}>This capability could not be found.</Text>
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
      <SmartLinksBrandHeader screen='profile' pageTitle={createNew ? "Add Offering" : "Edit Offering"} onBackPress={requestLeave} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps='handled'>
          <View style={[styles.sectionCard, darkMode && styles.sectionCardDark]}>
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionIcon, { backgroundColor: "#E8F1FE" }]}>
                <Ionicons name='briefcase-outline' size={16} color={SL.blue} />
              </View>
              <Text style={[styles.sectionTitle, darkMode && styles.sectionTitleDark]}>Offering</Text>
            </View>
            <ExpertiseSection
              expertise={expertise}
              setExpertise={setExpertise}
              visibilityLevel={expertiseVisibility}
              onVisibilityChange={() => {}}
              handleDelete={() => {}}
              profileUid={profileUID}
              profileDefaultAddress={profileDefaultAddress}
              darkMode={darkMode}
              singleItemMode
              disableDelete
              hideFormFooterButtons
              focusExpertiseUid={createNew ? undefined : focusExpertiseUid || focusedInitial.profile_expertise_uid}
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
              accessibilityLabel='Save capability'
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
