// ScannedProfilePopup.js - Popup or full-screen form to connect with a scanned profile
import React, { useState, useEffect, useRef } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Modal, Platform, ScrollView, useWindowDimensions, Alert, ActivityIndicator, Keyboard, KeyboardAvoidingView, Switch } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useDarkMode } from "../contexts/DarkModeContext";
import MiniCard from "./MiniCard";
import WebTextInput from "./WebTextInput";
import { parseDateTime } from "../utils/profileDateTime";
import { resolveMeetingCityStateFromDevice } from "../utils/resolveMeetingLocationFromGeo";
import { loadNearbyMeetingEventIfHere, saveNearbyMeetingEventCache } from "../utils/nearbyMeetingEventCache";
import RelationshipPicker from "./RelationshipPicker";
import { DEFAULT_RELATIONSHIP, normalizeRelationship } from "../utils/relationshipTypes";

const PRIMARY = "#4B2E83";
const PRIMARY_SOFT = "rgba(75, 46, 131, 0.12)";
const CARD_BG = "#ffffff";
/** Keep the existing Connection Details page/modal white; section cards organize content without a lavender wash. */
const PAGE_BG = "#ffffff";
const LABEL_COLOR = "#7a7389";
const BORDER_COLOR = "#d8d0e0";


let DateTimePicker = null;
if (Platform.OS !== "web") {
  try {
    DateTimePicker = require("@react-native-community/datetimepicker").default;
  } catch (e) {
    console.warn("DateTimePicker not available:", e.message);
  }
}

function remindFollowUpStorageKey(profileUid) {
  return `connection_remind_followup:${String(profileUid || "").trim()}`;
}

/** Visible viewport height / keyboard inset — critical on iOS Safari where Keyboard events are unreliable. */
function useKeyboardAwareViewport(windowHeight, enabled) {
  const [visibleHeight, setVisibleHeight] = useState(windowHeight);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setVisibleHeight(windowHeight);
      setKeyboardOpen(false);
      return;
    }

    if (Platform.OS === "web" && typeof window !== "undefined") {
      const update = () => {
        const vv = window.visualViewport;
        const nextH = vv?.height ?? window.innerHeight ?? windowHeight;
        setVisibleHeight(nextH);
        const layoutH = window.innerHeight || windowHeight;
        setKeyboardOpen(layoutH - nextH > 80);
      };
      update();
      window.visualViewport?.addEventListener?.("resize", update);
      window.visualViewport?.addEventListener?.("scroll", update);
      window.addEventListener?.("resize", update);
      return () => {
        window.visualViewport?.removeEventListener?.("resize", update);
        window.visualViewport?.removeEventListener?.("scroll", update);
        window.removeEventListener?.("resize", update);
      };
    }

    const showEvt = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvt = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const onShow = (e) => {
      const kb = e?.endCoordinates?.height || 0;
      setKeyboardOpen(kb > 0);
      setVisibleHeight(Math.max(200, windowHeight - kb));
    };
    const onHide = () => {
      setKeyboardOpen(false);
      setVisibleHeight(windowHeight);
    };
    const subShow = Keyboard.addListener(showEvt, onShow);
    const subHide = Keyboard.addListener(hideEvt, onHide);
    setVisibleHeight(windowHeight);
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, [windowHeight, enabled]);

  return { visibleHeight, keyboardOpen };
}

const getTodayCircleDate = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

const formatCircleDateForDisplay = (dateStr) => {
  const { date } = parseDateTime(dateStr || "");
  if (!date) return "Select date";
  return date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
};

const circleDateToDate = (dateStr) => {
  const { date } = parseDateTime(dateStr || "");
  return date || new Date();
};

