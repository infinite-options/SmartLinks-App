/**
 * Edit About Me from Profile Overview.
 * Live profile preview + PROFILE fields; Cancel/Save like Edit Offering.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import BottomNavBar from "../components/BottomNavBar";
import ProfileOverview from "../components/ProfileOverview";
import ConnectionVisibilityPicker, { resolveAudienceLevel, visibilityValueToAudience } from "../components/ConnectionVisibilityPicker";
import PhoneVerifiedBadge from "../components/PhoneVerifiedBadge";
import { useDarkMode } from "../contexts/DarkModeContext";
import { SL } from "../config/smartLinksTheme";
import { EDIT_PROFILE_PILL, EDIT_PROFILE_PILL_TEXT, editProfilePlaceholderProps } from "../utils/editProfileFormChrome";
import { USER_PROFILE_INFO_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { refreshSessionProfileFromNetwork } from "../utils/sessionProfile";
import { digitsForPhoneApi, formatPhoneNumberInput, formatUsPhoneDisplay } from "../utils/phoneVerification";
import { rejectNativeImageAsset, rejectWebImageFile } from "../utils/imageUploadLimits";
import { getAddressSuggestions, getPlaceAddressDetails, applyPlaceDetailsToAddressFields } from "../utils/googlePlaces";
import { parseCoordinateValue } from "../utils/validateCoordinates";
import { normalizeSocialLinks } from "../utils/socialLinksCodec";

const PROFILE_PAGE_BG = "#D6E6FA";
const LEAVE_WARNING = "You have unsaved changes. Are you sure you want to leave this page?";
const ProfileScreenAPI = USER_PROFILE_INFO_ENDPOINT;
/** Bio box: ~2-line min; grows with content up to a cap, then scrolls (same as Offering Description). */
const BIO_MIN_HEIGHT = 54;
const BIO_MAX_HEIGHT = 160;
const BIO_LINE_HEIGHT = 20;
const BIO_VERTICAL_PAD = 14;

function estimateBioHeight(text) {
  const value = String(text || "");
  if (!value) return BIO_MIN_HEIGHT;
  const newlineLines = value.split("\n").length;
  const wrappedLines = value.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 42)), 0);
  const lines = Math.max(2, newlineLines, wrappedLines);
  return Math.min(BIO_MAX_HEIGHT, Math.max(BIO_MIN_HEIGHT, lines * BIO_LINE_HEIGHT + BIO_VERTICAL_PAD));
}

function isVisibleInPreview(level) {
  return level !== "only_me";
}

function appendAudience(payload, audienceKey, value) {
  payload.append(audienceKey, JSON.stringify(visibilityValueToAudience(value)));
}

function resolveInitialPhoneVerified(user) {
  const pi = user?.personal_info;
  if (typeof pi?.phone_verified === "boolean") return pi.phone_verified;
  if (pi?.phone_verified === 1 || pi?.phone_verified === "1") return true;
  if (pi?.phone_verified === 0 || pi?.phone_verified === "0") return false;
  if (typeof user?.phone_verified === "boolean") return user.phone_verified;
  if (user?.phone_verified === 1 || user?.phone_verified === "1") return true;
  return false;
}

function getInitialHomeLatLng(user) {
  const pi = user?.personal_info;
  let lat = parseCoordinateValue(pi?.profile_personal_latitude);
  let lng = parseCoordinateValue(pi?.profile_personal_longitude);
  if ((lat == null || lng == null) && user?.homeCoordinates) {
    const parts = String(user.homeCoordinates)
      .split(/[,;]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 2) {
      lat = parseCoordinateValue(parts[0]);
      lng = parseCoordinateValue(parts[1]);
    }
  }
  return { lat, lng };
}

