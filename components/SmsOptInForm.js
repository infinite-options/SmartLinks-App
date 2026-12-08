import React from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Platform } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import {
  SMS_OPERATED_BY_HEADING,
  isValidMobilePhone,
} from "../utils/smsConsent";
import { formatPhoneNumberInput } from "../utils/phoneVerification";

/**
 * Phone + SMS consent checkbox + optional Save — must appear together for Twilio A2P.
 *
 * @param {object} props
 * @param {string} props.phoneNumber
 * @param {(value: string) => void} props.onPhoneChange
 * @param {boolean} props.acceptSms
 * @param {(value: boolean) => void} props.onAcceptSmsChange
 * @param {() => void} [props.onSave] — when omitted, Save is visual-only (reviewer demo)
 * @param {boolean} [props.showSaveButton=true]
 * @param {string} [props.saveLabel="Save"]
 * @param {boolean} [props.darkMode]
 * @param {boolean} [props.demoMode] — disables real save; used on /sms-consent
 * @param {(title: string, message: string) => void} [props.onInvalidPhone]
 * @param {React.ReactNode} [props.phoneField] — custom phone UI (same form); default TextInput used when omitted
 * @param {boolean} [props.compact] — denser padding/type for tight modals
 */
export default function SmsOptInForm({
  phoneNumber,
  onPhoneChange,
  acceptSms,
  onAcceptSmsChange,
  onSave,
  showSaveButton = true,
  saveLabel = "Save",
  darkMode = false,
  demoMode = false,
  onInvalidPhone,
  phoneField = null,
  compact = false,
}) {
  const navigation = useNavigation();

  const handlePhoneChange = (text) => {
    const formatted = formatPhoneNumberInput(text);
    onPhoneChange(formatted);
    if (acceptSms && !isValidMobilePhone(formatted)) {
      onAcceptSmsChange(false);
    }
  };

  const handleToggleConsent = () => {
    const next = !acceptSms;
    if (next && !isValidMobilePhone(phoneNumber)) {
      if (onInvalidPhone) {
        onInvalidPhone(
          "Mobile Number Required",
          "Please enter a valid mobile phone number above before accepting SMS/Text Messages.",
        );
      }
      return;
    }
    onAcceptSmsChange(next);
  };

  const openPrivacy = () => navigation.navigate("PrivacyPolicy");
  const openTerms = () => navigation.navigate("TermsAndConditions");

  return (
    <View style={[styles.formCard, compact && styles.formCardCompact, darkMode && styles.formCardDark]}>
      <Text style={[styles.operatedBy, compact && styles.operatedByCompact, darkMode && styles.textDark]}>{SMS_OPERATED_BY_HEADING}</Text>

      {phoneField ? (
        phoneField
      ) : (
        <>
          <Text style={[styles.fieldLabel, compact && styles.fieldLabelCompact, darkMode && styles.textDark]}>Mobile Phone Number</Text>
          <TextInput
            style={[styles.input, compact && styles.inputCompact, darkMode && styles.inputDark]}
            value={phoneNumber}
            onChangeText={handlePhoneChange}
            placeholder='Mobile Phone Number'
            placeholderTextColor={darkMode ? "#999" : "#888"}
            keyboardType='phone-pad'
            maxLength={17}
            accessibilityLabel='Mobile Phone Number'
          />
          <Text style={[styles.helper, compact && styles.helperCompact, darkMode && styles.helperDark]}>
            Required to receive SMS/Text Messages at this number.
          </Text>
        </>
      )}

      <TouchableOpacity
        style={[styles.checkboxRow, compact && styles.checkboxRowCompact]}
        onPress={handleToggleConsent}
        activeOpacity={0.7}
        accessibilityRole='checkbox'
        accessibilityState={{ checked: acceptSms }}
        accessibilityLabel='SMS consent'
      >
        <View style={[styles.checkbox, compact && styles.checkboxCompact, acceptSms && styles.checkboxChecked, darkMode && styles.checkboxDark]}>
          {acceptSms ? <Ionicons name='checkmark' size={compact ? 14 : 16} color='#fff' /> : null}
        </View>
        <Text style={[styles.consentText, compact && styles.consentTextCompact, darkMode && styles.textDark]}>
          I agree to receive text messages from Infinite Options LLC at the mobile number entered above, about
          messages, account activity, and informational notices related to my SmartLinks360 use. Message frequency
          varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is not a
          condition of any purchase. See our{" "}
          <Text style={styles.link} onPress={openPrivacy} accessibilityRole='link'>
            Privacy Policy
          </Text>{" "}
          and{" "}
          <Text style={styles.link} onPress={openTerms} accessibilityRole='link'>
            Terms & Conditions
          </Text>
          .
        </Text>
      </TouchableOpacity>

      {showSaveButton ? (
        <TouchableOpacity
          style={[styles.saveButton, demoMode && styles.saveButtonDemo]}
          onPress={() => {
            if (demoMode) return;
            if (onSave) onSave();
          }}
          activeOpacity={demoMode ? 1 : 0.8}
          accessibilityRole='button'
          accessibilityLabel={saveLabel}
        >
          <Text style={styles.saveButtonText}>{saveLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  formCard: {
    backgroundColor: "#F5F5F5",
    borderRadius: 10,
    padding: 16,
    borderWidth: 1,
    borderColor: "#D6D5DA",
  },
  formCardCompact: {
    padding: 10,
    borderRadius: 8,
  },
  formCardDark: {
    backgroundColor: "#2a2a2a",
    borderColor: "#444",
  },
  operatedBy: {
    fontSize: 15,
    fontWeight: "700",
    color: "#111",
    marginBottom: 14,
  },
  operatedByCompact: {
    fontSize: 13,
    marginBottom: 8,
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#3D5CAC",
    marginBottom: 6,
  },
  fieldLabelCompact: {
    fontSize: 12,
    marginBottom: 4,
  },
  input: {
    backgroundColor: "#fff",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#CCC",
    paddingHorizontal: 12,
    paddingVertical: Platform.OS === "web" ? 10 : 12,
    fontSize: 16,
    color: "#111",
  },
  inputCompact: {
    paddingVertical: 8,
    fontSize: 15,
  },
  inputDark: {
    backgroundColor: "#1a1a1a",
    borderColor: "#555",
    color: "#fff",
  },
  helper: {
    fontSize: 12,
    color: "#666",
    marginTop: 6,
    marginBottom: 14,
  },
  helperCompact: {
    fontSize: 11,
    marginTop: 4,
    marginBottom: 8,
  },
  helperDark: {
    color: "#aaa",
  },
  checkboxRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 16,
  },
  checkboxRowCompact: {
    marginBottom: 0,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: "#333",
    marginRight: 10,
    marginTop: 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#fff",
  },
  checkboxCompact: {
    width: 18,
    height: 18,
    marginRight: 8,
  },
  checkboxDark: {
    borderColor: "#ccc",
    backgroundColor: "#1a1a1a",
  },
  checkboxChecked: {
    backgroundColor: "#3D5CAC",
    borderColor: "#3D5CAC",
  },
  consentText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 20,
    color: "#222",
  },
  consentTextCompact: {
    fontSize: 11,
    lineHeight: 15,
  },
  textDark: {
    color: "#eee",
  },
  link: {
    color: "#3D5CAC",
    fontWeight: "700",
    textDecorationLine: "underline",
  },
  saveButton: {
    backgroundColor: "#3D5CAC",
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: "center",
  },
  saveButtonDemo: {
    opacity: 0.95,
  },
  saveButtonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
  },
});
