import React, { useState, useEffect, useRef } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Image, Modal, ScrollView, ActivityIndicator, Alert, Platform } from "react-native";
import { BUSINESSES_ENDPOINT, BUSINESS_INFO_ENDPOINT } from "../apiConfig";
import MiniCard from "./MiniCard";
import { useDarkMode } from "../contexts/DarkModeContext";
import { sanitizeText, isSafeForConditional } from "../utils/textSanitizer";
import { mapBusinessToMiniCard } from "../utils/mapBusinessToMiniCard";
import { getBusinessMembershipRole } from "../utils/businessOwnership";
import ConnectionVisibilityPicker, { visibilityFromIsPublic } from "./ConnectionVisibilityPicker";
import {
  editProfilePlaceholderProps,
  EDIT_PROFILE_SECTION_TITLE,
  EDIT_PROFILE_TITLE_ROW,
  EDIT_PROFILE_ADD_BUTTON,
  EDIT_PROFILE_ADD_TEXT,
} from "../utils/editProfileFormChrome";

/** Ensure businesses list is always a real array (API / route params may send a JSON string or object). */
function asBusinessArray(value) {
  if (Array.isArray(value)) return value;
  if (value == null || value === "") return [];
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return asBusinessArray(parsed);
    } catch (_) {
      return [];
    }
  }
  if (typeof value === "object") return [value];
  return [];
}

