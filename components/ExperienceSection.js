import React, { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Image, Platform, Alert } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { resolveProfileItemImageUri, isRemoteHttpUrl } from "../utils/resolveProfileItemImageUri";
import { rejectNativeImageAsset, rejectWebImageFile } from "../utils/imageUploadLimits";
import ProfileItemImageColumn from "./ProfileItemImageColumn";
import ReorderArrows from "./ReorderArrows";
import ConnectionVisibilityPicker, { visibilityFromIsPublic } from "./ConnectionVisibilityPicker";
import WebMonthField from "./WebMonthField";
import {
  editProfilePlaceholderProps,
  EDIT_PROFILE_SECTION_TITLE,
  EDIT_PROFILE_TITLE_ROW,
  EDIT_PROFILE_ADD_BUTTON,
  EDIT_PROFILE_ADD_TEXT,
} from "../utils/editProfileFormChrome";
import {
  parseMonthYear,
  formatMonthYear,
  formatMonthYearTyping,
  isMonthYearInFuture,
} from "../utils/profileDateTime";

// DateTimePicker only works on native (not web)
let DateTimePicker = null;
if (Platform.OS !== "web") {
  try {
    DateTimePicker = require("@react-native-community/datetimepicker").default;
  } catch (e) {
    console.warn("DateTimePicker not available:", e.message);
  }
}

const ExperienceSection = ({
  experience,
  setExperience,
  visibilityLevel,
  onVisibilityChange,
  handleDelete,
  onInputFocus,
  scrollToImportBatch = null,
  profileUid = "",
  darkMode = false,
}) => {
  // Stores each rendered card's ref by index so parent can scroll to the new one.
  const cardRefs = useRef({});
  // Tracks which index was just added via "+".
  const pendingNewIndexRef = useRef(null);
  // Tracks which card/field's calendar picker is currently open: { index, field: 'startDate'|'endDate' }
  const [activePicker, setActivePicker] = useState(null);
  const formatDateInput = (text) => formatMonthYearTyping(text);

  // Move a card from one position to another (same as moveExpertise in ExpertiseSection).
  const moveExperience = (from, to) => {
    if (to < 0 || to >= experience.length) return;
    const updated = [...experience];
    const [moved] = updated.splice(from, 1);
    updated.splice(to, 0, moved);
    setExperience(updated);
  };

  const addExperience = () => {
    // Mark the next card index before state update, then notify parent after render.
    pendingNewIndexRef.current = experience.length;
    const newEntry = {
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
    };
    setExperience([...experience, newEntry]);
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
  }, [experience.length, onInputFocus]);

  // After an import's Update, scroll to the first card it added or updated
  // (same scrolling as the "+" button uses).
  useEffect(() => {
    if (!scrollToImportBatch) return undefined;
    const index = experience.findIndex((item) => item._importBatch === scrollToImportBatch);
    if (index < 0) return undefined;
    const timer = setTimeout(() => {
      const cardRef = cardRefs.current[index];
      if (cardRef) onInputFocus?.(cardRef);
    }, 150);
    return () => clearTimeout(timer);
  }, [scrollToImportBatch]);
// Because right after pressing +, the new card is not guaranteed to be laid out yet.

// setTimeout gives React Native one tick to:

