//EditProfileScreen.js
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import { View, Text, TextInput, TouchableOpacity, Alert, StyleSheet, ScrollView, Modal, ActivityIndicator, Keyboard, UIManager, findNodeHandle, Platform, BackHandler, Linking } from "react-native";
import BottomNavBar from "../components/BottomNavBar";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import ProfileOverview, { PROFILE_TABS } from "../components/ProfileOverview";
import { SL } from "../config/smartLinksTheme";
import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system";
import * as DocumentPicker from "expo-document-picker";
import { ResumeQuickLook, ResumeThumbnail } from "../components/ResumeQuickLook";
import FormAssistant from "../components/FormAssistant";
import { useDarkMode } from "../contexts/DarkModeContext";
import { useFocusEffect } from "@react-navigation/native";
import { useUnread } from "../contexts/UnreadContext";
import PhoneVerifiedBadge from "../components/PhoneVerifiedBadge";
import { getPersonalDisplayFlags } from "../utils/profileAudience";
import { digitsForPhoneApi, fetchAuthMe, formatPhoneNumberInput, formatUsPhoneDisplay, getCachedPhoneIdentity, persistPhoneIdentity } from "../utils/phoneVerification";

import {
  editProfilePlaceholderProps as overviewPlaceholderProps,
  EDIT_PROFILE_PILL,
  EDIT_PROFILE_PILL_TEXT,
  EDIT_PROFILE_SECTION_TITLE,
  EDIT_PROFILE_TITLE_ROW,
  EDIT_PROFILE_ADD_BUTTON,
  EDIT_PROFILE_ADD_TEXT,
} from "../utils/editProfileFormChrome";

// PROFILE-SPECIFIC
import ExperienceSection from "../components/ExperienceSection";
import EducationSection from "../components/EducationSection";
import GiftRegistrySection, { validateGiftRegistry } from "../components/GiftRegistrySection";
import ExpertiseSection, { validateExpertise, validateExpertiseTax, validateExpertiseShipping, validateExpertiseReturnWindow, RETURN_WINDOW_VALIDATION_MESSAGE } from "../components/ExpertiseSection";
import { TAX_RATE_VALIDATION_MESSAGE } from "../utils/taxValidation";
import SeekingSection, { validateSeeking, validateSeekingShipping, validateSeekingReturnWindow } from "../components/SeekingSection";
import EventsSection from "../components/EventsSection";
import BusinessSection from "../components/BusinessSection";
import { USER_PROFILE_INFO_ENDPOINT, BUSINESS_INFO_ENDPOINT, LINKEDIN_IMPORT_ENDPOINT, RESUME_IMPORT_ENDPOINT, RESUME_FILE_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getSessionProfile, parseOwnedProfileBusinessInfo, refreshSessionProfileFromNetwork } from "../utils/sessionProfile";
import { resolveProfileItemImageUri, isRemoteHttpUrl } from "../utils/resolveProfileItemImageUri";
import { getOfferingModeratedState, isOfferingModeratedBlocked, MODERATED_ACKNOWLEDGED } from "../utils/offeringModeration";
import { getSeekingModeratedState, isSeekingModeratedBlocked } from "../utils/seekingModeration";
import { buildProfileModerationItem, isProfileOwnerRestricted } from "../utils/profileModeration";
import { mapOfferingFormToPayload, mapProfileOfferingToFormItem } from "../utils/offeringResubmission";
import { mapProfileWishToFormItem, mapWishFormToPayload } from "../utils/wishResubmission";
import { parseCoordinateValue } from "../utils/validateCoordinates";
import { alertImageTooLarge, rejectNativeImageAsset, rejectWebImageFile } from "../utils/imageUploadLimits";
import ConnectionVisibilityPicker, {
  resolveAudienceLevel,
  resolveVisibilityLevel,
  parseVisibilityValue,
  visibilityFromIsPublic,
  visibilityValueToAudience,
} from "../components/ConnectionVisibilityPicker";

function isPublicFlag(value) {
  return value === 1 || value === "1" || value === true;
}

/** Whether a connection-visibility level shows the field at all in the MiniCard/MicroCard live
 * preview - true for anything but Only Me. Audience badges are omitted on the owner's own
 * preview; field presence alone reflects Visible vs Hide. */
function isVisibleInPreview(level) {
  return level !== "only_me";
}

/** Append a personal-info `*_audience` JSON field to a multipart payload.
 * Only Me → null; otherwise { degree: "all"|1|2|3, circles: string[] }. */
function appendAudience(payload, audienceKey, value) {
  const audience = visibilityValueToAudience(value);
  payload.append(audienceKey, JSON.stringify(audience));
}

function businessEntryVisibilityFromApi(biz) {
  if (biz?.individualIsPublic !== undefined) return !!biz.individualIsPublic;
  if (biz?.isPublic !== undefined) return !!biz.isPublic;
  return isPublicFlag(biz?.bu_individual_business_is_public);
}

/** Resolve a View ref to a DOM node on web (for scrollIntoView). */
function resolveScrollTargetNode(targetRef) {
  if (!targetRef) return null;
  if (Platform.OS !== "web") return findNodeHandle(targetRef);
  if (targetRef.nodeType === 1) return targetRef;
  const handle = findNodeHandle(targetRef);
  if (handle?.nodeType === 1) return handle;
  if (targetRef._nativeNode?.nodeType === 1) return targetRef._nativeNode;
  return null;
}

function mapBusinessEntryForEdit(biz) {
  const visible = businessEntryVisibilityFromApi(biz);
  return {
    profile_business_uid: biz.profile_business_uid || "",
    business_uid: biz.business_uid || biz.profile_business_business_id || "",
    name: biz.name || biz.profile_business_name || "",
    role: biz.role || biz.profile_business_role || biz.bu_role || "",
    isPublic: visible,
    individualIsPublic: visible,
    isApproved: biz.isApproved !== undefined ? biz.isApproved : biz.profile_business_approved === "1",
    isNew: biz.isNew || false,
    business_updated_at: biz.business_updated_at ?? biz.updated_at,
  };
}
import { getAddressSuggestions, getPlaceAddressDetails, applyPlaceDetailsToAddressFields } from "../utils/googlePlaces";
import { normalizePersonalInterests, personalInterestsToPayload } from "../utils/personalInterests";
import { Ionicons } from "@expo/vector-icons";
import { Dropdown } from "react-native-element-dropdown";
import { SOCIAL_PLATFORM_OPTIONS, socialPlatformMeta, encodeSocialLinkKey, decodeSocialLinkKey, socialLinkPublicKey } from "../utils/socialLinksCodec";

const ProfileScreenAPI = USER_PROFILE_INFO_ENDPOINT;

/** Same pill tabs as ProfileScreen / ProfileOverview. */

function parseProfileJsonArray(val) {
  if (val == null || val === "") return [];
  let value = val;
  if (typeof val === "string") {
    try {
      value = JSON.parse(val);
    } catch {
      return [];
    }
  }
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return [value];
  return [];
}

function leaveEditProfile(navigation) {
  if (navigation?.canGoBack?.()) {
    navigation.goBack();
    return;
  }
  navigation.replace("Profile");
}

/** Rebuild the Edit Profile `user` param after a refresh drops route.params. */
function mapRawProfileToEditUser(json, profileUid, sessionBusinesses) {
  const pi = json?.personal_info || {};
  const uid = String(profileUid || pi.profile_personal_uid || "").trim();
  const image = pi.profile_personal_image ? String(pi.profile_personal_image) : "";
  return {
    profile_uid: uid,
    email: json?.user_email || "",
    firstName: pi.profile_personal_first_name || "",
    lastName: pi.profile_personal_last_name || "",
    phoneNumber: formatUsPhoneDisplay(pi.profile_personal_phone_number || ""),
    phone_verified: resolveInitialPhoneVerified({ personal_info: pi, phone_verified: json?.phone_verified }),
    tagLine: pi.profile_personal_tag_line || "",
    city: pi.profile_personal_city || "",
    state: pi.profile_personal_state || "",
    shortBio: pi.profile_personal_short_bio || "",
    homeAddress: pi.profile_personal_home_address || "",
    personal_info: pi,
    cityVisibility: resolveAudienceLevel(pi, "profile_personal_city_audience"),
    stateVisibility: resolveAudienceLevel(pi, "profile_personal_state_audience"),
    emailVisibility: resolveAudienceLevel(pi, "profile_personal_email_audience"),
    phoneVisibility: resolveAudienceLevel(pi, "profile_personal_phone_number_audience", "everyone"),
    tagLineVisibility: resolveAudienceLevel(pi, "profile_personal_tag_line_audience", "everyone"),
    shortBioVisibility: resolveAudienceLevel(pi, "profile_personal_short_bio_audience", "everyone"),
    experienceVisibility: resolveAudienceLevel(pi, "profile_personal_experience_audience"),
    educationVisibility: resolveAudienceLevel(pi, "profile_personal_education_audience"),
    giftRegistryVisibility: resolveAudienceLevel(pi, "profile_personal_gift_registry_audience"),
    expertiseVisibility: resolveAudienceLevel(pi, "profile_personal_expertise_audience", "everyone"),
    wishesVisibility: resolveAudienceLevel(pi, "profile_personal_wishes_audience", "everyone"),
    businessVisibility: resolveAudienceLevel(pi, "profile_personal_business_audience"),
    socialVisibility: resolveAudienceLevel(pi, "profile_personal_social_audience"),
    imageVisibility: resolveAudienceLevel(pi, "profile_personal_image_audience"),
    resumeVisibility: resolveAudienceLevel(pi, "profile_personal_resume_audience"),
    ...getPersonalDisplayFlags(pi),
    profileImage: image,
    profile_personal_image: image,
    interests: normalizePersonalInterests(pi.profile_personal_interests),
    experience: parseProfileJsonArray(json?.experience_info),
    education: parseProfileJsonArray(json?.education_info),
    giftRegistry: parseProfileJsonArray(json?.gift_registry_info),
    expertise: parseProfileJsonArray(json?.expertise_info),
    wishes: parseProfileJsonArray(json?.wishes_info),
    businesses: Array.isArray(sessionBusinesses) && sessionBusinesses.length > 0 ? sessionBusinesses : parseOwnedProfileBusinessInfo(json?.business_info),
    links_info: Array.isArray(json?.links_info) ? json.links_info : [],
    profileModerationItem: buildProfileModerationItem(json),
  };
}

