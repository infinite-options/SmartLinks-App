import React, { useEffect, useRef } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Image } from "react-native";
import ConnectionVisibilityPicker from "./ConnectionVisibilityPicker";
import { SL } from "../config/smartLinksTheme";
import {
  editProfilePlaceholderProps,
  EDIT_PROFILE_SECTION_TITLE,
  EDIT_PROFILE_TITLE_ROW,
  EDIT_PROFILE_ADD_BUTTON,
  EDIT_PROFILE_ADD_TEXT,
} from "../utils/editProfileFormChrome";

export function validateGiftRegistry(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return true;
  return entries.every((item) => String(item?.name || "").trim().length > 0);
}

/** Keep digits and at most one decimal point for USD amount input. */
export function sanitizeUsdCostInput(text) {
  const raw = String(text ?? "");
  let out = "";
  let seenDot = false;
  for (const ch of raw) {
    if (ch >= "0" && ch <= "9") {
      out += ch;
      continue;
    }
    if (ch === "." && !seenDot) {
      out += ch;
      seenDot = true;
    }
  }
  if (out.includes(".")) {
    const [whole, frac = ""] = out.split(".");
    out = `${whole}.${frac.slice(0, 2)}`;
  }
  return out;
}

/** Keep digits only for quantity. */
export function sanitizeQuantityInput(text) {
  return String(text ?? "").replace(/[^\d]/g, "");
}

