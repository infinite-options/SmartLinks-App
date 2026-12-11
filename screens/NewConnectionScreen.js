// NewConnectionScreen.js - Simple Hello World page or MiniCard display
import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, SafeAreaView, ActivityIndicator, ScrollView, Platform, TextInput, TouchableOpacity, Alert } from "react-native";
import { useRoute, useNavigation } from "@react-navigation/native";
import { useDarkMode } from "../contexts/DarkModeContext";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import MiniCard from "../components/MiniCard";
import BottomNavBar from "../components/BottomNavBar";
import { USER_PROFILE_INFO_ENDPOINT, CIRCLES_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { sanitizeText } from "../utils/textSanitizer";
import { getPersonalDisplayFlags } from "../utils/profileAudience";
import AsyncStorage from "@react-native-async-storage/async-storage";
import WebTextInput from "../components/WebTextInput";
import * as Location from "expo-location";
import { Dropdown } from "react-native-element-dropdown";
import { Ionicons } from "@expo/vector-icons";
import { publishNewConnectionOpened } from "../utils/publishNewConnectionOpened";
import { DEFAULT_RELATIONSHIP, RELATIONSHIP_OPTIONS, normalizeRelationship } from "../utils/relationshipTypes";

const NewConnectionScreen = () => {
  const { darkMode } = useDarkMode();
  const route = useRoute();
  const navigation = useNavigation();
  const [loading, setLoading] = useState(false);
  const [profileData, setProfileData] = useState(null);
  const [error, setError] = useState(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [checkingLogin, setCheckingLogin] = useState(true);
  const [loggedInUser, setLoggedInUser] = useState(null);

  // Form fields for logged-in users
  const [introducedBy, setIntroducedBy] = useState("");
  const [commentsNotes, setCommentsNotes] = useState("");
  const [meetingLocation, setMeetingLocation] = useState("");
  const [meetingEvent, setMeetingEvent] = useState("");
  const [relationship, setRelationship] = useState(DEFAULT_RELATIONSHIP);
  const [dateTimeStamp, setDateTimeStamp] = useState("");
  const [latitude, setLatitude] = useState(null);
  const [longitude, setLongitude] = useState(null);
  const [locationError, setLocationError] = useState(null);
  const [fetchingLocation, setFetchingLocation] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [existingRelationship, setExistingRelationship] = useState(null);
  const [circleUid, setCircleUid] = useState(null);
  const [checkingRelationship, setCheckingRelationship] = useState(false);
  const [qrCodeReceivedData, setQrCodeReceivedData] = useState(null); // Store received QR code data object for display
  const [ablyMessageSent, setAblyMessageSent] = useState(null); // Store Ably message sent info: { channel, message, timestamp }
  const [showDebugBlocks, setShowDebugBlocks] = useState(true); // Toggle visibility of QR Code Received and Ably Messages Sent blocks

  // Professional: Just Met … Personal: Family (utils/relationshipTypes.js)
  const relationshipOptions = RELATIONSHIP_OPTIONS;

  // Get profile_uid from route params or URL
  // Handles both /connect?profile_uid=xxx and /newconnection/xxx URLs
  const profileUid =
    route.params?.profile_uid ||
    (Platform.OS === "web" && typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("profile_uid") || window.location.pathname.split("/newconnection/")[1]?.split("?")[0] || window.location.pathname.split("/newconnection/")[1]
      : null);

  // Parse and store QR code data when received, and send Ably message
  useEffect(() => {
    const parseQRCodeDataAndSendMessage = async () => {
      let parsedData = null;

      // Check if QR code data is in route params (as JSON string)
      if (route.params?.qr_code_data) {
        try {
          parsedData = JSON.parse(route.params.qr_code_data);
          setQrCodeReceivedData(parsedData);
          console.log("✅ NewConnectionScreen - QR code data received and parsed:", parsedData);
        } catch (e) {
          console.error("❌ NewConnectionScreen - Error parsing QR code data:", e);
        }
      } else if (route.params?.profile_uid) {
        // If only profile_uid is available, create a minimal data object from route params
        parsedData = {
          type: route.params?.type || "everycircle",
          profile_uid: route.params.profile_uid,
          version: route.params?.version || "1.0",
          url: route.params?.url || `https://smartlinks360.com/newconnection/${route.params.profile_uid}`,
        };
        // Add any other params that might be present
        if (route.params?.form_switch_enabled !== undefined) {
          parsedData.form_switch_enabled = route.params.form_switch_enabled;
        }
        if (route.params?.ably_channel_name) {
          parsedData.ably_channel_name = route.params.ably_channel_name;
        }
        setQrCodeReceivedData(parsedData);
        console.log("✅ NewConnectionScreen - Created QR code data from route params:", parsedData);
      } else if (profileUid) {
        // Web: profile id often comes from the URL (see profileUid above) before React Navigation
        // injects route.params, so the branches above can leave parsedData null and skip Ably.
        const minimal = {
          type: "everycircle",
          profile_uid: profileUid,
          version: "1.0",
          url: `https://smartlinks360.com/newconnection/${profileUid}`,
        };
        setQrCodeReceivedData(minimal);
        parsedData = minimal;
        console.log("✅ NewConnectionScreen - Built QR data from profileUid (e.g. web URL path):", minimal);
      }

      const uidToMessage = parsedData?.profile_uid ?? profileUid;
      if (uidToMessage) {
        // Fire-and-forget — do not block the New Connection form on Ably connect/attach.
        void sendAblyMessage(uidToMessage);
      }
    };

    parseQRCodeDataAndSendMessage();
  }, [route.params, profileUid]);

  const sendAblyMessage = async (profileUid) => {
    if (!profileUid) {
      console.warn("⚠️ NewConnectionScreen - Cannot send Ably message: no profile_uid");
      return;
    }

    const result = await publishNewConnectionOpened(profileUid);
    if (result.ok) {
      console.log("✅ NewConnectionScreen - Ably message sent successfully to channel:", result.channel);
      setAblyMessageSent({
        channel: result.channel,
        message: result.messageData.message,
        timestamp: result.messageData.timestamp,
      });
    } else {
      setAblyMessageSent({
        channel: `/${profileUid}`,
        message: "Error: Failed to send message",
        timestamp: new Date().toISOString(),
        error: result.error,
      });
    }
  };

  // Check login status on mount
  useEffect(() => {
    checkLoginStatus();
  }, []);

  useEffect(() => {
    if (profileUid) {
      fetchProfileData();
    }
  }, [profileUid]);

  // Fetch existing relationship when user is logged in and viewing a profile
  useEffect(() => {
    if (isLoggedIn && profileUid && !checkingRelationship) {
      fetchExistingRelationship();
    }
  }, [isLoggedIn, profileUid]);

  // Fetch location when user is logged in and viewing a profile
  useEffect(() => {
    if (isLoggedIn && profileData && !fetchingLocation && latitude === null) {
      fetchCurrentLocation();
    }
  }, [isLoggedIn, profileData]);

  const handleContinue = async () => {
    try {
      setSubmitting(true);

      // Check if user is logged in
      const loggedInProfileUID = await AsyncStorage.getItem("profile_uid");
      if (!loggedInProfileUID) {
        Alert.alert("Not Logged In", "Please log in to add connections.");
        navigation.navigate("Login");
        setSubmitting(false);
        return;
      }

      // Check if trying to add self
      if (loggedInProfileUID === profileUid) {
        Alert.alert("Cannot Add Self", "You cannot add yourself as a connection.");
        setSubmitting(false);
        return;
      }

      // Format date from dateTimeStamp (YYYY-MM-DD)
      let circleDate = "";
      if (dateTimeStamp) {
        const date = new Date(dateTimeStamp);
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        circleDate = `${year}-${month}-${day}`;
      } else {
        // Fallback to current date if no timestamp
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        const day = String(now.getDate()).padStart(2, "0");
        circleDate = `${year}-${month}-${day}`;
      }

      // Format geotag from latitude and longitude
      let circleGeotag = null;
      if (latitude !== null && longitude !== null) {
        // Format as "latitude,longitude" with proper precision
        circleGeotag = `${latitude},${longitude}`;
        console.log("NewConnectionScreen - Geotag formatted:", circleGeotag);
      } else {
        console.log("NewConnectionScreen - No geotag available (latitude:", latitude, "longitude:", longitude, ")");
      }

      // Make API call - use PUT if updating, POST if creating new
      const isUpdate = circleUid !== null;
      const endpoint = isUpdate ? `${CIRCLES_ENDPOINT}/${circleUid}` : CIRCLES_ENDPOINT;
      const method = isUpdate ? "PUT" : "POST";

      // Build request body - for PUT, only include updatable fields
      const requestBody = isUpdate
        ? {
            circle_relationship: relationship || "None",
            circle_date: circleDate,
            circle_event: meetingEvent || null,
            circle_note: commentsNotes || null,
            circle_introduced_by: introducedBy || null,
            circle_geotag: circleGeotag,
          }
        : {
            circle_profile_id: loggedInProfileUID,
            circle_related_person_id: profileUid,
            circle_relationship: relationship || "None",
            circle_date: circleDate,
            circle_event: meetingEvent || null,
            circle_note: commentsNotes || null,
            circle_introduced_by: introducedBy || null,
            circle_geotag: circleGeotag,
          };

      console.log("NewConnectionScreen - Making API call:", {
        endpoint,
        method,
        isUpdate,
        requestBody,
      });

      const response = await fetch(endpoint, {
        method: method,
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      });

      console.log("NewConnectionScreen - API response status:", response.status, "ok:", response.ok);

      // Check if response is successful (200-299 range)
      const isSuccess = response.ok || (response.status >= 200 && response.status < 300);

      if (isSuccess) {
        const successMessage = isUpdate ? "Contact successfully updated" : "Contact successfully added";
        console.log("NewConnectionScreen - Success! Showing alert:", successMessage);

        // Handle web vs native differently for alerts
        if (Platform.OS === "web") {
          // On web, use window.alert and navigate immediately after
          window.alert(successMessage);
          console.log("NewConnectionScreen - Navigating to Connect page");
          navigation.navigate("Connect");
        } else {
          // On native, use Alert.alert with button callback
          Alert.alert("Success", successMessage, [
            {
              text: "OK",
              onPress: () => {
                console.log("NewConnectionScreen - Navigating to Connect page");
                // Navigate to Connect page (shows QR code and network)
                navigation.navigate("Connect");
              },
            },
          ]);
        }
      } else {
        let errorMessage = "Failed to add connection";
        try {
          const errorData = await response.json();
          errorMessage = errorData.message || errorData.error || (isUpdate ? "Failed to update connection" : "Failed to add connection");
        } catch (parseError) {
          // If response is not JSON, use status text
          errorMessage = `Error ${response.status}: ${response.statusText || (isUpdate ? "Failed to update connection" : "Failed to add connection")}`;
        }
        console.error("NewConnectionScreen - API error:", errorMessage);

        // Handle web vs native for error alerts
        if (Platform.OS === "web") {
          window.alert(`Error: ${errorMessage}`);
        } else {
          Alert.alert("Error", errorMessage);
        }
      }
    } catch (err) {
      console.error("Error adding connection:", err);
      const errorMsg = err.message || "Failed to add connection. Please try again.";

      // Handle web vs native for error alerts
      if (Platform.OS === "web") {
        window.alert(`Error: ${errorMsg}`);
      } else {
        Alert.alert("Error", errorMsg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fetchCurrentLocation = async () => {
    try {
      setFetchingLocation(true);
      setLocationError(null);

      if (Platform.OS === "web") {
        // Use browser geolocation API on web
        if (navigator.geolocation) {
          navigator.geolocation.getCurrentPosition(
            (position) => {
              setLatitude(position.coords.latitude);
              setLongitude(position.coords.longitude);
              setFetchingLocation(false);
            },
            (error) => {
              console.error("Geolocation error:", error);
              setLocationError("Failed to get location: " + error.message);
              setFetchingLocation(false);
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
          );
        } else {
          setLocationError("Geolocation is not supported by this browser");
          setFetchingLocation(false);
        }
      } else {
        // Use expo-location on native
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== "granted") {
          setLocationError("Location permission denied");
          setFetchingLocation(false);
          return;
        }

        const location = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });

        setLatitude(location.coords.latitude);
        setLongitude(location.coords.longitude);
        setFetchingLocation(false);
      }
    } catch (err) {
      console.error("Error fetching location:", err);
      setLocationError("Failed to get location");
      setFetchingLocation(false);
    }
  };

  const checkLoginStatus = async () => {
    try {
      setCheckingLogin(true);
      const userUid = await AsyncStorage.getItem("user_uid");
      const profileUid = await AsyncStorage.getItem("profile_uid");

      console.log("NewConnectionScreen - checkLoginStatus - userUid:", userUid, "profileUid:", profileUid);

      if (userUid || profileUid) {
        setIsLoggedIn(true);
        setLoggedInUser({
          user_uid: userUid,
          profile_uid: profileUid,
        });
        console.log("NewConnectionScreen - User is logged in");
      } else {
        setIsLoggedIn(false);
        setLoggedInUser(null);
        console.log("NewConnectionScreen - User is NOT logged in");
      }
    } catch (err) {
      console.error("Error checking login status:", err);
      setIsLoggedIn(false);
      setLoggedInUser(null);
    } finally {
      setCheckingLogin(false);
      console.log("NewConnectionScreen - checkLoginStatus complete, checkingLogin:", false, "isLoggedIn:", isLoggedIn);
    }
  };

  const fetchExistingRelationship = async () => {
    try {
      setCheckingRelationship(true);
      const loggedInProfileUID = await AsyncStorage.getItem("profile_uid");

      if (!loggedInProfileUID || !profileUid) {
        setExistingRelationship(null);
        setCircleUid(null);
        return;
      }

      const endpoint = `${CIRCLES_ENDPOINT}/${loggedInProfileUID}?circle_related_person_id=${profileUid}`;
      const response = await fetch(endpoint, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      });

      if (response.ok) {
        const result = await response.json();
        if (result && result.data && result.data.length > 0) {
          const relationshipData = result.data[0];
          setExistingRelationship(relationshipData);
          setCircleUid(relationshipData.circle_uid);

          // Populate form fields with existing data
          if (relationshipData.circle_relationship) {
            setRelationship(normalizeRelationship(relationshipData.circle_relationship) || relationshipData.circle_relationship);
          }
          if (relationshipData.circle_event) {
            setMeetingEvent(relationshipData.circle_event);
          }
          if (relationshipData.circle_note) {
            setCommentsNotes(relationshipData.circle_note);
          }
          if (relationshipData.circle_introduced_by) {
            setIntroducedBy(relationshipData.circle_introduced_by);
          }
          if (relationshipData.circle_date) {
            // Format date for display
            const date = new Date(relationshipData.circle_date);
            setDateTimeStamp(date.toISOString());
          }
          if (relationshipData.circle_geotag && latitude === null && longitude === null) {
            // Parse geotag (format: "latitude,longitude")
            // Only set if location hasn't been fetched yet
            const [lat, lng] = relationshipData.circle_geotag.split(",");
            if (lat && lng) {
              setLatitude(parseFloat(lat));
              setLongitude(parseFloat(lng));
            }
          }
        } else {
          setExistingRelationship(null);
          setCircleUid(null);
        }
      } else {
        setExistingRelationship(null);
        setCircleUid(null);
      }
    } catch (error) {
      console.error("Error fetching existing relationship:", error);
      setExistingRelationship(null);
      setCircleUid(null);
    } finally {
      setCheckingRelationship(false);
    }
  };

  const fetchProfileData = async () => {
    try {
      setLoading(true);
      setError(null);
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
      // Set date/time stamp when profile is loaded
      const now = new Date();
      setDateTimeStamp(now.toISOString());
    } catch (err) {
      console.error("Error fetching profile:", err);
      setError(err.message || "Failed to load profile");
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={[styles.container, darkMode && styles.darkContainer]}>
      <SmartLinksBrandHeader screen='connect' pageTitle='New Connection' />
      <SafeAreaView style={[styles.safeArea, darkMode && styles.darkSafeArea]}>
        <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent}>
          <View style={styles.cardContainer}>
            <MiniCard user={profileData} />
          </View>

          {/* Login Status Display */}
          {/* <View style={[styles.loginStatusContainer, darkMode && styles.darkLoginStatusContainer]}>
            {checkingLogin ? (
              <Text style={[styles.loginStatusText, darkMode && styles.darkLoginStatusText]}>Checking login status...</Text>
            ) : (
              <>
                <Text style={[styles.loginStatusLabel, darkMode && styles.darkLoginStatusLabel]}>Login Status:</Text>
                <View style={[styles.loginStatusBadge, isLoggedIn ? styles.loggedInBadge : styles.loggedOutBadge]}>
                  <Text style={styles.loginStatusBadgeText}>{isLoggedIn ? "Logged In" : "Not Logged In"}</Text>
                </View>
                {isLoggedIn && loggedInUser && (
                  <View style={styles.userInfoContainer}>
                    {loggedInUser.user_uid && <Text style={[styles.userInfoText, darkMode && styles.darkUserInfoText]}>User UID: {loggedInUser.user_uid}</Text>}
                    {loggedInUser.profile_uid && <Text style={[styles.userInfoText, darkMode && styles.darkUserInfoText]}>Profile UID: {loggedInUser.profile_uid}</Text>}
                  </View>
                )}
              </>
            )}
          </View> */}

          {loading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size='large' color='#AF52DE' />
              <Text style={[styles.loadingText, darkMode && styles.darkLoadingText]}>Loading profile...</Text>
            </View>
          ) : error ? (
            <View style={styles.errorContainer}>
              <Text style={[styles.errorText, darkMode && styles.darkErrorText]}>{error}</Text>
              <Text style={[styles.helloText, darkMode && styles.darkHelloText]}>Hello World</Text>
            </View>
          ) : profileData ? (
            <>
              {/* Login/SignUp buttons for non-logged-in users */}
              {(() => {
                const shouldShowAuth = !checkingLogin && !isLoggedIn;
                console.log("NewConnectionScreen - Render check:", {
                  checkingLogin,
                  isLoggedIn,
                  shouldShowAuth,
                  hasProfileData: !!profileData,
                });
                return shouldShowAuth ? (
                  <View style={[styles.authContainer, darkMode && styles.darkAuthContainer]}>
                    <Text style={[styles.authTitle, darkMode && styles.darkAuthTitle]}>Connect with {profileData.firstName}</Text>
                    <Text style={[styles.authSubtitle, darkMode && styles.darkAuthSubtitle]}>Sign in or create an account to add this person to your network</Text>

                    <TouchableOpacity
                      style={[styles.authButton, styles.loginButton, darkMode && styles.darkLoginButton]}
                      onPress={() => {
                        if (profileUid) {
                          AsyncStorage.setItem("referral_uid", profileUid).catch(() => {});
                        }
                        navigation.navigate("Login", {
                          returnToNewConnection: true,
                          profile_uid: profileUid,
                          referralProfileUid: profileUid,
                        });
                      }}
                    >
                      <Text style={styles.authButtonText}>Login</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.authButton, styles.signupButton, darkMode && styles.darkSignupButton]}
                      onPress={() => {
                        if (profileUid) {
                          AsyncStorage.setItem("referral_uid", profileUid).catch(() => {});
                        }
                        navigation.navigate("SignUp", {
                          referralProfileUid: profileUid,
                          returnToNewConnection: true,
                          profile_uid: profileUid,
                        });
                      }}
                    >
                      <Text style={styles.authButtonText}>Sign Up</Text>
                    </TouchableOpacity>
                  </View>
                ) : null;
              })()}

              {/* Form fields for logged-in users */}
              {isLoggedIn && (
                <View style={[styles.formContainer, darkMode && styles.darkFormContainer]}>
                  <Text style={[styles.formTitle, darkMode && styles.darkFormTitle]}>Connection Details</Text>

                  {/* Already Connected indicator */}
                  {existingRelationship && (
                    <View style={[styles.alreadyConnectedContainer, darkMode && styles.darkAlreadyConnectedContainer]}>
                      <Text style={[styles.alreadyConnectedText, darkMode && styles.darkAlreadyConnectedText]}>Already Connected</Text>
                    </View>
                  )}

                  {/* Date Time Stamp */}
                  <View style={styles.fieldContainer}>
                    <Text style={[styles.fieldLabel, darkMode && styles.darkFieldLabel]}>Date Time Stamp:</Text>
                    <Text style={[styles.fieldValue, darkMode && styles.darkFieldValue]}>{dateTimeStamp ? new Date(dateTimeStamp).toLocaleString() : "Not set"}</Text>
                  </View>

                  {/* Geo Location */}
                  <View style={styles.fieldContainer}>
                    <Text style={[styles.fieldLabel, darkMode && styles.darkFieldLabel]}>Geo Location:</Text>
                    {fetchingLocation ? (
                      <View style={styles.locationLoading}>
                        <ActivityIndicator size='small' color='#AF52DE' />
                        <Text style={[styles.locationText, darkMode && styles.darkLocationText]}>Fetching location...</Text>
                      </View>
                    ) : locationError ? (
                      <Text style={[styles.errorText, darkMode && styles.darkErrorText]}>{locationError}</Text>
                    ) : latitude !== null && longitude !== null ? (
                      <Text style={[styles.locationText, darkMode && styles.darkLocationText]}>
                        Latitude: {latitude.toFixed(6)}, Longitude: {longitude.toFixed(6)}
                      </Text>
                    ) : (
                      <Text style={[styles.locationText, darkMode && styles.darkLocationText]}>Location not available</Text>
                    )}
                  </View>

                  {/* Relationship */}
                  <View style={styles.fieldContainer}>
                    <Text style={[styles.fieldLabel, darkMode && styles.darkFieldLabel]}>Relationship:</Text>
                    <Dropdown
                      style={[styles.dropdown, darkMode && styles.darkDropdown]}
                      data={relationshipOptions}
                      labelField='label'
                      valueField='value'
                      placeholder='Select relationship'
                      placeholderTextColor={darkMode ? "#666" : "#999"}
                      value={relationship}
                      onChange={(item) => setRelationship(item.value)}
                      containerStyle={[styles.dropdownContainer, darkMode && styles.darkDropdownContainer]}
                      itemTextStyle={[styles.dropdownItemText, darkMode && styles.darkDropdownItemText]}
                      selectedTextStyle={[styles.dropdownSelectedText, darkMode && styles.darkDropdownSelectedText]}
                      activeColor={darkMode ? "#404040" : "#f0f0f0"}
                      maxHeight={250}
                      renderItem={(item) => (
                        <View style={styles.dropdownItem}>
                          <Text style={[styles.dropdownItemText, darkMode && styles.darkDropdownItemText]}>{item.label}</Text>
                        </View>
                      )}
                      flatListProps={{
                        nestedScrollEnabled: true,
                        ItemSeparatorComponent: () => <View style={[styles.dropdownSeparator, darkMode && styles.darkDropdownSeparator]} />,
                      }}
                    />
                  </View>

                  {/* Introduced By */}
                  <View style={styles.fieldContainer}>
                    <Text style={[styles.fieldLabel, darkMode && styles.darkFieldLabel]}>Introduced By:</Text>
                    <WebTextInput
                      style={[styles.textInput, darkMode && styles.darkTextInput]}
                      value={introducedBy}
                      onChangeText={setIntroducedBy}
                      placeholder='Enter who introduced you to this person'
                      placeholderTextColor={darkMode ? "#666" : "#999"}
                    />
                  </View>

                  {/* Meeting Location */}
                  <View style={styles.fieldContainer}>
                    <Text style={[styles.fieldLabel, darkMode && styles.darkFieldLabel]}>Meeting Location:</Text>
                    <WebTextInput
                      style={[styles.textInput, darkMode && styles.darkTextInput]}
                      value={meetingLocation}
                      onChangeText={setMeetingLocation}
                      placeholder='Enter where you met this person'
                      placeholderTextColor={darkMode ? "#666" : "#999"}
                    />
                  </View>

                  {/* Meeting Event */}
                  <View style={styles.fieldContainer}>
                    <Text style={[styles.fieldLabel, darkMode && styles.darkFieldLabel]}>Meeting Event:</Text>
                    <WebTextInput
                      style={[styles.textInput, darkMode && styles.darkTextInput]}
                      value={meetingEvent}
                      onChangeText={setMeetingEvent}
                      placeholder='Enter the event where you met'
                      placeholderTextColor={darkMode ? "#666" : "#999"}
                    />
                  </View>

                  {/* Comments, Notes, Reminder */}
                  <View style={styles.fieldContainer}>
                    <Text style={[styles.fieldLabel, darkMode && styles.darkFieldLabel]}>Comments, Notes, Reminder:</Text>
                    <WebTextInput
                      style={[styles.textArea, darkMode && styles.darkTextInput]}
                      value={commentsNotes}
                      onChangeText={setCommentsNotes}
                      placeholder='Enter any comments, notes, or reminders about this connection'
                      placeholderTextColor={darkMode ? "#666" : "#999"}
                      multiline
                      numberOfLines={4}
                    />
                  </View>

                  {/* Continue/Update Button */}
                  <TouchableOpacity style={[styles.continueButton, darkMode && styles.darkContinueButton, submitting && styles.continueButtonDisabled]} onPress={handleContinue} disabled={submitting}>
                    {submitting ? <ActivityIndicator size='small' color='#fff' /> : <Text style={styles.continueButtonText}>{existingRelationship ? "Update" : "Continue"}</Text>}
                  </TouchableOpacity>
                </View>
              )}
            </>
          ) : (
            <View style={styles.content}>
              <Text style={[styles.helloText, darkMode && styles.darkHelloText]}>Hello World</Text>
            </View>
          )}

          {/* Toggle and Debug blocks: QR Code Received + Ably Messages Sent */}
          <View style={[styles.debugToggleRow, { backgroundColor: "rgba(202, 158, 108, 0.51)" }]}>
            <Text style={[styles.debugToggleLabel, darkMode && styles.darkDebugToggleLabel]}>{showDebugBlocks ? "Hide" : "Show"} QR / ABLY DEBUG</Text>
            <TouchableOpacity
              onPress={() => setShowDebugBlocks((prev) => !prev)}
              style={[styles.eyeToggleButton, darkMode && styles.darkEyeToggleButton]}
              accessibilitylabel={showDebugBlocks ? "Hide debug blocks" : "Show debug blocks"}
            >
              <Ionicons name={showDebugBlocks ? "eye-off-outline" : "eye-outline"} size={24} color={darkMode ? "#e0e0e0" : "#333"} />
            </TouchableOpacity>
          </View>
          {showDebugBlocks && (
            <>
              {/* Display QR Code Received Block */}
              {qrCodeReceivedData && (
                <View style={[styles.qrCodeReceivedContainer, darkMode && styles.darkQrCodeReceivedContainer]}>
                  <Text style={[styles.qrCodeReceivedTitle, darkMode && styles.darkQrCodeReceivedTitle]}>📥 QR Code Received:</Text>
                  <View style={[styles.qrCodeReceivedContent, darkMode && styles.darkQrCodeReceivedContent]}>
                    {Object.entries(qrCodeReceivedData).map(([key, value]) => (
                      <View key={key} style={styles.qrCodeReceivedRow}>
                        <Text style={[styles.qrCodeReceivedKey, darkMode && styles.darkQrCodeReceivedKey]}>{key}:</Text>
                        <Text style={[styles.qrCodeReceivedValue, darkMode && styles.darkQrCodeReceivedValue]}>{typeof value === "object" ? JSON.stringify(value) : String(value)}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {/* Display Ably Messages Sent Block */}
              <View style={[styles.ablyMessageContainer, darkMode && styles.darkAblyMessageContainer]}>
                <Text style={[styles.ablyMessageTitle, darkMode && styles.darkAblyMessageTitle]}>📤 Ably Messages Sent:</Text>
                <View style={[styles.ablyMessageContent, darkMode && styles.darkAblyMessageContent]}>
                  {ablyMessageSent ? (
                    <>
                      <View style={styles.ablyMessageRow}>
                        <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Channel:</Text>
                        <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>{ablyMessageSent.channel}</Text>
                      </View>
                      <View style={styles.ablyMessageRow}>
                        <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Message:</Text>
                        <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>{ablyMessageSent.message}</Text>
                      </View>
                      <View style={styles.ablyMessageRow}>
                        <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Timestamp:</Text>
                        <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>{new Date(ablyMessageSent.timestamp).toLocaleString()}</Text>
                      </View>
                      {ablyMessageSent.error && (
                        <View style={styles.ablyMessageRow}>
                          <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Error:</Text>
                          <Text style={[styles.ablyMessageValue, { color: "#ef4444" }]}>{ablyMessageSent.error}</Text>
                        </View>
                      )}
                    </>
                  ) : (
                    <View style={styles.ablyMessageRow}>
                      <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue, { fontStyle: "italic", color: "#999" }]}>No message sent yet. Waiting for QR code scan...</Text>
                    </View>
                  )}
                  {qrCodeReceivedData?.profile_uid && (
                    <View style={styles.ablyMessageRow}>
                      <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Target Channel:</Text>
                      <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>/{qrCodeReceivedData.profile_uid}</Text>
                    </View>
                  )}
                  <View style={styles.ablyMessageRow}>
                    <Text style={[styles.ablyMessageKey, darkMode && styles.darkAblyMessageKey]}>Ably API Key:</Text>
                    <Text style={[styles.ablyMessageValue, darkMode && styles.darkAblyMessageValue]}>Token auth via /api/v1/ably/token</Text>
                  </View>
                </View>
              </View>
            </>
          )}
        </ScrollView>
        {isLoggedIn && <BottomNavBar navigation={navigation} />}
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
    paddingBottom: 120, // Extra padding to ensure content is visible above BottomNavBar
  },
  content: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    minHeight: 400,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    minHeight: 400,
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
    minHeight: 400,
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
  cardContainer: {
    marginTop: 20,
    marginBottom: 15,
  },
  debugToggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 16,
    marginBottom: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: "#f5f5f5",
    borderRadius: 8,
    width: "100%",
  },
  darkDebugToggleRow: {
    backgroundColor: "#2a2a2a",
  },
  debugToggleLabel: {
    fontWeight: "300",
    fontSize: 20,
    textAlign: "center",
    flex: 1,
    borderRadius: 8,
    padding: 10,
  },
  darkDebugToggleLabel: {
    color: "#b0b0b0",
  },
  eyeToggleButton: {
    padding: 8,
  },
  darkEyeToggleButton: {
    padding: 8,
  },
  qrCodeReceivedContainer: {
    marginTop: 16,
    marginBottom: 16,
    padding: 12,
    backgroundColor: "#f0f8ff",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#4a90e2",
    width: "100%",
  },
  darkQrCodeReceivedContainer: {
    backgroundColor: "#1a2332",
    borderColor: "#4a90e2",
  },
  qrCodeReceivedTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#2c5282",
    marginBottom: 10,
  },
  darkQrCodeReceivedTitle: {
    color: "#90cdf4",
  },
  qrCodeReceivedContent: {
    backgroundColor: "#ffffff",
    borderRadius: 4,
    padding: 10,
    borderWidth: 1,
    borderColor: "#cbd5e0",
  },
  darkQrCodeReceivedContent: {
    backgroundColor: "#0f172a",
    borderColor: "#334155",
  },
  qrCodeReceivedRow: {
    flexDirection: "row",
    marginBottom: 8,
    flexWrap: "wrap",
  },
  qrCodeReceivedKey: {
    fontSize: 12,
    fontWeight: "600",
    color: "#4a5568",
    marginRight: 8,
    minWidth: 120,
  },
  darkQrCodeReceivedKey: {
    color: "#cbd5e0",
  },
  qrCodeReceivedValue: {
    fontSize: 12,
    fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    color: "#1a202c",
    flex: 1,
  },
  darkQrCodeReceivedValue: {
    color: "#e2e8f0",
  },
  ablyMessageContainer: {
    marginTop: 16,
    marginBottom: 16,
    padding: 12,
    backgroundColor: "#f0fdf4",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#22c55e",
    width: "100%",
  },
  darkAblyMessageContainer: {
    backgroundColor: "#1a2e1a",
    borderColor: "#22c55e",
  },
  ablyMessageTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#166534",
    marginBottom: 10,
  },
  darkAblyMessageTitle: {
    color: "#86efac",
  },
  ablyMessageContent: {
    backgroundColor: "#ffffff",
    borderRadius: 4,
    padding: 10,
    borderWidth: 1,
    borderColor: "#cbd5e0",
  },
  darkAblyMessageContent: {
    backgroundColor: "#0f172a",
    borderColor: "#334155",
  },
  ablyMessageRow: {
    flexDirection: "row",
    marginBottom: 8,
    flexWrap: "wrap",
  },
  ablyMessageKey: {
    fontSize: 12,
    fontWeight: "600",
    color: "#4a5568",
    marginRight: 8,
    minWidth: 100,
  },
  darkAblyMessageKey: {
    color: "#cbd5e0",
  },
  ablyMessageValue: {
    fontSize: 12,
    fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    color: "#1a202c",
    flex: 1,
  },
  darkAblyMessageValue: {
    color: "#e2e8f0",
  },
  helloText: {
    fontSize: 32,
    fontWeight: "bold",
    color: "#333",
  },
  darkHelloText: {
    color: "#fff",
  },
  loginStatusContainer: {
    backgroundColor: "#f5f5f5",
    padding: 15,
    borderRadius: 8,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: "#e0e0e0",
  },
  darkLoginStatusContainer: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  loginStatusLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#666",
    marginBottom: 8,
  },
  darkLoginStatusLabel: {
    color: "#aaa",
  },
  loginStatusText: {
    fontSize: 14,
    color: "#666",
  },
  darkLoginStatusText: {
    color: "#aaa",
  },
  loginStatusBadge: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 6,
    alignSelf: "flex-start",
    marginBottom: 8,
  },
  loggedInBadge: {
    backgroundColor: "#4caf50",
  },
  loggedOutBadge: {
    backgroundColor: "#f44336",
  },
  loginStatusBadgeText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "600",
  },
  userInfoContainer: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#e0e0e0",
  },
  userInfoText: {
    fontSize: 12,
    color: "#666",
    marginTop: 4,
  },
  darkUserInfoText: {
    color: "#aaa",
  },
  formContainer: {
    marginTop: 30,
    padding: 20,
    backgroundColor: "#f9f9f9",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#e0e0e0",
  },
  darkFormContainer: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  formTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#333",
    marginBottom: 20,
  },
  darkFormTitle: {
    color: "#fff",
  },
  fieldContainer: {
    marginBottom: 20,
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#333",
    marginBottom: 8,
  },
  darkFieldLabel: {
    color: "#ccc",
  },
  fieldValue: {
    fontSize: 14,
    color: "#666",
    fontFamily: Platform.OS === "web" ? "monospace" : "monospace",
  },
  darkFieldValue: {
    color: "#aaa",
  },
  locationLoading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  locationText: {
    fontSize: 14,
    color: "#666",
    fontFamily: Platform.OS === "web" ? "monospace" : "monospace",
  },
  darkLocationText: {
    color: "#aaa",
  },
  textInput: {
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 8,
    padding: 12,
    fontSize: 14,
    backgroundColor: "#fff",
    justifyContent: "left",
    color: "#333",
  },
  darkTextInput: {
    backgroundColor: "#1a1a1a",
    borderColor: "#404040",
    color: "#fff",
  },
  textArea: {
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 8,
    padding: 12,
    fontSize: 14,
    backgroundColor: "#fff",
    color: "#333",
    minHeight: 100,
    textAlignVertical: "top",
  },
  continueButton: {
    backgroundColor: "#FF9500",
    paddingVertical: 12,
    paddingHorizontal: 30,
    borderRadius: 25,
    minWidth: 100,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    marginTop: 20,
    marginBottom: 10,
  },
  darkContinueButton: {
    backgroundColor: "#FF9500",
  },
  continueButtonDisabled: {
    opacity: 0.6,
  },
  continueButtonText: {
    color: "#fff",
    fontWeight: "bold",
    fontSize: 16,
  },
  alreadyConnectedContainer: {
    backgroundColor: "#e8f5e9",
    padding: 12,
    borderRadius: 8,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: "#4caf50",
  },
  darkAlreadyConnectedContainer: {
    backgroundColor: "#1b5e20",
    borderColor: "#66bb6a",
  },
  alreadyConnectedText: {
    color: "#2e7d32",
    fontSize: 16,
    fontWeight: "600",
    textAlign: "center",
  },
  darkAlreadyConnectedText: {
    color: "#81c784",
  },
  dropdown: {
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 8,
    padding: 12,
    backgroundColor: "#fff",
    minHeight: 48,
  },
  darkDropdown: {
    backgroundColor: "#1a1a1a",
    borderColor: "#404040",
  },
  dropdownContainer: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#ccc",
    backgroundColor: "#fff",
    zIndex: 1000,
    ...(Platform.OS === "web" && {
      boxShadow: "0px 2px 4px 0px rgba(0, 0, 0, 0.1)",
    }),
  },
  darkDropdownContainer: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  dropdownItem: {
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  dropdownItemText: {
    fontSize: 16,
    color: "#333",
  },
  darkDropdownItemText: {
    color: "#fff",
  },
  dropdownSelectedText: {
    fontSize: 16,
    color: "#333",
  },
  darkDropdownSelectedText: {
    color: "#fff",
  },
  dropdownSeparator: {
    height: 1,
    backgroundColor: "#e0e0e0",
  },
  darkDropdownSeparator: {
    backgroundColor: "#404040",
  },
  authContainer: {
    marginTop: 30,
    padding: 20,
    backgroundColor: "#f9f9f9",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#e0e0e0",
  },
  darkAuthContainer: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  authTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#333",
    marginBottom: 8,
    textAlign: "center",
  },
  darkAuthTitle: {
    color: "#fff",
  },
  authSubtitle: {
    fontSize: 14,
    color: "#666",
    marginBottom: 20,
    textAlign: "center",
  },
  darkAuthSubtitle: {
    color: "#aaa",
  },
  authButton: {
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
    marginBottom: 12,
  },
  loginButton: {
    backgroundColor: "#AF52DE",
  },
  darkLoginButton: {
    backgroundColor: "#AF52DE",
  },
  signupButton: {
    backgroundColor: "#FF9500",
  },
  darkSignupButton: {
    backgroundColor: "#FF9500",
  },
  authButtonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
  },
});

export default NewConnectionScreen;
