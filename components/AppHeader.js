import React from "react";
import { View, Text, TouchableOpacity, StyleSheet, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useDarkMode } from "../contexts/DarkModeContext";
import { DARK_MODE_COLORS } from "../config/headerColors";

const HEADER_HEIGHT = 96;
/** Keep title clear of absolute back / right controls without capping width so aggressively that text ellipsizes. */
const SIDE_CONTROL_RESERVE = 52;

const AppHeader = ({ title, backgroundColor = "#AF52DE", onBackPress, rightButton, darkModeBackgroundColor, onTitlePress }) => {
  const { darkMode } = useDarkMode();
  const { width: windowWidth } = useWindowDimensions();

  const baseBgColor = darkMode && darkModeBackgroundColor ? darkModeBackgroundColor : backgroundColor;
  const finalBgColor = darkMode ? DARK_MODE_COLORS[baseBgColor] || baseBgColor : baseBgColor;

  const hasSideControls = !!(onBackPress || rightButton);
  // Leave room for chevron / cart, but use nearly full width so titles like "YOUR PROFILE" never become "YOUR P..."
  const titleMaxWidth = Math.max(160, windowWidth - (hasSideControls ? SIDE_CONTROL_RESERVE * 2 : 32));

  const titleStyle = [styles.headerText, darkMode && styles.darkHeader, { maxWidth: titleMaxWidth }];

  const TitleText = (
    <Text style={titleStyle} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} allowFontScaling>
      {title}
    </Text>
  );

  const Title = onTitlePress ? (
    <TouchableOpacity onPress={onTitlePress} activeOpacity={0.7} style={styles.titlePressable}>
      {TitleText}
    </TouchableOpacity>
  ) : (
    TitleText
  );

  return (
    <View style={[styles.background, { backgroundColor: finalBgColor }]}>
      <View style={styles.content}>
        {onBackPress && (
          <TouchableOpacity style={styles.backButton} onPress={onBackPress}>
            <Ionicons name='chevron-back' size={20} color='#fff' />
          </TouchableOpacity>
        )}

        {Title}

        {rightButton && <View style={styles.rightButtonContainer}>{typeof rightButton === "function" ? rightButton() : rightButton}</View>}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  background: {
    position: "relative",
    width: "100%",
    alignSelf: "stretch",
    height: HEADER_HEIGHT,
    // Moderate curve: radius 300 on narrow phones cuts deep wedges that show parent grey on the sides.
    borderBottomLeftRadius: 40,
    borderBottomRightRadius: 40,
    overflow: "hidden",
  },

  content: {
    width: "100%",
    height: HEADER_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },

  titlePressable: {
    maxWidth: "100%",
    alignItems: "center",
    justifyContent: "center",
  },

  backButton: {
    position: "absolute",
    left: 21,
    top: "50%",
    width: 36,
    height: 36,
    marginTop: -13, // Half of button height (18) minus 5px offset = -13 to align with text
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2,
  },

  headerText: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#fff",
    textAlign: "center",
    marginTop: 5,
  },

  darkHeader: {
    color: "#ffffff",
  },

  rightButtonContainer: {
    position: "absolute",
    right: 21,
    top: "50%",
    height: 36, // Match backButton height for consistent alignment
    marginTop: -13, // Half of container height (18) minus 5px offset = -13 to align with text
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2,
  },
});

export default AppHeader;
