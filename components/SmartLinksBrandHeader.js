import React from "react";
import { View, Text, Image, TouchableOpacity, StyleSheet, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SL, getScreenTheme } from "../config/smartLinksTheme";

/**
 * Brand header: logo mark + smartlinks360 wordmark + action icons.
 * Pass `screen` (see SL_SCREENS in smartLinksTheme) for logo-derived theme colors,
 * or override with `backgroundColor` / `accent360`.
 * `rightButton` is an alias for `rightExtra` (legacy AppHeader prop).
 */
export default function SmartLinksBrandHeader({
  screen = "profile",
  backgroundColor,
  accent360,
  pageTitle,
  onBackPress,
  onSearchPress,
  onNotificationsPress,
  onSettingsPress,
  onTitlePress,
  notificationCount = 0,
  showBrand = true,
  rightExtra = null,
  rightButton = null,
}) {
  const trailing = rightExtra ?? rightButton;
  const insets = useSafeAreaInsets();
  const topPad = Math.max(insets.top, Platform.OS === "web" ? 12 : 0);
  const theme = getScreenTheme(screen);
  const headerBg = backgroundColor || theme.header;
  const mark360 = accent360 || theme.wordmark360 || SL.orange;

  const Brand = (
    <View style={styles.brand}>
      <Image source={require("../assets/smartlinks360_app_icon.png")} style={styles.logo} resizeMode='contain' />
      <View>
        <Text style={styles.wordmark} accessibilityRole='header'>
          <Text style={styles.wordmarkSmart}>smartlinks</Text>
          <Text style={[styles.wordmark360, { color: mark360 }]}>360</Text>
        </Text>
        {pageTitle ? <Text style={styles.pageTitle}>{pageTitle}</Text> : null}
      </View>
    </View>
  );

  return (
    <View style={[styles.wrap, { paddingTop: topPad, backgroundColor: headerBg }]}>
      <View style={styles.row}>
        <View style={styles.left}>
          {onBackPress ? (
            <TouchableOpacity onPress={onBackPress} style={styles.iconBtn} accessibilityRole='button' accessibilityLabel='Go back'>
              <Ionicons name='chevron-back' size={22} color={SL.white} />
            </TouchableOpacity>
          ) : null}
          {showBrand ? (
            onTitlePress ? (
              <TouchableOpacity onPress={onTitlePress} activeOpacity={0.7} accessibilityRole='button'>
                {Brand}
              </TouchableOpacity>
            ) : (
              Brand
            )
          ) : null}
        </View>

        <View style={styles.right}>
          {trailing}
          {onSearchPress ? (
            <TouchableOpacity onPress={onSearchPress} style={styles.iconBtn} accessibilityRole='button' accessibilityLabel='Search'>
              <Ionicons name='search' size={22} color={SL.white} />
            </TouchableOpacity>
          ) : null}
          {onNotificationsPress ? (
            <TouchableOpacity onPress={onNotificationsPress} style={styles.iconBtn} accessibilityRole='button' accessibilityLabel='Notifications'>
              <Ionicons name='notifications-outline' size={22} color={SL.white} />
              {notificationCount > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{notificationCount > 9 ? "9+" : String(notificationCount)}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
          ) : null}
          {onSettingsPress ? (
            <TouchableOpacity onPress={onSettingsPress} style={styles.iconBtn} accessibilityRole='button' accessibilityLabel='Settings'>
              <Ionicons name='settings-outline' size={22} color={SL.white} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: "100%",
    paddingBottom: 12,
  },
  row: {
    minHeight: 48,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  left: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    gap: 4,
  },
  brand: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  logo: {
    width: 36,
    height: 36,
    borderRadius: 8,
  },
  wordmark: {
    fontSize: 20,
    letterSpacing: -0.3,
  },
  wordmarkSmart: {
    color: SL.white,
    fontWeight: "700",
  },
  wordmark360: {
    fontWeight: "800",
  },
  pageTitle: {
    marginTop: 1,
    fontSize: 11,
    fontWeight: "700",
    color: "rgba(255,255,255,0.85)",
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  right: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  iconBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  badge: {
    position: "absolute",
    top: 4,
    right: 4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: "#E53935",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  badgeText: {
    color: SL.white,
    fontSize: 10,
    fontWeight: "700",
  },
});
