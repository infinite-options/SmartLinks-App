/**
 * Month/year date field for the web, used by the Experience and Education cards.
 *
 * Dates are stored as "MM/YYYY", or just "YYYY" when only the year is known (for example, a resume
 * or LinkedIn that gives "2020"). Uses a plain text field so the year can be typed digit-by-digit
 * (native <input type="month"> rewrites partial years like "1" into "1901").
 */
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  currentMonthInputValue,
  formatMonthYearTyping,
  fromMonthInputValue,
  isMonthYearInFuture,
  normalizeMonthYearOnBlur,
  toMonthInputValue,
} from "../utils/profileDateTime";

const isYearOnly = (value) => /^\d{4}$/.test(String(value || "").trim());

/** Match Edit Profile Experience/Education TextInput type. */
const FIELD_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const FIELD_TYPE = {
  fontSize: 14,
  fontWeight: "400",
  lineHeight: 18,
  color: "#000",
  fontFamily: FIELD_FONT,
};

function toDomStyle(style) {
  const flat = StyleSheet.flatten(style) || {};
  const {
    borderWidth = 1,
    borderColor = "#ccc",
    borderRadius = 8,
    backgroundColor = "#f0f0f0",
    paddingVertical = 4,
    paddingHorizontal = 8,
    width = 180,
    minHeight = 32,
    height,
    maxWidth,
    marginBottom,
    flex,
    alignSelf,
    ...rest
  } = flat;
  const boxHeight = height ?? minHeight;
  return {
    ...rest,
    ...FIELD_TYPE,
    lineHeight: "18px",
    boxSizing: "border-box",
    display: "block",
    width: "100%",
    height: boxHeight,
    minHeight: boxHeight,
    maxHeight: boxHeight,
    paddingTop: paddingVertical,
    paddingBottom: paddingVertical,
    paddingLeft: paddingHorizontal,
    paddingRight: paddingHorizontal,
    marginBottom: marginBottom ?? 0,
    border: `${borderWidth}px solid ${borderColor}`,
    borderRadius,
    backgroundColor,
    outline: "none",
  };
}

function toWrapStyle(style) {
  const flat = StyleSheet.flatten(style) || {};
  return {
    width: flat.width ?? 180,
    maxWidth: flat.maxWidth ?? 190,
    minHeight: flat.minHeight ?? 32,
    height: flat.height ?? flat.minHeight ?? 32,
    position: "relative",
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
  };
}

export default function WebMonthField({ value, onChange, style }) {
  const [draft, setDraft] = useState(String(value || ""));
  const [pickingYearOnly, setPickingYearOnly] = useState(false);
  const pickerRef = useRef(null);
  const wrapStyle = toWrapStyle(style);
  const inputStyle = toDomStyle(style);

  useEffect(() => {
    setDraft(String(value || ""));
  }, [value]);

  const commit = (next, { validateComplete = false } = {}) => {
    const cleaned = String(next || "");
    if (validateComplete && cleaned.length === 7 && isMonthYearInFuture(cleaned)) {
      // Keep the typed draft visible but do not accept a future complete date.
      setDraft(cleaned);
      return false;
    }
    setDraft(cleaned);
    onChange?.(cleaned);
    return true;
  };

  if (isYearOnly(value) && !pickingYearOnly && draft === String(value || "").trim()) {
    return (
      <View style={[style, { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }]}>
        <Text style={FIELD_TYPE}>{String(value).trim()}</Text>
        <TouchableOpacity
          onPress={() => {
            setPickingYearOnly(true);
            setDraft(String(value).trim());
          }}
          accessibilityLabel='Edit year or choose a month'
        >
          <Text style={{ color: "#9C45F7", fontSize: 12, fontWeight: "600", marginLeft: 8 }}>Change</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={wrapStyle}>
      <input
        type='text'
        inputMode='numeric'
        placeholder='MM/YYYY'
        style={{ ...inputStyle, paddingRight: 28 }}
        value={draft}
        maxLength={7}
        onChange={(e) => {
          const raw = e.target.value;
          // Year-only imports: edit digit-by-digit until the user enters a slash / month.
          if ((pickingYearOnly || isYearOnly(draft)) && !raw.includes("/")) {
            commit(raw.replace(/\D/g, "").slice(0, 4));
            return;
          }
          commit(formatMonthYearTyping(raw));
        }}
        onBlur={() => {
          if ((pickingYearOnly || isYearOnly(draft)) && !String(draft).includes("/")) {
            commit(String(draft).replace(/\D/g, "").slice(0, 4));
            setPickingYearOnly(false);
            return;
          }
          const normalized = normalizeMonthYearOnBlur(draft);
          if (normalized.length === 7 && isMonthYearInFuture(normalized)) {
            // Leave incomplete/invalid draft visible; parent may also alert.
            setDraft(normalized);
            return;
          }
          commit(normalized);
          setPickingYearOnly(false);
        }}
        aria-label='Month and year, MM/YYYY'
      />
      <TouchableOpacity
        onPress={() => pickerRef.current?.showPicker?.() || pickerRef.current?.click?.()}
        style={{ position: "absolute", right: 6, height: 24, width: 22, alignItems: "center", justifyContent: "center" }}
        accessibilityRole='button'
        accessibilityLabel='Pick month and year'
        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      >
        <Ionicons name='calendar-outline' size={14} color='#555' />
      </TouchableOpacity>
      <input
        ref={pickerRef}
        type='month'
        max={currentMonthInputValue()}
        value={toMonthInputValue(draft) || ""}
        onChange={(e) => {
          const next = fromMonthInputValue(e.target.value);
          if (!next) return;
          if (isMonthYearInFuture(next)) return;
          commit(next);
          setPickingYearOnly(false);
        }}
        style={{
          position: "absolute",
          opacity: 0,
          pointerEvents: "none",
          width: 0,
          height: 0,
          border: 0,
          padding: 0,
          margin: 0,
        }}
        tabIndex={-1}
        aria-hidden='true'
      />
    </View>
  );
}