const GiftRegistrySection = ({
  giftRegistry,
  setGiftRegistry,
  visibilityLevel,
  onVisibilityChange,
  handleDelete,
  onInputFocus,
  darkMode = false,
  /** Hide the section title / + / audience row (parent page supplies chrome). */
  hideSectionHeader = false,
}) => {
  const cardRefs = useRef({});
  const pendingNewIndexRef = useRef(null);

  const addEntry = () => {
    pendingNewIndexRef.current = giftRegistry.length;
    setGiftRegistry([
      ...giftRegistry,
      {
        name: "",
        description: "",
        approxCost: "",
        unit: "",
        productLink: "",
        quantity: "",
        isPublic: true,
        visibility: "everyone",
      },
    ]);
  };

  useEffect(() => {
    const index = pendingNewIndexRef.current;
    if (index === null || index === undefined) return;
    const newCardRef = cardRefs.current[index];
    if (!newCardRef) return;
    setTimeout(() => {
      onInputFocus?.(newCardRef);
      pendingNewIndexRef.current = null;
    }, 100);
  }, [giftRegistry.length, onInputFocus]);

  const handleInputChange = (index, field, value) => {
    const updated = [...giftRegistry];
    updated[index] = { ...updated[index], [field]: value };
    setGiftRegistry(updated);
  };

  const handleEntryVisibilityChange = (index, level) => {
    const makingVisible = level !== "only_me";
    const updated = [...giftRegistry];
    updated[index] = { ...updated[index], visibility: level, isPublic: makingVisible };
    setGiftRegistry(updated);
  };

  return (
    <View style={styles.sectionContainer}>
      {!hideSectionHeader ? (
        <View style={styles.header}>
          <View style={styles.labelRow}>
            <Text style={[styles.label, darkMode && styles.darkLabel]}>Gift Registry</Text>
            <TouchableOpacity onPress={addEntry} style={styles.addButton} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Text style={[styles.addText, darkMode && styles.darkAddText]}>+</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.toggleContainer}>
            <ConnectionVisibilityPicker value={visibilityLevel} onChange={onVisibilityChange} darkMode={darkMode} simple />
          </View>
        </View>
      ) : (
        <View style={styles.standaloneAddRow}>
          <TouchableOpacity onPress={addEntry} style={styles.standaloneAddPill} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityRole='button' accessibilityLabel='Add gift'>
            <Text style={styles.standaloneAddPillText}>+ Add gift</Text>
          </TouchableOpacity>
          <ConnectionVisibilityPicker value={visibilityLevel} onChange={onVisibilityChange} darkMode={darkMode} simple />
        </View>
      )}

      {giftRegistry.map((item, index) => (
        <View
          key={item.profile_gift_uid || `new-${index}`}
          ref={(ref) => {
            if (ref) cardRefs.current[index] = ref;
          }}
          style={[styles.card, index > 0 && styles.cardSpacing, darkMode && styles.cardDark]}
        >
          <View style={styles.headerRow}>
            <View style={styles.labelRow}>
              <Text style={[styles.label, darkMode && styles.darkLabel]}>Item #{index + 1}</Text>
              <TouchableOpacity onPress={() => handleDelete(index)}>
                <Image source={require("../assets/delete.png")} style={styles.deleteIcon} />
              </TouchableOpacity>
            </View>
            <View style={styles.toggleContainer}>
              <ConnectionVisibilityPicker
                value={item.visibility || (item.isPublic ? "everyone" : "only_me")}
                onChange={(level) => handleEntryVisibilityChange(index, level)}
                darkMode={darkMode}
                allowCircleLevel
                allowMultiDegree
              />
            </View>
          </View>

          <TextInput
            style={[styles.input, darkMode && styles.inputDark]}
            placeholder='Name (required)'
            {...editProfilePlaceholderProps(darkMode)}
            value={item.name}
            onChangeText={(text) => handleInputChange(index, "name", text)}
          />
          <TextInput
            style={[styles.descriptionInput, darkMode && styles.inputDark]}
            placeholder='Note'
            {...editProfilePlaceholderProps(darkMode)}
            value={item.description}
            onChangeText={(text) => handleInputChange(index, "description", text)}
            multiline
            textAlignVertical='top'
          />
          <View style={styles.costRow}>
            <Text style={[styles.currencyPrefix, darkMode && styles.darkLabel]}>$</Text>
            <TextInput
              style={[styles.input, styles.costInput, darkMode && styles.inputDark]}
              placeholder='Approx. cost'
              {...editProfilePlaceholderProps(darkMode)}
              value={item.approxCost}
              onChangeText={(text) => handleInputChange(index, "approxCost", sanitizeUsdCostInput(text))}
              keyboardType='decimal-pad'
            />
            <Text style={[styles.perLabel, darkMode && styles.darkLabel]}>per</Text>
            <TextInput
              style={[styles.input, styles.unitInput, darkMode && styles.inputDark]}
              placeholder='Units'
              {...editProfilePlaceholderProps(darkMode)}
              value={item.unit}
              onChangeText={(text) => handleInputChange(index, "unit", text)}
              autoCapitalize='none'
            />
            <TextInput
              style={[styles.input, styles.quantityInput, darkMode && styles.inputDark]}
              placeholder='Qty'
              {...editProfilePlaceholderProps(darkMode)}
              value={item.quantity}
              onChangeText={(text) => handleInputChange(index, "quantity", sanitizeQuantityInput(text))}
              keyboardType='number-pad'
            />
          </View>
          <TextInput
            style={[styles.input, darkMode && styles.inputDark]}
            placeholder='Product link'
            {...editProfilePlaceholderProps(darkMode)}
            value={item.productLink}
            onChangeText={(text) => handleInputChange(index, "productLink", text)}
            autoCapitalize='none'
            autoCorrect={false}
            keyboardType='url'
          />
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  sectionContainer: { marginBottom: 20 },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  standaloneAddRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
    gap: 8,
  },
  standaloneAddPill: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    backgroundColor: SL.cardBg,
  },
  standaloneAddPillText: {
    fontSize: 12,
    fontWeight: "600",
    color: SL.textPrimary,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  label: { ...EDIT_PROFILE_SECTION_TITLE },
  darkLabel: { color: "#fff" },
  addButton: { ...EDIT_PROFILE_ADD_BUTTON },
  addText: { ...EDIT_PROFILE_ADD_TEXT },
  darkAddText: { color: "#fff" },
  labelRow: { ...EDIT_PROFILE_TITLE_ROW },
  card: {
    backgroundColor: SL.pageBg,
    borderRadius: 8,
    padding: 12,
    marginBottom: 0,
    borderWidth: 1,
    borderColor: SL.cardBorder,
  },
  cardDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  cardSpacing: { marginTop: 16 },
  input: {
    borderWidth: 1,
    borderColor: "#ccc",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: "#f0f0f0",
    marginBottom: 8,
    minHeight: 34,
    fontSize: 15,
    fontWeight: "400",
    lineHeight: 18,
    color: "#000",
  },
  inputDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
    color: "#fff",
  },
  descriptionInput: {
    borderWidth: 1,
    borderColor: "#ccc",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: "#f0f0f0",
    minHeight: 54,
    maxHeight: 160,
    marginBottom: 8,
    fontSize: 15,
    fontWeight: "400",
    lineHeight: 20,
    color: "#000",
  },
  costRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 0,
  },
  currencyPrefix: {
    fontSize: 15,
    fontWeight: "400",
    marginBottom: 8,
  },
  perLabel: {
    fontSize: 15,
    fontWeight: "400",
    color: "#000",
    marginBottom: 8,
  },
  costInput: { flex: 1.2, minWidth: 96 },
  unitInput: { flex: 1, minWidth: 72 },
  quantityInput: { flex: 0.7, minWidth: 64 },
  deleteIcon: { width: 20, height: 20 },
  toggleContainer: { flexDirection: "row", gap: 4 },
});

export default GiftRegistrySection;
