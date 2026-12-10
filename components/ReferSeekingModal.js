/**
 * Refer someone who can help with a Seeking/Need (replaces WishDetail refer flow on Profile).
 */
import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  Modal,
  ScrollView,
  Platform,
  KeyboardAvoidingView,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useDarkMode } from "../contexts/DarkModeContext";
import ReferralSearch from "./ReferralSearch";
import { PROFILE_WISH_INFO_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { recordWishMessageResponse } from "../utils/wishMessageResponse";
import { sanitizeText } from "../utils/textSanitizer";
import { SL } from "../config/smartLinksTheme";

const isWeb = typeof window !== "undefined" && typeof document !== "undefined";

export default function ReferSeekingModal({ visible, onClose, wishUid, seekingTitle, onSubmitted }) {
  const { darkMode } = useDarkMode();
  const [referralFirstName, setReferralFirstName] = useState("");
  const [referralLastName, setReferralLastName] = useState("");
  const [referralEmail, setReferralEmail] = useState("");
  const [referralPhone, setReferralPhone] = useState("");
  const [referralNote, setReferralNote] = useState("");
  const [referredProfileUid, setReferredProfileUid] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [submitError, setSubmitError] = useState("");

  useEffect(() => {
    if (!visible) return;
    setReferralFirstName("");
    setReferralLastName("");
    setReferralEmail("");
    setReferralPhone("");
    setReferralNote("");
    setReferredProfileUid(null);
    setSubmitting(false);
    setSubmitSuccess(false);
    setSubmitError("");
  }, [visible, wishUid]);

  const handleClose = () => {
    if (submitting) return;
    onClose?.();
  };

  const handleSubmit = async () => {
    setSubmitError("");
    const profileWishId = String(wishUid || "").trim();
    if (!profileWishId) {
      setSubmitError("Seeking post not found.");
      return;
    }
    if (!referralFirstName.trim() || !referralLastName.trim() || !referralEmail.trim()) {
      setSubmitError("First name, last name, and email are required.");
      return;
    }

    setSubmitting(true);
    try {
      const responderId = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
      if (!responderId) {
        throw new Error("Please log in to submit a referral.");
      }

      const note = referralNote.trim() || `Referring ${referralFirstName.trim()} ${referralLastName.trim()} for this need.`;
      const requestBody = {
        profile_wish_id: profileWishId,
        responder_id: responderId,
        responder_note: note,
        help_type: "refer",
        referral_first_name: referralFirstName.trim(),
        referral_last_name: referralLastName.trim(),
        referral_email: referralEmail.trim(),
        referral_phone: referralPhone.trim(),
      };
      if (referredProfileUid) {
        requestBody.referral_profile_uid = referredProfileUid;
      }

      const response = await fetch(PROFILE_WISH_INFO_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result?.message || "Failed to submit referral.");
      }

      try {
        await recordWishMessageResponse(profileWishId, responderId, {
          skipApi: true,
          helpType: "refer",
          referralProfileUid: referredProfileUid,
          wishResponseUid: result?.wish_response_uid,
          responderNote: note,
        });
      } catch (e) {
        console.warn("[ReferSeekingModal] recordWishMessageResponse failed:", e);
      }

      setSubmitSuccess(true);
      onSubmitted?.(result);
    } catch (e) {
      setSubmitError(e?.message || "Failed to submit referral.");
    } finally {
      setSubmitting(false);
    }
  };

  const titleLabel = sanitizeText(seekingTitle) || "this need";

  return (
    <Modal visible={visible} transparent animationType='fade' onRequestClose={handleClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.overlay}>
        <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={handleClose} />
        <View style={[styles.box, darkMode && styles.boxDark]}>
          <View style={styles.header}>
            <Text style={[styles.headerTitle, darkMode && styles.headerTitleDark]}>Refer Someone</Text>
            <TouchableOpacity onPress={handleClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel='Close'>
              <Ionicons name='close' size={22} color={darkMode ? "#fff" : "#333"} />
            </TouchableOpacity>
          </View>

          {submitSuccess ? (
            <View style={styles.successBody}>
              <Ionicons name='checkmark-circle' size={40} color='#18884A' style={{ marginBottom: 12 }} />
              <Text style={[styles.successText, darkMode && styles.successTextDark]}>Referral submitted. Thanks for helping!</Text>
              <TouchableOpacity style={styles.doneButton} onPress={handleClose}>
                <Text style={styles.doneButtonText}>Done</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <ScrollView keyboardShouldPersistTaps='handled' contentContainerStyle={styles.body}>
              <Text style={[styles.subtitle, darkMode && styles.subtitleDark]}>
                Refer someone who can help with {titleLabel}.
              </Text>

              <Text style={[styles.sectionHeader, darkMode && styles.sectionHeaderDark]}>Search</Text>
              <ReferralSearch
                visible={visible}
                embedded
                showNewUserButton={false}
                hideEmptyState
                searchButtonColor={darkMode ? "#3D6B6C" : "#4F8A8B"}
                onSelectUser={(user) => {
                  setReferralFirstName(user.profile_personal_first_name || "");
                  setReferralLastName(user.profile_personal_last_name || "");
                  setReferralEmail(user.profile_email_id || user.profile_personal_email || user.user_email || user.email || "");
                  setReferralPhone(user.profile_personal_phone_number || user.phone || user.phone_number || "");
                  setReferredProfileUid(user.profile_personal_uid || user.profile_uid || null);
                }}
              />

              <Text style={[styles.sectionHeader, darkMode && styles.sectionHeaderDark]}>Or enter details manually</Text>
              <Text style={[styles.inputLabel, darkMode && styles.inputLabelDark]}>First Name</Text>
              <TextInput
                style={[styles.input, darkMode && styles.inputDark]}
                placeholder='First Name'
                placeholderTextColor={darkMode ? "#888" : "#999"}
                value={referralFirstName}
                onChangeText={(t) => {
                  setReferralFirstName(t);
                  setReferredProfileUid(null);
                }}
              />
              <Text style={[styles.inputLabel, darkMode && styles.inputLabelDark]}>Last Name</Text>
              <TextInput
                style={[styles.input, darkMode && styles.inputDark]}
                placeholder='Last Name'
                placeholderTextColor={darkMode ? "#888" : "#999"}
                value={referralLastName}
                onChangeText={(t) => {
                  setReferralLastName(t);
                  setReferredProfileUid(null);
                }}
              />
              <Text style={[styles.inputLabel, darkMode && styles.inputLabelDark]}>Email Address</Text>
              <TextInput
                style={[styles.input, darkMode && styles.inputDark]}
                placeholder='Email Address'
                placeholderTextColor={darkMode ? "#888" : "#999"}
                keyboardType='email-address'
                autoCapitalize='none'
                value={referralEmail}
                onChangeText={(t) => {
                  setReferralEmail(t);
                  setReferredProfileUid(null);
                }}
              />
              <Text style={[styles.inputLabel, darkMode && styles.inputLabelDark]}>Phone Number</Text>
              <TextInput
                style={[styles.input, darkMode && styles.inputDark]}
                placeholder='Phone Number'
                placeholderTextColor={darkMode ? "#888" : "#999"}
                keyboardType='phone-pad'
                value={referralPhone}
                onChangeText={(t) => {
                  setReferralPhone(t);
                  setReferredProfileUid(null);
                }}
              />
              <Text style={[styles.inputLabel, darkMode && styles.inputLabelDark]}>Why they’re a good fit</Text>
              <TextInput
                style={[styles.input, styles.noteInput, darkMode && styles.inputDark]}
                placeholder='A few words about why they would be perfect…'
                placeholderTextColor={darkMode ? "#888" : "#999"}
                multiline
                numberOfLines={4}
                textAlignVertical='top'
                value={referralNote}
                onChangeText={setReferralNote}
              />

              {submitError ? <Text style={styles.errorText}>{submitError}</Text> : null}

              <TouchableOpacity
                style={[styles.submitButton, submitting && styles.submitButtonDisabled]}
                onPress={handleSubmit}
                disabled={submitting}
                accessibilityRole='button'
                accessibilityLabel='Submit referral'
              >
                {submitting ? <ActivityIndicator color='#fff' size='small' /> : <Text style={styles.submitButtonText}>Submit referral</Text>}
              </TouchableOpacity>
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  box: {
    width: isWeb ? 440 : "92%",
    maxWidth: 480,
    maxHeight: "88%",
    backgroundColor: "#fff",
    borderRadius: 12,
    overflow: "hidden",
  },
  boxDark: {
    backgroundColor: "#2a2a2a",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#333",
  },
  headerTitleDark: {
    color: "#fff",
  },
  body: {
    padding: 16,
    paddingBottom: 24,
  },
  subtitle: {
    fontSize: 14,
    color: "#444",
    marginBottom: 12,
    lineHeight: 20,
  },
  subtitleDark: {
    color: "#ddd",
  },
  sectionHeader: {
    fontSize: 13,
    fontWeight: "700",
    color: "#000",
    letterSpacing: 0.4,
    backgroundColor: "rgba(79, 138, 139, 0.35)",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    marginBottom: 8,
    marginTop: 8,
  },
  sectionHeaderDark: {
    backgroundColor: "rgba(61, 107, 108, 0.55)",
    color: "#fff",
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#333",
    marginBottom: 6,
    marginTop: 4,
  },
  inputLabelDark: {
    color: "#e0e0e0",
  },
  input: {
    backgroundColor: "#F5F5F5",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: "#333",
    borderWidth: 1,
    borderColor: "#E5E5E5",
    marginBottom: 10,
    minHeight: 44,
  },
  noteInput: {
    minHeight: 96,
  },
  inputDark: {
    backgroundColor: "#1a1a1a",
    color: "#fff",
    borderColor: "#404040",
  },
  errorText: {
    color: "#B71C1C",
    fontSize: 13,
    marginTop: 4,
    marginBottom: 8,
  },
  submitButton: {
    marginTop: 8,
    backgroundColor: "#4F8A8B",
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: "center",
  },
  submitButtonDisabled: {
    opacity: 0.7,
  },
  submitButtonText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 15,
  },
  successBody: {
    padding: 24,
    alignItems: "center",
  },
  successText: {
    fontSize: 15,
    color: "#333",
    textAlign: "center",
    marginBottom: 16,
  },
  successTextDark: {
    color: "#eee",
  },
  doneButton: {
    backgroundColor: SL.navyDeep,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 28,
  },
  doneButtonText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 15,
  },
});
