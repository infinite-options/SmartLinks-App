/**
 * Edit Profile → Events: list hosted events and inline Add/Edit form
 * (same + / Cancel / Done pattern and tint as Offering / Seeking).
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Image, ActivityIndicator, Alert, Platform } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import AutoGrowTextInput from "./AutoGrowTextInput";
import WebScheduleDateTimeInputs from "./WebScheduleDateTimeInputs";
import ConnectionVisibilityPicker, {
  audienceToVisibilityValue,
  parseVisibilityValue,
} from "./ConnectionVisibilityPicker";
import { EVENTS_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import {
  createEvent,
  deleteEvent,
  siteOfUrl,
  eventGroups,
  importEventbriteEvent,
  importGoogleEvent,
  importLumaEvent,
  importMeetupEvent,
  importTimeToLocalStored,
  updateEvent,
} from "../utils/feedEvents";
import { rejectNativeImageAsset, rejectWebImageFile } from "../utils/imageUploadLimits";
import {
  seekingProfileItemCardFormStyles as formStyles,
  SEEKING_FORM_ACCENT,
  SEEKING_FORM_ACCENT_DARK,
} from "../utils/profileItemCardFormStyles";
import {
  parseDateTime,
  combineDateTime,
  formatDateCompactForDisplay,
  formatDateTimeCompactForDisplay,
  formatTimeForDisplay,
  isEndDateValid,
  isStartDateValid,
  localStoredToUtcIso,
  utcIsoToLocalStored,
} from "../utils/profileDateTime";
import { sanitizeText } from "../utils/textSanitizer";
import {
  editProfilePlaceholderProps,
  EDIT_PROFILE_SECTION_TITLE,
  EDIT_PROFILE_TITLE_ROW,
  EDIT_PROFILE_ADD_BUTTON,
  EDIT_PROFILE_ADD_TEXT,
} from "../utils/editProfileFormChrome";

let DateTimePicker = null;
if (Platform.OS !== "web") {
  try {
    DateTimePicker = require("@react-native-community/datetimepicker").default;
  } catch (e) {
    console.warn("DateTimePicker not available:", e.message);
  }
}

const ACCENT = SEEKING_FORM_ACCENT;
const ACCENT_DARK = SEEKING_FORM_ACCENT_DARK;

const APPROVAL_OPTIONS = [
  { key: "auto", label: "Automatic", icon: "flash-outline" },
  { key: "manual", label: "I approve each person", icon: "hand-left-outline" },
];
const FULL_OPTIONS = [
  { key: true, label: "Join the waitlist", icon: "hourglass-outline" },
  { key: false, label: "Show “Event full”", icon: "lock-closed-outline" },
];
const EMPTY_FORM = {
  title: "",
  description: "",
  location: "",
  start: "",
  end: "",
  visibility: "everyone",
  image: null,
  capacity: "",
  approval: "auto",
  waitlist: true,
  groups: [],
  externalUrl: "",
  registerExternal: true,
};
const MAX_GROUPS = 12;
const MAX_GROUP_NAME = 40;
const GROUP_IDEAS = ["Attendee", "Recruiter", "Speaker", "Volunteer", "Sponsor"];

function extractEvents(json) {
  const raw = json?.result ?? json?.events ?? json;
  return Array.isArray(raw) ? raw : [];
}

function toLocal(event) {
  if (!event || typeof event !== "object") return event;
  return {
    ...event,
    event_start: utcIsoToLocalStored(event.event_start) || event.event_start,
    event_end: utcIsoToLocalStored(event.event_end) || event.event_end,
  };
}

/** Map API public|connections (+ optional audience) → ConnectionVisibilityPicker string. */
function eventVisibilityToPicker(ev) {
  if (ev?.event_audience != null && ev.event_audience !== "" && ev.event_audience !== "null") {
    const mapped = audienceToVisibilityValue(ev.event_audience);
    if (mapped && mapped !== "only_me") return mapped;
  }
  if (ev?.event_visibility === "connections") return "1,2,3"; // all Links levels
  return "everyone";
}

/** Picker string → API event_visibility (public | connections). */
function pickerToEventVisibility(value) {
  const { level } = parseVisibilityValue(value);
  return level === "everyone" ? "public" : "connections";
}

const eventToForm = (ev) => ({
  title: ev.event_title || "",
  description: ev.event_description || "",
  location: ev.event_location || "",
  start: utcIsoToLocalStored(ev.event_start) || "",
  end: utcIsoToLocalStored(ev.event_end) || "",
  visibility: eventVisibilityToPicker(ev),
  image: ev.event_image ? { uri: ev.event_image, existing: true } : null,
  capacity: ev.event_capacity == null ? "" : String(ev.event_capacity),
  approval: ev.event_approval_mode === "manual" ? "manual" : "auto",
  waitlist: Number(ev.event_waitlist_enabled) !== 0,
  groups: eventGroups(ev),
  externalUrl: ev.event_external_url || "",
  registerExternal: ev.event_register_external == null || !!Number(ev.event_register_external),
});

