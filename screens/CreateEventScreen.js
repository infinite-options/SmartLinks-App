/**
 * Create an event from the Feed's "+ Event" button, or edit one (route.params.event_uid, from the Event page's
 * "Edit event"). Same fields and rules as the Events tab's Create Event form (EventsScreen), saved through the
 * same API (POST /api/v1/events, PUT /api/v1/events/<uid>). Details can be filled in from a Luma, Meetup, Eventbrite or Google Calendar link.
 * Groups (e.g. Recruiter / Attendee) let guests pick a group when they register; name tags show it.
 * After saving it goes back to where it was opened from, which reloads.
 */
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import AutoGrowTextInput from "../components/AutoGrowTextInput";
import BottomNavBar from "../components/BottomNavBar";
import WebScheduleDateTimeInputs from "../components/WebScheduleDateTimeInputs";
import { useDarkMode } from "../contexts/DarkModeContext";
import {
  cachedEvent,
  createEvent,
  siteOfUrl,
  eventGroups,
  fetchEvent,
  importEventbriteEvent,
  importGoogleEvent,
  importLumaEvent,
  importMeetupEvent,
  importTimeToLocalStored,
  updateEvent,
} from "../utils/feedEvents";
import { rejectNativeImageAsset, rejectWebImageFile } from "../utils/imageUploadLimits";
import { createProfileItemCardFormStyles } from "../utils/profileItemCardFormStyles";
import { getDarkModeHeaderColor, getHeaderColor } from "../config/headerColors";
import { parseDateTime, combineDateTime, formatDateCompactForDisplay, formatTimeForDisplay, isEndDateValid, isStartDateValid, localStoredToUtcIso, utcIsoToLocalStored } from "../utils/profileDateTime";

// DateTimePicker only works on native (not web)
let DateTimePicker = null;
if (Platform.OS !== "web") {
  try {
    DateTimePicker = require("@react-native-community/datetimepicker").default;
  } catch (e) {
    console.warn("DateTimePicker not available:", e.message);
  }
}

const EVENT_COLOR = getHeaderColor("events");
const EVENT_COLOR_DARK = getDarkModeHeaderColor("events");
const formStyles = createProfileItemCardFormStyles(EVENT_COLOR, EVENT_COLOR_DARK);
const VISIBILITY_OPTIONS = [
  { key: "public", label: "Public", icon: "globe-outline" },
  { key: "connections", label: "Connections", icon: "people-outline" },
];
const APPROVAL_OPTIONS = [
  { key: "auto", label: "Automatic", icon: "flash-outline" },
  { key: "manual", label: "I approve each person", icon: "hand-left-outline" },
];
const FULL_OPTIONS = [
  { key: true, label: "Join the waitlist", icon: "hourglass-outline" },
  { key: false, label: "Show “Event full”", icon: "lock-closed-outline" },
];
const EMPTY_FORM = { title: "", description: "", location: "", start: "", end: "", visibility: "public", image: null, capacity: "", approval: "auto", waitlist: true, groups: [], externalUrl: "", registerExternal: true, onlineUrl: "", occurrences: [], pickedDates: [] };
const MAX_GROUPS = 12;
const MAX_GROUP_NAME = 40;
const GROUP_IDEAS = ["Attendee", "Recruiter", "Speaker", "Volunteer", "Sponsor"];

/** A stored event -> the form's fields (times shown in the device's own time zone). */
const eventToForm = (ev) => ({
  title: ev.event_title || "",
  description: ev.event_description || "",
  location: ev.event_location || "",
  start: utcIsoToLocalStored(ev.event_start) || "",
  end: utcIsoToLocalStored(ev.event_end) || "",
  visibility: ev.event_visibility === "connections" ? "connections" : "public",
  image: ev.event_image ? { uri: ev.event_image, existing: true } : null,
  capacity: ev.event_capacity == null ? "" : String(ev.event_capacity),
  approval: ev.event_approval_mode === "manual" ? "manual" : "auto",
  waitlist: Number(ev.event_waitlist_enabled) !== 0,
  groups: eventGroups(ev),
  externalUrl: ev.event_external_url || "",
  onlineUrl: ev.event_online_url || "",
  occurrences: [],
  pickedDates: [],
  registerExternal: ev.event_register_external == null || !!Number(ev.event_register_external),
});

