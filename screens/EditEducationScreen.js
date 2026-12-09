/**
 * Edit a single Education entry from Profile → Experience.
 * Cancel discards; Save persists education_info and returns to Profile Experience.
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
import EducationSection from "../components/EducationSection";
import { useDarkMode } from "../contexts/DarkModeContext";
import { SL } from "../config/smartLinksTheme";
import { EDIT_PROFILE_PILL, EDIT_PROFILE_PILL_TEXT } from "../utils/editProfileFormChrome";
import { USER_PROFILE_INFO_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { refreshSessionProfileFromNetwork } from "../utils/sessionProfile";
import { resolveProfileItemImageUri, isRemoteHttpUrl } from "../utils/resolveProfileItemImageUri";
import { resolveAudienceLevel, visibilityValueToAudience } from "../components/ConnectionVisibilityPicker";

const PROFILE_PAGE_BG = "#D6E6FA";
const LEAVE_WARNING = "You have unsaved changes. Are you sure you want to leave this page?";
const ProfileScreenAPI = USER_PROFILE_INFO_ENDPOINT;

function mapProfileEducationToFormItem(e, profileUid) {
  const rawImg = e.profile_education_image || "";
  const resolved = resolveProfileItemImageUri(rawImg, profileUid);
  return {
    profile_education_uid: e.profile_education_uid || "",
    school: e.school || e.profile_education_school_name || "",
    degree: e.degree || e.profile_education_degree || "",
    startDate: e.startDate || e.profile_education_start_date || "",
    endDate: e.endDate || e.profile_education_end_date || "",
    isCurrent:
      String(e.endDate || e.profile_education_end_date || "")
        .trim()
        .toLowerCase() === "present",
    isPublic: e.isPublic !== undefined ? e.isPublic : e.profile_education_is_public === 1,
    profile_education_image: rawImg,
    profile_education_image_is_public: e.profile_education_image_is_public === 0 || e.profile_education_image_is_public === "0" ? 0 : 1,
    _eduNewImageUri: "",
    _eduWebImageFile: null,
    _eduOriginalImage: isRemoteHttpUrl(resolved) ? resolved : "",
    _eduDeleteImageUrl: "",
    _eduImageError: false,
  };
}

function createEmptyEducationFormItem() {
  return {
    profile_education_uid: "",
    school: "",
    degree: "",
    startDate: "",
    endDate: "",
    isCurrent: false,
    isPublic: true,
    profile_education_image: "",
    profile_education_image_is_public: 1,
    _eduNewImageUri: "",
    _eduWebImageFile: null,
    _eduOriginalImage: "",
    _eduDeleteImageUrl: "",
    _eduImageError: false,
  };
}

function mapEducationToPayload(edu) {
  const base = {
    school: edu.school || "",
    degree: edu.degree || "",
    startDate: edu.startDate || "",
    endDate: edu.endDate || "",
    isPublic: edu.isPublic ? 1 : 0,
    profile_education_image: edu.profile_education_image || "",
    profile_education_image_is_public: edu.profile_education_image_is_public === 0 || edu.profile_education_image_is_public === "0" ? 0 : 1,
    profile_education_school_name: edu.school || "",
    profile_education_degree: edu.degree || "",
    profile_education_start_date: edu.startDate || "",
    profile_education_end_date: edu.endDate || "",
    profile_education_is_public: edu.isPublic ? 1 : 0,
  };
  if (edu.profile_education_uid) {
    return { profile_education_uid: edu.profile_education_uid, ...base };
  }
  return base;
}

function appendAudience(payload, audienceKey, value) {
  payload.append(audienceKey, JSON.stringify(visibilityValueToAudience(value)));
}

async function appendEducationImages(payload, list) {
  const isBlobOrDataUri = (uri) => uri && (uri.startsWith("blob:") || uri.startsWith("data:"));
  for (let index = 0; index < list.length; index++) {
    const e = list[index];
    if (e._eduDeleteImageUrl) {
      payload.append(`delete_profile_education_image_${index}`, e._eduDeleteImageUrl);
    }
    const newUri = e._eduNewImageUri;
    const webFile = e._eduWebImageFile;
    if (!newUri && !(Platform.OS === "web" && webFile)) continue;

    let fileToAppend = null;
    if (Platform.OS === "web" && webFile) {
      fileToAppend = webFile;
    } else if (Platform.OS === "web" && newUri && isBlobOrDataUri(newUri)) {
      try {
        const response = await fetch(newUri);
        const blob = await response.blob();
        fileToAppend = new File([blob], `profile_education_image_${index}.jpg`, { type: blob.type || "image/jpeg" });
      } catch (err) {
        console.error("Failed to prepare education image (web):", err);
      }
    } else if (newUri && (newUri.startsWith("file:") || newUri.startsWith("content:"))) {
      const uriParts = newUri.split(".");
      const fileType = uriParts.length > 1 ? uriParts[uriParts.length - 1].split(/[?#]/)[0] : "jpg";
      const mimeType = ["jpg", "jpeg", "png", "gif", "webp"].includes(fileType.toLowerCase()) ? `image/${fileType === "jpg" ? "jpeg" : fileType}` : "image/jpeg";
      fileToAppend = { uri: newUri, type: mimeType, name: `profile_education_image_${index}.${fileType}` };
    } else if (newUri && newUri.startsWith("data:")) {
      try {
        const response = await fetch(newUri);
        const blob = await response.blob();
        fileToAppend = new File([blob], `profile_education_image_${index}.jpg`, { type: blob.type || "image/jpeg" });
      } catch (err) {
        console.error("Failed to prepare education image:", err);
      }
    }
    if (fileToAppend) {
      payload.append(`profile_education_image_${index}`, fileToAppend);
    }
  }
  for (let index = 0; index < list.length; index++) {
    const e = list[index];
    const imgPublic = e.profile_education_image_is_public === 1 || e.profile_education_image_is_public === "1" || e.profile_education_image_is_public === true;
    payload.append(`profile_education_image_${index}_is_public`, imgPublic ? "1" : "0");
  }
}

export default function EditEducationScreen({ route, navigation }) {
  const { user: routeUser, profile_uid: routeProfileUid, focusEducationUid: focusEducationUidParam, createNew: createNewParam } = route.params || {};
  const { darkMode } = useDarkMode();

  const profileUID = String(routeProfileUid || routeUser?.profile_uid || "").trim();
  const focusEducationUid = String(focusEducationUidParam || "").trim();
  const createNew = !!createNewParam || !focusEducationUid;

  const allEducation = useMemo(
    () => (routeUser?.education || []).map((e) => mapProfileEducationToFormItem(e, profileUID)),
    [routeUser, profileUID],
  );
  const allEducationRef = useRef(allEducation);
  const suppressLeavePromptRef = useRef(false);
  const pendingRemoveActionRef = useRef(null);

  const focusedInitial = useMemo(() => {
    if (createNew) return createEmptyEducationFormItem();
    const match = allEducation.find((e) => String(e.profile_education_uid || "").trim() === focusEducationUid);
    return match || null;
  }, [allEducation, focusEducationUid, createNew]);

  const [education, setEducationState] = useState(() => (focusedInitial ? [JSON.parse(JSON.stringify(focusedInitial))] : []));
  const [isChanged, setIsChanged] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showUnsavedChangesModal, setShowUnsavedChangesModal] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState(null);
  const [educationVisibility] = useState(() =>
    resolveAudienceLevel(routeUser?.personal_info || routeUser || {}, "profile_personal_education_audience", "everyone"),
  );

  const setEducation = useCallback((next) => {
    setEducationState((prev) => (typeof next === "function" ? next(prev) : next));
    setIsChanged(true);
  }, []);

  const leaveToExperience = useCallback(() => {
    suppressLeavePromptRef.current = true;
    setIsChanged(false);
    navigation.replace("Profile", {
      profile_uid: profileUID,
      initialTab: "experience",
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
      if (action) navigation.dispatch(action);
      else if (dest) navigation.navigate(dest);
      else if (navigation.canGoBack()) navigation.goBack();
      else leaveToExperience();
    }, 0);
  }, [navigation, pendingNavigation, leaveToExperience]);

  const requestLeave = useCallback(() => {
    if (suppressLeavePromptRef.current) return;
    if (!isChanged) {
      if (navigation.canGoBack()) navigation.goBack();
      else leaveToExperience();
      return;
    }
    pendingRemoveActionRef.current = null;
    setPendingNavigation(null);
    setShowUnsavedChangesModal(true);
  }, [isChanged, navigation, leaveToExperience]);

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

  const item = education[0];
  const canSave =
    isChanged &&
    !isLoading &&
    !!item &&
    (!!String(item.school || "").trim() || !!String(item.degree || "").trim());

  const handleSave = async () => {
    if (!profileUID) {
      Alert.alert("Error", "Profile ID is missing.");
      return;
    }
    if (!item) {
      Alert.alert("Error", "Nothing to save.");
      return;
    }
    if (!canSave) {
      Alert.alert("Required Field", "Please enter a school or degree before saving.");
      return;
    }

    const edited = item;
    const editedUid = String(edited.profile_education_uid || "").trim();
    let allEditable = (allEducationRef.current || []).map((row) => {
      const uid = String(row.profile_education_uid || "").trim();
      return uid && uid === editedUid ? edited : row;
    });
    if (!editedUid) allEditable = [...allEditable, edited];
    else if (!allEditable.some((row) => String(row.profile_education_uid || "").trim() === editedUid)) {
      allEditable.push(edited);
    }

    setIsLoading(true);
    try {
      const payload = new FormData();
      payload.append("profile_uid", profileUID);
      appendAudience(payload, "profile_personal_education_audience", educationVisibility);
      payload.append("education_info", JSON.stringify(allEditable.map(mapEducationToPayload)));
      await appendEducationImages(payload, allEditable);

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
        console.warn("EditEducationScreen - refreshSessionProfileFromNetwork failed:", e);
      }

      suppressLeavePromptRef.current = true;
      setIsChanged(false);
      navigation.replace("Profile", {
        profile_uid: profileUID,
        initialTab: "experience",
      });
    } catch (err) {
      console.error("EditEducationScreen save error:", err);
      Alert.alert("Error", err?.message || "Could not save this education.");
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
        <SmartLinksBrandHeader screen='profile' pageTitle='Edit Education' onBackPress={requestLeave} />
        <View style={styles.emptyWrap}>
          <Text style={[styles.emptyText, darkMode && styles.emptyTextDark]}>This education entry could not be found.</Text>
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
      <SmartLinksBrandHeader screen='profile' pageTitle={createNew ? "Add Education" : "Edit Education"} onBackPress={requestLeave} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps='handled'>
          <View style={[styles.sectionCard, darkMode && styles.sectionCardDark]}>
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionIcon, { backgroundColor: SL.orangeSoft }]}>
                <Ionicons name='school' size={16} color={SL.orange} />
              </View>
              <Text style={[styles.sectionTitle, darkMode && styles.sectionTitleDark]}>Education</Text>
            </View>
            <EducationSection
              education={education}
              setEducation={setEducation}
              visibilityLevel={educationVisibility}
              onVisibilityChange={() => {}}
              handleDelete={() => {}}
              profileUid={profileUID}
              darkMode={darkMode}
              hideSectionHeader
              singleItemMode
              disableDelete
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
              accessibilityLabel='Save education'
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