const toDateObj = (stored) => {
  const { date, time } = parseDateTime(stored);
  if (!date) return null;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes());
};

const enforceEndAfterStart = (start, end) => {
  const startDt = toDateObj(start);
  const endDt = toDateObj(end);
  if (!startDt || !endDt || endDt.getTime() > startDt.getTime()) return end;
  const bumped = new Date(startDt.getTime() + 60 * 60 * 1000);
  return combineDateTime(bumped, bumped);
};

export default function EventsSection({ darkMode = false, onInputFocus }) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [showForm, setShowForm] = useState(false);
  const [editingUid, setEditingUid] = useState(null); // null = new event
  const [form, setForm] = useState(EMPTY_FORM);
  const [original, setOriginal] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [lumaUrl, setLumaUrl] = useState("");
  const [lumaLoading, setLumaLoading] = useState(null);
  const [lumaMessage, setLumaMessage] = useState("");
  const [groupInput, setGroupInput] = useState("");
  const [activePicker, setActivePicker] = useState(null);

  const formRef = useRef(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`${EVENTS_ENDPOINT}?scope=mine`, {
        headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
      });
      if (!res.ok) {
        setError("Could not load events.");
        setEvents([]);
        return;
      }
      const json = await res.json().catch(() => ({}));
      setEvents(extractEvents(json).map(toLocal));
    } catch (e) {
      console.warn("EventsSection - load failed:", e?.message || e);
      setError("Could not load events.");
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!showForm) {
        setLoading(true);
        load();
      }
    }, [load, showForm]),
  );

  const closeForm = () => {
    setShowForm(false);
    setEditingUid(null);
    setForm(EMPTY_FORM);
    setOriginal(null);
    setLumaUrl("");
    setLumaMessage("");
    setGroupInput("");
    setActivePicker(null);
  };

  const startAdd = () => {
    setEditingUid(null);
    setForm(EMPTY_FORM);
    setOriginal(null);
    setLumaUrl("");
    setLumaMessage("");
    setGroupInput("");
    setShowForm(true);
  };

  const startEdit = (event) => {
    const filled = eventToForm(event);
    setEditingUid(event.event_uid || null);
    setForm(filled);
    setOriginal(filled);
    setLumaUrl("");
    setLumaMessage("");
    setGroupInput("");
    setShowForm(true);
  };

  const [deletingUid, setDeletingUid] = useState(null);

  const confirmDelete = (event) => {
    const uid = event?.event_uid;
    if (!uid || deletingUid) return;
    const title = sanitizeText(event.event_title) || "this event";
    const run = async () => {
      setDeletingUid(uid);
      try {
        await deleteEvent(uid);
        if (editingUid === uid) closeForm();
        setEvents((prev) => prev.filter((e) => e.event_uid !== uid));
      } catch {
        const msg = "Could not delete the event.";
        if (Platform.OS === "web") window.alert(msg);
        else Alert.alert("Error", msg);
      } finally {
        setDeletingUid(null);
      }
    };
    if (Platform.OS === "web") {
      if (window.confirm(`Delete ${title}? This can't be undone.`)) run();
      return;
    }
    Alert.alert("Delete event", "This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: run },
    ]);
  };

  useEffect(() => {
    if (!showForm) return;
    const t = setTimeout(() => {
      if (formRef.current) onInputFocus?.(formRef.current, { block: "start" });
    }, 80);
    return () => clearTimeout(t);
  }, [showForm, onInputFocus]);

  const setField = (field, value) =>
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === "start" || field === "end") next.end = enforceEndAfterStart(next.start, next.end);
      return next;
    });

  const addGroup = (raw) => {
    const name = String(raw ?? groupInput)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_GROUP_NAME);
    if (!name) return;
    setForm((prev) => {
      if (prev.groups.some((g) => g.toLowerCase() === name.toLowerCase()) || prev.groups.length >= MAX_GROUPS) return prev;
      return { ...prev, groups: [...prev.groups, name] };
    });
    if (raw === undefined) setGroupInput("");
  };
  const removeGroup = (name) => setForm((prev) => ({ ...prev, groups: prev.groups.filter((g) => g !== name) }));
  const moveGroupFirst = (name) => setForm((prev) => ({ ...prev, groups: [name, ...prev.groups.filter((g) => g !== name)] }));

  const handlePickerChange = (selected) => {
    const { field, mode } = activePicker || {};
    if (!selected || !field) {
      setActivePicker(null);
      return;
    }
    const { date: curDate, time: curTime } = parseDateTime(form[field]);
    const startDt = toDateObj(form.start);
    const defaultTime = field === "end" && startDt ? new Date(startDt.getTime() + 60 * 60 * 1000) : new Date(2000, 0, 1, 9, 0);
    if (mode === "date") {
      setField(field, combineDateTime(selected, curTime || defaultTime));
      setActivePicker({ field, mode: "time" });
      return;
    }
    setField(field, combineDateTime(curDate || new Date(), selected));
    setActivePicker(null);
  };

  const getPickerValue = () => {
    const { date, time } = parseDateTime(form[activePicker.field]);
    const d = date || new Date();
    const t = time || new Date(2000, 0, 1, 9, 0);
    if (activePicker.mode === "date") return d;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), t.getHours(), t.getMinutes());
  };

  const getMinimumDate = () => {
    if (activePicker?.field === "end") return parseDateTime(form.start).date || undefined;
    return new Date();
  };

  const validate = () => {
    if (!form.title.trim()) return "Please enter an event title.";
    const startDt = toDateObj(form.start);
    if (!startDt) return "Please choose a start date and time.";
    const startChanged = !original || original.start !== form.start;
    if (startChanged && !isStartDateValid(startDt)) return "Start date and time must be in the future.";
    if (form.end) {
      const endDt = toDateObj(form.end);
      if (!endDt) return "Please enter a valid end date and time.";
      if (!isEndDateValid(endDt, form.start)) return "End date and time must be after the start.";
    }
    if (form.capacity.trim() && !/^\d+$/.test(form.capacity.trim())) return "The attendee limit must be a whole number, or empty for no limit.";
    if (form.capacity.trim() && Number(form.capacity) < 1) return "The attendee limit must be at least 1.";
    return null;
  };

  const pickImage = async () => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== "granted") {
        Alert.alert("Permission required", "Permission to access media library is required!");
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: "images", allowsEditing: true, aspect: [1, 1], quality: 0.7 });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if (Platform.OS === "web") {
        const blob = await (await globalThis.fetch(asset.uri)).blob();
        if (rejectWebImageFile(blob)) return;
        const type = blob.type || asset.mimeType || "image/jpeg";
        setField("image", { uri: asset.uri, file: new File([blob], `event.${type.split("/")[1] || "jpg"}`, { type }) });
      } else {
        if (await rejectNativeImageAsset(asset)) return;
        const type = asset.mimeType || "image/jpeg";
        setField("image", { uri: asset.uri, type, name: `event.${type.split("/")[1] || "jpg"}` });
      }
    } catch {
      Alert.alert("Error", "Failed to pick image.");
    }
  };

  const handleImport = async (source) => {
    const name = source === "meetup" ? "Meetup" : source === "google" ? "Google" : source === "eventbrite" ? "Eventbrite" : "Luma";
    if (!lumaUrl.trim()) {
      setLumaMessage(
        source === "google"
          ? "Paste a Google Calendar link first (e.g. calendar.app.google/…)."
          : `Paste a ${name} event link first.`,
      );
      return;
    }
    setLumaLoading(source);
    setLumaMessage("");
    try {
      const data =
        source === "meetup"
          ? await importMeetupEvent(lumaUrl.trim())
          : source === "eventbrite"
            ? await importEventbriteEvent(lumaUrl.trim())
            : source === "google"
              ? await importGoogleEvent(lumaUrl.trim())
              : await importLumaEvent(lumaUrl.trim());
      const start = importTimeToLocalStored(data.start) || utcIsoToLocalStored(data.start);
      const end = importTimeToLocalStored(data.end) || utcIsoToLocalStored(data.end);
      setForm((prev) => ({
        ...prev,
        title: data.title || "",
        description: data.description || "",
        location: data.location || "",
        start,
        end,
        image: data.image_source ? { uri: data.image_source, remote: true } : prev.image,
        // Luma/Meetup/Eventbrite keep external registration; Google Calendar links are for details only.
        externalUrl: source === "google" ? prev.externalUrl : data.source_url || prev.externalUrl,
        registerExternal: source === "google" ? prev.registerExternal : data.source_url ? true : prev.registerExternal,
      }));
      setLumaMessage(`Filled in from ${name}. Check the details, then press Done.`);
    } catch (e) {
      setLumaMessage(e?.message || `Could not import from ${name}.`);
    } finally {
      setLumaLoading(null);
    }
  };

  const submit = async () => {
    const problem = validate();
    if (problem) {
      if (Platform.OS === "web") window.alert(problem);
      else Alert.alert("Check your event", problem);
      return;
    }
    setSubmitting(true);
    try {
      // API currently accepts public|connections. Fine-grained picker choices map to connections.
      const fields = {
        event_title: form.title.trim(),
        event_description: form.description.trim(),
        event_location: form.location.trim(),
        event_start: localStoredToUtcIso(form.start),
        event_end: localStoredToUtcIso(form.end),
        event_visibility: pickerToEventVisibility(form.visibility),
        event_capacity: form.capacity.trim(),
        event_approval_mode: form.approval,
        event_waitlist_enabled: form.waitlist ? 1 : 0,
        event_groups: form.groups,
        event_external_url: form.externalUrl || "",
        event_register_external: form.registerExternal ? 1 : 0,
      };
      if (editingUid) {
        const image = form.image?.existing ? undefined : form.image ? form.image : original?.image ? "remove" : undefined;
        await updateEvent(editingUid, fields, image);
      } else {
        await createEvent(fields, form.image);
      }
      closeForm();
      setLoading(true);
      await load();
    } catch (e) {
      const msg = e.message || (editingUid ? "Could not save the event. Please try again." : "Could not create the event. Please try again.");
      if (Platform.OS === "web") window.alert(msg);
      else Alert.alert("Error", msg);
    } finally {
      setSubmitting(false);
    }
  };

  const renderDateTimeField = (field, label) => {
    const { date, time } = parseDateTime(form[field]);
    return (
      <View style={formStyles.scheduleFieldHalf}>
        <Text style={[formStyles.fieldLabel, formStyles.scheduleFieldLabel, darkMode && formStyles.darkFieldLabel]}>{label}</Text>
        <View style={formStyles.inlineControls}>
          {DateTimePicker ? (
            <>
              <TouchableOpacity style={[formStyles.dateTimeButton, darkMode && formStyles.darkDateTimeButton]} onPress={() => setActivePicker({ field, mode: "date" })}>
                <Text style={[formStyles.dateTimeButtonText, darkMode && formStyles.darkDateTimeButtonText]}>{date ? formatDateCompactForDisplay(date) : "Date"}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[formStyles.dateTimeButton, darkMode && formStyles.darkDateTimeButton]} onPress={() => setActivePicker({ field, mode: date ? "time" : "date" })}>
                <Text style={[formStyles.dateTimeButtonText, darkMode && formStyles.darkDateTimeButtonText]}>{time ? formatTimeForDisplay(time) : "Time"}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <WebScheduleDateTimeInputs value={form[field]} formStyles={formStyles} darkMode={darkMode} min={field === "end" ? form.start : undefined} onChange={(stored) => setField(field, stored)} />
          )}
          {form[field] ? (
            <TouchableOpacity onPress={() => setField(field, "")} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name='close-circle' size={20} color={darkMode ? "#aaa" : "#999"} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    );
  };

  const canSubmit = !!form.title.trim() && !!toDateObj(form.start) && !submitting;

  const renderForm = () => (
    <View
      ref={formRef}
      collapsable={false}
      style={[formStyles.container, darkMode && formStyles.darkContainer, styles.formSpacing]}
    >
      <View style={[formStyles.titleBar, darkMode && formStyles.darkTitleBar]}>
        <Text style={[formStyles.titleText, darkMode && formStyles.darkTitleText]}>{editingUid ? "Edit Event" : "Add New Event"}</Text>
        <View style={styles.titleBarActions}>
          <ConnectionVisibilityPicker
            value={form.visibility}
            onChange={(level) => setField("visibility", level)}
            darkMode={darkMode}
            allowCircleLevel
            allowMultiDegree
          />
        </View>
      </View>

      <View style={formStyles.topRow}>
        <View style={formStyles.mediaColumn}>
          {form.image?.uri ? (
            <View>
              <Image source={{ uri: form.image.uri }} style={styles.mediaImage} resizeMode='cover' />
              <TouchableOpacity style={styles.imageRemove} onPress={() => setField("image", null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name='close-circle' size={24} color='#fff' />
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={[styles.mediaPlaceholder, darkMode && styles.mediaPlaceholderDark]} onPress={pickImage} activeOpacity={0.8}>
              <Ionicons name='image-outline' size={28} color={ACCENT} />
              <Text style={[styles.mediaPlaceholderText, darkMode && styles.hintDark]}>Add image</Text>
            </TouchableOpacity>
          )}
          {form.image?.uri ? (
            <TouchableOpacity onPress={pickImage} activeOpacity={0.7}>
              <Text style={{ color: ACCENT, fontWeight: "600", fontSize: 13 }}>Change</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={formStyles.detailsColumn}>
          <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Name</Text>
          <TextInput
            style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput, !form.title.trim() && formStyles.fieldInputError]}
            placeholder='Event Title *'
            {...editProfilePlaceholderProps(darkMode)}
            value={form.title}
            onChangeText={(t) => setField("title", t)}
          />
          <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel, { marginTop: 10 }]}>Description</Text>
          <AutoGrowTextInput
            style={[formStyles.fieldInput, formStyles.descriptionInput, darkMode && formStyles.darkFieldInput]}
            placeholder="What's this event about?"
            {...editProfilePlaceholderProps(darkMode)}
            value={form.description}
            onChangeText={(t) => setField("description", t)}
          />
        </View>
      </View>

      <View style={[formStyles.sectionDivider, darkMode && formStyles.darkSectionDivider]} />

      <View style={formStyles.section}>
        <Text style={[formStyles.sectionTitle, darkMode && formStyles.darkSectionTitle]}>Schedule & location</Text>
        <View style={formStyles.scheduleFieldRow}>
          {renderDateTimeField("start", "Start *")}
          {renderDateTimeField("end", "End")}
        </View>
        <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Location</Text>
        <TextInput
          style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
          placeholder='Address, venue or online link'
          {...editProfilePlaceholderProps(darkMode)}
          value={form.location}
          onChangeText={(t) => setField("location", t)}
        />
      </View>

      <View style={[formStyles.sectionDivider, darkMode && formStyles.darkSectionDivider]} />

      <View style={formStyles.section}>
        <Text style={[formStyles.sectionTitle, darkMode && formStyles.darkSectionTitle]}>Import (optional)</Text>
        <TextInput
          style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
          placeholder='luma.com/…, meetup.com/…/events/…, eventbrite.com/e/…, or calendar.app.google/…'
          {...editProfilePlaceholderProps(darkMode)}
          value={lumaUrl}
          onChangeText={setLumaUrl}
          autoCapitalize='none'
          autoCorrect={false}
          keyboardType='url'
        />
        <View style={[styles.chipRow, { marginTop: 8 }]}>
          {[
            ["luma", "Import from Luma", "download-outline"],
            ["meetup", "Import from Meetup", "download-outline"],
            ["eventbrite", "Import from Eventbrite", "ticket-outline"],
            ["google", "Import from Google", "logo-google"],
          ].map(([source, label, icon]) => (
            <TouchableOpacity key={source} style={[styles.chip, darkMode && styles.chipDark, !!lumaLoading && styles.disabled]} onPress={() => handleImport(source)} disabled={!!lumaLoading} activeOpacity={0.8}>
              {lumaLoading === source ? <ActivityIndicator size='small' color={darkMode ? "#ddd" : "#333"} /> : <Ionicons name={icon} size={16} color={darkMode ? "#ddd" : "#333"} />}
              <Text style={[styles.chipText, darkMode && styles.textLight]}>{lumaLoading === source ? "Importing…" : label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {lumaMessage ? <Text style={[styles.hint, darkMode && styles.hintDark]}>{lumaMessage}</Text> : null}
        {form.externalUrl ? (
          <View style={[styles.externalBox, darkMode && styles.externalBoxDark]}>
            <View style={styles.externalHead}>
              <Ionicons name='open-outline' size={16} color={ACCENT} />
              <Text style={[styles.externalText, darkMode && styles.textLight]}>
                {form.registerExternal
                  ? `Guests will register on ${siteOfUrl(form.externalUrl)}. The Register button opens:`
                  : `Guests will register here on SmartLinks360. The ${siteOfUrl(form.externalUrl)} page:`}
              </Text>
            </View>
            <Text style={styles.externalLink} numberOfLines={2}>
              {form.externalUrl.replace(/^https:\/\//, "")}
            </Text>
            <TouchableOpacity onPress={() => setField("registerExternal", !form.registerExternal)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Text style={styles.externalRemove}>{form.registerExternal ? "Register here instead" : `Register on ${siteOfUrl(form.externalUrl)} instead`}</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>

      <View style={[formStyles.sectionDivider, darkMode && formStyles.darkSectionDivider]} />

      <View style={formStyles.section}>
        <Text style={[formStyles.sectionTitle, darkMode && formStyles.darkSectionTitle]}>Registration</Text>
        <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Limit attendees (optional)</Text>
        <TextInput
          style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
          placeholder='Leave empty for no limit'
          {...editProfilePlaceholderProps(darkMode)}
          value={form.capacity}
          onChangeText={(t) => setField("capacity", t.replace(/[^0-9]/g, ""))}
          keyboardType='number-pad'
          maxLength={6}
        />

        <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel, { marginTop: 12 }]}>Approval</Text>
        <View style={styles.chipRow}>
          {APPROVAL_OPTIONS.map((opt) => {
            const selected = form.approval === opt.key;
            return (
              <TouchableOpacity key={opt.key} style={[styles.chip, darkMode && styles.chipDark, selected && styles.chipSelected]} onPress={() => setField("approval", opt.key)}>
                <Ionicons name={opt.icon} size={16} color={selected ? "#fff" : darkMode ? "#ddd" : "#333"} />
                <Text style={[styles.chipText, darkMode && styles.textLight, selected && styles.chipTextSelected]}>{opt.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={[styles.hint, darkMode && styles.hintDark]}>
          {form.approval === "manual"
            ? "Everyone who registers goes on the waitlist until you approve them. Nobody is approved automatically."
            : form.capacity.trim()
              ? "People are confirmed right away until the event is full."
              : "People are confirmed right away."}
        </Text>

        {form.approval === "auto" && form.capacity.trim() ? (
          <>
            <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel, { marginTop: 12 }]}>When the event is full</Text>
            <View style={styles.chipRow}>
              {FULL_OPTIONS.map((opt) => {
                const selected = form.waitlist === opt.key;
                return (
                  <TouchableOpacity key={String(opt.key)} style={[styles.chip, darkMode && styles.chipDark, selected && styles.chipSelected]} onPress={() => setField("waitlist", opt.key)}>
                    <Ionicons name={opt.icon} size={16} color={selected ? "#fff" : darkMode ? "#ddd" : "#333"} />
                    <Text style={[styles.chipText, darkMode && styles.textLight, selected && styles.chipTextSelected]}>{opt.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        ) : null}
      </View>

      <View style={[formStyles.sectionDivider, darkMode && formStyles.darkSectionDivider]} />

      <View style={formStyles.section}>
        <Text style={[formStyles.sectionTitle, darkMode && formStyles.darkSectionTitle]}>Groups (optional)</Text>
        <Text style={[styles.hint, darkMode && styles.hintDark, { marginTop: 0, marginBottom: 6 }]}>
          Guests can pick a group when they register; name tags show it.
        </Text>
        {form.groups.length > 0 ? (
          <View style={[styles.chipRow, { marginBottom: 8 }]}>
            {form.groups.map((g, i) => (
              <View key={g} style={[styles.chip, styles.groupChip, darkMode && styles.chipDark]}>
                <TouchableOpacity onPress={() => moveGroupFirst(g)} disabled={i === 0}>
                  <Text style={[styles.chipText, darkMode && styles.textLight]}>
                    {g}
                    {i === 0 ? " · default" : ""}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => removeGroup(g)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Ionicons name='close-circle' size={18} color={darkMode ? "#aaa" : "#999"} />
                </TouchableOpacity>
              </View>
            ))}
          </View>
        ) : null}
        {form.groups.length < MAX_GROUPS ? (
          <View style={styles.groupAddRow}>
            <TextInput
              style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput, { flex: 1 }]}
              placeholder='Add a group, e.g. Recruiter'
              {...editProfilePlaceholderProps(darkMode)}
              value={groupInput}
              onChangeText={setGroupInput}
              onSubmitEditing={() => addGroup()}
              maxLength={MAX_GROUP_NAME}
              returnKeyType='done'
            />
            <TouchableOpacity style={[styles.chip, darkMode && styles.chipDark, !groupInput.trim() && styles.disabled]} onPress={() => addGroup()} disabled={!groupInput.trim()}>
              <Ionicons name='add' size={16} color={darkMode ? "#ddd" : "#333"} />
              <Text style={[styles.chipText, darkMode && styles.textLight]}>Add</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        {form.groups.length < MAX_GROUPS && GROUP_IDEAS.some((g) => !form.groups.some((x) => x.toLowerCase() === g.toLowerCase())) ? (
          <View style={[styles.chipRow, { marginTop: 8 }]}>
            {GROUP_IDEAS.filter((g) => !form.groups.some((x) => x.toLowerCase() === g.toLowerCase())).map((g) => (
              <TouchableOpacity key={g} style={[styles.chip, styles.ideaChip, darkMode && styles.chipDark]} onPress={() => addGroup(g)}>
                <Text style={[styles.ideaText, darkMode && styles.hintDark]}>+ {g}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
      </View>

      <View style={styles.formFooterButtons}>
        <TouchableOpacity style={[styles.formCancelButton, darkMode && styles.formCancelButtonDark]} onPress={closeForm} activeOpacity={0.8} disabled={submitting}>
          <Text style={[styles.formCancelButtonText, darkMode && styles.formCancelButtonTextDark]}>Cancel</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.formDoneButton, darkMode && styles.formDoneButtonDark, !canSubmit && styles.formDoneButtonDisabled, !canSubmit && darkMode && styles.formDoneButtonDisabledDark]}
          onPress={submit}
          disabled={!canSubmit}
          activeOpacity={0.8}
        >
          {submitting ? <ActivityIndicator color='#111' /> : <Text style={[styles.formDoneButtonText, !canSubmit && styles.formDoneButtonTextDisabled]}>Done</Text>}
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <View style={styles.sectionContainer}>
      <View style={styles.headerRow}>
        <View style={styles.labelRow}>
          <Text style={[styles.label, darkMode && styles.labelDark]}>Events</Text>
          {!showForm ? (
            <TouchableOpacity onPress={startAdd} style={styles.addButton} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityRole='button' accessibilityLabel='Add event'>
              <Text style={[styles.addText, darkMode && styles.addTextDark]}>+</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {loading && events.length === 0 && !showForm ? (
        <ActivityIndicator color={ACCENT} style={{ marginVertical: 12 }} />
      ) : error && events.length === 0 && !showForm ? (
        <View style={{ gap: 8, marginBottom: 8 }}>
          <Text style={[styles.emptyText, darkMode && styles.emptyTextDark]}>{error}</Text>
          <TouchableOpacity onPress={load} activeOpacity={0.7}>
            <Text style={{ color: ACCENT, fontWeight: "600" }}>Try again</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {!loading && !error && events.length === 0 && !showForm ? (
        <Text style={[styles.emptyText, darkMode && styles.emptyTextDark]}>No events added yet.</Text>
      ) : null}

      {/* Keep existing events visible while adding / editing (Capabilities / Needs pattern). */}
      {events.map((event, index) => {
        const when = formatDateTimeCompactForDisplay(event.event_start);
        const end = event.event_end ? formatDateTimeCompactForDisplay(event.event_end) : "";
        const isBeingEdited = showForm && editingUid && editingUid === event.event_uid;
        return (
          <TouchableOpacity
            key={event.event_uid || `event-${index}`}
            style={[
              styles.card,
              darkMode && styles.cardDark,
              index > 0 && styles.cardSpacing,
              isBeingEdited && styles.cardEditing,
              isBeingEdited && darkMode && styles.cardEditingDark,
            ]}
            onPress={() => {
              if (showForm && editingUid === event.event_uid) return;
              startEdit(event);
            }}
            activeOpacity={0.75}
            accessibilityRole='button'
            accessibilityLabel={`Edit ${event.event_title || "event"}`}
          >
            <View style={styles.cardRow}>
              {event.event_image ? (
                <Image source={{ uri: event.event_image }} style={styles.thumb} />
              ) : (
                <View style={[styles.thumb, styles.thumbPlaceholder, darkMode && styles.thumbPlaceholderDark]}>
                  <Ionicons name='calendar-outline' size={22} color={ACCENT} />
                </View>
              )}
              <View style={styles.cardMeta}>
                <Text style={[styles.cardTitle, darkMode && styles.labelDark]} numberOfLines={2}>
                  {sanitizeText(event.event_title) || "Untitled event"}
                </Text>
                {when ? (
                  <Text style={[styles.cardSub, darkMode && styles.emptyTextDark]} numberOfLines={1}>
                    {when}
                    {end ? ` – ${end}` : ""}
                  </Text>
                ) : null}
                {event.event_location ? (
                  <Text style={[styles.cardSub, darkMode && styles.emptyTextDark]} numberOfLines={1}>
                    {sanitizeText(event.event_location)}
                  </Text>
                ) : null}
              </View>
              <Ionicons name='create-outline' size={18} color={darkMode ? "#aaa" : "#666"} />
              <TouchableOpacity
                style={styles.deleteIconBtn}
                onPress={(e) => {
                  e?.stopPropagation?.();
                  confirmDelete(event);
                }}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                disabled={deletingUid === event.event_uid}
                accessibilityRole='button'
                accessibilityLabel={`Delete ${event.event_title || "event"}`}
              >
                {deletingUid === event.event_uid ? (
                  <ActivityIndicator size='small' color='#D32F2F' />
                ) : (
                  <Ionicons name='trash-outline' size={18} color='#D32F2F' />
                )}
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        );
      })}

      {showForm ? renderForm() : null}

      {DateTimePicker && activePicker ? (
        <DateTimePicker
          value={getPickerValue()}
          mode={activePicker.mode}
          minimumDate={getMinimumDate()}
          display={Platform.OS === "ios" ? "spinner" : "default"}
          onChange={(_, selected) => handlePickerChange(selected)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sectionContainer: { marginBottom: 8 },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  labelRow: { ...EDIT_PROFILE_TITLE_ROW },
  label: { ...EDIT_PROFILE_SECTION_TITLE },
  labelDark: { color: "#fff" },
  addButton: { ...EDIT_PROFILE_ADD_BUTTON },
  addText: { ...EDIT_PROFILE_ADD_TEXT, color: "#000" },
  addTextDark: { color: "#fff" },
  emptyText: { fontSize: 14, color: "#666", marginBottom: 8 },
  emptyTextDark: { color: "#aaa" },
  formSpacing: { marginTop: 12, marginBottom: 10 },
  titleBarActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  card: {
    borderWidth: 1,
    borderColor: "#e5e7eb",
    borderRadius: 12,
    padding: 12,
    backgroundColor: "#fff",
  },
  cardDark: {
    backgroundColor: "#2a2a2a",
    borderColor: "#444",
  },
  cardSpacing: { marginTop: 10 },
  cardEditing: {
    borderColor: ACCENT,
    borderWidth: 2,
  },
  cardEditingDark: {
    borderColor: ACCENT_DARK,
  },
  cardRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  thumb: { width: 52, height: 52, borderRadius: 8 },
  thumbPlaceholder: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f3f4f6",
  },
  thumbPlaceholderDark: { backgroundColor: "#333" },
  cardMeta: { flex: 1, minWidth: 0 },
  cardTitle: { fontSize: 15, fontWeight: "600", color: "#111" },
  cardSub: { fontSize: 13, color: "#666", marginTop: 2 },
  deleteIconBtn: {
    padding: 4,
    marginLeft: 2,
  },
  mediaImage: { width: 120, height: 120, borderRadius: 10 },
  mediaPlaceholder: {
    width: 120,
    height: 120,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#d1d5db",
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#fff",
    gap: 6,
  },
  mediaPlaceholderDark: { backgroundColor: "#2d2d2d", borderColor: "#555" },
  mediaPlaceholderText: { fontSize: 12, fontWeight: "600", color: "#666" },
  imageRemove: { position: "absolute", top: 4, right: 4 },
  chipRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#ddd",
    backgroundColor: "#eee",
  },
  chipDark: { backgroundColor: "#2a2a2a", borderColor: "#444" },
  chipSelected: { backgroundColor: ACCENT, borderColor: ACCENT },
  chipText: { fontSize: 12, color: "#333", fontWeight: "600" },
  chipTextSelected: { color: "#fff" },
  textLight: { color: "#eee" },
  hint: { marginTop: 6, fontSize: 12, color: "#8A9BB5", fontStyle: "italic" },
  hintDark: { color: "#aaa" },
  disabled: { opacity: 0.6 },
  groupChip: { paddingRight: 8 },
  groupAddRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  ideaChip: { borderStyle: "dashed", paddingVertical: 5 },
  ideaText: { fontSize: 12, color: "#8A9BB5", fontStyle: "italic" },
  externalBox: { gap: 6, marginTop: 10, padding: 12, borderRadius: 10, backgroundColor: "rgba(243,165,165,0.25)" },
  externalBoxDark: { backgroundColor: "#3a1f2a" },
  externalHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  externalText: { flex: 1, fontSize: 13, color: "#333" },
  externalLink: { fontSize: 13, fontWeight: "600", color: ACCENT, paddingLeft: 24 },
  externalRemove: { fontSize: 13, fontWeight: "600", color: "#555", textDecorationLine: "underline", paddingLeft: 24 },
  formFooterButtons: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#e5e7eb",
  },
  formCancelButton: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#ccc",
    backgroundColor: "#eee",
  },
  formCancelButtonDark: {
    borderColor: "#555",
    backgroundColor: "#3a3a3a",
  },
  formCancelButtonText: { fontSize: 12, fontWeight: "600", color: "#333" },
  formCancelButtonTextDark: { color: "#e5e7eb" },
  formDoneButton: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: ACCENT,
    minWidth: 72,
    alignItems: "center",
  },
  formDoneButtonDark: { backgroundColor: ACCENT_DARK },
  formDoneButtonDisabled: { backgroundColor: "#e5e7eb", opacity: 0.7 },
  formDoneButtonDisabledDark: { backgroundColor: "#4b5563", opacity: 0.7 },
  formDoneButtonText: { fontSize: 12, fontWeight: "600", color: "#111827" },
  formDoneButtonTextDisabled: { color: "#9ca3af" },
});
