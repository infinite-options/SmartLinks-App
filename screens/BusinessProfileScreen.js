// BusinessProfileScreen.js
import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { View, Text, StyleSheet, ActivityIndicator, ScrollView, Image, TouchableOpacity, Alert, Modal, Platform, Linking, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import MiniCard from "../components/MiniCard";
import MicroCard from "../components/MicroCard";
import ProductCard from "../components/ProductCard";
import BottomNavBar from "../components/BottomNavBar";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "@react-navigation/native";
import {
  API_BASE_URL,
  BUSINESS_CLAIM_ENDPOINT,
  BUSINESS_INFO_ENDPOINT,
  USER_PROFILE_INFO_ENDPOINT,
  USER_INFO_ENDPOINT,
  CATEGORY_LIST_ENDPOINT,
  RATINGS_ENDPOINT,
  PROFILE_VIEWS_ENDPOINT,
} from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { enforceTempPasswordGraceFromUserRow } from "../utils/tempPasswordGrace";
import { useDarkMode } from "../contexts/DarkModeContext";
import { sanitizeText, isSafeForConditional } from "../utils/textSanitizer";
import { parsePrice } from "../utils/priceUtils";
import { buildSelectedChoiceItems, sumChoiceExtraCost } from "../utils/selectedChoiceItems";
import FeedbackPopup from "../components/FeedbackPopup";
import ReviewImageStrip from "../components/ReviewImageStrip";
import FlagBusinessModal from "../components/FlagBusinessModal";
import { buildBusinessModerationItem, getBusinessModerationStatusLabel, isBusinessOwnerRestricted, isBusinessVisibilityBlocked } from "../utils/businessModeration";
import { normalizeBusinessServiceFromApi } from "../utils/normalizeBusinessServiceFromApi";
import { businessCcFeePayerFromSource } from "../utils/businessCcFeePayer";
import { businessCartPersistedFields } from "../utils/businessCartUtils";
import { fetchServiceChoiceGroups, parseServiceOptionsResponse } from "../utils/parseServiceOptionsResponse";
import {
  parseBusinessGooglePhotos,
  resolveBusinessProfileImage,
  resolveBusinessProfileImgUrl,
  isEphemeralGooglePhotoUrl,
  resolveGooglePhotosForDisplay,
  resolveBusinessGooglePhotosForDisplay,
  googlePhotosNeedDetailsRefresh,
  resolveGooglePhotoDisplayUrl,
  resolveGooglePhotoUrl,
  googlePhotoUrlsMatch,
} from "../utils/resolveBusinessProfileImage";
import { buildBusinessMiniCardBusiness } from "../utils/mapBusinessToMiniCard";
import { getPersonalDisplayFlags } from "../utils/profileAudience";
import { getPlaceDetails } from "../utils/googlePlaces";
import { formatProfileViewedDate, getLatestProfileViewTimestamp } from "../utils/profileViewTimestamp";
import { setViewedProfileCache } from "../utils/viewedProfileCache";
import {
  getSessionProfile,
  getViewerProfilePersonalPath,
  refreshSessionProfileFromNetwork,
  resolveBusinessUidFromProfileRow,
} from "../utils/sessionProfile";
import {
  businessHasRealOwner,
  businessUserHasRealOwnership,
  businessUserMatchesViewer,
  getBusinessMembershipRole,
  profileBusinessHasRealOwnership,
} from "../utils/businessOwnership";
import { enrichReviewWithConnectionDegree } from "../utils/profilePathConnectionDegree";
import BountyRecipientPicker from "../components/BountyRecipientPicker";
import * as DocumentPicker from "expo-document-picker";
import {
  bountyPickerRequiresSelection,
  getDefaultBountyRecipient,
  isBountyReviewDisabled,
  isReviewVerified,
  mergeBountyEligibleReviews,
  resolveBountyRecommenderProfileId,
} from "../utils/bountyRecipientUtils";
import { SHOW_NETWORK_DEBUG_UI, SETTINGS_NETWORK_DEBUG_MODE_KEY } from "../config/networkDebug";
import RecommendConnectionModal from "../components/RecommendConnectionModal";
import { buildBusinessReplyContext } from "../utils/chatReplyContext";

const BusinessProfileApi = BUSINESS_INFO_ENDPOINT;
const ProfileScreenAPI = USER_PROFILE_INFO_ENDPOINT;

/** Set to true to show Tagline / Contact Information sections again on the business profile. */
const SHOW_BUSINESS_PROFILE_TAGLINE_SECTION = false;
const SHOW_BUSINESS_PROFILE_CONTACT_SECTION = false;

// Module-level cache so category list is fetched at most once per app session
let _categoryListCache = null;

const getServiceUid = (service) => String(service?.bs_uid ?? "").trim();

const buildBusinessServicesList = (rawBusiness, resultServices, profileCcFeePayer) => {
  let list = [];
  // Prefer DB-backed services from businessinfo — they always include bs_uid.
  if (Array.isArray(resultServices) && resultServices.length > 0) {
    list = resultServices;
  } else if (rawBusiness?.business_services) {
    if (typeof rawBusiness.business_services === "string") {
      try {
        list = JSON.parse(rawBusiness.business_services);
      } catch (e) {
        list = [];
      }
    } else if (Array.isArray(rawBusiness.business_services)) {
      list = rawBusiness.business_services;
    }
  }
  if (!Array.isArray(list)) return [];
  return list.map((svc) => ({
    ...normalizeBusinessServiceFromApi(svc),
    business_cc_fee_payer: profileCcFeePayer,
  }));
};

const normalizeWebsiteUrl = (url) => {
  const trimmed = sanitizeText(String(url || "").trim());
  if (!trimmed) return "";
  return trimmed.startsWith("http://") || trimmed.startsWith("https://") ? trimmed : `https://${trimmed}`;
};

const resolveWebsiteLinkLabel = (websiteUrl, shortName) => {
  if (isSafeForConditional(shortName)) return sanitizeText(shortName);
  return sanitizeText(websiteUrl);
};

export default function BusinessProfileScreen({ route, navigation }) {
  const { darkMode } = useDarkMode();
  const { business_uid, returnTo, searchState, recommended_by_uid, recommended_by_name } = route.params || {};
  const [business, setBusiness] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isOwner, setIsOwner] = useState(false);
  const [cartItems, setCartItems] = useState([]);
  const [quantityModalVisible, setQuantityModalVisible] = useState(false);
  const [selectedService, setSelectedService] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [userReview, setUserReview] = useState(null);
  const [allReviews, setAllReviews] = useState([]);
  const [currentUserProfileId, setCurrentUserProfileId] = useState(null);
  const [viewerProfilePath, setViewerProfilePath] = useState(null);
  const [businessUsers, setBusinessUsers] = useState([]);
  const [reviewerProfiles, setReviewerProfiles] = useState({});
  const [viewportWidth, setViewportWidth] = useState(null);

  const [showContact, setShowContact] = useState(true);
  const [showEditors, setShowEditors] = useState(true);
  const [showReviews, setShowReviews] = useState(true);
  const [showServices, setShowServices] = useState(true);
  const [showTagline, setShowTagline] = useState(true);
  /** Settings → Debug Mode = Yes: show Business ID on profile header. */
  const [settingsDebugModeEnabled, setSettingsDebugModeEnabled] = useState(false);
  const showBusinessIdDebug = SHOW_NETWORK_DEBUG_UI !== 0 && settingsDebugModeEnabled;
  const [businessViewers, setBusinessViewers] = useState([]);
  const [showBusinessViewers, setShowBusinessViewers] = useState(true);
  /** True when the logged-in user is listed in this business's owners/editors (business_users). */
  const [canViewBusinessViewers, setCanViewBusinessViewers] = useState(false);

  const [showFeedbackPopup, setShowFeedbackPopup] = useState(false);
  const businessFeedbackInstructions = "Instructions for Business Profile";
  const businessFeedbackQuestions = ["Business Profile - Question 1?", "Business Profile - Question 2?", "Business Profile - Question 3?"];

  const [replyingTo, setReplyingTo] = useState(null); // rating_uid currently being replied to
  const [replyText, setReplyText] = useState("");
  const [submittingReply, setSubmittingReply] = useState(false);

  const [selectedBountyRecipient, setSelectedBountyRecipient] = useState(null);

  const [bountySort, setBountySort] = useState("connection"); // 'connection' or 'name'
  const [bountySearch, setBountySearch] = useState("");

  const [totalCartCount, setTotalCartCount] = useState(0);

  const [serviceOptions, setServiceOptions] = useState([]);
  const [serviceOptionsLoading, setServiceOptionsLoading] = useState(false);
  const [selectedChoices, setSelectedChoices] = useState({}); // { groupTitle: optionId }
  const [specialInstructions, setSpecialInstructions] = useState("");

  const [claimModalVisible, setClaimModalVisible] = useState(false);
  const [claimStep, setClaimStep] = useState(1);
  const [claimRole, setClaimRole] = useState("owner");
  const [claimNote, setClaimNote] = useState("");
  const [claimFiles, setClaimFiles] = useState([]);
  const [claimSubmitting, setClaimSubmitting] = useState(false);
  const [claimStatus, setClaimStatus] = useState(null); // null | 'pending' | 'approved'
  const [claimSubmittedAt, setClaimSubmittedAt] = useState(null);

  const businessInfoFetchRef = useRef(null);

  const [showFlagBusinessModal, setShowFlagBusinessModal] = useState(false);
  const [isAdminViewer, setIsAdminViewer] = useState(false);
  const [showRecommendModal, setShowRecommendModal] = useState(false);

  const handleRecommendToConnection = useCallback(
    (connection) => {
      setShowRecommendModal(false);
      const businessName = business?.business_name || "this business";
      navigation.navigate("Chat", {
        other_uid: connection.uid,
        other_name: connection.name,
        other_image: connection.image,
        reply_context: buildBusinessReplyContext({
          label: `Recommended: ${businessName}`,
          businessUid: business_uid,
          draftText: `Check out ${businessName} on SmartLinks 360!`,
        }),
      });
    },
    [navigation, business, business_uid],
  );

  // Handle viewport resize on web (for DevTools opening/closing)
  useEffect(() => {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const updateViewportWidth = () => {
        setViewportWidth(window.innerWidth);
      };
      updateViewportWidth();
      window.addEventListener("resize", updateViewportWidth);
      window.addEventListener("orientationchange", updateViewportWidth);
      return () => {
        window.removeEventListener("resize", updateViewportWidth);
        window.removeEventListener("orientationchange", updateViewportWidth);
      };
    }
  }, []);

  // Load / refresh cart from AsyncStorage (mount + when returning after checkout).
  const refreshCartFromStorage = useCallback(async () => {
    try {
      const storedCartData = await AsyncStorage.getItem(`cart_${business_uid}`);
      if (storedCartData) {
        const cartData = JSON.parse(storedCartData);
        const items = cartData.items || [];
        setCartItems(items);
        if (cartData.bounty_recipient) {
          setSelectedBountyRecipient(cartData.bounty_recipient);
        } else if (items.length === 0) {
          setSelectedBountyRecipient(null);
        }
      } else {
        setCartItems([]);
        setSelectedBountyRecipient(null);
      }

      const keys = await AsyncStorage.getAllKeys();
      const cartKeys = keys.filter((key) => key.startsWith("cart_") && !key.startsWith("cart_expertise_"));
      let total = 0;
      for (const key of cartKeys) {
        const data = await AsyncStorage.getItem(key);
        if (data) {
          const parsed = JSON.parse(data);
          total += (parsed.items || []).length;
        }
      }
      setTotalCartCount(total);
    } catch (error) {
      console.error("Error loading cart items:", error);
      setCartItems([]);
      setTotalCartCount(0);
    }
  }, [business_uid]);

  useEffect(() => {
    refreshCartFromStorage();
  }, [refreshCartFromStorage]);

  useFocusEffect(
    useCallback(() => {
      refreshCartFromStorage();
    }, [refreshCartFromStorage]),
  );

  // Get current user's profile ID
  useEffect(() => {
    const getCurrentUserProfileId = async () => {
      try {
        const profileId = await AsyncStorage.getItem("profile_uid");
        setCurrentUserProfileId(profileId);
      } catch (error) {
        console.error("Error getting current user profile ID:", error);
      }
    };
    getCurrentUserProfileId();
  }, []);

  useEffect(() => {
    getViewerProfilePersonalPath()
      .then((path) => {
        if (path) setViewerProfilePath(path);
      })
      .catch(() => {});
  }, []);

  // Fetch reviewer profile data
  const fetchReviewerProfile = async (profileId) => {
    if (!profileId || reviewerProfiles[profileId]) {
      return;
    }

    try {
      console.log("BusinessProfileScreen - Fetching reviewer profile for:", profileId);
      const response = await fetch(`${ProfileScreenAPI}/${profileId}`);
      const result = await response.json();

      if (result && result.personal_info) {
        const personalInfo = result.personal_info;
        const reviewerData = {
          firstName: sanitizeText(personalInfo.profile_personal_first_name),
          lastName: sanitizeText(personalInfo.profile_personal_last_name),
          profileImage: personalInfo.profile_personal_image ? sanitizeText(String(personalInfo.profile_personal_image)) : "",
        };
        setReviewerProfiles((prev) => ({
          ...prev,
          [profileId]: reviewerData,
        }));
        console.log("BusinessProfileScreen - Reviewer profile loaded for:", profileId, reviewerData);
      }
    } catch (error) {
      console.error("BusinessProfileScreen - Error fetching reviewer profile:", profileId, error);
    }
  };

  // Process reviews when currentUserProfileId becomes available
  // Update the process reviews useEffect:
  useEffect(() => {
    if (currentUserProfileId && business && business.ratings) {
      let userReviewFromAPI = null;
      let otherReviews = [];

      business.ratings.forEach((rating) => {
        const enriched = enrichReviewWithConnectionDegree(rating, viewerProfilePath);
        if (enriched.rating_profile_id === currentUserProfileId) {
          userReviewFromAPI = enriched;
        } else {
          otherReviews.push(enriched);
        }
      });

      // Sort by circle_num_nodes: lowest first, null at the end
      otherReviews.sort((a, b) => {
        if (a.circle_num_nodes === null && b.circle_num_nodes === null) return 0;
        if (a.circle_num_nodes === null) return 1;
        if (b.circle_num_nodes === null) return -1;
        return a.circle_num_nodes - b.circle_num_nodes;
      });

      setUserReview(userReviewFromAPI);
      setAllReviews(otherReviews);
    }
  }, [currentUserProfileId, business, viewerProfilePath]);

  // Arrived here via a "Recommend to a Connection" chat message — automatically credit
  // whoever sent it as the bounty recommender (same field a manually-picked reviewer would
  // fill via BountyRecipientPicker; see utils/bountyRecipientUtils.js resolveBountyRecommenderProfileId).
  // Guarded so it seeds the recommender once per visit without clobbering a manual override.
  useEffect(() => {
    if (!recommended_by_uid || !currentUserProfileId) return;
    if (recommended_by_uid === currentUserProfileId) return; // no self-referral bounty
    setSelectedBountyRecipient((prev) =>
      prev || {
        rating_profile_id: recommended_by_uid,
        profile_personal_first_name: recommended_by_name || "",
        profile_personal_last_name: "",
      },
    );
  }, [recommended_by_uid, recommended_by_name, currentUserProfileId]);

  const businessUserMatchesViewerLocal = (bu, userUid, profileUid) => businessUserMatchesViewer(bu, userUid, profileUid);

  const resolveCanViewBusinessViewers = async (businessUsersData) => {
    const userUid = await AsyncStorage.getItem("user_uid");
    const profileUid = await AsyncStorage.getItem("profile_uid");
    if (!userUid && !profileUid) return false;
    const list = Array.isArray(businessUsersData) ? businessUsersData : [];
    return list.some((bu) => businessUserHasRealOwnership(bu) && businessUserMatchesViewerLocal(bu, userUid, profileUid));
  };

  const resolveIsOwnerForBusiness = async (businessUsersData) => {
    const userUid = await AsyncStorage.getItem("user_uid");
    const profileUid = await AsyncStorage.getItem("profile_uid");
    if (!userUid && !profileUid) return false;

    const list = Array.isArray(businessUsersData) ? businessUsersData : [];
    const matchInBusinessUsers = list.some((bu) => businessUserHasRealOwnership(bu) && businessUserMatchesViewerLocal(bu, userUid, profileUid));
    if (matchInBusinessUsers) return true;

    if (!profileUid) return false;

    const session = await getSessionProfile();
    // session.businessInfo is already filtered to real ownership; keep an explicit role check for safety.
    const businessInfo = (session?.businessInfo || []).filter(profileBusinessHasRealOwnership);
    const uidStr = String(business_uid || "");
    let isInProfileBusinesses = businessInfo.some((biz) => resolveBusinessUidFromProfileRow(biz) === uidStr);
    if (!isInProfileBusinesses && Array.isArray(session?.businessUids) && session.businessUids.length > 0) {
      isInProfileBusinesses = session.businessUids.some((id) => String(id) === uidStr);
    }
    if (!isInProfileBusinesses) {
      try {
        const rawUids = await AsyncStorage.getItem("my_business_uids");
        const arr = JSON.parse(rawUids || "[]");
        if (Array.isArray(arr)) {
          isInProfileBusinesses = arr.some((id) => String(id) === uidStr);
        }
      } catch (_) {}
    }

    return !!isInProfileBusinesses;
  };

  const fetchBusinessInfo = async () => {
    if (!business_uid) return;

    if (businessInfoFetchRef.current?.uid === business_uid && businessInfoFetchRef.current?.promise) {
      return businessInfoFetchRef.current.promise;
    }

    const fetchPromise = (async () => {
      try {
        setLoading(true);
        setBusinessViewers([]);
        setCanViewBusinessViewers(false);
        setClaimStatus(null);
        setClaimSubmittedAt(null);

        let cachedViewerPath = await getViewerProfilePersonalPath();
        if (!cachedViewerPath) {
          try {
            const refreshed = await refreshSessionProfileFromNetwork();
            cachedViewerPath = refreshed?.personalInfo?.profile_personal_path ?? refreshed?.rawProfile?.personal_info?.profile_personal_path ?? (await getViewerProfilePersonalPath());
          } catch (_) {}
        }
        if (cachedViewerPath) setViewerProfilePath(cachedViewerPath);

        console.log("[BusinessProfileScreen] fetchBusinessInfo - business_uid from route params:", business_uid);
        const endpoint = `${BusinessProfileApi}/${business_uid}`;
        console.log("BusinessProfileScreen GET endpoint:", endpoint);

        // Always fetch businessinfo first
        const response = await fetch(endpoint);
        const result = await response.json();

        if (!result || !result.business) {
          throw new Error("Business not found or malformed response");
        }

        if (Array.isArray(result.ratings) && result.ratings.length > 0) {
          const sample = result.ratings[0];
          console.log("[BusinessProfileScreen] businessinfo rating profile_personal_path:", sample.profile_personal_path ?? "(missing)");
          console.log("[BusinessProfileScreen] viewer profile_personal_path:", cachedViewerPath ?? "(missing)");
        }

        const rawBusiness = result.business;

        // Handle social_links
        let socialLinksData = {};
        let websiteShortName = rawBusiness.bl_short_name || "";
        const socialLinksSource = result.social_links || rawBusiness.social_links;
        if (socialLinksSource) {
          if (Array.isArray(socialLinksSource)) {
            socialLinksSource.forEach((link) => {
              const platformName = link.social_link_name || link.bl_social_link_id;
              const platformUrl = link.business_link_url || link.bl_url;
              if (platformName && platformUrl && platformUrl.trim() !== "") {
                socialLinksData[platformName] = platformUrl;
              }
              if (String(platformName || "").toLowerCase() === "website" && link.bl_short_name) {
                websiteShortName = link.bl_short_name;
              }
            });
          } else if (typeof socialLinksSource === "string") {
            try {
              socialLinksData = JSON.parse(socialLinksSource);
            } catch (e) {
              console.log("Failed to parse social_links as JSON");
              socialLinksData = {};
            }
          }
        }

        const rawGooglePhotos = parseBusinessGooglePhotos(rawBusiness.business_google_photos);
        const needsPhotoRefresh =
          googlePhotosNeedDetailsRefresh(rawGooglePhotos) || isEphemeralGooglePhotoUrl(rawBusiness.business_favorite_image);
        let googlePhotos;
        if (needsPhotoRefresh && rawBusiness.business_google_id) {
          try {
            const pd = await getPlaceDetails(rawBusiness.business_google_id);
            googlePhotos = resolveGooglePhotosForDisplay(rawGooglePhotos, pd.photo_urls).map(resolveGooglePhotoDisplayUrl);
          } catch (e) {
            console.warn("BusinessProfileScreen - could not refresh Google photo URLs:", e);
            googlePhotos = resolveBusinessGooglePhotosForDisplay(rawGooglePhotos);
          }
        } else {
          googlePhotos = resolveBusinessGooglePhotosForDisplay(rawGooglePhotos);
        }
        let businessImages = [...googlePhotos];

        // Handle business_images_url - other/gallery images only (profile image comes from business_profile_img)
        if (rawBusiness.business_images_url) {
          let uploadedImages = [];
          if (typeof rawBusiness.business_images_url === "string") {
            try {
              uploadedImages = JSON.parse(rawBusiness.business_images_url);
            } catch (e) {
              console.log("Failed to parse business_images_url as JSON");
              uploadedImages = [];
            }
          } else if (Array.isArray(rawBusiness.business_images_url)) {
            uploadedImages = rawBusiness.business_images_url;
          }
          uploadedImages = uploadedImages
            .map((img) => {
              if (img && typeof img === "string") {
                if (img.startsWith("http://") || img.startsWith("https://")) {
                  return img;
                }
                return `https://s3-us-west-1.amazonaws.com/every-circle/business_personal/${rawBusiness.business_uid}/${img}`;
              }
              return null;
            })
            .filter(Boolean);
          businessImages = [...uploadedImages, ...businessImages];
        }

        let businessProfileImgUrl = resolveBusinessProfileImgUrl(
          {
            ...rawBusiness,
            business_google_photos: googlePhotos,
          },
          rawBusiness.business_uid,
        );
        if (!businessProfileImgUrl) {
          businessProfileImgUrl = resolveBusinessProfileImage({
            ...rawBusiness,
            business_google_photos: googlePhotos,
          });
        }
        if (isEphemeralGooglePhotoUrl(businessProfileImgUrl) && googlePhotos.length > 0) {
          const favorite = rawBusiness.business_favorite_image ? String(rawBusiness.business_favorite_image).trim() : "";
          const favoriteIdx = favorite ? googlePhotos.findIndex((url) => googlePhotoUrlsMatch(url, favorite)) : -1;
          businessProfileImgUrl = googlePhotos[favoriteIdx >= 0 ? favoriteIdx : 0];
        }

        businessImages = businessImages.filter((uri) => {
          if (!uri || typeof uri !== "string" || uri.trim() === "" || uri === "null" || uri === "undefined") {
            return false;
          }
          return uri.startsWith("http://") || uri.startsWith("https://");
        });

        // Handle custom tags
        let customTags = [];
        if (result.tags && Array.isArray(result.tags)) {
          customTags = result.tags;
        } else if (rawBusiness.custom_tags) {
          if (typeof rawBusiness.custom_tags === "string") {
            try {
              customTags = JSON.parse(rawBusiness.custom_tags);
            } catch (e) {
              customTags = [];
            }
          } else if (Array.isArray(rawBusiness.custom_tags)) {
            customTags = rawBusiness.custom_tags;
          }
        }

        // Fetch category name if business_category_id is present (cached per session)
        let categoryName = rawBusiness.business_category || null;
        if (rawBusiness.business_category_id && !categoryName) {
          try {
            if (!_categoryListCache) {
              const categoryResponse = await fetch(CATEGORY_LIST_ENDPOINT);
              const categoryResult = await categoryResponse.json();
              _categoryListCache = categoryResult?.result ?? null;
            }
            if (_categoryListCache) {
              const categoryIds = rawBusiness.business_category_id.split(",").map((id) => id.trim());
              const categoryNames = categoryIds
                .map((id) => {
                  const category = _categoryListCache.find((cat) => cat.category_uid === id);
                  return category ? category.category_name : null;
                })
                .filter(Boolean);
              categoryName = categoryNames.length > 0 ? categoryNames.join(", ") : null;
            }
          } catch (e) {
            console.log("Failed to fetch category name:", e);
          }
        }

        const profileCcFeePayer = businessCcFeePayerFromSource(rawBusiness);

        const businessWithRatings = {
          ...rawBusiness,
          business_user_id: rawBusiness.business_user_id || "",
          business_email_id: rawBusiness.business_email_id || "",
          business_phone_number: rawBusiness.business_phone_number || "",
          business_location: rawBusiness.business_location || "",
          business_address_line_1: rawBusiness.business_address_line_1 || "",
          tagline: rawBusiness.business_tag_line || rawBusiness.tagline || "",
          business_short_bio: rawBusiness.business_short_bio || rawBusiness.short_bio || "",
          business_role: rawBusiness.business_role || rawBusiness.role || rawBusiness.bu_role || "",
          business_ein_number: rawBusiness.business_ein_number || "",
          ein_number: rawBusiness.business_ein_number || "",
          facebook: socialLinksData.facebook || "",
          instagram: socialLinksData.instagram || "",
          linkedin: socialLinksData.linkedin || "",
          youtube: socialLinksData.youtube || "",
          bl_short_name: websiteShortName || "",
          images: businessImages,
          businessGooglePhotos: googlePhotos,
          business_favorite_image: rawBusiness.business_favorite_image || null,
          customTags: customTags,
          business_category: categoryName || rawBusiness.business_category || null,
          business_category_id: rawBusiness.business_category_id || null,
          ratings: result.ratings,
          emailIsPublic: rawBusiness.business_email_id_is_public === "1" || rawBusiness.business_email_id_is_public === 1 || rawBusiness.email_is_public === "1" || rawBusiness.email_is_public === 1,
          phoneIsPublic:
            rawBusiness.business_phone_number_is_public === "1" || rawBusiness.business_phone_number_is_public === 1 || rawBusiness.phone_is_public === "1" || rawBusiness.phone_is_public === 1,
          taglineIsPublic:
            rawBusiness.business_tag_line_is_public === "1" || rawBusiness.business_tag_line_is_public === 1 || rawBusiness.tagline_is_public === "1" || rawBusiness.tagline_is_public === 1,
          shortBioIsPublic:
            rawBusiness.business_short_bio_is_public === "1" || rawBusiness.business_short_bio_is_public === 1 || rawBusiness.short_bio_is_public === "1" || rawBusiness.short_bio_is_public === 1,
          locationIsPublic: rawBusiness.business_location_is_public === "1" || rawBusiness.business_location_is_public === 1,
          imageIsPublic:
            rawBusiness.business_profile_img_is_public === "1" ||
            rawBusiness.business_profile_img_is_public === 1 ||
            rawBusiness.business_image_is_public === "1" ||
            rawBusiness.business_image_is_public === 1 ||
            rawBusiness.image_is_public === "1" ||
            rawBusiness.image_is_public === 1,
          business_profile_img: businessProfileImgUrl,
          business_profile_img_is_public: rawBusiness.business_profile_img_is_public === "1" || rawBusiness.business_profile_img_is_public === 1,
          business_cc_fee_payer: profileCcFeePayer,
          business_services: buildBusinessServicesList(rawBusiness, result.services, profileCcFeePayer),
          business_updated_at: rawBusiness.business_updated_at ?? rawBusiness.updated_at,
        };

        setBusiness(businessWithRatings);
        const miniForChat = buildBusinessMiniCardBusiness(businessWithRatings);
        if (miniForChat && business_uid) {
          setViewedProfileCache(String(business_uid).trim(), "business", miniForChat);
        }

        const businessUsersData = result.business_users ?? rawBusiness.business_users;
        if (businessUsersData && Array.isArray(businessUsersData)) {
          setBusinessUsers(businessUsersData);
        } else {
          setBusinessUsers([]);
        }

        // Determine ownership immediately (so we can gate follow-up endpoints deterministically)
        let owner = false;
        try {
          owner = await resolveIsOwnerForBusiness(businessUsersData);
        } catch (e) {
          console.warn("BusinessProfileScreen - could not resolve ownership inline:", e);
        }
        setIsOwner(owner);

        let canViewViewers = false;
        try {
          canViewViewers = await resolveCanViewBusinessViewers(businessUsersData);
        } catch (e) {
          console.warn("BusinessProfileScreen - could not resolve viewer access:", e);
        }
        setCanViewBusinessViewers(canViewViewers);

        if (canViewViewers) {
          try {
            const viewersResponse = await fetch(`${PROFILE_VIEWS_ENDPOINT}/${business_uid}`);
            if (viewersResponse.ok) {
              const d = await viewersResponse.json();
              setBusinessViewers(d.viewers || []);
            }
          } catch (e) {
            console.warn("BusinessProfileScreen - could not load business viewers:", e);
          }
        }

        if (!owner) {
          // Non-owners: check claim status (if logged in)
          try {
            const profileId = await AsyncStorage.getItem("profile_uid");
            if (profileId) {
              const res = await fetch(`${BUSINESS_CLAIM_ENDPOINT}?profile_uid=${profileId}&business_uid=${business_uid}`);
              const data = await res.json();
              const claims = data?.result ?? [];
              const pending = claims.find((c) => (c.claim_status || c.status || "").toLowerCase() === "pending");
              if (pending) {
                setClaimStatus("pending");
                setClaimSubmittedAt(pending.claim_created_at ? new Date(pending.claim_created_at) : new Date());
              } else {
                const approved = claims.find((c) => (c.claim_status || c.status || "").toLowerCase() === "approved");
                if (approved) setClaimStatus("approved");
              }
            }
          } catch (e) {
            console.warn("BusinessProfileScreen - could not check existing claim:", e);
          }

          // Non-owners: record profile view if viewer is not one of the owners
          try {
            const viewerProfileId = await AsyncStorage.getItem("profile_uid");
            const viewerUserId = await AsyncStorage.getItem("user_uid");
            if (viewerProfileId || viewerUserId) {
              const list = Array.isArray(businessUsersData) ? businessUsersData : [];
              const viewerIsOwner = list.some((bu) => businessUserHasRealOwnership(bu) && businessUserMatchesViewer(bu, viewerUserId, viewerProfileId));
              if (!viewerIsOwner) {
                const viewPayload = {
                  profile_view_profile_id: business_uid,
                  profile_view_viewer_id: viewerProfileId,
                };
                fetch(PROFILE_VIEWS_ENDPOINT, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(viewPayload),
                }).catch((e) => console.warn("BusinessProfileScreen - failed to record view:", e));
              }
            }
          } catch (e) {
            console.warn("BusinessProfileScreen - error recording profile view:", e);
          }
        }
      } catch (err) {
        console.error("Error fetching business data:", err);
      } finally {
        setLoading(false);
        if (businessInfoFetchRef.current?.uid === business_uid) {
          businessInfoFetchRef.current = null;
        }
      }
    })();

    businessInfoFetchRef.current = { uid: business_uid, promise: fetchPromise };
    return fetchPromise;
  };

  useEffect(() => {
    const checkBusinessOwnership = async () => {
      try {
        if (!business) {
          setIsOwner(false);
          setCanViewBusinessViewers(false);
          return;
        }
        const owner = await resolveIsOwnerForBusiness(businessUsers);
        setIsOwner(!!owner);
        const canViewViewers = await resolveCanViewBusinessViewers(businessUsers);
        setCanViewBusinessViewers(canViewViewers);
      } catch (error) {
        console.error("Error checking business ownership:", error);
        setIsOwner(false);
        setCanViewBusinessViewers(false);
      }
    };

    if (business) {
      checkBusinessOwnership();
    }
  }, [business_uid, business, businessUsers]);

  const serviceUidsKey = useMemo(() => {
    const list = business?.business_services;
    if (!Array.isArray(list)) return "";
    return list
      .map((s) => getServiceUid(s))
      .filter(Boolean)
      .join("|");
  }, [business?.business_services]);

  // Product cards read bs_choice_groups; options are stored via business_service_options API.
  useEffect(() => {
    if (!serviceUidsKey || !Array.isArray(business?.business_services)) return;

    let cancelled = false;
    Promise.all(
      business.business_services.map((service, index) => {
        const uid = getServiceUid(service);
        if (!uid) return Promise.resolve(null);
        if (Array.isArray(service.bs_choice_groups) && service.bs_choice_groups.length > 0) {
          return Promise.resolve(null);
        }
        return fetchServiceChoiceGroups(API_BASE_URL, uid).then((groups) => ({ index, groups }));
      }),
    ).then((results) => {
      if (cancelled) return;
      setBusiness((prev) => {
        if (!prev || !Array.isArray(prev.business_services)) return prev;
        let changed = false;
        const nextServices = [...prev.business_services];
        results.forEach((r) => {
          if (!r || !r.groups.length) return;
          if (Array.isArray(nextServices[r.index]?.bs_choice_groups) && nextServices[r.index].bs_choice_groups.length > 0) return;
          nextServices[r.index] = { ...nextServices[r.index], bs_choice_groups: r.groups };
          changed = true;
        });
        return changed ? { ...prev, business_services: nextServices } : prev;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [serviceUidsKey]);

  // Use useFocusEffect like ProfileScreen
  useFocusEffect(
    React.useCallback(() => {
      console.log("BusinessProfileScreen - useFocusEffect triggered, reloading business data");
      fetchBusinessInfo();
    }, [business_uid]),
  );

  useFocusEffect(
    React.useCallback(() => {
      (async () => {
        try {
          const nd = await AsyncStorage.getItem(SETTINGS_NETWORK_DEBUG_MODE_KEY);
          if (nd !== null) setSettingsDebugModeEnabled(JSON.parse(nd) === true);
          else setSettingsDebugModeEnabled(false);
        } catch {
          setSettingsDebugModeEnabled(false);
        }
      })();
    }, []),
  );

  const businessModerationItem = useMemo(() => (business ? buildBusinessModerationItem(business) : null), [business]);
  const businessVisibilityBlocked = !!(businessModerationItem && isBusinessVisibilityBlocked(businessModerationItem));

  // Admin viewers can still see moderated businesses (banner instead of a hard block).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const userUid = ((await AsyncStorage.getItem("user_uid")) || "").trim();
        if (!userUid) {
          if (!cancelled) setIsAdminViewer(false);
          return;
        }
        const response = await fetch(`${USER_INFO_ENDPOINT}/${encodeURIComponent(userUid)}`);
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (!cancelled) setIsAdminViewer(false);
          return;
        }
        const row = Array.isArray(result?.result) ? result.result[0] : (result?.result ?? result?.data ?? result);
        if (await enforceTempPasswordGraceFromUserRow(row)) return;
        if (!cancelled) setIsAdminViewer(row?.user_role === "ADMIN");
      } catch (_) {
        if (!cancelled) setIsAdminViewer(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Owner must see the restriction screen when this business was taken down / is pending review / was acknowledged.
  useEffect(() => {
    if (loading || !isOwner || !businessModerationItem || !isBusinessOwnerRestricted(businessModerationItem)) return;
    navigation.replace("BusinessModeration", {
      moderationItem: businessModerationItem,
      businessUid: business_uid,
      businessName: business?.business_name || "",
    });
  }, [loading, isOwner, businessModerationItem, business_uid, business?.business_name, navigation]);

  const miniCardBusiness = useMemo(() => (business ? buildBusinessMiniCardBusiness(business, business_uid) : null), [business, business_uid]);
  const shortBioBelowCard = useMemo(() => {
    if (!business?.shortBioIsPublic || !isSafeForConditional(business.business_short_bio)) return "";
    const text = sanitizeText(business.business_short_bio);
    return text && text.trim() !== "" ? text : "";
  }, [business]);
  const hasSocialLinks = useMemo(() => {
    if (!business) return false;
    return !!(business.facebook || business.instagram || business.linkedin || business.youtube || isSafeForConditional(business.business_website));
  }, [business]);

  const modalSelectedChoiceItems = useMemo(() => buildSelectedChoiceItems(serviceOptions, selectedChoices), [serviceOptions, selectedChoices]);

  const modalUnitPrice = useMemo(() => {
    if (!selectedService) return 0;
    return parsePrice(selectedService.bs_cost) + sumChoiceExtraCost(modalSelectedChoiceItems);
  }, [selectedService, modalSelectedChoiceItems]);

  const handleProductPress = (service) => {
    // Block sold-out items from being added to cart
    const unlimited = service.bs_qty_unlimited === 1 || service.bs_qty_unlimited === "1" || service.bs_qty_unlimited === true;
    if (!unlimited) {
      const raw =
        service.bs_quantity != null && String(service.bs_quantity).trim() !== ""
          ? String(service.bs_quantity).trim()
          : service.bs_available_quantity != null && String(service.bs_available_quantity).trim() !== ""
            ? String(service.bs_available_quantity).trim()
            : null;
      if (raw && raw.toLowerCase() !== "unlimited") {
        const num = parseInt(raw, 10);
        if (!isNaN(num) && num === 0) {
          Alert.alert("Sold Out", "This item is no longer available.");
          return;
        }
      }
    }

    setSelectedService(service);
    setQuantity(1);
    setSelectedChoices({});
    setSpecialInstructions("");
    setServiceOptions([]);
    console.log("🛒 handleProductPress - service.bs_uid:", service.bs_uid);
    console.log("🛒 handleProductPress - full service:", JSON.stringify(service, null, 2));
    // Fetch choice groups for this service
    const serviceUid = getServiceUid(service);
    if (serviceUid) {
      setServiceOptionsLoading(true);
      fetch(`${API_BASE_URL}/api/business_service_options/${encodeURIComponent(serviceUid)}`)
        .then((res) => res.json())
        .then((data) => {
          console.log("🛒 Options response data:", JSON.stringify(data, null, 2));
          setServiceOptions(parseServiceOptionsResponse(data));
        })
        .catch((e) => console.warn("Failed to load service options:", e))
        .finally(() => setServiceOptionsLoading(false));
    } else {
      console.warn("🛒 handleProductPress — missing bs_uid; cannot load options");
    }
    setBountySort("connection");
    setBountySearch("");

    const eligible = mergeBountyEligibleReviews(allReviews, userReview);
    if (selectedBountyRecipient && isBountyReviewDisabled(selectedBountyRecipient, eligible, currentUserProfileId)) {
      setSelectedBountyRecipient(null);
    } else if (!selectedBountyRecipient) {
      const defaultRecipient = getDefaultBountyRecipient(eligible, currentUserProfileId);
      if (defaultRecipient) {
        setSelectedBountyRecipient(defaultRecipient);
      }
    }

    setQuantityModalVisible(true);
  };

  const handleQuantityConfirm = async () => {
    const stock = selectedService?.bs_quantity;
    const isLimited = stock != null && String(stock).toLowerCase() !== "unlimited" && selectedService?.bs_qty_unlimited !== 1 && selectedService?.bs_qty_unlimited !== "1";
    if (isLimited) {
      const max = parseInt(stock, 10);
      if (!isNaN(max) && max === 0) {
        Alert.alert("Out of Stock", "This item is no longer available.");
        setQuantityModalVisible(false);
        return;
      }
      if (!isNaN(max) && quantity > max) {
        Alert.alert("Stock limit", `Only ${max} available for this item.`);
        return;
      }
    }
    const bountyEligible = mergeBountyEligibleReviews(allReviews, userReview);
    if (bountyPickerRequiresSelection(bountyEligible, currentUserProfileId, selectedBountyRecipient)) {
      Alert.alert("Select a Reviewer", "Please select who referred you before adding to cart.");
      return;
    }

    const bountyRecommenderProfileId = resolveBountyRecommenderProfileId({
      selectedBountyRecipient,
      currentUserProfileId,
      eligibleReviews: bountyEligible,
    });
    try {
      const ccPayer = businessCcFeePayerFromSource(business);

      const selectedChoiceItems = buildSelectedChoiceItems(serviceOptions, selectedChoices);
      const choicesExtraCost = sumChoiceExtraCost(selectedChoiceItems);
      const unitPrice = parsePrice(selectedService.bs_cost) + choicesExtraCost;

      const selectedChoiceLabels = {};
      selectedChoiceItems.forEach((choiceItem) => {
        const existing = selectedChoiceLabels[choiceItem.groupTitle];
        selectedChoiceLabels[choiceItem.groupTitle] = existing ? `${existing}, ${choiceItem.label}` : choiceItem.label;
      });

      const serviceWithQuantity = {
        ...selectedService,
        quantity: quantity,
        unitPrice,
        bs_cost_with_extras: unitPrice,
        choicesExtraCost,
        selectedChoiceLabels,
        selectedChoiceItems,
        selectedChoices: { ...selectedChoices },
        specialInstructions: (specialInstructions || "").trim(),
        totalPrice: (unitPrice * quantity).toFixed(2),
        bounty_recommender_profile_id: bountyRecommenderProfileId,
        business_uid: business_uid,
        business_name: sanitizeText(business?.business_name || "") || "",
        business_cc_fee_payer: ccPayer,
        ...businessCartPersistedFields(selectedService, business),
      };

      const choicesKey = JSON.stringify(selectedChoices);
      const existingItemIndex = cartItems.findIndex((item) => item.bs_uid === selectedService.bs_uid && JSON.stringify(item.selectedChoices || {}) === choicesKey);

      let newCartItems;
      if (existingItemIndex !== -1) {
        newCartItems = [...cartItems];
        const existingItem = newCartItems[existingItemIndex];
        const newQuantity = (existingItem.quantity || 1) + quantity;
        const existingUnitPrice = parsePrice(existingItem.unitPrice ?? existingItem.bs_cost_with_extras ?? existingItem.bs_cost);
        newCartItems[existingItemIndex] = {
          ...existingItem,
          quantity: newQuantity,
          totalPrice: (existingUnitPrice * newQuantity).toFixed(2),
          business_cc_fee_payer: ccPayer,
        };
      } else {
        newCartItems = [...cartItems, serviceWithQuantity];
      }

      if (bountyRecommenderProfileId) {
        newCartItems = newCartItems.map((item) => {
          if (item.business_uid === business_uid || item.bs_business_id === business_uid) {
            return { ...item, bounty_recommender_profile_id: bountyRecommenderProfileId };
          }
          return item;
        });
      }

      setCartItems(newCartItems);

      await AsyncStorage.setItem(
        `cart_${business_uid}`,
        JSON.stringify({
          items: newCartItems,
          bounty_recipient: selectedBountyRecipient || null,
        }),
      );
      await refreshCartFromStorage();

      setQuantityModalVisible(false);
    } catch (error) {
      console.error("Error adding item to cart:", error);
      Alert.alert("Error", "Failed to add item to cart");
    }
  };

  const handleSubmitReply = async (rating_uid) => {
    if (!replyText.trim()) return;
    setSubmittingReply(true);
    try {
      const formData = new FormData();
      formData.append("rating_uid", rating_uid);
      formData.append("ratings_response", replyText.trim());
      formData.append("responding_profile_uid", currentUserProfileId); // <-- add this

      const response = await fetch(RATINGS_ENDPOINT, {
        method: "PUT",
        body: formData,
      });

      if (response.ok) {
        setBusiness((prev) => ({
          ...prev,
          ratings: (prev.ratings || []).map((r) => (r.rating_uid === rating_uid ? { ...r, ratings_response: replyText.trim() } : r)),
        }));
        setAllReviews((prev) => prev.map((r) => (r.rating_uid === rating_uid ? { ...r, ratings_response: replyText.trim() } : r)));
        setReplyingTo(null);
        setReplyText("");
      } else {
        Alert.alert("Error", "Failed to save reply. Please try again.");
      }
    } catch (e) {
      Alert.alert("Error", "Network error. Please check your connection.");
    } finally {
      setSubmittingReply(false);
    }
  };

  const handleViewCart = async () => {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const cartKeys = keys.filter((key) => key.startsWith("cart_"));
      const allCartData = await AsyncStorage.multiGet(cartKeys);

      let allItems = [];
      allCartData.forEach(([key, value]) => {
        if (value) {
          const parsed = JSON.parse(value);
          const items = parsed.items || [];
          allItems = [...allItems, ...items];
        }
      });

      navigation.navigate("ShoppingCart", {
        cartItems: allItems,
        businessName: "My Cart",
        business_uid: business_uid,
        recommender_profile_id: currentUserProfileId,
        returnTo: "BusinessProfile",
        ...(searchState ? { searchState } : {}),
      });
    } catch (error) {
      console.error("Error loading all cart items:", error);
      navigation.navigate("ShoppingCart", {
        cartItems,
        businessName: business.business_name,
        business_uid: business_uid,
        recommender_profile_id: currentUserProfileId,
        returnTo: "BusinessProfile",
        ...(searchState ? { searchState } : {}),
      });
    }
  };

  const handlePickDocument = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/jpeg", "image/png"],
        copyToCacheDirectory: true,
        multiple: true,
      });

      if (result.canceled) return;

      const picked = result.assets.map((asset) => ({
        name: asset.name,
        size: asset.size ? (asset.size > 1024 * 1024 ? `${(asset.size / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(asset.size / 1024)} KB`) : "Unknown size",
        uri: asset.uri,
        mimeType: asset.mimeType,
        _file: asset.file || null, // web only — raw File object from the browser
      }));

      setClaimFiles((prev) => [...prev, ...picked]);
    } catch (e) {
      Alert.alert("Error", "Could not open file picker. Please try again.");
    }
  };

  const handleRemoveFile = (index) => {
    setClaimFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleClaimSubmit = async () => {
    if (claimFiles.length === 0) {
      Alert.alert("Documents required", "Please upload at least one verification document.");
      return;
    }

    setClaimSubmitting(true);
    try {
      const profileId = await AsyncStorage.getItem("profile_uid");
      if (!profileId) {
        Alert.alert("Error", "No profile found. Please log in again.");
        return;
      }

      const formData = new FormData();
      formData.append("profile_uid", profileId);
      formData.append("business_uid", business_uid);
      formData.append("claim_role", claimRole);
      formData.append("claim_note", claimNote);

      claimFiles.forEach((file, index) => {
        if (Platform.OS === "web") {
          // On web, expo-document-picker gives us a blob URI — fetch it and append as a Blob
          formData.append(`document_${index}`, file._file || file, file.name);
        } else {
          // On native, append as RN file object
          formData.append(`document_${index}`, {
            uri: file.uri,
            name: file.name,
            type: file.mimeType || "application/octet-stream",
          });
        }
      });

      const response = await fetch(BUSINESS_CLAIM_ENDPOINT, {
        method: "POST",
        // headers: { "Content-Type": "multipart/form-data" },
        body: formData,
      });

      const result = await response.json();

      if (result.code === 200) {
        setClaimStatus("pending");
        setClaimSubmittedAt(new Date());
        setClaimModalVisible(false);
        setClaimStep(1);
        Alert.alert("Submitted", "Your claim has been submitted for admin review.");
      } else if (result.code === 409) {
        Alert.alert("Already Submitted", "You have already submitted a claim for this business.");
        setClaimModalVisible(false);
      } else {
        Alert.alert("Error", result.message || "Submission failed. Please try again.");
      }
    } catch (e) {
      console.error("Claim submit error:", e);
      Alert.alert("Error", "Network error. Please check your connection.");
    } finally {
      setClaimSubmitting(false);
    }
  };

  const renderStars = (rating) => {
    return (
      <View style={{ flexDirection: "row" }}>
        {Array.from({ length: 5 }).map((_, i) => (
          <View key={i} style={[styles.starCircle, i < rating && styles.starCircleFilled]} />
        ))}
      </View>
    );
  };

  const renderField = (label, value, isPublic) => {
    if (isPublic && value && value.trim() !== "") {
      return (
        <View style={styles.fieldContainer}>
          <Text style={[styles.label, darkMode && styles.darkLabel]}>{label}:</Text>
          <Text style={[styles.inputText, darkMode && styles.darkInputText]}>{sanitizeText(value)}</Text>
        </View>
      );
    }
    return null;
  };

  if (loading) {
    return (
      <View style={[styles.pageContainer, darkMode && styles.darkPageContainer, { flex: 1, justifyContent: "center", alignItems: "center" }]}>
        <ActivityIndicator size='large' color={darkMode ? "#ffffff" : "#007BFF"} style={{ marginTop: 50 }} />
      </View>
    );
  }

  if (!business) {
    return (
      <View style={[styles.pageContainer, darkMode && styles.darkPageContainer, { flex: 1, justifyContent: "center", alignItems: "center" }]}>
        <Text style={[styles.errorText, darkMode && styles.darkErrorText]}>Failed to load business data.</Text>
      </View>
    );
  }

  // Owner: hold on a spinner while the redirect effect above navigates to BusinessModeration.
  if (isOwner && businessModerationItem && isBusinessOwnerRestricted(businessModerationItem)) {
    return (
      <View style={[styles.pageContainer, darkMode && styles.darkPageContainer, { flex: 1, justifyContent: "center", alignItems: "center" }]}>
        <ActivityIndicator size='large' color={darkMode ? "#ffffff" : "#007BFF"} />
      </View>
    );
  }

  // Non-owners/non-admins must not see a taken down, pending review, or acknowledged business.
  if (!isOwner && businessVisibilityBlocked && !isAdminViewer) {
    return (
      <View style={[styles.pageContainer, darkMode && styles.darkPageContainer]}>
        <SmartLinksBrandHeader screen='business' pageTitle='Business Profile' onBackPress={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate("Search"))} />
        <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 24 }}>
          <Ionicons name='eye-off-outline' size={48} color={darkMode ? "#aaa" : "#888"} style={{ marginBottom: 16 }} />
          <Text style={[styles.errorText, darkMode && styles.darkErrorText, { textAlign: "center", marginBottom: 8 }]}>This business is unavailable.</Text>
          <Text style={{ color: darkMode ? "#bbb" : "#666", textAlign: "center", fontSize: 14, lineHeight: 20 }}>
            This business has been taken down, is under review, or was acknowledged as removed and cannot be viewed right now.
          </Text>
        </View>
        <BottomNavBar navigation={navigation} />
      </View>
    );
  }

  const hasBusinessOwner = businessHasRealOwner(businessUsers);

  return (
    <View style={[styles.pageContainer, darkMode && styles.darkPageContainer]} key={Platform.OS === "web" ? `viewport-${viewportWidth}` : undefined}>
      <SmartLinksBrandHeader
        screen='business'
        pageTitle='Business Profile'
        onBackPress={() => {
          if (returnTo === "Chat") {
            if (navigation.canGoBack()) {
              navigation.goBack();
              return;
            }
            if (route.params?.chatParams) {
              navigation.navigate("Chat", route.params.chatParams);
              return;
            }
          }
          if (returnTo === "Account") {
            navigation.navigate("Account");
            return;
          }
          if (returnTo === "Search" && searchState) {
            navigation.navigate("Search", { restoreState: true, searchState });
          } else {
            navigation.goBack();
          }
        }}
        onTitlePress={() => setShowFeedbackPopup(true)}
        rightButton={
          isOwner ? (
            <TouchableOpacity
              style={styles.editButton}
              onPress={async () => {
                let businessForEdit = business;
                try {
                  const userUid = await AsyncStorage.getItem("user_uid");
                  const profileUid = await AsyncStorage.getItem("profile_uid");
                  const mine = (businessUsers || []).find((u) => businessUserMatchesViewer(u, userUid, profileUid));
                  const membershipRole = getBusinessMembershipRole(mine);
                  // Prefer membership role from business_users (set during Business Setup).
                  if (membershipRole) {
                    businessForEdit = { ...business, business_role: membershipRole };
                  }
                } catch (e) {
                  console.warn("BusinessProfileScreen - could not resolve membership role for edit:", e);
                }
                navigation.navigate("EditBusinessProfile", {
                  business: businessForEdit,
                  business_uid: business_uid,
                  business_users: businessUsers,
                });
              }}
            >
              <Image source={require("../assets/Edit.png")} style={[styles.editIcon, darkMode && styles.darkEditIcon]} tintColor={darkMode ? "#fff" : "#fff"} />
            </TouchableOpacity>
          ) : null
        }
      />

      <SafeAreaView style={[styles.safeArea, darkMode && styles.darkSafeArea]}>
        <ScrollView
          style={[styles.scrollContainer, darkMode && styles.darkScrollContainer]}
          contentContainerStyle={[
            styles.content,
            Platform.OS === "web" && {
              width: "100%",
              maxWidth: "100%",
            },
          ]}
          {...(Platform.OS === "web" && {
            style: [styles.scrollContainer, darkMode && styles.darkScrollContainer, { zIndex: 1 }],
          })}
        >
          {!isOwner && isAdminViewer && businessVisibilityBlocked ? (
            <View
              style={{
                backgroundColor: darkMode ? "#3a2a2a" : "#FFF5F5",
                borderColor: darkMode ? "#664444" : "#F5C6C6",
                borderWidth: 1,
                borderRadius: 8,
                padding: 12,
                marginBottom: 14,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "700", color: darkMode ? "#ff8a80" : "#B71C1C", marginBottom: 4 }}>Admin view · {getBusinessModerationStatusLabel(businessModerationItem)}</Text>
              <Text style={{ fontSize: 12, lineHeight: 17, color: darkMode ? "#ccc" : "#555" }}>This business is hidden from other users (taken down, pending review, or acknowledged).</Text>
            </View>
          ) : null}

          {/* Business MiniCard — same presentation as Edit Business Profile */}
          {miniCardBusiness ? (
            <View style={[styles.previewSection, darkMode && styles.darkPreviewSection]}>
              <View style={[styles.previewCard, darkMode && styles.darkPreviewCard]}>
                <MiniCard business={miniCardBusiness} />
              </View>
              {shortBioBelowCard ? <Text style={[styles.shortBioBelowCard, darkMode && styles.darkShortBioBelowCard]}>{shortBioBelowCard}</Text> : null}
              {hasSocialLinks ? (
                <View style={styles.socialLinksBelowCard}>
                  {isSafeForConditional(business.business_website) ? (
                    <TouchableOpacity onPress={() => Linking.openURL(normalizeWebsiteUrl(business.business_website))}>
                      <Text style={[styles.socialLinkBelowCard, darkMode && styles.darkSocialLinkBelowCard]}>
                        🌐 Website: {resolveWebsiteLinkLabel(business.business_website, business.bl_short_name)}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {isSafeForConditional(business.facebook) ? (
                    <TouchableOpacity onPress={() => Linking.openURL(business.facebook.startsWith("http") ? business.facebook : `https://${business.facebook}`)}>
                      <Text style={[styles.socialLinkBelowCard, darkMode && styles.darkSocialLinkBelowCard]}>📘 Facebook: {sanitizeText(business.facebook)}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {isSafeForConditional(business.instagram) ? (
                    <TouchableOpacity onPress={() => Linking.openURL(business.instagram.startsWith("http") ? business.instagram : `https://${business.instagram}`)}>
                      <Text style={[styles.socialLinkBelowCard, darkMode && styles.darkSocialLinkBelowCard]}>📸 Instagram: {sanitizeText(business.instagram)}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {isSafeForConditional(business.linkedin) ? (
                    <TouchableOpacity onPress={() => Linking.openURL(business.linkedin.startsWith("http") ? business.linkedin : `https://${business.linkedin}`)}>
                      <Text style={[styles.socialLinkBelowCard, darkMode && styles.darkSocialLinkBelowCard]}>🔗 LinkedIn: {sanitizeText(business.linkedin)}</Text>
                    </TouchableOpacity>
                  ) : null}
                  {isSafeForConditional(business.youtube) ? (
                    <TouchableOpacity onPress={() => Linking.openURL(business.youtube.startsWith("http") ? business.youtube : `https://${business.youtube}`)}>
                      <Text style={[styles.socialLinkBelowCard, darkMode && styles.darkSocialLinkBelowCard]}>▶️ YouTube: {sanitizeText(business.youtube)}</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : null}
              {showBusinessIdDebug ? <Text style={[styles.profileId, darkMode && styles.darkProfileId]}>Business ID: {business_uid}</Text> : null}
            </View>
          ) : null}

          {/* Tagline Section */}
          {SHOW_BUSINESS_PROFILE_TAGLINE_SECTION && business.taglineIsPublic && isSafeForConditional(business.tagline) && (
            <View style={styles.fieldContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowTagline(!showTagline)}>
                <Text style={styles.sectionHeaderText}>TAGLINE</Text>
                <Ionicons name={showTagline ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showTagline && business.tagline && business.tagline.trim() !== "" && (
                <View style={[styles.inputContainer, darkMode && styles.darkInputContainer]}>
                  <Text style={[styles.inputText, darkMode && styles.darkInputText]}>{sanitizeText(business.tagline)}</Text>
                </View>
              )}
            </View>
          )}

          {/* Contact Information */}
          {SHOW_BUSINESS_PROFILE_CONTACT_SECTION && (
            <View style={styles.fieldContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowContact(!showContact)}>
                <Text style={styles.sectionHeaderText}>CONTACT INFORMATION</Text>
                <Ionicons name={showContact ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showContact && (
                <View style={[styles.inputContainer, darkMode && styles.darkInputContainer]}>
                  {renderField(
                    "Location",
                    (() => {
                      const parts = [
                        sanitizeText(business.business_location),
                        sanitizeText(business.business_address_line_1),
                        sanitizeText(business.business_city),
                        sanitizeText(business.business_state),
                        sanitizeText(business.business_zip_code),
                        sanitizeText(business.business_country),
                      ].filter((part) => part && part !== ".");
                      return parts.length > 0 ? parts.join(", ") : "N/A";
                    })(),
                    business.business_location_is_public === "1" || business.business_location_is_public === 1 || business.locationIsPublic === true,
                  )}
                  {business.phoneIsPublic && isSafeForConditional(business.business_phone_number) && (
                    <Text style={[styles.inputText, darkMode && styles.darkInputText]}>Phone: {sanitizeText(business.business_phone_number)}</Text>
                  )}
                  {business.emailIsPublic && isSafeForConditional(business.business_email_id) && (
                    <Text style={[styles.inputText, darkMode && styles.darkInputText]}>Email: {sanitizeText(business.business_email_id)}</Text>
                  )}
                  {isSafeForConditional(business.business_role || business.role || business.bu_role) && (
                    <Text style={[styles.inputText, darkMode && styles.darkInputText]}>Business Role: {sanitizeText(business.business_role || business.role || business.bu_role)}</Text>
                  )}
                  {/* {isSafeForConditional(business.ein_number) && (
                  <Text style={[styles.inputText, darkMode && styles.darkInputText]}>EIN Number: {sanitizeText(business.ein_number)}</Text>
                )} */}
                </View>
              )}
            </View>
          )}

          {/* Business Hours */}
          {isSafeForConditional(business.business_hours) && (
            <View style={styles.fieldContainer}>
              <Text style={[styles.label, darkMode && styles.darkLabel]}>Business Hours:</Text>
              <View style={[styles.inputContainer, darkMode && styles.darkInputContainer]}>
                <Text style={[styles.inputText, darkMode && styles.darkInputText]}>{sanitizeText(business.business_hours)}</Text>
              </View>
            </View>
          )}

          {/* Rating and Price Level */}
          {(business.google_rating || business.price_level) && (
            <View style={styles.fieldContainer}>
              <Text style={[styles.label, darkMode && styles.darkLabel]}>Rating & Pricing:</Text>
              <View style={[styles.inputContainer, darkMode && styles.darkInputContainer]}>
                {isSafeForConditional(business.google_rating) && <Text style={[styles.inputText, darkMode && styles.darkInputText]}>Google Rating: ⭐ {sanitizeText(business.google_rating)}</Text>}
                {business.price_level && <Text style={[styles.inputText, darkMode && styles.darkInputText]}>Price Level: {"$".repeat(parseInt(business.price_level) || 1)}</Text>}
              </View>
            </View>
          )}

          {/* Custom Tags — owners/editors only */}
          {isOwner && business.customTags && business.customTags.length > 0 && (
            <View style={styles.fieldContainer}>
              <Text style={[styles.label, darkMode && styles.darkLabel]}>Tags:</Text>
              <View style={styles.tagsContainer}>
                {business.customTags
                  .map((tag) => sanitizeText(tag))
                  .filter((tag) => tag && tag !== "." && tag.trim() !== "" && !tag.match(/^[\s.,;:!?\-_=+]*$/))
                  .map((tag, index) => {
                    if (!tag || tag === "." || tag.trim() === "") return null;
                    return (
                      <View key={index} style={[styles.tag, darkMode && styles.darkTag]}>
                        <Text style={[styles.tagText, darkMode && styles.darkTagText]}>{tag}</Text>
                      </View>
                    );
                  })
                  .filter(Boolean)}
              </View>
            </View>
          )}

          {/* Business Editors/Owners Section */}
          {(() => {
            const visibleBusinessUsers = businessUsers.filter(
              (u) =>
                businessUserHasRealOwnership(u) &&
                (u.bu_individual_business_is_public === 1 || u.bu_individual_business_is_public === "1" || u.bu_individual_business_is_public === true),
            );
            if (!isOwner || visibleBusinessUsers.length === 0) return null;
            console.log("businessUsers", businessUsers);
            return (
              <View style={styles.fieldContainer}>
                <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowEditors(!showEditors)}>
                  <Text style={styles.sectionHeaderText}>BUSINESS EDITORS & OWNERS</Text>
                  <Ionicons name={showEditors ? "chevron-up" : "chevron-down"} size={20} color='#000' />
                </TouchableOpacity>
                {showEditors &&
                  visibleBusinessUsers.map((businessUser, index) => {
                    const role = sanitizeText(businessUser.business_role, "N/A");
                    const profileImageUrl =
                      businessUser.profile_photo && String(businessUser.profile_photo).trim() !== ""
                        ? String(businessUser.profile_photo).trim()
                        : businessUser.profile_personal_image && String(businessUser.profile_personal_image).trim() !== ""
                          ? String(businessUser.profile_personal_image).trim()
                          : "";
                    const personalFlags = getPersonalDisplayFlags(businessUser);
                    const imageIsPublic =
                      businessUser.profile_photo_is_public === 1 ||
                      businessUser.profile_photo_is_public === "1" ||
                      personalFlags.imageIsPublic ||
                      businessUser.image_is_public === 1 ||
                      businessUser.image_is_public === "1";
                    const userForMiniCard = {
                      firstName: businessUser.first_name || "",
                      lastName: businessUser.last_name || "",
                      email: businessUser.user_email || "",
                      profileImage: profileImageUrl,
                      imageIsPublic: !!imageIsPublic,
                      emailIsPublic:
                        businessUser.user_email_is_public === 1 ||
                        businessUser.user_email_is_public === "1" ||
                        personalFlags.emailIsPublic ||
                        businessUser.email_is_public === 1,
                      phoneIsPublic:
                        businessUser.phone_is_public === 1 ||
                        businessUser.phone_is_public === "1" ||
                        personalFlags.phoneIsPublic,
                      phoneNumber: businessUser.phone || businessUser.profile_personal_phone_number || businessUser.phone_number || "",
                      phoneVerified:
                        businessUser.phone_verified === true ||
                        businessUser.phone_verified === 1 ||
                        businessUser.phoneVerified === true ||
                        businessUser.personal_info?.phone_verified === true ||
                        businessUser.personal_info?.phone_verified === 1,
                      tagLine: businessUser.profile_personal_tag_line || businessUser.tag_line || businessUser.tagline || "",
                      tagLineIsPublic: personalFlags.tagLineIsPublic || false,
                      city: businessUser.city || businessUser.profile_personal_city || "",
                      state: businessUser.state || businessUser.profile_personal_state || "",
                      locationIsPublic:
                        businessUser.location_is_public === 1 ||
                        businessUser.location_is_public === "1" ||
                        personalFlags.locationIsPublic ||
                        false,
                    };
                    const profileUid = businessUser.profile_id || businessUser.profile_uid || businessUser.profile_personal_uid;
                    return (
                      <View key={businessUser.business_user_id || index} style={[styles.businessUserCard, darkMode && styles.darkBusinessUserCard]}>
                        <TouchableOpacity
                          activeOpacity={0.7}
                          onPress={() => {
                            if (profileUid) {
                              navigation.navigate("Profile", { profile_uid: profileUid, returnTo: "BusinessProfile" });
                            }
                          }}
                        >
                          <MiniCard user={userForMiniCard} />
                          <Text style={[styles.businessUserRole, darkMode && styles.darkBusinessUserRole]}>Role: {role && role !== "." && role.trim() !== "" ? role : "N/A"}</Text>
                        </TouchableOpacity>
                      </View>
                    );
                  })}
              </View>
            );
          })()}

          {/* Who Viewed My Business — owners/editors only (listed in business_users) */}
          {canViewBusinessViewers && (
            <View style={styles.fieldContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowBusinessViewers(!showBusinessViewers)}>
                <Text style={styles.sectionHeaderText}>WHO VIEWED MY BUSINESS</Text>
                <Ionicons name={showBusinessViewers ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showBusinessViewers &&
                (businessViewers.length > 0 ? (
                  businessViewers.map((viewer, index) => {
                    const viewedLabel = getLatestProfileViewTimestamp(viewer.view_timestamp)
                      ? `Viewed: ${formatProfileViewedDate(viewer.view_timestamp) || "—"}`
                      : null;
                    return (
                    <TouchableOpacity
                      key={`viewer-${viewer.view_viewer_id || "anon"}-${index}`}
                      activeOpacity={0.7}
                      onPress={() => navigation.navigate("Profile", { profile_uid: viewer.view_viewer_id, returnTo: "BusinessProfile" })}
                      style={index > 0 ? { marginTop: 4 } : undefined}
                    >
                      <MicroCard
                        showRelationship
                        relationshipMeta={viewedLabel}
                        user={{
                          firstName: viewer.viewer_first_name || "",
                          lastName: viewer.viewer_last_name || "",
                          email: viewer.viewer_email || "",
                          phoneNumber: viewer.viewer_phone || "",
                          tagLine: viewer.viewer_tag_line || "",
                          city: viewer.viewer_city || "",
                          state: viewer.viewer_state || "",
                          profileImage: viewer.viewer_image || "",
                          emailIsPublic: viewer.viewer_email_is_public === 1 || viewer.viewer_email_is_public === "1",
                          phoneIsPublic: viewer.viewer_phone_is_public === 1 || viewer.viewer_phone_is_public === "1",
                          tagLineIsPublic: viewer.viewer_tag_line_is_public === 1 || viewer.viewer_tag_line_is_public === "1",
                          imageIsPublic: viewer.viewer_image_is_public === 1 || viewer.viewer_image_is_public === "1",
                          locationIsPublic: viewer.viewer_location_is_public === 1 || viewer.viewer_location_is_public === "1",
                          relationship: viewer.circle_relationship || viewer.viewer_relationship || viewer.relationship || null,
                        }}
                      />
                    </TouchableOpacity>
                    );
                  })
                ) : (
                  <Text style={{ fontStyle: "italic", color: "#666", padding: 12 }}>No business profile views yet</Text>
                ))}
            </View>
          )}

          {/* Review Business Button or User Review */}
          {!isOwner &&
            (userReview ? (
              <View style={[styles.userReviewContainer, darkMode && styles.darkUserReviewContainer]}>
                <Text style={[styles.userReviewTitle, darkMode && styles.darkUserReviewTitle]}>Your Review</Text>
                <View style={styles.userReviewRow}>
                  <Text style={[styles.userReviewLabel, darkMode && styles.darkUserReviewLabel]}>Rating:</Text>
                  <View style={styles.userReviewRatingContainer}>
                    {renderStars(userReview.rating_star)}
                    <Text style={[styles.userReviewValue, darkMode && styles.darkUserReviewValue, { marginLeft: 8 }]}>{userReview.rating_star} / 5</Text>
                  </View>
                </View>
                <View style={styles.userReviewRow}>
                  <Text style={[styles.userReviewLabel, darkMode && styles.darkUserReviewLabel]}>Comments:</Text>
                  <Text style={[styles.userReviewValue, darkMode && styles.darkUserReviewValue]}>{userReview.rating_description}</Text>
                </View>
                <ReviewImageStrip review={userReview} darkMode={darkMode} style={styles.userReviewImages} />
                <View style={styles.userReviewRow}>
                  <Text style={[styles.userReviewLabel, darkMode && styles.darkUserReviewLabel]}>Date:</Text>
                  <Text style={[styles.userReviewValue, darkMode && styles.darkUserReviewValue]}>{userReview.rating_receipt_date}</Text>
                </View>
                {userReview.rating_uid && (
                  <View style={styles.userReviewRow}>
                    <Text style={[styles.userReviewLabel, darkMode && styles.darkUserReviewLabel]}>Transaction ID:</Text>
                    <Text style={[styles.userReviewValue, darkMode && styles.darkUserReviewValue]}>{userReview.rating_uid}</Text>
                  </View>
                )}
                <TouchableOpacity
                  style={[styles.editReviewButton, darkMode && styles.darkEditReviewButton]}
                  onPress={() =>
                    navigation.navigate("ReviewBusiness", {
                      business_uid,
                      business_name: business.business_name,
                      reviewData: userReview,
                      rating_uid: userReview?.rating_uid,
                      isEdit: true,
                    })
                  }
                >
                  <Text style={styles.editReviewButtonText}>Edit Review</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={[styles.reviewButton, darkMode && styles.darkReviewButton]}
                onPress={() => navigation.navigate("ReviewBusiness", { business_uid, business_name: business.business_name })}
              >
                <Text style={styles.reviewButtonText}>Review Business</Text>
              </TouchableOpacity>
            ))}

          {/* Shown when arriving via a "Recommend to a Connection" chat link — confirms the
              recommender will automatically receive the bounty on any bounty-eligible purchase. */}
          {selectedBountyRecipient?.rating_profile_id === recommended_by_uid && recommended_by_uid && recommended_by_uid !== currentUserProfileId && (
            <View style={[styles.recommendedByBanner, darkMode && styles.recommendedByBannerDark]}>
              <Ionicons name='gift-outline' size={16} color='#34A853' style={{ marginRight: 8 }} />
              <Text style={[styles.recommendedByBannerText, darkMode && styles.recommendedByBannerTextDark]}>
                {recommended_by_name ? `Recommended by ${recommended_by_name}` : "Recommended by a connection"} — they'll earn the bounty if you buy something here.
              </Text>
            </View>
          )}

          {/* Chat with Business Button — visible to non-owners only */}
          {!isOwner && (
            <TouchableOpacity
              style={[styles.chatButton, darkMode && styles.chatButtonDark]}
              onPress={() =>
                navigation.navigate("Chat", {
                  other_uid: business_uid,
                  other_name: business?.business_name || "Business",
                  other_image: business?.business_profile_img || null,
                })
              }
              activeOpacity={0.8}
            >
              <Ionicons name='chatbubble-ellipses-outline' size={18} color='#fff' style={{ marginRight: 8 }} />
              <Text style={styles.chatButtonText}>Message Business</Text>
            </TouchableOpacity>
          )}

          {/* Recommend to a Connection Button — visible to non-owners only */}
          {!isOwner && (
            <TouchableOpacity
              style={[styles.chatButton, { backgroundColor: "#34A853", marginTop: 10 }]}
              onPress={() => setShowRecommendModal(true)}
              activeOpacity={0.85}
              accessibilityRole='button'
              accessibilityLabel='Recommend this business to a connection'
            >
              <Ionicons name='share-social-outline' size={18} color='#fff' style={{ marginRight: 8 }} />
              <Text style={styles.chatButtonText}>Recommend to a Connection</Text>
            </TouchableOpacity>
          )}

          {/* Report Business Button — visible to non-owners only */}
          {!isOwner && (
            <TouchableOpacity
              style={[styles.chatButton, { backgroundColor: "#B71C1C", marginTop: 10 }]}
              onPress={() => setShowFlagBusinessModal(true)}
              activeOpacity={0.85}
              accessibilityRole='button'
              accessibilityLabel='Report business'
            >
              <Ionicons name='flag-outline' size={17} color='#fff' style={{ marginRight: 8 }} />
              <Text style={styles.chatButtonText}>Report Business</Text>
            </TouchableOpacity>
          )}

          {!isOwner && claimStatus === null && !hasBusinessOwner && (
            <View style={{ marginTop: 16, marginBottom: 4 }}>
              <TouchableOpacity
                style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: "#4B2E83", paddingVertical: 14, borderRadius: 10 }}
                onPress={() => setClaimModalVisible(true)}
                activeOpacity={0.85}
              >
                <Ionicons name='shield-checkmark-outline' size={20} color='#fff' />
                <Text style={{ color: "#fff", fontSize: 15, fontWeight: "bold" }}>Claim This Business</Text>
              </TouchableOpacity>
              <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#666", textAlign: "center", marginTop: 6 }}>Are you the owner? Verify your identity to manage this listing.</Text>
            </View>
          )}

          {!isOwner && claimStatus === "pending" && (
            <View
              style={{ marginTop: 16, backgroundColor: "rgba(75,46,131,0.08)", borderWidth: 0.5, borderColor: "rgba(75,46,131,0.3)", borderRadius: 10, padding: 14, flexDirection: "row", gap: 10 }}
            >
              <Ionicons name='time-outline' size={22} color='#4B2E83' style={{ marginTop: 1 }} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: "bold", color: "#4B2E83", marginBottom: 4 }}>Claim under review</Text>
                <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#555", lineHeight: 18 }}>
                  Submitted on {claimSubmittedAt?.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}. Admin review takes 2–3 business days.
                </Text>
                <TouchableOpacity onPress={() => setClaimModalVisible(true)} style={{ marginTop: 10, flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Ionicons name='add-circle-outline' size={16} color='#4B2E83' />
                  <Text style={{ fontSize: 13, fontWeight: "bold", color: "#4B2E83" }}>Add more documents</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Claim Modal */}
          <Modal visible={claimModalVisible} transparent animationType='fade' onRequestClose={() => setClaimModalVisible(false)}>
            <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" }}>
              <View style={{ backgroundColor: darkMode ? "#1e1e1e" : "#fff", borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 16, paddingBottom: 32, maxHeight: "92%" }}>
                <View style={{ width: 36, height: 4, backgroundColor: "#ddd", borderRadius: 2, alignSelf: "center", marginTop: 12, marginBottom: 16 }} />

                <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps='handled'>
                  <Text style={{ fontSize: 18, fontWeight: "bold", color: darkMode ? "#fff" : "#000", marginBottom: 6 }}>Claim this business</Text>
                  <Text style={{ fontSize: 13, color: darkMode ? "#aaa" : "#666", lineHeight: 19, marginBottom: 20 }}>
                    Submit ownership documents for admin review. We'll verify and grant access within 2–3 business days.
                  </Text>

                  {/* Step indicator */}
                  <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 24 }}>
                    {["Your info", "Documents", "Review"].map((label, i) => {
                      const stepNum = i + 1;
                      const isDone = claimStep > stepNum;
                      const isActive = claimStep === stepNum;
                      return (
                        <React.Fragment key={label}>
                          <View style={{ alignItems: "center" }}>
                            <View
                              style={{
                                width: 28,
                                height: 28,
                                borderRadius: 14,
                                backgroundColor: isActive || isDone ? "#4B2E83" : "#eee",
                                borderWidth: 1.5,
                                borderColor: isActive || isDone ? "#4B2E83" : "#ccc",
                                alignItems: "center",
                                justifyContent: "center",
                                marginBottom: 4,
                              }}
                            >
                              {isDone ? <Ionicons name='checkmark' size={13} color='#fff' /> : <Text style={{ fontSize: 12, fontWeight: "bold", color: isActive ? "#fff" : "#999" }}>{stepNum}</Text>}
                            </View>
                            <Text style={{ fontSize: 10, color: isActive ? "#4B2E83" : darkMode ? "#aaa" : "#999", fontWeight: isActive ? "bold" : "normal" }}>{label}</Text>
                          </View>
                          {i < 2 && <View style={{ flex: 1, height: 1.5, backgroundColor: isDone ? "#4B2E83" : "#ddd", marginBottom: 18 }} />}
                        </React.Fragment>
                      );
                    })}
                  </View>

                  {/* Step 1 */}
                  {claimStep === 1 && (
                    <View>
                      <Text style={{ fontSize: 14, fontWeight: "bold", color: darkMode ? "#fff" : "#333", marginBottom: 10 }}>Your relationship to this business</Text>
                      {[
                        { key: "owner", label: "Owner" },
                        { key: "co_owner", label: "Co-owner" },
                        { key: "manager", label: "Authorized manager" },
                      ].map(({ key, label }) => (
                        <TouchableOpacity key={key} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 }} onPress={() => setClaimRole(key)}>
                          <Ionicons name={claimRole === key ? "radio-button-on" : "radio-button-off"} size={18} color='#4B2E83' />
                          <Text style={{ fontSize: 15, color: darkMode ? "#fff" : "#333" }}>{label}</Text>
                        </TouchableOpacity>
                      ))}
                      <Text style={{ fontSize: 14, fontWeight: "bold", color: darkMode ? "#fff" : "#333", marginTop: 16, marginBottom: 8 }}>Additional context (optional)</Text>
                      <TextInput
                        style={{
                          borderWidth: 0.5,
                          borderColor: darkMode ? "#555" : "#ccc",
                          borderRadius: 8,
                          padding: 10,
                          fontSize: 14,
                          color: darkMode ? "#fff" : "#333",
                          minHeight: 80,
                          textAlignVertical: "top",
                          backgroundColor: darkMode ? "#2a2a2a" : "#fafafa",
                        }}
                        value={claimNote}
                        onChangeText={setClaimNote}
                        placeholder='E.g. I opened this business in 2018...'
                        placeholderTextColor={darkMode ? "#888" : "#aaa"}
                        multiline
                        maxLength={500}
                      />
                      <Text style={{ fontSize: 11, color: darkMode ? "#aaa" : "#999", textAlign: "right", marginTop: 4 }}>{claimNote.length}/500</Text>
                    </View>
                  )}

                  {/* Step 2 */}
                  {claimStep === 2 && (
                    <View>
                      <Text style={{ fontSize: 14, fontWeight: "bold", color: darkMode ? "#fff" : "#333", marginBottom: 8 }}>Upload verification documents</Text>
                      <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#666", marginBottom: 8 }}>Accepted: Business license, Gov. ID, Tax filing, Articles of incorporation</Text>
                      <TouchableOpacity
                        style={{
                          borderWidth: 1.5,
                          borderStyle: "dashed",
                          borderColor: darkMode ? "#555" : "#ccc",
                          borderRadius: 10,
                          padding: 24,
                          alignItems: "center",
                          backgroundColor: darkMode ? "#2a2a2a" : "#fafafa",
                          marginBottom: 12,
                        }}
                        onPress={handlePickDocument}
                      >
                        <Ionicons name='cloud-upload-outline' size={36} color={darkMode ? "#aaa" : "#888"} />
                        <Text style={{ fontSize: 14, fontWeight: "bold", color: darkMode ? "#fff" : "#333", marginTop: 8, marginBottom: 4 }}>Tap to upload files</Text>
                        <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#999" }}>PDF, JPG, PNG · max 10 MB each</Text>
                      </TouchableOpacity>
                      {claimFiles.map((file, i) => (
                        <View
                          key={i}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 10,
                            backgroundColor: darkMode ? "#2d2d2d" : "#f5f5f5",
                            borderWidth: 0.5,
                            borderColor: darkMode ? "#444" : "#ddd",
                            borderRadius: 8,
                            padding: 10,
                            marginBottom: 8,
                          }}
                        >
                          <Ionicons name='document-text-outline' size={20} color='#4B2E83' />
                          <Text style={{ flex: 1, fontSize: 13, color: darkMode ? "#fff" : "#333" }} numberOfLines={1}>
                            {file.name}
                          </Text>
                          <Text style={{ fontSize: 11, color: darkMode ? "#aaa" : "#999" }}>{file.size}</Text>
                          <TouchableOpacity onPress={() => handleRemoveFile(i)}>
                            <Ionicons name='close-outline' size={20} color={darkMode ? "#aaa" : "#888"} />
                          </TouchableOpacity>
                        </View>
                      ))}
                      <View
                        style={{
                          flexDirection: "row",
                          gap: 8,
                          alignItems: "flex-start",
                          backgroundColor: "rgba(75,46,131,0.07)",
                          borderWidth: 0.5,
                          borderColor: "rgba(75,46,131,0.2)",
                          borderRadius: 8,
                          padding: 10,
                          marginTop: 4,
                        }}
                      >
                        <Ionicons name='information-circle-outline' size={16} color='#4B2E83' style={{ marginTop: 1 }} />
                        <Text style={{ flex: 1, fontSize: 12, color: darkMode ? "#aaa" : "#555", lineHeight: 18 }}>
                          Your documents are encrypted and only reviewed by admins. They will not be shared publicly.
                        </Text>
                      </View>
                    </View>
                  )}

                  {/* Step 3 */}
                  {claimStep === 3 && (
                    <View>
                      <Text style={{ fontSize: 14, fontWeight: "bold", color: darkMode ? "#fff" : "#333", marginBottom: 12 }}>Review your submission</Text>
                      <View style={{ backgroundColor: darkMode ? "#2d2d2d" : "#f5f5f5", borderRadius: 10, padding: 14, marginBottom: 12 }}>
                        {[
                          { k: "Role", v: claimRole === "owner" ? "Owner" : claimRole === "co_owner" ? "Co-owner" : "Authorized manager" },
                          { k: "Documents", v: `${claimFiles.length} file${claimFiles.length !== 1 ? "s" : ""}` },
                        ].map(({ k, v }, i) => (
                          <View key={k}>
                            {i > 0 && <View style={{ height: 0.5, backgroundColor: darkMode ? "#444" : "#ddd", marginVertical: 8 }} />}
                            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                              <Text style={{ fontSize: 13, color: darkMode ? "#aaa" : "#666" }}>{k}</Text>
                              <Text style={{ fontSize: 13, fontWeight: "bold", color: darkMode ? "#fff" : "#333" }}>{v}</Text>
                            </View>
                          </View>
                        ))}
                      </View>
                      {claimFiles.map((file, i) => (
                        <View
                          key={i}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 10,
                            backgroundColor: darkMode ? "#2d2d2d" : "#f5f5f5",
                            borderWidth: 0.5,
                            borderColor: darkMode ? "#444" : "#ddd",
                            borderRadius: 8,
                            padding: 10,
                            marginBottom: 8,
                          }}
                        >
                          <Ionicons name='document-text-outline' size={20} color='#4B2E83' />
                          <Text style={{ flex: 1, fontSize: 13, color: darkMode ? "#fff" : "#333" }} numberOfLines={1}>
                            {file.name}
                          </Text>
                          <Text style={{ fontSize: 11, color: darkMode ? "#aaa" : "#999" }}>{file.size}</Text>
                        </View>
                      ))}
                      <View
                        style={{
                          flexDirection: "row",
                          gap: 8,
                          alignItems: "flex-start",
                          backgroundColor: "rgba(75,46,131,0.07)",
                          borderWidth: 0.5,
                          borderColor: "rgba(75,46,131,0.2)",
                          borderRadius: 8,
                          padding: 10,
                          marginTop: 4,
                        }}
                      >
                        <Ionicons name='time-outline' size={16} color='#4B2E83' style={{ marginTop: 1 }} />
                        <Text style={{ flex: 1, fontSize: 12, color: darkMode ? "#aaa" : "#555", lineHeight: 18 }}>
                          Once submitted, you'll be notified when review is complete (2–3 business days).
                        </Text>
                      </View>
                    </View>
                  )}

                  {/* Nav buttons */}
                  <View style={{ flexDirection: "row", gap: 10, marginTop: 20 }}>
                    <TouchableOpacity
                      style={{ flex: 1, paddingVertical: 13, borderRadius: 10, borderWidth: 0.5, borderColor: darkMode ? "#555" : "#ccc", alignItems: "center" }}
                      onPress={() => (claimStep === 1 ? setClaimModalVisible(false) : setClaimStep((s) => s - 1))}
                      disabled={claimSubmitting}
                    >
                      <Text style={{ fontSize: 14, fontWeight: "bold", color: darkMode ? "#fff" : "#333" }}>{claimStep === 1 ? "Cancel" : "Back"}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={{ flex: 2, paddingVertical: 13, borderRadius: 10, backgroundColor: "#4B2E83", alignItems: "center", opacity: claimSubmitting ? 0.6 : 1 }}
                      onPress={() => (claimStep < 3 ? setClaimStep((s) => s + 1) : handleClaimSubmit())}
                      disabled={claimSubmitting}
                    >
                      {claimSubmitting ? (
                        <ActivityIndicator color='#fff' size='small' />
                      ) : (
                        <Text style={{ fontSize: 14, fontWeight: "bold", color: "#fff" }}>{claimStep < 3 ? "Next →" : "Submit for Review"}</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </ScrollView>
              </View>
            </View>
          </Modal>

          {/* All Reviews Section */}
          {allReviews.length > 0 && (
            <View style={styles.fieldContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowReviews(!showReviews)}>
                <Text style={styles.sectionHeaderText}>REVIEWS ({allReviews.length})</Text>
                <Ionicons name={showReviews ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>

              {showReviews &&
                allReviews.map((review, index) => (
                  <View key={review.rating_uid || index}>
                    {/* Review Card — tappable to go to ReviewDetail */}
                    <TouchableOpacity
                      style={[styles.reviewCard, darkMode && styles.darkReviewCard, index > 0 && { marginTop: 10 }]}
                      onPress={() =>
                        navigation.navigate("Profile", {
                          profile_uid: review.rating_profile_id,
                        })
                      }
                      activeOpacity={0.7}
                    >
                      <View style={styles.reviewCardHeader}>
                        <View style={styles.reviewProfileInfo}>
                          {review.profile_personal_image ? (
                            <Image
                              source={{ uri: review.profile_personal_image }}
                              style={[styles.reviewProfileAvatar, darkMode && styles.darkReviewProfileAvatar]}
                              defaultSource={require("../assets/profile.png")}
                            />
                          ) : (
                            <View style={[styles.reviewProfileAvatar, darkMode && styles.darkReviewProfileAvatar]}>
                              <Text style={[styles.reviewProfileInitial, darkMode && styles.darkReviewProfileInitial]}>{(review.profile_personal_first_name?.charAt(0) || "U").toUpperCase()}</Text>
                            </View>
                          )}
                          <View style={styles.reviewProfileDetails}>
                            <Text style={[styles.reviewProfileName, darkMode && styles.darkReviewProfileName]}>
                              {[review.profile_personal_first_name, review.profile_personal_last_name].filter(Boolean).join(" ") || `User ${review.rating_profile_id}`}
                            </Text>
                            <Text style={[styles.reviewDate, darkMode && styles.darkReviewDate]}>{review.rating_receipt_date}</Text>
                          </View>
                        </View>
                        <View style={styles.reviewRatingContainer}>
                          {renderStars(review.rating_star)}
                          <Text style={[styles.reviewRatingText, darkMode && styles.darkReviewRatingText]}>{review.rating_star}/5</Text>
                        </View>
                      </View>

                      {review.rating_description && (
                        <View style={styles.reviewContent}>
                          <Text style={[styles.reviewDescription, darkMode && styles.darkReviewDescription]}>{review.rating_description}</Text>
                          <ReviewImageStrip review={review} darkMode={darkMode} />
                        </View>
                      )}
                      {!review.rating_description ? <ReviewImageStrip review={review} darkMode={darkMode} style={styles.reviewContent} /> : null}

                      <View style={styles.reviewFooter}>
                        <View style={styles.reviewMetadata}>
                          {isReviewVerified(review) ? (
                            <Text style={[styles.reviewMetadataText, styles.verifiedText]}>Verified Purchase</Text>
                          ) : (
                            <Text style={[styles.reviewMetadataText, styles.unverifiedText]}>Purchase Not Verified</Text>
                          )}
                        </View>
                        <Text style={[styles.reviewMetadataText, darkMode && styles.darkReviewMetadataText, { fontSize: 18, color: "#888" }]}>
                          {review.circle_num_nodes !== null && review.circle_num_nodes !== undefined ? `Level ${review.circle_num_nodes} Connection` : "Not in your network"}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    {/* Owner Response — expanded section below the review card */}
                    {review.ratings_response ? (
                      // Existing response: always visible to everyone; owner can edit
                      <View style={[styles.ownerResponseSection, darkMode && styles.darkOwnerResponseSection]}>
                        <View style={styles.ownerResponseHeader}>
                          <Ionicons name='chatbubble-ellipses' size={14} color='#9C45F7' />
                          <Text style={styles.ownerResponseLabel}>Owner's Response</Text>
                        </View>
                        <Text style={[styles.ownerResponseText, darkMode && styles.darkOwnerResponseText]}>{review.ratings_response}</Text>
                        {isOwner && replyingTo !== review.rating_uid && (
                          <TouchableOpacity
                            style={styles.editReplyLink}
                            onPress={() => {
                              setReplyingTo(review.rating_uid);
                              setReplyText(review.ratings_response);
                            }}
                          >
                            <Ionicons name='pencil' size={12} color='#9C45F7' />
                            <Text style={styles.editReplyLinkText}>Edit Response</Text>
                          </TouchableOpacity>
                        )}
                        {isOwner && replyingTo === review.rating_uid && (
                          <View style={styles.replyInputSection}>
                            <TextInput
                              style={[styles.replyInput, darkMode && styles.darkReplyInput]}
                              value={replyText}
                              onChangeText={setReplyText}
                              placeholder='Edit your response...'
                              placeholderTextColor={darkMode ? "#888" : "#aaa"}
                              multiline
                              maxLength={1000}
                            />
                            <View style={styles.replyActions}>
                              <TouchableOpacity
                                style={styles.replyCancelButton}
                                onPress={() => {
                                  setReplyingTo(null);
                                  setReplyText("");
                                }}
                              >
                                <Text style={styles.replyCancelText}>Cancel</Text>
                              </TouchableOpacity>
                              <TouchableOpacity style={[styles.replySubmitButton, submittingReply && { opacity: 0.6 }]} onPress={() => handleSubmitReply(review.rating_uid)} disabled={submittingReply}>
                                <Text style={styles.replySubmitText}>{submittingReply ? "Saving..." : "Save Changes"}</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        )}
                      </View>
                    ) : (
                      // No response yet — owner sees "Reply" button; non-owners see nothing
                      isOwner &&
                      (replyingTo === review.rating_uid ? (
                        <View style={[styles.ownerResponseSection, darkMode && styles.darkOwnerResponseSection]}>
                          <View style={styles.ownerResponseHeader}>
                            <Ionicons name='chatbubble-ellipses-outline' size={14} color='#9C45F7' />
                            <Text style={styles.ownerResponseLabel}>Write a Response</Text>
                          </View>
                          <TextInput
                            style={[styles.replyInput, darkMode && styles.darkReplyInput]}
                            value={replyText}
                            onChangeText={setReplyText}
                            placeholder='Write your response to this review...'
                            placeholderTextColor={darkMode ? "#888" : "#aaa"}
                            multiline
                            maxLength={1000}
                            autoFocus
                          />
                          <View style={styles.replyActions}>
                            <TouchableOpacity
                              style={styles.replyCancelButton}
                              onPress={() => {
                                setReplyingTo(null);
                                setReplyText("");
                              }}
                            >
                              <Text style={styles.replyCancelText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={[styles.replySubmitButton, submittingReply && { opacity: 0.6 }]} onPress={() => handleSubmitReply(review.rating_uid)} disabled={submittingReply}>
                              <Text style={styles.replySubmitText}>{submittingReply ? "Posting..." : "Post Reply"}</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : (
                        <TouchableOpacity
                          style={[styles.replyTriggerButton, darkMode && styles.darkReplyTriggerButton]}
                          onPress={() => {
                            setReplyingTo(review.rating_uid);
                            setReplyText("");
                          }}
                        >
                          <Ionicons name='chatbubble-outline' size={14} color='#9C45F7' />
                          <Text style={styles.replyTriggerText}>Reply to this review</Text>
                        </TouchableOpacity>
                      ))
                    )}
                  </View>
                ))}
            </View>
          )}

          {/* Business Services Section */}
          {Array.isArray(business.business_services) && business.business_services.length > 0 && (
            <View style={styles.fieldContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowServices(!showServices)}>
                <Text style={styles.sectionHeaderText}>PRODUCTS & SERVICES</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  {/*checkout from the business*/}
                  {totalCartCount > 0 && cartItems.length > 0 && (
                    <TouchableOpacity style={[styles.cartButton, darkMode && styles.darkCartButton]} onPress={handleViewCart}>
                      <Ionicons name='cart' size={24} color={darkMode ? "#fff" : "#9C45F7"} />
                      <Text style={[styles.cartCount, darkMode && styles.darkCartCount]}>{totalCartCount}</Text>
                    </TouchableOpacity>
                  )}
                  <Ionicons name={showServices ? "chevron-up" : "chevron-down"} size={20} color='#000' />
                </View>
              </TouchableOpacity>
              {showServices &&
                business.business_services.map((service, idx) => (
                  <ProductCard
                    key={getServiceUid(service) ? `${getServiceUid(service)}-${idx}` : `svc-${idx}`}
                    service={service}
                    businessUid={business_uid}
                    showEditButton={isOwner}
                    darkMode={darkMode}
                    onPress={() => handleProductPress(service)}
                  />
                ))}
            </View>
          )}

          {/* Shopping Cart Button - Only show if there are reviews */}
          {/* {!isOwner && allReviews.length > 0 && (
            <View style={styles.fieldContainer}>
              <TouchableOpacity
                style={[styles.shoppingCartButton, darkMode && styles.darkShoppingCartButton]}
                onPress={() =>
                  navigation.navigate("ReviewDetail", {
                    business_uid: business_uid,
                    business_name: business.business_name,
                    reviewer_profile_id: "Charity",
                  })
                }
              >
                <Ionicons name='cart' size={24} color={darkMode ? "#fff" : "#9C45F7"} />
                <Text style={[styles.shoppingCartButtonText, darkMode && styles.darkShoppingCartButtonText]}>Shopping Cart</Text>
              </TouchableOpacity>
            </View>
          )} */}
        </ScrollView>

        <BottomNavBar navigation={navigation} />
      </SafeAreaView>

      <FeedbackPopup
        visible={showFeedbackPopup}
        onClose={() => setShowFeedbackPopup(false)}
        pageName='Business Profile'
        instructions={businessFeedbackInstructions}
        questions={businessFeedbackQuestions}
      />

      <FlagBusinessModal visible={showFlagBusinessModal} onClose={() => setShowFlagBusinessModal(false)} targetUid={business_uid} businessName={business?.business_name || ""} />

      <RecommendConnectionModal
        visible={showRecommendModal}
        onClose={() => setShowRecommendModal(false)}
        onSelectConnection={handleRecommendToConnection}
      />

      <Modal animationType='fade' transparent={true} visible={quantityModalVisible} onRequestClose={() => setQuantityModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, styles.quantityModalContent]}>
            <ScrollView style={styles.quantityModalScroll} showsVerticalScrollIndicator={false} contentContainerStyle={styles.quantityModalScrollContent}>
              <View style={styles.quantityModalHeader}>
                <Text style={styles.modalTitle}>Add to Cart</Text>
                <Text style={styles.serviceName}>{selectedService?.bs_service_name}</Text>
                {(() => {
                  const stock = selectedService?.bs_quantity;
                  const isLimited = stock != null && String(stock).toLowerCase() !== "unlimited" && selectedService?.bs_qty_unlimited !== 1 && selectedService?.bs_qty_unlimited !== "1";
                  if (!isLimited) return null;
                  const num = parseInt(stock, 10);
                  if (isNaN(num)) return null;
                  const isSoldOut = num === 0;
                  const isLow = num > 0 && num <= 5;
                  return (
                    <View
                      style={{
                        backgroundColor: isSoldOut ? "#fee2e2" : isLow ? "#fef9c3" : "#dcfce7",
                        borderRadius: 10,
                        paddingHorizontal: 12,
                        paddingVertical: 4,
                        marginBottom: 12,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: "600",
                          color: isSoldOut ? "#dc2626" : isLow ? "#b45309" : "#166534",
                        }}
                      >
                        {isSoldOut ? "Out of stock" : `${num} available`}
                      </Text>
                    </View>
                  );
                })()}

                {/* Choice Groups */}
                {serviceOptionsLoading ? (
                  <ActivityIndicator size='small' color='#9C45F7' style={{ marginVertical: 10 }} />
                ) : serviceOptions.length > 0 ? (
                  <View style={{ width: "100%", marginBottom: 12 }}>
                    {serviceOptions.map((group, gIdx) => (
                      <View key={gIdx} style={{ marginBottom: 14 }}>
                        {/* Group Header */}
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                          <Text style={{ fontSize: 15, fontWeight: "700", color: "#333" }}>{group.title}</Text>
                          <View
                            style={{
                              backgroundColor: group.required ? "#fee2e2" : "#f0fdf4",
                              borderRadius: 10,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 11,
                                fontWeight: "600",
                                color: group.required ? "#dc2626" : "#16a34a",
                              }}
                            >
                              {group.required ? "REQUIRED" : group.type === "multi" ? `OPTIONAL (UP TO ${group.max_selections || 1})` : "OPTIONAL (UP TO 1)"}
                            </Text>
                          </View>
                        </View>

                        {/* Options */}
                        {(group.options || []).map((opt, oIdx) => {
                          const isSelected = group.type === "multi" ? (selectedChoices[group.title] || []).includes(opt.id) : selectedChoices[group.title] === opt.id;

                          return (
                            <TouchableOpacity
                              key={oIdx}
                              onPress={() => {
                                setSelectedChoices((prev) => {
                                  if (group.type === "multi") {
                                    const current = prev[group.title] || [];
                                    const max = group.max_selections || 1;
                                    if (current.includes(opt.id)) {
                                      return { ...prev, [group.title]: current.filter((id) => id !== opt.id) };
                                    }
                                    if (current.length >= max) return prev;
                                    return { ...prev, [group.title]: [...current, opt.id] };
                                  }
                                  // single
                                  return { ...prev, [group.title]: isSelected ? null : opt.id };
                                });
                              }}
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                paddingVertical: 10,
                                borderBottomWidth: 1,
                                borderBottomColor: "#f0f0f0",
                              }}
                              activeOpacity={0.7}
                            >
                              <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                                {/* Checkbox or Radio */}
                                <View
                                  style={{
                                    width: 22,
                                    height: 22,
                                    borderRadius: group.type === "multi" ? 4 : 11,
                                    borderWidth: 2,
                                    borderColor: isSelected ? "#9C45F7" : "#ccc",
                                    backgroundColor: isSelected ? "#9C45F7" : "transparent",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    marginRight: 10,
                                  }}
                                >
                                  {isSelected &&
                                    (group.type === "multi" ? (
                                      <Text style={{ color: "#fff", fontSize: 13, fontWeight: "bold" }}>✓</Text>
                                    ) : (
                                      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: "#fff" }} />
                                    ))}
                                </View>
                                <Text style={{ fontSize: 15, color: "#333" }}>{opt.label}</Text>
                              </View>
                              {parseFloat(opt.extra_cost) > 0 && <Text style={{ fontSize: 14, color: "#666" }}>+${parseFloat(opt.extra_cost).toFixed(2)}</Text>}
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    ))}
                  </View>
                ) : null}

                {/* Special Instructions */}
                {selectedService?.bs_special_instructions_enabled === 1 || selectedService?.bs_special_instructions_enabled === "1" ? (
                  <View style={{ width: "100%", marginBottom: 12 }}>
                    <Text style={{ fontSize: 15, fontWeight: "700", color: "#333", marginBottom: 6 }}>Special Instructions</Text>
                    <TextInput
                      style={{
                        borderWidth: 1,
                        borderColor: "#ddd",
                        borderRadius: 8,
                        padding: 10,
                        fontSize: 14,
                        color: "#333",
                        minHeight: 80,
                        textAlignVertical: "top",
                        backgroundColor: "#fafafa",
                        width: "95%",
                        marginLeft: "auto",
                        marginRight: "auto",
                      }}
                      value={specialInstructions}
                      onChangeText={(t) => {
                        const max = parseInt(selectedService?.bs_special_instructions_max_chars || 80, 10);
                        if (t.length <= max) setSpecialInstructions(t);
                      }}
                      placeholder='Add special instructions...'
                      placeholderTextColor='#aaa'
                      multiline
                      maxLength={parseInt(selectedService?.bs_special_instructions_max_chars || 80, 10)}
                    />
                    <Text style={{ fontSize: 11, color: "#999", textAlign: "right", marginTop: 4 }}>
                      {specialInstructions.length}/{selectedService?.bs_special_instructions_max_chars || 80}
                    </Text>
                  </View>
                ) : null}

                {/* Quantity selector */}
                <View style={styles.quantityContainer}>
                  <TouchableOpacity style={styles.quantityButton} onPress={() => setQuantity((prev) => Math.max(1, prev - 1))}>
                    <Ionicons name='remove' size={24} color='#9C45F7' />
                  </TouchableOpacity>
                  <Text style={styles.quantityText}>{quantity}</Text>
                  <TouchableOpacity
                    style={styles.quantityButton}
                    onPress={() => {
                      // Validate required choice groups
                      const missingRequired = serviceOptions.filter((group) => {
                        if (!group.required) return false;
                        const sel = selectedChoices[group.title];
                        if (group.type === "multi") return !sel || sel.length === 0;
                        return !sel;
                      });
                      if (missingRequired.length > 0) {
                        Alert.alert("Selection Required", `Please make a selection for: ${missingRequired.map((g) => g.title).join(", ")}`);
                        return;
                      }
                      const stock = selectedService?.bs_quantity;
                      const isLimited = stock != null && String(stock).toLowerCase() !== "unlimited" && selectedService?.bs_qty_unlimited !== 1 && selectedService?.bs_qty_unlimited !== "1";
                      if (isLimited) {
                        const max = parseInt(stock, 10);
                        if (!isNaN(max) && quantity >= max) {
                          Alert.alert("Stock limit", `Only ${max} available for this item.`);
                          return;
                        }
                      }
                      setQuantity((prev) => prev + 1);
                    }}
                  >
                    <Ionicons name='add' size={24} color='#9C45F7' />
                  </TouchableOpacity>
                </View>

                <Text style={styles.totalPrice}>Total: ${selectedService ? (modalUnitPrice * quantity).toFixed(2) : "0.00"}</Text>
              </View>

              <BountyRecipientPicker
                reviews={allReviews}
                userReview={userReview}
                currentUserProfileId={currentUserProfileId}
                selectedService={selectedService}
                selectedBountyRecipient={selectedBountyRecipient}
                onSelectRecipient={setSelectedBountyRecipient}
                bountySort={bountySort}
                onBountySortChange={setBountySort}
                bountySearch={bountySearch}
                onBountySearchChange={setBountySearch}
              />
            </ScrollView>

            <View style={styles.modalButtons}>
              <TouchableOpacity style={[styles.modalButton, styles.cancelButton]} onPress={() => setQuantityModalVisible(false)}>
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalButton, styles.confirmButton]} onPress={handleQuantityConfirm}>
                <Text style={styles.confirmButtonText}>Add to Cart</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  pageContainer: {
    flex: 1,
    backgroundColor: "#fff",
    padding: 0,
    ...(Platform.OS === "web" && {
      position: "relative",
      zIndex: 1,
      width: "100%",
    }),
  },
  safeArea: {
    flex: 1,
    backgroundColor: "#fff",
    ...(Platform.OS === "web" && {
      width: "100%",
    }),
  },
  scrollContainer: {
    flex: 1,
    ...(Platform.OS === "web" && {
      width: "100%",
    }),
  },
  content: {
    padding: 20,
    paddingBottom: 100,
    ...(Platform.OS === "web" && {
      width: "100%",
      maxWidth: "100%",
    }),
  },
  previewSection: {
    marginBottom: 20,
  },
  previewCard: {
    padding: 10,
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 5,
  },
  darkPreviewCard: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  darkPreviewSection: {
    backgroundColor: "#1a1a1a",
  },
  profileId: {
    fontSize: 14,
    color: "#666",
    marginBottom: 8,
    fontStyle: "italic",
    textAlign: "center",
  },
  shortBioBelowCard: {
    fontSize: 15,
    lineHeight: 22,
    color: "#444",
    marginTop: 12,
    paddingHorizontal: 4,
  },
  darkShortBioBelowCard: {
    color: "#ccc",
  },
  socialLinksBelowCard: {
    marginTop: 12,
    paddingHorizontal: 4,
    gap: 6,
  },
  socialLinkBelowCard: {
    fontSize: 15,
    lineHeight: 22,
    color: "#1a73e8",
    textDecorationLine: "underline",
    marginBottom: 4,
  },
  darkSocialLinkBelowCard: {
    color: "#8ab4f8",
  },
  profileImage: {
    width: 100,
    height: 100,
    borderRadius: 50,
    marginBottom: 10,
    backgroundColor: "#eee",
  },
  fieldContainer: {
    marginTop: 15,
    marginBottom: 0,
  },
  label: {
    fontSize: 16,
    fontWeight: "bold",
    marginBottom: 5,
  },
  inputContainer: {
    borderWidth: 1,
    borderColor: "#000",
    padding: 10,
    borderRadius: 5,
    backgroundColor: "#f5f5f5",
    marginBottom: 4,
  },
  inputText: {
    fontSize: 15,
    color: "#333",
    marginBottom: 4,
  },
  editButton: {
    padding: 4,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
  },
  editIcon: {
    width: 20,
    height: 20,
  },
  tagsContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginTop: 5,
  },
  tag: {
    backgroundColor: "#E8F4FD",
    borderRadius: 15,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
    marginBottom: 8,
  },
  tagText: {
    color: "#1a73e8",
    fontSize: 14,
    fontWeight: "500",
  },
  imageScroll: {
    marginVertical: 10,
  },
  imageContainer: {
    width: 120,
    height: 120,
    marginRight: 10,
    borderRadius: 10,
    backgroundColor: "#f0f0f0",
  },
  image: {
    width: "100%",
    height: "100%",
    borderRadius: 10,
  },
  servicesHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 15,
  },
  cartButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F5F5F5",
    padding: 8,
    borderRadius: 20,
  },
  cartCount: {
    marginLeft: 5,
    color: "#9C45F7",
    fontWeight: "bold",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
    justifyContent: "center",
    alignItems: "center",
  },
  modalContent: {
    backgroundColor: "white",
    borderRadius: 20,
    padding: 20,
    width: "80%",
    alignItems: "center",
  },
  darkModalContent: {
    backgroundColor: "#2d2d2d",
  },
  darkModalTitle: {
    color: "#ffffff",
  },
  quantityModalContent: {
    maxHeight: "85%",
    width: "88%",
    maxWidth: 400,
    alignSelf: "center",
    alignItems: "stretch",
    paddingHorizontal: 16,
    paddingVertical: 20,
  },
  quantityModalScroll: {
    width: "100%",
    flexGrow: 0,
    flexShrink: 1,
  },
  quantityModalScrollContent: {
    width: "100%",
    alignItems: "stretch",
    paddingBottom: 8,
  },
  quantityModalHeader: {
    width: "100%",
    alignItems: "center",
    marginBottom: 4,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: "bold",
    marginBottom: 10,
    color: "#333",
  },
  serviceName: {
    fontSize: 16,
    color: "#666",
    marginBottom: 20,
    textAlign: "center",
  },
  quantityContainer: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 20,
  },
  quantityButton: {
    backgroundColor: "#F5F5F5",
    padding: 10,
    borderRadius: 10,
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  quantityText: {
    fontSize: 20,
    fontWeight: "bold",
    marginHorizontal: 20,
    color: "#333",
  },
  totalPrice: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#9C45F7",
    marginBottom: 20,
    textAlign: "center",
  },
  modalButtons: {
    flexDirection: "row",
    justifyContent: "space-between",
    width: "100%",
  },
  modalButton: {
    flex: 1,
    padding: 15,
    borderRadius: 10,
    marginHorizontal: 5,
  },
  cancelButton: {
    backgroundColor: "#F5F5F5",
  },
  confirmButton: {
    backgroundColor: "#9C45F7",
  },
  cancelButtonText: {
    color: "#666",
    textAlign: "center",
    fontWeight: "bold",
  },
  confirmButtonText: {
    color: "white",
    textAlign: "center",
    fontWeight: "bold",
  },
  chatButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#AF52DE",
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 10,
    marginHorizontal: 0,
    marginTop: 12,
    marginBottom: 4,
  },
  recommendedByBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#EAF7EE",
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 12,
  },
  recommendedByBannerDark: {
    backgroundColor: "#1d3324",
  },
  recommendedByBannerText: {
    flex: 1,
    fontSize: 13,
    color: "#1e6b34",
    lineHeight: 18,
  },
  recommendedByBannerTextDark: {
    color: "#9fe0b4",
  },
  chatButtonDark: {
    backgroundColor: "#8B35C4",
  },
  chatButtonText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 15,
  },
  reviewButton: {
    backgroundColor: "#9C45F7",
    padding: 15,
    borderRadius: 10,
    alignItems: "center",
    marginVertical: 20,
  },
  reviewButtonText: {
    color: "#fff",
    fontWeight: "bold",
    fontSize: 16,
  },
  userReviewContainer: {
    backgroundColor: "#f5f5f5",
    borderRadius: 10,
    padding: 16,
    marginVertical: 20,
  },
  userReviewTitle: {
    fontWeight: "bold",
    fontSize: 16,
    marginBottom: 10,
  },
  userReviewRow: {
    flexDirection: "row",
    marginBottom: 6,
  },
  userReviewLabel: {
    fontWeight: "bold",
    marginRight: 8,
  },
  userReviewRatingContainer: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
  },
  userReviewImages: {
    marginTop: 4,
    marginBottom: 4,
  },
  userReviewValue: {
    flex: 1,
  },
  editReviewButton: {
    backgroundColor: "#FFA500",
    padding: 10,
    borderRadius: 8,
    alignItems: "center",
    marginTop: 10,
  },
  editReviewButtonText: {
    color: "#fff",
    fontWeight: "bold",
  },
  reviewCard: {
    backgroundColor: "#fff",
    padding: 15,
    marginBottom: 10,
    borderRadius: 10,
    boxShadow: "0px 2px 4px 0px rgba(0, 0, 0, 0.05)",
    ...(Platform.OS !== "web" && { elevation: 2 }),
  },
  reviewCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 10,
  },
  reviewProfileInfo: {
    flexDirection: "row",
    alignItems: "center",
  },
  reviewProfileAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "#f0f0f0",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  reviewProfileInitial: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#333",
  },
  reviewProfileDetails: {
    marginLeft: 10,
  },
  reviewProfileName: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#333",
  },
  reviewDate: {
    fontSize: 14,
    color: "#666",
    marginTop: 2,
  },
  reviewRatingContainer: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: "auto",
  },
  reviewRatingText: {
    marginLeft: 5,
    fontWeight: "bold",
  },
  reviewContent: {
    marginBottom: 10,
  },
  reviewDescription: {
    fontSize: 16,
    color: "#333",
  },
  reviewFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  reviewMetadata: {
    flexDirection: "row",
    alignItems: "center",
  },
  reviewMetadataText: {
    fontSize: 14,
    color: "#666",
  },
  starCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#ccc",
  },
  starCircleFilled: {
    backgroundColor: "#FFCD3C",
    borderColor: "#FFCD3C",
  },
  shoppingCartButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F5F5F5",
    padding: 8,
    borderRadius: 20,
  },
  shoppingCartButtonText: {
    marginLeft: 5,
    color: "#9C45F7",
    fontWeight: "bold",
  },
  businessUserCard: {
    marginBottom: 15,
    paddingBottom: 15,
    borderBottomWidth: 1,
    borderBottomColor: "#e0e0e0",
  },
  businessUserRole: {
    fontSize: 14,
    color: "#666",
    marginTop: 8,
    fontStyle: "italic",
  },
  errorText: {
    fontSize: 18,
    color: "red",
    textAlign: "center",
    marginTop: 20,
  },

  // Dark mode styles
  darkPageContainer: {
    backgroundColor: "#1a1a1a",
  },
  darkSafeArea: {
    backgroundColor: "#1a1a1a",
  },
  darkScrollContainer: {
    backgroundColor: "#1a1a1a",
  },
  darkCardContainer: {
    backgroundColor: "#2d2d2d",
  },
  darkNameText: {
    color: "#ffffff",
  },
  darkProfileId: {
    color: "#cccccc",
  },
  darkLabel: {
    color: "#ffffff",
  },
  darkInputContainer: {
    backgroundColor: "#2d2d2d",
    borderColor: "#888",
    borderWidth: 1,
  },
  darkInputText: {
    color: "#ffffff",
  },
  darkEditIcon: {},
  darkTag: {
    backgroundColor: "#404040",
  },
  darkTagText: {
    color: "#64b5f6",
  },
  darkCartButton: {
    backgroundColor: "#404040",
  },
  darkCartCount: {
    color: "#ffffff",
  },
  darkShoppingCartButton: {
    backgroundColor: "#404040",
  },
  darkShoppingCartButtonText: {
    color: "#ffffff",
  },
  darkUserReviewContainer: {
    backgroundColor: "#404040",
  },
  darkUserReviewTitle: {
    color: "#ffffff",
  },
  darkUserReviewLabel: {
    color: "#cccccc",
  },
  darkUserReviewValue: {
    color: "#ffffff",
  },
  darkEditReviewButton: {
    backgroundColor: "#FF8C00",
  },
  darkReviewButton: {
    backgroundColor: "#00C721",
  },
  darkReviewCard: {
    backgroundColor: "#2d2d2d",
    boxShadow: "0px 1px 4px rgba(0, 0, 0, 0.2)",
  },
  darkReviewProfileAvatar: {
    backgroundColor: "#404040",
  },
  darkReviewProfileInitial: {
    color: "#ffffff",
  },
  darkReviewProfileName: {
    color: "#ffffff",
  },
  darkReviewDate: {
    color: "#cccccc",
  },
  darkReviewRatingText: {
    color: "#ffffff",
  },
  darkReviewDescription: {
    color: "#ffffff",
  },
  darkReviewMetadataText: {
    color: "#cccccc",
  },
  darkBusinessUserCard: {
    borderBottomColor: "#404040",
  },
  darkBusinessUserRole: {
    color: "#cccccc",
  },
  darkErrorText: {
    color: "#ff6b6b",
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "rgba(175, 82, 222, 0.5)", // 50% opacity of Business Profile header color #AF52DE
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
  },
  sectionHeaderText: {
    fontSize: 14,
    fontWeight: "bold",
    color: "#000",
    letterSpacing: 1,
  },
  linkText: {
    color: "#1a73e8",
    textDecorationLine: "underline",
  },
  verifiedText: {
    color: "#2e7d32",
    fontWeight: "600",
    fontSize: 11,
  },
  unverifiedText: {
    color: "#b71c1c",
    fontWeight: "600",
    fontSize: 11,
  },
  // Owner response section
  ownerResponseSection: {
    backgroundColor: "#f5eeff",
    borderLeftWidth: 3,
    borderLeftColor: "#9C45F7",
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8,
    padding: 12,
    marginBottom: 4,
  },
  darkOwnerResponseSection: {
    backgroundColor: "#2a1f3d",
    borderLeftColor: "#b97af7",
  },
  ownerResponseHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 6,
  },
  ownerResponseLabel: {
    fontSize: 12,
    fontWeight: "bold",
    color: "#9C45F7",
    letterSpacing: 0.5,
  },
  ownerResponseText: {
    fontSize: 14,
    color: "#333",
    lineHeight: 20,
  },
  darkOwnerResponseText: {
    color: "#ddd",
  },
  editReplyLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 8,
    alignSelf: "flex-start",
  },
  editReplyLinkText: {
    fontSize: 12,
    color: "#9C45F7",
    textDecorationLine: "underline",
  },
  replyTriggerButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: "#f5eeff",
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8,
    marginBottom: 4,
    borderLeftWidth: 3,
    borderLeftColor: "#d8b4fe",
  },
  darkReplyTriggerButton: {
    backgroundColor: "#2a1f3d",
    borderLeftColor: "#7c3aed",
  },
  replyTriggerText: {
    fontSize: 13,
    color: "#9C45F7",
    fontWeight: "600",
  },
  replyInputSection: {
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#e0d0ff",
    paddingTop: 10,
  },
  replyInput: {
    borderWidth: 1,
    borderColor: "#c4b5fd",
    borderRadius: 8,
    padding: 10,
    fontSize: 14,
    color: "#333",
    minHeight: 90,
    textAlignVertical: "top",
    backgroundColor: "#fff",
  },
  darkReplyInput: {
    borderColor: "#6d28d9",
    color: "#fff",
    backgroundColor: "#1e1433",
  },
  replyActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    marginTop: 8,
    gap: 10,
  },
  replyCancelButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: "#e5e7eb",
  },
  replyCancelText: {
    color: "#555",
    fontWeight: "600",
    fontSize: 13,
  },
  replySubmitButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: "#9C45F7",
  },
  replySubmitText: {
    color: "#fff",
    fontWeight: "bold",
    fontSize: 13,
  },
});
