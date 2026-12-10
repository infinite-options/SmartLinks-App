/**
 * Edit Social Media, Interests, and Resume from Profile Overview.
 * Cancel/Save chrome like Edit About / Edit Offering; returns to Overview.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Platform,
  KeyboardAvoidingView,
  Modal,
  BackHandler,
  Linking,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { Dropdown } from "react-native-element-dropdown";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import BottomNavBar from "../components/BottomNavBar";
import ConnectionVisibilityPicker, {
  resolveAudienceLevel,
  visibilityFromIsPublic,
  visibilityValueToAudience,
} from "../components/ConnectionVisibilityPicker";
import { ResumeQuickLook, ResumeThumbnail } from "../components/ResumeQuickLook";
import { useDarkMode } from "../contexts/DarkModeContext";
import { SL } from "../config/smartLinksTheme";
import {
  EDIT_PROFILE_PILL,
  EDIT_PROFILE_PILL_TEXT,
  EDIT_PROFILE_SECTION_TITLE,
  EDIT_PROFILE_TITLE_ROW,
  EDIT_PROFILE_ADD_BUTTON,
  EDIT_PROFILE_ADD_TEXT,
  editProfilePlaceholderProps,
} from "../utils/editProfileFormChrome";
import { USER_PROFILE_INFO_ENDPOINT, RESUME_IMPORT_ENDPOINT, RESUME_FILE_ENDPOINT, LINKEDIN_IMPORT_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { refreshSessionProfileFromNetwork } from "../utils/sessionProfile";
import { normalizePersonalInterests, personalInterestsToPayload } from "../utils/personalInterests";
import {
  SOCIAL_PLATFORM_OPTIONS,
  socialPlatformMeta,
  encodeSocialLinkKey,
  decodeSocialLinkKey,
  socialLinkPublicKey,
} from "../utils/socialLinksCodec";
import {
  applyImportedEntries,
  clearImportMarks,
  foundNewMessage,
  importErrorMessage,
  mapEducationToPayload,
  mapExperienceToPayload,
  mapProfileEducationToFormItem,
  mapProfileExperienceToFormItem,
  previewImport,
  undoImportBatch,
} from "../utils/profileExperienceEducationImport";

const PROFILE_PAGE_BG = "#D6E6FA";
const LEAVE_WARNING = "You have unsaved changes. Are you sure you want to leave this page?";
const IMPORT_LEAVE_WARNING = "You found entries in your resume or LinkedIn but haven't added them yet. Leave without updating?";
const ProfileScreenAPI = USER_PROFILE_INFO_ENDPOINT;
const IMPORT_BUTTON_STYLE = { ...EDIT_PROFILE_PILL, borderWidth: 1.5, borderColor: SL.blue, backgroundColor: "transparent" };
const IMPORT_BUTTON_TEXT_STYLE = { ...EDIT_PROFILE_PILL_TEXT, color: SL.blue };

function appendAudience(payload, audienceKey, value) {
  payload.append(audienceKey, JSON.stringify(visibilityValueToAudience(value)));
}

function formatFileSize(bytes) {
  if (!bytes) return "";
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function releasePreview(url) {
  if (Platform.OS === "web" && typeof url === "string" && url.startsWith("blob:")) URL.revokeObjectURL(url);
}

function toResumeFileState(saved) {
  return {
    name: saved.file_name,
    size: saved.size_bytes,
    isPdf: saved.content_type === "application/pdf" || /\.pdf$/i.test(saved.file_name || ""),
    previewUrl: saved.view_url,
    stored: true,
  };
}

function collectKnownSocialLinkKeys(user) {
  const keys = new Set();
  const linksInfo = Array.isArray(user?.links_info) ? user.links_info : [];
  linksInfo.forEach((row) => {
    const rawName = String(row?.social_link_name || "").trim();
    if (rawName) keys.add(rawName);
  });
  let socialMap = user?.social_links;
  if (typeof socialMap === "string") {
    try {
      socialMap = JSON.parse(socialMap);
    } catch {
      socialMap = null;
    }
  }
  if (socialMap && typeof socialMap === "object" && !Array.isArray(socialMap)) {
    Object.keys(socialMap).forEach((key) => {
      if (String(key || "").trim()) keys.add(String(key).trim());
    });
  }
  return [...keys];
}

function buildSocialLinksFromUser(user) {
  const fixedPlatforms = ["linkedin", "instagram", "twitter"];
  const linksInfo = Array.isArray(user?.links_info) ? user.links_info : [];
  const rows = [];

  const pushRow = (rawName, url, isPublic) => {
    const name = String(rawName || "").trim();
    if (!name) return;
    const decoded = decodeSocialLinkKey(name, url);
    rows.push({
      platform: decoded.platform,
      title: decoded.title,
      url: url || "",
      isPublic: !(isPublic === 0 || isPublic === "0" || isPublic === false),
      isFixed: false,
      storageKey: name,
      icon: socialPlatformMeta(decoded.platform).icon,
    });
  };

  if (linksInfo.length > 0) {
    linksInfo.forEach((row) => {
      if (!row || typeof row !== "object") return;
      pushRow(row.social_link_name, row.social_link_url || "", row.social_link_is_public);
    });
  } else {
    let socialMap = user?.social_links;
    if (typeof socialMap === "string") {
      try {
        socialMap = JSON.parse(socialMap);
      } catch {
        socialMap = null;
      }
    }
    const pub = user?.social_links_public && typeof user.social_links_public === "object" ? user.social_links_public : {};
    if (socialMap && typeof socialMap === "object" && !Array.isArray(socialMap)) {
      Object.entries(socialMap).forEach(([key, url]) => {
        if (!String(url || "").trim()) return;
        pushRow(key, url, pub[key] ?? pub[socialLinkPublicKey(key)]);
      });
    }
  }

  const result = fixedPlatforms.map((platform) => {
    const meta = socialPlatformMeta(platform);
    const existing = rows.find((r) => r.platform === platform && !r.title);
    return {
      platform,
      title: existing?.title || "",
      url: existing?.url || "",
      isPublic: existing?.isPublic ?? false,
      isFixed: true,
      storageKey: existing?.storageKey || platform,
      icon: meta.icon,
      label: meta.label,
    };
  });

  rows.forEach((row) => {
    const isDefaultUntitled = fixedPlatforms.includes(row.platform) && !row.title;
    if (isDefaultUntitled) return;
    result.push({
      ...row,
      isFixed: false,
      label: socialPlatformMeta(row.platform).label,
    });
  });

  return result;
}

export default function EditExtrasScreen({ route, navigation }) {
  const { user: routeUser, profile_uid: routeProfileUid, focusSection: focusSectionParam } = route.params || {};
  const { darkMode } = useDarkMode();
  const profileUID = String(routeProfileUid || routeUser?.profile_uid || "").trim();
  const focusSection = String(focusSectionParam || "").trim();

  const knownSocialLinkKeysRef = useRef(collectKnownSocialLinkKeys(routeUser));
  const socialSectionRef = useRef(null);
  const interestsSectionRef = useRef(null);
  const resumeSectionRef = useRef(null);

  const [socialLinks, setSocialLinks] = useState(() => buildSocialLinksFromUser(routeUser));
  const [socialVisibility, setSocialVisibility] = useState(() => {
    const hasSocialUrl = (routeUser?.links_info || []).some((row) => String(row?.social_link_url || "").trim());
    return !hasSocialUrl ? "only_me" : routeUser?.socialVisibility || resolveAudienceLevel(routeUser?.personal_info || routeUser || {}, "profile_personal_social_audience");
  });
  const [interests, setInterests] = useState(() =>
    normalizePersonalInterests(routeUser?.interests ?? routeUser?.personal_info?.profile_personal_interests),
  );
  const [interestDraft, setInterestDraft] = useState("");
  const [interestEditIndex, setInterestEditIndex] = useState(null);
  const [resumeVisibility, setResumeVisibility] = useState(
    () => routeUser?.resumeVisibility || resolveAudienceLevel(routeUser?.personal_info || routeUser || {}, "profile_personal_resume_audience"),
  );
  const [resumeFile, setResumeFile] = useState(null);
  const [resumeLoading, setResumeLoading] = useState(false);
  const [resumeMessage, setResumeMessage] = useState("");
  const [quickLookUrl, setQuickLookUrl] = useState(null);
  const [pendingResume, setPendingResume] = useState(null);
  const [linkedinLoading, setLinkedinLoading] = useState(false);
  const [linkedinMessage, setLinkedinMessage] = useState("");
  const [pendingLinkedIn, setPendingLinkedIn] = useState(null);
  const [lastImportUndo, setLastImportUndo] = useState(null);
  const [experience, setExperience] = useState(() => (routeUser?.experience || []).map(mapProfileExperienceToFormItem));
  const [education, setEducation] = useState(() => (routeUser?.education || []).map(mapProfileEducationToFormItem));
  const [careerImportChanged, setCareerImportChanged] = useState(false);
  const experienceRef = useRef(experience);
  const educationRef = useRef(education);
  experienceRef.current = experience;
  educationRef.current = education;

  const [isChanged, setIsChanged] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showUnsavedChangesModal, setShowUnsavedChangesModal] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState(null);
  const suppressLeavePromptRef = useRef(false);
  const pendingRemoveActionRef = useRef(null);
  const hasUnaddedImport = !!(pendingResume || pendingLinkedIn);
  const leaveWarningText = hasUnaddedImport ? IMPORT_LEAVE_WARNING : LEAVE_WARNING;
  const experienceVisibility = resolveAudienceLevel(routeUser?.personal_info || routeUser || {}, "profile_personal_experience_audience", "everyone");
  const educationVisibility = resolveAudienceLevel(routeUser?.personal_info || routeUser || {}, "profile_personal_education_audience", "everyone");

  useEffect(() => {
    if (!profileUID) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${RESUME_FILE_ENDPOINT}?profile_uid=${encodeURIComponent(profileUID.trim())}`);
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && data.resume) setResumeFile(toResumeFileState(data.resume));
      } catch (e) {
        console.warn("EditExtrasScreen - could not load resume:", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profileUID]);

  useEffect(() => {
    if (!focusSection) return;
    const ref =
      focusSection === "interests" ? interestsSectionRef : focusSection === "resume" ? resumeSectionRef : socialSectionRef;
    const timer = setTimeout(() => {
      ref.current?.measureInWindow?.(() => {});
      // Soft scroll: rely on layout order; refs mark sections for future measure if needed.
    }, 200);
    return () => clearTimeout(timer);
  }, [focusSection]);

  const leaveToOverview = useCallback(() => {
    suppressLeavePromptRef.current = true;
    setIsChanged(false);
    navigation.replace("Profile", {
      profile_uid: profileUID,
      initialTab: "overview",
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
      else leaveToOverview();
    }, 0);
  }, [navigation, pendingNavigation, leaveToOverview]);

  const requestLeave = useCallback(() => {
    if (suppressLeavePromptRef.current) return;
    if (!isChanged) {
      if (navigation.canGoBack()) navigation.goBack();
      else leaveToOverview();
      return;
    }
    pendingRemoveActionRef.current = null;
    setPendingNavigation(null);
    setShowUnsavedChangesModal(true);
  }, [isChanged, navigation, leaveToOverview]);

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

  const commitInterestDraft = () => {
    const label = String(interestDraft || "").trim();
    if (!label) return;
    let changed = false;
    setInterests((prev) => {
      const current = normalizePersonalInterests(prev);
      const next = [...current];
      const duplicateIdx = next.findIndex((item, i) => i !== interestEditIndex && item.toLowerCase() === label.toLowerCase());
      if (duplicateIdx >= 0) return prev;
      if (interestEditIndex != null && interestEditIndex >= 0 && interestEditIndex < next.length) {
        if (next[interestEditIndex] === label) return prev;
        next[interestEditIndex] = label;
      } else {
        next.push(label);
      }
      changed = true;
      return next;
    });
    setInterestDraft("");
    setInterestEditIndex(null);
    if (changed) setIsChanged(true);
  };

  const beginEditInterest = (index) => {
    const label = String(interests?.[index] || "").trim();
    if (!label) return;
    setInterestDraft(label);
    setInterestEditIndex(index);
  };

  const handleDeleteInterest = (index) => {
    setInterests((prev) => (prev || []).filter((_, i) => i !== index));
    if (interestEditIndex === index) {
      setInterestDraft("");
      setInterestEditIndex(null);
    } else if (interestEditIndex != null && interestEditIndex > index) {
      setInterestEditIndex(interestEditIndex - 1);
    }
    setIsChanged(true);
  };

  const openResume = async () => {
    if (!resumeFile) return;
    let url = null;
    if (resumeFile.previewUrl?.startsWith("blob:")) {
      url = resumeFile.previewUrl;
    } else if (resumeFile.stored) {
      try {
        const res = await fetch(`${RESUME_FILE_ENDPOINT}?profile_uid=${encodeURIComponent(profileUID.trim())}`);
        const data = await res.json().catch(() => ({}));
        url = res.ok ? data?.resume?.view_url || null : null;
      } catch {
        url = null;
      }
    } else {
      url = resumeFile.localUri || null;
    }
    if (!url) {
      setResumeMessage("Couldn't open the resume. Please try again.");
      return;
    }
    if (Platform.OS === "android") {
      Linking.openURL(url);
      return;
    }
    setQuickLookUrl(url);
  };

  const clearResume = async () => {
    const wasStored = resumeFile?.stored;
    releasePreview(resumeFile?.previewUrl);
    setResumeFile(null);
    setPendingResume(null);
    setResumeMessage("");
    setIsChanged(true);
    if (!wasStored) return;
    try {
      const res = await fetch(RESUME_FILE_ENDPOINT, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile_uid: profileUID.trim() }),
      });
      if (!res.ok) throw new Error("delete failed");
    } catch {
      setResumeMessage("Couldn't remove the saved resume. Please try again.");
    }
  };

  const commitImportedEntries = (data, source) => {
    const result = applyImportedEntries(experienceRef.current, educationRef.current, data, source);
    setExperience(result.experience);
    setEducation(result.education);
    setLastImportUndo(result.lastImportUndo);
    if (result.lastImportUndo) {
      setCareerImportChanged(true);
      setIsChanged(true);
    }
    return result.message;
  };

  const handleImportResult = (data, source) => {
    const setPending = source === "resume" ? setPendingResume : setPendingLinkedIn;
    const setMessage = source === "resume" ? setResumeMessage : setLinkedinMessage;
    const found = (data.experience || []).length + (data.education || []).length;
    if (!found) {
      setPending(null);
      setMessage(source === "resume" ? "Resume uploaded. No jobs or schools found." : "No jobs or schools found.");
      return;
    }
    // LinkedIn Import button applies immediately. Resume upload only stages results —
    // Experience/Education change when the user taps Update Experience & Education.
    if (source === "linkedin") {
      setPending(null);
      setMessage(commitImportedEntries(data, source));
      return;
    }
    const preview = previewImport(experienceRef.current, educationRef.current, data);
    const hasChanges = preview.newJobs + preview.newSchools + preview.updates > 0;
    setPending(hasChanges ? data : null);
    setMessage(foundNewMessage(preview));
  };

  const undoLastImport = () => {
    if (!lastImportUndo) return;
    const { source, batchId, data } = lastImportUndo;
    setExperience((prev) => undoImportBatch(prev, batchId));
    setEducation((prev) => undoImportBatch(prev, batchId));
    setLastImportUndo(null);
    setCareerImportChanged(true);
    setIsChanged(true);
    if (source === "resume") {
      setPendingResume(data);
      setResumeMessage("Undone.");
    } else {
      setPendingLinkedIn(data);
      setLinkedinMessage("Undone.");
    }
  };

  const handleUpdateFromResume = () => {
    if (!pendingResume) return;
    setResumeMessage(commitImportedEntries(pendingResume, "resume"));
    setPendingResume(null);
  };

  const handleUpdateFromLinkedIn = () => {
    if (!pendingLinkedIn) return;
    setLinkedinMessage(commitImportedEntries(pendingLinkedIn, "linkedin"));
    setPendingLinkedIn(null);
  };

  const handleLinkedInExtract = async (url) => {
    if (!url || !String(url).trim()) {
      setLinkedinMessage("Enter your LinkedIn URL first.");
      return;
    }
    setLinkedinLoading(true);
    setLinkedinMessage("");
    setPendingLinkedIn(null);
    try {
      const res = await fetch(LINKEDIN_IMPORT_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile_uid: profileUID.trim(), linkedin_url: String(url).trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || "Could not import from LinkedIn.");
      handleImportResult(data, "linkedin");
    } catch (e) {
      setLinkedinMessage(importErrorMessage(e, "Could not import from LinkedIn."));
    } finally {
      setLinkedinLoading(false);
    }
  };

  const processResumeFile = async (file) => {
    setResumeMessage("");
    if (!/\.(pdf|docx)$/i.test(file.name || "")) {
      setResumeMessage("Please choose a PDF or Word (.docx) file.");
      return;
    }
    if (file.size && file.size > 5 * 1024 * 1024) {
      setResumeMessage("That file is larger than 5 MB. Please choose a smaller one.");
      return;
    }
    releasePreview(resumeFile?.previewUrl);
    setResumeFile({
      name: file.name,
      size: file.size,
      isPdf: /\.pdf$/i.test(file.name),
      previewUrl: file.webFile ? URL.createObjectURL(file.webFile) : null,
      localUri: file.webFile ? null : file.uri,
    });
    setPendingResume(null);
    setIsChanged(true);
    setResumeLoading(true);
    try {
      const form = new FormData();
      form.append("profile_uid", profileUID.trim());
      if (file.webFile) {
        form.append("resume", file.webFile, file.name);
      } else {
        form.append("resume", { uri: file.uri, name: file.name, type: file.mimeType || "application/octet-stream" });
      }
      const res = await fetch(RESUME_IMPORT_ENDPOINT, { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || "Could not read that resume.");
      if (data.resume) setResumeFile((prev) => (prev ? { ...prev, stored: true } : toResumeFileState(data.resume)));
      handleImportResult(data, "resume");
    } catch (e) {
      setResumeMessage(importErrorMessage(e, "Could not read that resume."));
    } finally {
      setResumeLoading(false);
    }
  };

  const handleResumeImport = async () => {
    let picked;
    try {
      picked = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
        copyToCacheDirectory: true,
        multiple: false,
      });
    } catch {
      setResumeMessage("Couldn't open the file picker.");
      return;
    }
    if (picked.canceled || !picked.assets?.length) return;
    const asset = picked.assets[0];
    processResumeFile({
      name: asset.name,
      size: asset.size,
      mimeType: asset.mimeType,
      webFile: Platform.OS === "web" ? asset.file || asset._file : null,
      uri: asset.uri,
    });
  };

  const canSave = isChanged && !isLoading;

  const handleSave = async () => {
    if (!profileUID) {
      Alert.alert("Error", "Profile ID is missing.");
      return;
    }
    setIsLoading(true);
    try {
      const payload = new FormData();
      payload.append("profile_uid", profileUID);
      payload.append("profile_personal_interests", JSON.stringify(personalInterestsToPayload(interests)));
      appendAudience(payload, "profile_personal_social_audience", socialVisibility);
      appendAudience(payload, "profile_personal_resume_audience", resumeVisibility);

      const socialLinksPayload = {};
      const socialPublicPayload = {};
      const keptKeys = new Set();
      const CLEARABLE_EMPTY_KEYS = new Set(["linkedin", "instagram", "twitter", "facebook", "youtube"]);

      (socialLinks || []).forEach(({ platform, title, url, isPublic, storageKey }) => {
        const trimmedUrl = (url || "").trim();
        const key = encodeSocialLinkKey(platform || "link", title || "");
        if (!key) return;
        if (!trimmedUrl && !CLEARABLE_EMPTY_KEYS.has(key)) {
          if (storageKey) {
            socialLinksPayload[storageKey] = "";
            socialPublicPayload[socialLinkPublicKey(storageKey)] = 0;
          }
          return;
        }
        socialLinksPayload[key] = trimmedUrl;
        socialPublicPayload[socialLinkPublicKey(key)] = isPublic !== false ? 1 : 0;
        keptKeys.add(key);
        if (storageKey && storageKey !== key) {
          socialLinksPayload[storageKey] = "";
          socialPublicPayload[socialLinkPublicKey(storageKey)] = 0;
        }
      });

      (knownSocialLinkKeysRef.current || []).forEach((oldKey) => {
        if (!oldKey || keptKeys.has(oldKey) || socialLinksPayload[oldKey] !== undefined) return;
        socialLinksPayload[oldKey] = "";
        socialPublicPayload[socialLinkPublicKey(oldKey)] = 0;
      });

      payload.append("social_links", JSON.stringify(socialLinksPayload));
      payload.append("social_links_public", JSON.stringify(socialPublicPayload));

      if (careerImportChanged) {
        appendAudience(payload, "profile_personal_experience_audience", experienceVisibility);
        appendAudience(payload, "profile_personal_education_audience", educationVisibility);
        payload.append("experience_info", JSON.stringify(clearImportMarks(experience).map(mapExperienceToPayload)));
        payload.append("education_info", JSON.stringify(clearImportMarks(education).map(mapEducationToPayload)));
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
        console.warn("EditExtrasScreen - refreshSessionProfileFromNetwork failed:", e);
      }

      const returnTab = careerImportChanged ? "experience" : "overview";
      suppressLeavePromptRef.current = true;
      setIsChanged(false);
      setCareerImportChanged(false);
      navigation.replace("Profile", {
        profile_uid: profileUID,
        initialTab: returnTab,
      });
    } catch (err) {
      console.error("EditExtrasScreen save error:", err);
      Alert.alert("Error", err?.message || "Could not save changes.");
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
          <Text style={[styles.modalText, darkMode && styles.darkModalText]}>{leaveWarningText}</Text>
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
      <SmartLinksBrandHeader screen='profile' pageTitle='Edit Profile Details' onBackPress={requestLeave} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps='handled'>
          {/* Social Media */}
          <View ref={socialSectionRef} style={[styles.sectionCard, darkMode && styles.sectionCardDark]}>
            <View style={[styles.labelRow, { marginBottom: 12 }]}>
              <View style={styles.sectionTitleRow}>
                <View style={[styles.sectionIcon, { backgroundColor: SL.blueSoft }]}>
                  <Ionicons name='share-social' size={16} color={SL.blue} />
                </View>
                <Text style={[styles.sectionTitle, darkMode && styles.darkLabel]}>Social Media</Text>
                <TouchableOpacity
                  onPress={() => {
                    setSocialLinks((prev) => [
                      ...(prev || []),
                      {
                        platform: "youtube",
                        title: "",
                        label: "YouTube",
                        icon: "logo-youtube",
                        url: "",
                        isPublic: true,
                        isFixed: false,
                        storageKey: "",
                      },
                    ]);
                    setSocialVisibility((prev) => (prev === "only_me" ? "everyone" : prev));
                    setIsChanged(true);
                  }}
                  style={styles.sectionAddButton}
                  accessibilityRole='button'
                  accessibilityLabel='Add social link'
                  activeOpacity={0.7}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={[styles.sectionAddText, darkMode && styles.darkLabel]}>+</Text>
                </TouchableOpacity>
              </View>
              <ConnectionVisibilityPicker
                value={socialVisibility}
                onChange={(level) => {
                  setSocialVisibility(level);
                  setIsChanged(true);
                }}
                darkMode={darkMode}
                simple
              />
            </View>

            {(socialLinks || []).map((link, idx) => {
              const meta = socialPlatformMeta(link.platform);
              return (
                <View key={`${link.platform}-${link.storageKey || idx}`} style={{ marginBottom: 18 }}>
                  <View style={styles.socialLinkTopRow}>
                    {link.isFixed ? (
                      <View style={[styles.socialPlatformBox, darkMode && styles.darkPlatformBox]}>
                        <Ionicons name={meta.icon} size={16} color={darkMode ? "#aaa" : "#555"} />
                        <Text style={[styles.socialPlatformLabel, darkMode && styles.darkLabel]} numberOfLines={1}>
                          {meta.label}
                        </Text>
                      </View>
                    ) : (
                      <Dropdown
                        style={[styles.input, darkMode && styles.darkInput, styles.socialPlatformDropdown]}
                        data={SOCIAL_PLATFORM_OPTIONS}
                        labelField='label'
                        valueField='value'
                        placeholder='Platform'
                        placeholderStyle={{ color: darkMode ? "#aaa" : SL.textMuted, fontSize: 12, fontStyle: "italic" }}
                        selectedTextStyle={{ color: darkMode ? "#fff" : "#000", fontSize: 15, fontWeight: "400" }}
                        containerStyle={{ borderRadius: 10 }}
                        itemTextStyle={{ fontSize: 15 }}
                        value={link.platform || "link"}
                        onChange={(item) => {
                          setSocialLinks((prev) => {
                            const updated = [...(prev || [])];
                            updated[idx] = { ...updated[idx], platform: item.value, icon: item.icon, label: item.label };
                            return updated;
                          });
                          setIsChanged(true);
                        }}
                        renderLeftIcon={() => <Ionicons name={meta.icon} size={16} color={SL.blue} style={{ marginRight: 6 }} />}
                      />
                    )}

                    <TextInput
                      style={[styles.input, darkMode && styles.darkInput, styles.socialTitleInput]}
                      value={link.title || ""}
                      onChangeText={(text) => {
                        setSocialLinks((prev) => {
                          const updated = [...(prev || [])];
                          updated[idx] = { ...updated[idx], title: text };
                          return updated;
                        });
                        setIsChanged(true);
                      }}
                      placeholder='Title (optional)'
                      {...editProfilePlaceholderProps(darkMode)}
                      autoCapitalize='words'
                    />

                    {link.platform === "linkedin" ? (
                      <TouchableOpacity
                        onPress={() => handleLinkedInExtract(link.url)}
                        disabled={linkedinLoading}
                        style={[IMPORT_BUTTON_STYLE, styles.socialLinkActionBtn]}
                        activeOpacity={0.7}
                        accessibilityRole='button'
                        accessibilityLabel='Import Experience and Education from LinkedIn'
                      >
                        {linkedinLoading ? <ActivityIndicator size='small' color={SL.blue} /> : <Text style={IMPORT_BUTTON_TEXT_STYLE}>Import</Text>}
                      </TouchableOpacity>
                    ) : null}

                    {!link.isFixed ? (
                      <TouchableOpacity
                        onPress={() => {
                          setSocialLinks((prev) => (prev || []).filter((_, i) => i !== idx));
                          setIsChanged(true);
                        }}
                        style={{ marginLeft: 2 }}
                      >
                        <Ionicons name='close-circle' size={22} color={darkMode ? "#888" : "#999"} />
                      </TouchableOpacity>
                    ) : null}

                    <ConnectionVisibilityPicker
                      value={visibilityFromIsPublic(!!link.isPublic)}
                      onChange={(level) => {
                        setSocialLinks((prev) => {
                          const updated = [...(prev || [])];
                          updated[idx] = { ...updated[idx], isPublic: level !== "only_me" };
                          return updated;
                        });
                        setIsChanged(true);
                      }}
                      darkMode={darkMode}
                      simple
                    />
                  </View>

                  <TextInput
                    style={[styles.input, darkMode && styles.darkInput]}
                    value={link.url}
                    onChangeText={(text) => {
                      setSocialLinks((prev) => {
                        const updated = [...(prev || [])];
                        updated[idx] = { ...updated[idx], url: text };
                        return updated;
                      });
                      if (String(text || "").trim() && socialVisibility === "only_me") {
                        setSocialVisibility("everyone");
                      }
                      setIsChanged(true);
                    }}
                    placeholder={
                      link.platform === "linkedin"
                        ? "https://linkedin.com/in/yourprofile"
                        : link.platform === "youtube"
                          ? "https://youtube.com/..."
                          : link.platform === "instagram"
                            ? "https://instagram.com/yourusername"
                            : "https://"
                    }
                    {...editProfilePlaceholderProps(darkMode)}
                    autoCapitalize='none'
                    keyboardType='url'
                  />
                  {link.platform === "linkedin" && pendingLinkedIn ? (
                    <TouchableOpacity onPress={handleUpdateFromLinkedIn} style={[IMPORT_BUTTON_STYLE, { marginTop: 6, alignSelf: "flex-start" }]} activeOpacity={0.7}>
                      <Text style={IMPORT_BUTTON_TEXT_STYLE}>Update Education & Experience</Text>
                    </TouchableOpacity>
                  ) : null}
                  {link.platform === "linkedin" && !!linkedinMessage ? (
                    <Text style={{ marginTop: 6, fontSize: 13, color: darkMode ? "#ccc" : "#555" }}>
                      {linkedinMessage}
                      {lastImportUndo?.source === "linkedin" ? (
                        <Text onPress={undoLastImport} style={{ color: SL.blue, fontWeight: "600" }}>
                          {"  "}Undo
                        </Text>
                      ) : null}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>

          {/* Interests */}
          <View ref={interestsSectionRef} style={[styles.sectionCard, darkMode && styles.sectionCardDark, { marginTop: 12 }]}>
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionIcon, { backgroundColor: SL.blueSoft }]}>
                <Ionicons name='star' size={16} color={SL.blue} />
              </View>
              <Text style={[styles.sectionTitle, darkMode && styles.darkLabel]}>Interests</Text>
            </View>
            <Text style={[styles.helperText, darkMode && styles.darkHelperText]}>Add hobbies and personal interests. Tap a chip to edit it.</Text>
            <View style={styles.interestInputRow}>
              <TextInput
                style={[styles.input, darkMode && styles.darkInput, styles.interestInput]}
                value={interestDraft}
                onChangeText={setInterestDraft}
                placeholder='e.g. Hiking, Photography'
                {...editProfilePlaceholderProps(darkMode)}
                autoCapitalize='words'
                returnKeyType='done'
                onSubmitEditing={commitInterestDraft}
                accessibilityLabel='Interest name'
              />
              <TouchableOpacity
                onPress={commitInterestDraft}
                style={[styles.interestAddBtn, !String(interestDraft || "").trim() && styles.interestAddBtnDisabled]}
                disabled={!String(interestDraft || "").trim()}
                accessibilityRole='button'
                accessibilityLabel={interestEditIndex != null ? "Update interest" : "Add interest"}
                activeOpacity={0.7}
              >
                <Text style={styles.interestAddBtnText}>{interestEditIndex != null ? "Update" : "Add"}</Text>
              </TouchableOpacity>
              {interestEditIndex != null ? (
                <TouchableOpacity
                  onPress={() => {
                    setInterestDraft("");
                    setInterestEditIndex(null);
                  }}
                  style={styles.interestCancelBtn}
                  accessibilityRole='button'
                  accessibilityLabel='Cancel interest edit'
                  activeOpacity={0.7}
                >
                  <Text style={[styles.interestCancelText, darkMode && { color: "#aaa" }]}>Cancel</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            {(interests || []).length > 0 ? (
              <View style={styles.interestChipsWrap}>
                {(interests || []).map((label, idx) => {
                  const selected = interestEditIndex === idx;
                  return (
                    <View key={`${label}-${idx}`} style={[styles.interestChip, darkMode && styles.darkInterestChip, selected && styles.interestChipSelected]}>
                      <TouchableOpacity onPress={() => beginEditInterest(idx)} accessibilityRole='button' accessibilityLabel={`Edit interest ${label}`} activeOpacity={0.7} style={styles.interestChipLabelWrap}>
                        <Text style={[styles.interestChipText, darkMode && styles.darkInterestChipText, selected && styles.interestChipTextSelected]} numberOfLines={1}>
                          {label}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => handleDeleteInterest(idx)} accessibilityRole='button' accessibilityLabel={`Remove interest ${label}`} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                        <Ionicons name='close-circle' size={18} color={selected ? "#fff" : darkMode ? "#888" : "#999"} />
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>

          {/* Resume */}
          <View ref={resumeSectionRef} style={[styles.sectionCard, darkMode && styles.sectionCardDark, { marginTop: 12 }]}>
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionIcon, { backgroundColor: SL.blueSoft }]}>
                <Ionicons name='document-text' size={16} color={SL.blue} />
              </View>
              <Text style={[styles.sectionTitle, darkMode && styles.darkLabel]}>Resume</Text>
            </View>
            <View style={styles.resumeActionsRow}>
              <TouchableOpacity
                onPress={handleResumeImport}
                disabled={resumeLoading}
                style={[IMPORT_BUTTON_STYLE, resumeLoading && { opacity: 0.6 }]}
                activeOpacity={0.7}
                accessibilityRole='button'
                accessibilityLabel={resumeFile ? "Upload a different resume" : "Upload resume"}
              >
                {resumeLoading ? <ActivityIndicator size='small' color={SL.blue} /> : <Text style={IMPORT_BUTTON_TEXT_STYLE}>{resumeFile ? "Upload a different resume" : "Upload resume"}</Text>}
              </TouchableOpacity>
              <View style={styles.resumeVisibilityWrap}>
                <ConnectionVisibilityPicker
                  value={resumeVisibility}
                  onChange={(level) => {
                    setResumeVisibility(level);
                    setIsChanged(true);
                  }}
                  darkMode={darkMode}
                  allowCircleLevel
                />
              </View>
            </View>
            <Text style={[styles.helperText, darkMode && styles.darkHelperText, { marginTop: 6 }]}>
              PDF or Word (.docx), up to 5 MB. After upload, tap Update Experience & Education to add jobs and schools, then Save.
            </Text>
            {!resumeFile && !!resumeMessage ? (
              <Text style={[styles.resumeImportMessage, { color: darkMode ? "#ccc" : "#555" }]}>{resumeMessage}</Text>
            ) : null}
            {resumeFile ? (
              <View style={styles.resumePreviewRow}>
                <View style={[styles.resumeCard, darkMode && styles.darkResumeCard]}>
                  <TouchableOpacity onPress={openResume} activeOpacity={0.8} accessibilityLabel='Preview resume'>
                    <ResumeThumbnail file={resumeFile} darkMode={darkMode} />
                  </TouchableOpacity>
                  <View style={styles.resumeFileMeta}>
                    <Text numberOfLines={2} style={{ fontWeight: "600", color: darkMode ? "#fff" : "#000" }}>
                      {resumeFile.name}
                    </Text>
                    <Text style={{ marginTop: 2, fontSize: 12, color: darkMode ? "#aaa" : "#666" }}>{formatFileSize(resumeFile.size)}</Text>
                    {(resumeFile.previewUrl || resumeFile.stored) && (
                      <TouchableOpacity onPress={openResume} style={{ marginTop: 6 }}>
                        <Text style={IMPORT_BUTTON_TEXT_STYLE}>View</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity onPress={clearResume} style={{ marginTop: 6 }}>
                      <Text style={{ color: "#c62828", fontSize: 13 }}>Remove</Text>
                    </TouchableOpacity>
                  </View>
                </View>
                {!!resumeMessage || pendingResume ? (
                  <View style={styles.resumeImportStatus}>
                    {!!resumeMessage ? (
                      <Text style={[styles.resumeImportMessage, { color: darkMode ? "#ccc" : "#555" }]} numberOfLines={1}>
                        {resumeMessage}
                        {lastImportUndo?.source === "resume" ? (
                          <Text onPress={undoLastImport} style={{ color: SL.blue, fontWeight: "600" }}>
                            {"  "}Undo
                          </Text>
                        ) : null}
                      </Text>
                    ) : null}
                    {pendingResume ? (
                      <TouchableOpacity
                        onPress={handleUpdateFromResume}
                        style={[IMPORT_BUTTON_STYLE, styles.resumeUpdateBtn]}
                        activeOpacity={0.7}
                        accessibilityRole='button'
                        accessibilityLabel='Update Experience and Education from resume'
                      >
                        <Text style={IMPORT_BUTTON_TEXT_STYLE}>Update Experience & Education</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}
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
              accessibilityLabel='Save profile details'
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
      <ResumeQuickLook url={quickLookUrl} file={resumeFile} darkMode={darkMode} onClose={() => setQuickLookUrl(null)} />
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
    marginBottom: 10,
  },
  sectionIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionTitleRow: {
    ...EDIT_PROFILE_TITLE_ROW,
    flex: 1,
  },
  sectionTitle: {
    ...EDIT_PROFILE_SECTION_TITLE,
    fontSize: 16,
  },
  sectionAddButton: { ...EDIT_PROFILE_ADD_BUTTON },
  sectionAddText: { ...EDIT_PROFILE_ADD_TEXT },
  darkLabel: { color: "#f5f5f5" },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  helperText: {
    fontSize: 12,
    color: SL.textMuted,
    fontStyle: "italic",
    marginBottom: 8,
  },
  darkHelperText: { color: "#aaa" },
  input: {
    minHeight: 34,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    backgroundColor: "#fff",
    fontSize: 15,
    color: "#000",
  },
  darkInput: {
    backgroundColor: "#1f1f1f",
    borderColor: "#404040",
    color: "#fff",
  },
  socialLinkTopRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "nowrap",
    gap: 8,
    marginBottom: 8,
  },
  socialPlatformBox: {
    width: 132,
    minWidth: 120,
    maxWidth: 140,
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 10,
    backgroundColor: "#f0f0f0",
  },
  darkPlatformBox: {
    backgroundColor: "#333",
    borderColor: "#555",
  },
  socialPlatformDropdown: {
    width: 148,
    minWidth: 132,
    maxWidth: 160,
    marginBottom: 0,
    minHeight: 34,
    flexGrow: 0,
    flexShrink: 0,
  },
  socialPlatformLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#333",
    flexShrink: 1,
  },
  socialTitleInput: {
    flex: 1,
    minWidth: 80,
    marginBottom: 0,
    minHeight: 34,
  },
  socialLinkActionBtn: {
    flexShrink: 0,
  },
  interestInputRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  interestInput: {
    flex: 1,
    minWidth: 160,
  },
  interestAddBtn: {
    backgroundColor: SL.blue,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  interestAddBtnDisabled: { opacity: 0.45 },
  interestAddBtnText: { color: "#fff", fontWeight: "600", fontSize: 12 },
  interestCancelBtn: { paddingHorizontal: 6, paddingVertical: 5 },
  interestCancelText: { color: "#666", fontWeight: "600", fontSize: 12 },
  interestChipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  interestChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: SL.blueSoft || "rgba(36, 52, 194, 0.1)",
    borderRadius: 16,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 7,
    maxWidth: "100%",
  },
  darkInterestChip: { backgroundColor: "rgba(74, 158, 255, 0.18)" },
  interestChipSelected: { backgroundColor: SL.blue },
  interestChipLabelWrap: { flexShrink: 1 },
  interestChipText: { color: SL.blue, fontSize: 13, fontWeight: "600" },
  darkInterestChipText: { color: "#9ec5ff" },
  interestChipTextSelected: { color: "#fff" },
  resumeActionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  resumeVisibilityWrap: { marginLeft: "auto" },
  resumePreviewRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    flexWrap: "wrap",
    gap: 12,
    marginTop: 10,
    width: "100%",
  },
  resumeCard: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    maxWidth: "100%",
    padding: 8,
    borderWidth: 1,
    borderRadius: 8,
    borderColor: "#ddd",
  },
  darkResumeCard: { borderColor: "#444" },
  resumeFileMeta: {
    marginLeft: 10,
    flexShrink: 1,
    maxWidth: 180,
  },
  resumeImportStatus: {
    flexGrow: 1,
    flexShrink: 0,
    minWidth: 220,
    justifyContent: "flex-start",
  },
  resumeImportMessage: {
    fontSize: 13,
    lineHeight: 18,
    flexShrink: 0,
  },
  resumeUpdateBtn: {
    marginTop: 8,
    alignSelf: "flex-start",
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
  cancelPillDark: { backgroundColor: "#2d2d2d", borderColor: "#404040" },
  cancelPillText: { ...EDIT_PROFILE_PILL_TEXT, fontSize: 13, color: "#374151" },
  cancelPillTextDark: { color: "#e5e7eb" },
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
  savePillDark: { backgroundColor: SL.blue },
  savePillDisabled: { backgroundColor: "#ccc" },
  savePillText: { ...EDIT_PROFILE_PILL_TEXT, fontSize: 13, color: "#fff" },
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
  darkModalContainer: { backgroundColor: "#2d2d2d" },
  modalText: { fontSize: 16, marginBottom: 16, textAlign: "center", color: "#000" },
  darkModalText: { color: "#ffffff" },
  modalActions: { flexDirection: "row", gap: 10, marginTop: 10 },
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
  darkModalButton: { backgroundColor: "#4a9eff" },
  modalButtonText: { color: "#fff", fontWeight: "bold", fontSize: 16 },
});
