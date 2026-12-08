import React, { useEffect, useRef } from "react";
import {
  View,
  Text,
  Image,
  TouchableOpacity,
  StyleSheet,
  Platform,
  useWindowDimensions,
  Animated,
  Easing,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SL } from "../config/smartLinksTheme";
import { getBrandLogoSize } from "../utils/brandLogoSize";
import { armAuthLogoFlight, measureLogoInWindow } from "../utils/brandLogoTransition";
import versionData from "../version.json";

const LOGO = require("../assets/smartlinks360_app_icon.png");
const WORDMARK = require("../assets/smartlinks360_wordmark.png");

/** Home screen: show version / last-build line (PM version, app version, last change). */
const SHOW_HOME_BUILD_INFO = true;

const ACTIONS = [
  { key: "signup", label: "Sign Up", color: SL.orange, route: "SignUp" },
  { key: "how", label: "How It Works", color: SL.sky, route: "HowItWorksScreen" },
  { key: "login", label: "Log In", color: SL.navy, route: "Login" },
];

function loadHomeFonts() {
  if (Platform.OS !== "web" || typeof document === "undefined") return;
  if (document.getElementById("smartlinks-home-fonts")) return;
  const link = document.createElement("link");
  link.id = "smartlinks-home-fonts";
  link.rel = "stylesheet";
  link.href =
    "https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700;800&family=Fraunces:opsz,wght@9..144,600;9..144,700&display=swap";
  document.head.appendChild(link);
}

