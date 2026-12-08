import React from "react";
import { Text, View } from "react-native";
import { formatDateTimeCompactForDisplay, fromDateTimeLocalValue, toDateTimeLocalValue } from "../utils/profileDateTime";

/**
 * Web-only Start/End control: one compact box showing "10/1/2026 11:07".
 * A transparent datetime-local sits on top so mobile Safari's long localized
 * label never drives the layout (which was colliding Start/End on one row).
 */
export default function WebScheduleDateTimeInputs({ value, onChange, formStyles, darkMode, min }) {
  const localValue = toDateTimeLocalValue(value || "");
  const display = formatDateTimeCompactForDisplay(value || "") || "Select…";

  return (
    <View style={[formStyles.webDateTimeInputWrapper, formStyles.webDateTimeCompactShell, darkMode && formStyles.darkWebDateTimeCompactShell]}>
      <Text
        numberOfLines={1}
        ellipsizeMode='clip'
        style={[formStyles.webDateTimeCompactText, darkMode && formStyles.darkWebDateTimeCompactText, !localValue && formStyles.webDateTimeCompactPlaceholder]}
      >
        {display}
      </Text>
      <input
        type='datetime-local'
        className='ec-schedule-datetime-input ec-schedule-datetime-overlay'
        aria-label='Date and time'
        value={localValue}
        min={min ? toDateTimeLocalValue(min) : undefined}
        onChange={(e) => onChange(fromDateTimeLocalValue(e.target.value))}
        // Desktop browsers only open the picker from the tiny calendar icon; open it on any click of the box.
        onClick={(e) => {
          try {
            e.currentTarget.showPicker?.();
          } catch {
            /* showPicker throws if already open or unsupported — the native control still works */
          }
        }}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          opacity: 0,
          border: "none",
          margin: 0,
          padding: 0,
          cursor: "pointer",
          // Keep ≥16px for iOS focus zoom rules even though the control is invisible.
          fontSize: 16,
        }}
      />
    </View>
  );
}
