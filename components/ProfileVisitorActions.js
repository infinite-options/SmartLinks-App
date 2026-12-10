import React, { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "@react-navigation/native";
import ConnectionPathChain from "./ConnectionPathChain";
import FlagProfileModal from "./FlagProfileModal";
import { CIRCLES_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { getHeaderColors } from "../config/headerColors";
import { parseCircleReminderEnabled } from "../utils/circleReminder";
import { setPostSaved } from "../utils/feedPost";

/**
 * Connection path plus View / Message / Report (or guest sign-in).
 * Profile and Offering detail both use this so the row stays the same on web and mobile.
 */
export default function ProfileVisitorActions({
  profile,
  profileUid,
  darkMode = false,
  isGuest = false,
  viewerUid: viewerUidProp = "",
  existingRelationship = undefined,
  relationshipType = undefined,
  circleUid = null,
  onViewConnection,
  onReport,
  personalUrl = "",
  saveItem = null,
  saveReplacesConnection = false,
  showPath = true,
  returnTo = "Profile",
  navigation,
}) {
  const visitedUid = String(profileUid || "").trim();
  const [viewerUid, setViewerUid] = useState(String(viewerUidProp || "").trim());
  const [guest, setGuest] = useState(!!isGuest);
  const [ready, setReady] = useState(!!String(viewerUidProp || "").trim() || !!isGuest);
  const [fetchedRelationship, setFetchedRelationship] = useState(null);
  const [fetchedType, setFetchedType] = useState(null);
  const [fetchedCircleUid, setFetchedCircleUid] = useState(null);
  const [showFlag, setShowFlag] = useState(false);
  const [saved, setSaved] = useState(!!saveItem?.saved);
  const [saveMessage, setSaveMessage] = useState("");

  useEffect(() => {
    setSaved(!!saveItem?.saved);
    setSaveMessage("");
  }, [saveItem?.saved, saveItem?.uid]);

  const parentOwnsRelationship = typeof onViewConnection === "function";
  const relationship = parentOwnsRelationship ? existingRelationship : fetchedRelationship;
  const relType = parentOwnsRelationship ? relationshipType : fetchedType;
  const activeCircleUid = parentOwnsRelationship ? circleUid : fetchedCircleUid;

  const loadViewer = useCallback(async () => {
    const storedProfile = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
    const storedUser = ((await AsyncStorage.getItem("user_uid")) || "").trim();
    const uid = String(viewerUidProp || storedProfile || "").trim();
    setViewerUid(uid);
    setGuest(!!isGuest || (!storedUser && !storedProfile));
    setReady(true);
    return uid;
  }, [viewerUidProp, isGuest]);

  const loadRelationship = useCallback(
    async (loggedInUid) => {
      if (parentOwnsRelationship || !loggedInUid || !visitedUid || loggedInUid === visitedUid) return;
      try {
        const endpoint = `${CIRCLES_ENDPOINT}/${loggedInUid}?circle_related_person_id=${encodeURIComponent(visitedUid)}`;
        const response = await fetch(endpoint, { method: "GET", headers: { "Content-Type": "application/json" } });
        const result = await response.json();
        if (response.ok && result?.data?.length > 0) {
          const row = result.data[0];
          setFetchedRelationship(row);
          setFetchedType(row.circle_relationship ?? null);
          setFetchedCircleUid(row.circle_uid ?? null);
        } else {
          setFetchedRelationship(null);
          setFetchedType(null);
          setFetchedCircleUid(null);
        }
      } catch (error) {
        console.warn("[ProfileVisitorActions] relationship fetch failed:", error?.message || error);
        setFetchedRelationship(null);
        setFetchedType(null);
        setFetchedCircleUid(null);
      }
    },
    [parentOwnsRelationship, visitedUid],
  );

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const uid = await loadViewer();
        if (cancelled) return;
        await loadRelationship(uid);
      })();
      return () => {
        cancelled = true;
      };
    }, [loadViewer, loadRelationship]),
  );

  if (!ready || !profile || !visitedUid) return null;
  if (viewerUid && viewerUid === visitedUid) return null;

  const firstName = profile.firstName || "";
  const lastName = profile.lastName || "";
  const displayName = `${firstName} ${lastName}`.trim() || (profile.emailIsPublic ? String(profile.email || "").trim() : "") || "Chat";
  const profileImage = profile.profileImage && profile.imageIsPublic ? profile.profileImage : null;

  const openConnection = () => {
    if (typeof onViewConnection === "function") {
      onViewConnection();
      return;
    }
    if (!navigation) return;
    navigation.navigate("ConnectWithMe", {
      profileUid: visitedUid,
      profileData: profile,
      mode: "edit",
      title: "Connection Details",
      actionLabel: "Save Connection",
      relationshipRequired: true,
      initialData: {
        relationship: relType,
        date: relationship?.circle_date || "",
        event: relationship?.circle_event || "",
        note: relationship?.circle_note || "",
        city: relationship?.circle_city || "",
        state: relationship?.circle_state || "",
        introducedBy: relationship?.circle_introduced_by || "",
        remindFollowUp: parseCircleReminderEnabled(relationship?.circle_reminder),
      },
      circleUid: activeCircleUid,
    });
  };

  const openMessage = () => {
    if (!navigation) return;
    navigation.navigate("Chat", {
      other_uid: visitedUid,
      other_name: displayName,
      other_image: profileImage,
    });
  };

  const report = () => {
    if (typeof onReport === "function") onReport();
    else setShowFlag(true);
  };

  const toggleSave = async () => {
    if (!saveItem?.uid) return;
    const next = !saved;
    setSaved(next);
    setSaveMessage("");
    try {
      if (typeof saveItem.onToggle === "function") await saveItem.onToggle(next);
      else await setPostSaved({ kind: saveItem.kind || "seeking", uid: saveItem.uid }, next);
      setSaveMessage(next ? "Saved. Find it under Saved in the Feed." : "Removed from Saved.");
    } catch (e) {
      setSaved(!next);
      setSaveMessage(e?.message || "Couldn't update saved posts.");
    }
  };

  const relTypeTrim = relType ? String(relType).trim() : "";
  const hasAssignedRelationship = (relationship && relationship.circle_uid) || (!!relTypeTrim && relTypeTrim !== "." && relTypeTrim !== "null");
  const profileViewColors = getHeaderColors("profileView");
  const connectionBtnBg = darkMode ? profileViewColors.darkModeBackgroundColor : profileViewColors.backgroundColor;
  const guestParams = {
    ...(visitedUid ? { profile_uid: visitedUid } : {}),
    ...(personalUrl || profile.profilePersonalUrl ? { profile_personal_url: personalUrl || profile.profilePersonalUrl } : {}),
    returnToPublicProfile: true,
    referralProfileUid: visitedUid || undefined,
  };

  const savePill = saveItem ? (
    <TouchableOpacity
      style={[styles.savePill, darkMode && styles.savePillDark, saved && styles.savePillOn]}
      activeOpacity={0.85}
      onPress={toggleSave}
      accessibilityRole='button'
      accessibilityLabel={saved ? "Remove from saved" : "Save"}
    >
      <Ionicons name={saved ? "heart" : "heart-outline"} size={15} color={saved ? "#E0245E" : "#9C45F7"} style={styles.icon} />
      <Text style={[styles.saveText, saved && styles.saveTextOn]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
        {saved ? "Saved" : "Save"}
      </Text>
    </TouchableOpacity>
  ) : null;

  return (
    <View style={styles.wrap}>
      {showPath && !guest && viewerUid ? (
        <ConnectionPathChain
          viewerUid={viewerUid}
          visitedUid={visitedUid}
          visitedFirstName={firstName}
          visitedLastName={lastName}
          visitedProfileImage={profile.profileImage}
          visitedImageIsPublic={profile.imageIsPublic}
          visitedPersonalPath={profile.profilePersonalPath}
          returnTo={returnTo}
          style={styles.path}
        />
      ) : null}

      {guest ? (
        <View style={[styles.row, styles.guestRow]}>
          <TouchableOpacity
            style={[styles.guestPill, { backgroundColor: profileViewColors.backgroundColor }]}
            activeOpacity={0.85}
            onPress={() => navigation?.navigate("SignUp", guestParams)}
            accessibilityRole='button'
            accessibilityLabel='Sign up for SmartLinks360'
          >
            <Ionicons name='person-add-outline' size={14} color='#fff' style={styles.icon} />
            <Text style={styles.guestText}>Sign up for SmartLinks360</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.guestPill, { backgroundColor: "#AF52DE" }]}
            activeOpacity={0.8}
            onPress={() => navigation?.navigate("Login", guestParams)}
            accessibilityRole='button'
            accessibilityLabel='Login to SmartLinks360'
          >
            <Ionicons name='log-in-outline' size={14} color='#fff' style={styles.icon} />
            <Text style={styles.guestText}>Login to SmartLinks360</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.row}>
          {saveItem && saveReplacesConnection ? (
            savePill
          ) : (
            <TouchableOpacity
              style={[styles.pill, { backgroundColor: connectionBtnBg }]}
              activeOpacity={0.85}
              onPress={openConnection}
              accessibilityRole='button'
              accessibilityLabel={hasAssignedRelationship ? "View Connection" : "Add Connection"}
            >
              <Ionicons name={hasAssignedRelationship ? "eye-outline" : "person-add-outline"} size={14} color='#fff' style={styles.icon} />
              <Text style={styles.pillText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                {hasAssignedRelationship ? "View" : "Connect"}
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={[styles.pill, styles.messagePill]} activeOpacity={0.8} onPress={openMessage} accessibilityRole='button' accessibilityLabel='Message'>
            <Ionicons name='chatbubble-ellipses-outline' size={14} color='#fff' style={styles.icon} />
            <Text style={styles.pillText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
              Message
            </Text>
          </TouchableOpacity>
          {saveItem && !saveReplacesConnection ? (
            savePill
          ) : (
            <TouchableOpacity
              style={[styles.pill, { backgroundColor: "#B71C1C" }]}
              activeOpacity={0.85}
              onPress={report}
              accessibilityRole='button'
              accessibilityLabel='Report profile'
            >
              <Ionicons name='flag-outline' size={14} color='#fff' style={styles.icon} />
              <Text style={styles.pillText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                Report
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {!!saveMessage ? <Text style={[styles.saveMessage, darkMode && styles.saveMessageDark]}>{saveMessage}</Text> : null}

      {(!saveItem || saveReplacesConnection) && typeof onReport !== "function" ? (
        <FlagProfileModal visible={showFlag} onClose={() => setShowFlag(false)} targetUid={visitedUid} profileName={`${firstName} ${lastName}`.trim()} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 4,
    marginBottom: 4,
  },
  path: {
    marginBottom: 0,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 0,
    marginBottom: 4,
    alignSelf: "stretch",
    width: "100%",
  },
  guestRow: {
    flexWrap: "wrap",
  },
  pill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 20,
    minWidth: 0,
  },
  messagePill: {
    backgroundColor: "#AF52DE",
  },
  guestPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 20,
  },
  guestText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 13,
  },
  icon: {
    marginRight: 4,
    flexShrink: 0,
  },
  pillText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 13,
    textAlign: "center",
    flexShrink: 1,
  },
  savePill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 20,
    minWidth: 0,
    borderWidth: 1,
    borderColor: "#9C45F7",
    backgroundColor: "#fff",
  },
  savePillOn: {
    borderColor: "#E0245E",
  },
  savePillDark: {
    backgroundColor: "#1e1e1e",
  },
  saveText: {
    color: "#9C45F7",
    fontWeight: "600",
    fontSize: 13,
    textAlign: "center",
    flexShrink: 1,
  },
  saveTextOn: {
    color: "#E0245E",
  },
  saveMessage: {
    fontSize: 12,
    color: "#555",
    textAlign: "center",
    marginBottom: 4,
  },
  saveMessageDark: {
    color: "#ccc",
  },
});