const toDateObj = (stored) => {
  const { date, time } = parseDateTime(stored);
  if (!date) return null;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes());
};

/** Keep end strictly after start: anything earlier (or equal) snaps to start + 1 hour. */
const enforceEndAfterStart = (start, end) => {
  const startDt = toDateObj(start);
  const endDt = toDateObj(end);
  if (!startDt || !endDt || endDt.getTime() > startDt.getTime()) return end;
  const bumped = new Date(startDt.getTime() + 60 * 60 * 1000);
  return combineDateTime(bumped, bumped);
};

export default function CreateEventScreen({ navigation, route }) {
  const { darkMode } = useDarkMode();
  const editUid = route?.params?.event_uid || null; // set when editing an existing event
  const startCached = editUid ? cachedEvent(editUid) : null;
  const [form, setForm] = useState(startCached ? eventToForm(startCached) : EMPTY_FORM);
  const [original, setOriginal] = useState(startCached ? eventToForm(startCached) : null); // edit: what was loaded
  const [loadingEvent, setLoadingEvent] = useState(!!editUid && !startCached);
  const [loadError, setLoadError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [lumaUrl, setLumaUrl] = useState(""); // the import link (Luma, Meetup, Eventbrite or Google)
  const [lumaLoading, setLumaLoading] = useState(null); // "luma" | "meetup" | "eventbrite" | "google" while importing
  const [lumaMessage, setLumaMessage] = useState("");
  const [groupInput, setGroupInput] = useState("");
  const [activePicker, setActivePicker] = useState(null); // { field: "start" | "end", mode: "date" | "time" }
  const placeholderColor = darkMode ? "#888" : "#999";

  const goBack = () => (navigation.canGoBack() ? navigation.goBack() : editUid ? navigation.navigate("EventDetail", { event_uid: editUid }) : navigation.navigate("Feed"));

  // Editing: load the event fresh (the cached copy, if any, is shown meanwhile).
  const loadForEdit = useCallback(async () => {
    if (!editUid) return;
    try {
      const ev = await fetchEvent(editUid);
      if (!ev) {
        setLoadError("This event isn't available any more.");
        return;
      }
      const filled = eventToForm(ev);
      setForm(filled);
      setOriginal(filled);
    } catch {
      if (!startCached) setLoadError("Couldn't load the event. Please try again.");
    } finally {
      setLoadingEvent(false);
    }
  }, [editUid]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadForEdit();
  }, [loadForEdit]);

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

  const setField = (field, value) =>
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === "start" || field === "end") next.end = enforceEndAfterStart(next.start, next.end);
      return next;
    });

  const handlePickerChange = (selected) => {
    const { field, mode } = activePicker;
    if (!selected) {
      setActivePicker(null);
      return;
    }
    const { date: curDate, time: curTime } = parseDateTime(form[field]);
    const startDt = toDateObj(form.start);
    const defaultTime = field === "end" && startDt ? new Date(startDt.getTime() + 60 * 60 * 1000) : new Date(2000, 0, 1, 9, 0);
    if (mode === "date") {
      setField(field, combineDateTime(selected, curTime || defaultTime));
      setActivePicker({ field, mode: "time" }); // open the time picker next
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
    if (activePicker.field === "end") return parseDateTime(form.start).date || undefined;
    return new Date();
  };

  const validate = () => {
    if (!form.title.trim()) return "Please enter an event title.";
    const startDt = toDateObj(form.start);
    if (!startDt) return "Please choose a start date and time.";
    // When editing, an event that already started may keep its start time; a changed start must be in the future.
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

  // Fill the form from a public Luma, Meetup, Eventbrite, or Google Calendar link. Nothing is saved until Create / Save.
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
        location: data.location || (data.is_online ? "Online" : ""),
        start,
        end,
        image: data.image_source ? { uri: data.image_source, remote: true } : prev.image, // the server downloads it on save
        externalUrl: source === "google" ? prev.externalUrl : data.source_url || prev.externalUrl,
        registerExternal: source === "google" ? prev.registerExternal : data.source_url ? true : prev.registerExternal,
        onlineUrl: data.online_url || (data.is_online ? prev.onlineUrl : ""),
        // Recurring: the other upcoming dates. All picked by default; each becomes its own event on Create.
        occurrences: !editUid && Array.isArray(data.occurrences) ? data.occurrences : [],
        pickedDates: !editUid && Array.isArray(data.occurrences) ? data.occurrences.map((o) => o.start) : [],
      }));
      setLumaMessage(`Filled in from ${name}. Check the details, then press ${editUid ? "Save changes" : "Create Event"}.`);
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
      const fields = {
        event_title: form.title.trim(),
        event_description: form.description.trim(),
        event_location: form.location.trim(),
        event_start: localStoredToUtcIso(form.start),
        event_end: localStoredToUtcIso(form.end),
        event_visibility: form.visibility,
        event_capacity: form.capacity.trim(),
        event_approval_mode: form.approval,
        event_waitlist_enabled: form.waitlist ? 1 : 0,
        event_groups: form.groups,
        event_external_url: form.externalUrl || "",
        ...(editUid ? {} : { event_register_external: form.registerExternal ? 1 : 0 }), // fixed once the event exists
        event_online_url: form.onlineUrl.trim(),
      };
      if (editUid) {
        // Image: unchanged (existing), removed, or a new picture / imported cover.
        const image = form.image?.existing ? undefined : form.image ? form.image : original?.image ? "remove" : undefined;
        await updateEvent(editUid, fields, image);
      } else {
        const extra = form.occurrences.filter((o) => form.pickedDates.includes(o.start));
        await createEvent(extra.length ? { ...fields, event_occurrences: extra } : fields, form.image);
        setForm(EMPTY_FORM);
      }
      setLumaUrl("");
      setLumaMessage("");
      goBack(); // the Feed / Event page reloads when it comes back into view
    } catch (e) {
      const msg = e.message || (editUid ? "Could not save the event. Please try again." : "Could not create the event. Please try again.");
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

  return (
    <SafeAreaView style={[styles.safe, darkMode && styles.safeDark]} edges={["top", "left", "right"]}>
      <SmartLinksBrandHeader screen='events' pageTitle={editUid ? "Edit Event" : "Create Event"} onBackPress={goBack} />
      {loadingEvent ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={EVENT_COLOR} />
      ) : loadError ? (
        <Text style={[styles.loadError, darkMode && styles.textLight]}>{loadError}</Text>
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps='handled'>
            <View style={[formStyles.container, darkMode && formStyles.darkContainer]}>
              <View style={[formStyles.titleBar, darkMode && formStyles.darkTitleBar]}>
                <Text style={[formStyles.titleText, darkMode && formStyles.darkTitleText]}>{editUid ? "Edit Event" : "Add New Event"}</Text>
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
                      <Ionicons name='image-outline' size={28} color={EVENT_COLOR} />
                      <Text style={[styles.mediaPlaceholderText, darkMode && styles.hintDark]}>Add image</Text>
                    </TouchableOpacity>
                  )}
                  {form.image?.uri ? (
                    <TouchableOpacity onPress={pickImage} activeOpacity={0.7}>
                      <Text style={{ color: EVENT_COLOR, fontWeight: "600", fontSize: 13 }}>Change</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                <View style={formStyles.detailsColumn}>
                  <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Name</Text>
                  <TextInput
                    style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput, !form.title.trim() && formStyles.fieldInputError]}
                    placeholder='Event Title *'
                    placeholderTextColor={placeholderColor}
                    value={form.title}
                    onChangeText={(t) => setField("title", t)}
                  />
                  <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel, { marginTop: 10 }]}>Description</Text>
                  <AutoGrowTextInput
                    style={[formStyles.fieldInput, formStyles.descriptionInput, darkMode && formStyles.darkFieldInput]}
                    placeholder="What's this event about?"
                    placeholderTextColor={placeholderColor}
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
                  placeholderTextColor={placeholderColor}
                  value={form.location}
                  onChangeText={(t) => setField("location", t)}
                />
                <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel, { marginTop: 12 }]}>Online meeting link (optional)</Text>
                <TextInput
                  style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
                  placeholder='https://zoom.us/j/...'
                  placeholderTextColor={placeholderColor}
                  value={form.onlineUrl}
                  onChangeText={(t) => setField("onlineUrl", t)}
                  autoCapitalize='none'
                  autoCorrect={false}
                  keyboardType='url'
                />
                <Text style={[styles.hint, darkMode && styles.hintDark]}>Only confirmed guests see it, as a "Join online" button.</Text>
                {form.occurrences.length > 0 ? (
                  <>
                    <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel, { marginTop: 12 }]}>Recurring event: also create these dates</Text>
                    <View style={styles.chipRow}>
                      {form.occurrences.map((o) => {
                        const on = form.pickedDates.includes(o.start);
                        const d = new Date(o.start);
                        const label = Number.isNaN(d.getTime())
                          ? o.start
                          : `${d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
                        return (
                          <TouchableOpacity
                            key={o.start}
                            style={[styles.chip, darkMode && styles.chipDark, on && styles.chipSelected]}
                            onPress={() => setField("pickedDates", on ? form.pickedDates.filter((x) => x !== o.start) : [...form.pickedDates, o.start])}
                            accessibilityRole='checkbox'
                            accessibilityState={{ checked: on }}
                          >
                            <Ionicons name={on ? "checkbox" : "square-outline"} size={16} color={on ? "#fff" : darkMode ? "#ddd" : "#333"} />
                            <Text style={[styles.chipText, darkMode && styles.textLight, on && styles.chipTextSelected]}>{label}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    <Text style={[styles.hint, darkMode && styles.hintDark]}>
                      {`Each date becomes its own event with its own registration, guest list and check-in, linked as "More dates". ${form.pickedDates.length + 1} event${form.pickedDates.length ? "s" : ""} will be created.`}
                    </Text>
                  </>
                ) : null}
              </View>

              <View style={[formStyles.sectionDivider, darkMode && formStyles.darkSectionDivider]} />

              <View style={formStyles.section}>
                <Text style={[formStyles.sectionTitle, darkMode && formStyles.darkSectionTitle]}>Import (optional)</Text>
                <TextInput
                  style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
                  placeholder='luma.com/…, meetup.com/…/events/…, eventbrite.com/e/…, or calendar.app.google/…'
                  placeholderTextColor={placeholderColor}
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
                    <TouchableOpacity
                      key={source}
                      style={[styles.chip, darkMode && styles.chipDark, !!lumaLoading && styles.disabled]}
                      onPress={() => handleImport(source)}
                      disabled={!!lumaLoading}
                      activeOpacity={0.8}
                    >
                      {lumaLoading === source ? <ActivityIndicator size='small' color={darkMode ? "#ddd" : "#333"} /> : <Ionicons name={icon} size={16} color={darkMode ? "#ddd" : "#333"} />}
                      <Text style={[styles.chipText, darkMode && styles.textLight]}>{lumaLoading === source ? "Importing…" : label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                {lumaMessage ? <Text style={[styles.hint, darkMode && styles.hintDark]}>{lumaMessage}</Text> : null}
                {form.externalUrl ? (
                  <View style={[styles.externalBox, darkMode && styles.externalBoxDark]}>
                    <View style={styles.externalHead}>
                      <Ionicons name='open-outline' size={16} color={EVENT_COLOR} />
                      <Text style={[styles.externalText, darkMode && styles.textLight]}>
                        {form.registerExternal
                          ? `Guests will register on ${siteOfUrl(form.externalUrl)}. The Register button opens:`
                          : `Guests will register here on SmartLinks360. The ${siteOfUrl(form.externalUrl)} page:`}
                      </Text>
                    </View>
                    <Text style={styles.externalLink} numberOfLines={2}>
                      {form.externalUrl.replace(/^https:\/\//, "")}
                    </Text>
                    {editUid ? (
                      <Text style={[styles.hint, darkMode && styles.hintDark, { paddingLeft: 24 }]}>Where guests register is chosen when the event is created and can't be changed.</Text>
                    ) : (
                      <TouchableOpacity onPress={() => setField("registerExternal", !form.registerExternal)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityRole='button'>
                        <Text style={styles.externalRemove}>{form.registerExternal ? "Register here instead" : `Register on ${siteOfUrl(form.externalUrl)} instead`}</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ) : null}
              </View>

              <View style={[formStyles.sectionDivider, darkMode && formStyles.darkSectionDivider]} />

              <View style={formStyles.section}>
                <Text style={[formStyles.sectionTitle, darkMode && formStyles.darkSectionTitle]}>Visibility & registration</Text>
                <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Who can see this event?</Text>
                <View style={styles.chipRow}>
                  {VISIBILITY_OPTIONS.map((opt) => {
                    const selected = form.visibility === opt.key;
                    return (
                      <TouchableOpacity key={opt.key} style={[styles.chip, darkMode && styles.chipDark, selected && styles.chipSelected]} onPress={() => setField("visibility", opt.key)}>
                        <Ionicons name={opt.icon} size={16} color={selected ? "#fff" : darkMode ? "#ddd" : "#333"} />
                        <Text style={[styles.chipText, darkMode && styles.textLight, selected && styles.chipTextSelected]}>{opt.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel, { marginTop: 12 }]}>Limit attendees (optional)</Text>
                <TextInput
                  style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
                  placeholder='Leave empty for no limit'
                  placeholderTextColor={placeholderColor}
                  value={form.capacity}
                  onChangeText={(t) => setField("capacity", t.replace(/[^0-9]/g, ""))}
                  keyboardType='number-pad'
                  maxLength={6}
                />

                <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel, { marginTop: 12 }]}>Registration</Text>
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
                    <Text style={[styles.hint, darkMode && styles.hintDark]}>
                      {form.waitlist ? "You approve people from the waitlist yourself. A cancelled seat stays empty until you do." : "No one else can register once the event is full."}
                    </Text>
                  </>
                ) : null}
              </View>

              <View style={[formStyles.sectionDivider, darkMode && formStyles.darkSectionDivider]} />

              <View style={formStyles.section}>
                <Text style={[formStyles.sectionTitle, darkMode && formStyles.darkSectionTitle]}>Groups (optional)</Text>
                <Text style={[styles.hint, darkMode && styles.hintDark, { marginTop: 0, marginBottom: 6 }]}>
                  For events like a career fair: guests pick a group when they register (you can change anyone's group later), and it's printed on their name tag.
                </Text>
                {form.groups.length > 0 ? (
                  <View style={[styles.chipRow, { marginBottom: 8 }]}>
                    {form.groups.map((g, i) => (
                      <View key={g} style={[styles.chip, styles.groupChip, darkMode && styles.chipDark]}>
                        <TouchableOpacity onPress={() => moveGroupFirst(g)} disabled={i === 0} accessibilityLabel={i === 0 ? `${g} (default group)` : `Make ${g} the default group`}>
                          <Text style={[styles.chipText, darkMode && styles.textLight]}>
                            {g}
                            {i === 0 ? " · default" : ""}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => removeGroup(g)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityLabel={`Remove group ${g}`}>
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
                      placeholderTextColor={placeholderColor}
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
                {form.groups.length > 1 ? (
                  <Text style={[styles.hint, darkMode && styles.hintDark]}>The first group is the default for people who register without choosing. Tap a group to make it the default.</Text>
                ) : null}
                {editUid && original && original.groups.some((g) => !form.groups.includes(g)) ? (
                  <Text style={[styles.hint, darkMode && styles.hintDark]}>Guests in a group you removed move to {form.groups[0] ? `"${form.groups[0]}"` : "no group"}.</Text>
                ) : null}
              </View>

              <View style={styles.formFooterButtons}>
                <TouchableOpacity style={[styles.formCancelButton, darkMode && styles.formCancelButtonDark]} onPress={goBack} activeOpacity={0.8} disabled={submitting}>
                  <Text style={[styles.formCancelButtonText, darkMode && styles.formCancelButtonTextDark]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.formDoneButton, darkMode && styles.formDoneButtonDark, !canSubmit && styles.formDoneButtonDisabled, !canSubmit && darkMode && styles.formDoneButtonDisabledDark]}
                  onPress={submit}
                  disabled={!canSubmit}
                  activeOpacity={0.8}
                >
                  {submitting ? (
                    <ActivityIndicator color='#111' />
                  ) : (
                    <Text style={[styles.formDoneButtonText, darkMode && styles.formDoneButtonTextDark, !canSubmit && styles.formDoneButtonTextDisabled]}>Done</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
            <View style={{ height: 120 }} />
          </ScrollView>
        </KeyboardAvoidingView>
      )}

      {DateTimePicker && activePicker ? (
        <DateTimePicker
          value={getPickerValue()}
          mode={activePicker.mode}
          minimumDate={getMinimumDate()}
          display={Platform.OS === "ios" ? "spinner" : "default"}
          onChange={(_, selected) => handlePickerChange(selected)}
        />
      ) : null}

      <BottomNavBar navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f5f5f7" },
  safeDark: { backgroundColor: "#121212" },
  content: { padding: 16, width: "100%", maxWidth: 760, alignSelf: "center" },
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
  chip: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderWidth: 1, borderColor: "#ddd", backgroundColor: "#fff" },
  chipDark: { backgroundColor: "#2a2a2a", borderColor: "#444" },
  chipSelected: { backgroundColor: EVENT_COLOR, borderColor: EVENT_COLOR },
  chipText: { fontSize: 14, color: "#333", fontWeight: "500" },
  chipTextSelected: { color: "#fff" },
  textLight: { color: "#eee" },
  hint: { marginTop: 6, fontSize: 12, color: "#777" },
  hintDark: { color: "#aaa" },
  disabled: { opacity: 0.6 },
  groupChip: { paddingRight: 8 },
  groupAddRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  ideaChip: { borderStyle: "dashed", paddingVertical: 6 },
  ideaText: { fontSize: 13, color: "#666" },
  externalBox: { gap: 6, marginTop: 10, padding: 12, borderRadius: 10, backgroundColor: "#FCE4EC" },
  externalBoxDark: { backgroundColor: "#3a1f2a" },
  externalHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  externalText: { flex: 1, fontSize: 13, color: "#333" },
  externalLink: { fontSize: 13, fontWeight: "600", color: EVENT_COLOR, paddingLeft: 24 },
  externalRemove: { fontSize: 13, fontWeight: "600", color: "#555", textDecorationLine: "underline", paddingLeft: 24 },
  loadError: { textAlign: "center", marginTop: 40, color: "#666", fontSize: 15 },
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
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d1d5db",
    backgroundColor: "#fff",
  },
  formCancelButtonDark: {
    borderColor: "#555",
    backgroundColor: "#3a3a3a",
  },
  formCancelButtonText: { fontSize: 14, fontWeight: "600", color: "#374151" },
  formCancelButtonTextDark: { color: "#e5e7eb" },
  formDoneButton: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: EVENT_COLOR,
    minWidth: 72,
    alignItems: "center",
  },
  formDoneButtonDark: {
    backgroundColor: EVENT_COLOR_DARK,
  },
  formDoneButtonDisabled: {
    backgroundColor: "#e5e7eb",
    opacity: 0.7,
  },
  formDoneButtonDisabledDark: {
    backgroundColor: "#4b5563",
    opacity: 0.7,
  },
  formDoneButtonText: { fontSize: 14, fontWeight: "600", color: "#fff" },
  formDoneButtonTextDark: { color: "#fff" },
  formDoneButtonTextDisabled: { color: "#9ca3af" },
});