const dateToCircleDate = (date) => {
  if (!date || !(date instanceof Date) || isNaN(date.getTime())) return getTodayCircleDate();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

const resolveInitialRelationship = (initialData) => {
  if (!initialData) return DEFAULT_RELATIONSHIP;
  return normalizeRelationship(initialData.relationship);
};

const normalizeConnectionField = (value) => String(value ?? "").trim();

const normalizeConnectionDate = (value) => {
  const trimmed = normalizeConnectionField(value);
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : trimmed;
};

const connectionFormHasChanges = (form, initialData) => {
  if (!initialData) return true;
  const initialRemind = Boolean(initialData.remindFollowUp);
  return (
    normalizeConnectionField(normalizeRelationship(form.relationship)) !== normalizeConnectionField(normalizeRelationship(initialData.relationship)) ||
    normalizeConnectionDate(form.date) !== normalizeConnectionDate(initialData.date) ||
    normalizeConnectionField(form.event) !== normalizeConnectionField(initialData.event) ||
    normalizeConnectionField(form.note) !== normalizeConnectionField(initialData.note) ||
    normalizeConnectionField(form.city) !== normalizeConnectionField(initialData.city) ||
    normalizeConnectionField(form.state) !== normalizeConnectionField(initialData.state) ||
    normalizeConnectionField(form.introducedBy) !== normalizeConnectionField(initialData.introducedBy) ||
    Boolean(form.remindFollowUp) !== initialRemind
  );
};

const resetConnectionForm = (setters) => {
  setters.setSelectedRelationship(DEFAULT_RELATIONSHIP);
  setters.setEvent("");
  setters.setNote("");
  setters.setCity("");
  setters.setMeetingState("");
  setters.setIntroducedBy("");
  setters.setDate(getTodayCircleDate());
  setters.setShowDatePicker(false);
  setters.setRemindFollowUp(false);
};

function introducedByChipParts(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (raw.includes("@")) {
    const local = raw.split("@")[0] || raw;
    return {
      initials: local.slice(0, 2).toUpperCase(),
      name: local,
      email: raw,
    };
  }
  return {
    initials: raw.slice(0, 2).toUpperCase(),
    name: raw,
    email: "",
  };
}

function FieldLabel({ children, darkMode }) {
  return <Text style={[styles.fieldLabel, darkMode && styles.darkFieldLabel]}>{children}</Text>;
}

function SectionCard({ title, darkMode, children }) {
  return (
    <View style={[styles.sectionCard, darkMode && styles.darkSectionCard]}>
      <Text style={[styles.sectionTitle, darkMode && styles.darkSectionTitle]}>{title}</Text>
      {children}
    </View>
  );
}

function ConnectionFormFields({
  darkMode,
  loadingProfile,
  profileData,
  relationshipRequired,
  selectedRelationship,
  setSelectedRelationship,
  date,
  setDate,
  showDatePicker,
  setShowDatePicker,
  event,
  setEvent,
  note,
  setNote,
  city,
  setCity,
  meetingState,
  setMeetingState,
  introducedBy,
  setIntroducedBy,
  remindFollowUp,
  setRemindFollowUp,
  locatingMeetingPlace = false,
}) {
  const isRelationshipValid = Boolean(normalizeRelationship(selectedRelationship));
  const introducedChip = introducedByChipParts(introducedBy);

  return (
    <>
      <View style={styles.content}>
        {loadingProfile ? (
          <View style={styles.loadingProfileRow}>
            <ActivityIndicator size='small' color={darkMode ? "#fff" : PRIMARY} />
            <Text style={[styles.loadingProfileText, darkMode && styles.darkLoadingProfileText]}>Loading profile…</Text>
          </View>
        ) : (
          <MiniCard user={profileData} />
        )}
      </View>

      <View style={styles.relationshipContainer}>
        <Text style={[styles.relationshipLabel, darkMode && styles.darkRelationshipLabel]}>Relationship{relationshipRequired ? "*" : ""}</Text>
        {relationshipRequired && !isRelationshipValid ? <Text style={styles.relationshipError}>Please select Professional or Personal, then a relationship type.</Text> : null}
        <RelationshipPicker value={selectedRelationship} onChange={setSelectedRelationship} darkMode={darkMode} allowDeselect={!relationshipRequired} />
      </View>

      <SectionCard title='MY PERSONAL NOTES (private)' darkMode={darkMode}>
        <WebTextInput
          style={[styles.textInput, styles.textArea, darkMode && styles.darkTextInput]}
          value={note}
          onChangeText={setNote}
          placeholder='Add a note…'
          placeholderTextColor={darkMode ? "#666" : "#9a93a6"}
          multiline
          numberOfLines={4}
        />
        <View style={styles.followUpRow}>
          <View style={styles.followUpLabelRow}>
            <Text style={styles.followUpEmoji}>⏰</Text>
            <Text style={[styles.followUpLabel, darkMode && styles.darkFollowUpLabel]}>Remind me to follow up</Text>
          </View>
          <Switch
            value={remindFollowUp}
            onValueChange={setRemindFollowUp}
            trackColor={{ false: "#d1d1d6", true: PRIMARY }}
            thumbColor={remindFollowUp ? "#ffffff" : "#f4f3f4"}
            ios_backgroundColor='#d1d1d6'
            activeThumbColor='#ffffff'
            activeTrackColor={PRIMARY}
          />
        </View>
      </SectionCard>

      <SectionCard title='HOW YOU MET' darkMode={darkMode}>
        <View style={styles.fieldBlock}>
          <FieldLabel darkMode={darkMode}>Date</FieldLabel>
          <View style={styles.dateRow}>
            {Platform.OS === "web" ? (
              <WebTextInput style={[styles.textInput, styles.dateInputFlex, darkMode && styles.darkTextInput]} type='date' value={date} onChangeText={setDate} />
            ) : DateTimePicker ? (
              <TouchableOpacity style={[styles.dateButton, styles.dateInputFlex, darkMode && styles.darkDateButton]} onPress={() => setShowDatePicker(true)}>
                <Text style={[styles.dateButtonText, darkMode && styles.darkDateButtonText]}>{formatCircleDateForDisplay(date)}</Text>
                <Ionicons name='calendar-outline' size={18} color={darkMode ? "#aaa" : "#666"} />
              </TouchableOpacity>
            ) : (
              <WebTextInput
                style={[styles.textInput, styles.dateInputFlex, darkMode && styles.darkTextInput]}
                value={date}
                onChangeText={setDate}
                placeholder='YYYY-MM-DD'
                placeholderTextColor={darkMode ? "#666" : "#9a93a6"}
              />
            )}
            <TouchableOpacity style={styles.todayButton} onPress={() => setDate(getTodayCircleDate())} activeOpacity={0.75}>
              <Text style={styles.todayButtonText}>Today</Text>
            </TouchableOpacity>
          </View>
          {Platform.OS !== "web" && DateTimePicker && showDatePicker ? (
            <>
              <DateTimePicker
                value={circleDateToDate(date)}
                mode='date'
                display={Platform.OS === "ios" ? "spinner" : "default"}
                onChange={(_, selectedDate) => {
                  if (Platform.OS === "android") setShowDatePicker(false);
                  if (selectedDate) setDate(dateToCircleDate(selectedDate));
                }}
              />
              {Platform.OS === "ios" ? (
                <TouchableOpacity style={styles.datePickerDone} onPress={() => setShowDatePicker(false)}>
                  <Text style={styles.datePickerDoneText}>Done</Text>
                </TouchableOpacity>
              ) : null}
            </>
          ) : null}
        </View>

        <View style={styles.fieldBlock}>
          <FieldLabel darkMode={darkMode}>Event</FieldLabel>
          <WebTextInput
            style={[styles.textInput, darkMode && styles.darkTextInput]}
            value={event}
            onChangeText={setEvent}
            placeholder='Event name'
            placeholderTextColor={darkMode ? "#666" : "#9a93a6"}
          />
        </View>

        <View style={styles.fieldBlock}>
          <FieldLabel darkMode={darkMode}>Introduced by</FieldLabel>
          <View style={[styles.introducedInputRow, introducedChip?.email && styles.introducedInputRowFilled, darkMode && styles.darkIntroducedInputRow]}>
            {introducedChip?.email ? (
              <View style={styles.introducedAvatar}>
                <Text style={styles.introducedAvatarText}>{introducedChip.initials}</Text>
              </View>
            ) : null}
            <WebTextInput
              style={[styles.introducedTextInput, darkMode && styles.darkIntroducedTextInput]}
              value={introducedBy}
              onChangeText={setIntroducedBy}
              placeholder='Who introduced you?'
              placeholderTextColor={darkMode ? "#666" : "#9a93a6"}
              autoCapitalize='none'
              keyboardType='email-address'
              borderless
            />
          </View>
        </View>

        <View style={[styles.fieldBlock, styles.lastFieldBlock]}>
          <FieldLabel darkMode={darkMode}>Where you met</FieldLabel>
          <View style={styles.inputRow}>
            <View style={styles.inputCityWrap}>
              <WebTextInput
                style={[styles.textInput, styles.inputFill, darkMode && styles.darkTextInput]}
                value={city}
                onChangeText={setCity}
                placeholder={locatingMeetingPlace && !city ? "Locating…" : "City"}
                placeholderTextColor={darkMode ? "#666" : "#9a93a6"}
                autoComplete='address-level2'
                textContentType='addressCity'
              />
            </View>
            <View style={styles.inputStateWrap}>
              <WebTextInput
                style={[styles.textInput, styles.inputFill, darkMode && styles.darkTextInput]}
                value={meetingState}
                onChangeText={setMeetingState}
                placeholder={locatingMeetingPlace && !meetingState ? "…" : "State"}
                placeholderTextColor={darkMode ? "#666" : "#9a93a6"}
                autoComplete='address-level1'
                textContentType='addressState'
              />
            </View>
          </View>
        </View>
      </SectionCard>
    </>
  );
}

function connectionPersonLabel(profileData) {
  const first = String(profileData?.firstName || profileData?.first_name || "").trim();
  const last = String(profileData?.lastName || profileData?.last_name || "").trim();
  const fullName = [first, last].filter(Boolean).join(" ");
  if (fullName) return fullName;
  const email = String(profileData?.email || profileData?.profile_personal_email || "").trim();
  if (email) return email;
  return "this user";
}

function ConnectionFormButtons({ darkMode, actionLabel, isSaveDisabled, onAdd, onClose, hideCloseButton = false }) {
  return (
    <View style={[styles.buttonContainer, darkMode && styles.darkButtonContainer]}>
      <TouchableOpacity style={[styles.addButton, isSaveDisabled && styles.addButtonDisabled]} onPress={onAdd} disabled={isSaveDisabled}>
        <Text style={styles.addButtonText}>{actionLabel}</Text>
      </TouchableOpacity>
      {!hideCloseButton && (
        <TouchableOpacity style={styles.viewButton} onPress={onClose}>
          <Text style={[styles.viewButtonText, darkMode && styles.darkViewButtonText]}>Close</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const ScannedProfilePopup = ({
  visible,
  profileData,
  onClose,
  onAddConnection,
  initialData = null,
  actionLabel = "Add to Circles",
  title = "Connect With Me",
  relationshipRequired = false,
  loadingProfile = false,
  variant = "modal",
  hideHeader = false,
  hideCloseButton = false,
  onDirtyChange = null,
  contentBottomInset = 0,
  /** Connect With Me only — fill City/State from device GPS when both are blank. */
  autofillMeetingLocation = false,
  /** Scanned Connect With Me: warn that Close adds to network but not Circles. */
  warnCloseWithoutCircles = false,
}) => {
  const { darkMode } = useDarkMode();
  const isScreen = variant === "screen";
  const isActive = isScreen || visible;
  const [showCloseWarning, setShowCloseWarning] = useState(false);
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const { visibleHeight, keyboardOpen } = useKeyboardAwareViewport(windowHeight, !isScreen);
  const [selectedRelationship, setSelectedRelationship] = useState(DEFAULT_RELATIONSHIP);
  const [event, setEvent] = useState("");
  const [note, setNote] = useState("");
  const [city, setCity] = useState("");
  const [meetingState, setMeetingState] = useState("");
  const [introducedBy, setIntroducedBy] = useState("");
  const [date, setDate] = useState(getTodayCircleDate());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [remindFollowUp, setRemindFollowUp] = useState(false);
  const [baselineData, setBaselineData] = useState(null);
  const [locatingMeetingPlace, setLocatingMeetingPlace] = useState(false);
  const wasActiveRef = useRef(false);
  const geoAutofillAttemptedRef = useRef(false);
  const eventCacheLoadAttemptedRef = useRef(false);
  const formValuesRef = useRef({
    relationship: DEFAULT_RELATIONSHIP,
    date: getTodayCircleDate(),
    event: "",
    note: "",
    city: "",
    state: "",
    introducedBy: "",
    remindFollowUp: false,
  });

  const overlayPadding = windowWidth < 400 ? 12 : 20;
  const topPadding = keyboardOpen ? Math.min(overlayPadding, 8) : overlayPadding;
  const modalMaxHeight = Math.max(240, visibleHeight - topPadding * 2);
  const scrollMaxHeight = Math.max(120, modalMaxHeight - 170);
  const relatedProfileUid = profileData?.profile_uid || profileData?.profileUid || "";

  formValuesRef.current = {
    relationship: selectedRelationship,
    date,
    event,
    note,
    city,
    state: meetingState,
    introducedBy,
    remindFollowUp,
  };

  const isRelationshipValid = Boolean(normalizeRelationship(selectedRelationship));
  const hasChanges = connectionFormHasChanges({ relationship: selectedRelationship, date, event, note, city, state: meetingState, introducedBy, remindFollowUp }, baselineData);

  useEffect(() => {
    if (typeof onDirtyChange === "function") {
      onDirtyChange(Boolean(hasChanges));
    }
  }, [hasChanges, onDirtyChange]);

  useEffect(() => {
    let cancelled = false;

    if (isActive) {
      if (!wasActiveRef.current) {
        const nextRelationship = resolveInitialRelationship(initialData);
        const nextEvent = initialData?.event || "";
        const nextNote = initialData?.note || "";
        const nextCity = initialData?.city || "";
        const nextState = initialData?.state || "";
        const nextIntroducedBy = initialData?.introducedBy || "";
        const nextDate = initialData?.date || getTodayCircleDate();
        const fromInitial = Boolean(initialData?.remindFollowUp);
        setSelectedRelationship(nextRelationship);
        setEvent(nextEvent);
        setNote(nextNote);
        setCity(nextCity);
        setMeetingState(nextState);
        setIntroducedBy(nextIntroducedBy);
        setDate(nextDate);
        setShowDatePicker(false);
        setRemindFollowUp(fromInitial);
        setBaselineData(
          initialData
            ? {
                relationship: nextRelationship,
                date: nextDate,
                event: nextEvent,
                note: nextNote,
                city: nextCity,
                state: nextState,
                introducedBy: nextIntroducedBy,
                remindFollowUp: fromInitial,
              }
            : null,
        );
        if (relatedProfileUid && initialData?.remindFollowUp === undefined) {
          void AsyncStorage.getItem(remindFollowUpStorageKey(relatedProfileUid)).then((raw) => {
            if (cancelled) return;
            const on = raw === "true";
            setRemindFollowUp(on);
            setBaselineData((prev) => (prev ? { ...prev, remindFollowUp: on } : prev));
          });
        }
      }
      wasActiveRef.current = true;
      return () => {
        cancelled = true;
      };
    }

    if (wasActiveRef.current) {
      resetConnectionForm({
        setSelectedRelationship,
        setEvent,
        setNote,
        setCity,
        setMeetingState,
        setIntroducedBy,
        setDate,
        setShowDatePicker,
        setRemindFollowUp,
      });
      setBaselineData(null);
      setShowCloseWarning(false);
      geoAutofillAttemptedRef.current = false;
      eventCacheLoadAttemptedRef.current = false;
    }
    wasActiveRef.current = false;
    return undefined;
  }, [isActive, initialData, relatedProfileUid]);

  // Connect With Me: restore Event (+ city/state) if still near where they were saved.
  useEffect(() => {
    if (!isActive || !autofillMeetingLocation) return undefined;
    if (eventCacheLoadAttemptedRef.current) return undefined;

    const hasInitialEvent = Boolean(String(initialData?.event || "").trim());
    if (hasInitialEvent) {
      eventCacheLoadAttemptedRef.current = true;
      return undefined;
    }

    let cancelled = false;

    void (async () => {
      const cached = await loadNearbyMeetingEventIfHere();
      if (cancelled) return;
      eventCacheLoadAttemptedRef.current = true;
      if (!cached) return;
      if (cached.event) {
        setEvent((prev) => (String(prev || "").trim() ? prev : cached.event));
      }
      if (cached.city) {
        setCity((prev) => (String(prev || "").trim() ? prev : cached.city));
      }
      if (cached.state) {
        setMeetingState((prev) => (String(prev || "").trim() ? prev : cached.state));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isActive, autofillMeetingLocation, initialData]);

  // Connect With Me: keep Event + meeting place cached at the current GPS point (debounced).
  useEffect(() => {
    if (!isActive || !autofillMeetingLocation) return undefined;
    const eventText = String(event || "").trim();
    if (!eventText) return undefined;

    const timer = setTimeout(() => {
      void saveNearbyMeetingEventCache({
        event: eventText,
        city,
        state: meetingState,
      });
    }, 900);

    return () => clearTimeout(timer);
  }, [isActive, autofillMeetingLocation, event, city, meetingState]);

  // Connect With Me: autofill City/State from GPS once when both are blank.
  // Separate from form-init so profileUid/initialData updates do not cancel the lookup.
  useEffect(() => {
    if (!isActive || !autofillMeetingLocation) return undefined;
    if (geoAutofillAttemptedRef.current) return undefined;

    const initialCity = String(initialData?.city || "").trim();
    const initialState = String(initialData?.state || "").trim();
    if (initialCity || initialState) {
      geoAutofillAttemptedRef.current = true;
      return undefined;
    }

    let cancelled = false;
    setLocatingMeetingPlace(true);

    void (async () => {
      const geo = await resolveMeetingCityStateFromDevice();
      if (cancelled) return;
      // Mark attempted only after a completed lookup so Strict Mode remounts can retry.
      geoAutofillAttemptedRef.current = true;
      setLocatingMeetingPlace(false);
      if (!geo) {
        console.warn("ScannedProfilePopup: city/state autofill unavailable (permission or geocode)");
        return;
      }
      setCity((prev) => (String(prev || "").trim() ? prev : geo.city || prev));
      setMeetingState((prev) => (String(prev || "").trim() ? prev : geo.state || prev));
    })();

    return () => {
      cancelled = true;
      setLocatingMeetingPlace(false);
    };
  }, [isActive, autofillMeetingLocation, initialData]);

  if (!isScreen && !visible) return null;
  if (!profileData && !loadingProfile) return null;

  const isSaveDisabled = (relationshipRequired && !isRelationshipValid) || !hasChanges || loadingProfile;

  const handleAdd = async () => {
    if (relationshipRequired && !isRelationshipValid) {
      Alert.alert("Required", "Please select a relationship type.");
      return;
    }
    const values = formValuesRef.current || {};
    if (relatedProfileUid) {
      try {
        await AsyncStorage.setItem(remindFollowUpStorageKey(relatedProfileUid), values.remindFollowUp ? "true" : "false");
      } catch (_) {}
    }
    let cityValue = String(values.city || "").trim();
    let stateValue = String(values.state || "").trim();
    // Last chance: GPS may still be resolving when the user taps Add to Circles.
    if (autofillMeetingLocation && !cityValue && !stateValue) {
      try {
        setLocatingMeetingPlace(true);
        const geo = await resolveMeetingCityStateFromDevice();
        if (geo) {
          cityValue = String(geo.city || "").trim();
          stateValue = String(geo.state || "").trim();
          if (cityValue) setCity(cityValue);
          if (stateValue) setMeetingState(stateValue);
        }
      } catch (_) {
        /* keep blanks */
      } finally {
        setLocatingMeetingPlace(false);
      }
    }
    const savedPayload = {
      relationship: values.relationship,
      date: String(values.date || "").trim() || getTodayCircleDate(),
      event: String(values.event || "").trim(),
      note: String(values.note || "").trim(),
      city: cityValue,
      state: stateValue,
      introducedBy: String(values.introducedBy || "").trim(),
      remindFollowUp: Boolean(values.remindFollowUp),
    };
    if (__DEV__) {
      console.log("ScannedProfilePopup - save payload:", savedPayload);
    }
    if (onAddConnection) {
      const result = await onAddConnection(savedPayload);
      if (result !== false && baselineData) {
        setBaselineData(savedPayload);
      }
      // Refresh venue cache after a successful Connect With Me save.
      if (result !== false && autofillMeetingLocation && savedPayload.event) {
        void saveNearbyMeetingEventCache({
          event: savedPayload.event,
          city: savedPayload.city,
          state: savedPayload.state,
        });
      }
    }
  };

  const formFieldsProps = {
    darkMode,
    loadingProfile,
    profileData,
    relationshipRequired,
    selectedRelationship,
    setSelectedRelationship,
    date,
    setDate,
    showDatePicker,
    setShowDatePicker,
    event,
    setEvent,
    note,
    setNote,
    city,
    setCity,
    meetingState,
    setMeetingState,
    introducedBy,
    setIntroducedBy,
    remindFollowUp,
    setRemindFollowUp,
    locatingMeetingPlace: Boolean(autofillMeetingLocation && locatingMeetingPlace),
  };

  const requestClose = () => {
    if (warnCloseWithoutCircles) {
      setShowCloseWarning(true);
      return;
    }
    onClose?.();
  };

  const confirmCloseWithoutSaving = () => {
    setShowCloseWarning(false);
    onClose?.();
  };

  const closeWarningModal = (
    <Modal visible={showCloseWarning} transparent animationType='fade' onRequestClose={() => setShowCloseWarning(false)}>
      <View style={styles.closeWarningOverlay}>
        <View style={[styles.closeWarningCard, darkMode && styles.darkCloseWarningCard]}>
          <Text style={[styles.closeWarningText, darkMode && styles.darkCloseWarningText]}>
            If you click Close, {connectionPersonLabel(profileData)} will be added to your network but will not be saved to your circles.
          </Text>
          <View style={styles.closeWarningActions}>
            <TouchableOpacity style={[styles.closeWarningButton, styles.closeWarningBackButton]} onPress={() => setShowCloseWarning(false)}>
              <Text style={styles.closeWarningButtonText}>Back</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.closeWarningButton, styles.closeWarningConfirmButton]} onPress={confirmCloseWithoutSaving}>
              <Text style={styles.closeWarningButtonText}>Close without Saving</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const headerRow = !hideHeader ? (
    <View style={styles.header}>
      <Text style={[styles.title, darkMode && styles.darkTitle]}>{title}</Text>
      {!hideCloseButton && (
        <TouchableOpacity onPress={requestClose} style={styles.closeButton}>
          <Ionicons name='close' size={24} color={darkMode ? "#fff" : "#333"} />
        </TouchableOpacity>
      )}
    </View>
  ) : null;

  const buttonRow = (
    <ConnectionFormButtons darkMode={darkMode} actionLabel={actionLabel} isSaveDisabled={isSaveDisabled} onAdd={() => void handleAdd()} onClose={requestClose} hideCloseButton={hideCloseButton} />
  );

  if (isScreen) {
    return (
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.screenRoot}>
        <View style={[styles.screenContent, darkMode && styles.darkScreenContent, contentBottomInset > 0 ? { paddingBottom: contentBottomInset } : null]}>
          {headerRow}
          <ScrollView style={styles.screenScrollView} contentContainerStyle={styles.screenScrollContent} showsVerticalScrollIndicator keyboardShouldPersistTaps='handled' nestedScrollEnabled>
            <ConnectionFormFields {...formFieldsProps} />
          </ScrollView>
          {buttonRow}
        </View>
        {closeWarningModal}
      </KeyboardAvoidingView>
    );
  }

  return (
    <Modal visible={visible} transparent={true} animationType='fade' onRequestClose={requestClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <View
          style={[
            styles.modalOverlay,
            darkMode && styles.darkModalOverlay,
            {
              padding: overlayPadding,
              paddingTop: topPadding,
              justifyContent: keyboardOpen ? "flex-start" : "center",
            },
          ]}
        >
          <View style={[styles.modalContent, darkMode && styles.darkModalContent, { maxHeight: modalMaxHeight }]}>
            {headerRow}
            <ScrollView
              style={[styles.scrollView, { maxHeight: scrollMaxHeight }]}
              contentContainerStyle={styles.scrollContent}
              showsVerticalScrollIndicator
              keyboardShouldPersistTaps='handled'
              nestedScrollEnabled
              bounces={false}
            >
              <ConnectionFormFields {...formFieldsProps} />
            </ScrollView>
            {buttonRow}
          </View>
        </View>
      </KeyboardAvoidingView>
      {closeWarningModal}
    </Modal>
  );
};

const styles = StyleSheet.create({
  screenRoot: {
    flex: 1,
  },
  screenContent: {
    flex: 1,
    backgroundColor: PAGE_BG,
    padding: 16,
    width: "100%",
  },
  darkScreenContent: {
    backgroundColor: "#1e1a24",
  },
  screenScrollView: {
    flex: 1,
  },
  screenScrollContent: {
    paddingBottom: 24,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
    justifyContent: "center",
    alignItems: "center",
  },
  darkModalOverlay: {
    backgroundColor: "rgba(0, 0, 0, 0.8)",
  },
  modalContent: {
    backgroundColor: PAGE_BG,
    borderRadius: 16,
    paddingTop: 16,
    paddingHorizontal: 16,
    paddingBottom: 12,
    width: "100%",
    maxWidth: 400,
    flexShrink: 1,
    overflow: "hidden",
    boxShadow: "0px 2px 4px 0px rgba(0,0,0,0.25)",
    ...(Platform.OS !== "web" && { elevation: 5 }),
  },
  scrollView: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0,
  },
  scrollContent: {
    paddingBottom: 8,
    flexGrow: 0,
  },
  darkModalContent: {
    backgroundColor: "#1e1a24",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
    flexShrink: 0,
  },
  title: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#333",
  },
  darkTitle: {
    color: "#fff",
  },
  closeButton: {
    padding: 4,
  },
  content: {
    marginBottom: 16,
  },
  loadingProfileRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingVertical: 20,
  },
  loadingProfileText: {
    fontSize: 15,
    color: "#666",
  },
  darkLoadingProfileText: {
    color: "#ccc",
  },
  sectionCard: {
    backgroundColor: CARD_BG,
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: BORDER_COLOR,
    ...(Platform.OS !== "web" ? { elevation: 1 } : {}),
  },
  darkSectionCard: {
    backgroundColor: "#2a2630",
    borderColor: "#444",
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 0.6,
    color: "#3d3550",
    marginBottom: 14,
  },
  darkSectionTitle: {
    color: "#e8e0f0",
  },
  fieldBlock: {
    marginBottom: 14,
  },
  lastFieldBlock: {
    marginBottom: 0,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "500",
    color: LABEL_COLOR,
    marginBottom: 6,
  },
  darkFieldLabel: {
    color: "#b5adc4",
  },
  buttonContainer: {
    gap: 10,
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#e0d8ea",
    flexShrink: 0,
  },
  darkButtonContainer: {
    borderTopColor: "#444",
  },
  addButton: {
    backgroundColor: PRIMARY,
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  addButtonDisabled: {
    backgroundColor: "#9b8bb8",
    opacity: 0.7,
  },
  relationshipError: {
    fontSize: 12,
    color: "#c62828",
    marginBottom: 8,
  },
  addButtonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
  },
  viewButton: {
    backgroundColor: "transparent",
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: PRIMARY,
  },
  viewButtonText: {
    color: PRIMARY,
    fontSize: 16,
    fontWeight: "600",
  },
  darkViewButtonText: {
    color: "#c4b5e0",
  },
  closeWarningOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  closeWarningCard: {
    backgroundColor: "#fff",
    borderRadius: 12,
    padding: 22,
    width: "100%",
    maxWidth: 360,
    alignItems: "center",
  },
  darkCloseWarningCard: {
    backgroundColor: "#2d2d2d",
  },
  closeWarningText: {
    fontSize: 16,
    lineHeight: 22,
    textAlign: "center",
    color: "#333",
    marginBottom: 18,
  },
  darkCloseWarningText: {
    color: "#fff",
  },
  closeWarningActions: {
    width: "100%",
    gap: 10,
  },
  closeWarningButton: {
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  closeWarningBackButton: {
    backgroundColor: "#999",
  },
  closeWarningConfirmButton: {
    backgroundColor: PRIMARY,
  },
  closeWarningButtonText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 16,
  },
  relationshipContainer: {
    marginBottom: 16,
  },
  relationshipLabel: {
    fontSize: 14,
    fontWeight: "700",
    color: "#333",
    marginBottom: 10,
  },
  darkRelationshipLabel: {
    color: "#fff",
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 10,
    width: "100%",
  },
  // Wrappers + minWidth:0 let the row shrink on narrow phone web; native <input>
  // otherwise keeps a ~20ch intrinsic min-width and overflows (State clipped off-screen).
  inputCityWrap: {
    flex: 1,
    minWidth: 0,
  },
  inputStateWrap: {
    flexGrow: 0,
    flexShrink: 1,
    flexBasis: 88,
    width: 88,
    maxWidth: 96,
    minWidth: 0,
  },
  inputFill: {
    width: "100%",
  },
  textInput: {
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: BORDER_COLOR,
    borderRadius: 12,
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 14,
    // ≥16px prevents iOS Safari from zooming the page when the field is focused.
    fontSize: 16,
    color: "#2c2540",
    backgroundColor: "#fff",
    textAlign: "left",
  },
  darkTextInput: {
    borderStyle: "solid",
    borderColor: "#555",
    backgroundColor: "#1a1a1a",
    color: "#fff",
    textAlign: "left",
  },
  textArea: {
    minHeight: 110,
    textAlignVertical: "top",
    marginBottom: 0,
  },
  dateRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 10,
  },
  dateInputFlex: {
    flex: 1,
  },
  todayButton: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: PRIMARY,
    backgroundColor: PRIMARY_SOFT,
    alignItems: "center",
    justifyContent: "center",
  },
  todayButtonText: {
    color: PRIMARY,
    fontSize: 15,
    fontWeight: "700",
  },
  dateButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: BORDER_COLOR,
    borderRadius: 12,
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 14,
    backgroundColor: "#fff",
  },
  darkDateButton: {
    borderColor: "#555",
    backgroundColor: "#1a1a1a",
  },
  dateButtonText: {
    fontSize: 16,
    color: "#2c2540",
  },
  darkDateButtonText: {
    color: "#fff",
  },
  datePickerDone: {
    alignSelf: "flex-end",
    marginTop: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  datePickerDoneText: {
    color: PRIMARY,
    fontSize: 16,
    fontWeight: "600",
  },
  introducedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: PRIMARY_SOFT,
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  darkIntroducedChip: {
    backgroundColor: "rgba(75, 46, 131, 0.35)",
  },
  introducedInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: BORDER_COLOR,
    borderRadius: 12,
    minHeight: 48,
    paddingHorizontal: 10,
    paddingVertical: 12,
    backgroundColor: "#fff",
  },
  introducedInputRowFilled: {
    backgroundColor: PRIMARY_SOFT,
    borderColor: "rgba(75, 46, 131, 0.25)",
    borderRadius: 999,
    paddingVertical: 8,
  },
  darkIntroducedInputRow: {
    borderColor: "#555",
    backgroundColor: "#1a1a1a",
  },
  introducedTextInput: {
    flex: 1,
    borderWidth: 0,
    paddingVertical: 0,
    paddingHorizontal: 4,
    minHeight: 22,
    fontSize: 16,
    color: "#2c2540",
    backgroundColor: "transparent",
  },
  darkIntroducedTextInput: {
    color: "#fff",
  },
  introducedAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: PRIMARY,
    alignItems: "center",
    justifyContent: "center",
  },
  introducedAvatarText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
  },
  introducedChipTextCol: {
    flex: 1,
    minWidth: 0,
  },
  introducedName: {
    fontSize: 14,
    fontWeight: "700",
    color: "#2c2540",
  },
  darkIntroducedName: {
    color: "#fff",
  },
  introducedEmail: {
    fontSize: 12,
    color: "#7a7389",
    marginTop: 1,
  },
  darkIntroducedEmail: {
    color: "#c4bdd0",
  },
  followUpRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginTop: 16,
  },
  followUpLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  followUpEmoji: {
    fontSize: 16,
  },
  followUpLabel: {
    fontSize: 15,
    color: "#3d3550",
    fontWeight: "500",
    flexShrink: 1,
  },
  darkFollowUpLabel: {
    color: "#e8e0f0",
  },
});

export default ScannedProfilePopup;