function buildAboutFormFromUser(user) {
  const home = getInitialHomeLatLng(user);
  const savedAddress = user?.personal_info?.profile_personal_home_address || user?.homeAddress || "";
  return {
    email: user?.email || "",
    firstName: user?.firstName || "",
    lastName: user?.lastName || "",
    phoneNumber: formatUsPhoneDisplay(user?.phoneNumber || user?.personal_info?.profile_personal_phone_number || ""),
    tagLine: user?.tagLine || "",
    shortBio: user?.shortBio || "",
    city: user?.city || "",
    state: user?.state || "",
    zip: user?.personal_info?.profile_personal_zip || user?.zip || "",
    homeLatitude: home.lat,
    homeLongitude: home.lng,
    cityVisibility: user?.cityVisibility || resolveAudienceLevel(user?.personal_info || user || {}, "profile_personal_city_audience"),
    stateVisibility: user?.stateVisibility || resolveAudienceLevel(user?.personal_info || user || {}, "profile_personal_state_audience"),
    emailVisibility: user?.emailVisibility || resolveAudienceLevel(user?.personal_info || user || {}, "profile_personal_email_audience"),
    phoneVisibility: user?.phoneVisibility || resolveAudienceLevel(user?.personal_info || user || {}, "profile_personal_phone_number_audience", "everyone"),
    tagLineVisibility: user?.tagLineVisibility || resolveAudienceLevel(user?.personal_info || user || {}, "profile_personal_tag_line_audience", "everyone"),
    shortBioVisibility: user?.shortBioVisibility || resolveAudienceLevel(user?.personal_info || user || {}, "profile_personal_short_bio_audience", "everyone"),
    imageVisibility: user?.imageVisibility || resolveAudienceLevel(user?.personal_info || user || {}, "profile_personal_image_audience"),
    homeAddress: savedAddress || (home.lat != null && home.lng != null ? [user?.city, user?.state].filter(Boolean).join(", ") : ""),
    profileImage: user?.profile_personal_image || user?.profileImage || "",
    phoneVerified: resolveInitialPhoneVerified(user),
  };
}