export default function HomeScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const isTablet = Math.min(windowWidth, windowHeight) >= 768 || windowWidth >= 768;
  const homeColumnWidth = isTablet ? Math.min(520, windowWidth * 0.58) : Math.min(windowWidth, 440);
  const logoSize = getBrandLogoSize(windowWidth, windowHeight);
  const wordmarkWidth = isTablet ? 340 : Math.min(280, Math.max(200, windowWidth * 0.72));
  const wordmarkHeight = wordmarkWidth * (59 / 430);
  const headlineSize = isTablet ? 34 : Math.max(22, Math.min(28, windowWidth / 14));
  const supportSize = isTablet ? 17 : 15;
  const buildInfoFontSize = isTablet ? 12 : Math.max(8, Math.min(11, (windowWidth - 32) / 52));

  const logoWrapRef = useRef(null);
  const logoOpacity = useRef(new Animated.Value(0)).current;
  const logoScale = useRef(new Animated.Value(0.88)).current;
  const brandOpacity = useRef(new Animated.Value(0)).current;
  const brandY = useRef(new Animated.Value(14)).current;
  const ctaOpacity = useRef(new Animated.Value(0)).current;
  const ctaY = useRef(new Animated.Value(18)).current;
  const ringPulse = useRef(new Animated.Value(0)).current;

  const captureLogoFrame = () => measureLogoInWindow(logoWrapRef);

  const goToAuth = (route) => {
    measureLogoInWindow(logoWrapRef, () => {
      armAuthLogoFlight();
      navigation.navigate(route);
    });
  };

  useEffect(() => {
    loadHomeFonts();
    Animated.sequence([
      Animated.parallel([
        Animated.timing(logoOpacity, { toValue: 1, duration: 520, useNativeDriver: true, easing: Easing.out(Easing.cubic) }),
        Animated.spring(logoScale, { toValue: 1, friction: 7, tension: 60, useNativeDriver: true }),
      ]),
      Animated.parallel([
        Animated.timing(brandOpacity, { toValue: 1, duration: 420, useNativeDriver: true }),
        Animated.timing(brandY, { toValue: 0, duration: 420, useNativeDriver: true, easing: Easing.out(Easing.cubic) }),
      ]),
      Animated.parallel([
        Animated.timing(ctaOpacity, { toValue: 1, duration: 380, useNativeDriver: true }),
        Animated.timing(ctaY, { toValue: 0, duration: 380, useNativeDriver: true, easing: Easing.out(Easing.cubic) }),
      ]),
    ]).start();

    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(ringPulse, { toValue: 1, duration: 2200, useNativeDriver: true, easing: Easing.inOut(Easing.quad) }),
        Animated.timing(ringPulse, { toValue: 0, duration: 2200, useNativeDriver: true, easing: Easing.inOut(Easing.quad) }),
      ])
    );
    pulse.start();
    return () => pulse.stop();
  }, [logoOpacity, logoScale, brandOpacity, brandY, ctaOpacity, ctaY, ringPulse]);

  const ringScale = ringPulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] });
  const ringOpacity = ringPulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.12] });

  return (
    <View style={[styles.root, { paddingTop: Math.max(insets.top, 12), paddingBottom: Math.max(insets.bottom, 16) }]}>
      <View style={styles.atmosphere} pointerEvents='none'>
        <View style={[styles.glow, styles.glowTop]} />
        <View style={[styles.glow, styles.glowOrange]} />
        <View style={[styles.glow, styles.glowSky]} />
        <View style={styles.gridHint} />
      </View>

      <View style={[styles.stage, { width: homeColumnWidth, maxWidth: "100%" }]}>
        <Animated.View
          ref={logoWrapRef}
          collapsable={false}
          onLayout={captureLogoFrame}
          style={[
            styles.logoWrap,
            {
              width: logoSize + 28,
              height: logoSize + 28,
              opacity: logoOpacity,
              transform: [{ scale: logoScale }],
            },
          ]}
        >
          <Animated.View
            style={[
              styles.logoRing,
              {
                width: logoSize + 28,
                height: logoSize + 28,
                borderRadius: (logoSize + 28) / 2,
                opacity: ringOpacity,
                transform: [{ scale: ringScale }],
              },
            ]}
          />
          <Image
            source={LOGO}
            style={{ width: logoSize, height: logoSize }}
            resizeMode='contain'
            accessibilityLabel='SmartLinks 360 logo'
          />
        </Animated.View>

        <Animated.View
          style={[
            styles.brandBlock,
            {
              opacity: brandOpacity,
              transform: [{ translateY: brandY }],
            },
          ]}
        >
          <Image
            source={WORDMARK}
            style={{ width: wordmarkWidth, height: wordmarkHeight }}
            resizeMode='contain'
            accessibilityLabel='smartlinks360'
          />
          <Text
            style={[
              styles.headline,
              {
                fontSize: headlineSize,
                lineHeight: Math.round(headlineSize * 1.25),
                fontFamily: Platform.select({
                  web: '"Fraunces", Georgia, serif',
                  ios: "Georgia",
                  android: "serif",
                  default: undefined,
                }),
              },
            ]}
          >
            It pays to be connected
          </Text>
          <Text
            style={[
              styles.support,
              {
                fontSize: supportSize,
                lineHeight: Math.round(supportSize * 1.45),
                fontFamily: Platform.select({
                  web: '"Manrope", system-ui, sans-serif',
                  default: undefined,
                }),
              },
            ]}
          >
            Build your circle, share opportunities, and grow together.
          </Text>
        </Animated.View>

        <Animated.View
          style={[
            styles.ctaRow,
            {
              opacity: ctaOpacity,
              transform: [{ translateY: ctaY }],
            },
          ]}
        >
          {ACTIONS.map((action) => (
            <TouchableOpacity
              key={action.key}
              style={[styles.ctaBtn, { backgroundColor: action.color }]}
              onPress={() => {
                if (action.route === "Login" || action.route === "SignUp") goToAuth(action.route);
                else navigation.navigate(action.route);
              }}
              activeOpacity={0.85}
              accessibilityRole='button'
              accessibilityLabel={action.label}
            >
              <Text
                style={[
                  styles.ctaLabel,
                  {
                    fontFamily: Platform.select({
                      web: '"Manrope", system-ui, sans-serif',
                      default: undefined,
                    }),
                  },
                ]}
                numberOfLines={2}
              >
                {action.label}
              </Text>
            </TouchableOpacity>
          ))}
        </Animated.View>

        <TouchableOpacity
          style={styles.privacyLink}
          onPress={() => navigation.navigate("PrivacyPolicy")}
          activeOpacity={0.7}
          accessibilityRole='link'
          accessibilityLabel='Privacy Policy'
        >
          <Text style={styles.privacyLinkText}>Privacy Policy</Text>
        </TouchableOpacity>

        {SHOW_HOME_BUILD_INFO ? (
          <Text
            style={[styles.buildInfo, { fontSize: buildInfoFontSize }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.65}
            ellipsizeMode='clip'
          >
            PM {versionData.pm_version} Version {versionData.version} - Last Change: {versionData.last_change}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SL.pageBg,
    alignItems: "center",
    justifyContent: "center",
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
    top: -120,
    left: "15%",
    width: 420,
    height: 420,
    backgroundColor: "rgba(0, 42, 84, 0.14)",
  },
  glowOrange: {
    bottom: "8%",
    right: -80,
    width: 280,
    height: 280,
    backgroundColor: "rgba(232, 124, 52, 0.12)",
  },
  glowSky: {
    bottom: "22%",
    left: -100,
    width: 260,
    height: 260,
    backgroundColor: "rgba(88, 176, 228, 0.14)",
  },
  gridHint: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.04,
    backgroundColor: "transparent",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: SL.navy,
  },
  stage: {
    alignItems: "center",
    paddingHorizontal: 20,
  },
  logoWrap: {
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 18,
  },
  logoRing: {
    position: "absolute",
    borderWidth: 2,
    borderColor: SL.orange,
  },
  brandBlock: {
    alignItems: "center",
    width: "100%",
    marginBottom: 28,
  },
  headline: {
    marginTop: 18,
    color: SL.navyText,
    fontWeight: "700",
    textAlign: "center",
    letterSpacing: -0.4,
  },
  support: {
    marginTop: 10,
    color: SL.textSecondary,
    fontWeight: "500",
    textAlign: "center",
    maxWidth: 360,
    paddingHorizontal: 8,
  },
  ctaRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "stretch",
    justifyContent: "space-between",
    gap: 10,
  },
  ctaBtn: {
    flex: 1,
    minHeight: 52,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  ctaLabel: {
    color: SL.white,
    fontSize: 14,
    fontWeight: "700",
    textAlign: "center",
    letterSpacing: 0.2,
  },
  privacyLink: {
    marginTop: 22,
    paddingVertical: 8,
    alignSelf: "center",
  },
  privacyLinkText: {
    color: SL.blue,
    fontSize: 13,
    fontWeight: "600",
    textAlign: "center",
    textDecorationLine: "underline",
  },
  buildInfo: {
    marginTop: 4,
    color: SL.textMuted,
    textAlign: "center",
    width: "100%",
    fontFamily: Platform.OS === "web" ? "Manrope, system-ui, sans-serif" : undefined,
  },
});
