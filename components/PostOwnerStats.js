/**
 * On your own offering / seeking post: how many people viewed it, saved it and
 * messaged you about it. Shows nothing to anyone else.
 *
 * Usage (detail screens): <PostOwnerStats kind="offering" uid={expertiseUid} ownerUid={profile_uid} />
 * Usage (Profile Capabilities row): <PostOwnerStats kind="offering" uid={…} ownerUid={…} variant="inline" />
 * Data: POST /api/v1/feed/views (feed.py FeedViews): for the post's owner it counts nothing and
 * returns the numbers; anyone else gets no numbers.
 *
 * Optional `extras` (e.g. Seeking Responses link) render in the same stats row — distinct from
 * feed views/saves/messages.
 */
import React, { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect, useRoute } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { useDarkMode } from "../contexts/DarkModeContext";
import { getOwnPostStats } from "../utils/feedPost";

const PURPLE = "#9C45F7";

function Stat({ icon, value, label, darkMode, compact }) {
  return (
    <View style={styles.stat}>
      <Ionicons name={icon} size={compact ? 14 : 15} color={PURPLE} />
      <Text style={[styles.value, compact && styles.valueCompact, darkMode && styles.textLight]}>{value}</Text>
      <Text style={[styles.label, compact && styles.labelCompact]}>{label}</Text>
    </View>
  );
}

export default function PostOwnerStats({ kind, uid, ownerUid, variant = "card", extras = null }) {
  const { darkMode } = useDarkMode();
  const route = useRoute();
  // Opened from the Feed: the Feed already has this post's numbers, so show them straight away.
  const feedItem = route?.params?.feedItem;
  const [stats, setStats] = useState(feedItem?.stats && String(feedItem.uid) === String(uid) ? feedItem.stats : null);
  const inline = variant === "inline";

  // Reload whenever the screen comes back into view, so the numbers stay current.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const me = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
        if (!me || !uid || (ownerUid && me !== String(ownerUid))) return;
        const found = await getOwnPostStats(kind, uid);
        if (!cancelled && found) setStats(found);
      })();
      return () => {
        cancelled = true;
      };
    }, [kind, uid, ownerUid]),
  );

  if (!stats && !extras) return null;
  const plural = (n, one) => (n === 1 ? one : `${one}s`);
  const statsRow = (
    <View style={[styles.row, inline && styles.rowInline]}>
      {stats ? (
        <>
          <Stat icon='eye-outline' value={stats.views} label={plural(stats.views, "view")} darkMode={darkMode} compact={inline} />
          <Stat icon='heart-outline' value={stats.saves} label={plural(stats.saves, "save")} darkMode={darkMode} compact={inline} />
          <Stat icon='chatbubble-ellipses-outline' value={stats.messages} label={plural(stats.messages, "message")} darkMode={darkMode} compact={inline} />
        </>
      ) : null}
      {extras}
    </View>
  );

  if (inline) {
    return (
      <View style={styles.inlineWrap}>
        <Text style={styles.title}>Only you can see this</Text>
        {statsRow}
      </View>
    );
  }

  return (
    <View style={[styles.box, darkMode && styles.boxDark]}>
      <Text style={styles.title}>Only you can see this</Text>
      {statsRow}
    </View>
  );
}

const styles = StyleSheet.create({
  // Same card as the ones above and below it on the detail screens (white, 12 radius, 15 apart).
  box: { backgroundColor: "#fff", borderRadius: 12, padding: 16, marginBottom: 15, boxShadow: "0px 2px 4px rgba(0, 0, 0, 0.05)", elevation: 2 },
  boxDark: { backgroundColor: "#1e1e1e" },
  title: { fontSize: 11, fontWeight: "600", color: "#888", marginBottom: 8 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 16 },
  rowInline: { gap: 10, flexWrap: "wrap" },
  inlineWrap: { flexShrink: 1, minWidth: 0 },
  stat: { flexDirection: "row", alignItems: "center", gap: 4 },
  value: { fontSize: 15, fontWeight: "700", color: "#222" },
  valueCompact: { fontSize: 13 },
  label: { fontSize: 13, color: "#666" },
  labelCompact: { fontSize: 12 },
  textLight: { color: "#eee" },
});