function mapGiftRegistryEntryFromApi(e) {
  const costRaw = e.approxCost ?? e.profile_gift_approx_cost;
  const qtyRaw = e.quantity ?? e.profile_gift_quantity;
  const visibility = e.visibility || resolveVisibilityLevel(e, "profile_gift_visibility", "profile_gift_is_public", "profile_gift_visibility_circles", "profile_gift_visibility_degrees");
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

function buildGiftRegistryFromUser(user) {
  const rows = user?.giftRegistry || user?.gift_registry || [];
  if (!Array.isArray(rows) || rows.length === 0) return [];
  return rows.map(mapGiftRegistryEntryFromApi);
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

function resolveInitialPhoneVerified(user) {
  const pi = user?.personal_info;
  if (typeof pi?.phone_verified === "boolean") return pi.phone_verified;
  if (pi?.phone_verified === 1 || pi?.phone_verified === "1") return true;
  if (pi?.phone_verified === 0 || pi?.phone_verified === "0") return false;
  if (typeof user?.phone_verified === "boolean") return user.phone_verified;
  if (user?.phone_verified === 1 || user?.phone_verified === "1") return true;
  return false;
}

function truthyFlag(value) {
  return value === true || value === 1 || value === "1";
}

function splitModeratedExpertise(user, profileUid) {
  const uid = String(profileUid || user?.profile_uid || "").trim();
  const mapped = (user?.expertise || []).map((e) => mapProfileOfferingToFormItem(e, uid));
  const moderated = mapped.filter((e) => isOfferingModeratedBlocked(e) && getOfferingModeratedState(e) !== MODERATED_ACKNOWLEDGED);
  const editable = mapped.filter((e) => !isOfferingModeratedBlocked(e));
  return {
    moderated,
    expertise: editable.length > 0 ? editable : [],
  };
}

function splitModeratedWishes(user, profileUid) {
  const uid = String(profileUid || user?.profile_uid || "").trim();
  const mapped = (user?.wishes || []).map((w) => mapProfileWishToFormItem(w, uid));
  const moderated = mapped.filter((w) => isSeekingModeratedBlocked(w) && getSeekingModeratedState(w) !== MODERATED_ACKNOWLEDGED);
  const editable = mapped.filter((w) => !isSeekingModeratedBlocked(w));
  return {
    moderated,
    wishes: editable.length > 0 ? editable : [],
  };
}

/** Collect every social-link storage key known from a profile payload (for clear-on-rename). */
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

  // Seed the three default platforms if missing (empty URL rows for editing).
  // Backend deletes social_link rows with an empty URL, so a Hidden empty Instagram/Twitter
  // cannot persist — without a row we must default to Hidden or they "come back" Visible.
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

function buildExperienceFromUser(user, profileUid) {
  const uid = String(profileUid || user?.profile_uid || "").trim();
  return (
    user?.experience?.map((e) => {
      const rawImg = e.profile_experience_image || "";
      const resolved = resolveProfileItemImageUri(rawImg, uid);
      return {
        profile_experience_uid: e.profile_experience_uid || "",
        company: e.company || e.profile_experience_company_name || "",
        title: e.title || e.profile_experience_position || "",
        description: e.description || e.profile_experience_description || "",
        startDate: e.startDate || e.profile_experience_start_date || "",
        endDate: e.endDate || e.profile_experience_end_date || "",
        isCurrent:
          String(e.endDate || e.profile_experience_end_date || "")
            .trim()
            .toLowerCase() === "present",
        isPublic: e.isPublic !== undefined ? e.isPublic : e.profile_experience_is_public === 1,
        profile_experience_image: rawImg,
        profile_experience_image_is_public: e.profile_experience_image_is_public === 0 || e.profile_experience_image_is_public === "0" ? 0 : 1,
        _jobNewImageUri: "",
        _jobWebImageFile: null,
        _jobOriginalImage: isRemoteHttpUrl(resolved) ? resolved : "",
        _jobDeleteImageUrl: "",
        _jobImageError: false,
      };
    }) || [
      {
        company: "",
        title: "",
        description: "",
        startDate: "",
        endDate: "",
        isCurrent: false,
        isPublic: true,
        profile_experience_image: "",
        profile_experience_image_is_public: 1,
        _jobNewImageUri: "",
        _jobWebImageFile: null,
        _jobOriginalImage: "",
        _jobDeleteImageUrl: "",
        _jobImageError: false,
      },
    ]
  );
}

function buildEducationFromUser(user, profileUid) {
  const uid = String(profileUid || user?.profile_uid || "").trim();
  return (
    user?.education?.map((e) => {
      const rawImg = e.profile_education_image || "";
      const resolved = resolveProfileItemImageUri(rawImg, uid);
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
    }) || [
      {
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
      },
    ]
  );
}

// ---- LinkedIn import helpers ----------------------------------------------
// Turn rows from POST /api/v1/linkedin/import into full form items, with the same
// image fields ExperienceSection / EducationSection create for a new card.
const toImportedExperienceItem = (e) => ({
  company: e.company || "",
  title: e.title || "",
  description: e.description || "",
  startDate: e.startDate || "",
  endDate: e.endDate || "",
  isCurrent: !!e.isCurrent,
  isPublic: true,
  profile_experience_image: e.logo || "", // Logo.dev link, shown from Logo.dev (never copied)
  profile_experience_image_is_public: 1,
  _jobNewImageUri: "",
  _jobWebImageFile: null,
  _jobOriginalImage: "",
  _jobDeleteImageUrl: "",
  _jobImageError: false,
});

const toImportedEducationItem = (e) => ({
  school: e.school || "",
  degree: e.degree || "",
  startDate: e.startDate || "",
  endDate: e.endDate || "",
  isCurrent: !!e.isCurrent,
  isPublic: true,
  profile_education_image: e.logo || "", // Logo.dev link, shown from Logo.dev (never copied)
  profile_education_image_is_public: 1,
  _eduNewImageUri: "",
  _eduWebImageFile: null,
  _eduOriginalImage: "",
  _eduDeleteImageUrl: "",
  _eduImageError: false,
});

// Comparable form of a company or school name: "Google LLC" -> "google", "San José State University" -> "san jose state university"
const normalizeOrgName = (name) =>
  String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(inc|llc|ltd|limited|corp|corporation|co|company|pvt|private|plc|gmbh|the)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Same job = same company + same start date (a resume and LinkedIn often word the title differently).
const experienceKey = (x) =>
  `${normalizeOrgName(x.company)}|${
    x.startDate ||
    String(x.title || "")
      .toLowerCase()
      .trim()
  }`;
// Same school = same school + same graduation year (degree names are often worded differently).
const educationKey = (x) =>
  `${normalizeOrgName(x.school)}|${
    String(x.endDate || "").slice(-4) ||
    String(x.degree || "")
      .toLowerCase()
      .trim()
  }`;

const isFilledExperience = (x) => x.profile_experience_uid || x.company || x.title;
const isFilledEducation = (x) => x.profile_education_uid || x.school || x.degree;

// Shared look for the import buttons (Upload resume, Update, LinkedIn Import).
const IMPORT_BUTTON_STYLE = { ...EDIT_PROFILE_PILL, borderWidth: 1.5, borderColor: SL.blue, backgroundColor: "transparent" };
const IMPORT_BUTTON_TEXT_STYLE = { ...EDIT_PROFILE_PILL_TEXT, color: SL.blue };

const formatFileSize = (bytes) => {
  if (!bytes) return "";
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

// Preview links made in the browser ("blob:") must be released; saved-resume links are plain https.
const releasePreview = (url) => {
  if (Platform.OS === "web" && typeof url === "string" && url.startsWith("blob:")) URL.revokeObjectURL(url);
};

// The saved resume's details from the backend, in the shape the thumbnail uses.
const toResumeFileState = (saved) => ({
  name: saved.file_name,
  size: saved.size_bytes,
  isPdf: saved.content_type === "application/pdf" || /\.pdf$/i.test(saved.file_name || ""),
  previewUrl: saved.view_url,
  stored: true,
});

// Removes the import markers (badges, Undo details) once changes are saved.
const clearImportMarks = (list) => (list || []).map(({ _importStatus, _importBatch, _importAdded, _importUndo, _importPrevStatus, ...rest }) => rest);

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// What Update would do, as one short line: "Found 2 new jobs, 2 new schools and 1 update."
const foundNewMessage = ({ newJobs, newSchools, updates }) => {
  const parts = [newJobs && plural(newJobs, "new job", "new jobs"), newSchools && plural(newSchools, "new school", "new schools"), updates && plural(updates, "update", "updates")].filter(Boolean);
  if (!parts.length) return "Already up to date.";
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
  return `Found ${list}.`;
};

/**
 * Merge imported entries into the form. Blank placeholder cards are dropped. An imported entry
 * that matches an existing card UPDATES it (see experienceUpdates / educationUpdates); the rest
 * are added. Every card the import touches remembers what changed (for the badges and Undo).
 * Returns { list, addedCount, updatedCount }.
 */
function mergeImportedItems(existing, incoming, keyOf, isFilled, updatesFor, batchId) {
  const list = (existing || []).filter(isFilled);
  const indexByKey = new Map(list.map((item, i) => [keyOf(item), i]));
  let addedCount = 0;
  let updatedCount = 0;
  for (const item of incoming) {
    const key = keyOf(item);
    const i = indexByKey.get(key);
    if (i === undefined) {
      indexByKey.set(key, list.length);
      // A copy of exactly what was added, so Undo can tell whether the user edited it since.
      list.push({ ...item, _importStatus: "new", _importBatch: batchId, _importAdded: { ...item } });
      addedCount += 1;
      continue;
    }
    const current = list[i];
    const changes = updatesFor(current, item);
    if (Object.keys(changes).length > 0) {
      // Each changed field's old and new value, so Undo can put back only what the import changed.
      const undo = {};
      for (const field of Object.keys(changes)) undo[field] = { before: current[field], after: changes[field] };
      list[i] = {
        ...current,
        ...changes,
        _importStatus: current._importStatus || "updated",
        _importPrevStatus: current._importStatus,
        _importBatch: batchId,
        _importUndo: undo,
      };
      updatedCount += 1;
    }
  }
  return { list, addedCount, updatedCount };
}

// True when the user changed anything on a card the import added.
const editedSinceImport = (item) => Object.keys(item._importAdded || {}).some((field) => item[field] !== item._importAdded[field]);

// Reverse one import: remove cards it added (unless edited since) and restore fields it changed
// (unless changed again since). Everything else, including the user's own edits, is untouched.
function undoImportBatch(list, batchId) {
  return (list || []).flatMap((item) => {
    if (item._importBatch !== batchId) return [item];
    const { _importBatch, _importAdded, _importUndo, _importPrevStatus, ...rest } = item;
    if (item._importStatus === "new" && _importAdded) {
      return editedSinceImport(item) ? [{ ...rest, _importStatus: undefined }] : [];
    }
    for (const [field, { before, after }] of Object.entries(_importUndo || {})) {
      if (rest[field] === after) rest[field] = before;
    }
    rest._importStatus = _importPrevStatus;
    return [rest];
  });
}

// "08/2026" or "2026" (year only) -> a comparable number; anything else -> -1.
// A year-only date counts as the start of that year, so it never looks newer than a full date in it.
const monthIndex = (date) => {
  const text = String(date || "").trim();
  const m = /^(\d{1,2})\/(\d{4})$/.exec(text);
  if (m) return Number(m[2]) * 12 + Number(m[1]);
  return /^\d{4}$/.test(text) ? Number(text) * 12 : -1;
};
const isPresent = (date) => /present/i.test(String(date || ""));
const isBlank = (value) => !String(value ?? "").trim();

// End date from an import, only when it's newer: "Present" -> "08/2026" (the job ended), or a later date.
const newerEndDate = (current, imported) => {
  if (isBlank(imported.endDate)) return {};
  if (isBlank(current.endDate)) return { endDate: imported.endDate, isCurrent: !!imported.isCurrent };
  const endedSince = isPresent(current.endDate) && !isPresent(imported.endDate);
  const laterDate = !isPresent(current.endDate) && !isPresent(imported.endDate) && monthIndex(imported.endDate) > monthIndex(current.endDate);
  return endedSince || laterDate ? { endDate: imported.endDate, isCurrent: false } : {};
};

// What an import may change on a matching card: newer end dates, and fields that are still empty.
// Text the user already wrote is never overwritten.
const experienceUpdates = (current, imported) => {
  const changes = { ...newerEndDate(current, imported) };
  for (const field of ["title", "description"]) {
    if (isBlank(current[field]) && !isBlank(imported[field])) changes[field] = imported[field];
  }
  if (isBlank(current.profile_experience_image) && !current._jobNewImageUri && !isBlank(imported.profile_experience_image)) {
    changes.profile_experience_image = imported.profile_experience_image;
  }
  return changes;
};

const educationUpdates = (current, imported) => {
  const changes = { ...newerEndDate(current, imported) };
  for (const field of ["degree", "startDate"]) {
    if (isBlank(current[field]) && !isBlank(imported[field])) changes[field] = imported[field];
  }
  if (isBlank(current.profile_education_image) && !current._eduNewImageUri && !isBlank(imported.profile_education_image)) {
    changes.profile_education_image = imported.profile_education_image;
  }
  return changes;
};

/** Build Edit Profile form state from a ProfileScreen-shaped `user` object. */
function buildEditFormData(user, profileUid) {
  const uid = String(profileUid || user?.profile_uid || "").trim();
  const home = getInitialHomeLatLng(user);
  const expertiseState = splitModeratedExpertise(user, uid);
  const wishState = splitModeratedWishes(user, uid);
  const hasSocialUrl = (user?.links_info || []).some((row) => String(row?.social_link_url || "").trim());
  return {
    formData: {
      email: user?.email || "",
      firstName: user?.firstName || "",
      lastName: user?.lastName || "",
      phoneNumber: formatUsPhoneDisplay(user?.phoneNumber || user?.personal_info?.profile_personal_phone_number || ""),
      tagLine: user?.tagLine || "",
      shortBio: user?.shortBio || "",
      city: user?.city || "",
      state: user?.state || "",
      // Hidden: captured from Places for future search; never shown in Edit Profile UI.
      zip: user?.personal_info?.profile_personal_zip || user?.zip || "",
      homeLatitude: home.lat,
      homeLongitude: home.lng,
      cityVisibility: user?.cityVisibility || "only_me",
      stateVisibility: user?.stateVisibility || "only_me",
      emailVisibility: user?.emailVisibility || "only_me",
      phoneVisibility: user?.phoneVisibility || "everyone",
      tagLineVisibility: user?.tagLineVisibility || "everyone",
      shortBioVisibility: user?.shortBioVisibility || "everyone",
      experienceVisibility: user?.experienceVisibility || "only_me",
      educationVisibility: user?.educationVisibility || "only_me",
      giftRegistryVisibility: user?.giftRegistryVisibility || "only_me",
      expertiseVisibility: user?.expertiseVisibility || "everyone",
      wishesVisibility: user?.wishesVisibility || "everyone",
      businessVisibility: user?.businessVisibility || "only_me",
      socialVisibility: !hasSocialUrl ? "only_me" : user?.socialVisibility || "only_me",
      imageVisibility: user?.imageVisibility || "only_me",
      resumeVisibility: user?.resumeVisibility || "only_me",
      businesses: Array.isArray(user?.businesses) ? user.businesses.map(mapBusinessEntryForEdit) : [{ name: "", role: "", isPublic: true, individualIsPublic: true, isApproved: 0, isNew: false }],
      experience: buildExperienceFromUser(user, uid),
      education: buildEducationFromUser(user, uid),
      giftRegistry: buildGiftRegistryFromUser(user),
      expertise: expertiseState.expertise,
      wishes: wishState.wishes,
      socialLinks: buildSocialLinksFromUser(user),
      interests: normalizePersonalInterests(user?.interests ?? user?.personal_info?.profile_personal_interests),
    },
    moderatedExpertise: expertiseState.moderated,
    moderatedWishes: wishState.moderated,
    homeAddress: (() => {
      const savedAddress = user?.personal_info?.profile_personal_home_address || user?.homeAddress;
      if (savedAddress) return savedAddress;
      if (home.lat != null && home.lng != null) {
        return [user?.city, user?.state].filter(Boolean).join(", ");
      }
      return "";
    })(),
    profileImage: user?.profile_personal_image || user?.profileImage || "",
    phoneVerified: resolveInitialPhoneVerified(user),
  };
}

/** Profile section key → Edit Profile tab. */
const FOCUS_SECTION_TO_TAB = {
  profile: "overview",
  interests: "overview",
  resume: "overview",
  capabilities: "capabilities",
  offering: "capabilities",
  giftRegistry: "needs",
  seeking: "needs",
  events: "events",
  social: "overview",
  experience: "experience",
  education: "experience",
  businesses: "businesses",
  reviews: "reviews",
};

/** Profile-style separate section: collapsible blue header bar + body (same chrome as Offering / Seeking on Profile). */
function EditProfileSection({ title, darkMode, children, style, expanded = true, onToggle, headerRight = null, warning = false, containerRef = null }) {
  const canToggle = typeof onToggle === "function";
  return (
    <View ref={containerRef} collapsable={false} style={[editSectionStyles.card, darkMode && editSectionStyles.cardDark, style]}>
      <TouchableOpacity
        style={[editSectionStyles.header, darkMode && editSectionStyles.headerDark, warning && editSectionStyles.headerWarning, !expanded && editSectionStyles.headerCollapsed]}
        onPress={canToggle ? onToggle : undefined}
        activeOpacity={canToggle ? 0.7 : 1}
        disabled={!canToggle}
        accessibilityRole={canToggle ? "button" : undefined}
        accessibilityState={canToggle ? { expanded: !!expanded } : undefined}
        accessibilityLabel={canToggle ? `${title}, ${expanded ? "collapse" : "expand"}` : undefined}
      >
        <Text style={[editSectionStyles.headerText, darkMode && editSectionStyles.headerTextDark]}>{title}</Text>
        <View style={editSectionStyles.headerRight}>
          {headerRight}
          {canToggle ? <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={20} color={darkMode ? "#e8f0ff" : SL.navyDeep} /> : null}
        </View>
      </TouchableOpacity>
      {expanded ? <View style={editSectionStyles.body}>{children}</View> : null}
    </View>
  );
}

const editSectionStyles = StyleSheet.create({
  card: {
    backgroundColor: SL.cardBg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    padding: 12,
    marginBottom: 14,
    overflow: "hidden",
  },
  cardDark: {
    backgroundColor: "#242424",
    borderColor: "#404040",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#D6E6FA",
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    marginBottom: 12,
  },
  headerDark: {
    backgroundColor: "#2a3a52",
  },
  headerWarning: {
    borderWidth: 2,
    borderColor: "#c0392b",
  },
  headerCollapsed: {
    marginBottom: 0,
  },
  headerText: {
    fontSize: 14,
    fontWeight: "800",
    color: SL.navyDeep,
    letterSpacing: 0.5,
  },
  headerTextDark: {
    color: "#e8f0ff",
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  body: {
    paddingHorizontal: 2,
  },
});

const EditProfileScreen = ({ route, navigation }) => {
  const { darkMode } = useDarkMode();
  const { hasUnread, unreadMessageCount } = useUnread();
  const {
    user,
    profile_uid: routeProfileUID,
    businessesData: preFetchedBusinessesData,
    focusSection: focusSectionParam,
    focusAt: focusAtParam,
    focusExpertiseUid: focusExpertiseUidParam,
  } = route.params || {};
  const focusExpertiseUid = String(focusExpertiseUidParam || "").trim();
  const initialFormProfileUid = (routeProfileUID || user?.profile_uid || "").trim();
  const [profileUID, setProfileUID] = useState(routeProfileUID || user?.profile_uid || "");
  const scrollViewRef = useRef(null);
  // Tracks current ScrollView Y offset to compute relative scroll targets.
  const scrollOffsetYRef = useRef(0);
  // Tracks visible viewport height of ScrollView to center new cards.
  const scrollViewportHeightRef = useRef(0);
  // Section header nodes, so we can scroll to whichever section still needs required fields filled in.
  const offeringHeaderRef = useRef(null);
  const seekingHeaderRef = useRef(null);
  const profileSectionRef = useRef(null);
  const interestsSectionRef = useRef(null);
  const resumeSectionRef = useRef(null);
  const capabilitiesSectionRef = useRef(null);
  const giftRegistrySectionRef = useRef(null);
  const seekingSectionRef = useRef(null);
  const eventsSectionRef = useRef(null);
  const socialSectionRef = useRef(null);
  const experienceSectionRef = useRef(null);
  const educationSectionRef = useRef(null);
  const businessesSectionRef = useRef(null);
  const reviewsSectionRef = useRef(null);
  const appliedFocusAtRef = useRef(null);
  const sectionFocusRefByKey = {
    profile: profileSectionRef,
    interests: interestsSectionRef,
    resume: resumeSectionRef,
    capabilities: capabilitiesSectionRef,
    offering: capabilitiesSectionRef,
    giftRegistry: giftRegistrySectionRef,
    seeking: seekingSectionRef,
    events: eventsSectionRef,
    social: socialSectionRef,
    experience: experienceSectionRef,
    education: educationSectionRef,
    businesses: businessesSectionRef,
    reviews: reviewsSectionRef,
  };

  // Always initialize profileImageUri with the current profile image from the user object
  const initialProfileImage = user?.profile_personal_image || user?.profileImage || "";
  const [originalProfileImage, setOriginalProfileImage] = useState(initialProfileImage);
  const [profileImage, setProfileImage] = useState(initialProfileImage);
  const [profileImageUri, setProfileImageUri] = useState(initialProfileImage);
  const [deleteProfileImage, setDeleteProfileImage] = useState("");
  const [imageError, setImageError] = useState(false);
  const [webImageFile, setWebImageFile] = useState(null); // Store the actual File object for web uploads
  // const [pendingPicker, setPendingPicker] = useState(null);

  const [showUnsavedChangesModal, setShowUnsavedChangesModal] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState(null);

  const [editTab, setEditTab] = useState("overview");
  /** Collapsible EditProfileSection open state (Profile Capabilities-style headers). */
  const [sectionOpen, setSectionOpen] = useState({
    profile: true,
    interests: true,
    resume: true,
    capabilities: true,
    giftRegistry: true,
    seeking: true,
    events: true,
    social: true,
    experience: true,
    education: true,
    businesses: true,
    reviews: true,
  });
  const [interestDraft, setInterestDraft] = useState("");
  const [interestEditIndex, setInterestEditIndex] = useState(null);
  const toggleSection = useCallback((key) => {
    setSectionOpen((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);
  const openSection = useCallback((key) => {
    setSectionOpen((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  }, []);
  const pendingFocusSectionRef = useRef(null);

  const [phoneVerified, setPhoneVerified] = useState(() => resolveInitialPhoneVerified(user));
  const savedPhoneDigitsRef = useRef(digitsForPhoneApi(user?.phoneNumber || user?.personal_info?.profile_personal_phone_number || ""));

  useEffect(() => {
    console.log("EditProfileScreen - Screen Mounted");
    const moderationItem = user?.profileModerationItem || buildProfileModerationItem(user);
    if (moderationItem && isProfileOwnerRestricted(moderationItem)) {
      navigation.replace("ProfileModeration", {
        moderationItem,
        profileName: `${user?.firstName || ""} ${user?.lastName || ""}`.trim(),
      });
    }
  }, [user, navigation]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        try {
          // Status only — verification / SMS consent live in Settings → Messages Privacy.
          if (user?.personal_info?.phone_verified != null || user?.phone_verified != null) {
            if (!cancelled) setPhoneVerified(resolveInitialPhoneVerified(user));
          } else {
            const cached = await getCachedPhoneIdentity();
            if (!cancelled) setPhoneVerified(Boolean(cached.phone_verified));
          }
          const me = await fetchAuthMe();
          if (cancelled) return;
          const meDigits = digitsForPhoneApi(me.phone_number);
          if (meDigits) savedPhoneDigitsRef.current = meDigits;
          setPhoneVerified(Boolean(me.phone_verified));
        } catch (_) {
          /* keep cached / previous status */
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [user]),
  );

  const initialBuilt = buildEditFormData(user, initialFormProfileUid);
  const moderatedExpertiseRef = useRef(initialBuilt.moderatedExpertise);
  const moderatedOfferingCount = initialBuilt.moderatedExpertise.length;
  const moderatedWishesRef = useRef(initialBuilt.moderatedWishes);
  const moderatedSeekingCount = initialBuilt.moderatedWishes.length;
  // Tracks whether form state was seeded from a real user payload (route or session restore).
  const formSeededFromUserRef = useRef(Boolean(user?.profile_uid || user?.firstName || user?.email));
  // Backend social_links keys known at load time — cleared on save when renamed/removed.
  const knownSocialLinkKeysRef = useRef(collectKnownSocialLinkKeys(user));

  const [formData, setFormData] = useState(() => initialBuilt.formData);
  // console.log("EditProfileScreen business_info:", formData.businesses);

  // Add state to track deleted items
  const [deletedItems, setDeletedItems] = useState({
    experiences: [],
    educations: [],
    giftRegistryEntries: [],
    expertises: [],
    wishes: [],
    businesses: [],
  });

  const [showBusinessModal, setShowBusinessModal] = useState(false);
  const [pendingBusinessNames, setPendingBusinessNames] = useState([]);
  const [isChanged, setIsChanged] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [shortBioHeight, setShortBioHeight] = useState(40); // grows with content; box starts ~2 lines
  const fileInputRef = useRef(null); // For web file input
  const [imageUpdateKey, setImageUpdateKey] = useState(0); // Key to force MiniCard re-render when image changes
  const [showEmailHideNameRequiredNote, setShowEmailHideNameRequiredNote] = useState(false);
  const [homeAddress, setHomeAddress] = useState(initialBuilt.homeAddress);
  const [addressSuggestions, setAddressSuggestions] = useState([]);
  const [addressSearchLoading, setAddressSearchLoading] = useState(false);
  const addressDebounceRef = useRef(null);

  // Section-level visibility (experienceVisibility, educationVisibility, etc.) only controls who
  // can see the section itself - it does not change any individual entry's own visibility.
  const setVisibilityLevel = (fieldName, level) => {
    setFormData((prev) => ({ ...prev, [fieldName]: level }));
  };

  // Update all field changes to set isChanged to true
  const handleFieldChange = (fieldName, value) => {
    setFormData((prev) => {
      const next = { ...prev, [fieldName]: value };
      // Email cannot stay Hidden unless both first and last name are present.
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
      if (first && last) {
        setShowEmailHideNameRequiredNote(false);
      }
    }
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
        console.error("EditProfileScreen address suggestions error:", err);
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
      console.error("EditProfileScreen address select error:", err);
      Alert.alert("Error", "Could not load address details. Please try again.");
    } finally {
      setAddressSearchLoading(false);
    }
  };

  const renderHomeAddressField = () => {
    const hasRecordedLocation = formData.homeLatitude != null && formData.homeLongitude != null;
    const addressPlaceholder = hasRecordedLocation ? "Location already recorded for location features. Enter new address to change location." : "Start typing your home address";

    return (
      <View style={[styles.fieldContainer, styles.placesSearchContainer]}>
        <View style={styles.labelRow}>
          <Text style={[styles.label, darkMode && styles.darkLabel]}>Address (for location services)</Text>
          <Text style={[styles.toggleText, styles.alwaysHiddenLabel, darkMode && styles.darkAlwaysHiddenLabel]}>Always Hidden</Text>
        </View>
        <TextInput
          style={[styles.input, styles.overviewInput, darkMode && styles.darkInput]}
          placeholder={addressPlaceholder}
          {...overviewPlaceholderProps(darkMode)}
          value={homeAddress}
          onChangeText={onHomeAddressChange}
          autoCapitalize='words'
          autoCorrect={false}
        />
        {addressSearchLoading ? <ActivityIndicator size='small' color={SL.navy} style={{ marginTop: 8 }} /> : null}
        {addressSuggestions.length > 0 && (
          <View style={[styles.placesSuggestionsList, darkMode && styles.darkPlacesSuggestionsList]}>
            {addressSuggestions.map((item) => (
              <TouchableOpacity key={item.place_id} style={[styles.placesSuggestionRow, darkMode && styles.darkPlacesSuggestionRow]} onPress={() => handleHomeAddressSelect(item)} activeOpacity={0.7}>
                <Text style={[styles.placesSuggestionMain, darkMode && styles.darkLabel]}>{item.structured_formatting?.main_text || item.description}</Text>
                {item.structured_formatting?.secondary_text ? (
                  <Text style={[styles.placesSuggestionSub, darkMode && styles.darkHomeCoordHint]}>{item.structured_formatting.secondary_text}</Text>
                ) : null}
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>
    );
  };

  // Update all visibility pickers to set isChanged to true
  const handleVisibilityChange = (fieldName, level) => {
    if (fieldName === "emailVisibility" && level === "only_me") {
      const first = String(formData.firstName || "").trim();
      const last = String(formData.lastName || "").trim();
      if (!first || !last) {
        setShowEmailHideNameRequiredNote(true);
        return;
      }
    }
    if (fieldName === "emailVisibility") {
      setShowEmailHideNameRequiredNote(false);
    }
    setIsChanged(true);
    setVisibilityLevel(fieldName, level);
  };

  // Web-specific image picker handler
  const handleWebImagePick = (event) => {
    const file = event.target.files?.[0];
    // Always clear so the same file can be re-selected after a rejection.
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (!file) return;

    // Uses window.alert on web — RN Alert.alert is often a silent no-op in the browser.
    if (rejectWebImageFile(file)) return;

    // Store the actual File object for upload
    setWebImageFile(file);

    // Create a local URL for preview
    const reader = new FileReader();
    reader.onloadend = () => {
      const imageUri = reader.result;
      if (originalProfileImage && originalProfileImage !== imageUri) {
        setDeleteProfileImage(originalProfileImage);
      }
      setProfileImageUri(imageUri);
      setProfileImage(imageUri);
      setImageError(false);
      setIsChanged(true);
      setImageUpdateKey((prev) => prev + 1); // Increment key to force MiniCard re-render
    };
    reader.onerror = () => {
      Alert.alert("Error", "Could not open that image. Please try a different file.");
    };
    reader.readAsDataURL(file);
  };

  // Update image picker to set isChanged to true
  const handlePickImage = async () => {
    console.log("handlePickImage called");

    // On web, use file input instead of ImagePicker
    if (Platform.OS === "web") {
      if (fileInputRef.current) {
        fileInputRef.current.click();
      }
      return;
    }

    // Mobile implementation
    try {
      console.log("Requesting media library permissions...");
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      console.log("Media library permission status:", status);

      if (status !== "granted") {
        console.log("Permission not granted");
        Alert.alert("Permission required", "Permission to access media library is required!");
        return;
      }

      console.log("Launching image library...");
      let result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: "images",
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      });
      console.log("Image picker result:", JSON.stringify(result, null, 2));

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        if (await rejectNativeImageAsset(asset)) return;
        console.log("Image selected successfully");
        if (originalProfileImage && originalProfileImage !== asset.uri) {
          console.log("Setting deleteProfileImage to:", originalProfileImage);
          setDeleteProfileImage(originalProfileImage);
        }
        console.log("Setting new profile image URI:", asset.uri);
        setProfileImageUri(asset.uri);
        setProfileImage(asset.uri);
        setImageError(false); // Reset error state when new image is selected
        setIsChanged(true);
        setImageUpdateKey((prev) => prev + 1); // Increment key to force MiniCard re-render
      } else {
        console.log("No image selected or picker was canceled");
      }
    } catch (error) {
      console.error("Error picking image - Full error:", error);
      console.error("Error name:", error.name);
      console.error("Error message:", error.message);
      console.error("Error stack:", error.stack);

      // More specific error messages based on error type
      let errorMessage = "Failed to pick image. ";
      if (error.name === "PermissionDenied") {
        errorMessage += "Permission was denied.";
      } else if (error.name === "ImagePickerError") {
        errorMessage += "There was an error with the image picker.";
      } else if (error.message.includes("permission")) {
        errorMessage += "Permission issue detected.";
      } else if (error.message.includes("canceled")) {
        errorMessage += "Operation was canceled.";
      }

      Alert.alert("Error", errorMessage);
    }
  };

  // Update the delete handlers in each section to track deleted items
  const handleDeleteExperience = (index) => {
    console.log("EditProfileScreen - handleDeleteExperience called");
    const deletedExp = formData.experience[index];
    if (deletedExp.profile_experience_uid) {
      setDeletedItems((prev) => ({
        ...prev,
        experiences: [...prev.experiences, deletedExp.profile_experience_uid],
      }));
    }
    const updated = formData.experience.filter((_, i) => i !== index);
    setFormData((prev) => ({ ...prev, experience: updated }));
    setIsChanged(true);
  };

  const handleDeleteEducation = (index) => {
    console.log("EditProfileScreen - handleDeleteEducation called");
    const deletedEdu = formData.education[index];
    if (deletedEdu.profile_education_uid) {
      setDeletedItems((prev) => ({
        ...prev,
        educations: [...prev.educations, deletedEdu.profile_education_uid],
      }));
    }
    const updated = formData.education.filter((_, i) => i !== index);
    setFormData((prev) => ({ ...prev, education: updated }));
    setIsChanged(true);
  };

  // ---- Import Experience + Education: resume upload (primary, free) or LinkedIn (backup) ----
  // Empty Experience and Education: an import adds what it finds right away.
  // Existing entries: it shows what it found, and the Update button merges it in.
  const [linkedinLoading, setLinkedinLoading] = useState(false);
  const [linkedinMessage, setLinkedinMessage] = useState("");
  const [pendingLinkedIn, setPendingLinkedIn] = useState(null); // found, not added yet
  const [resumeLoading, setResumeLoading] = useState(false);
  const [resumeMessage, setResumeMessage] = useState("");
  const [pendingResume, setPendingResume] = useState(null); // found, not added yet
  const [resumeFile, setResumeFile] = useState(null); // { name, size, isPdf, previewUrl } for the thumbnail
  const [quickLookUrl, setQuickLookUrl] = useState(null); // the resume being previewed, if any
  const [showAssistant, setShowAssistant] = useState(false);

  // The assistant finished: add its post to the form, unsaved, for the user to review and save.
  const handleAssistantComplete = (kind, draft) => {
    if (kind === "offering") {
      setFormData((prev) => ({ ...prev, expertise: [...(prev.expertise || []), draft] }));
      setEditTab("capabilities");
    } else {
      setFormData((prev) => ({ ...prev, wishes: [...(prev.wishes || []), draft] }));
      setEditTab("needs");
    }
    setIsChanged(true);
  };

  // A post made with the Assistant on the Feed: add it here, unsaved, once the profile is in the form.
  const assistantDraftParam = route.params?.assistantDraft;
  const appliedAssistantDraftRef = useRef(null);
  useEffect(() => {
    if (!assistantDraftParam || appliedAssistantDraftRef.current === assistantDraftParam.at) return;
    if (!formSeededFromUserRef.current) return; // wait until the profile has loaded into the form
    appliedAssistantDraftRef.current = assistantDraftParam.at;
    handleAssistantComplete(assistantDraftParam.kind, assistantDraftParam.draft);
    navigation.setParams({ assistantDraft: undefined });
  }, [assistantDraftParam, formData]);

  const [resumeDragActive, setResumeDragActive] = useState(false);
  const [lastImportUndo, setLastImportUndo] = useState(null); // how things were before the last import
  const [importScroll, setImportScroll] = useState(null); // { section, batchId }: where to scroll after Update

  // Found entries that weren't added: leaving the page asks first.
  const hasUnaddedImport = !!(pendingResume || pendingLinkedIn);
  const leaveWarning = hasUnaddedImport
    ? "You found entries in your resume or LinkedIn but haven't added them yet. Leave without updating?"
    : "You have unsaved changes. Are you sure you want to leave this page?";

  const hasExistingEntries = () => (formData.experience || []).some(isFilledExperience) || (formData.education || []).some(isFilledEducation);

  // Adds new entries and updates matching ones. Returns a message for the user.
  const applyImportedEntries = (data, source) => {
    const batchId = `${source}-${Date.now()}`;
    const exp = mergeImportedItems(formData.experience, (data.experience || []).map(toImportedExperienceItem), experienceKey, isFilledExperience, experienceUpdates, batchId);
    const edu = mergeImportedItems(formData.education, (data.education || []).map(toImportedEducationItem), educationKey, isFilledEducation, educationUpdates, batchId);
    setFormData((prev) => ({ ...prev, experience: exp.list, education: edu.list }));
    setEditTab("experience");
    setIsChanged(true); // nothing is saved until the user reviews and taps Save
    const added = exp.addedCount + edu.addedCount;
    const updated = exp.updatedCount + edu.updatedCount;
    if (!added && !updated) {
      setLastImportUndo(null);
      return "Already up to date.";
    }
    setLastImportUndo({ source, batchId, data });
    // Scroll to the first card the import touched: Experience comes first on the page.
    setImportScroll({ section: exp.addedCount + exp.updatedCount > 0 ? "experience" : "education", batchId });
    const parts = [added && `added ${added}`, updated && `updated ${updated}`].filter(Boolean).join(", ");
    return `${parts[0].toUpperCase()}${parts.slice(1)}.`;
  };

  // Reverses only what the last import did; the user's own edits stay.
  const undoLastImport = () => {
    if (!lastImportUndo) return;
    const { source, batchId, data } = lastImportUndo;
    setFormData((prev) => ({
      ...prev,
      experience: undoImportBatch(prev.experience, batchId),
      education: undoImportBatch(prev.education, batchId),
    }));
    setLastImportUndo(null);
    // The found entries are kept, so Update can add them again.
    if (source === "resume") {
      setPendingResume(data);
      setResumeMessage("Undone.");
    } else {
      setPendingLinkedIn(data);
      setLinkedinMessage("Undone.");
    }
  };

  // What Update would do right now: new jobs and schools, and changes to existing entries.
  const previewImport = (data) => {
    const exp = mergeImportedItems(formData.experience, (data.experience || []).map(toImportedExperienceItem), experienceKey, isFilledExperience, experienceUpdates, "preview");
    const edu = mergeImportedItems(formData.education, (data.education || []).map(toImportedEducationItem), educationKey, isFilledEducation, educationUpdates, "preview");
    return { newJobs: exp.addedCount, newSchools: edu.addedCount, updates: exp.updatedCount + edu.updatedCount };
  };

  // An import finished: empty sections get the entries right away; otherwise show what's new and wait for Update.
  const handleImportResult = (data, source) => {
    const setPending = source === "resume" ? setPendingResume : setPendingLinkedIn;
    const setMessage = source === "resume" ? setResumeMessage : setLinkedinMessage;
    const found = (data.experience || []).length + (data.education || []).length;
    if (!found) {
      setPending(null);
      setMessage("No jobs or schools found.");
      return;
    }
    // LinkedIn always applies right away; a resume does too when the sections are empty.
    if (source === "linkedin" || !hasExistingEntries()) {
      setPending(null);
      setMessage(applyImportedEntries(data, source));
      return;
    }
    const preview = previewImport(data);
    const hasChanges = preview.newJobs + preview.newSchools + preview.updates > 0;
    setPending(hasChanges ? data : null); // nothing new: no Update button
    setMessage(foundNewMessage(preview));
  };

  // fetch throws a TypeError when the server can't be reached at all
  const importErrorMessage = (e, fallback) => (e instanceof TypeError ? "Couldn't reach the server. Check your connection and try again." : e.message || fallback);

  // Show the resume saved on this profile, if there is one.
  useEffect(() => {
    if (!profileUID) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${RESUME_FILE_ENDPOINT}?profile_uid=${encodeURIComponent(profileUID.trim())}`);
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && data.resume) setResumeFile(toResumeFileState(data.resume));
      } catch (e) {
        console.warn("Could not load the saved resume:", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profileUID]);

  // Quick look at the resume inside the app (nothing is downloaded).
  const openResume = async () => {
    if (!resumeFile) return;
    let url = null;
    if (resumeFile.previewUrl?.startsWith("blob:")) {
      url = resumeFile.previewUrl; // web, just uploaded: shown from the user's own device
    } else if (resumeFile.stored) {
      try {
        const res = await fetch(`${RESUME_FILE_ENDPOINT}?profile_uid=${encodeURIComponent(profileUID.trim())}`);
        const data = await res.json().catch(() => ({}));
        url = res.ok ? data?.resume?.view_url || null : null; // a fresh private link (they expire after 5 minutes)
      } catch (e) {
        url = null;
      }
    } else {
      url = resumeFile.localUri || null; // phone, just picked
    }
    if (!url) {
      setResumeMessage("Couldn't open the resume. Please try again.");
      return;
    }
    if (Platform.OS === "android") {
      Linking.openURL(url); // Android can't show PDFs or Word files inside the app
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
    if (!wasStored) return;
    try {
      const res = await fetch(RESUME_FILE_ENDPOINT, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile_uid: profileUID.trim() }),
      });
      if (!res.ok) throw new Error("delete failed");
    } catch (e) {
      setResumeMessage("Couldn't remove the saved resume. Please try again.");
    }
  };

  // Shared by the file picker and drag-and-drop. file: { name, size, mimeType, webFile, uri }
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

    // Thumbnail right away. On web, a local preview link lets the browser draw the PDF's first page.
    releasePreview(resumeFile?.previewUrl);
    setResumeFile({
      name: file.name,
      size: file.size,
      isPdf: /\.pdf$/i.test(file.name),
      previewUrl: file.webFile ? URL.createObjectURL(file.webFile) : null,
      localUri: file.webFile ? null : file.uri, // phones: the picked file, for the preview
    });
    setPendingResume(null);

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

  // Drag-and-drop listeners keep a single reference, so they always call the latest version.
  const processResumeRef = useRef(null);
  processResumeRef.current = processResumeFile;

  const handleResumeImport = async () => {
    let picked;
    try {
      picked = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
        copyToCacheDirectory: true,
        multiple: false,
      });
    } catch (e) {
      console.error("Resume file picker failed:", e); // shows the real cause in the browser console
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

  // Web only: drop a resume file onto the Resume section.
  const resumeDropCleanup = useRef(null);
  const resumeDropRef = useCallback((node) => {
    if (resumeDropCleanup.current) {
      resumeDropCleanup.current();
      resumeDropCleanup.current = null;
    }
    if (Platform.OS !== "web" || !node || typeof node.addEventListener !== "function") return;
    const onDragOver = (e) => {
      e.preventDefault();
      setResumeDragActive(true);
    };
    const onDragLeave = () => setResumeDragActive(false);
    const onDrop = (e) => {
      e.preventDefault();
      setResumeDragActive(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) processResumeRef.current?.({ name: file.name, size: file.size, mimeType: file.type, webFile: file, uri: null });
    };
    node.addEventListener("dragover", onDragOver);
    node.addEventListener("dragleave", onDragLeave);
    node.addEventListener("drop", onDrop);
    resumeDropCleanup.current = () => {
      node.removeEventListener("dragover", onDragOver);
      node.removeEventListener("dragleave", onDragLeave);
      node.removeEventListener("drop", onDrop);
    };
  }, []);

  const handleUpdateFromResume = () => {
    if (!pendingResume) return;
    setResumeMessage(applyImportedEntries(pendingResume, "resume"));
    setPendingResume(null);
  };

  const handleLinkedInExtract = async (url) => {
    if (!url || !url.trim()) {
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
        body: JSON.stringify({ profile_uid: profileUID.trim(), linkedin_url: url.trim() }),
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

  const handleDeleteGiftRegistry = (index) => {
    const deletedEntry = formData.giftRegistry[index];
    if (deletedEntry?.profile_gift_uid) {
      setDeletedItems((prev) => ({
        ...prev,
        giftRegistryEntries: [...prev.giftRegistryEntries, deletedEntry.profile_gift_uid],
      }));
    }
    const updated = formData.giftRegistry.filter((_, i) => i !== index);
    setFormData((prev) => ({ ...prev, giftRegistry: updated }));
    setIsChanged(true);
  };

  const handleDeleteExpertise = (index) => {
    const deletedExp = formData.expertise[index];
    if (deletedExp.profile_expertise_uid) {
      setDeletedItems((prev) => ({
        ...prev,
        expertises: [...prev.expertises, deletedExp.profile_expertise_uid],
      }));
    }
    const updated = formData.expertise.filter((_, i) => i !== index);
    setFormData((prev) => ({ ...prev, expertise: updated }));
    setIsChanged(true);
  };

  const handleDeleteWish = (index) => {
    const deletedWish = formData.wishes[index];
    if (deletedWish.profile_wish_uid) {
      setDeletedItems((prev) => ({
        ...prev,
        wishes: [...prev.wishes, deletedWish.profile_wish_uid],
      }));
    }
    const updated = formData.wishes.filter((_, i) => i !== index);
    setFormData((prev) => ({ ...prev, wishes: updated }));
    setIsChanged(true);
  };

  const commitInterestDraft = () => {
    const label = String(interestDraft || "").trim();
    if (!label) return;
    let changed = false;
    setFormData((prev) => {
      const current = normalizePersonalInterests(prev.interests);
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
      return { ...prev, interests: next };
    });
    setInterestDraft("");
    setInterestEditIndex(null);
    if (changed) setIsChanged(true);
  };

  const beginEditInterest = (index) => {
    const label = String(formData.interests?.[index] || "").trim();
    if (!label) return;
    setInterestDraft(label);
    setInterestEditIndex(index);
  };

  const handleDeleteInterest = (index) => {
    setFormData((prev) => ({
      ...prev,
      interests: (prev.interests || []).filter((_, i) => i !== index),
    }));
    if (interestEditIndex === index) {
      setInterestDraft("");
      setInterestEditIndex(null);
    } else if (interestEditIndex != null && interestEditIndex > index) {
      setInterestEditIndex(interestEditIndex - 1);
    }
    setIsChanged(true);
  };

  const handleDeleteBusiness = (index) => {
    const deletedBusiness = formData.businesses[index];
    if (deletedBusiness.profile_business_uid) {
      setDeletedItems((prev) => ({
        ...prev,
        businesses: [...prev.businesses, deletedBusiness.profile_business_uid],
      }));
    }
    const updated = formData.businesses.filter((_, i) => i !== index);
    setFormData((prev) => ({ ...prev, businesses: updated }));
    setIsChanged(true);
  };

  /**
   * Remove a business the user owns. This is a soft delete: the backend keeps the
   * row and all its data, and only deactivates it so it drops off this profile,
   * its business page, edit-business, and search. Only invoked by BusinessSection
   * when the user's role for that business is "owner". Returns true on success so
   * the child can drop the card.
   */
  const handleDeleteOwnedBusiness = async (businessUid) => {
    const uid = String(businessUid || "").trim();
    if (!uid) return false;
    try {
      let userUid = "";
      try {
        userUid = (await AsyncStorage.getItem("user_uid")) || "";
      } catch (_) {
        userUid = "";
      }
      const url = `${BUSINESS_INFO_ENDPOINT}/${encodeURIComponent(uid)}${userUid ? `?user_uid=${encodeURIComponent(userUid)}` : ""}`;
      const response = await fetch(url, {
        method: "DELETE",
        headers: { Accept: "application/json" },
      });

      if (!response.ok) {
        let msg = `Delete failed (${response.status})`;
        try {
          const errJson = await response.json();
          msg = errJson?.message || msg;
        } catch (_) {
          /* ignore */
        }
        Alert.alert("Could Not Remove Business", msg);
        return false;
      }

      setFormData((prev) => ({
        ...prev,
        businesses: (prev.businesses || []).filter((b) => (b.business_uid || b.profile_business_uid) !== uid),
      }));

      try {
        const trimmedProfileUID = profileUID.trim();
        if (trimmedProfileUID) await refreshSessionProfileFromNetwork(trimmedProfileUID);
      } catch (e) {
        console.warn("EditProfileScreen - refreshSessionProfileFromNetwork after business delete failed:", e);
      }

      Alert.alert("Business Removed", "It no longer appears on your profile, its business page, or in search. Its records are kept in our system.");
      return true;
    } catch (error) {
      console.error("EditProfileScreen - handleDeleteOwnedBusiness error:", error);
      Alert.alert("Error", "Could not delete the business. Please try again.");
      return false;
    }
  };

  const handleSave = async () => {
    if (!validateExpertise(formData.expertise)) {
      if (!validateExpertiseShipping(formData.expertise)) {
        Alert.alert(
          "Required Field",
          "Offerings with Delivered mode must have Delivery charge set (Free delivery charge, Buyer pays fixed, or Buyer pays actual). Fixed delivery charge also requires an amount.",
        );
      } else {
        Alert.alert("Required Field", "Please fill in title, description, unit, and Mode (Virtual, Delivered, or In-Person) for all Offering entries before submitting.");
      }
      return;
    }

    if (!validateExpertiseTax(formData.expertise)) {
      Alert.alert("Required Field", TAX_RATE_VALIDATION_MESSAGE);
      return;
    }

    if (!validateExpertiseReturnWindow(formData.expertise)) {
      Alert.alert("Validation", RETURN_WINDOW_VALIDATION_MESSAGE);
      return;
    }

    if (!validateSeeking(formData.wishes)) {
      if (!validateSeekingShipping(formData.wishes)) {
        Alert.alert(
          "Required Field",
          "Seeking posts with Delivered mode must have Delivery charge set (Free delivery charge, Buyer pays fixed, or Buyer pays actual). Fixed delivery charge also requires an amount.",
        );
      } else if (!validateSeekingReturnWindow(formData.wishes)) {
        Alert.alert("Validation", RETURN_WINDOW_VALIDATION_MESSAGE);
      } else {
        Alert.alert("Required Field", "Please fill in title, description, and unit for all Seeking entries before submitting.");
      }
      return;
    }

    if (!validateGiftRegistry(formData.giftRegistry)) {
      Alert.alert("Required Field", "Please enter a name for every gift registry item before submitting.");
      return;
    }

    if (!formData.firstName.trim() || !formData.lastName.trim()) {
      Alert.alert("Error", "First Name and Last Name are required.");
      return;
    }

    const homeLat = formData.homeLatitude;
    const homeLng = formData.homeLongitude;

    const trimmedProfileUID = profileUID.trim();
    if (!trimmedProfileUID) {
      Alert.alert("Error", "Profile ID is missing.");
      return;
    }

    setIsLoading(true);
    let imageFileSize = 0;
    try {
      const payload = new FormData();
      payload.append("profile_uid", trimmedProfileUID);
      // payload.append("user_email", formData.email);
      payload.append("profile_personal_first_name", formData.firstName);
      payload.append("profile_personal_last_name", formData.lastName);
      payload.append("profile_personal_phone_number", formData.phoneNumber);
      payload.append("profile_personal_tag_line", formData.tagLine);
      payload.append("profile_personal_short_bio", formData.shortBio);

      payload.append("profile_personal_city", formData.city);
      payload.append("profile_personal_state", formData.state);
      payload.append("profile_personal_zip", formData.zip || "");
      payload.append("profile_personal_home_address", homeAddress);
      payload.append("profile_personal_interests", JSON.stringify(personalInterestsToPayload(formData.interests)));
      if (homeLat != null && homeLng != null) {
        payload.append("profile_personal_latitude", String(homeLat));
        payload.append("profile_personal_longitude", String(homeLng));
      } else {
        payload.append("profile_personal_latitude", "");
        payload.append("profile_personal_longitude", "");
      }
      // Personal-info privacy: one JSON *_audience field per profile field
      // (null = Only Me; { degree, circles } otherwise).
      appendAudience(payload, "profile_personal_city_audience", formData.cityVisibility);
      appendAudience(payload, "profile_personal_state_audience", formData.stateVisibility);
      appendAudience(payload, "profile_personal_phone_number_audience", formData.phoneVisibility);
      appendAudience(payload, "profile_personal_email_audience", formData.emailVisibility);
      appendAudience(payload, "profile_personal_tag_line_audience", formData.tagLineVisibility);
      appendAudience(payload, "profile_personal_short_bio_audience", formData.shortBioVisibility);
      appendAudience(payload, "profile_personal_image_audience", formData.imageVisibility);
      appendAudience(payload, "profile_personal_resume_audience", formData.resumeVisibility);
      appendAudience(payload, "profile_personal_experience_audience", formData.experienceVisibility);
      appendAudience(payload, "profile_personal_education_audience", formData.educationVisibility);
      appendAudience(payload, "profile_personal_gift_registry_audience", formData.giftRegistryVisibility);
      appendAudience(payload, "profile_personal_expertise_audience", formData.expertiseVisibility);
      appendAudience(payload, "profile_personal_wishes_audience", formData.wishesVisibility);
      appendAudience(payload, "profile_personal_business_audience", formData.businessVisibility);
      appendAudience(payload, "profile_personal_social_audience", formData.socialVisibility);
      console.log("EditProfileScreen - Sending businessVisibility:", formData.businessVisibility);

      const moderatedWishUids = new Set((moderatedWishesRef.current || []).map((w) => w.profile_wish_uid).filter(Boolean));
      const wishesPayload = (formData.wishes || []).filter((w) => !w.profile_wish_uid || !moderatedWishUids.has(w.profile_wish_uid)).map((w) => mapWishFormToPayload(w));
      console.log(
        "[EditProfile] wishesPayload lat/lng:",
        wishesPayload.map((w) => ({ lat: w.profile_wish_latitude, lng: w.profile_wish_longitude })),
      );
      payload.append("wishes_info", JSON.stringify(wishesPayload));

      const experiencePayload = (formData.experience || []).map((exp) => {
        const base = {
          company: exp.company || "",
          title: exp.title || "",
          description: exp.description || "",
          startDate: exp.startDate || "",
          endDate: exp.endDate || "",
          isPublic: exp.isPublic ? 1 : 0,
          profile_experience_image: exp.profile_experience_image || "",
          profile_experience_image_is_public: exp.profile_experience_image_is_public === 0 || exp.profile_experience_image_is_public === "0" ? 0 : 1,
        };
        if (exp.profile_experience_uid) {
          return { profile_experience_uid: exp.profile_experience_uid, ...base };
        }
        return base;
      });

      console.log("Experience payload being sent:", experiencePayload);
      payload.append("experience_info", JSON.stringify(experiencePayload));

      const giftRegistryPayload = (formData.giftRegistry || []).map((entry) => {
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
      });
      payload.append("gift_registry_info", JSON.stringify(giftRegistryPayload));

      const educationPayload = (formData.education || []).map((edu) => {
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
      });
      payload.append("education_info", JSON.stringify(educationPayload));

      // Only send editable + brand-new offerings. Taken-down / pending-review rows must
      // stay out of expertise_info — the backend rejects any update to those UIDs.
      const moderatedUids = new Set((moderatedExpertiseRef.current || []).map((e) => e.profile_expertise_uid).filter(Boolean));
      const editableByUid = new Map((formData.expertise || []).filter((e) => e.profile_expertise_uid && !moderatedUids.has(e.profile_expertise_uid)).map((e) => [e.profile_expertise_uid, e]));
      // Follow the order in the form so user reordering is persisted (backend stores array index).
      const mergedExpertise = (formData.expertise || []).filter((e) => !e.profile_expertise_uid || editableByUid.has(e.profile_expertise_uid));

      const expertisePayload = mergedExpertise.map(mapOfferingFormToPayload);
      payload.append("expertise_info", JSON.stringify(expertisePayload));
      //payload.append("business_info", JSON.stringify(formData.businesses || []));

      // Add businesses to payload (for each business, add the correct fields)
      const businessesPayload = (formData.businesses || [])
        .map((biz) => {
          // Only process if business name is present
          if (!biz.name) return null;

          const visible = !!(biz.individualIsPublic ?? biz.isPublic);

          // If it's an existing business (has profile_business_uid)
          if (biz.profile_business_uid) {
            return {
              profile_business_uid: biz.profile_business_uid,
              business_uid: biz.business_uid || biz.profile_business_uid || "",
              profile_business_role: biz.role || "",
              isApproved: biz.isApproved ? 1 : 0,
              individualIsPublic: visible ? 1 : 0,
              ...(biz.business_updated_at != null || biz.updated_at != null ? { business_updated_at: biz.business_updated_at ?? biz.updated_at } : {}),
            };
          }

          // If it's a new business, don't include profile_business_uid at all
          return {
            business_uid: biz.business_uid || "",
            profile_business_role: biz.role || "",
            isApproved: 1, // Set to approved for new businesses
            profile_business_approver_id: profileUID, // Use the current user's profile UID as approver
            individualIsPublic: visible ? 1 : 0,
          };
        })
        .filter(Boolean);

      console.log("Businesses payload being sent:", businessesPayload);
      payload.append("business_info", JSON.stringify(businessesPayload));

      // social_links keys keep display casing; social_links_public keys must be lowercased
      // (backend: social_media_public.get(platform_lower)). Clear renamed/removed keys with "".
      const socialLinksPayload = {};
      const socialPublicPayload = {};
      const keptKeys = new Set();
      const CLEARABLE_EMPTY_KEYS = new Set(["linkedin", "instagram", "twitter", "facebook", "youtube"]);

      (formData.socialLinks || []).forEach(({ platform, title, url, isPublic, storageKey }) => {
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

      if (profileImageUri && !imageError && profileImageUri !== originalProfileImage) {
        if (Platform.OS === "web" && webImageFile) {
          // On web, use the actual File object
          imageFileSize = webImageFile.size || 0;
          console.log("Image file size (bytes):", imageFileSize);
          payload.append("profile_image", webImageFile);
        } else {
          // On mobile, use FileSystem to get file info
          try {
            const fileInfo = await FileSystem.getInfoAsync(profileImageUri);
            imageFileSize = fileInfo.size || 0;
            console.log("Image file size (bytes):", imageFileSize);

            const uriParts = profileImageUri.split(".");
            const fileType = uriParts[uriParts.length - 1];

            const imageFile = {
              uri: profileImageUri,
              name: `profile.${fileType}`,
              type: `image/${fileType}`,
            };

            payload.append("profile_image", imageFile);
          } catch (error) {
            console.error("Error getting file info:", error);
            // If FileSystem fails, try to use the URI directly (for web fallback)
            if (profileImageUri.startsWith("data:")) {
              // Convert data URL to blob for web
              const response = await fetch(profileImageUri);
              const blob = await response.blob();
              imageFileSize = blob.size || 0;
              const file = new File([blob], "profile.jpg", { type: blob.type });
              payload.append("profile_image", file);
            }
          }
        }
      }

      // Only add delete_profile_image if there's an image to delete and it hasn't errored
      if (deleteProfileImage && !imageError) {
        payload.append("delete_profile_image", deleteProfileImage);
      }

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

      for (let index = 0; index < (formData.wishes || []).length; index++) {
        const w = formData.wishes[index];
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

      for (let index = 0; index < (formData.wishes || []).length; index++) {
        const w = formData.wishes[index];
        const imgPublic = w.profile_wish_image_is_public === 1 || w.profile_wish_image_is_public === "1" || w.profile_wish_image_is_public === true;
        payload.append(`profile_wish_image_${index}_is_public`, imgPublic ? "1" : "0");
      }

      for (let index = 0; index < (formData.experience || []).length; index++) {
        const exp = formData.experience[index];
        if (exp._jobDeleteImageUrl) {
          payload.append(`delete_profile_experience_image_${index}`, exp._jobDeleteImageUrl);
        }
        const newUri = exp._jobNewImageUri;
        const webFile = exp._jobWebImageFile;
        if (!newUri && !(Platform.OS === "web" && webFile)) continue;

        let fileToAppend = null;
        if (Platform.OS === "web" && webFile) {
          fileToAppend = webFile;
        } else if (Platform.OS === "web" && newUri && isBlobOrDataUri(newUri)) {
          try {
            const response = await fetch(newUri);
            const blob = await response.blob();
            fileToAppend = new File([blob], `profile_experience_image_${index}.jpg`, { type: blob.type || "image/jpeg" });
          } catch (err) {
            console.error("Failed to prepare experience image (web):", err);
          }
        } else if (newUri && (newUri.startsWith("file:") || newUri.startsWith("content:"))) {
          const uriParts = newUri.split(".");
          const fileType = uriParts.length > 1 ? uriParts[uriParts.length - 1].split(/[?#]/)[0] : "jpg";
          const mimeType = ["jpg", "jpeg", "png", "gif", "webp"].includes(fileType.toLowerCase()) ? `image/${fileType === "jpg" ? "jpeg" : fileType}` : "image/jpeg";
          fileToAppend = { uri: newUri, type: mimeType, name: `profile_experience_image_${index}.${fileType}` };
        } else if (newUri && newUri.startsWith("data:")) {
          try {
            const response = await fetch(newUri);
            const blob = await response.blob();
            fileToAppend = new File([blob], `profile_experience_image_${index}.jpg`, { type: blob.type || "image/jpeg" });
          } catch (err) {
            console.error("Failed to prepare experience image:", err);
          }
        }

        if (fileToAppend) {
          payload.append(`profile_experience_image_${index}`, fileToAppend);
        }
      }

      for (let index = 0; index < (formData.experience || []).length; index++) {
        const exp = formData.experience[index];
        const imgPublic = exp.profile_experience_image_is_public === 1 || exp.profile_experience_image_is_public === "1" || exp.profile_experience_image_is_public === true;
        payload.append(`profile_experience_image_${index}_is_public`, imgPublic ? "1" : "0");
      }

      for (let index = 0; index < (formData.education || []).length; index++) {
        const edu = formData.education[index];
        if (edu._eduDeleteImageUrl) {
          payload.append(`delete_profile_education_image_${index}`, edu._eduDeleteImageUrl);
        }
        const newUri = edu._eduNewImageUri;
        const webFile = edu._eduWebImageFile;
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

      for (let index = 0; index < (formData.education || []).length; index++) {
        const edu = formData.education[index];
        const imgPublic = edu.profile_education_image_is_public === 1 || edu.profile_education_image_is_public === "1" || edu.profile_education_image_is_public === true;
        payload.append(`profile_education_image_${index}_is_public`, imgPublic ? "1" : "0");
      }

      // Add deleted items to payload
      if (deletedItems.experiences.length > 0) {
        payload.append("delete_experiences", JSON.stringify(deletedItems.experiences));
      }
      if (deletedItems.educations.length > 0) {
        payload.append("delete_educations", JSON.stringify(deletedItems.educations));
      }
      if (deletedItems.giftRegistryEntries.length > 0) {
        payload.append("delete_gift_registry_entries", JSON.stringify(deletedItems.giftRegistryEntries));
      }
      if (deletedItems.expertises.length > 0) {
        payload.append("delete_expertises", JSON.stringify(deletedItems.expertises));
      }
      if (deletedItems.wishes.length > 0) {
        payload.append("delete_wishes", JSON.stringify(deletedItems.wishes));
      }
      if (deletedItems.businesses.length > 0) {
        payload.append("delete_businesses", JSON.stringify(deletedItems.businesses));
      }

      // Standardized console log (same format as EditBusinessProfileScreen for easy comparison)
      console.log("============================================");
      console.log("📡 PERSONAL PROFILE – PAYLOAD SENT TO BACKEND");
      console.log("============================================");
      console.log("🔗 ENDPOINT:", `${ProfileScreenAPI}?profile_uid=${trimmedProfileUID}`);
      console.log("📝 METHOD: PUT");
      console.log("--------------------------------------------");
      console.log("Image fields (compare with backend expectations):");
      console.log("  profile_image (file):", profileImageUri && !imageError && profileImageUri !== originalProfileImage ? "SENT (file)" : "not sent");
      if (profileImageUri && !imageError && profileImageUri !== originalProfileImage) {
        console.log("    -> file size (bytes):", imageFileSize);
        console.log("    -> (web) file name:", Platform.OS === "web" && webImageFile ? webImageFile.name : "N/A");
      }
      console.log("  delete_profile_image (URL):", deleteProfileImage || "(not sent)");
      console.log("  profile_personal_image_audience:", JSON.stringify(visibilityValueToAudience(formData.imageVisibility)));
      console.log("--------------------------------------------");
      console.log("============================================");

      console.log("Deleted items being sent:", deletedItems);
      // Use fetch (not axios) for multipart FormData — axios often throws Network Error on native.
      const response = await fetch(`${ProfileScreenAPI}?profile_uid=${encodeURIComponent(trimmedProfileUID)}`, {
        method: "PUT",
        body: payload,
        headers: {
          Accept: "application/json",
        },
      });

      if (!response.ok) {
        if (response.status === 413) {
          // alertImageTooLarge uses window.alert on web so the message is actually visible.
          alertImageTooLarge(imageFileSize);
          return;
        }
        let errBody = "";
        try {
          const errJson = await response.json();
          errBody = errJson?.message || JSON.stringify(errJson);
        } catch {
          /* ignore */
        }
        throw new Error(errBody || `Update failed (${response.status})`);
      }

      const responseJson = await response.json().catch(() => ({}));
      if (response.status === 200) {
        console.log("Profile update successful", {
          phone_verified: responseJson?.phone_verified,
          phone_needs_verification: responseJson?.phone_needs_verification,
        });
        try {
          const refreshedSession = await refreshSessionProfileFromNetwork(trimmedProfileUID);
          if (refreshedSession?.rawProfile) {
            knownSocialLinkKeysRef.current = collectKnownSocialLinkKeys(refreshedSession.rawProfile);
          }
        } catch (e) {
          console.warn("EditProfileScreen - refreshSessionProfileFromNetwork failed:", e);
        }

        const savedPhone = formData.phoneNumber;
        const phoneDigits = digitsForPhoneApi(savedPhone);
        // Status only — never force OTP. phone_needs_verification is a UI hint that verified is false.
        const isVerifiedAfterSave = truthyFlag(responseJson?.phone_verified);
        setPhoneVerified(isVerifiedAfterSave);
        if (phoneDigits) {
          savedPhoneDigitsRef.current = phoneDigits;
        }
        try {
          await persistPhoneIdentity({
            phone_number: responseJson?.phone_number || savedPhone,
            phone_verified: isVerifiedAfterSave,
          });
        } catch (_) {}

        setOriginalProfileImage(profileImageUri);
        setWebImageFile(null);
        setIsChanged(false);
        // Undo only covers unsaved changes, and the NEW / UPDATED badges have done their job.
        setLastImportUndo(null);
        setImportScroll(null);
        setFormData((prev) => ({
          ...prev,
          experience: clearImportMarks(prev.experience),
          education: clearImportMarks(prev.education),
          // Point storageKey at the key we just saved so the next rename can clear it.
          socialLinks: (prev.socialLinks || []).map((link) => {
            const trimmedUrl = String(link?.url || "").trim();
            if (!trimmedUrl) return { ...link, storageKey: link?.isFixed ? link.platform : "" };
            const key = encodeSocialLinkKey(link.platform || "link", link.title || "");
            return { ...link, storageKey: key };
          }),
        }));

        Alert.alert("Success", "Profile updated successfully!");

        const newBusinesses = formData.businesses?.filter((biz) => biz.name && !biz.profile_business_uid) || [];
        if (newBusinesses.length > 0) {
          setPendingBusinessNames(newBusinesses.map((biz) => biz.name));
          setShowBusinessModal(true);
        } else {
          const savedSocialLinks = {};
          const savedSocialPublic = {};
          const savedLinksInfo = [];
          (formData.socialLinks || []).forEach(({ platform, title, url, isPublic }) => {
            const trimmedUrl = (url || "").trim();
            if (!trimmedUrl) return;
            const key = encodeSocialLinkKey(platform || "link", title || "");
            if (!key) return;
            savedSocialLinks[key] = trimmedUrl;
            savedSocialPublic[socialLinkPublicKey(key)] = isPublic !== false ? 1 : 0;
            savedLinksInfo.push({
              social_link_name: key,
              social_link_url: trimmedUrl,
              social_link_is_public: isPublic !== false ? 1 : 0,
            });
          });
          const savedInterests = normalizePersonalInterests(formData.interests);
          navigation.replace("Profile", {
            profile_uid: trimmedProfileUID,
            updatedUser: {
              ...user,
              phoneNumber: savedPhone,
              phone_verified: isVerifiedAfterSave,
              interests: savedInterests,
              social_links: savedSocialLinks,
              social_links_public: savedSocialPublic,
              links_info: savedLinksInfo,
              personal_info: {
                ...user.personal_info,
                profile_personal_phone_number: savedPhone,
                phone_verified: isVerifiedAfterSave,
                profile_personal_city: formData.city,
                profile_personal_state: formData.state,
                profile_personal_zip: formData.zip || "",
                profile_personal_home_address: homeAddress,
                profile_personal_interests: personalInterestsToPayload(savedInterests),
                profile_personal_latitude: homeLat,
                profile_personal_longitude: homeLng,
                profile_personal_city_audience: visibilityValueToAudience(formData.cityVisibility),
                profile_personal_state_audience: visibilityValueToAudience(formData.stateVisibility),
                profile_personal_email_audience: visibilityValueToAudience(formData.emailVisibility),
                profile_personal_phone_number_audience: visibilityValueToAudience(formData.phoneVisibility),
                profile_personal_tag_line_audience: visibilityValueToAudience(formData.tagLineVisibility),
                profile_personal_short_bio_audience: visibilityValueToAudience(formData.shortBioVisibility),
                profile_personal_image_audience: visibilityValueToAudience(formData.imageVisibility),
                profile_personal_resume_audience: visibilityValueToAudience(formData.resumeVisibility),
                profile_personal_experience_audience: visibilityValueToAudience(formData.experienceVisibility),
                profile_personal_education_audience: visibilityValueToAudience(formData.educationVisibility),
                profile_personal_gift_registry_audience: visibilityValueToAudience(formData.giftRegistryVisibility),
                profile_personal_expertise_audience: visibilityValueToAudience(formData.expertiseVisibility),
                profile_personal_wishes_audience: visibilityValueToAudience(formData.wishesVisibility),
                profile_personal_business_audience: visibilityValueToAudience(formData.businessVisibility),
                profile_personal_social_audience: visibilityValueToAudience(formData.socialVisibility),
              },
            },
          });
        }
      } else {
        console.error("Profile update failed:", response);
        Alert.alert("Error", "Failed to update profile.");
      }
    } catch (error) {
      console.error("Update Error:", error);
      let errorMsg = error.message || "Update failed. Please try again.";
      if (imageFileSize > 0) {
        errorMsg += ` (Image file size: ${(imageFileSize / 1024).toFixed(1)} KB)`;
      }
      Alert.alert("Error", errorMsg);
    } finally {
      setIsLoading(false);
    }
  };

  const renderField = (label, value, visibilityLevel, fieldName, visibilityFieldName, editable = true, pickerProps = { allowCircleLevel: true }) => (
    <View style={styles.fieldContainer}>
      {/* Row: Label and connection-level picker (name fields: Always Visible note) */}
      <View style={[styles.labelRow, fieldName === "email" && showEmailHideNameRequiredNote && styles.emailLabelRow]}>
        <Text style={[styles.label, darkMode && styles.darkLabel, fieldName === "email" && styles.emailLabelWrap]}>
          {label}
          {fieldName === "email" && showEmailHideNameRequiredNote ? <Text style={styles.emailHideNameRequiredNote}> (Cannot hide Email unless First and Last Names have been entered)</Text> : null}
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
          styles.overviewInput,
          !editable && (darkMode ? styles.darkDisabledInput : styles.disabledInput),
          darkMode && editable && styles.darkInput,
          (fieldName === "firstName" || fieldName === "lastName") && !String(value || "").trim() && styles.inputError,
        ]}
        value={value}
        onChangeText={(text) => handleFieldChange(fieldName, text)}
        editable={editable}
        placeholder={`Enter ${label.toLowerCase()}`}
        {...overviewPlaceholderProps(darkMode)}
        maxLength={fieldName === "phoneNumber" ? 14 : undefined}
        keyboardType={fieldName === "phoneNumber" ? "phone-pad" : "default"}
      />
    </View>
  );

  const renderPhoneField = () => {
    const draftDigits = digitsForPhoneApi(formData.phoneNumber);
    const hasPhone = draftDigits.length === 10;
    const draftMatchesSaved = hasPhone && draftDigits === savedPhoneDigitsRef.current;
    const showAsVerified = phoneVerified && draftMatchesSaved;

    return (
      <View style={styles.fieldContainer}>
        <View style={styles.labelRow}>
          <Text style={[styles.label, darkMode && styles.darkLabel]}>Mobile Phone Number</Text>
          <ConnectionVisibilityPicker value={formData.phoneVisibility} onChange={(level) => handleVisibilityChange("phoneVisibility", level)} darkMode={darkMode} allowCircleLevel />
        </View>
        {hasPhone ? (
          showAsVerified ? (
            <PhoneVerifiedBadge showLabel size={14} style={styles.phoneStatusBelow} />
          ) : (
            <Text style={[styles.phoneVerifyHint, styles.phoneUnverifiedHint, styles.phoneStatusBelow, darkMode && styles.darkHomeCoordHint]}>
              Not verified — verify in Settings → Messages Privacy
            </Text>
          )
        ) : null}
        <TextInput
          style={[styles.input, styles.overviewInput, darkMode && styles.darkInput]}
          value={formData.phoneNumber}
          onChangeText={(text) => handleFieldChange("phoneNumber", formatPhoneNumberInput(text))}
          placeholder='Enter phone number'
          {...overviewPlaceholderProps(darkMode)}
          maxLength={17}
          keyboardType='phone-pad'
        />
      </View>
    );
  };

  const renderShortBioField = () => {
    // Fixed ~2-line empty height. Do not trust onContentSizeChange while empty —
    // web multiline TextInputs often report a tall contentSize and blow the box up.
    const bioMinHeight = 54;
    const bioMaxHeight = 160;
    const hasBio = String(formData.shortBio || "").length > 0;
    const bioBoxHeight = hasBio ? Math.min(bioMaxHeight, Math.max(bioMinHeight, shortBioHeight + 14)) : bioMinHeight;
    return (
      <View style={styles.fieldContainer}>
        {/* Row: Label and Toggle */}
        <View style={styles.labelRow}>
          <Text style={[styles.label, darkMode && styles.darkLabel]}>Bio (max 500 characters)</Text>
          <ConnectionVisibilityPicker value={formData.shortBioVisibility} onChange={(level) => handleVisibilityChange("shortBioVisibility", level)} darkMode={darkMode} simple />
        </View>
        <TextInput
          style={[styles.input, styles.overviewInput, styles.overviewTextarea, { height: bioBoxHeight }, darkMode && styles.darkInput]}
          value={formData.shortBio}
          onChangeText={(text) => {
            handleFieldChange("shortBio", text);
            if (!String(text || "").length) setShortBioHeight(40);
          }}
          placeholder='Submit Here'
          {...overviewPlaceholderProps(darkMode)}
          multiline
          {...(Platform.OS === "web" ? { rows: 2 } : null)}
          textAlignVertical='top'
          scrollEnabled={hasBio && bioBoxHeight >= bioMaxHeight}
          onContentSizeChange={(event) => {
            if (!String(formData.shortBio || "").length) return;
            setShortBioHeight(event.nativeEvent.contentSize.height);
          }}
        />
      </View>
    );
  };

  // Live preview user — matches ProfileScreen / ProfileOverview identity fields
  const linkedInPreviewUrl = (() => {
    const links = formData.socialLinks || [];
    const linkedin = links.find((l) => String(l?.platform || "").toLowerCase() === "linkedin" && l?.url);
    return linkedin?.url || "";
  })();

  const previewSocialLinks = isVisibleInPreview(formData.socialVisibility) ? (formData.socialLinks || []).filter((l) => l && String(l.url || "").trim() && l.isPublic !== false) : [];

  const previewUser = {
    profile_uid: String(profileUID || user?.profile_uid || "").trim(),
    profilePersonalUrl: user?.profilePersonalUrl || user?.profilePersonalPath || user?.personal_info?.profile_personal_path || user?.personal_info?.profile_personal_url || "",
    profilePersonalPath: user?.profilePersonalPath || user?.personal_info?.profile_personal_path || user?.profilePersonalUrl || "",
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
    experienceIsPublic: isVisibleInPreview(formData.experienceVisibility),
    educationIsPublic: isVisibleInPreview(formData.educationVisibility),
    giftRegistryIsPublic: isVisibleInPreview(formData.giftRegistryVisibility),
    expertiseIsPublic: isVisibleInPreview(formData.expertiseVisibility),
    wishesIsPublic: isVisibleInPreview(formData.wishesVisibility),
    businessIsPublic: isVisibleInPreview(formData.businessVisibility),
    imageIsPublic: isVisibleInPreview(formData.imageVisibility),
    socialLinksIsPublic: isVisibleInPreview(formData.socialVisibility),
    socialLinks: previewSocialLinks,
    profileImage: profileImageUri || "",
    experience: isVisibleInPreview(formData.experienceVisibility) ? formData.experience || [] : [],
    linkedin: linkedInPreviewUrl,
  };

  // Profile Image Visibility Handler
  const setProfileImageVisibility = (level) => {
    setFormData((prev) => ({
      ...prev,
      imageVisibility: level,
    }));
    setIsChanged(true);
  };

  // Track the currently focused input
  const focusedInputRef = useRef(null);
  const keyboardHeightRef = useRef(0);

  // Function to scroll to a focused input
  const scrollToFocusedInput = () => {
    if (!focusedInputRef.current || !scrollViewRef.current) return;

    // Small delay to ensure keyboard is fully shown and layout is updated
    setTimeout(() => {
      try {
        const inputHandle = findNodeHandle(focusedInputRef.current);
        const scrollHandle = findNodeHandle(scrollViewRef.current);

        if (!inputHandle || !scrollHandle) return;

        UIManager.measureLayout(
          inputHandle,
          scrollHandle,
          (success) => {
            // Input is not a child of ScrollView, try alternative approach
            scrollViewRef.current?.scrollToEnd({ animated: true });
          },
          (x, y, width, height) => {
            // y is the input's top position relative to ScrollView content
            const { Dimensions } = require("react-native");
            const screenHeight = Dimensions.get("window").height;
            const bottomNavBarHeight = 80; // Approximate height of bottom nav bar
            const keyboardHeight = keyboardHeightRef.current || 300;

            // Calculate how much space is available above the keyboard
            const availableHeight = screenHeight - keyboardHeight - bottomNavBarHeight;

            // The input's bottom position in content coordinates
            const inputBottom = y + height;

            // We want to scroll so the input is visible above the keyboard with some padding
            const padding = 30; // Padding above the input

            // Calculate target scroll position: position input so it's visible above keyboard
            // We want the input to be positioned at (availableHeight - input height - padding) from top
            // So we scroll to: input's y position minus (availableHeight - height - padding)
            const targetScrollY = y - (availableHeight - height - padding);

            scrollViewRef.current?.scrollTo({
              y: Math.max(0, targetScrollY),
              animated: true,
            });
          },
        );
      } catch (error) {
        // Fallback: scroll to end
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }
    }, 200);
  };

  // Scroll a section target into view (centered for new cards, start for section headers).
  const scrollNewCardToMiddleIfNeeded = (targetRef, { block = "center" } = {}) => {
    if (!targetRef || !scrollViewRef.current) return;

    setTimeout(() => {
      try {
        if (Platform.OS === "web") {
          const el = resolveScrollTargetNode(targetRef);
          el?.scrollIntoView?.({ behavior: "smooth", block, inline: "nearest" });
          return;
        }

        const targetHandle = findNodeHandle(targetRef);
        const scrollHandle = findNodeHandle(scrollViewRef.current);
        if (!targetHandle || !scrollHandle) return;

        UIManager.measureLayout(
          targetHandle,
          scrollHandle,
          () => {
            scrollViewRef.current?.scrollToEnd({ animated: true });
          },
          (x, y, width, height) => {
            const viewportHeight = scrollViewportHeightRef.current;
            if (!viewportHeight) return;

            const targetScrollY = block === "start" ? Math.max(0, y - 12) : Math.max(0, y - (viewportHeight / 2 - height / 2));
            scrollViewRef.current?.scrollTo({ y: targetScrollY, animated: true });
          },
        );
      } catch (error) {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }
    }, 100);
  };

  // Profile "+" → open the matching Edit Profile tab/section and scroll it into view.
  useLayoutEffect(() => {
    const raw = String(focusSectionParam || "").trim();
    if (!raw || !focusAtParam || appliedFocusAtRef.current === focusAtParam) return;
    appliedFocusAtRef.current = focusAtParam;

    const sectionKey = raw === "offering" ? "capabilities" : raw;
    const tab = FOCUS_SECTION_TO_TAB[sectionKey] || FOCUS_SECTION_TO_TAB[raw] || "overview";
    pendingFocusSectionRef.current = sectionKey;
    setEditTab(tab);
    openSection(sectionKey);
  }, [focusSectionParam, focusAtParam, openSection]);

  useEffect(() => {
    const sectionKey = pendingFocusSectionRef.current;
    if (!sectionKey) return;
    const expectedTab = FOCUS_SECTION_TO_TAB[sectionKey] || "overview";
    if (editTab !== expectedTab) return;
    pendingFocusSectionRef.current = null;
    const targetRef = sectionFocusRefByKey[sectionKey];
    const timer = setTimeout(() => {
      scrollNewCardToMiddleIfNeeded(targetRef?.current, { block: "start" });
    }, 80);
    return () => clearTimeout(timer);
  }, [editTab, focusAtParam]);

  // Handle keyboard show/hide to scroll to focused input
  useEffect(() => {
    const keyboardDidShowListener = Keyboard.addListener("keyboardDidShow", (e) => {
      keyboardHeightRef.current = e.endCoordinates.height;
      scrollToFocusedInput();
    });

    return () => {
      keyboardDidShowListener.remove();
    };
  }, []);

  // Handle back button press with unsaved changes warning
  useEffect(() => {
    const handleBackPress = () => {
      if (isChanged || hasUnaddedImport) {
        Alert.alert("Unsaved Changes", leaveWarning, [
          {
            text: "No",
            style: "cancel",
          },
          {
            text: "Yes",
            onPress: () => leaveEditProfile(navigation),
          },
        ]);
        return true; // Prevent default back action
      }
      if (!navigation.canGoBack()) {
        leaveEditProfile(navigation);
        return true;
      }
      return false; // Allow default back action
    };

    if (Platform.OS === "android") {
      const sub = BackHandler.addEventListener("hardwareBackPress", handleBackPress);
      return () => sub.remove();
    }
  }, [isChanged, hasUnaddedImport, leaveWarning, navigation]);

  // Browser / Fast Refresh of /edit-profile drops route.params.user, so reload from session.
  // Important: same-screen replace/setParams does NOT remount this component, so we must
  // explicitly re-seed form state when the user payload arrives (otherwise fields stay empty).
  const missingRouteUser = !user;
  useEffect(() => {
    if (!missingRouteUser) {
      // Route already has a user (e.g. navigated from Profile). Mark seeded.
      if (user?.profile_uid || user?.firstName || user?.email) {
        formSeededFromUserRef.current = true;
      }
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        let session = await getSessionProfile();
        const cachedWishes = parseProfileJsonArray(session?.rawProfile?.wishes_info);
        if (!session?.rawProfile || cachedWishes.length === 0) {
          try {
            session = (await refreshSessionProfileFromNetwork(session?.profileUid)) || session;
          } catch (e) {
            console.warn("EditProfileScreen - session refresh failed:", e);
          }
        }
        if (cancelled) return;
        const json = session?.rawProfile;
        const profileUid = String(session?.profileUid || json?.personal_info?.profile_personal_uid || "").trim();
        if (!json || !profileUid) {
          leaveEditProfile(navigation);
          return;
        }
        const mappedUser = mapRawProfileToEditUser(json, profileUid, session?.businesses);
        const built = buildEditFormData(mappedUser, profileUid);
        moderatedExpertiseRef.current = built.moderatedExpertise;
        moderatedWishesRef.current = built.moderatedWishes;
        knownSocialLinkKeysRef.current = collectKnownSocialLinkKeys(mappedUser);
        setFormData(built.formData);
        setHomeAddress(built.homeAddress);
        setPhoneVerified(built.phoneVerified);
        setProfileUID(profileUid);
        setOriginalProfileImage(built.profileImage);
        setProfileImage(built.profileImage);
        setProfileImageUri(built.profileImage);
        setImageError(false);
        setImageUpdateKey((k) => k + 1);
        savedPhoneDigitsRef.current = digitsForPhoneApi(mappedUser.phoneNumber || mappedUser.personal_info?.profile_personal_phone_number || "");
        formSeededFromUserRef.current = true;
        navigation.setParams({
          user: mappedUser,
          profile_uid: profileUid,
          businessesData: session?.businesses,
        });
      } catch (e) {
        console.warn("EditProfileScreen - failed to restore profile after refresh:", e);
        if (!cancelled) leaveEditProfile(navigation);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [missingRouteUser, navigation]);

  // If params.user arrives later without remount (setParams), seed once when form is still empty.
  useEffect(() => {
    if (!user || formSeededFromUserRef.current) return;
    if (!(user.profile_uid || user.firstName || user.email || user.phoneNumber)) return;
    const built = buildEditFormData(user, user.profile_uid || routeProfileUID);
    moderatedExpertiseRef.current = built.moderatedExpertise;
    moderatedWishesRef.current = built.moderatedWishes;
    knownSocialLinkKeysRef.current = collectKnownSocialLinkKeys(user);
    setFormData(built.formData);
    setHomeAddress(built.homeAddress);
    setPhoneVerified(built.phoneVerified);
    if (user.profile_uid) setProfileUID(user.profile_uid);
    setOriginalProfileImage(built.profileImage);
    setProfileImage(built.profileImage);
    setProfileImageUri(built.profileImage);
    setImageUpdateKey((k) => k + 1);
    savedPhoneDigitsRef.current = digitsForPhoneApi(user.phoneNumber || user.personal_info?.profile_personal_phone_number || "");
    formSeededFromUserRef.current = true;
  }, [user, routeProfileUID]);

  // Whether each section still has required fields missing — drives the greyed-out Submit highlighting below.
  const offeringIsValid =
    validateExpertise(formData.expertise) && validateExpertiseShipping(formData.expertise) && validateExpertiseTax(formData.expertise) && validateExpertiseReturnWindow(formData.expertise);
  const seekingIsValid = validateSeeking(formData.wishes) && validateSeekingShipping(formData.wishes) && validateSeekingReturnWindow(formData.wishes);
  const showOfferingWarning = isChanged && !offeringIsValid;
  const showSeekingWarning = isChanged && !seekingIsValid;

  // Auto-expand a collapsed section as soon as it becomes the reason Submit is greyed out, so the highlight is visible.
  useEffect(() => {
    if (showOfferingWarning) {
      setEditTab("capabilities");
      openSection("capabilities");
    }
  }, [showOfferingWarning, openSection]);
  useEffect(() => {
    if (showSeekingWarning) {
      setEditTab("needs");
      openSection("seeking");
    }
  }, [showSeekingWarning, openSection]);

  if (missingRouteUser) {
    return (
      <View style={{ flex: 1, backgroundColor: darkMode ? "#1a1a1a" : SL.pageBg }}>
        <SmartLinksBrandHeader
          onBackPress={() => leaveEditProfile(navigation)}
          onSearchPress={() => navigation.navigate("Search")}
          onNotificationsPress={() => navigation.navigate("Connect")}
          onSettingsPress={() => navigation.navigate("Settings")}
          notificationCount={hasUnread ? unreadMessageCount || 1 : 0}
        />
        <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
          <ActivityIndicator size='large' color={darkMode ? "#ffffff" : SL.blue} />
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: darkMode ? "#1a1a1a" : SL.pageBg }}>
      <SmartLinksBrandHeader
        onBackPress={() => {
          console.log("Back button pressed, isChanged:", isChanged);
          if (isChanged || hasUnaddedImport) {
            setShowUnsavedChangesModal(true);
          } else {
            leaveEditProfile(navigation);
          }
        }}
        onSearchPress={() => navigation.navigate("Search")}
        onNotificationsPress={() => navigation.navigate("Connect")}
        onSettingsPress={() => navigation.navigate("Settings")}
        notificationCount={hasUnread ? unreadMessageCount || 1 : 0}
      />
      <ScrollView
        ref={scrollViewRef}
        onLayout={(e) => {
          // Keep viewport height updated for center calculations.
          scrollViewportHeightRef.current = e.nativeEvent.layout.height;
        }}
        onScroll={(e) => {
          // Keep current scroll position updated for center calculations.
          scrollOffsetYRef.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        style={{ flex: 1, backgroundColor: darkMode ? "#1a1a1a" : SL.pageBg }}
        contentContainerStyle={{ padding: 16, paddingBottom: 120 }}
        keyboardShouldPersistTaps='handled'
        showsVerticalScrollIndicator={true}
      >
        {/* Edit section pills — always at the top; MiniCard only on Overview */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsRow} nestedScrollEnabled>
          {PROFILE_TABS.map((tab) => {
            const active = editTab === tab.key;
            const warn = (tab.key === "capabilities" && showOfferingWarning) || (tab.key === "needs" && showSeekingWarning);
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.tabPill, active && styles.tabPillActive, warn && !active && styles.tabPillWarning]}
                onPress={() => setEditTab(tab.key)}
                accessibilityRole='tab'
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive, warn && !active && styles.tabTextWarning]}>{tab.label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {editTab === "overview" && (
          <>
            {/* Live preview — MiniCard (Overview only) */}
            <View style={[styles.previewSection, darkMode && styles.darkPreviewSection, { marginTop: 0, marginBottom: 14 }]}>
              <Text style={[styles.label, darkMode && styles.darkLabel, { marginBottom: 8 }]}>Profile preview (how you'll appear on your page):</Text>
              <ProfileOverview
                key={`profile-preview-${imageUpdateKey}`}
                user={previewUser}
                isCurrentUserProfile
                identityOnly
                showOnline
                websiteUrl={linkedInPreviewUrl}
                underAvatar={
                  <View style={styles.miniCardImageControls}>
                    <View style={styles.miniCardVisibilityWrap}>
                      <ConnectionVisibilityPicker value={formData.imageVisibility} onChange={setProfileImageVisibility} darkMode={darkMode} allowCircleLevel compactVisibleLabel />
                    </View>
                    <TouchableOpacity onPress={handlePickImage} accessibilityRole='button' accessibilityLabel='Upload Image' style={styles.miniCardUploadBtn}>
                      <Text style={[styles.uploadLink, darkMode && styles.darkUploadLink, styles.miniCardUploadText]}>Upload Image</Text>
                    </TouchableOpacity>
                  </View>
                }
              />
              {/* Hidden file input for web image upload (triggered from MiniCard controls) */}
              {Platform.OS === "web" &&
                React.createElement("input", {
                  ref: fileInputRef,
                  type: "file",
                  accept: "image/*",
                  style: { display: "none" },
                  onChange: handleWebImagePick,
                })}
            </View>

            <EditProfileSection title='PROFILE' darkMode={darkMode} expanded={sectionOpen.profile} onToggle={() => toggleSection("profile")} containerRef={profileSectionRef}>
              {renderField("First Name", formData.firstName, undefined, "firstName", null)}
              {renderField("Last Name", formData.lastName, undefined, "lastName", null)}
              {renderPhoneField()}
              {renderField("Email", formData.email, formData.emailVisibility, "email", "emailVisibility")}
              {renderHomeAddressField()}
              {renderField("City", formData.city, formData.cityVisibility, "city", "cityVisibility")}
              {renderField("State", formData.state, formData.stateVisibility, "state", "stateVisibility")}
              {renderField("Tagline", formData.tagLine, formData.tagLineVisibility, "tagLine", "tagLineVisibility", true, { simple: true })}
              {renderShortBioField()}
            </EditProfileSection>

            <EditProfileSection title='SOCIAL MEDIA' darkMode={darkMode} expanded={sectionOpen.social} onToggle={() => toggleSection("social")} containerRef={socialSectionRef}>
              <View>
                <View style={[styles.labelRow, { marginBottom: 12 }]}>
                  <View style={styles.sectionTitleRow}>
                    <Text style={[styles.sectionTitle, darkMode && styles.darkLabel]}>Social Media</Text>
                    <TouchableOpacity
                      onPress={() => {
                        setFormData((prev) => ({
                          ...prev,
                          // First added link should surface on Profile unless the user hides it again.
                          socialVisibility: prev.socialVisibility === "only_me" ? "everyone" : prev.socialVisibility,
                          socialLinks: [
                            ...(prev.socialLinks || []),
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
                          ],
                        }));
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
                  <View style={styles.toggleContainer}>
                    <ConnectionVisibilityPicker value={formData.socialVisibility} onChange={(level) => handleVisibilityChange("socialVisibility", level)} darkMode={darkMode} simple />
                  </View>
                </View>

                {(formData.socialLinks || []).map((link, idx) => {
                  const meta = socialPlatformMeta(link.platform);
                  return (
                    <View key={idx} style={{ marginBottom: 18 }}>
                      {/* Row 1: Platform (fixed width) + Title (flex) + visibility */}
                      <View style={styles.socialLinkTopRow}>
                        {link.isFixed ? (
                          <View style={styles.socialPlatformBox}>
                            <Ionicons name={meta.icon} size={16} color={darkMode ? "#aaa" : "#555"} />
                            <Text style={[styles.socialPlatformLabel, darkMode && styles.darkLabel]} numberOfLines={1}>
                              {meta.label}
                            </Text>
                          </View>
                        ) : (
                          <Dropdown
                            style={[styles.input, styles.overviewInput, darkMode && styles.darkInput, styles.socialPlatformDropdown]}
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
                              setFormData((prev) => {
                                const updated = [...(prev.socialLinks || [])];
                                updated[idx] = {
                                  ...updated[idx],
                                  platform: item.value,
                                  icon: item.icon,
                                  label: item.label,
                                };
                                return { ...prev, socialLinks: updated };
                              });
                              setIsChanged(true);
                            }}
                            renderLeftIcon={() => <Ionicons name={meta.icon} size={16} color={SL.blue} style={{ marginRight: 6 }} />}
                          />
                        )}

                        <TextInput
                          style={[styles.input, styles.overviewInput, darkMode && styles.darkInput, styles.socialTitleInput]}
                          value={link.title || ""}
                          onChangeText={(text) => {
                            setFormData((prev) => {
                              const updated = [...(prev.socialLinks || [])];
                              updated[idx] = { ...updated[idx], title: text };
                              return { ...prev, socialLinks: updated };
                            });
                            setIsChanged(true);
                          }}
                          placeholder='Title (optional)'
                          {...overviewPlaceholderProps(darkMode)}
                          autoCapitalize='words'
                        />

                        {link.platform === "linkedin" ? (
                          <TouchableOpacity onPress={() => handleLinkedInExtract(link.url)} disabled={linkedinLoading} style={[IMPORT_BUTTON_STYLE, styles.socialLinkActionBtn]} activeOpacity={0.7}>
                            {linkedinLoading ? <ActivityIndicator size='small' color={SL.blue} /> : <Text style={IMPORT_BUTTON_TEXT_STYLE}>Import</Text>}
                          </TouchableOpacity>
                        ) : null}

                        {!link.isFixed ? (
                          <TouchableOpacity
                            onPress={() => {
                              setFormData((prev) => ({
                                ...prev,
                                socialLinks: (prev.socialLinks || []).filter((_, i) => i !== idx),
                              }));
                              setIsChanged(true);
                            }}
                            style={{ marginLeft: 2 }}
                          >
                            <Ionicons name='close-circle' size={22} color={darkMode ? "#888" : "#999"} />
                          </TouchableOpacity>
                        ) : null}

                        <View style={styles.toggleContainer}>
                          <ConnectionVisibilityPicker
                            value={visibilityFromIsPublic(!!link.isPublic)}
                            onChange={(level) => {
                              setFormData((prev) => {
                                const updated = [...(prev.socialLinks || [])];
                                updated[idx] = { ...updated[idx], isPublic: level !== "only_me" };
                                return { ...prev, socialLinks: updated };
                              });
                              setIsChanged(true);
                            }}
                            darkMode={darkMode}
                            simple
                          />
                        </View>
                      </View>

                      {/* Row 2: URL */}
                      <TextInput
                        style={[styles.input, styles.overviewInput, darkMode && styles.darkInput]}
                        value={link.url}
                        onChangeText={(text) => {
                          setFormData((prev) => {
                            const updated = [...(prev.socialLinks || [])];
                            updated[idx] = { ...updated[idx], url: text };
                            const next = { ...prev, socialLinks: updated };
                            // Filling a URL while the section is Hidden would look like a failed save on Profile.
                            if (String(text || "").trim() && prev.socialVisibility === "only_me") {
                              next.socialVisibility = "everyone";
                            }
                            return next;
                          });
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
                        {...overviewPlaceholderProps(darkMode)}
                        autoCapitalize='none'
                        keyboardType='url'
                      />
                      {link.platform === "linkedin" && pendingLinkedIn && (
                        <TouchableOpacity onPress={handleUpdateFromLinkedIn} style={[IMPORT_BUTTON_STYLE, { marginTop: 6, alignSelf: "flex-start" }]} activeOpacity={0.7}>
                          <Text style={IMPORT_BUTTON_TEXT_STYLE}>Update Education & Experience</Text>
                        </TouchableOpacity>
                      )}
                      {link.platform === "linkedin" && !!linkedinMessage && (
                        <Text style={{ marginTop: 6, fontSize: 13, color: darkMode ? "#ccc" : "#555" }}>
                          {linkedinMessage}
                          {lastImportUndo?.source === "linkedin" && (
                            <Text onPress={undoLastImport} style={{ color: SL.blue, fontWeight: "600" }}>
                              {"  "}Undo
                            </Text>
                          )}
                        </Text>
                      )}
                    </View>
                  );
                })}
              </View>
            </EditProfileSection>

            <EditProfileSection title='INTERESTS' darkMode={darkMode} expanded={sectionOpen.interests} onToggle={() => toggleSection("interests")} containerRef={interestsSectionRef}>
              <View style={[styles.fieldContainer, { marginBottom: 0 }]}>
                <Text style={[styles.overviewHelperText, darkMode && styles.darkOverviewHelperText]}>Add hobbies and personal interests. Tap a chip to edit it.</Text>
                <View style={styles.interestInputRow}>
                  <TextInput
                    style={[styles.input, styles.overviewInput, darkMode && styles.darkInput, styles.interestInput]}
                    value={interestDraft}
                    onChangeText={setInterestDraft}
                    placeholder='e.g. Hiking, Photography'
                    {...overviewPlaceholderProps(darkMode)}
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

                {(formData.interests || []).length > 0 ? (
                  <View style={styles.interestChipsWrap}>
                    {(formData.interests || []).map((label, idx) => {
                      const selected = interestEditIndex === idx;
                      return (
                        <View key={`${label}-${idx}`} style={[styles.interestChip, darkMode && styles.darkInterestChip, selected && styles.interestChipSelected]}>
                          <TouchableOpacity
                            onPress={() => beginEditInterest(idx)}
                            accessibilityRole='button'
                            accessibilityLabel={`Edit interest ${label}`}
                            activeOpacity={0.7}
                            style={styles.interestChipLabelWrap}
                          >
                            <Text style={[styles.interestChipText, darkMode && styles.darkInterestChipText, selected && styles.interestChipTextSelected]} numberOfLines={1}>
                              {label}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => handleDeleteInterest(idx)}
                            accessibilityRole='button'
                            accessibilityLabel={`Remove interest ${label}`}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          >
                            <Ionicons name='close-circle' size={18} color={selected ? "#fff" : darkMode ? "#888" : "#999"} />
                          </TouchableOpacity>
                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            </EditProfileSection>

            <EditProfileSection title='RESUME' darkMode={darkMode} expanded={sectionOpen.resume} onToggle={() => toggleSection("resume")} containerRef={resumeSectionRef}>
              <View ref={resumeDropRef} style={[styles.fieldContainer, { marginBottom: 0 }, resumeDragActive && { borderWidth: 2, borderStyle: "dashed", borderColor: SL.blue, borderRadius: 10, padding: 6 }]}>
                <View style={styles.resumeActionsRow}>
                  <TouchableOpacity onPress={handleResumeImport} disabled={resumeLoading} style={[IMPORT_BUTTON_STYLE, resumeLoading && { opacity: 0.6 }]} activeOpacity={0.7}>
                    {resumeLoading ? <ActivityIndicator size='small' color={SL.blue} /> : <Text style={IMPORT_BUTTON_TEXT_STYLE}>{resumeFile ? "Upload a different resume" : "Upload resume"}</Text>}
                  </TouchableOpacity>
                  {pendingResume && (
                    <TouchableOpacity onPress={handleUpdateFromResume} style={IMPORT_BUTTON_STYLE} activeOpacity={0.7}>
                      <Text style={IMPORT_BUTTON_TEXT_STYLE}>Update Experience & Education</Text>
                    </TouchableOpacity>
                  )}
                  {!!resumeMessage && (
                    <Text style={{ alignSelf: "center", fontSize: 13, color: darkMode ? "#ccc" : "#555" }}>
                      {resumeMessage}
                      {lastImportUndo?.source === "resume" && (
                        <Text onPress={undoLastImport} style={{ color: SL.blue, fontWeight: "600" }}>
                          {"  "}Undo
                        </Text>
                      )}
                    </Text>
                  )}
                  <View style={[styles.toggleContainer, styles.resumeVisibilityWrap]}>
                    <ConnectionVisibilityPicker value={formData.resumeVisibility} onChange={(level) => handleVisibilityChange("resumeVisibility", level)} darkMode={darkMode} allowCircleLevel />
                  </View>
                </View>
                <Text style={[styles.overviewHelperText, darkMode && styles.darkOverviewHelperText, { marginTop: 6, marginBottom: 0 }]}>PDF or Word (.docx), up to 5 MB.</Text>

                {resumeFile && (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      alignSelf: "flex-start",
                      maxWidth: "100%",
                      marginTop: 10,
                      padding: 8,
                      borderWidth: 1,
                      borderRadius: 8,
                      borderColor: darkMode ? "#444" : "#ddd",
                    }}
                  >
                    <TouchableOpacity onPress={openResume} activeOpacity={0.8} accessibilityLabel='Preview resume'>
                      <ResumeThumbnail file={resumeFile} darkMode={darkMode} />
                    </TouchableOpacity>
                    <View style={{ marginLeft: 10, flexShrink: 1 }}>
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
                )}
              </View>
            </EditProfileSection>
          </>
        )}

        {/* Capabilities / Offering */}
        {editTab === "capabilities" && (
          <EditProfileSection title='CAPABILITIES' darkMode={darkMode} expanded={sectionOpen.capabilities} onToggle={() => toggleSection("capabilities")} warning={showOfferingWarning} containerRef={capabilitiesSectionRef}>
            {showOfferingWarning ? (
              <TouchableOpacity onPress={() => scrollNewCardToMiddleIfNeeded(offeringHeaderRef.current, { block: "start" })}>
                <Text style={[styles.sectionWarningText, darkMode && styles.sectionWarningTextDark]}>Some required fields are missing below — Submit will stay disabled until they're filled in.</Text>
              </TouchableOpacity>
            ) : null}
            <View
              ref={(ref) => {
                if (ref) offeringHeaderRef.current = ref;
              }}
            >
              {moderatedOfferingCount > 0 ? (
                <Text style={[styles.moderatedOfferingNote, darkMode && styles.moderatedOfferingNoteDark]}>
                  {moderatedOfferingCount} moderated offering{moderatedOfferingCount === 1 ? "" : "s"} cannot be edited here and are shown on your profile with their status.
                </Text>
              ) : null}
              <ExpertiseSection
                expertise={formData.expertise}
                setExpertise={(e) => {
                  setFormData((prev) => ({ ...prev, expertise: e }));
                  setIsChanged(true);
                }}
                visibilityLevel={formData.expertiseVisibility}
                onVisibilityChange={(level) => handleVisibilityChange("expertiseVisibility", level)}
                handleDelete={handleDeleteExpertise}
                profileUid={profileUID.trim()}
                profileDefaultAddress={{
                  homeAddress,
                  city: formData.city,
                  state: formData.state,
                }}
                darkMode={darkMode}
                focusExpertiseUid={focusExpertiseUid}
                onInputFocus={(inputRef, options) => {
                  scrollNewCardToMiddleIfNeeded(inputRef, options);
                }}
              />
            </View>
          </EditProfileSection>
        )}

        {/* Needs — Gift Registry and Seeking as separate sections (same as Profile) */}
        {editTab === "needs" && (
          <>
            <EditProfileSection title='GIFT REGISTRY' darkMode={darkMode} expanded={sectionOpen.giftRegistry} onToggle={() => toggleSection("giftRegistry")} containerRef={giftRegistrySectionRef}>
              <GiftRegistrySection
                giftRegistry={formData.giftRegistry}
                setGiftRegistry={(entries) => {
                  setFormData((prev) => ({ ...prev, giftRegistry: entries }));
                  setIsChanged(true);
                }}
                visibilityLevel={formData.giftRegistryVisibility}
                onVisibilityChange={(level) => handleVisibilityChange("giftRegistryVisibility", level)}
                handleDelete={handleDeleteGiftRegistry}
                darkMode={darkMode}
                onInputFocus={(inputRef) => {
                  scrollNewCardToMiddleIfNeeded(inputRef);
                }}
              />
            </EditProfileSection>

            <EditProfileSection title='SEEKING' darkMode={darkMode} expanded={sectionOpen.seeking} onToggle={() => toggleSection("seeking")} warning={showSeekingWarning} containerRef={seekingSectionRef}>
              {showSeekingWarning ? (
                <TouchableOpacity onPress={() => scrollNewCardToMiddleIfNeeded(seekingHeaderRef.current, { block: "start" })}>
                  <Text style={[styles.sectionWarningText, darkMode && styles.sectionWarningTextDark]}>
                    Some required fields are missing below — Submit will stay disabled until they're filled in.
                  </Text>
                </TouchableOpacity>
              ) : null}
              <View
                ref={(ref) => {
                  if (ref) seekingHeaderRef.current = ref;
                }}
              >
                {moderatedSeekingCount > 0 ? (
                  <Text style={[styles.moderatedOfferingNote, darkMode && styles.moderatedOfferingNoteDark]}>
                    {moderatedSeekingCount} moderated seeking post{moderatedSeekingCount === 1 ? "" : "s"} cannot be edited here and are shown on your profile with their status.
                  </Text>
                ) : null}
                <SeekingSection
                  wishes={formData.wishes}
                  setWishes={(e) => {
                    setFormData((prev) => ({ ...prev, wishes: e }));
                    setIsChanged(true);
                  }}
                  visibilityLevel={formData.wishesVisibility}
                  onVisibilityChange={(level) => handleVisibilityChange("wishesVisibility", level)}
                  handleDelete={handleDeleteWish}
                  profileUid={profileUID.trim()}
                  profileDefaultAddress={{
                    homeAddress,
                    city: formData.city,
                    state: formData.state,
                  }}
                  darkMode={darkMode}
                  onInputFocus={(inputRef, options) => {
                    scrollNewCardToMiddleIfNeeded(inputRef, options);
                  }}
                />
              </View>
            </EditProfileSection>
          </>
        )}

        {/* Events — create/edit via CreateEvent screen */}
        {editTab === "events" && (
          <EditProfileSection title='EVENTS' darkMode={darkMode} expanded={sectionOpen.events} onToggle={() => toggleSection("events")} containerRef={eventsSectionRef}>
            <EventsSection
              darkMode={darkMode}
              onInputFocus={(inputRef, options) => {
                scrollNewCardToMiddleIfNeeded(inputRef, options);
              }}
            />
          </EditProfileSection>
        )}

        {/* Experience + Education */}
        {editTab === "experience" && (
          <>
            <EditProfileSection title='EXPERIENCE' darkMode={darkMode} expanded={sectionOpen.experience} onToggle={() => toggleSection("experience")} containerRef={experienceSectionRef}>
              <ExperienceSection
                experience={formData.experience}
                setExperience={(e) => {
                  setFormData((prev) => ({ ...prev, experience: e }));
                  setIsChanged(true);
                }}
                visibilityLevel={formData.experienceVisibility}
                onVisibilityChange={(level) => handleVisibilityChange("experienceVisibility", level)}
                handleDelete={handleDeleteExperience}
                profileUid={profileUID.trim()}
                scrollToImportBatch={importScroll?.section === "experience" ? importScroll.batchId : null}
                darkMode={darkMode}
                onInputFocus={(inputRef) => {
                  scrollNewCardToMiddleIfNeeded(inputRef);
                }}
              />
            </EditProfileSection>

            <EditProfileSection title='EDUCATION' darkMode={darkMode} expanded={sectionOpen.education} onToggle={() => toggleSection("education")} containerRef={educationSectionRef}>
              <EducationSection
                education={formData.education}
                setEducation={(e) => {
                  setFormData((prev) => ({ ...prev, education: e }));
                  setIsChanged(true);
                }}
                visibilityLevel={formData.educationVisibility}
                onVisibilityChange={(level) => handleVisibilityChange("educationVisibility", level)}
                handleDelete={handleDeleteEducation}
                profileUid={profileUID.trim()}
                scrollToImportBatch={importScroll?.section === "education" ? importScroll.batchId : null}
                darkMode={darkMode}
                onInputFocus={(inputRef) => {
                  scrollNewCardToMiddleIfNeeded(inputRef);
                }}
              />
            </EditProfileSection>
          </>
        )}

        {/* Businesses */}
        {editTab === "businesses" && (
          <EditProfileSection title='BUSINESSES' darkMode={darkMode} expanded={sectionOpen.businesses} onToggle={() => toggleSection("businesses")} containerRef={businessesSectionRef}>
            <BusinessSection
              businesses={formData.businesses}
              setBusinesses={(e) => {
                setFormData((prev) => ({ ...prev, businesses: e }));
                setIsChanged(true);
              }}
              visibilityLevel={formData.businessVisibility}
              onVisibilityChange={(level) => handleVisibilityChange("businessVisibility", level)}
              handleDelete={handleDeleteBusiness}
              onDeleteOwnedBusiness={handleDeleteOwnedBusiness}
              navigation={navigation}
              preFetchedBusinessesData={preFetchedBusinessesData}
              onInputFocus={(inputRef) => {
                scrollNewCardToMiddleIfNeeded(inputRef);
              }}
            />
          </EditProfileSection>
        )}

        {/* Reviews — managed on Profile; keep tab parity with ProfileScreen */}
        {editTab === "reviews" && (
          <EditProfileSection title='REVIEWS' darkMode={darkMode} expanded={sectionOpen.reviews} onToggle={() => toggleSection("reviews")} containerRef={reviewsSectionRef}>
            <Text style={[styles.overviewHelperText, darkMode && styles.darkOverviewHelperText, { marginBottom: 14 }]}>
              Business reviews are managed from your profile. Open the Reviews tab there to add or view reviews.
            </Text>
            <TouchableOpacity style={[styles.saveButton, { marginVertical: 0, alignSelf: "flex-start" }]} onPress={() => navigation.replace("Profile")}>
              <Text style={styles.saveText}>Go to Profile Reviews</Text>
            </TouchableOpacity>
          </EditProfileSection>
        )}

        <TouchableOpacity
          style={[
            styles.saveButton,
            (!isChanged ||
              !validateExpertise(formData.expertise) ||
              !validateSeeking(formData.wishes) ||
              !validateSeekingReturnWindow(formData.wishes) ||
              !validateGiftRegistry(formData.giftRegistry) ||
              !validateExpertiseTax(formData.expertise) ||
              !validateExpertiseReturnWindow(formData.expertise)) &&
              (darkMode ? styles.darkDisabledButton : styles.disabledButton),
            darkMode && styles.darkSaveButton,
          ]}
          onPress={handleSave}
          disabled={
            !isChanged ||
            isLoading ||
            !validateExpertise(formData.expertise) ||
            !validateSeeking(formData.wishes) ||
            !validateSeekingReturnWindow(formData.wishes) ||
            !validateGiftRegistry(formData.giftRegistry) ||
            !validateExpertiseTax(formData.expertise) ||
            !validateExpertiseReturnWindow(formData.expertise)
          }
        >
          {isLoading ? <ActivityIndicator size='small' color={darkMode ? "#ffffff" : "#fff"} /> : <Text style={[styles.saveText, darkMode && styles.darkSaveText]}>Submit</Text>}
        </TouchableOpacity>
      </ScrollView>
      <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 10 }}>
        <BottomNavBar
          navigation={navigation}
          onBeforeNavigate={(destination) => {
            console.log("BottomNavBar navigation intercepted, destination:", destination, "isChanged:", isChanged);
            if (isChanged || hasUnaddedImport) {
              setPendingNavigation(destination);
              setShowUnsavedChangesModal(true);
              return false; // Prevent navigation
            }
            return true; // Allow navigation
          }}
        />
      </View>
      {/* Business Approval Modal */}
      <Modal visible={showBusinessModal} transparent={true} animationType='fade' onRequestClose={() => setShowBusinessModal(false)}>
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "center", alignItems: "center" }}>
          <View style={[styles.modalContainer, darkMode && styles.darkModalContainer]}>
            {pendingBusinessNames.map((name, idx) => (
              <Text key={idx} style={[styles.modalText, darkMode && styles.darkModalText]}>
                {`We've sent an email to the Owner of ${name}.\nAs soon as they approve your request, we will add your business to your Profile.`}
              </Text>
            ))}
            <TouchableOpacity
              style={[styles.modalButton, darkMode && styles.darkModalButton]}
              onPress={() => {
                setShowBusinessModal(false);
                navigation.replace("Profile");
              }}
            >
              <Text style={[styles.modalButtonText, darkMode && styles.darkModalButtonText]}>Continue</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Resume quick look (PDF and Word), shown inside the app */}
      <ResumeQuickLook url={quickLookUrl} file={resumeFile} darkMode={darkMode} onClose={() => setQuickLookUrl(null)} />

      {/* Assistant: creates an Offering or Seeking post by asking questions */}
      <TouchableOpacity
        onPress={() => setShowAssistant(true)}
        accessibilityLabel='Open assistant'
        activeOpacity={0.85}
        style={{
          position: "absolute",
          right: 16,
          bottom: 90,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          backgroundColor: SL.blue,
          paddingVertical: 10,
          paddingHorizontal: 16,
          borderRadius: 24,
          boxShadow: "0 2px 8px rgba(0, 0, 0, 0.25)",
          elevation: 4,
        }}
      >
        <Ionicons name='sparkles' size={18} color='#fff' />
        <Text style={{ color: "#fff", fontWeight: "700" }}>Assistant</Text>
      </TouchableOpacity>
      <FormAssistant
        visible={showAssistant}
        profileAddress={{ city: formData.city, state: formData.state }}
        onClose={() => setShowAssistant(false)}
        onComplete={handleAssistantComplete}
        darkMode={darkMode}
      />

      <Modal visible={showUnsavedChangesModal} transparent={true} animationType='fade' onRequestClose={() => setShowUnsavedChangesModal(false)}>
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "center", alignItems: "center" }}>
          <View style={[styles.modalContainer, darkMode && styles.darkModalContainer]}>
            <Text style={[styles.modalText, darkMode && styles.darkModalText]}>{leaveWarning}</Text>
            <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
              <TouchableOpacity
                style={[styles.modalButton, { backgroundColor: "#999" }]}
                onPress={() => {
                  setShowUnsavedChangesModal(false);
                  setPendingNavigation(null);
                }}
              >
                <Text style={[styles.modalButtonText, darkMode && styles.darkModalButtonText]}>No</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalButton, darkMode && styles.darkModalButton]}
                onPress={() => {
                  setShowUnsavedChangesModal(false);
                  if (pendingNavigation) {
                    navigation.navigate(pendingNavigation);
                    setPendingNavigation(null);
                  } else {
                    leaveEditProfile(navigation);
                  }
                }}
              >
                <Text style={[styles.modalButtonText, darkMode && styles.darkModalButtonText]}>Yes</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  pageContainer: { flex: 1, backgroundColor: SL.pageBg, minHeight: "100%" },
  container: { flex: 1, padding: 20, minHeight: "100%" },
  header: { fontSize: 24, fontWeight: "bold", marginTop: 20, marginBottom: 20, color: "#000" },
  fieldContainer: { marginBottom: 15 },
  label: { fontSize: 15, fontWeight: "800", marginBottom: 5, color: SL.textPrimary },
  input: { borderWidth: 1, borderColor: "#ccc", padding: 10, borderRadius: 5, backgroundColor: "#fff" },
  textarea: { minHeight: 40, maxHeight: 200 },
  disabledInput: { backgroundColor: "#eee", color: "#999" },
  saveButton: {
    backgroundColor: SL.navyDeep,
    paddingVertical: 14,
    paddingHorizontal: 36,
    borderRadius: 25,
    minWidth: 140,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    marginVertical: 20,
  },
  disabledButton: {
    backgroundColor: "#ccc",
  },
  moderatedOfferingNote: {
    fontSize: 13,
    lineHeight: 18,
    color: "#B71C1C",
    backgroundColor: "#FFF5F5",
    borderColor: "#F5C6C6",
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
  },
  moderatedOfferingNoteDark: {
    color: "#ff8a80",
    backgroundColor: "#3a2a2a",
    borderColor: "#664444",
  },
  labelRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 5,
  },
  sectionTitleRow: {
    ...EDIT_PROFILE_TITLE_ROW,
    flex: 1,
    minWidth: 0,
  },
  sectionTitle: {
    ...EDIT_PROFILE_SECTION_TITLE,
  },
  sectionAddButton: {
    ...EDIT_PROFILE_ADD_BUTTON,
  },
  sectionAddText: {
    ...EDIT_PROFILE_ADD_TEXT,
  },
  toggleText: {
    fontSize: 14,
    fontWeight: "500",
  },

  saveText: { color: "#fff", fontSize: 16, fontWeight: "bold" },
  imageSection: { alignItems: "center", marginBottom: 20 },
  profileImage: { width: 100, height: 100, borderRadius: 50, marginBottom: 10, backgroundColor: "#eee" },
  uploadLink: { color: SL.blue, textDecorationLine: "underline", marginBottom: 10, fontWeight: "700" },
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
    fontSize: 15,
    fontWeight: "400",
    flexShrink: 1,
    marginBottom: 0,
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
  miniCardImageControls: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingTop: 2,
  },
  miniCardVisibilityWrap: {
    alignItems: "center",
    justifyContent: "center",
  },
  miniCardUploadBtn: {
    alignSelf: "center",
  },
  miniCardUploadText: {
    marginBottom: 0,
    textAlign: "center",
  },
  previewSection: { marginBottom: 14 },
  previewCardSpacing: { marginBottom: 16 },
  tabsRow: {
    gap: 8,
    paddingVertical: 2,
    marginBottom: 12,
    alignItems: "center",
  },
  tabPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: "#F1F6FC",
    borderWidth: 1.5,
    borderColor: "transparent",
  },
  tabPillActive: {
    backgroundColor: SL.navyDeep,
    borderColor: "#3A6FA8",
  },
  tabPillWarning: {
    borderColor: "#c0392b",
  },
  tabText: {
    fontSize: 12,
    fontWeight: "600",
    color: SL.navyDeep,
  },
  tabTextActive: {
    color: SL.white,
  },
  tabTextWarning: {
    color: "#c0392b",
  },
  tabPanel: {
    backgroundColor: SL.cardBg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    padding: 14,
    marginBottom: 8,
  },
  darkTabPanel: {
    backgroundColor: "#242424",
    borderColor: "#404040",
  },
  tabSectionLabel: {
    fontSize: 14,
    fontWeight: "800",
    color: SL.navyDeep,
    marginBottom: 8,
    letterSpacing: 0.3,
  },
  darkTabSectionLabel: {
    color: "#ffffff",
  },

  editCard: {
    backgroundColor: SL.cardBg,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    padding: 16,
    marginBottom: 14,
  },
  darkEditCard: {
    backgroundColor: "#242424",
    borderColor: "#404040",
  },

  // Dark mode styles
  darkPageContainer: {
    backgroundColor: "#1a1a1a",
  },
  darkContainer: {
    backgroundColor: "#1a1a1a",
    padding: 20,
  },
  darkHeader: {
    color: "#ffffff",
  },
  darkLabel: {
    color: "#ffffff",
  },
  darkInput: {
    backgroundColor: "#2d2d2d",
    color: "#ffffff",
    borderColor: "#404040",
  },
  darkProfileImage: {
    // tintColor moved to Image prop
    tintColor: "#ffffff",
    backgroundColor: "#404040",
  },
  darkUploadLink: {
    color: "#4a9eff",
  },
  sectionContent: {
    padding: 16,
    backgroundColor: SL.cardBg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    marginBottom: 8,
  },
  darkSectionContent: {
    backgroundColor: "#1a1a1a",
    borderBottomColor: "#333",
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#333",
  },
  darkFieldLabel: {
    color: "#ccc",
  },
  darkDisabledInput: {
    backgroundColor: "#404040",
    color: "#666666",
  },
  darkSaveButton: {
    backgroundColor: SL.navy, // SmartLinks navy for dark mode
  },
  darkSaveText: {
    color: "#ffffff",
  },
  darkImageSection: {
    backgroundColor: "#242424",
  },
  darkPreviewSection: {
    backgroundColor: "#242424",
    borderColor: "#404040",
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "#D6E6FA",
    padding: 12,
    borderRadius: 12,
    marginBottom: 8,
    marginTop: 16,
  },
  sectionHeaderText: {
    fontSize: 14,
    fontWeight: "800",
    color: SL.navyDeep,
    letterSpacing: 0.5,
  },
  darkSectionHeader: {
    backgroundColor: "#3A5A8A",
  },
  darkSectionHeaderText: {
    color: "#ffffff",
  },
  sectionHeaderWarning: {
    borderWidth: 2,
    borderColor: "#c0392b",
  },
  sectionWarningText: {
    color: "#c0392b",
    fontSize: 13,
    fontWeight: "600",
    marginTop: -4,
    marginBottom: 8,
    textDecorationLine: "underline",
  },
  sectionWarningTextDark: {
    color: "#ff8a80",
  },
  darkDisabledButton: {
    backgroundColor: "#404040",
  },
  modalContainer: {
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 24,
    width: "85%",
    maxWidth: 400,
    alignItems: "center",
  },
  modalText: {
    fontSize: 16,
    marginBottom: 16,
    textAlign: "center",
    color: "#000",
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
    alignSelf: "center",
  },
  modalButtonText: {
    color: "#fff",
    fontWeight: "bold",
    fontSize: 16,
  },
  darkModalContainer: {
    backgroundColor: "#2d2d2d",
  },
  darkModalText: {
    color: "#ffffff",
  },
  darkModalButton: {
    backgroundColor: "#4a9eff",
  },
  darkModalButtonText: {
    color: "#ffffff",
  },
  input: {
    borderWidth: 1,
    borderColor: "#ccc",
    padding: 12,
    borderRadius: 25,
    backgroundColor: "#f0f0f0",
    color: "#000",
  },
  /** Overview tab fields — compact Connect-style From/To boxes; typed text 15/400. */
  overviewInput: {
    minHeight: 34,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    fontSize: 15,
    fontWeight: "400",
    lineHeight: 18,
    // Keep text metrics tight; box padding is the only inset.
    ...Platform.select({
      web: { outlineStyle: "none" },
      default: {},
    }),
  },
  overviewTextarea: {
    minHeight: 54,
    maxHeight: 160,
    height: undefined,
    lineHeight: 20,
    textAlignVertical: "top",
  },
  textarea: {
    minHeight: 40,
    maxHeight: 200,
    borderRadius: 12,
  },
  toggleContainer: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
  },
  phoneStatusBelow: {
    alignSelf: "stretch",
    marginBottom: 8,
  },
  phoneVerifyHint: {
    fontSize: 12,
    lineHeight: 16,
  },
  phoneVerifiedHint: {
    color: "#2e7d32",
    fontWeight: "600",
  },
  phoneUnverifiedHint: {
    color: "#e65100",
    fontWeight: "600",
  },
  homeCoordHint: {
    fontSize: 13,
    color: "#666",
    marginBottom: 8,
    lineHeight: 18,
  },
  darkHomeCoordHint: {
    color: "#aaa",
  },
  /** Matches Profile Overview empty helper (“Add a short bio in Edit Profile.”). */
  overviewHelperText: {
    fontSize: 12,
    color: SL.textMuted,
    fontStyle: "italic",
    marginBottom: 8,
  },
  darkOverviewHelperText: {
    color: "#aaa",
  },
  alwaysHiddenLabel: {
    color: "#666666",
    fontStyle: "italic",
  },
  darkAlwaysHiddenLabel: {
    color: "#999999",
  },
  placesSearchContainer: {
    zIndex: 10,
  },
  placesSuggestionsList: {
    backgroundColor: "#fff",
    borderRadius: 12,
    marginTop: 4,
    borderWidth: 1,
    borderColor: "#ccc",
    maxHeight: 220,
    overflow: "hidden",
  },
  darkPlacesSuggestionsList: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  placesSuggestionRow: {
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
  },
  darkPlacesSuggestionRow: {
    borderBottomColor: "#404040",
  },
  placesSuggestionMain: {
    fontSize: 15,
    color: "#333",
    fontWeight: "600",
  },
  placesSuggestionSub: {
    fontSize: 13,
    color: "#666",
    marginTop: 2,
  },
  inputError: {
    borderColor: "#f44336",
  },
  emailLabelRow: {
    alignItems: "flex-start",
  },
  emailLabelWrap: {
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  emailHideNameRequiredNote: {
    color: "#c62828",
    fontWeight: "600",
    fontSize: 13,
  },
  interestInputRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 0,
  },
  interestInput: {
    flex: 1,
    minWidth: 160,
  },
  /** Match ConnectionVisibilityPicker togglePill shape/size. */
  interestAddBtn: {
    backgroundColor: SL.blue,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  interestAddBtnDisabled: {
    opacity: 0.45,
  },
  interestAddBtnText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 12,
  },
  interestCancelBtn: {
    paddingHorizontal: 6,
    paddingVertical: 5,
  },
  interestCancelText: {
    color: "#666",
    fontWeight: "600",
    fontSize: 12,
  },
  interestChipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  resumeActionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  resumeVisibilityWrap: {
    marginLeft: "auto",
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
  darkInterestChip: {
    backgroundColor: "rgba(74, 158, 255, 0.18)",
  },
  interestChipSelected: {
    backgroundColor: SL.blue,
  },
  interestChipLabelWrap: {
    flexShrink: 1,
  },
  interestChipText: {
    color: SL.blue,
    fontSize: 13,
    fontWeight: "600",
  },
  darkInterestChipText: {
    color: "#9ec5ff",
  },
  interestChipTextSelected: {
    color: "#fff",
  },
});

export default EditProfileScreen;
