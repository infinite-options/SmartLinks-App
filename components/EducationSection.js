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

const EducationSection = ({
  education,
  setEducation,
  visibilityLevel,
  onVisibilityChange,
  handleDelete,
  onInputFocus,
  scrollToImportBatch = null,
  profileUid = "",
  darkMode = false,
  hideSectionHeader = false,
  singleItemMode = false,
  disableDelete = false,
}) => {
  // Stores each rendered card's ref by index so parent can scroll to the new one.
  const cardRefs = useRef({});
  // Tracks which index was just added via "+".
  const pendingNewIndexRef = useRef(null);
  // Tracks which card/field's calendar picker is currently open: { index, field: 'startDate'|'endDate' }
  const [activePicker, setActivePicker] = useState(null);
  const formatDateInput = (text) => formatMonthYearTyping(text);

  // Move a card from one position to another (same as moveExpertise in ExpertiseSection).
  const moveEducation = (from, to) => {
    if (to < 0 || to >= education.length) return;
    const updated = [...education];
    const [moved] = updated.splice(from, 1);
    updated.splice(to, 0, moved);
    setEducation(updated);
  };

  const addEducation = () => {
    // Mark the next card index before state update, then notify parent after render.
    pendingNewIndexRef.current = education.length;
    const newEntry = {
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
    setEducation([...education, newEntry]);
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
    }, [education.length, onInputFocus]);

  // After an import's Update, scroll to the first card it added or updated
  // (same scrolling as the "+" button uses).
  useEffect(() => {
    if (!scrollToImportBatch) return undefined;
    const index = education.findIndex((item) => item._importBatch === scrollToImportBatch);
    if (index < 0) return undefined;
    const timer = setTimeout(() => {
      const cardRef = cardRefs.current[index];
      if (cardRef) onInputFocus?.(cardRef);
    }, 150);
    return () => clearTimeout(timer);
  }, [scrollToImportBatch]);

  const deleteEducation = (index) => {
    handleDelete(index);
  };

  const handleInputChange = (index, field, value) => {
    const updated = [...education];
    updated[index][field] = value;
    setEducation(updated);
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

  const toggleCurrentEducation = (index) => {
    const updated = [...education];
    const nowCurrent = !updated[index].isCurrent;
    updated[index] = {
      ...updated[index],
      isCurrent: nowCurrent,
      endDate: nowCurrent ? "Present" : "",
    };
    setEducation(updated);
    // Close the end-date picker if it was open for this card — there's nothing to pick once it's "Present".
    setActivePicker((prev) => (nowCurrent && prev?.index === index && prev?.field === "endDate" ? null : prev));
  };

  const getEducationDisplayUri = (item) => {
    const pending = item._eduNewImageUri;
    if (pending != null && String(pending).trim() !== "") return String(pending).trim();
    return resolveProfileItemImageUri(item.profile_education_image, profileUid);
  };

  const pickEducationImage = async (index) => {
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
        const updated = [...education];
        const prev = updated[index];
        const orig = prev._eduOriginalImage || resolveProfileItemImageUri(prev.profile_education_image, profileUid);
        updated[index]._eduDeleteImageUrl = isRemoteHttpUrl(orig) ? orig : "";
        updated[index]._eduNewImageUri = asset.uri;
        updated[index]._eduWebImageFile = null;
        updated[index]._eduImageError = false;
        setEducation(updated);
      }
    } catch (error) {
      console.error("Education image pick error:", error);
      Alert.alert("Error", "Failed to pick image.");
    }
  };

  const handleEducationWebImagePick = (index, event) => {
    const file = event.target?.files?.[0];
    if (event?.target) event.target.value = "";
    if (!file) return;
    if (rejectWebImageFile(file)) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      const imageUri = reader.result;
      const updated = [...education];
      const prev = updated[index];
      const orig = prev._eduOriginalImage || resolveProfileItemImageUri(prev.profile_education_image, profileUid);
      updated[index]._eduDeleteImageUrl = isRemoteHttpUrl(orig) ? orig : "";
      updated[index]._eduNewImageUri = imageUri;
      updated[index]._eduWebImageFile = file;
      updated[index]._eduImageError = false;
      setEducation(updated);
    };
    reader.readAsDataURL(file);
  };

  const removeEducationImage = (index) => {
    const updated = [...education];
    const prev = updated[index];
    const orig = prev._eduOriginalImage || resolveProfileItemImageUri(prev.profile_education_image, profileUid);
    updated[index]._eduDeleteImageUrl = isRemoteHttpUrl(orig) ? orig : "";
    updated[index]._eduNewImageUri = "";
    updated[index]._eduWebImageFile = null;
    updated[index].profile_education_image = "";
    updated[index]._eduOriginalImage = "";
    updated[index]._eduImageError = false;
    setEducation(updated);
  };

  return (
    <View style={styles.sectionContainer}>
      {!hideSectionHeader ? (
        <View style={styles.headerRow}>
          <View style={styles.labelRow}>
            <Text style={styles.label}>Education</Text>
            {!singleItemMode ? (
              <TouchableOpacity onPress={addEducation} style={styles.addButton} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityRole='button' accessibilityLabel='Add education'>
                <Text style={styles.addText}>+</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <View style={styles.toggleContainer}>
            <ConnectionVisibilityPicker value={visibilityLevel} onChange={onVisibilityChange} darkMode={darkMode} simple />
          </View>
        </View>
      ) : null}

      {education.map((item, index) => (
        <View
          key={item.profile_education_uid || index}
          ref={(ref) => {
            if (ref) cardRefs.current[index] = ref;
          }}
          style={[styles.card, index > 0 && styles.cardSpacing]}
        >
          <View style={styles.rowHeader}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>
                {singleItemMode
                  ? String(item.profile_education_uid || "").trim()
                    ? "Edit Education"
                    : "Add New Education"
                  : `Education #${index + 1}`}
              </Text>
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
              {!disableDelete ? (
                <TouchableOpacity onPress={() => deleteEducation(index)}>
                  <Image source={require("../assets/delete.png")} style={styles.deleteIcon} />
                </TouchableOpacity>
              ) : null}
              {!singleItemMode && education.length > 1 ? (
                <ReorderArrows index={index} count={education.length} onMove={moveEducation} darkMode={darkMode} />
              ) : null}
            </View>

            {/* Individual public/private toggle — same pills as section-level */}
            <View style={styles.toggleContainer}>
              <ConnectionVisibilityPicker
                value={visibilityFromIsPublic(!!item.isPublic)}
                onChange={(level) => {
                  const updated = [...education];
                  updated[index] = { ...updated[index], isPublic: level !== "only_me" };
                  setEducation(updated);
                }}
                darkMode={darkMode}
                simple
              />
            </View>
          </View>
          <View style={[styles.miniCard, darkMode && styles.miniCardDark]}>
            <ProfileItemImageColumn
              darkMode={darkMode}
              defaultSection="education"
              displayUri={getEducationDisplayUri(item)}
              imageError={!!item._eduImageError}
              onImageError={() => handleInputChange(index, "_eduImageError", true)}
              toolsVisible={
                item.profile_education_image_is_public === 1 ||
                item.profile_education_image_is_public === "1" ||
                item.profile_education_image_is_public === true
              }
              onShowTools={() => handleInputChange(index, "profile_education_image_is_public", 1)}
              onHideTools={() => handleInputChange(index, "profile_education_image_is_public", 0)}
              onUploadNative={() => pickEducationImage(index)}
              onWebFileChange={(e) => handleEducationWebImagePick(index, e)}
              onRemoveImage={() => removeEducationImage(index)}
              showRemove={!!getEducationDisplayUri(item)}
            />
            <View style={styles.miniCardFields}>
              <TextInput style={styles.input} placeholder='School' {...editProfilePlaceholderProps(darkMode)} value={item.school} onChangeText={(text) => handleInputChange(index, "school", text)} />
              <TextInput style={styles.input} placeholder='Degree' {...editProfilePlaceholderProps(darkMode)} value={item.degree} onChangeText={(text) => handleInputChange(index, "degree", text)} />
            </View>
          </View>
          <View style={styles.dateRow}>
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
            <Text style={styles.dash}> - </Text>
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

          <TouchableOpacity style={styles.currentRow} onPress={() => toggleCurrentEducation(index)} activeOpacity={0.8}>
            <Ionicons name={item.isCurrent ? "checkbox" : "square-outline"} size={18} color={item.isCurrent ? "#333" : "#666"} />
            <Text style={styles.currentRowText}>Current Education</Text>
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
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  label: { ...EDIT_PROFILE_SECTION_TITLE },
  addButton: { ...EDIT_PROFILE_ADD_BUTTON },
  addText: { ...EDIT_PROFILE_ADD_TEXT },
  labelRow: { ...EDIT_PROFILE_TITLE_ROW },
  toggleText: { fontWeight: "bold" },
  card: {
    backgroundColor: "#F5F5F5",
    borderRadius: 8,
    padding: 10,
    marginBottom: 0,
    borderWidth: 1,
    borderColor: "#ccc",
  },
  rowHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  miniCard: {
    flexDirection: "row",
    alignItems: "flex-start",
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
  dateRow: {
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
  },
  dash: { fontSize: 14, fontWeight: "bold" },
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
  dateButtonText: { fontSize: 14, fontWeight: "400", color: "#000" },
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
  },
  currentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 8,
  },
  currentRowText: { fontSize: 12, color: "#666", fontWeight: "600" },

  deleteIcon: { width: 20, height: 20 },
  cardSpacing: {
    marginTop: 16,
  },
  toggleContainer: { flexDirection: "row", gap: 4 },
});

export default EducationSection;
