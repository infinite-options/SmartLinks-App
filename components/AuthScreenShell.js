import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  Image,
  TouchableOpacity,
  StyleSheet,
  Platform,
  ScrollView,
  useWindowDimensions,
  Animated,
  Easing,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useIsFocused } from "@react-navigation/native";
import { SL } from "../config/smartLinksTheme";
import { getBrandLogoSize } from "../utils/brandLogoSize";
import { consumeAuthLogoFlight, getHomeLogoFrame } from "../utils/brandLogoTransition";

const LOGO = require("../assets/smartlinks360_app_icon.png");
const WORDMARK = require("../assets/smartlinks360_wordmark.png");

/** Final auth logo size is 25% smaller than the Home logo. */
const FINAL_LOGO_SCALE = 0.75;

/**
 * Shared Login / Sign Up chrome:
 * - Homepage atmosphere glows
 * - Logo flies from Home into the upper left only when arriving from Home
 * - Switching Login ↔ Sign Up keeps the settled corner logo in place
 * - Settled logo is tappable and returns to the main page
 * - Visible orange ring during the flight (visual, not audio)
 * - Form content sits higher; keyboard inset keeps fields scrollable above the keyboard
 */
export default function AuthScreenShell({
  title,
  subtitle,
  onLogoPress,
  children,
  scrollRef,
  contentContainerStyle,
  onScroll,
  keyboardInset = 0,
  extraBottomPad = 0,
}) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const homeLogoSize = getBrandLogoSize(windowWidth, windowHeight);
  const finalLogoSize = Math.round(homeLogoSize * FINAL_LOGO_SCALE);
  const wordmarkWidth = Math.min(220, Math.max(160, windowWidth * 0.5));
  const wordmarkHeight = wordmarkWidth * (59 / 430);
  const topPad = Math.max(insets.top, Platform.OS === "web" ? 12 : 8);
  const bottomPad = Math.max(insets.bottom, 12);
  const keyboardOpen = keyboardInset > 0;

  const logoLeft = 12;
  const logoTop = topPad;

  // Prefer the measured Home logo frame; fall back to a centered estimate.
  const startFrame = useMemo(() => {
    const measured = getHomeLogoFrame();
    if (measured?.width > 0) {
      // Home measures the wrap (logo + ring padding). Center the mark inside that wrap.
      const pad = Math.max(0, (measured.width - homeLogoSize) / 2);
      return {
        x: measured.x + pad,
        y: measured.y + pad,
        size: homeLogoSize,
      };
    }
    return {
      x: (windowWidth - homeLogoSize) / 2,
      y: Math.max(topPad + 24, windowHeight * 0.18),
      size: homeLogoSize,
    };
  }, [windowWidth, windowHeight, homeLogoSize, topPad]);

  const fly = useRef(new Animated.Value(1)).current;
  const ringPulse = useRef(new Animated.Value(0)).current;
  const [logoReady, setLogoReady] = useState(true);
  const isFocused = useIsFocused();

  // Fly only when Home armed a one-shot transition. Login ↔ Sign Up stays settled.
  useLayoutEffect(() => {
    if (!isFocused) return undefined;

    const shouldFly = consumeAuthLogoFlight();
    if (!shouldFly) {
      fly.setValue(1);
      ringPulse.setValue(0);
      setLogoReady(true);
      return undefined;
    }

    let cancelled = false;
    setLogoReady(false);
    fly.setValue(0);
    ringPulse.setValue(0);

    const flight = Animated.timing(fly, {
      toValue: 1,
      duration: 720,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });

    // Keep the ring pulsing for the whole flight so it is visibly noticeable.
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(ringPulse, {
          toValue: 1,
          duration: 420,
          useNativeDriver: true,
          easing: Easing.inOut(Easing.quad),
        }),
        Animated.timing(ringPulse, {
          toValue: 0,
          duration: 420,
          useNativeDriver: true,
          easing: Easing.inOut(Easing.quad),
        }),
      ])
    );

    pulse.start();
    flight.start(({ finished }) => {
      if (cancelled) return;
      if (finished) {
        pulse.stop();
        setLogoReady(true);
      }
    });

    return () => {
      cancelled = true;
      pulse.stop();
      flight.stop();
    };
  }, [isFocused, fly, ringPulse, startFrame.x, startFrame.y]);

  // Logo layer is laid out at the final upper-left slot (finalLogoSize).
  // Translate + scale from the Home-sized start frame into that slot.
  const startCenterX = startFrame.x + startFrame.size / 2;
  const startCenterY = startFrame.y + startFrame.size / 2;
  const endCenterX = logoLeft + finalLogoSize / 2;
  const endCenterY = logoTop + finalLogoSize / 2;

  const translateX = fly.interpolate({
    inputRange: [0, 1],
    outputRange: [startCenterX - endCenterX, 0],
  });
  const translateY = fly.interpolate({
    inputRange: [0, 1],
    outputRange: [startCenterY - endCenterY, 0],
  });
  // Home size → 25% smaller at rest. Scale is relative to the final layout size.
  const logoScale = fly.interpolate({
    inputRange: [0, 1],
    outputRange: [1 / FINAL_LOGO_SCALE, 1],
  });
  // Ring stays clearly visible mid-flight, then fades out as the logo settles.
  const ringOpacity = fly.interpolate({
    inputRange: [0, 0.15, 0.7, 1],
    outputRange: [0.15, 0.85, 0.55, 0],
  });
  const ringPulseScale = ringPulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.12],
  });

  return (
    <View style={styles.root}>
      <View style={styles.atmosphere} pointerEvents='none'>
        <View style={[styles.glow, styles.glowTop]} />
        <View style={[styles.glow, styles.glowOrange]} />
        <View style={[styles.glow, styles.glowSky]} />
      </View>

      <View pointerEvents='box-none' style={{ paddingTop: topPad }}>
        <View
          pointerEvents='box-none'
          style={[styles.topBar, { height: keyboardOpen ? 36 : finalLogoSize + 6 }]}
        >
          {title ? (
            <Text style={styles.pageLabel} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
        </View>
      </View>

      {!keyboardOpen ? (
        <Animated.View
          pointerEvents={logoReady && onLogoPress ? "auto" : "none"}
          style={[
            styles.logoFlyLayer,
            {
              left: logoLeft,
              top: logoTop,
              width: finalLogoSize,
              height: finalLogoSize,
              transform: [{ translateX }, { translateY }, { scale: logoScale }],
            },
          ]}
        >
          <Animated.View
            pointerEvents='none'
            style={[
              styles.logoRing,
              {
                width: finalLogoSize + 28,
                height: finalLogoSize + 28,
                borderRadius: (finalLogoSize + 28) / 2,
                opacity: ringOpacity,
                transform: [{ scale: ringPulseScale }],
              },
            ]}
          />
          <TouchableOpacity
            onPress={onLogoPress}
            disabled={!onLogoPress || !logoReady}
            activeOpacity={0.85}
            accessibilityRole='button'
            accessibilityLabel='SmartLinks360 logo, return to main page'
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={Platform.OS === "web" ? styles.logoHit : undefined}
          >
            <Image
              source={LOGO}
              style={{ width: finalLogoSize, height: finalLogoSize }}
              resizeMode='contain'
            />
          </TouchableOpacity>
        </Animated.View>
      ) : null}

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          {
            // Extra bottom room so focused fields can scroll fully above the keyboard.
            paddingBottom: Math.max(28, 20 + keyboardInset + extraBottomPad + bottomPad + (keyboardOpen ? 24 : wordmarkHeight + 8)),
          },
          contentContainerStyle,
        ]}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
      >
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        {children}
      </ScrollView>

      {!keyboardOpen ? (
        <View style={[styles.wordmarkFooter, { paddingBottom: bottomPad }]} pointerEvents='none'>
          <Image
            source={WORDMARK}
            style={{ width: wordmarkWidth, height: wordmarkHeight }}
            resizeMode='contain'
            accessibilityLabel='smartlinks360'
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SL.pageBg,
    overflow: "hidden",
  },
  atmosphere: {
    ...StyleSheet.absoluteFillObject,
  },
  glow: {
    position: "absolute",
    borderRadius: 999,
  },
  glowTop: {
    top: -140,
    left: "10%",
    width: 380,
    height: 380,
    backgroundColor: "rgba(0, 42, 84, 0.12)",
  },
  glowOrange: {
    bottom: "6%",
    right: -90,
    width: 260,
    height: 260,
    backgroundColor: "rgba(232, 124, 52, 0.11)",
  },
  glowSky: {
    top: "38%",
    left: -110,
    width: 240,
    height: 240,
    backgroundColor: "rgba(88, 176, 228, 0.12)",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "flex-end",
    paddingHorizontal: 14,
    zIndex: 2,
  },
  logoHit: {
    cursor: "pointer",
  },
  logoFlyLayer: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 7,
    overflow: "visible",
  },
  logoRing: {
    position: "absolute",
    borderWidth: 3,
    borderColor: SL.orange,
  },
  pageLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: SL.textSecondary,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    marginTop: 10,
    marginRight: 6,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 22,
    paddingTop: 0,
    maxWidth: 480,
    width: "100%",
    alignSelf: "center",
  },
  subtitle: {
    fontSize: 15,
    lineHeight: 22,
    color: SL.textSecondary,
    fontWeight: "500",
    textAlign: "center",
    marginBottom: 16,
    marginTop: 0,
  },
  wordmarkFooter: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    paddingTop: 8,
    backgroundColor: "transparent",
  },
});
