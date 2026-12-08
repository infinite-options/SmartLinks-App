/**
 * SmartLinks360 brand tokens — sampled from app icon, wordmark, and Profile Overview mockup.
 */
export const SL = {
  navy: "#002A54",
  navyDeep: "#052D5B",
  navyText: "#0A2A4A",
  blue: "#2F80ED",
  blueSoft: "#E8F1FE",
  blueMuted: "#5B7BA6",
  orange: "#E87C34",
  orangeSoft: "#FFF3E8",
  green: "#2EAA5A",
  greenSoft: "#EAF8EF",
  yellow: "#F5C542",
  pink: "#DC78A8",
  lime: "#B8D054",
  sky: "#58B0E4",
  pageBg: "#F2F7FE",
  cardBg: "#FFFFFF",
  cardBorder: "#D9E4F2",
  textPrimary: "#0A2A4A",
  textSecondary: "#5B7BA6",
  textMuted: "#8A9BB5",
  white: "#FFFFFF",
  danger: "#B71C1C",
  online: "#2EAA5A",
  ring: ["#2F80ED", "#E87C34", "#2EAA5A", "#58B0E4"],
};

/**
 * Per-screen themes from logo figure colors (header dark enough for white icons/text).
 * Core tabs: profile, connect, account, settings, search.
 * Extended keys cover secondary flows so every screen can use SmartLinksBrandHeader.
 */
export const SL_SCREENS = {
  profile: {
    header: "#002A54",
    accent: "#2F80ED",
    accentSoft: "#E8F1FE",
    pageBg: "#F2F7FE",
    wordmark360: "#E87C34",
  },
  connect: {
    header: "#1A7AB8",
    accent: "#58B0E4",
    accentSoft: "#D8EEF9",
    pageBg: "#EEF7FC",
    wordmark360: "#F5C542",
  },
  account: {
    header: "#5A8F1F",
    accent: "#B8D054",
    accentSoft: "#E8F2D0",
    pageBg: "#F5F9EB",
    wordmark360: "#E87C34",
  },
  settings: {
    header: "#D06A20",
    accent: "#E87C34",
    accentSoft: "#FFF3E8",
    pageBg: "#FFF6EE",
    wordmark360: "#F5C542",
  },
  search: {
    header: "#C45A8C",
    accent: "#DC78A8",
    accentSoft: "#F8E0EA",
    pageBg: "#FCF0F5",
    wordmark360: "#F5C542",
  },
  events: {
    header: "#C2185B",
    accent: "#E91E63",
    accentSoft: "#FCE4EC",
    pageBg: "#FFF5F8",
    wordmark360: "#F5C542",
  },
  feed: {
    header: "#5B3A9E",
    accent: "#AF52DE",
    accentSoft: "#F3E8FF",
    pageBg: "#F8F4FC",
    wordmark360: "#E87C34",
  },
  business: {
    header: "#D06A20",
    accent: "#E87C34",
    accentSoft: "#FFF3E8",
    pageBg: "#FFF6EE",
    wordmark360: "#F5C542",
  },
  map: {
    header: "#4F8A8B",
    accent: "#58B0E4",
    accentSoft: "#E0F2F1",
    pageBg: "#F0F7F7",
    wordmark360: "#E87C34",
  },
  legal: {
    header: "#002A54",
    accent: "#2F80ED",
    accentSoft: "#E8F1FE",
    pageBg: "#F2F7FE",
    wordmark360: "#E87C34",
  },
  messages: {
    header: "#1A7AB8",
    accent: "#58B0E4",
    accentSoft: "#D8EEF9",
    pageBg: "#EEF7FC",
    wordmark360: "#F5C542",
  },
};

export function getScreenTheme(screenKey) {
  return SL_SCREENS[screenKey] || SL_SCREENS.profile;
}

export default SL;
