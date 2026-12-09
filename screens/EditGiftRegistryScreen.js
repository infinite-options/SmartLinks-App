/**
 * Edit Gift Registry from Profile → Needs.
 * Cancel discards; Save persists gift_registry_info and returns to Profile Needs.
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
import GiftRegistrySection, { validateGiftRegistry } from "../components/GiftRegistrySection";
import { useDarkMode } from "../contexts/DarkModeContext";
import { SL } from "../config/smartLinksTheme";
import { EDIT_PROFILE_PILL, EDIT_PROFILE_PILL_TEXT } from "../utils/editProfileFormChrome";
import { USER_PROFILE_INFO_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { refreshSessionProfileFromNetwork } from "../utils/sessionProfile";
import { resolveAudienceLevel, resolveVisibilityLevel, parseVisibilityValue, visibilityValueToAudience } from "../components/ConnectionVisibilityPicker";

const PROFILE_PAGE_BG = "#D6E6FA";
const LEAVE_WARNING = "You have unsaved changes. Are you sure you want to leave this page?";
const ProfileScreenAPI = USER_PROFILE_INFO_ENDPOINT;

function mapGiftRegistryEntryFromApi(e) {
  const costRaw = e.approxCost ?? e.profile_gift_approx_cost;
  const qtyRaw = e.quantity ?? e.profile_gift_quantity;
  const visibility =
    e.visibility || resolveVisibilityLevel(e, "profile_gift_visibility", "profile_gift_is_public", "profile_gift_visibility_circles", "profile_gift_visibility_degrees");
  const isPublic = e.isPublic !== undefined ? !!e.isPublic : e.profile_gift_is_public === 1 || e.profile_gift_is_public === "1" || visibility !== "only_me";
  return {
    profile_gift_uid: e.profile_gift_uid || "",
    name: e.name || e.profile_gift_name || "",
    description: e.description || e.profile_gift_description || "",
    approxCost: costRaw === null || costRaw === undefined || costRaw === "" ? "" : String(costRaw),
    unit: e.unit || e.profile_gift_unit || "",
    productLink: e.productLink || e.profile_gift_product_link || "",
    quantity: qtyRaw === null || qtyRaw === undefined || qtyRaw === "" ? "" : String(qtyRaw),
    isPublic,
    visibility: visibility || (isPublic ? "everyone" : "only_me"),
  };
}

function appendAudience(payload, audienceKey, value) {
  payload.append(audienceKey, JSON.stringify(visibilityValueToAudience(value)));
}

function mapGiftToPayload(entry) {
  const parsed = parseVisibilityValue(entry.visibility || (entry.isPublic ? "everyone" : "only_me"));
  const scope = parsed.level;
  const degrees = parsed.degrees;
  const circleTypes = parsed.circleTypes;
  const isPublicValue = scope === "only_me" ? 0 : 1;
  const visibilityLevel = scope === "only_me" ? "only_me" : degrees.length > 0 ? `degree${Math.max(...degrees)}` : "everyone";
  const base = {
    name: entry.name || "",
    description: entry.description || "",
    approxCost: entry.approxCost === "" || entry.approxCost == null ? "" : String(entry.approxCost),
    unit: entry.unit || "",
    productLink: entry.productLink || "",
    quantity: entry.quantity === "" || entry.quantity == null ? "" : String(entry.quantity),
    isPublic: isPublicValue,
    profile_gift_is_public: isPublicValue,
    profile_gift_visibility: visibilityLevel,
    profile_gift_visibility_degrees: degrees.join(","),
    profile_gift_visibility_circles: circleTypes.join(","),
  };
  if (entry.profile_gift_uid) {
    return { profile_gift_uid: entry.profile_gift_uid, ...base };
  }
  return base;
}

export default function EditGiftRegistryScreen({ route, navigation }) {
  const { user: routeUser, profile_uid: routeProfileUid } = route.params || {};
  const { darkMode } = useDarkMode();

  const profileUID = String(routeProfileUid || routeUser?.profile_uid || "").trim();
  const initialEntries = useMemo(() => {
    const rows = routeUser?.giftRegistry || routeUser?.gift_registry || [];
    return Array.isArray(rows) ? rows.map(mapGiftRegistryEntryFromApi) : [];
  }, [routeUser]);

  const [giftRegistry, setGiftRegistryState] = useState(() => JSON.parse(JSON.stringify(initialEntries)));
  const [deletedGiftUids, setDeletedGiftUids] = useState([]);
  const [isChanged, setIsChanged] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showUnsavedChangesModal, setShowUnsavedChangesModal] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState(null);
  const [giftRegistryVisibility, setGiftRegistryVisibility] = useState(() =>
    resolveAudienceLevel(routeUser?.personal_info || routeUser || {}, "profile_personal_gift_registry_audience", "everyone"),
  );

  const suppressLeavePromptRef = useRef(false);
  const pendingRemoveActionRef = useRef(null);

  const setGiftRegistry = useCallback((next) => {
    setGiftRegistryState((prev) => (typeof next === "function" ? next(prev) : next));
    setIsChanged(true);
  }, []);

  const handleVisibilityChange = useCallback((level) => {
    setGiftRegistryVisibility(level);
    setIsChanged(true);
  }, []);

  const handleDelete = useCallback((index) => {
    setGiftRegistryState((prev) => {
      const deletedEntry = prev[index];
      if (deletedEntry?.profile_gift_uid) {
        setDeletedGiftUids((uids) => [...uids, deletedEntry.profile_gift_uid]);
      }
      return prev.filter((_, i) => i !== index);
    });
    setIsChanged(true);
  }, []);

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

  const canSave = isChanged && !isLoading && validateGiftRegistry(giftRegistry);

  const handleSave = async () => {
    if (!profileUID) {
      Alert.alert("Error", "Profile ID is missing.");
      return;
    }
    if (!validateGiftRegistry(giftRegistry)) {
      Alert.alert("Required Field", "Please enter a name for every gift registry item before saving.");
      return;
    }

    setIsLoading(true);
    try {
      const payload = new FormData();
      payload.append("profile_uid", profileUID);
      appendAudience(payload, "profile_personal_gift_registry_audience", giftRegistryVisibility);
      payload.append("gift_registry_info", JSON.stringify(giftRegistry.map(mapGiftToPayload)));
      if (deletedGiftUids.length > 0) {
        payload.append("delete_gift_registry_entries", JSON.stringify(deletedGiftUids));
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
        console.warn("EditGiftRegistryScreen - refreshSessionProfileFromNetwork failed:", e);
      }

      suppressLeavePromptRef.current = true;
      setIsChanged(false);
      navigation.replace("Profile", {
        profile_uid: profileUID,
        initialTab: "needs",
      });
    } catch (err) {
      console.error("EditGiftRegistryScreen save error:", err);
      Alert.alert("Error", err?.message || "Could not save gift registry.");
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

  return (
    <View style={[styles.page, { backgroundColor: darkMode ? "#1a1a1a" : PROFILE_PAGE_BG }]}>
      <SmartLinksBrandHeader screen='profile' pageTitle='Edit Gift Registry' onBackPress={requestLeave} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps='handled'>
          <View style={[styles.sectionCard, darkMode && styles.sectionCardDark]}>
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionIcon, { backgroundColor: "#FCE4EC" }]}>
                <Ionicons name='gift' size={16} color={SL.pink} />
              </View>
              <Text style={[styles.sectionTitle, darkMode && styles.sectionTitleDark]}>Gift Registry</Text>
            </View>
            <GiftRegistrySection
              giftRegistry={giftRegistry}
              setGiftRegistry={setGiftRegistry}
              visibilityLevel={giftRegistryVisibility}
              onVisibilityChange={handleVisibilityChange}
              handleDelete={handleDelete}
              darkMode={darkMode}
              hideSectionHeader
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
              accessibilityLabel='Save gift registry'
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
