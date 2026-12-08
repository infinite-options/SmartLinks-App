import { Platform } from "react-native";
import { SL } from "../config/smartLinksTheme";

/** Shared Edit Profile chrome — matches Overview tab inputs / helpers / pills. */

export const EDIT_PROFILE_PLACEHOLDER_COLOR = SL.textMuted;
export const EDIT_PROFILE_PLACEHOLDER_COLOR_DARK = "#aaa";

/** Compact input metrics used on Overview and mirrored across other Edit Profile tabs. */
export const EDIT_PROFILE_INPUT = {
  minHeight: 34,
  paddingVertical: 7,
  paddingHorizontal: 10,
  borderRadius: 10,
  borderWidth: 1,
  fontSize: 15,
  fontWeight: "400",
  lineHeight: 18,
  ...Platform.select({
    web: { outlineStyle: "none" },
    default: {},
  }),
};

/** Visibility-pill shape used for Add / compact actions. */
export const EDIT_PROFILE_PILL = {
  paddingVertical: 5,
  paddingHorizontal: 10,
  borderRadius: 14,
};

export const EDIT_PROFILE_PILL_TEXT = {
  fontSize: 12,
  fontWeight: "600",
};

export const EDIT_PROFILE_HELPER_TEXT = {
  fontSize: 12,
  color: SL.textMuted,
  fontStyle: "italic",
};

/** Section titles next to "+" (Experience, Social Media, Offering, …). */
export const EDIT_PROFILE_SECTION_TITLE = {
  fontSize: 18,
  fontWeight: "bold",
  lineHeight: 24,
  color: "#000",
  includeFontPadding: false,
  textAlignVertical: "center",
};

/** Row that holds a section title and its add "+" control. */
export const EDIT_PROFILE_TITLE_ROW = {
  flexDirection: "row",
  alignItems: "center",
  gap: 10,
};

/** Hit target that keeps "+" vertically centered with EDIT_PROFILE_SECTION_TITLE. */
export const EDIT_PROFILE_ADD_BUTTON = {
  height: 24,
  minWidth: 24,
  alignItems: "center",
  justifyContent: "center",
  padding: 0,
};

export const EDIT_PROFILE_ADD_TEXT = {
  fontSize: 24,
  fontWeight: "bold",
  lineHeight: 24,
  color: "#333",
  includeFontPadding: false,
  textAlignVertical: "center",
  ...Platform.select({
    web: {
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      height: 24,
      margin: 0,
      padding: 0,
    },
    default: {},
  }),
};

function ensureEditProfilePlaceholderStyles() {
  if (Platform.OS !== "web" || typeof document === "undefined") return;
  const id = "editprofile-overview-placeholder-style";
  let style = document.getElementById(id);
  if (!style) {
    style = document.createElement("style");
    style.id = id;
    document.head.appendChild(style);
  }
  style.textContent = `
    input[data-overview-placeholder="true"]::placeholder,
    textarea[data-overview-placeholder="true"]::placeholder {
      font-size: 12px !important;
      font-style: italic !important;
      font-weight: 400 !important;
      opacity: 1 !important;
      color: ${EDIT_PROFILE_PLACEHOLDER_COLOR} !important;
    }
    input[data-overview-placeholder-dark="true"]::placeholder,
    textarea[data-overview-placeholder-dark="true"]::placeholder {
      color: ${EDIT_PROFILE_PLACEHOLDER_COLOR_DARK} !important;
    }
  `;
}

/** Props for TextInput placeholders — muted 12/italic on web; color everywhere. */
export function editProfilePlaceholderProps(darkMode) {
  ensureEditProfilePlaceholderStyles();
  return {
    placeholderTextColor: darkMode ? EDIT_PROFILE_PLACEHOLDER_COLOR_DARK : EDIT_PROFILE_PLACEHOLDER_COLOR,
    ...(Platform.OS === "web"
      ? {
          dataSet: {
            overviewPlaceholder: "true",
            ...(darkMode ? { overviewPlaceholderDark: "true" } : null),
          },
        }
      : null),
  };
}
