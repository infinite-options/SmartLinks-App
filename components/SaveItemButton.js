import React from "react";
import { Text, TouchableOpacity, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";

/** Save / Saved pill in the Offering and Seeking card action rows (same size as Message / Add to Cart). */
export default function SaveItemButton({ saved, onPress, darkMode = false }) {
  return (
    <TouchableOpacity
      style={[styles.button, darkMode && styles.buttonDark, saved && styles.buttonOn]}
      activeOpacity={0.8}
      onPress={onPress}
      accessibilityRole='button'
      accessibilityLabel={saved ? "Remove from saved" : "Save"}
      accessibilityState={{ selected: !!saved }}
    >
      <Ionicons name={saved ? "heart" : "heart-outline"} size={14} color={saved ? "#E0245E" : "#9C45F7"} style={{ marginRight: 6 }} />
      <Text style={[styles.text, saved && styles.textOn]}>{saved ? "Saved" : "Save"}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#9C45F7",
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 16,
  },
  buttonDark: { backgroundColor: "#2d2d2d" },
  buttonOn: { borderColor: "#E0245E", backgroundColor: "#FDECF2" },
  text: { color: "#9C45F7", fontWeight: "600", fontSize: 12 },
  textOn: { color: "#E0245E" },
});
