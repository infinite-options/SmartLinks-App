import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Modal, ScrollView, Alert } from "react-native";
import { Ionicons, MaterialIcons } from "@expo/vector-icons";
import { DEFAULT_NEARBY_SETTINGS, loadNearbySettings, normalizeCircleTypesMap, persistNearbySettings } from "../utils/nearbySettings";
import { CIRCLE_GROUP_OPTIONS } from "../utils/relationshipTypes";
import { formatShareLocationDurationLabel, getLastLiveLocationError } from "../utils/liveLocationSharing";

const PRIMARY = "#4B2E83";

const SHARE_OPTIONS = [
  { key: "everyone", label: "Everyone (all app users)" },
  { key: "specific", label: "My Circles" },
  { key: "no_one", label: "Do not share my location" },
];

const RECEIVE_OPTIONS = [
  { key: "everyone", label: "Everyone (all app users)" },
  { key: "specific", label: "My Circles" },
];

const CIRCLE_TYPES = CIRCLE_GROUP_OPTIONS;

function cloneSettings(settings) {
  return {
    shareWith: settings?.shareWith || DEFAULT_NEARBY_SETTINGS.shareWith,
    shareWithTypes: normalizeCircleTypesMap(settings?.shareWithTypes),
    receiveFrom: settings?.receiveFrom || DEFAULT_NEARBY_SETTINGS.receiveFrom,
    receiveFromTypes: normalizeCircleTypesMap(settings?.receiveFromTypes),
  };
}

/**
 * Single Location Privacy popup with Cancel / Save only.
 * Options expand/collapse in place; Save applies sharing on/off + prefs, then closes.
 */
