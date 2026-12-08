import React, { useCallback, useEffect, useState } from "react";
import { Alert, BackHandler, Modal, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "@react-navigation/native";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import BottomNavBar from "../components/BottomNavBar";
import ScannedProfilePopup from "../components/ScannedProfilePopup";
import { API_BASE_URL, CIRCLES_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { addScannedCircleConnection } from "../utils/addScannedCircleConnection";
import { fetchPublicProfileCard } from "../utils/fetchPublicProfileCard";
import { savePendingScanConnection, loadPendingScanConnection } from "../utils/pendingScanConnection";
import { upsertReferralNetworkRelationship } from "../utils/searchReferralProfiles";
import { normalizeRelationship } from "../utils/relationshipTypes";
import { buildCircleReminder } from "../utils/circleReminder";
import { reportScanPathCookieSuppress } from "../utils/cookieConsent";
import { publishNewConnectionOpened } from "../utils/publishNewConnectionOpened";
import { resolveScannerProfileUid } from "../utils/ensureSessionProfileUid";
import { useDarkMode } from "../contexts/DarkModeContext";

const PLACEHOLDER_PROFILE = (profileUid) => ({
  profile_uid: profileUid,
  firstName: "",
  lastName: "",
  tagLine: "",
  email: "",
  phoneNumber: "",
  profileImage: "",
  city: "",
  state: "",
  imageIsPublic: false,
});

function leaveConnectionDetails(navigation) {
  if (navigation?.canGoBack?.()) {
    navigation.goBack();
    return;
  }
  navigation.replace("Profile");
}

export default function ConnectWithMeScreen({ navigation, route }) {
  const { darkMode } = useDarkMode();
  const {
    profileUid,
    profileData: initialProfileData,
    mode = "scan",
    title,
    actionLabel,
    relationshipRequired = false,
    initialData: routeInitialData = null,
    circleUid = null,
    scannerIsNewSignup = false,
  } = route.params || {};

  const isEditMode = mode === "edit";
  const isQrScanPath = mode === "guest" || mode === "scan";
  const [profileData, setProfileData] = useState(initialProfileData || (profileUid ? PLACEHOLDER_PROFILE(profileUid) : null));
  const [loadingProfile, setLoadingProfile] = useState(!initialProfileData && !!profileUid);
  const [formInitialData, setFormInitialData] = useState(routeInitialData);
  const [saving, setSaving] = useState(false);
  const [isChanged, setIsChanged] = useState(false);
  const [showUnsavedChangesModal, setShowUnsavedChangesModal] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState(null);

  useFocusEffect(
    useCallback(() => {
      if (!isQrScanPath) return undefined;
      reportScanPathCookieSuppress(true);
      return () => reportScanPathCookieSuppress(false);
    }, [isQrScanPath]),
  );

  // Always resolve by profileUid when params omit profileData (web linking only keeps serializable params).
  useEffect(() => {
    if (!profileUid) {
      setLoadingProfile(false);
      return;
    }
    if (initialProfileData) {
      setProfileData(initialProfileData);
      setLoadingProfile(false);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoadingProfile(true);
      try {
        const card = await fetchPublicProfileCard(profileUid);
        if (!cancelled) setProfileData(card);
      } catch (error) {
        console.error("ConnectWithMeScreen - failed to load profile:", error);
        if (!cancelled) {
          // Guest QR: return to ScanLanding with auth UI instead of a blank white card
          // (common when userprofileinfo requires JWT and the visitor has no session).
          if (mode === "guest" && profileUid) {
            navigation.replace("ScanLanding", {
              profile_uid: profileUid,
              profileLoadFailed: true,
            });
          } else {
            Alert.alert("Error", "Could not load profile. Please try again.");
            leaveConnectionDetails(navigation);
          }
        }
      } finally {
        if (!cancelled) setLoadingProfile(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profileUid, initialProfileData, navigation]);

  // Guest QR: restore pending notes from AsyncStorage (do not put draft objects in the web URL).
  useEffect(() => {
    if (routeInitialData) {
      setFormInitialData(routeInitialData);
      return;
    }
    if (mode !== "guest" || !profileUid) return;
    let cancelled = false;
    (async () => {
      try {
        const draft = await loadPendingScanConnection();
        if (cancelled || !draft || draft.relatedProfileUid !== profileUid) return;
        setFormInitialData({
          relationship: draft.relationship,
          date: draft.date,
          event: draft.event,
          note: draft.note,
          city: draft.city,
          state: draft.state,
          introducedBy: draft.introducedBy,
        });
      } catch (_) {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, profileUid, routeInitialData]);

  const requestLeave = useCallback(
    (destination = null) => {
      if (isEditMode && isChanged) {
        setPendingNavigation(destination);
        setShowUnsavedChangesModal(true);
        return;
      }
      if (destination) {
        navigation.navigate(destination);
        return;
      }
      leaveConnectionDetails(navigation);
    },
    [isEditMode, isChanged, navigation],
  );

  useEffect(() => {
    if (!isEditMode) return undefined;
    const handleBackPress = () => {
      if (isChanged) {
        setPendingNavigation(null);
        setShowUnsavedChangesModal(true);
        return true;
      }
      if (!navigation.canGoBack()) {
        leaveConnectionDetails(navigation);
        return true;
      }
      return false;
    };
    if (Platform.OS === "android") {
      const sub = BackHandler.addEventListener("hardwareBackPress", handleBackPress);
      return () => sub.remove();
    }
    return undefined;
  }, [isEditMode, isChanged, navigation]);

  const navigateAfterScanSave = useCallback(
    (connectionData, circleUid = null) => {
      const relationship =
        typeof connectionData === "string" ? connectionData : connectionData?.relationship ?? null;
      navigation.navigate({
        name: "Profile",
        params: {
          profile_uid: profileUid,
          connectionSaved: true,
          ...(circleUid ? { circleUid } : {}),
          ...(relationship ? { relationship } : {}),
        },
        merge: true,
      });
    },
    [navigation, profileUid],
  );

  const handleScanSave = useCallback(
    async (connectionData) => {
      if (!profileUid) return false;

      // Show the scanned profile immediately; persist the circle write in the background.
      navigateAfterScanSave(connectionData);

      void (async () => {
        const result = await addScannedCircleConnection(profileUid, connectionData);
        if (!result.ok) {
          if (result.error && result.error !== "not_logged_in" && result.error !== "self") {
            Alert.alert("Error", result.error || "Failed to add connection.");
          }
          return;
        }

        if (result.circleUid) {
          navigateAfterScanSave(connectionData, result.circleUid);
        }

        // Notify QR owner so Exchange Contact Info can open Connect With Me for this scanner.
        // (Open-time notify may have been missed if the owner wasn't on the Connect tab yet.)
        try {
          const scannerProfileUid = await resolveScannerProfileUid();
          if (scannerProfileUid) {
            void publishNewConnectionOpened(profileUid, {
              message: "New Connection",
              scannerProfileUid,
              scannerIsNewSignup: Boolean(scannerIsNewSignup),
            }).catch(() => {});
          }
        } catch (_) {
          /* best-effort */
        }
      })();

      return true;
    },
    [profileUid, navigateAfterScanSave, scannerIsNewSignup],
  );

  const handleGuestSave = useCallback(
    async (connectionData) => {
      if (!profileUid) return false;
      await savePendingScanConnection(profileUid, connectionData);
      await AsyncStorage.setItem("referral_uid", profileUid);
      navigation.navigate("ScanLanding", { profile_uid: profileUid, notesCommitted: true });
      return true;
    },
    [profileUid, navigation],
  );

  const handleEditSave = useCallback(
    async (connectionData) => {
      const loggedInProfileUID = await AsyncStorage.getItem("profile_uid");
      if (!loggedInProfileUID) {
        Alert.alert("Error", "User profile not found. Please try again.");
        return false;
      }
      if (!profileUid) {
        Alert.alert("Error", "Profile information not found.");
        return false;
      }

      const selectedRelationship = normalizeRelationship(connectionData?.relationship);
      if (!selectedRelationship) {
        Alert.alert("Required", "Please select a relationship type.");
        return false;
      }

      const circleDate =
        connectionData?.date?.trim() ||
        (() => {
          const now = new Date();
          return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        })();

      const cityValue = String(connectionData?.city ?? "").trim();
      const stateValue = String(connectionData?.state ?? "").trim();
      const eventValue = String(connectionData?.event ?? "").trim();
      const noteValue = String(connectionData?.note ?? "").trim();
      const introducedByValue = String(connectionData?.introducedBy ?? "").trim();

      const payload = {
        circle_relationship: selectedRelationship,
        circle_date: circleDate,
        circle_event: eventValue || null,
        circle_note: noteValue || null,
        circle_city: cityValue || null,
        circle_state: stateValue || null,
        circle_introduced_by: introducedByValue || null,
        circle_reminder: buildCircleReminder(connectionData?.remindFollowUp),
      };

      if (__DEV__) {
        console.log("ConnectWithMeScreen - connectionData:", connectionData);
        console.log("ConnectWithMeScreen - PUT/POST payload:", payload);
      }

      let savedCircleUid = circleUid;

      if (circleUid) {
        const response = await fetch(`${CIRCLES_ENDPOINT}/${circleUid}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result.message || "Failed to update connection");
        }
      } else {
        let circleNumNodes = null;
        try {
          const pathResponse = await fetch(`${API_BASE_URL}/api/connections_path/${loggedInProfileUID}/${profileUid}`);
          if (pathResponse.ok) {
            const pathData = await pathResponse.json();
            const combinedPath = pathData.combined_path || "";
            if (combinedPath) {
              const nodes = combinedPath.split(",").filter((n) => n.trim());
              circleNumNodes = Math.max(0, nodes.length - 2) + 1;
            }
          }
        } catch (err) {
          console.warn("ConnectWithMeScreen - could not fetch connections_path:", err);
        }

        const requestBody = {
          circle_profile_id: loggedInProfileUID,
          circle_related_person_id: profileUid,
          circle_date: circleDate,
          ...payload,
          ...(circleNumNodes !== null && { circle_num_nodes: circleNumNodes }),
        };

        const response = await fetch(CIRCLES_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(requestBody),
        });
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result.message || "Failed to save connection");
        }
        savedCircleUid = result?.data?.circle_uid || result?.circle_uid || savedCircleUid;
      }

      await upsertReferralNetworkRelationship(profileUid, selectedRelationship);

      setIsChanged(false);
      Alert.alert("Success", "Connection details saved.", [
        {
          text: "OK",
          onPress: () => {
            navigation.navigate({
              name: "Profile",
              params: {
                profile_uid: profileUid,
                connectionSaved: true,
                circleUid: savedCircleUid,
                relationship: selectedRelationship,
              },
              merge: true,
            });
            navigation.goBack();
          },
        },
      ]);
      return true;
    },
    [profileUid, circleUid, navigation],
  );

  const handleAddConnection = useCallback(
    async (connectionData) => {
      if (saving) return false;
      setSaving(true);
      try {
        if (mode === "guest") {
          return await handleGuestSave(connectionData);
        }
        if (mode === "edit") {
          return await handleEditSave(connectionData);
        }
        return await handleScanSave(connectionData);
      } catch (error) {
        console.error("ConnectWithMeScreen - save failed:", error);
        Alert.alert("Error", error.message || "Failed to save connection details. Please try again.");
        return false;
      } finally {
        setSaving(false);
      }
    },
    [saving, mode, handleGuestSave, handleEditSave, handleScanSave],
  );

  const headerTitle = title || "Connect With Me";
  const resolvedActionLabel = saving && mode === "guest" ? "Saving…" : actionLabel || "Add to Circles";
  // Guest QR flow: no dismiss — user must Add to Circles, then auth / No thanks on ScanLanding.
  const lockToComplete = mode === "guest";
  const footerInset = isEditMode ? 72 : 0;

  return (
    <SafeAreaView style={styles.safeArea} edges={["left", "right", "bottom"]}>
      <SmartLinksBrandHeader
        screen='connect'
        pageTitle={headerTitle}
        onBackPress={lockToComplete ? undefined : () => requestLeave(null)}
      />
      <View style={styles.formContainer}>
        <ScannedProfilePopup
          variant='screen'
          hideHeader
          hideCloseButton={lockToComplete}
          visible
          profileData={profileData}
          loadingProfile={loadingProfile}
          onClose={() => {
            if (!lockToComplete) requestLeave(null);
          }}
          onAddConnection={handleAddConnection}
          initialData={formInitialData}
          actionLabel={resolvedActionLabel}
          title={headerTitle}
          relationshipRequired={relationshipRequired}
          onDirtyChange={isEditMode ? setIsChanged : undefined}
          contentBottomInset={footerInset}
          autofillMeetingLocation={!isEditMode}
          warnCloseWithoutCircles={mode === "scan"}
        />
      </View>

      {isEditMode ? (
        <View style={styles.footerWrap}>
          <BottomNavBar
            navigation={navigation}
            onBeforeNavigate={(destination) => {
              if (isChanged) {
                setPendingNavigation(destination);
                setShowUnsavedChangesModal(true);
                return false;
              }
              return true;
            }}
          />
        </View>
      ) : null}

      {isEditMode ? (
        <Modal
          visible={showUnsavedChangesModal}
          transparent
          animationType='fade'
          onRequestClose={() => {
            setShowUnsavedChangesModal(false);
            setPendingNavigation(null);
          }}
        >
          <View style={styles.modalOverlay}>
            <View style={[styles.modalContainer, darkMode && styles.darkModalContainer]}>
              <Text style={[styles.modalText, darkMode && styles.darkModalText]}>
                You have unsaved changes. Are you sure you want to leave this page?
              </Text>
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={[styles.modalButton, styles.modalButtonSecondary]}
                  onPress={() => {
                    setShowUnsavedChangesModal(false);
                    setPendingNavigation(null);
                  }}
                >
                  <Text style={styles.modalButtonText}>No</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalButton, darkMode && styles.darkModalButton]}
                  onPress={() => {
                    setShowUnsavedChangesModal(false);
                    setIsChanged(false);
                    if (pendingNavigation) {
                      navigation.navigate(pendingNavigation);
                      setPendingNavigation(null);
                    } else {
                      leaveConnectionDetails(navigation);
                    }
                  }}
                >
                  <Text style={styles.modalButtonText}>Yes</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#f3eef8",
  },
  formContainer: {
    flex: 1,
  },
  footerWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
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
  darkModalContainer: {
    backgroundColor: "#2d2d2d",
  },
  modalText: {
    fontSize: 16,
    marginBottom: 16,
    textAlign: "center",
    color: "#000",
  },
  darkModalText: {
    color: "#ffffff",
  },
  modalActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 10,
  },
  modalButton: {
    marginTop: 10,
    backgroundColor: "#FF9500",
    borderRadius: 25,
    paddingVertical: 12,
    paddingHorizontal: 30,
    minWidth: 100,
    alignItems: "center",
    justifyContent: "center",
  },
  modalButtonSecondary: {
    backgroundColor: "#999",
  },
  darkModalButton: {
    backgroundColor: "#FF9500",
  },
  modalButtonText: {
    color: "#fff",
    fontWeight: "bold",
    fontSize: 16,
  },
});