// apply state update
// render the new card
// attach its ref
// compute layout
// Without that delay, measureLayout often runs too early and returns wrong/empty measurements, so scrolling is unreliable.

  const deleteExperience = (index) => {
    handleDelete(index);
  };

  const handleInputChange = (index, field, value) => {
    const updatedExperience = [...experience];
    updatedExperience[index][field] = value;
    setExperience(updatedExperience);
  };

  const handleDateChange = (index, field, value, { alreadyFormatted = false } = {}) => {
    const formattedValue = alreadyFormatted ? String(value ?? "") : formatDateInput(value);
    if (formattedValue.length === 7 && isMonthYearInFuture(formattedValue)) {
      Alert.alert("Invalid Date", "Date cannot be in the future.");
      return;
    }
    handleInputChange(index, field, formattedValue);
  };

  const handleCalendarDateChange = (index, field, selectedDate) => {
    if (!selectedDate) {
      setActivePicker(null);
      return;
    }
    if (isMonthYearInFuture(selectedDate)) {
      Alert.alert("Invalid Date", "Date cannot be in the future.");
      setActivePicker(null);
      return;
    }
    handleInputChange(index, field, formatMonthYear(selectedDate));
    setActivePicker(null);
  };

  const toggleCurrentJob = (index) => {
    const updated = [...experience];
    const nowCurrent = !updated[index].isCurrent;
    updated[index] = {
      ...updated[index],
      isCurrent: nowCurrent,
      endDate: nowCurrent ? "Present" : "",
    };
    setExperience(updated);
    // Close the end-date picker if it was open for this card — there's nothing to pick once it's "Present".
    setActivePicker((prev) => (nowCurrent && prev?.index === index && prev?.field === "endDate" ? null : prev));
  };

  const getExperienceDisplayUri = (item) => {
    const pending = item._jobNewImageUri;
    if (pending != null && String(pending).trim() !== "") return String(pending).trim();
    return resolveProfileItemImageUri(item.profile_experience_image, profileUid);
  };

  const pickExperienceImage = async (index) => {
    if (Platform.OS === "web") return;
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
      if (!result.canceled && result.assets?.[0]) {
        const asset = result.assets[0];
        if (await rejectNativeImageAsset(asset)) return;
        const updated = [...experience];
        const prev = updated[index];
        const orig = prev._jobOriginalImage || resolveProfileItemImageUri(prev.profile_experience_image, profileUid);
        updated[index]._jobDeleteImageUrl = isRemoteHttpUrl(orig) ? orig : "";
        updated[index]._jobNewImageUri = asset.uri;
        updated[index]._jobWebImageFile = null;
        updated[index]._jobImageError = false;
        setExperience(updated);
      }
    } catch (error) {
      console.error("Experience image pick error:", error);
      Alert.alert("Error", "Failed to pick image.");
    }
  };

  const handleExperienceWebImagePick = (index, event) => {
    const file = event.target?.files?.[0];
    if (event?.target) event.target.value = "";
    if (!file) return;
    if (rejectWebImageFile(file)) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      const imageUri = reader.result;
      const updated = [...experience];
      const prev = updated[index];
      const orig = prev._jobOriginalImage || resolveProfileItemImageUri(prev.profile_experience_image, profileUid);
      updated[index]._jobDeleteImageUrl = isRemoteHttpUrl(orig) ? orig : "";
      updated[index]._jobNewImageUri = imageUri;
      updated[index]._jobWebImageFile = file;
      updated[index]._jobImageError = false;
      setExperience(updated);
    };
    reader.readAsDataURL(file);
  };

  const removeExperienceImage = (index) => {
    const updated = [...experience];
    const prev = updated[index];
    const orig = prev._jobOriginalImage || resolveProfileItemImageUri(prev.profile_experience_image, profileUid);
    updated[index]._jobDeleteImageUrl = isRemoteHttpUrl(orig) ? orig : "";
    updated[index]._jobNewImageUri = "";
    updated[index]._jobWebImageFile = null;
    updated[index].profile_experience_image = "";
    updated[index]._jobOriginalImage = "";
    updated[index]._jobImageError = false;
    setExperience(updated);
  };

  return (
    <View style={styles.sectionContainer}>
      {/* Header Section */}
      <View style={styles.header}>
        <View style={styles.labelRow}>
          <Text style={styles.label}>Experience</Text>
          <TouchableOpacity onPress={addExperience} style={styles.addButton} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityRole='button' accessibilityLabel='Add experience'>
            <Text style={styles.addText}>+</Text>
          </TouchableOpacity>
        </View>

        {/* Who can see this section */}
        <View style={styles.toggleContainer}>
          <ConnectionVisibilityPicker value={visibilityLevel} onChange={onVisibilityChange} darkMode={darkMode} simple />
        </View>
      </View>

      {/* Experience List */}
      {experience.map((item, index) => (
        <View
          key={index}
          ref={(ref) => {
            // Capture each card ref for new-card scroll targeting.
            if (ref) cardRefs.current[index] = ref;
          }}
          style={[styles.experienceCard, index > 0 && styles.cardSpacing]}
        >
          {/* That ref stores the rendered card’s native view reference so parent scroll logic can target it. */}
          {/* Specifically:
          When + adds a new card, we need that exact card’s ref.
          Parent uses the ref in measureLayout to find where it is.
          Then parent scrolls to center it if needed.
          Without this ref, we can’t reliably scroll to the newly added card. */}
          <View style={styles.expHeaderRow}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Experience #{index + 1}</Text>
              {item._importStatus ? (
                <View
                  style={{
                    marginLeft: 8,
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: 10,
                    backgroundColor: item._importStatus === "new" ? "#E8F5E9" : "#FFF3E0",
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "700", color: item._importStatus === "new" ? "#2E7D32" : "#E65100" }}>
                    {item._importStatus === "new" ? "NEW" : "UPDATED"}
                  </Text>
                </View>
              ) : null}
              <TouchableOpacity onPress={() => deleteExperience(index)}>
                <Image source={require("../assets/delete.png")} style={styles.deleteIcon} />
              </TouchableOpacity>
              {experience.length > 1 ? (
                <ReorderArrows index={index} count={experience.length} onMove={moveExperience} darkMode={darkMode} />
              ) : null}
            </View>
            {/* Individual public/private toggle — same pills as section-level */}
            <View style={styles.toggleContainer}>
              <ConnectionVisibilityPicker
                value={visibilityFromIsPublic(!!item.isPublic)}
                onChange={(level) => {
                  const u = [...experience];
                  u[index] = { ...u[index], isPublic: level !== "only_me" };
                  setExperience(u);
                }}
                darkMode={darkMode}
                simple
              />
            </View>
          </View>

          <View style={[styles.miniCard, darkMode && styles.miniCardDark]}>
            <ProfileItemImageColumn
              darkMode={darkMode}
              defaultSection="experience"
              displayUri={getExperienceDisplayUri(item)}
              imageError={!!item._jobImageError}
              onImageError={() => handleInputChange(index, "_jobImageError", true)}
              toolsVisible={
                item.profile_experience_image_is_public === 1 ||
                item.profile_experience_image_is_public === "1" ||
                item.profile_experience_image_is_public === true
              }
              onShowTools={() => handleInputChange(index, "profile_experience_image_is_public", 1)}
              onHideTools={() => handleInputChange(index, "profile_experience_image_is_public", 0)}
              onUploadNative={() => pickExperienceImage(index)}
              onWebFileChange={(e) => handleExperienceWebImagePick(index, e)}
              onRemoveImage={() => removeExperienceImage(index)}
              showRemove={!!getExperienceDisplayUri(item)}
            />
            <View style={styles.miniCardFields}>
              <TextInput style={styles.input} placeholder='Company' {...editProfilePlaceholderProps(darkMode)} value={item.company} onChangeText={(text) => handleInputChange(index, "company", text)} />
              <TextInput style={styles.input} placeholder='Job Title' {...editProfilePlaceholderProps(darkMode)} value={item.title} onChangeText={(text) => handleInputChange(index, "title", text)} />
              <TextInput
                style={styles.descriptionInput}
                placeholder='Description'
                {...editProfilePlaceholderProps(darkMode)}
                value={item.description}
                onChangeText={(text) => handleInputChange(index, "description", text)}
                multiline={true}
                textAlignVertical='top'
                scrollEnabled={true}
              />
            </View>
          </View>

          <View style={styles.dateContainer}>
            {DateTimePicker ? (
              <TouchableOpacity style={styles.dateButton} onPress={() => setActivePicker({ index, field: "startDate" })}>
                <Ionicons name='calendar-outline' size={16} color='#555' style={styles.dateButtonIcon} />
                <Text style={styles.dateButtonText}>{item.startDate || "MM/YYYY"}</Text>
              </TouchableOpacity>
            ) : Platform.OS === "web" ? (
              <WebMonthField style={styles.webMonthInput} value={item.startDate} onChange={(v) => handleDateChange(index, "startDate", v, { alreadyFormatted: true })} />
            ) : (
              <TextInput style={styles.dateInput} placeholder='MM/YYYY' {...editProfilePlaceholderProps(darkMode)} value={item.startDate} onChangeText={(text) => handleDateChange(index, "startDate", text)} />
            )}
            <Text> - </Text>
            {item.isCurrent ? (
              <View style={[styles.dateButton, styles.dateButtonDisabled]}>
                <Text style={styles.dateButtonText}>Present</Text>
              </View>
            ) : DateTimePicker ? (
              <TouchableOpacity style={styles.dateButton} onPress={() => setActivePicker({ index, field: "endDate" })}>
                <Ionicons name='calendar-outline' size={16} color='#555' style={styles.dateButtonIcon} />
                <Text style={styles.dateButtonText}>{item.endDate || "MM/YYYY"}</Text>
              </TouchableOpacity>
            ) : Platform.OS === "web" ? (
              <WebMonthField style={styles.webMonthInput} value={item.endDate} onChange={(v) => handleDateChange(index, "endDate", v, { alreadyFormatted: true })} />
            ) : (
              <TextInput style={styles.dateInput} placeholder='MM/YYYY' {...editProfilePlaceholderProps(darkMode)} value={item.endDate} onChangeText={(text) => handleDateChange(index, "endDate", text)} />
            )}
          </View>

          <TouchableOpacity style={styles.currentRow} onPress={() => toggleCurrentJob(index)} activeOpacity={0.8}>
            <Ionicons name={item.isCurrent ? "checkbox" : "square-outline"} size={18} color={item.isCurrent ? "#333" : "#666"} />
            <Text style={styles.currentRowText}>Current Job</Text>
          </TouchableOpacity>

          {DateTimePicker && activePicker && activePicker.index === index && (
            <DateTimePicker
              value={parseMonthYear(item[activePicker.field]) || new Date()}
              mode='date'
              display={Platform.OS === "ios" ? "spinner" : "default"}
              maximumDate={new Date()}
              onChange={(_, selectedDate) => handleCalendarDateChange(activePicker.index, activePicker.field, selectedDate)}
            />
          )}
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  sectionContainer: { marginBottom: 20 },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  label: { ...EDIT_PROFILE_SECTION_TITLE },
  addButton: { ...EDIT_PROFILE_ADD_BUTTON },
  addText: { ...EDIT_PROFILE_ADD_TEXT },
  labelRow: { ...EDIT_PROFILE_TITLE_ROW },

  toggleText: { fontSize: 14, fontWeight: "bold" },
  experienceCard: {
    backgroundColor: "#F5F5F5",
    borderRadius: 8,
    padding: 12,
    marginBottom: 0,
    borderWidth: 1,
    borderColor: "#ccc",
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
  descriptionInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#ccc",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: "#f0f0f0",
    minHeight: 54,
    maxHeight: 160,
    fontSize: 15,
    fontWeight: "400",
    lineHeight: 20,
    color: "#000",
  },
  dateContainer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 8,
    flexWrap: "wrap",
  },
  dateInput: {
    borderWidth: 1,
    borderColor: "#ccc",
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: "#f0f0f0",
    width: 180,
    maxWidth: "48%",
    minHeight: 32,
    height: 32,
    fontSize: 14,
    fontWeight: "400",
    lineHeight: 18,
    color: "#000",
  },
  dateSeparator: { fontSize: 14, fontWeight: "400", color: "#000" },
  dateButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#ccc",
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: "#f0f0f0",
    width: 180,
    maxWidth: "48%",
    minHeight: 32,
    height: 32,
  },
  dateButtonIcon: { marginRight: 4 },
  dateButtonText: { fontSize: 14, fontWeight: "400", lineHeight: 18, color: "#000" },
  dateButtonDisabled: { backgroundColor: "#eee" },
  webMonthInput: {
    borderWidth: 1,
    borderColor: "#ccc",
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: "#f0f0f0",
    width: 180,
    maxWidth: 190,
    minHeight: 32,
    height: 32,
    fontSize: 14,
    fontWeight: "400",
    lineHeight: 18,
    color: "#000",
  },
  currentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 8,
  },
  currentRowText: { fontSize: 12, color: "#666", fontWeight: "600" },

  deleteIcon: { width: 20, height: 20 },
  expHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  miniCard: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 12,
    marginBottom: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e0e0e0",
    backgroundColor: "#fff",
  },
  miniCardDark: {
    borderColor: "#404040",
    backgroundColor: "#2d2d2d",
  },
  miniCardFields: {
    flex: 1,
    minWidth: 0,
    flexDirection: "column",
  },
  cardSpacing: {
    marginTop: 16,
  },
  toggleContainer: { flexDirection: "row", gap: 4 },
});

export default ExperienceSection;