export default function EditAboutScreen({ route, navigation }) {
  const { user: routeUser, profile_uid: routeProfileUid } = route.params || {};
  const { darkMode } = useDarkMode();
  const profileUID = String(routeProfileUid || routeUser?.profile_uid || "").trim();

  const initial = useMemo(() => buildAboutFormFromUser(routeUser || {}), [routeUser]);

  const [formData, setFormData] = useState(() => ({ ...initial }));
  const [homeAddress, setHomeAddress] = useState(() => initial.homeAddress);
  const [profileImageUri, setProfileImageUri] = useState(() => initial.profileImage);
  const [originalProfileImage] = useState(() => initial.profileImage);
  const [deleteProfileImage, setDeleteProfileImage] = useState("");
  const [webImageFile, setWebImageFile] = useState(null);
  const [imageError, setImageError] = useState(false);
  const [imageUpdateKey, setImageUpdateKey] = useState(0);
  const [phoneVerified] = useState(() => initial.phoneVerified);
  const savedPhoneDigitsRef = useRef(digitsForPhoneApi(initial.phoneNumber));
  const [shortBioHeight, setShortBioHeight] = useState(() => estimateBioHeight(initial.shortBio));
  const [showEmailHideNameRequiredNote, setShowEmailHideNameRequiredNote] = useState(false);
  const [addressSuggestions, setAddressSuggestions] = useState([]);
  const [addressSearchLoading, setAddressSearchLoading] = useState(false);
  const addressDebounceRef = useRef(null);
  const fileInputRef = useRef(null);

  const [isChanged, setIsChanged] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showUnsavedChangesModal, setShowUnsavedChangesModal] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState(null);
  const suppressLeavePromptRef = useRef(false);
  const pendingRemoveActionRef = useRef(null);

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

  useEffect(
    () => () => {
      if (addressDebounceRef.current) clearTimeout(addressDebounceRef.current);
    },
    [],
  );

  const handleFieldChange = (fieldName, value) => {
    setFormData((prev) => {
      const next = { ...prev, [fieldName]: value };
      if (fieldName === "firstName" || fieldName === "lastName") {
        const first = String(fieldName === "firstName" ? value : next.firstName || "").trim();
        const last = String(fieldName === "lastName" ? value : next.lastName || "").trim();
        if ((!first || !last) && next.emailVisibility === "only_me") {
          next.emailVisibility = "everyone";
        }
      }
      return next;
    });
    if (fieldName === "firstName" || fieldName === "lastName") {
      const first = String(fieldName === "firstName" ? value : formData.firstName || "").trim();
      const last = String(fieldName === "lastName" ? value : formData.lastName || "").trim();
      if (first && last) setShowEmailHideNameRequiredNote(false);
    }
    setIsChanged(true);
  };

  const handleVisibilityChange = (fieldName, level) => {
    if (fieldName === "emailVisibility" && level === "only_me") {
      const first = String(formData.firstName || "").trim();
      const last = String(formData.lastName || "").trim();
      if (!first || !last) {
        setShowEmailHideNameRequiredNote(true);
        return;
      }
    }
    if (fieldName === "emailVisibility") setShowEmailHideNameRequiredNote(false);
    setFormData((prev) => ({ ...prev, [fieldName]: level }));
    setIsChanged(true);
  };

  const setProfileImageVisibility = (level) => {
    setFormData((prev) => ({ ...prev, imageVisibility: level }));
    setIsChanged(true);
  };

  const onHomeAddressChange = (text) => {
    setHomeAddress(text);
    setIsChanged(true);
    if (addressDebounceRef.current) clearTimeout(addressDebounceRef.current);
    if (!text.trim()) {
      setAddressSuggestions([]);
      setFormData((prev) => ({ ...prev, homeLatitude: null, homeLongitude: null, zip: "" }));
      return;
    }
    addressDebounceRef.current = setTimeout(async () => {
      try {
        const results = await getAddressSuggestions(text);
        setAddressSuggestions(results);
      } catch (err) {
        console.error("EditAboutScreen address suggestions error:", err);
      }
    }, 350);
  };

  const handleHomeAddressSelect = async (place) => {
    setAddressSuggestions([]);
    setAddressSearchLoading(true);
    try {
      const pd = await getPlaceAddressDetails(place.place_id);
      if (pd.lat == null || pd.lng == null) {
        Alert.alert("Error", "Could not determine coordinates for this address.");
        return;
      }
      const fields = applyPlaceDetailsToAddressFields(pd, place.description);
      setHomeAddress(fields.streetLine);
      setFormData((prev) => ({
        ...prev,
        homeLatitude: fields.lat,
        homeLongitude: fields.lng,
        city: fields.city || prev.city,
        state: fields.state || prev.state,
        zip: fields.zip || "",
      }));
      setIsChanged(true);
    } catch (err) {
      console.error("EditAboutScreen address select error:", err);
      Alert.alert("Error", "Could not load address details. Please try again.");
    } finally {
      setAddressSearchLoading(false);
    }
  };

  const handleWebImagePick = (event) => {
    const file = event.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (!file) return;
    if (rejectWebImageFile(file)) return;
    setWebImageFile(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      const imageUri = reader.result;
      if (originalProfileImage && originalProfileImage !== imageUri) {
        setDeleteProfileImage(originalProfileImage);
      }
      setProfileImageUri(imageUri);
      setImageError(false);
      setIsChanged(true);
      setImageUpdateKey((prev) => prev + 1);
    };
    reader.onerror = () => Alert.alert("Error", "Could not open that image. Please try a different file.");
    reader.readAsDataURL(file);
  };

  const handlePickImage = async () => {
    if (Platform.OS === "web") {
      fileInputRef.current?.click();
      return;
    }
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== "granted") {
        Alert.alert("Permission required", "Permission to access media library is required!");
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: "images",
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      });
      if (!result.canceled && result.assets?.length) {
        const asset = result.assets[0];
        if (await rejectNativeImageAsset(asset)) return;
        if (originalProfileImage && originalProfileImage !== asset.uri) {
          setDeleteProfileImage(originalProfileImage);
        }
        setProfileImageUri(asset.uri);
        setWebImageFile(null);
        setImageError(false);
        setIsChanged(true);
        setImageUpdateKey((prev) => prev + 1);
      }
    } catch (error) {
      console.error("EditAboutScreen image pick error:", error);
      Alert.alert("Error", "Failed to pick image.");
    }
  };

  const socialLinksForPreview = useMemo(() => {
    try {
      return normalizeSocialLinks(routeUser || {}).map((l) => ({
        platform: l.platform,
        title: l.title,
        url: l.url,
        icon: l.icon,
        isPublic: true,
      }));
    } catch {
      return [];
    }
  }, [routeUser]);

  const previewUser = {
    ...routeUser,
    profile_uid: profileUID,
    firstName: formData.firstName,
    lastName: formData.lastName,
    email: formData.email,
    phoneNumber: formData.phoneNumber,
    phoneVerified: phoneVerified && digitsForPhoneApi(formData.phoneNumber).length === 10 && digitsForPhoneApi(formData.phoneNumber) === savedPhoneDigitsRef.current,
    tagLine: isVisibleInPreview(formData.tagLineVisibility) ? formData.tagLine : "",
    shortBio: isVisibleInPreview(formData.shortBioVisibility) ? formData.shortBio : "",
    city: isVisibleInPreview(formData.cityVisibility) ? formData.city : "",
    state: isVisibleInPreview(formData.stateVisibility) ? formData.state : "",
    locationIsPublic: isVisibleInPreview(formData.cityVisibility) || isVisibleInPreview(formData.stateVisibility),
    emailIsPublic: isVisibleInPreview(formData.emailVisibility),
    phoneIsPublic: isVisibleInPreview(formData.phoneVisibility),
    tagLineIsPublic: isVisibleInPreview(formData.tagLineVisibility),
    shortBioIsPublic: isVisibleInPreview(formData.shortBioVisibility),
    imageIsPublic: isVisibleInPreview(formData.imageVisibility),
    profileImage: profileImageUri || "",
    socialLinks: socialLinksForPreview,
    socialLinksIsPublic: !!routeUser?.socialLinksIsPublic,
  };

  const canSave =
    isChanged &&
    !isLoading &&
    !!String(formData.firstName || "").trim() &&
    !!String(formData.lastName || "").trim();

  const handleSave = async () => {
    if (!profileUID) {
      Alert.alert("Error", "Profile ID is missing.");
      return;
    }
    if (!String(formData.firstName || "").trim() || !String(formData.lastName || "").trim()) {
      Alert.alert("Required Field", "Please enter first and last name before saving.");
      return;
    }

    setIsLoading(true);
    try {
      const payload = new FormData();
      payload.append("profile_uid", profileUID);
      payload.append("profile_personal_first_name", formData.firstName);
      payload.append("profile_personal_last_name", formData.lastName);
      payload.append("profile_personal_phone_number", formData.phoneNumber);
      payload.append("profile_personal_tag_line", formData.tagLine);
      payload.append("profile_personal_short_bio", formData.shortBio);
      payload.append("profile_personal_city", formData.city);
      payload.append("profile_personal_state", formData.state);
      payload.append("profile_personal_zip", formData.zip || "");
      payload.append("profile_personal_home_address", homeAddress);
      if (formData.homeLatitude != null && formData.homeLongitude != null) {
        payload.append("profile_personal_latitude", String(formData.homeLatitude));
        payload.append("profile_personal_longitude", String(formData.homeLongitude));
      } else {
        payload.append("profile_personal_latitude", "");
        payload.append("profile_personal_longitude", "");
      }
      appendAudience(payload, "profile_personal_city_audience", formData.cityVisibility);
      appendAudience(payload, "profile_personal_state_audience", formData.stateVisibility);
      appendAudience(payload, "profile_personal_phone_number_audience", formData.phoneVisibility);
      appendAudience(payload, "profile_personal_email_audience", formData.emailVisibility);
      appendAudience(payload, "profile_personal_tag_line_audience", formData.tagLineVisibility);
      appendAudience(payload, "profile_personal_short_bio_audience", formData.shortBioVisibility);
      appendAudience(payload, "profile_personal_image_audience", formData.imageVisibility);

      if (profileImageUri && !imageError && profileImageUri !== originalProfileImage) {
        if (Platform.OS === "web" && webImageFile) {
          payload.append("profile_image", webImageFile);
        } else {
          try {
            const uriParts = profileImageUri.split(".");
            const fileType = uriParts[uriParts.length - 1].split(/[?#]/)[0] || "jpg";
            if (Platform.OS !== "web") {
              await FileSystem.getInfoAsync(profileImageUri);
            }
            if (profileImageUri.startsWith("data:") || profileImageUri.startsWith("blob:")) {
              const response = await fetch(profileImageUri);
              const blob = await response.blob();
              payload.append("profile_image", new File([blob], "profile.jpg", { type: blob.type || "image/jpeg" }));
            } else {
              payload.append("profile_image", {
                uri: profileImageUri,
                name: `profile.${fileType}`,
                type: `image/${fileType === "jpg" ? "jpeg" : fileType}`,
              });
            }
          } catch (err) {
            console.error("EditAboutScreen image prepare error:", err);
          }
        }
      }
      if (deleteProfileImage && !imageError) {
        payload.append("delete_profile_image", deleteProfileImage);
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
        console.warn("EditAboutScreen - refreshSessionProfileFromNetwork failed:", e);
      }

      suppressLeavePromptRef.current = true;
      setIsChanged(false);
      navigation.replace("Profile", {
        profile_uid: profileUID,
        initialTab: "overview",
      });
    } catch (err) {
      console.error("EditAboutScreen save error:", err);
      Alert.alert("Error", err?.message || "Could not save profile.");
    } finally {
      setIsLoading(false);
    }
  };

  const renderField = (label, value, visibilityLevel, fieldName, visibilityFieldName, pickerProps = { allowCircleLevel: true }) => (
    <View style={styles.fieldContainer}>
      <View style={[styles.labelRow, fieldName === "email" && showEmailHideNameRequiredNote && styles.emailLabelRow]}>
        <Text style={[styles.label, darkMode && styles.darkLabel, fieldName === "email" && styles.emailLabelWrap]}>
          {label}
          {fieldName === "email" && showEmailHideNameRequiredNote ? (
            <Text style={styles.emailHideNameRequiredNote}> (Cannot hide Email unless First and Last Names have been entered)</Text>
          ) : null}
        </Text>
        {visibilityFieldName ? (
          <ConnectionVisibilityPicker value={visibilityLevel} onChange={(level) => handleVisibilityChange(visibilityFieldName, level)} darkMode={darkMode} {...pickerProps} />
        ) : (
          <Text style={[styles.toggleText, styles.alwaysHiddenLabel, darkMode && styles.darkAlwaysHiddenLabel]}>Always Visible</Text>
        )}
      </View>
      <TextInput
        style={[
          styles.input,
          darkMode && styles.darkInput,
          (fieldName === "firstName" || fieldName === "lastName") && !String(value || "").trim() && styles.inputError,
          fieldName === "email" && styles.disabledInput,
          fieldName === "email" && darkMode && styles.darkDisabledInput,
        ]}
        value={value}
        onChangeText={(text) => handleFieldChange(fieldName, text)}
        editable={fieldName !== "email"}
        placeholder={`Enter ${label.toLowerCase()}`}
        {...editProfilePlaceholderProps(darkMode)}
      />
    </View>
  );

  const draftDigits = digitsForPhoneApi(formData.phoneNumber);
  const hasPhone = draftDigits.length === 10;
  const draftMatchesSaved = hasPhone && draftDigits === savedPhoneDigitsRef.current;
  const showAsVerified = phoneVerified && draftMatchesSaved;
  const hasRecordedLocation = formData.homeLatitude != null && formData.homeLongitude != null;
  const hasBioText = String(formData.shortBio || "").length > 0;
  const bioBoxHeight = hasBioText
    ? Math.min(BIO_MAX_HEIGHT, Math.max(BIO_MIN_HEIGHT, shortBioHeight))
    : BIO_MIN_HEIGHT;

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
      <SmartLinksBrandHeader screen='profile' pageTitle='Edit About Me' onBackPress={requestLeave} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps='handled'>
          <View style={[styles.sectionCard, darkMode && styles.sectionCardDark]}>
            <Text style={[styles.previewLabel, darkMode && styles.darkLabel]}>Profile preview (how you'll appear on your page):</Text>
            <ProfileOverview
              key={`about-preview-${imageUpdateKey}`}
              user={previewUser}
              isCurrentUserProfile
              identityOnly
              showOnline
              underAvatar={
                <View style={styles.miniCardImageControls}>
                  <View style={styles.miniCardVisibilityWrap}>
                    <ConnectionVisibilityPicker value={formData.imageVisibility} onChange={setProfileImageVisibility} darkMode={darkMode} allowCircleLevel compactVisibleLabel />
                  </View>
                  <TouchableOpacity onPress={handlePickImage} accessibilityRole='button' accessibilityLabel='Upload Image' style={styles.miniCardUploadBtn}>
                    <Text style={[styles.uploadLink, darkMode && styles.darkUploadLink]}>Upload Image</Text>
                  </TouchableOpacity>
                </View>
              }
            />
            {Platform.OS === "web"
              ? React.createElement("input", {
                  ref: fileInputRef,
                  type: "file",
                  accept: "image/*",
                  style: { display: "none" },
                  onChange: handleWebImagePick,
                })
              : null}
          </View>

          <View style={[styles.sectionCard, darkMode && styles.sectionCardDark, { marginTop: 12 }]}>
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionIcon, { backgroundColor: SL.blueSoft }]}>
                <Ionicons name='person' size={16} color={SL.blue} />
              </View>
              <Text style={[styles.sectionTitle, darkMode && styles.sectionTitleDark]}>Profile</Text>
            </View>

            {renderField("First Name", formData.firstName, undefined, "firstName", null)}
            {renderField("Last Name", formData.lastName, undefined, "lastName", null)}

            <View style={styles.fieldContainer}>
              <View style={styles.labelRow}>
                <Text style={[styles.label, darkMode && styles.darkLabel]}>Mobile Phone Number</Text>
                <ConnectionVisibilityPicker value={formData.phoneVisibility} onChange={(level) => handleVisibilityChange("phoneVisibility", level)} darkMode={darkMode} allowCircleLevel />
              </View>
              {hasPhone ? (
                showAsVerified ? (
                  <PhoneVerifiedBadge showLabel size={14} style={styles.phoneStatusBelow} />
                ) : (
                  <Text style={[styles.phoneUnverifiedHint, styles.phoneStatusBelow, darkMode && styles.darkHint]}>Not verified — verify in Settings → Messages Privacy</Text>
                )
              ) : null}
              <TextInput
                style={[styles.input, darkMode && styles.darkInput]}
                value={formData.phoneNumber}
                onChangeText={(text) => handleFieldChange("phoneNumber", formatPhoneNumberInput(text))}
                placeholder='Enter phone number'
                {...editProfilePlaceholderProps(darkMode)}
                maxLength={17}
                keyboardType='phone-pad'
              />
            </View>

            {renderField("Email", formData.email, formData.emailVisibility, "email", "emailVisibility")}

            <View style={[styles.fieldContainer, styles.placesSearchContainer]}>
              <View style={styles.labelRow}>
                <Text style={[styles.label, darkMode && styles.darkLabel]}>Address (for location services)</Text>
                <Text style={[styles.toggleText, styles.alwaysHiddenLabel, darkMode && styles.darkAlwaysHiddenLabel]}>Always Hidden</Text>
              </View>
              <TextInput
                style={[styles.input, darkMode && styles.darkInput]}
                placeholder={hasRecordedLocation ? "Location already recorded. Enter new address to change." : "Start typing your home address"}
                {...editProfilePlaceholderProps(darkMode)}
                value={homeAddress}
                onChangeText={onHomeAddressChange}
                autoCapitalize='words'
                autoCorrect={false}
              />
              {addressSearchLoading ? <ActivityIndicator size='small' color={SL.navyDeep} style={{ marginTop: 8 }} /> : null}
              {addressSuggestions.length > 0 ? (
                <View style={[styles.placesSuggestionsList, darkMode && styles.darkPlacesSuggestionsList]}>
                  {addressSuggestions.map((item) => (
                    <TouchableOpacity key={item.place_id} style={[styles.placesSuggestionRow, darkMode && styles.darkPlacesSuggestionRow]} onPress={() => handleHomeAddressSelect(item)} activeOpacity={0.7}>
                      <Text style={[styles.placesSuggestionMain, darkMode && styles.darkLabel]}>{item.structured_formatting?.main_text || item.description}</Text>
                      {item.structured_formatting?.secondary_text ? (
                        <Text style={[styles.placesSuggestionSub, darkMode && styles.darkHint]}>{item.structured_formatting.secondary_text}</Text>
                      ) : null}
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
            </View>

            {renderField("City", formData.city, formData.cityVisibility, "city", "cityVisibility")}
            {renderField("State", formData.state, formData.stateVisibility, "state", "stateVisibility")}
            {renderField("Tagline", formData.tagLine, formData.tagLineVisibility, "tagLine", "tagLineVisibility", { simple: true })}

            <View style={styles.fieldContainer}>
              <View style={styles.labelRow}>
                <Text style={[styles.label, darkMode && styles.darkLabel]}>Bio (max 500 characters)</Text>
                <ConnectionVisibilityPicker value={formData.shortBioVisibility} onChange={(level) => handleVisibilityChange("shortBioVisibility", level)} darkMode={darkMode} simple />
              </View>
              <TextInput
                style={[
                  styles.input,
                  styles.textarea,
                  {
                    minHeight: BIO_MIN_HEIGHT,
                    maxHeight: BIO_MAX_HEIGHT,
                    lineHeight: BIO_LINE_HEIGHT,
                    height: bioBoxHeight,
                  },
                  darkMode && styles.darkInput,
                ]}
                value={formData.shortBio}
                onChangeText={(text) => {
                  handleFieldChange("shortBio", text.slice(0, 500));
                  setShortBioHeight(estimateBioHeight(text));
                }}
                placeholder='Submit Here'
                {...editProfilePlaceholderProps(darkMode)}
                multiline
                textAlignVertical='top'
                scrollEnabled={bioBoxHeight >= BIO_MAX_HEIGHT}
                onContentSizeChange={(event) => {
                  // Native: refine from measured content. Skip web — contentSize mirrors
                  // the styled height and inflated the box to maxHeight.
                  if (Platform.OS === "web") return;
                  if (!String(formData.shortBio || "").length) return;
                  const next = Math.ceil(event.nativeEvent.contentSize.height);
                  setShortBioHeight((prev) => {
                    if (Math.abs(next - prev) < 2) return prev;
                    return Math.min(BIO_MAX_HEIGHT, Math.max(BIO_MIN_HEIGHT, next));
                  });
                }}
              />
            </View>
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
              accessibilityLabel='Save about me'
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
  previewLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: SL.textPrimary,
    marginBottom: 10,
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
  sectionTitleDark: { color: "#f5f5f5" },
  fieldContainer: { marginBottom: 14 },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 6,
  },
  emailLabelRow: { alignItems: "flex-start" },
  label: { flex: 1, fontSize: 14, fontWeight: "600", color: SL.textPrimary },
  darkLabel: { color: "#f5f5f5" },
  emailLabelWrap: { flexShrink: 1 },
  emailHideNameRequiredNote: { fontSize: 11, fontWeight: "400", color: "#c0392b" },
  toggleText: { fontSize: 12 },
  alwaysHiddenLabel: { color: "#666666", fontStyle: "italic" },
  darkAlwaysHiddenLabel: { color: "#999999" },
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
  disabledInput: { backgroundColor: "#f0f0f0", color: "#666" },
  darkDisabledInput: { backgroundColor: "#333", color: "#aaa" },
  inputError: { borderColor: "#c0392b" },
  textarea: {
    minHeight: 54,
    maxHeight: 160,
    lineHeight: 20,
    textAlignVertical: "top",
  },
  phoneStatusBelow: { alignSelf: "stretch", marginBottom: 8 },
  phoneUnverifiedHint: { fontSize: 12, lineHeight: 16, color: "#e65100", fontWeight: "600" },
  darkHint: { color: "#aaa" },
  placesSearchContainer: { zIndex: 10 },
  placesSuggestionsList: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    borderRadius: 10,
    backgroundColor: "#fff",
    overflow: "hidden",
  },
  darkPlacesSuggestionsList: {
    backgroundColor: "#1f1f1f",
    borderColor: "#404040",
  },
  placesSuggestionRow: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: SL.cardBorder,
  },
  darkPlacesSuggestionRow: { borderBottomColor: "#404040" },
  placesSuggestionMain: { fontSize: 14, color: SL.textPrimary, fontWeight: "600" },
  placesSuggestionSub: { fontSize: 12, color: "#666", marginTop: 2 },
  miniCardImageControls: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingTop: 2,
  },
  miniCardVisibilityWrap: { alignItems: "center", justifyContent: "center" },
  miniCardUploadBtn: { alignSelf: "center" },
  uploadLink: { color: SL.blue, fontWeight: "700", fontSize: 13 },
  darkUploadLink: { color: "#8ab4f8" },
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
