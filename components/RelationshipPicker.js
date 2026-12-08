// RelationshipPicker.js - Two-step circle relationship selector:
// pick Professional or Personal, then Just Met / Colleague / Referral (or Just Met / Friend / Family).
import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { RELATIONSHIP_GROUPS, normalizeRelationship, relationshipGroup } from "../utils/relationshipTypes";

const PRIMARY = "#4B2E83";
const BORDER_COLOR = "#d8d0e0";

/**
 * @param {string|null} value — stored relationship value (legacy friend/colleague/family accepted)
 * @param {(next: string|null) => void} onChange
 * @param {boolean} allowDeselect — tapping the selected sub-type clears the relationship
 * @param {string} accentColor — background of the selected buttons
 */
export default function RelationshipPicker({ value, onChange, darkMode = false, allowDeselect = false, accentColor = PRIMARY, disabled = false }) {
  const selected = normalizeRelationship(value);
  const [group, setGroup] = useState(relationshipGroup(selected));

  useEffect(() => {
    const g = relationshipGroup(selected);
    if (g) setGroup(g);
  }, [selected]);

  const activeGroup = RELATIONSHIP_GROUPS.find((g) => g.key === group);

  const handleGroupPress = (key) => {
    if (disabled) return;
    if (key === group) {
      if (allowDeselect) {
        setGroup(null);
        if (selected) onChange(null);
      }
      return;
    }
    setGroup(key);
    // Switching group drops a sub-type from the other group; the user picks a new one.
    if (selected && relationshipGroup(selected) !== key) onChange(null);
  };

  const handleOptionPress = (optionValue) => {
    if (disabled) return;
    if (selected === optionValue) {
      if (allowDeselect) onChange(null);
      return;
    }
    onChange(optionValue);
  };

  const renderButton = (key, label, isActive, onPress) => (
    <TouchableOpacity
      key={key}
      disabled={disabled}
      style={[
        styles.button,
        darkMode && styles.darkButton,
        isActive && { backgroundColor: accentColor, borderColor: accentColor },
        disabled && styles.disabled,
      ]}
      onPress={onPress}
    >
      <Text style={[styles.buttonText, darkMode && styles.darkButtonText, isActive && styles.buttonTextActive]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View>
      <View style={styles.row}>{RELATIONSHIP_GROUPS.map((g) => renderButton(g.key, g.label, g.key === group, () => handleGroupPress(g.key)))}</View>
      {activeGroup ? (
        <View style={[styles.row, styles.subRow]}>
          {activeGroup.options.map((o) => renderButton(o.value, o.shortLabel, o.value === selected, () => handleOptionPress(o.value)))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    gap: 8,
  },
  subRow: {
    marginTop: 8,
  },
  button: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: BORDER_COLOR,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ebe6f2",
  },
  darkButton: {
    backgroundColor: "#333",
    borderColor: "#555",
  },
  buttonText: {
    fontSize: 14,
    color: "#555",
    fontWeight: "500",
    textAlign: "center",
  },
  darkButtonText: {
    color: "#aaa",
  },
  buttonTextActive: {
    color: "#fff",
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.6,
  },
});