const BusinessSection = ({ businesses, setBusinesses, visibilityLevel, onVisibilityChange, navigation, handleDelete, onDeleteOwnedBusiness, preFetchedBusinessesData, onInputFocus }) => {
  const { darkMode } = useDarkMode();
  const [deletingBusinessUid, setDeletingBusinessUid] = useState(null);
  // Stores each rendered card's ref by index so parent can scroll to the new one.
  const cardRefs = useRef({});
  // Tracks which index was just added via "+".
  const pendingNewIndexRef = useRef(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [businessList, setBusinessList] = useState([]);
  const [activeBusinessIndex, setActiveBusinessIndex] = useState(null);
  const [businessesData, setBusinessesData] = useState(() => asBusinessArray(preFetchedBusinessesData));
  const [loadingBusinesses, setLoadingBusinesses] = useState(false);
  const businessesList = asBusinessArray(businesses);
  const businessesDataList = asBusinessArray(businessesData);

  // Debugging: Log businesses prop whenever it changes
  useEffect(() => {
    console.log("BusinessSection received businesses prop:", businesses);
  }, [businesses]);

  const addBusiness = () => {
    // Navigate to BusinessSetup screen to add a new business
    if (navigation) {
      navigation.navigate("BusinessSetup");
    } else {
      // Fallback: add entry if navigation not provided
      // Mark the next card index before state update, then notify parent after render.
      pendingNewIndexRef.current = businessesList.length;
      const newEntry = { name: "", role: "", isPublic: true, individualIsPublic: true, isNew: false };
      setBusinesses([...businessesList, newEntry]);
    }
  };

  useEffect(() => {
    // After add + render, pass the new card ref up so parent can auto-scroll.
    const index = pendingNewIndexRef.current;
    if (index === null || index === undefined) return;
    const newCardRef = cardRefs.current[index];
    if (!newCardRef) return;
    setTimeout(() => {
      onInputFocus?.(newCardRef);
      pendingNewIndexRef.current = null;
    }, 100);
  }, [businessesList.length, onInputFocus]);

  const fetchBusinesses = async (index) => {
    try {
      const response = await fetch(BUSINESSES_ENDPOINT);
      const data = await response.json();
      setBusinessList(asBusinessArray(data));
      setActiveBusinessIndex(index);
      setModalVisible(true);
    } catch (error) {
      console.error("Failed to fetch businesses:", error);
    }
  };

  const deleteBusiness = (index) => {
    if (handleDelete) {
      handleDelete(index);
    } else {
      const updated = businessesList.filter((_, i) => i !== index);
      setBusinesses(updated);
    }
  };

  /** True when the logged-in user's role for this business entry is "owner". */
  const canDeleteBusiness = (entry) => getBusinessMembershipRole(entry) === "owner";

  /** Owner-only: soft-remove the business (off this profile, its page, and search; row kept). */
  const handleOwnedBusinessDelete = async (businessCard) => {
    const businessUid = String(businessCard?.business_uid || businessCard?.profile_business_uid || "").trim();
    if (!businessUid || !onDeleteOwnedBusiness || !canDeleteBusiness(businessCard)) return;

    const name = sanitizeText(businessCard?.business_name || businessCard?.name, "this business");

    const runDelete = async () => {
      setDeletingBusinessUid(businessUid);
      try {
        const ok = await onDeleteOwnedBusiness(businessUid);
        if (!ok) return;
        // Parent owns `businesses`; drop this component's detail card for the
        // deleted business. The [businesses] sync effect re-aligns the rest.
        setBusinessesData((prev) =>
          asBusinessArray(prev).filter((b) => (b.business_uid || b.profile_business_uid) !== businessUid),
        );
      } finally {
        setDeletingBusinessUid(null);
      }
    };

    const message = `Remove "${name}"?\n\nIt will no longer appear on your profile, its business page, or in search. Its records are kept in our system.`;

    if (Platform.OS === "web" && typeof window !== "undefined") {
      if (window.confirm(message)) await runDelete();
      return;
    }

    Alert.alert("Delete Business", message, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: runDelete },
    ]);
  };

  const handleInputChange = (index, field, value) => {
    const updated = [...businessesList];
    updated[index][field] = value;
    setBusinesses(updated);
  };

  const setEntryVisibility = (index, visible) => {
    const updated = [...businessesList];
    updated[index] = {
      ...updated[index],
      isPublic: visible,
      individualIsPublic: visible,
    };
    setBusinesses(updated);
  };

  // Fetch business details for MiniCards
  // Only fetch if preFetchedBusinessesData was not provided
  useEffect(() => {
    const prefetched = asBusinessArray(preFetchedBusinessesData);
    if (prefetched.length > 0) {
      // Use pre-fetched data from ProfileScreen to avoid redundant API calls
      console.log("BusinessSection - Using pre-fetched business data, skipping API call");
      setBusinessesData(prefetched);
    } else if (businessesList.length > 0) {
      // Only fetch if we don't have pre-fetched data
      fetchBusinessesData(businessesList);
    } else {
      setBusinessesData([]);
    }
  }, [preFetchedBusinessesData]); // Only run when preFetchedBusinessesData changes (initial load)

  // Sync businessesData with businesses prop changes (especially individualIsPublic)
  useEffect(() => {
    if (businessesDataList.length > 0 && businessesList.length > 0) {
      const uidOf = (b) => b?.business_uid || b?.profile_business_uid || "";
      // Match by uid (not position) so a removed business drops its card and an
      // index shift never re-labels the wrong one.
      const updatedBusinessesData = businessesDataList
        .filter((businessDataItem) => {
          const uid = uidOf(businessDataItem);
          return businessesList.some((b) => uidOf(b) === uid);
        })
        .map((businessDataItem) => {
          const uid = uidOf(businessDataItem);
          const matchingIndex = businessesList.findIndex((b) => uidOf(b) === uid);
          const matchingBusiness = matchingIndex >= 0 ? businessesList[matchingIndex] : null;

          if (matchingBusiness) {
            // Sync individualIsPublic and other fields that might change
            return {
              ...businessDataItem,
              index: matchingIndex,
              individualIsPublic: matchingBusiness.individualIsPublic !== undefined ? matchingBusiness.individualIsPublic : businessDataItem.individualIsPublic,
              isPublic: matchingBusiness.isPublic !== undefined ? matchingBusiness.isPublic : businessDataItem.isPublic,
              role: sanitizeText(matchingBusiness.role || businessDataItem.role, ""),
              isApproved: matchingBusiness.isApproved !== undefined ? matchingBusiness.isApproved : businessDataItem.isApproved,
            };
          }
          return businessDataItem;
        });
      setBusinessesData(updatedBusinessesData);
    }
  }, [businesses]); // Run whenever businesses prop changes

  const fetchBusinessesData = async (businessesInput) => {
    const businesses = asBusinessArray(businessesInput);
    try {
      setLoadingBusinesses(true);
      console.log("Starting fetchBusinessesData with businesses:", businesses);
      const businessPromises = businesses.map(async (bus) => {
        // Only fetch details for businesses that have a business_uid (existing businesses)
        if (!bus.profile_business_uid && !bus.business_uid) {
          return null; // Skip new businesses without UID
        }

        try {
          const businessUid = bus.profile_business_uid || bus.business_uid;
          console.log(`Fetching business ${businessUid}, bus object:`, bus);
          const businessEndpoint = `${BUSINESS_INFO_ENDPOINT}/${businessUid}`;
          const response = await fetch(businessEndpoint);
          const result = await response.json();

          if (!result || !result.business) {
            return null;
          }

          const rawBusiness = result.business;

          // Process images similar to ProfileScreen
          let businessImages = [];
          if (rawBusiness.business_google_photos) {
            if (typeof rawBusiness.business_google_photos === "string") {
              try {
                businessImages = JSON.parse(rawBusiness.business_google_photos);
              } catch (e) {
                businessImages = [rawBusiness.business_google_photos];
              }
            } else if (Array.isArray(rawBusiness.business_google_photos)) {
              businessImages = rawBusiness.business_google_photos;
            }
          }

          // Handle business_images_url
          if (rawBusiness.business_images_url) {
            let uploadedImages = [];
            if (typeof rawBusiness.business_images_url === "string") {
              try {
                uploadedImages = JSON.parse(rawBusiness.business_images_url);
              } catch (e) {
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

          // Get role and approval status from the original business entry
          const originalBusiness = businesses.find((b) => (b.profile_business_uid || b.business_uid) === businessUid);
          console.log(`For business ${businessUid}, found originalBusiness:`, originalBusiness);
          console.log(`individualIsPublic value:`, originalBusiness?.individualIsPublic);
          return {
            ...mapBusinessToMiniCard({
              ...rawBusiness,
              images: businessImages,
              businessGooglePhotos: businessImages,
            }),
            business_uid: rawBusiness.business_uid || "",
            profile_business_uid: bus.profile_business_uid || "",
            role: sanitizeText(originalBusiness?.role, ""),
            isApproved: originalBusiness?.isApproved || false,
            individualIsPublic:
              originalBusiness?.individualIsPublic ?? (bus.bu_individual_business_is_public === 1 || bus.bu_individual_business_is_public === "1" || bus.bu_individual_business_is_public === true),
            index: businesses.indexOf(bus),
          };
        } catch (error) {
          console.error(`Error fetching business ${bus.profile_business_uid || bus.business_uid}:`, error);
          return null;
        }
      });

      const fetchedBusinesses = await Promise.all(businessPromises);
      const validBusinesses = fetchedBusinesses.filter(Boolean);
      console.log("Final businessesData:", validBusinesses);
      setBusinessesData(validBusinesses);
    } catch (error) {
      console.error("BusinessSection - Error fetching businesses data:", error);
      setBusinessesData([]);
    } finally {
      setLoadingBusinesses(false);
    }
  };

  return (
    <View style={styles.sectionContainer}>
      <View style={styles.headerRow}>
        <View style={styles.labelRow}>
          <Text style={[styles.label, darkMode && styles.darkLabel]}>Businesses</Text>
          <TouchableOpacity onPress={addBusiness} style={styles.addButton} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={[styles.addText, darkMode && styles.darkAddText]}>+</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.toggleContainer}>
          <ConnectionVisibilityPicker value={visibilityLevel} onChange={onVisibilityChange} darkMode={darkMode} simple />
        </View>
      </View>

      {loadingBusinesses ? (
        <ActivityIndicator size='small' color={darkMode ? "#ffffff" : "#000000"} style={{ marginVertical: 20 }} />
      ) : businessesDataList.length > 0 ? (
        businessesDataList.map((business, idx) => {
          const originalIndex = business.index;
          const originalBusiness = businessesList[originalIndex];
          const entryVisible = !!(originalBusiness?.individualIsPublic ?? originalBusiness?.isPublic);
          return (
            <View key={business.business_uid || business.profile_business_uid || idx} style={[styles.card, darkMode && styles.darkCard, idx > 0 && { marginTop: 10 }]}>
              {/* Header with toggle */}
              <View style={styles.rowHeader}>
                <View style={styles.labelRow}>
                  <Text style={[styles.label, darkMode && styles.darkLabel]}>Business #{idx + 1}</Text>
                  {(() => {
                    const isOwner = canDeleteBusiness(originalBusiness || business);
                    const rowBusinessUid = business.business_uid || business.profile_business_uid;
                    const isDeleting = deletingBusinessUid === rowBusinessUid;
                    return isDeleting ? (
                      <ActivityIndicator size='small' color='#c0392b' style={styles.deleteIcon} />
                    ) : (
                      <TouchableOpacity
                        onPress={() => handleOwnedBusinessDelete({ ...business, ...originalBusiness })}
                        disabled={!isOwner || !onDeleteOwnedBusiness}
                        accessibilityLabel='Remove business'
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Image
                          source={require("../assets/delete.png")}
                          style={[styles.deleteIcon, (!isOwner || !onDeleteOwnedBusiness) && styles.deleteIconDisabled]}
                        />
                      </TouchableOpacity>
                    );
                  })()}
                </View>
                <View style={styles.toggleContainer}>
                  <ConnectionVisibilityPicker
                    value={visibilityFromIsPublic(entryVisible)}
                    onChange={(level) => setEntryVisibility(originalIndex, level !== "only_me")}
                    darkMode={darkMode}
                    simple
                  />
                </View>
              </View>

              {/* Business card */}
              <TouchableOpacity
                onPress={() => {
                  if (business.business_uid && navigation) {
                    navigation.navigate("BusinessProfile", { business_uid: business.business_uid });
                  }
                }}
                activeOpacity={0.7}
              >
                <MiniCard business={business} />
              </TouchableOpacity>

              {/* Role text — use isSafeForConditional so "." is never rendered as a View child on web */}
              {isSafeForConditional(business.role) && (
                <View style={styles.roleContainer}>
                  <Text style={[styles.roleText, darkMode && styles.darkRoleText]}>Role: {sanitizeText(business.role)}</Text>
                </View>
              )}
            </View>
          );
        })
      ) : businessesList.length > 0 ? (
        // Show input form for new businesses without UID
        businessesList
          .filter((item) => !item.profile_business_uid && !item.business_uid)
          .map((item, index) => {
            const actualIndex = businessesList.indexOf(item);
            const entryVisible = !!(item.individualIsPublic ?? item.isPublic);
            return (
              <View
                key={index}
                ref={(ref) => {
                  // Capture each card ref for new-card scroll targeting.
                  if (ref) cardRefs.current[actualIndex] = ref;
                }}
                style={[styles.card, darkMode && styles.darkCard]}
              >
                <View style={styles.rowHeader}>
                  <Text style={[styles.label, darkMode && styles.darkLabel]}>Business #{actualIndex + 1}</Text>
                  <View style={styles.toggleContainer}>
                    <ConnectionVisibilityPicker
                      value={visibilityFromIsPublic(entryVisible)}
                      onChange={(level) => setEntryVisibility(actualIndex, level !== "only_me")}
                      darkMode={darkMode}
                      simple
                    />
                  </View>
                </View>

                <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 8 }}>
                  <TouchableOpacity
                    onPress={async () => {
                      const updated = [...businessesList];
                      updated[actualIndex].isNew = !updated[actualIndex].isNew;
                      setBusinesses(updated);
                      if (!updated[actualIndex].isNew) return;
                      await fetchBusinesses(actualIndex);
                    }}
                    style={{ marginRight: 8 }}
                  >
                    <View
                      style={{
                        width: 20,
                        height: 20,
                        borderWidth: 1,
                        borderColor: darkMode ? "#555" : "#ccc",
                        backgroundColor: item.isNew ? "#4CAF50" : darkMode ? "#404040" : "#fff",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {item.isNew && <View style={{ width: 12, height: 12, backgroundColor: "#4CAF50" }} />}
                    </View>
                  </TouchableOpacity>
                  <Text style={[styles.existingBusinessText, darkMode && styles.darkExistingBusinessText]}>Existing Business?</Text>
                </View>

                <TextInput
                  style={[styles.input, darkMode && styles.darkInput]}
                  placeholder='Business Name'
                  {...editProfilePlaceholderProps(darkMode)}
                  value={item.name}
                  onChangeText={(text) => handleInputChange(actualIndex, "name", text)}
                />
                <TextInput
                  style={[styles.input, darkMode && styles.darkInput]}
                  placeholder='Your Role / Designation'
                  {...editProfilePlaceholderProps(darkMode)}
                  value={item.role}
                  onChangeText={(text) => handleInputChange(actualIndex, "role", text)}
                />
              </View>
            );
          })
      ) : (
        <Text style={[styles.emptyText, darkMode && styles.darkEmptyText]}>No businesses added yet</Text>
      )}

      {/* Modal for selecting existing business */}
      <Modal visible={modalVisible} transparent={true} animationType='fade' onRequestClose={() => setModalVisible(false)}>
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "center", alignItems: "center" }}>
          <View style={{ backgroundColor: "#fff", borderRadius: 10, padding: 20, width: "80%", maxHeight: "70%" }}>
            <Text style={{ fontWeight: "bold", fontSize: 18, marginBottom: 10 }}>Select a Business</Text>
            <ScrollView>
              {businessList.map((biz, bizIdx) => (
                <TouchableOpacity
                  key={`${biz.business_uid || biz.profile_business_uid || "biz"}-${bizIdx}`}
                  style={{ paddingVertical: 10, borderBottomWidth: 1, borderColor: "#eee" }}
                  onPress={() => {
                    if (activeBusinessIndex !== null) {
                      const updated = [...businessesList];
                      // For new businesses, don't include profile_business_uid at all
                      const newBusiness = {
                        name: biz.business_name,
                        business_uid: biz.business_uid,
                        isNew: false,
                        isPublic: true,
                        individualIsPublic: true,
                        isApproved: false,
                        role: updated[activeBusinessIndex].role || "",
                      };
                      updated[activeBusinessIndex] = newBusiness;
                      console.log("Updated business after selection:", updated[activeBusinessIndex]);
                      setBusinesses(updated);
                    }
                    setModalVisible(false);
                  }}
                >
                  <Text>{biz.business_name || "(No Name)"}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity onPress={() => setModalVisible(false)} style={{ marginTop: 15, alignSelf: "flex-end" }}>
              <Text style={{ color: "#007AFF", fontWeight: "bold" }}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  sectionContainer: { marginBottom: 20 },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  labelRow: { ...EDIT_PROFILE_TITLE_ROW },
  label: { ...EDIT_PROFILE_SECTION_TITLE },
  darkLabel: { color: "#ffffff" },
  addButton: { ...EDIT_PROFILE_ADD_BUTTON },
  addText: { ...EDIT_PROFILE_ADD_TEXT, color: "#000" },
  darkAddText: { color: "#ffffff" },
  toggleText: { fontWeight: "bold" },
  card: {
    backgroundColor: "#F5F5F5",
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: "#ccc",
  },
  darkCard: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  rowHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: "#ccc",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: "#f0f0f0",
    marginBottom: 8,
    minHeight: 34,
    fontSize: 15,
    fontWeight: "400",
    lineHeight: 18,
    color: "#000",
  },
  darkInput: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
    color: "#ffffff",
  },
  deleteButton: {
    alignItems: "flex-end",
    marginTop: 5,
  },
  deleteIcon: { width: 20, height: 20 },
  deleteIconDisabled: { opacity: 0.25 },
  darkDeleteIcon: {
    /* tintColor moved to Image prop */
  },
  businessCardWrapper: {
    marginBottom: 10,
    borderRadius: 10,
    overflow: "visible",
  },
  darkBusinessCardWrapper: {
    backgroundColor: "transparent",
  },
  roleContainer: {
    marginTop: 8,
    paddingLeft: 10,
  },
  roleText: {
    fontSize: 14,
    fontStyle: "italic",
    color: "#666",
  },
  darkRoleText: {
    color: "#999",
  },
  businessActions: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 8,
    paddingLeft: 10,
    paddingRight: 10,
  },
  existingBusinessText: {
    fontSize: 16,
    color: "#000",
  },
  darkExistingBusinessText: {
    color: "#ffffff",
  },
  emptyText: {
    fontSize: 15,
    fontStyle: "italic",
    color: "#666",
    marginTop: 10,
  },
  darkEmptyText: {
    color: "#999",
  },
  toggleContainer: { flexDirection: "row", gap: 4 },
});

export default BusinessSection;
