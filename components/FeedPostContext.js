/**
 * What the Feed card showed, carried onto OfferingDetail / WishDetail when a post is opened from the
 * Feed, the map or a shared link: when it was posted, how you're connected, where it is and how far,
 * plus Save and Refer. The detail screen already has the poster, description, price and Messaging.
 *
 * Usage (detail screens): {route.params?.feedItem ? <FeedPostContext item={route.params.feedItem} navigation={navigation} /> : null}
 */
import React, { useEffect, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { useDarkMode } from "../contexts/DarkModeContext";
import { connectionLabel, formatAgo, formatMiles } from "../utils/feedFormat";
import { referLabel, referPost, referralExplanation, setPostSaved } from "../utils/feedPost";

const PURPLE = "#9C45F7";

function Fact({ icon, text, darkMode }) {
  if (!text) return null;
  return (
    <View style={[styles.fact, darkMode && styles.factDark]}>
      <Ionicons name={icon} size={13} color={darkMode ? "#bbb" : "#666"} />
      <Text style={[styles.factText, darkMode && styles.factTextDark]}>{text}</Text>
    </View>
  );
}

export default function FeedPostContext({ item, navigation }) {
  const { darkMode } = useDarkMode();
  const [saved, setSaved] = useState(!!item?.saved);
  const [message, setMessage] = useState("");
  useEffect(() => setSaved(!!item?.saved), [item?.saved, item?.uid]);
  if (!item) return null;

  const own = !!item.is_own;
  const place = [item.city, item.state].filter(Boolean).join(", ");
  const where = [place, formatMiles(item.distance_miles) && `${formatMiles(item.distance_miles)} away`].filter(Boolean).join(" · ");
  const ago = formatAgo(item.age_seconds);
  const refer = own ? "" : referLabel(item);

  const toggleSave = async () => {
    const next = !saved;
    setSaved(next);
    try {
      await setPostSaved(item, next);
      setMessage(next ? "Saved. Find it under Saved in the Feed." : "Removed from Saved.");
    } catch (e) {
      setSaved(!next);
      setMessage(e.message || "Couldn't update saved posts.");
    }
  };

  const onRefer = async () => {
    try {
      const me = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
      const result = await referPost(navigation, item, me);
      if (result === "copied") setMessage("Link copied. Share it with a friend who might want this.");
    } catch {
      setMessage("Couldn't share this post. Please try again.");
    }
  };

  return (
    <View style={[styles.wrap, darkMode && styles.wrapDark]}>
      <View style={styles.facts}>
        <Fact icon='time-outline' text={ago && `Posted ${ago}`} darkMode={darkMode} />
        <Fact icon='people-outline' text={own ? "" : connectionLabel(item)} darkMode={darkMode} />
        <Fact icon='location-outline' text={where} darkMode={darkMode} />
        <Fact icon='swap-horizontal-outline' text={item.mode} darkMode={darkMode} />
        {item.sold ? <Fact icon='checkmark-done-outline' text={item.kind === "seeking" ? "Filled" : "Sold"} darkMode={darkMode} /> : null}
      </View>
      {!own && (
        <View style={styles.actions}>
          {!!refer && (
            <TouchableOpacity style={styles.refer} onPress={onRefer} accessibilityRole='button'>
              <Ionicons name='gift-outline' size={14} color='#fff' />
              <Text style={styles.referText}>{refer}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.save, saved && styles.saveOn]}
            onPress={toggleSave}
            accessibilityRole='button'
            accessibilityLabel={saved ? "Remove from saved" : "Save"}
          >
            <Ionicons name={saved ? "heart" : "heart-outline"} size={15} color={saved ? "#E0245E" : PURPLE} />
            <Text style={[styles.saveText, saved && styles.saveTextOn]}>{saved ? "Saved" : "Save"}</Text>
          </TouchableOpacity>
        </View>
      )}
      {!!refer && <Text style={[styles.explain, darkMode && styles.factTextDark]}>{referralExplanation(item)}</Text>}
      {!!message && <Text style={[styles.message, darkMode && styles.factTextDark]}>{message}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  // Matches the detail screens' cards (padding 20 page, cards 12 radius, 15 apart).
  wrap: { backgroundColor: "#fff", borderRadius: 12, padding: 16, marginBottom: 15, gap: 10, boxShadow: "0px 2px 4px rgba(0, 0, 0, 0.05)", elevation: 2 },
  wrapDark: { backgroundColor: "#1e1e1e" },
  facts: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  fact: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#f0f0f0", borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  factDark: { backgroundColor: "#2a2a2a" },
  factText: { fontSize: 12, color: "#444" },
  factTextDark: { color: "#ccc" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  refer: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: PURPLE, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  referText: { color: "#fff", fontWeight: "600", fontSize: 12 },
  save: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderColor: PURPLE,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  saveOn: { borderColor: "#E0245E" },
  saveText: { color: PURPLE, fontWeight: "600", fontSize: 12 },
  saveTextOn: { color: "#E0245E" },
  message: { fontSize: 12, color: "#555" },
  explain: { fontSize: 12, color: "#666", lineHeight: 17 },
});
