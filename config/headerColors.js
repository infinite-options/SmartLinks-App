/**
 * Centralized Header Colors Configuration
 *
 * This file contains all header background colors for different screens.
 * To change a header color, simply update the value in this file.
 *
 * Usage in screens:
 *   import { getHeaderColor } from '../config/headerColors';
 *   <AppHeader title="My Screen" backgroundColor={getHeaderColor('MyScreen')} />
 */

export const HEADER_COLORS = {
  // Default/Main screens
  default: "#AF52DE", // Purple - default for most screens
  // profile: "#AF52DE", // Purple
  // profile: "#800000", // Maroon (SmartLinks 360)
  profile: "#002A54", // SmartLinks360 navy
  // editProfile: "#AF52DE", // Purple
  // editProfile: "#929090", // Gray (SmartLinks 360)
  editProfile: "#002A54", // SmartLinks360 navy
  // Logo-derived SmartLinks360 themes (see config/smartLinksTheme.js SL_SCREENS)
  settings: "#D06A20", // Orange (logo)
  network: "#1A7AB8", // Sky blue (Connect / logo)
  account: "#5A8F1F", // Lime/green (logo)
  search: "#C45A8C", // Rose/pink (logo)
  events: "#C2185B", // Raspberry (Events)
  changePassword: "#AF52DE", // Purple
  verifyPhone: "#4B2E83", // Deep Purple (settings family)
  businessProfile: "#AF52DE", // Purple
  editBusinessProfile: "#929090", // Gray (same as editProfile)
  login: "#002A54", // SmartLinks360 navy
  signUp: "#002A54", // SmartLinks360 navy
  userInfo: "#002A54", // SmartLinks360 navy (Complete Your Profile)

  // Detail/View screens (Orange)
  profileView: "#FF9500", // Orange - for viewing other users' profiles
  wishDetail: "#FF9500", // Orange
  offeringDetail: "#FF9500", // Orange
  reviewDetail: "#FF9500", // Orange
  wishResponses: "#FF9500", // Orange

  // Special screens
  shoppingCart: "#9C45F7", // Purple variant
  accountType: "#007AFF", // Blue

  // Legal/Info screens
  termsAndConditions: "#AF52DE", // Purple
  privacyPolicy: "#AF52DE", // Purple
  childSafety: "#AF52DE", // Purple
  deleteAccountInfo: "#AF52DE", // Purple
};

/**
 * Dark mode color mappings
 * Automatically generates darker versions of colors for dark mode
 */
export const DARK_MODE_COLORS = {
  "#AF52DE": "#8B4C9F", // Purple -> Darker Purple
  "#FF9500": "#CC7700", // Orange -> Darker Orange
  "#9C45F7": "#7B35C7", // Purple variant -> Darker Purple
  "#007AFF": "#0051D5", // Blue -> Darker Blue
  "#800000": "#660000", // Maroon -> Darker Maroon
  "#002A54": "#001A36", // SmartLinks360 navy -> Darker navy
  "#929090": "#6B6B6B", // Gray -> Darker Gray
  "#2434C2": "#1C2899", // Blue (Connect) -> Darker Blue
  "#18884A": "#126B38", // Green -> Darker Green
  "#4F8A8B": "#3D6B6C", // Search (teal) -> Darker teal
  "#1A7AB8": "#145A88", // SmartLinks Connect sky
  "#5A8F1F": "#3F6614", // SmartLinks Account lime
  "#D06A20": "#A35218", // SmartLinks Settings orange
  "#C45A8C": "#9A426C", // SmartLinks Search rose
  "#C2185B": "#8E1244", // Events (raspberry) -> Darker raspberry
};

/**
 * Get header color for a screen
 * @param {string} screenName - Name of the screen (key from HEADER_COLORS)
 * @returns {string} Color hex code
 */
export const getHeaderColor = (screenName) => {
  return HEADER_COLORS[screenName] || HEADER_COLORS.default;
};

/**
 * Get dark mode header color for a screen
 * @param {string} screenName - Name of the screen (key from HEADER_COLORS)
 * @returns {string} Dark mode color hex code
 */
export const getDarkModeHeaderColor = (screenName) => {
  const lightColor = getHeaderColor(screenName);
  return DARK_MODE_COLORS[lightColor] || lightColor;
};

/**
 * Get both light and dark mode colors for a screen
 * @param {string} screenName - Name of the screen
 * @returns {object} { backgroundColor, darkModeBackgroundColor }
 */
export const getHeaderColors = (screenName) => {
  return {
    backgroundColor: getHeaderColor(screenName),
    darkModeBackgroundColor: getDarkModeHeaderColor(screenName),
  };
};
