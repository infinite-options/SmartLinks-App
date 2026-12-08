import React, { useState } from "react";
import { SafeAreaView, ScrollView, View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { useNavigation } from "@react-navigation/native";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import BottomNavBar from "../components/BottomNavBar";
import SmsOptInForm from "../components/SmsOptInForm";
import { useDarkMode } from "../contexts/DarkModeContext";
import {
  SMS_CONSENT_STATEMENT,
  SMS_OPT_IN_CONFIRMATION,
  SMS_PRODUCT_NAME,
} from "../utils/smsConsent";

/**
 * Public Twilio reviewer page: explains opt-in, shows live form UI, confirmation mockup, legal links.
 * Route: /sms-consent (no login required).
 */
export default function SmsConsentScreen() {
  const navigation = useNavigation();
  const { darkMode } = useDarkMode();
  const [phoneNumber, setPhoneNumber] = useState("");
  const [acceptSms, setAcceptSms] = useState(false);

  return (
    <SafeAreaView style={[styles.container, darkMode && styles.darkContainer]}>
      <SmartLinksBrandHeader screen='legal' pageTitle='SMS Consent' onBackPress={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, darkMode && styles.darkTitle]}>
          SMS Consent – {SMS_PRODUCT_NAME}
        </Text>

        <Text style={[styles.body, darkMode && styles.darkBody]}>
          Users opt in to text messages by logging into the SmartLinks360 application, opening Settings → Messages
          Privacy (or Edit Profile), entering their mobile phone number, and checking the SMS consent checkbox on the
          same form before saving.
        </Text>

        <Text style={[styles.sectionLabel, darkMode && styles.darkTitle]}>
          Live opt-in form (same layout as Settings → Messages Privacy — use this as the Twilio screenshot)
        </Text>
        <SmsOptInForm
          phoneNumber={phoneNumber}
          onPhoneChange={setPhoneNumber}
          acceptSms={acceptSms}
          onAcceptSmsChange={setAcceptSms}
          demoMode
          darkMode={darkMode}
        />

        <Text style={[styles.body, darkMode && styles.darkBody, { marginTop: 20 }]}>
          <Text style={styles.bold}>Consent statement shown to users: </Text>
          &quot;{SMS_CONSENT_STATEMENT}&quot;
        </Text>

        <Text style={[styles.body, darkMode && styles.darkBody]}>
          After opting in, users receive this confirmation text:
        </Text>

        <View style={[styles.bubble, darkMode && styles.bubbleDark]}>
          <Text style={[styles.bubbleText, darkMode && styles.darkBody]}>{SMS_OPT_IN_CONFIRMATION}</Text>
        </View>

        <View style={[styles.divider, darkMode && styles.dividerDark]} />

        <Text style={[styles.body, darkMode && styles.darkBody]}>
          Privacy Policy:{" "}
          <Text style={styles.link} onPress={() => navigation.navigate("PrivacyPolicy")} accessibilityRole='link'>
            /privacyPolicy
          </Text>
          {"\n"}
          Terms & Conditions:{" "}
          <Text style={styles.link} onPress={() => navigation.navigate("TermsAndConditions")} accessibilityRole='link'>
            /terms
          </Text>
        </Text>

        <TouchableOpacity
          style={styles.closeButton}
          onPress={() => navigation.goBack()}
          accessibilityRole='button'
          accessibilityLabel='Close'
        >
          <Text style={styles.closeButtonText}>Close</Text>
        </TouchableOpacity>

        <View style={styles.bottomBuffer} />
      </ScrollView>
      <BottomNavBar navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  darkContainer: { backgroundColor: "#1a1a1a" },
  content: { padding: 20, paddingBottom: 40 },
  title: {
    fontSize: 24,
    fontWeight: "bold",
    marginBottom: 12,
    color: "#000",
  },
  darkTitle: { color: "#ffffff" },
  sectionLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#333",
    marginBottom: 10,
  },
  body: {
    fontSize: 15,
    lineHeight: 22,
    color: "#333",
    marginBottom: 14,
  },
  darkBody: { color: "#cccccc" },
  bold: { fontWeight: "700" },
  bubble: {
    maxWidth: 420,
    backgroundColor: "#E5E5EA",
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: "#C7C7CC",
    marginBottom: 20,
  },
  bubbleDark: {
    backgroundColor: "#2a2a2a",
    borderColor: "#555",
  },
  bubbleText: {
    fontSize: 14,
    lineHeight: 20,
    color: "#000",
  },
  divider: {
    height: 1,
    backgroundColor: "#DDD",
    marginVertical: 16,
  },
  dividerDark: { backgroundColor: "#444" },
  link: {
    color: "#3D5CAC",
    fontWeight: "700",
    textDecorationLine: "underline",
  },
  closeButton: {
    marginTop: 20,
    alignSelf: "center",
    backgroundColor: "#AF52DE",
    paddingVertical: 12,
    paddingHorizontal: 32,
    borderRadius: 6,
  },
  closeButtonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "bold",
  },
  bottomBuffer: { height: 100, marginBottom: 20 },
});
