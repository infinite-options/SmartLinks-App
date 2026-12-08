// ConnectLinkScreen.js - Native web connect route (/connect) for legacy deep links
import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, SafeAreaView, ActivityIndicator, Alert } from "react-native";
import { useRoute, useNavigation, useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useDarkMode } from "../contexts/DarkModeContext";
import { USER_PROFILE_INFO_ENDPOINT, CIRCLES_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import MiniCard from "../components/MiniCard";
import { sanitizeText } from "../utils/textSanitizer";
import { getPersonalDisplayFlags } from "../utils/profileAudience";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import BottomNavBar from "../components/BottomNavBar";
import RelationshipPicker from "../components/RelationshipPicker";
import { DEFAULT_RELATIONSHIP } from "../utils/relationshipTypes";

const ConnectLinkScreen = () => {
  const { darkMode } = useDarkMode();
  const route = useRoute();
  const navigation = useNavigation();
  const [loading, setLoading] = useState(false);
  const [profileData, setProfileData] = useState(null); // scanned person
  const [myProfileData, setMyProfileData] = useState(null); // logged-in user
  const [error, setError] = useState(null);
  const [addingConnection, setAddingConnection] = useState(false);
  const [relationship, setRelationship] = useState(DEFAULT_RELATIONSHIP);

  const profileUid = route.params?.profile_uid;

  useEffect(() => {
    if (profileUid) {
      setLoading(true);
      fetchProfileData();
    } else {
      setError("No profile UID provided");
      setLoading(false);
    }
  }, [profileUid]);

  // Load logged-in user's profile + businesses on focus
  useFocusEffect(
    React.useCallback(() => {
      fetchMyData();
    }, []),
  );

  const fetchMyData = async () => {
    try {
      const profileId = await AsyncStorage.getItem("profile_uid");
      if (!profileId) return;
      const response = await fetch(`${USER_PROFILE_INFO_ENDPOINT}/${profileId}`);
      if (!response.ok) return;
      const result = await response.json();
      // Build my profile card data
      const p = result?.personal_info || {};
      const flags = getPersonalDisplayFlags(p);
      setMyProfileData({
        profile_uid: profileId,
        firstName: sanitizeText(p.profile_personal_first_name || ""),
        lastName: sanitizeText(p.profile_personal_last_name || ""),
        tagLine: sanitizeText(p.profile_personal_tag_line || p.profile_personal_tagline || ""),
        city: sanitizeText(p.profile_personal_city || ""),
        state: sanitizeText(p.profile_personal_state || ""),
        email: sanitizeText(result?.user_email || ""),
        phoneNumber: sanitizeText(p.profile_personal_phone_number || ""),
        phoneVerified: p.phone_verified === true || p.phone_verified === 1 || result.phoneVerified === true,
        profileImage: sanitizeText(p.profile_personal_image ? String(p.profile_personal_image) : ""),
        ...flags,
        imageIsPublic: Boolean(p.profile_personal_image && String(p.profile_personal_image).trim()) && flags.imageIsPublic,
      });
    } catch (e) {
      console.warn("ConnectLinkScreen - Failed to fetch my data:", e);
    }
  };

  const fetchProfileData = async () => {
    try {
      setLoading(true);
      const response = await fetch(`${USER_PROFILE_INFO_ENDPOINT}/${profileUid}`);
      if (!response.ok) {
        throw new Error("Profile not found");
      }
      const apiUser = await response.json();

      const p = apiUser?.personal_info || {};
      const flags = getPersonalDisplayFlags(p);
      const profileInfo = {
        profile_uid: profileUid,
        firstName: sanitizeText(p.profile_personal_first_name || ""),
        lastName: sanitizeText(p.profile_personal_last_name || ""),
        tagLine: sanitizeText(p.profile_personal_tag_line || p.profile_personal_tagline || ""),
        city: sanitizeText(p.profile_personal_city || ""),
        state: sanitizeText(p.profile_personal_state || ""),
        email: sanitizeText(apiUser?.user_email || ""),
        phoneNumber: sanitizeText(p.profile_personal_phone_number || ""),
        phoneVerified: p.phone_verified === true || p.phone_verified === 1 || apiUser.phoneVerified === true,
        profileImage: sanitizeText(p.profile_personal_image ? String(p.profile_personal_image) : ""),
        ...flags,
        imageIsPublic: Boolean(p.profile_personal_image && String(p.profile_personal_image).trim()) && flags.imageIsPublic,
      };

      setProfileData(profileInfo);
    } catch (err) {
      console.error("Error fetching profile:", err);
      setError(err.message || "Failed to load profile");
    } finally {
      setLoading(false);
    }
  };

  const handleAddConnection = async (relationship = null) => {
    try {
      setAddingConnection(true);
      const loggedInProfileUID = await AsyncStorage.getItem("profile_uid");

      if (!loggedInProfileUID) {
        Alert.alert("Not Logged In", "Please log in to add connections.");
        navigation.navigate("Login");
        return;
      }

      if (loggedInProfileUID === profileUid) {
        Alert.alert("Cannot Add Self", "You cannot add yourself as a connection.");
        return;
      }

      // Format current date (YYYY-MM-DD)
      const now = new Date();
      const year = now.getFullYear();
      const month = String(now.getMonth() + 1).padStart(2, "0");
      const day = String(now.getDate()).padStart(2, "0");
      const circleDate = `${year}-${month}-${day}`;

      const requestBody = {
        circle_profile_id: loggedInProfileUID,
        circle_related_person_id: profileUid,
        circle_relationship: relationship || DEFAULT_RELATIONSHIP,
        circle_date: circleDate,
      };

      const response = await fetch(CIRCLES_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      });

      if (response.ok) {
        Alert.alert("Success", "Connection added successfully!", [
          {
            text: "OK",
            onPress: () => navigation.navigate("Connect"),
          },
        ]);
      } else {
        const errorData = await response.json();
        throw new Error(errorData.message || "Failed to add connection");
      }
    } catch (err) {
      console.error("Error adding connection:", err);
      Alert.alert("Error", err.message || "Failed to add connection");
    } finally {
      setAddingConnection(false);
    }
  };

  if (loading) {
    return (
      <View style={[styles.container, darkMode && styles.darkContainer]}>
        <SmartLinksBrandHeader
          screen='connect'
          pageTitle='Connect'
          rightButton={
            <TouchableOpacity style={styles.cameraButton} onPress={() => navigation.navigate("QRScanner")}>
              <Ionicons name='camera' size={20} color='#fff' />
            </TouchableOpacity>
          }
        />
        <SafeAreaView style={[styles.safeArea, darkMode && styles.darkSafeArea]}>
          <View style={styles.loadingContainer}>
            <ActivityIndicator size='large' color='#AF52DE' />
            <Text style={[styles.loadingText, darkMode && styles.darkLoadingText]}>Loading profile...</Text>
          </View>
        </SafeAreaView>
      </View>
    );
  }

  return (
    <View style={[styles.container, darkMode && styles.darkContainer]}>
      <SmartLinksBrandHeader
        screen='connect'
        pageTitle='Connect'
        rightButton={
          <TouchableOpacity style={styles.cameraButton} onPress={() => navigation.navigate("Search")}>
            <Ionicons name='camera' size={20} color='#fff' />
          </TouchableOpacity>
        }
      />
      <SafeAreaView style={[styles.safeArea, darkMode && styles.darkSafeArea]}>
        <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent}>
          {/* Logged-in user's own profile card */}
          {myProfileData && (
            <View style={styles.myProfileCard}>
              <MiniCard user={myProfileData} />
            </View>
          )}

          {/* Divider before scanned person card */}
          {profileData && (
            <View style={styles.divider} />
          )}

          {/* Scanned person's card + Add Connection buttons (only when arriving via QR) */}
          {profileData && (
            <>
              {error ? (
                <View style={styles.errorContainer}>
                  <Text style={[styles.errorText, darkMode && styles.darkErrorText]}>{error}</Text>
                </View>
              ) : (
                <>
                  <Text style={[styles.title, darkMode && styles.darkTitle]}>Add to Your Network</Text>
                  <Text style={[styles.subtitle, darkMode && styles.darkSubtitle]}>Connect with this person</Text>

                  <View style={styles.cardContainer}>
                    <MiniCard user={profileData} />
                  </View>

                  <View style={styles.buttonContainer}>
                    <RelationshipPicker value={relationship} onChange={setRelationship} darkMode={darkMode} accentColor='#AF52DE' disabled={addingConnection} />

                    <TouchableOpacity
                      style={[styles.addButton, (addingConnection || !relationship) && styles.addButtonDisabled]}
                      onPress={() => handleAddConnection(relationship)}
                      disabled={addingConnection || !relationship}
                    >
                      {addingConnection ? <ActivityIndicator size='small' color='#fff' /> : <Text style={styles.addButtonText}>Add to Network</Text>}
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity style={styles.viewProfileButton} onPress={() => navigation.navigate("Profile", { profile_uid: profileUid })}>
                    <Text style={[styles.viewProfileText, darkMode && styles.darkViewProfileText]}>View Full Profile</Text>
                  </TouchableOpacity>
                </>
              )}
            </>
          )}
        </ScrollView>
        <BottomNavBar navigation={navigation} />
      </SafeAreaView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
  },
  darkContainer: {
    backgroundColor: "#1a1a1a",
  },
  safeArea: {
    flex: 1,
  },
  darkSafeArea: {
    backgroundColor: "#1a1a1a",
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 120,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  loadingText: {
    marginTop: 10,
    color: "#666",
  },
  darkLoadingText: {
    color: "#aaa",
  },
  errorContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  errorText: {
    color: "red",
    fontSize: 16,
    marginBottom: 20,
    textAlign: "center",
  },
  darkErrorText: {
    color: "#f87171",
  },
  title: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#333",
    marginBottom: 8,
    textAlign: "center",
  },
  darkTitle: {
    color: "#fff",
  },
  subtitle: {
    fontSize: 14,
    color: "#666",
    marginBottom: 20,
    textAlign: "center",
  },
  darkSubtitle: {
    color: "#aaa",
  },
  cardContainer: {
    marginBottom: 30,
  },
  buttonContainer: {
    gap: 12,
    marginBottom: 20,
  },
  addButton: {
    backgroundColor: "#AF52DE",
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
  },
  addButtonDisabled: {
    opacity: 0.6,
  },
  addButtonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
  },
  viewProfileButton: {
    paddingVertical: 12,
    alignItems: "center",
  },
  viewProfileText: {
    color: "#AF52DE",
    fontSize: 14,
    fontWeight: "500",
  },
  darkViewProfileText: {
    color: "#a78bfa",
  },
  button: {
    backgroundColor: "#AF52DE",
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 8,
    marginTop: 10,
  },
  buttonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
    textAlign: "center",
  },
  cameraButton: {
    padding: 4,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
  },
  myProfileCard: {
    marginBottom: 16,
  },
  divider: {
    height: 1,
    backgroundColor: "#e0e0e0",
    marginVertical: 20,
  },
});

export default ConnectLinkScreen;
