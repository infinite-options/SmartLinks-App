/**
 * "I can help" response modal for Seeking/Needs (WishDetail help flow on Profile).
 * Shows prior responses for this need + note field, submits via PROFILE_WISH_INFO.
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
import { PROFILE_WISH_INFO_ENDPOINT, PROFILE_WISH_RESPONSE_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { recordWishMessageResponse } from "../utils/wishMessageResponse";
import { wishResponseDisplayMessage } from "../utils/wishResponseMessage";
import { sanitizeText } from "../utils/textSanitizer";
import { SL } from "../config/smartLinksTheme";

const isWeb = typeof window !== "undefined" && typeof document !== "undefined";

const formatDateForDisplay = (value) => {
  if (!value || typeof value !== "string" || value.trim() === "") return "";
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const [, y, m, d] = match;
    return `${parseInt(m, 10)}/${parseInt(d, 10)}/${y}`;
  }
  return trimmed;
};

export default function HelpSeekingModal({ visible, onClose, wishUid, seekingTitle, onSubmitted }) {
  const { darkMode } = useDarkMode();
  const [howICanHelp, setHowICanHelp] = useState("");
  const [existingResponses, setExistingResponses] = useState([]);
  const [loadingResponses, setLoadingResponses] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [submitError, setSubmitError] = useState("");

  useEffect(() => {
    if (!visible) return;
    setHowICanHelp("");
    setSubmitting(false);
    setSubmitSuccess(false);
    setSubmitError("");
    setExistingResponses([]);

    let cancelled = false;
    (async () => {
      const wishId = String(wishUid || "").trim();
      const profileUid = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
      if (!wishId || !profileUid) return;
      setLoadingResponses(true);
      try {
        const res = await fetch(`${PROFILE_WISH_RESPONSE_ENDPOINT}/${encodeURIComponent(profileUid)}`);
        const json = await res.json();
        const rows = Array.isArray(json?.data) ? json.data : [];
        const matches = rows
          .filter((row) => String(row.wr_profile_wish_id || "").trim() === wishId)
          .sort((a, b) => String(b.wr_datetime || "").localeCompare(String(a.wr_datetime || "")));
        if (!cancelled) setExistingResponses(matches);
      } catch (e) {
        console.warn("[HelpSeekingModal] fetchMyWishResponse failed:", e);
        if (!cancelled) setExistingResponses([]);
      } finally {
        if (!cancelled) setLoadingResponses(false);
      }
    })();

    return () => {
      cancelled = true;
    };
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
    const note = howICanHelp.trim();
    if (!note) {
      setSubmitError("Explain why you are perfect for this need before submitting.");
      return;
    }

    setSubmitting(true);
    try {
      const responderId = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
      if (!responderId) {
        throw new Error("Please log in to submit a response.");
      }

      const requestBody = {
        profile_wish_id: profileWishId,
        responder_id: responderId,
        responder_note: note,
        help_type: "help",
      };

      const response = await fetch(PROFILE_WISH_INFO_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result?.message || "Failed to submit response.");
      }

      const wishResponseUid = result?.wish_response_uid || null;

      try {
        await recordWishMessageResponse(profileWishId, responderId, {
          skipApi: true,
          helpType: "help",
          wishResponseUid,
          responderNote: note,
        });
      } catch (e) {
        console.warn("[HelpSeekingModal] recordWishMessageResponse failed:", e);
      }

      setSubmitSuccess(true);
      onSubmitted?.({
        ...result,
        wish_response_uid: wishResponseUid,
        responder_note: note,
      });
    } catch (e) {
      setSubmitError(e?.message || "Failed to submit response.");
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
            <Text style={[styles.headerTitle, darkMode && styles.headerTitleDark]}>I can help</Text>
            <TouchableOpacity onPress={handleClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel='Close'>
              <Ionicons name='close' size={22} color={darkMode ? "#fff" : "#333"} />
            </TouchableOpacity>
          </View>

          {submitSuccess ? (
            <View style={styles.successBody}>
              <Ionicons name='checkmark-circle' size={40} color='#18884A' style={{ marginBottom: 12 }} />
              <Text style={[styles.successText, darkMode && styles.successTextDark]}>Your response has been submitted!</Text>
              <TouchableOpacity style={styles.doneButton} onPress={handleClose}>
                <Text style={styles.doneButtonText}>Done</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <ScrollView keyboardShouldPersistTaps='handled' contentContainerStyle={styles.body}>
              <Text style={[styles.subtitle, darkMode && styles.subtitleDark]}>Offer to help with {titleLabel}.</Text>

              {loadingResponses ? (
                <ActivityIndicator style={{ marginVertical: 12 }} color={darkMode ? "#aaa" : "#4F8A8B"} />
              ) : existingResponses.length > 0 ? (
                <View style={[styles.pastBlock, darkMode && styles.pastBlockDark]}>
                  <Text style={[styles.sectionHeader, darkMode && styles.sectionHeaderDark]}>
                    {existingResponses.length === 1 ? "Your Response" : "Your Responses"}
                    {existingResponses.length === 1 && existingResponses[0].wr_datetime
                      ? ` · ${formatDateForDisplay(existingResponses[0].wr_datetime)}`
                      : ""}
                  </Text>
                  {existingResponses.map((response, index) => {
                    const messageText = wishResponseDisplayMessage(response.wr_responder_note);
                    return (
                      <View
                        key={response.wish_response_uid || `${response.wr_datetime || "response"}-${index}`}
                        style={[styles.responseEntry, index > 0 && styles.responseEntryBorder, darkMode && index > 0 && styles.responseEntryBorderDark]}
                      >
                        {existingResponses.length > 1 && response.wr_datetime ? (
                          <Text style={[styles.responseDate, darkMode && styles.responseDateDark]}>{formatDateForDisplay(response.wr_datetime)}</Text>
                        ) : null}
                        <Text style={[styles.responseType, darkMode && styles.responseTypeDark]}>
                          {response.wr_type === "refer" ? "I am referring someone else" : "I can help"}
                        </Text>
                        {messageText ? (
                          <Text style={[styles.responseNote, darkMode && styles.responseNoteDark]}>{messageText}</Text>
                        ) : (
                          <Text style={[styles.responseNote, styles.responseNoteMuted, darkMode && styles.responseNoteMutedDark]}>No message</Text>
                        )}
                      </View>
                    );
                  })}
                </View>
              ) : null}

              <Text style={[styles.inputLabel, darkMode && styles.inputLabelDark]}>Why you’re a good fit</Text>
              <TextInput
                style={[styles.input, styles.noteInput, darkMode && styles.inputDark]}
                placeholder='Explain why you are perfect for this gig…'
                placeholderTextColor={darkMode ? "#888" : "#999"}
                multiline
                numberOfLines={6}
                textAlignVertical='top'
                value={howICanHelp}
                onChangeText={setHowICanHelp}
              />

              {submitError ? <Text style={styles.errorText}>{submitError}</Text> : null}

              <TouchableOpacity
                style={[styles.submitButton, submitting && styles.submitButtonDisabled]}
                onPress={handleSubmit}
                disabled={submitting}
                accessibilityRole='button'
                accessibilityLabel='Submit I can help response'
              >
                {submitting ? <ActivityIndicator color='#fff' size='small' /> : <Text style={styles.submitButtonText}>Submit</Text>}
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
  pastBlock: {
    marginBottom: 12,
    backgroundColor: "#F7F7F7",
    borderRadius: 8,
    padding: 10,
  },
  pastBlockDark: {
    backgroundColor: "#1f1f1f",
  },
  sectionHeader: {
    fontSize: 13,
    fontWeight: "700",
    color: "#000",
    marginBottom: 8,
  },
  sectionHeaderDark: {
    color: "#fff",
  },
  responseEntry: {
    paddingVertical: 6,
  },
  responseEntryBorder: {
    borderTopWidth: 1,
    borderTopColor: "#e5e5e5",
    marginTop: 4,
    paddingTop: 10,
  },
  responseEntryBorderDark: {
    borderTopColor: "#404040",
  },
  responseDate: {
    fontSize: 12,
    color: "#888",
    marginBottom: 2,
  },
  responseDateDark: {
    color: "#aaa",
  },
  responseType: {
    fontSize: 13,
    fontWeight: "700",
    color: "#4F8A8B",
    marginBottom: 4,
  },
  responseTypeDark: {
    color: "#7eb5b6",
  },
  responseNote: {
    fontSize: 14,
    color: "#333",
    lineHeight: 20,
  },
  responseNoteDark: {
    color: "#e0e0e0",
  },
  responseNoteMuted: {
    color: "#999",
    fontStyle: "italic",
  },
  responseNoteMutedDark: {
    color: "#888",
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
    minHeight: 120,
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
    backgroundColor: "#18884A",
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