export default function NearbyLocationPrivacyModal({ visible, onClose, darkMode, onSettingsChange, sharingActive = false, onStopSharing, onConfirmEnable }) {
  const [draft, setDraft] = useState(DEFAULT_NEARBY_SETTINGS);
  /** Share radio including "no_one" — local until Save. */
  const [draftShareKey, setDraftShareKey] = useState("no_one");
  const [saving, setSaving] = useState(false);

  // Seed draft once when the modal opens so edits stay local until Save / Cancel.
  useEffect(() => {
    if (!visible) {
      setSaving(false);
      return undefined;
    }
    let cancelled = false;
    void loadNearbySettings().then((settings) => {
      if (cancelled) return;
      const next = cloneSettings(settings);
      setDraft(next);
      setDraftShareKey(sharingActive ? next.shareWith : "no_one");
    });
    return () => {
      cancelled = true;
    };
    // Only re-seed when the modal opens; sharingActive is read from the open moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const receiveDisabled = draftShareKey === "no_one";
  const mutedIcon = receiveDisabled ? "#b0b0b0" : PRIMARY;
  const mutedTextStyle = receiveDisabled ? styles.optionTextDisabled : darkMode ? styles.optionTextDark : null;
  const mutedLabelStyle = receiveDisabled ? styles.groupLabelDisabled : darkMode ? styles.groupLabelDark : null;

  const patchDraft = (partial) => {
    setDraft((prev) => ({ ...prev, ...partial }));
  };

  const handleSelectShareWith = (key) => {
    setDraftShareKey(key);
    if (key !== "no_one") {
      patchDraft({ shareWith: key });
    }
  };

  const handleCancel = () => {
    if (saving) return;
    onClose?.();
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const nextSettings =
        draftShareKey === "no_one"
          ? draft
          : {
              ...draft,
              shareWith: draftShareKey,
            };

      // On web, GPS must be the first await in this click handler — browsers only treat
      // geolocation as allowed during a transient user gesture. Persisting settings first
      // (network) drops that gesture and Chrome reports PERMISSION_DENIED.
      let enableFailed = false;
      if (draftShareKey !== "no_one" && !sharingActive) {
        const enabled = await onConfirmEnable?.();
        if (enabled === false) enableFailed = true;
      }

      // Audience prefs are still saved even if live-share start fails.
      await persistNearbySettings(nextSettings);
      onSettingsChange?.(nextSettings);

      if (draftShareKey === "no_one") {
        await onStopSharing?.();
      }

      if (enableFailed) {
        Alert.alert(
          "Location privacy saved",
          getLastLiveLocationError() || "Your audience settings were saved, but live location sharing could not be started. Check location permission and try Save again.",
        );
      }
      onClose?.();
    } catch (err) {
      console.warn("[Location Privacy] Save failed:", err?.message || err);
      Alert.alert("Couldn't save", "Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType='fade' onRequestClose={handleCancel}>
      <View style={styles.modalOverlay}>
        <View style={[styles.modalBox, darkMode && styles.modalBoxDark]}>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false} bounces={false}>
            <Text style={[styles.title, darkMode && styles.titleDark]}>Location Privacy</Text>
            <Text style={[styles.subtitle, darkMode && styles.subtitleDark]}>Control who can see your location and who you get notified about.</Text>

            <View style={styles.warningBanner}>
              <MaterialIcons name='warning' size={28} color='#c0392b' style={{ marginBottom: 6 }} />
              <Text style={[styles.warningText, darkMode && styles.subtitleDark]}>Turning this on will share your live location for the next {formatShareLocationDurationLabel()}.</Text>
              <Text style={[styles.warningText, styles.warningTextSecondLine, darkMode && styles.subtitleDark]}>You can turn it off anytime by choosing “Do not share my location”.</Text>
            </View>

            <Text style={[styles.groupLabel, darkMode && styles.groupLabelDark, { marginTop: 8 }]}>Share My Location With</Text>
            {SHARE_OPTIONS.map(({ key, label }) => (
              <React.Fragment key={key}>
                <TouchableOpacity style={styles.optionRow} onPress={() => handleSelectShareWith(key)} activeOpacity={0.7}>
                  <Ionicons name={draftShareKey === key ? "radio-button-on" : "radio-button-off"} size={18} color={PRIMARY} style={{ marginRight: 10 }} />
                  <Text style={[styles.optionText, darkMode && styles.optionTextDark]}>{label}</Text>
                </TouchableOpacity>
                {key === "specific" && draftShareKey === "specific" && (
                  <View style={styles.checkboxGroup}>
                    {CIRCLE_TYPES.map(({ key: circleKey, label: circleLabel }) => (
                      <TouchableOpacity
                        key={circleKey}
                        style={styles.checkboxRow}
                        onPress={() =>
                          patchDraft({
                            shareWithTypes: { ...draft.shareWithTypes, [circleKey]: !draft.shareWithTypes[circleKey] },
                          })
                        }
                        activeOpacity={0.7}
                      >
                        <Ionicons name={draft.shareWithTypes[circleKey] ? "checkbox" : "square-outline"} size={17} color={PRIMARY} style={{ marginRight: 10 }} />
                        <Text style={[styles.optionText, darkMode && styles.optionTextDark]}>{circleLabel}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </React.Fragment>
            ))}

            <View style={[styles.divider, darkMode && styles.dividerDark]} />
            <Text style={[styles.groupLabel, mutedLabelStyle]}>Receive Location-based Notifications From</Text>
            {RECEIVE_OPTIONS.map(({ key, label }) => (
              <React.Fragment key={key}>
                <TouchableOpacity
                  style={[styles.optionRow, receiveDisabled && styles.optionRowDisabled]}
                  onPress={() => {
                    if (receiveDisabled) return;
                    patchDraft({ receiveFrom: key });
                  }}
                  activeOpacity={receiveDisabled ? 1 : 0.7}
                  disabled={receiveDisabled}
                >
                  <Ionicons name={draft.receiveFrom === key ? "radio-button-on" : "radio-button-off"} size={18} color={mutedIcon} style={{ marginRight: 10 }} />
                  <Text style={[styles.optionText, mutedTextStyle]}>{label}</Text>
                </TouchableOpacity>
                {key === "specific" && draft.receiveFrom === "specific" && (
                  <View style={[styles.checkboxGroup, receiveDisabled && styles.optionRowDisabled]}>
                    {CIRCLE_TYPES.map(({ key: circleKey, label: circleLabel }) => (
                      <TouchableOpacity
                        key={circleKey}
                        style={styles.checkboxRow}
                        onPress={() => {
                          if (receiveDisabled) return;
                          patchDraft({
                            receiveFromTypes: { ...draft.receiveFromTypes, [circleKey]: !draft.receiveFromTypes[circleKey] },
                          });
                        }}
                        activeOpacity={receiveDisabled ? 1 : 0.7}
                        disabled={receiveDisabled}
                      >
                        <Ionicons name={draft.receiveFromTypes[circleKey] ? "checkbox" : "square-outline"} size={17} color={mutedIcon} style={{ marginRight: 10 }} />
                        <Text style={[styles.optionText, mutedTextStyle]}>{circleLabel}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </React.Fragment>
            ))}
          </ScrollView>

          <View style={styles.footerButtonContainer}>
            <TouchableOpacity onPress={handleCancel} style={[styles.footerButton, styles.cancelButton]} disabled={saving}>
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => void handleSave()} style={[styles.footerButton, styles.saveButton]} disabled={saving}>
              <Text style={styles.saveButtonText}>{saving ? "Saving…" : "Save"}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    // Pin to top so growing content (My Circles / warning) expands downward instead of re-centering.
    justifyContent: "flex-start",
    alignItems: "center",
    paddingTop: 56,
    paddingBottom: 24,
  },
  modalBox: {
    backgroundColor: "#fff",
    padding: 24,
    borderRadius: 14,
    alignItems: "center",
    width: "88%",
    maxHeight: "88%",
    alignSelf: "center",
  },
  modalBoxDark: {
    backgroundColor: "#333",
  },
  scroll: {
    alignSelf: "stretch",
    width: "100%",
    flexGrow: 0,
  },
  scrollContent: {
    alignItems: "center",
    paddingBottom: 4,
    flexGrow: 0,
  },
  title: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#333",
    marginBottom: 6,
    textAlign: "center",
  },
  titleDark: {
    color: "#fff",
  },
  subtitle: {
    fontSize: 13,
    color: "#666",
    textAlign: "center",
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  subtitleDark: {
    color: "#ccc",
  },
  warningBanner: {
    alignSelf: "stretch",
    alignItems: "center",
    backgroundColor: "rgba(192, 57, 43, 0.08)",
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
    marginTop: 4,
  },
  warningText: {
    fontSize: 13,
    color: "#666",
    textAlign: "center",
    lineHeight: 18,
  },
  warningTextSecondLine: {
    marginTop: 6,
  },
  groupLabel: {
    alignSelf: "stretch",
    fontSize: 12,
    fontWeight: "700",
    color: "#555",
    letterSpacing: 0.4,
    textTransform: "uppercase",
    marginBottom: 6,
    marginTop: 4,
  },
  groupLabelDark: {
    color: "#ddd",
  },
  groupLabelDisabled: {
    color: "#a0a0a0",
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
    paddingVertical: 8,
  },
  optionRowDisabled: {
    opacity: 0.45,
  },
  optionText: {
    fontSize: 15,
    color: "#333",
    flex: 1,
  },
  optionTextDark: {
    color: "#e0e0e0",
  },
  optionTextDisabled: {
    color: "#9a9a9a",
  },
  checkboxGroup: {
    alignSelf: "stretch",
    paddingLeft: 28,
    marginBottom: 4,
  },
  checkboxRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 6,
  },
  divider: {
    alignSelf: "stretch",
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#ddd",
    marginVertical: 12,
  },
  dividerDark: {
    backgroundColor: "#555",
  },
  footerButtonContainer: {
    flexDirection: "row",
    alignSelf: "stretch",
    marginTop: 16,
    gap: 10,
  },
  footerButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center",
  },
  cancelButton: {
    backgroundColor: "#eee",
  },
  cancelButtonText: {
    color: "#333",
    fontSize: 15,
    fontWeight: "600",
  },
  saveButton: {
    backgroundColor: PRIMARY,
  },
  saveButtonText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
  },
});
