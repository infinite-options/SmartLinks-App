// BusinessStep2.js
import React, { useEffect, useState } from "react";
import { View, Text, TextInput, StyleSheet, TouchableOpacity, Image, ScrollView, Dimensions, Alert, KeyboardAvoidingView, Platform } from "react-native";
import * as ImagePicker from "expo-image-picker";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useDarkMode } from "../contexts/DarkModeContext";
import { rejectNativeImageAsset } from "../utils/imageUploadLimits";
import TagSectionLabel from "../components/TagSectionLabel";
import BusinessCategoryPicker from "../components/BusinessCategoryPicker";
import { mergeCustomTags } from "../utils/tagListUtils";

const { width } = Dimensions.get("window");

export default function BusinessStep2({ formData, setFormData, navigation, onPendingTagsChange }) {
  const { darkMode } = useDarkMode();
  useEffect(() => {
    console.log("BusinessStep2 - darkMode value:", darkMode);
    console.log("\nIn BusinessStep2", formData);
  }, []);
  const [customTag, setCustomTag] = useState("");
  const customTags = formData.customTags || [];

  const updateCategoryIds = (categoryIds) => {
    setFormData((prev) => {
      const updated = { ...prev, businessCategoryId: categoryIds };
      AsyncStorage.setItem("businessFormData", JSON.stringify(updated)).catch((err) => console.error("Save error", err));
      return updated;
    });
  };

  const googlePhotos = formData.businessGooglePhotos || [];
  const userUploadedImages = formData.images || [];

  const combinedImages = [...googlePhotos, ...userUploadedImages];

  useEffect(() => {
    const loadSavedForm = async () => {
      try {
        const stored = await AsyncStorage.getItem("businessFormData");
        if (stored) {
          const parsed = JSON.parse(stored);
          setFormData((prev) => ({ ...prev, ...parsed }));
        }
      } catch (err) {
        console.error("Error loading saved form data:", err);
      }
    };
    loadSavedForm();
  }, []);

  useEffect(() => {
    onPendingTagsChange?.(customTag.trim().length > 0);
  }, [customTag, onPendingTagsChange]);

  useEffect(() => {
    return () => onPendingTagsChange?.(false);
  }, [onPendingTagsChange]);

  const handleImagePick = async (index) => {
    try {
      // Request permission
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== "granted") {
        Alert.alert("Permission required", "Permission to access media library is required!");
        return;
      }
      // Launch picker with new API
      let result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: "images",
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        if (await rejectNativeImageAsset(asset)) return;
        const newImageUri = asset.uri;
        const updated = [...userUploadedImages];
        updated[index] = newImageUri;
        const newFormData = { ...formData, images: updated };
        setFormData(newFormData);
        AsyncStorage.setItem("businessFormData", JSON.stringify(newFormData)).catch((err) => console.error("Save error", err));
      }
    } catch (error) {
      let errorMessage = "Failed to pick image. ";
      if (error.name === "PermissionDenied") {
        errorMessage += "Permission was denied.";
      } else if (error.name === "ImagePickerError") {
        errorMessage += "There was an error with the image picker.";
      } else if (error.message && error.message.includes("permission")) {
        errorMessage += "Permission issue detected.";
      } else if (error.message && error.message.includes("canceled")) {
        errorMessage += "Operation was canceled.";
      }
      Alert.alert("Error", errorMessage);
    }
  };

  // const addTag = () => {
  //   if (customTag.trim()) {
  //     const updatedTags = [...customTags, customTag.trim()];
  //     setCustomTags(updatedTags);
  //     setFormData((prev) => ({ ...prev, customTags: updatedTags }));
  //     AsyncStorage.setItem("businessFormData", JSON.stringify({ ...formData, customTags: updatedTags })).catch((err) => console.error("Save error", err));
  //     setCustomTag("");
  //   }
  // };

  const addTag = () => {
    if (!customTag.trim()) return;
    const updatedTags = mergeCustomTags(customTags, customTag);
    setFormData((prev) => {
      const updated = { ...prev, customTags: updatedTags };
      AsyncStorage.setItem("businessFormData", JSON.stringify(updated)).catch((err) => console.error("Save error", err));
      return updated;
    });
    setCustomTag("");
  };

  const removeTag = (tag) => {
    const updatedTags = customTags.filter((t) => t !== tag);
    setFormData((prev) => {
      const updated = { ...prev, customTags: updatedTags };
      AsyncStorage.setItem("businessFormData", JSON.stringify(updated)).catch((err) => console.error("Save error", err));
      return updated;
    });
  };

  return (
    <View style={{ flex: 1, backgroundColor: darkMode ? "#1a1a1a" : "#fff" }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={90}>
        <View style={{ flex: 1, padding: Platform.OS === "web" ? 40 : 20, alignItems: "center" }}>
          <ScrollView
            style={{ flex: 1, width: "100%" }}
            contentContainerStyle={{
              // justifyContent: "center",
              alignItems: "center",
              paddingBottom: 140,
              minHeight: "100%",
            }}
            keyboardShouldPersistTaps='handled'
            nestedScrollEnabled={true}
          >
            <View style={[styles.formCard, darkMode && styles.darkFormCard]}>
              <Text style={[styles.title, darkMode && styles.darkTitle]}>Select Category</Text>
              <Text style={[styles.subtitle, darkMode && styles.darkSubtitle]}>Select Tags for your business</Text>

              <Text style={[styles.label, darkMode && styles.darkLabel]}>Business Name</Text>
              <Text style={[styles.businessNameDisplay, darkMode && styles.darkBusinessNameDisplay]}>
                {formData.businessName || "No business name entered"}
              </Text>

              <BusinessCategoryPicker categoryIds={formData.businessCategoryId || []} onCategoryIdsChange={updateCategoryIds} darkMode={darkMode} />

              <TagSectionLabel title='Custom Tags' style={[styles.label, darkMode && styles.darkLabel]} darkMode={darkMode} />
              {customTag.trim().length > 0 ? (
                <Text style={[styles.pendingTagsHint, darkMode && styles.darkPendingTagsHint]}>
                  Click Add to save your tags before submitting.
                </Text>
              ) : null}
              <View style={styles.tagRow}>
                <TextInput
                  style={[styles.tagInput, darkMode && styles.darkTagInput]}
                  placeholder='Add tag'
                  placeholderTextColor={darkMode ? "#ffffff" : "#666"}
                  value={customTag}
                  onChangeText={setCustomTag}
                  onSubmitEditing={addTag}
                />
                <TouchableOpacity onPress={addTag} style={styles.tagButton}>
                  <Text style={styles.tagButtonText}>Add</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.tagList}>
                {customTags.map((tag, i) => (
                  <TouchableOpacity key={i} onPress={() => removeTag(tag)} style={[styles.tagItem, darkMode && styles.darkTagItem]}>
                    <Text style={darkMode && styles.darkTagItemText}>{tag} ✕</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={[styles.label, darkMode && styles.darkLabel]}>Brief Description (Optional)</Text>
              <TextInput
                style={[styles.textarea, darkMode && styles.darkTextarea]}
                placeholder='Describe your business...'
                placeholderTextColor={darkMode ? "#ffffff" : "#666"}
                value={formData.shortBio || ""}
                multiline
                numberOfLines={4}
                onChangeText={(text) => {
                  const updated = { ...formData, shortBio: text };
                  setFormData(updated);
                  AsyncStorage.setItem("businessFormData", JSON.stringify(updated)).catch((err) => console.error("Save error", err));
                }}
              />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  // container: {
  //   width: width * 1.3,
  //   flex: 1,
  //   backgroundColor: "#00C721",
  //   borderTopLeftRadius: width,
  //   borderTopRightRadius: width,
  //   // borderBottomLeftRadius: width,
  //   // borderBottomRightRadius: width,
  //   alignSelf: "center",
  //   paddingLeft: 80,
  //   paddingRight: 80,
  // },
  container: {
    alignSelf: "center",
    width: width * 1.3,
    flex: 1,
    // borderRadius: width,
    borderTopLeftRadius: width,
    borderTopRightRadius: width,
    padding: 90,
    paddingTop: 80,
    alignItems: "center",
  },
  scrollContent: {
    borderBottomLeftRadius: width,
    borderBottomRightRadius: width,
    padding: 30,
    paddingTop: 50,
  },
  title: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#333",
    textAlign: "center",
    marginBottom: 10,
  },
  subtitle: {
    fontSize: 14,
    color: "#666",
    textAlign: "center",
    marginBottom: 30,
  },
  label: {
    alignSelf: "flex-start",
    color: "#333",
    fontWeight: "bold",
    marginBottom: 4,
    marginTop: 10,
  },
  input: {
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 12,
    width: "100%",
    marginBottom: 15,
    borderWidth: 1,
    borderColor: "#ddd",
  },
  businessNameDisplay: {
    backgroundColor: "#f5f5f5",
    borderRadius: 10,
    padding: 12,
    width: "100%",
    marginBottom: 15,
    borderWidth: 1,
    borderColor: "#ddd",
    fontSize: 16,
    color: "#333",
  },
  categoryInput: {
    marginBottom: 5,
  },
  subCategoryLabel: {
    marginTop: 5,
  },
  textarea: {
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 12,
    height: 100,
    textAlignVertical: "top",
    marginBottom: 20,
    width: "100%",
    borderWidth: 1,
    borderColor: "#ddd",
  },
  pendingTagsHint: {
    fontSize: 12,
    color: "#b45309",
    marginBottom: 6,
    alignSelf: "flex-start",
  },
  darkPendingTagsHint: {
    color: "#fbbf24",
  },
  tagRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 10 },
  tagInput: {
    flex: 1,
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 10,
    marginRight: 10,
    borderWidth: 1,
    borderColor: "#ddd",
  },
  tagButton: {
    backgroundColor: "#FFA500",
    padding: 10,
    borderRadius: 10,
  },
  tagButtonText: { color: "#fff", fontWeight: "bold" },
  tagList: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  tagItem: {
    backgroundColor: "#fff",
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 20,
  },

  imageWrapper: {
    width: 80,
    height: 80,
    // aspectRatio: 1,
    borderRadius: 10,
    overflow: "hidden",
    marginRight: 10,
    backgroundColor: "#fff",
    position: "relative",
    // transform: [{ scale: 0.5 }],
  },
  deleteIcon: {
    position: "absolute",
    top: 2,
    right: 2,
    backgroundColor: "#ff3b30",
    borderRadius: 10,
    width: 20,
    height: 20,
    justifyContent: "center",
    alignItems: "center",
    zIndex: 10,
  },
  deleteText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "bold",
  },
  uploadedImage: {
    width: "100%",
    height: "100%",
    borderRadius: 10,
  },
  uploadBox: {
    width: 80,
    height: 80,
    borderRadius: 10,
    backgroundColor: "#f0f0f0",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 10,
    borderWidth: 2,
    borderColor: "#ddd",
    borderStyle: "dashed",
  },
  uploadText: {
    color: "#666",
    fontSize: 12,
    textAlign: "center",
  },
  carousel: {
    marginVertical: 20,
    width: "100%",
    height: 120,
  },
  imageRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
  },
  carouselImageWrapper: {
    width: "100%",
    height: 200,
    marginRight: 10,
    borderRadius: 10,
    overflow: "hidden",
    position: "absolute",
    // transform: [{ scale: 0.5 }],
  },
  carouselImage: {
    width: "100%",
    height: "100%",
    borderRadius: 10,
  },
  formCard: {
    backgroundColor: "#fff",
    borderRadius: 30,
    padding: 20,
    width: "100%",
    maxWidth: Platform.OS === "web" ? "100%" : 420,
    alignSelf: "center",
    marginBottom: 16,
    // shadowColor: '#000',
    // shadowOffset: { width: 0, height: 2 },
    // shadowOpacity: 0.08,
    // shadowRadius: 8,
    // elevation: 4,
  },

  // Dark mode styles
  darkFormCard: {
    backgroundColor: "#2d2d2d",
  },
  darkTitle: {
    color: "#ffffff",
  },
  darkSubtitle: {
    color: "#cccccc",
  },
  darkLabel: {
    color: "#ffffff",
  },
  darkInput: {
    backgroundColor: "#404040",
    color: "#ffffff",
    borderWidth: 1,
    borderColor: "#404040",
  },
  darkBusinessNameDisplay: {
    backgroundColor: "#404040",
    color: "#ffffff",
    borderWidth: 1,
    borderColor: "#404040",
  },
  darkTextarea: {
    backgroundColor: "#404040",
    color: "#ffffff",
    borderWidth: 1,
    borderColor: "#404040",
  },
  darkImageWrapper: {
    backgroundColor: "#404040",
  },
  darkUploadBox: {
    backgroundColor: "#404040",
    borderColor: "#555",
  },
  darkUploadText: {
    color: "#cccccc",
  },
  darkTagInput: {
    backgroundColor: "#404040",
    color: "#ffffff",
    borderWidth: 1,
    borderColor: "#404040",
  },
  darkTagItem: {
    backgroundColor: "#404040",
  },
  darkTagItemText: {
    color: "#ffffff",
  },
});