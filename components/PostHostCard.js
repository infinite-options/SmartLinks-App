/**
 * The poster row at the top of the Offering / Seeking detail screens: photo, name, a short line
 * under it, and a right arrow (same look as the host row on the Event page).
 * It takes the same `user` object the screens already build for MiniCard and follows MiniCard's
 * rules: the photo shows only when the person made it visible, and deleted profiles show as deleted.
 *
 * Usage: <PostHostCard user={userForMiniCard} subtitle='Offering' isOwn={isOwnExpertise} />  (onPress optional)
 */
import React from "react";
import { Image, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useDarkMode } from "../contexts/DarkModeContext";
import { sanitizeText, isSafeForConditional } from "../utils/textSanitizer";
import { DELETED_USER_LABEL, isProfileDeleted } from "../utils/deletedProfile";
import { resolvePersonalDisplayFlag, PERSONAL_AUDIENCE_KEYS } from "../utils/profileAudience";

const SIZE = 44;

export default function PostHostCard({ user, subtitle, isOwn, onPress }) {
  const { darkMode } = useDarkMode();
  const deleted = isProfileDeleted(user);
  const first = deleted ? "" : sanitizeText(user?.firstName || user?.personal_info?.profile_personal_first_name);
  const last = deleted ? "" : sanitizeText(user?.lastName || user?.personal_info?.profile_personal_last_name);
  const name = deleted ? DELETED_USER_LABEL : [first, last].filter((p) => p && p.trim() && p !== ".").join(" ") || "SmartLinks360 member";

  const rawImage = user?.profileImage ?? user?.personal_info?.profile_personal_image ?? "";
  const image = sanitizeText(typeof rawImage === "string" ? rawImage : String(rawImage || ""));
  const imageIsPublic = resolvePersonalDisplayFlag(user?.imageIsPublic, user, PERSONAL_AUDIENCE_KEYS.image);
  const showImage = !deleted && !!image && image.trim() !== "" && isSafeForConditional(image) && (imageIsPublic || isOwn);
  const initials = `${first.charAt(0)}${last.charAt(0)}`.toUpperCase() || "?";

  const line = isOwn ? "Your post" : subtitle;
  // Without onPress it is a plain row, so a TouchableOpacity around it (the screens' existing one) handles the tap.
  const Wrap = onPress && !deleted ? TouchableOpacity : View;
  const wrapProps = onPress && !deleted ? { onPress, activeOpacity: 0.8 } : {};

  return (
    <Wrap style={[styles.card, darkMode && styles.cardDark]} {...wrapProps}>
      {showImage ? (
        <Image source={{ uri: image }} style={styles.avatar} />
      ) : (
        <View style={[styles.avatar, styles.avatarEmpty, darkMode && styles.avatarEmptyDark]}>
          <Text style={styles.initials}>{initials}</Text>
        </View>
      )}
      <View style={styles.text}>
        <Text style={[styles.name, darkMode && styles.nameDark]} numberOfLines={1}>
          {name}
        </Text>
        {!!line && <Text style={styles.sub}>{line}</Text>}
      </View>
      {!deleted && <Ionicons name='chevron-forward' size={18} color='#aaa' />}
    </Wrap>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#fff",
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginBottom: 15,
    borderRadius: 12,
    boxShadow: "0px 2px 4px rgba(0, 0, 0, 0.05)",
    ...(Platform.OS !== "web" && { elevation: 2 }),
  },
  cardDark: { backgroundColor: "#1e1e1e" },
  avatar: { width: SIZE, height: SIZE, borderRadius: SIZE / 2 },
  avatarEmpty: { backgroundColor: "#eee", alignItems: "center", justifyContent: "center" },
  avatarEmptyDark: { backgroundColor: "#333" },
  initials: { fontWeight: "700", color: "#666" },
  text: { flex: 1 },
  name: { fontSize: 16, fontWeight: "700", color: "#222" },
  nameDark: { color: "#eee" },
  sub: { fontSize: 13, color: "#888", marginTop: 1 },
});
