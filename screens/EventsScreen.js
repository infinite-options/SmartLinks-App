import React, { useState, useEffect, useCallback, useRef } from "react";
import { View, Text, TextInput, Image, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator, RefreshControl, Alert, Platform, KeyboardAvoidingView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import AutoGrowTextInput from "../components/AutoGrowTextInput";
import BottomNavBar from "../components/BottomNavBar";
import WebScheduleDateTimeInputs from "../components/WebScheduleDateTimeInputs";
import { useDarkMode } from "../contexts/DarkModeContext";
import { useTabRefresh } from "../hooks/useTabRefresh";
import { getHeaderColor } from "../config/headerColors";
import { EVENTS_ENDPOINT, EVENTS_LUMA_IMPORT_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { rejectNativeImageAsset, rejectWebImageFile } from "../utils/imageUploadLimits";
import { getSessionProfile } from "../utils/sessionProfile";
import {
  eventGroups,
  openExternalRegistration,
  goingLabel,
  importEventbriteEvent,
  importGoogleEvent,
  importMeetupEvent,
  importTimeToLocalStored,
  registrationAction,
  registrationErrorMessage,
  siteOfUrl,
} from "../utils/feedEvents";
import { profileItemCardFormStyles as formStyles } from "../utils/profileItemCardFormStyles";
import { parseDateTime, combineDateTime, formatDateCompactForDisplay, formatTimeForDisplay, formatDateTimeCompactForDisplay, isEndDateValid, isStartDateValid, localStoredToUtcIso, utcIsoToLocalStored } from "../utils/profileDateTime";

// DateTimePicker only works on native (not web)
let DateTimePicker = null;
if (Platform.OS !== "web") {
  try {
    DateTimePicker = require("@react-native-community/datetimepicker").default;
  } catch (e) {
    console.warn("DateTimePicker not available:", e.message);
  }
}

const ACCENT = getHeaderColor("events");
const VIEW_SCOPES = [
  { key: "upcoming", label: "Upcoming" },
  { key: "mine", label: "My Events" },
];
const VISIBILITY_OPTIONS = [
  { key: "public", label: "Public", icon: "globe-outline" },
  { key: "connections", label: "Connections", icon: "people-outline" },
];
// Description box: a fixed textarea-sized box that scrolls inside (draggable to resize on web).
const DESCRIPTION_HEIGHT = 96;
const EMPTY_FORM = { title: "", description: "", location: "", start: "", end: "", visibility: "public", image: null };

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

const isEventOver = (event) => {
  const endDt = toDateObj(event.event_end) || toDateObj(event.event_start);
  return !!endDt && endDt.getTime() < Date.now();
};

const getInitials = (first, last) => `${(first || "").charAt(0)}${(last || "").charAt(0)}`.toUpperCase() || "?";

/** Event times travel as UTC; convert to the device's local "YYYY-MM-DD HH:mm" for display and the pickers. */
const toLocalTimes = (event) => ({ ...event, event_start: utcIsoToLocalStored(event.event_start), event_end: utcIsoToLocalStored(event.event_end) });

/** Normalise whatever list shape the API returns into an array of events. */
function extractEvents(json) {
  const raw = json?.result ?? json?.events ?? json;
  return Array.isArray(raw) ? raw.map(toLocalTimes) : [];
}

function isRegisteredForEvent(event) {
  const status = event?.event_my_status || (event?.event_is_registered ? "confirmed" : null);
  return status === "confirmed" || status === "waitlisted";
}

function sortEventsByStart(a, b) {
  return String(a?.event_start || "").localeCompare(String(b?.event_start || ""));
}

function sortEventsByStartDesc(a, b) {
  return sortEventsByStart(b, a);
}

function splitCurrentAndPast(list) {
  const current = [];
  const past = [];
  (list || []).forEach((ev) => {
    if (isEventOver(ev)) past.push(ev);
    else current.push(ev);
  });
  current.sort(sortEventsByStart);
  past.sort(sortEventsByStartDesc);
  return { current, past };
}

export default function EventsScreen() {
  const navigation = useNavigation();
  const { darkMode } = useDarkMode();

  const [tab, setTab] = useState("view"); // "view" | "create"
  const [scope, setScope] = useState("upcoming");
  const [myUid, setMyUid] = useState(null);

  const [events, setEvents] = useState([]);
  const [hostedEvents, setHostedEvents] = useState([]);
  const [registeredEvents, setRegisteredEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [expandedUid, setExpandedUid] = useState(null);

  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [lumaUrl, setLumaUrl] = useState("");
  const [lumaLoading, setLumaLoading] = useState(null); // "luma" | "meetup" | "eventbrite" | "google" while importing
  const [lumaMessage, setLumaMessage] = useState("");
  const [activePicker, setActivePicker] = useState(null); // { field: "start" | "end", mode: "date" | "time" }

  const [attendees, setAttendees] = useState({}); // { [event_uid]: { loading, error, list } }
  const [registeringUid, setRegisteringUid] = useState(null);

  const fetchIdRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const session = await getSessionProfile();
      if (!cancelled && session?.profileUid) setMyUid(String(session.profileUid).trim());
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadEvents = useCallback(
    async (silent = false) => {
      const fetchId = ++fetchIdRef.current;
      if (!silent) setLoading(true);
      setError(null);
      const headers = { "Cache-Control": "no-cache", Pragma: "no-cache" };
      try {
        if (scope === "mine") {
          // Hosted events + events the user registered for (same split as Profile → Events).
          const [mineRes, listRes] = await Promise.all([
            fetch(`${EVENTS_ENDPOINT}?scope=mine`, { headers }),
            fetch(`${EVENTS_ENDPOINT}?scope=all`, { headers }).catch(() => null),
          ]);
          const upcomingFallback =
            !listRes || !listRes.ok ? await fetch(`${EVENTS_ENDPOINT}?scope=upcoming`, { headers }).catch(() => null) : null;
          const listOk = listRes?.ok ? listRes : upcomingFallback;
          if (fetchId !== fetchIdRef.current) return;
          if (!mineRes.ok || !listOk?.ok) {
            setError("Could not load events.");
            setEvents([]);
            setHostedEvents([]);
            setRegisteredEvents([]);
            return;
          }
          const [mineJson, listJson] = await Promise.all([mineRes.json().catch(() => ({})), listOk.json().catch(() => ({}))]);
          if (fetchId !== fetchIdRef.current) return;
          const hosted = extractEvents(mineJson).slice().sort(sortEventsByStart);
          const hostedUids = new Set(hosted.map((ev) => String(ev.event_uid || "")).filter(Boolean));
          const registered = extractEvents(listJson)
            .filter((ev) => isRegisteredForEvent(ev) && !hostedUids.has(String(ev.event_uid || "")))
            .sort(sortEventsByStart);
          setHostedEvents(hosted);
          setRegisteredEvents(registered);
          setEvents([...hosted, ...registered]);
          return;
        }

        const res = await fetch(`${EVENTS_ENDPOINT}?scope=${scope}`, { headers });
        if (fetchId !== fetchIdRef.current) return;
        if (!res.ok) {
          setError("Could not load events.");
          setEvents([]);
          setHostedEvents([]);
          setRegisteredEvents([]);
          return;
        }
        const json = await res.json();
        if (fetchId !== fetchIdRef.current) return;
        const list = extractEvents(json);
        setEvents(list);
        setHostedEvents([]);
        setRegisteredEvents([]);
      } catch (e) {
        if (fetchId === fetchIdRef.current) {
          setError("Could not load events.");
          setEvents([]);
          setHostedEvents([]);
          setRegisteredEvents([]);
        }
      } finally {
        if (fetchId === fetchIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [scope],
  );

  useFocusEffect(
    useCallback(() => {
      loadEvents(true);
    }, [loadEvents]),
  );

  useTabRefresh("Events", () => {
    setTab("view");
    loadEvents();
  });

  const onRefresh = () => {
    setRefreshing(true);
    loadEvents(true);
  };

  // ── create form ────────────────────────────────────────────────────────────

  const setField = (field, value) =>
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      // Only legal end times are allowed: re-check whenever either side changes.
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
      const combined = combineDateTime(selected, curTime || defaultTime);
      setField(field, combined);
      setActivePicker({ field, mode: "time" }); // open time picker next
      return;
    }
    const baseDate = curDate || new Date();
    const combined = combineDateTime(baseDate, selected);
    setField(field, combined);
    setActivePicker(null);
  };

  const getPickerValue = () => {
    const { date, time } = parseDateTime(form[activePicker.field]);
    const d = date || new Date();
    const t = time || new Date(2000, 0, 1, 9, 0);
    if (activePicker.mode === "date") return d;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), t.getHours(), t.getMinutes());
  };

  // End can't be picked before the start date; start can't be in the past.
  const getMinimumDate = () => {
    if (activePicker.field === "end") {
      const { date } = parseDateTime(form.start);
      return date || undefined;
    }
    return new Date();
  };

  const validate = () => {
    if (!form.title.trim()) return "Please enter an event title.";
    const { date: startDate, time: startTime } = parseDateTime(form.start);
    if (!startDate) return "Please choose a start date and time.";
    const startDt = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate(), startTime.getHours(), startTime.getMinutes());
    if (!isStartDateValid(startDt)) return "Start date and time must be in the future.";
    if (form.end) {
      const { date: endDate, time: endTime } = parseDateTime(form.end);
      if (!endDate) return "Please enter a valid end date and time.";
      const endDt = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), endTime.getHours(), endTime.getMinutes());
      if (!isEndDateValid(endDt, form.start)) return "End date and time must be after the start.";
    }
    return null;
  };

  const pickEventImage = async () => {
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
        const ext = type.split("/")[1] || "jpg";
        setField("image", { uri: asset.uri, file: new File([blob], `event.${ext}`, { type }) });
      } else {
        if (await rejectNativeImageAsset(asset)) return;
        const type = asset.mimeType || "image/jpeg";
        setField("image", { uri: asset.uri, type, name: `event.${type.split("/")[1] || "jpg"}` });
      }
    } catch (e) {
      Alert.alert("Error", "Failed to pick image.");
    }
  };

  // Fill the form from a public Luma, Meetup, Eventbrite, or Google Calendar link. Nothing is saved until Create.
  const handleLumaImport = async (source = "luma") => {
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
      let data;
      if (source === "meetup") {
        data = await importMeetupEvent(lumaUrl.trim());
      } else if (source === "eventbrite") {
        data = await importEventbriteEvent(lumaUrl.trim());
      } else if (source === "google") {
        data = await importGoogleEvent(lumaUrl.trim());
      } else {
        const res = await fetch(EVENTS_LUMA_IMPORT_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ luma_url: lumaUrl.trim() }),
        });
        data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.message || "Could not import from Luma.");
      }
      const start = importTimeToLocalStored(data.start) || utcIsoToLocalStored(data.start);
      const end = importTimeToLocalStored(data.end) || utcIsoToLocalStored(data.end);
      setForm((prev) => ({
        ...prev,
        title: data.title || "",
        description: data.description || "",
        location: data.location || "",
        start,
        end,
        image: data.image_source ? { uri: data.image_source, remote: true } : null, // the server downloads it on Create
        externalUrl: source === "google" ? "" : data.source_url || "",
        registerExternal: source !== "google",
      }));
      setLumaMessage(`Filled in from ${name}. Check the details, then press Create Event.`);
    } catch (e) {
      setLumaMessage(e?.message || `Could not import from ${name}.`);
    } finally {
      setLumaLoading(null);
    }
  };

  const buildCreateBody = () => {
    const fields = {
      event_title: form.title.trim(),
      event_description: form.description.trim(),
      event_location: form.location.trim(),
      event_start: localStoredToUtcIso(form.start),
      event_end: localStoredToUtcIso(form.end),
      event_visibility: form.visibility,
      event_external_url: form.externalUrl || "",
      event_register_external: form.registerExternal === false ? 0 : 1,
    };
    if (!form.image || form.image.remote) {
      const source = form.image?.remote ? { event_image_source: form.image.uri } : {};
      return { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...fields, ...source, event_end: fields.event_end || null }) };
    }
    // Multipart: let fetch set the boundary, so no Content-Type header.
    const data = new FormData();
    Object.entries(fields).forEach(([k, v]) => data.append(k, v));
    data.append("event_image", form.image.file || { uri: form.image.uri, type: form.image.type, name: form.image.name });
    return { body: data };
  };

  const handleCreate = async () => {
    const problem = validate();
    if (problem) {
      Alert.alert("Check your event", problem);
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(EVENTS_ENDPOINT, {
        method: "POST",
        ...buildCreateBody(),
      });
      if (!res.ok) {
        Alert.alert("Error", "Could not create the event. Please try again.");
        return;
      }
      const created = await res.json().catch(() => ({}));
      setForm(EMPTY_FORM);
      setLumaUrl("");
      setLumaMessage("");
      setScope("mine");
      setTab("view");
      Alert.alert("Event created", created?.message && created.message !== "Event created" ? created.message : "Your event has been created.");
    } catch (e) {
      Alert.alert("Error", "Could not create the event. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDelete = (event) => {
    const run = async () => {
      try {
        const res = await fetch(`${EVENTS_ENDPOINT}/${encodeURIComponent(event.event_uid)}`, { method: "DELETE" });
        if (!res.ok) {
          Alert.alert("Error", "Could not delete the event.");
          return;
        }
        const uid = event.event_uid;
        setEvents((prev) => prev.filter((e) => e.event_uid !== uid));
        setHostedEvents((prev) => prev.filter((e) => e.event_uid !== uid));
        setRegisteredEvents((prev) => prev.filter((e) => e.event_uid !== uid));
      } catch (e) {
        Alert.alert("Error", "Could not delete the event.");
      }
    };
    if (Platform.OS === "web") {
      if (window.confirm("Delete this event?")) run();
      return;
    }
    Alert.alert("Delete event", "This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: run },
    ]);
  };

  // ── registration ───────────────────────────────────────────────────────────

  const patchEvent = (uid, patch) => {
    const apply = (list) => list.map((ev) => (ev.event_uid === uid ? { ...ev, ...patch } : ev));
    setHostedEvents((prev) => apply(prev));
    setRegisteredEvents((prev) => {
      const next = apply(prev);
      // Drop from Registered when the user cancels or is no longer confirmed/waitlisted.
      return next.filter((ev) => (ev.event_uid === uid ? isRegisteredForEvent(ev) : true));
    });
    setEvents((prev) => {
      const next = apply(prev);
      if (scope !== "mine") return next;
      return next.filter((ev) => {
        if (ev.event_uid !== uid) return true;
        const isHost = myUid && String(ev.event_host_uid || "") === myUid;
        return isHost || isRegisteredForEvent(ev);
      });
    });
  };

  const loadAttendees = async (uid) => {
    setAttendees((prev) => ({ ...prev, [uid]: { ...prev[uid], loading: !prev[uid]?.list, error: null } }));
    try {
      const res = await fetch(`${EVENTS_ENDPOINT}/${encodeURIComponent(uid)}/attendees`, { headers: { "Cache-Control": "no-cache", Pragma: "no-cache" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const list = Array.isArray(json?.result) ? json.result : [];
      setAttendees((prev) => ({ ...prev, [uid]: { loading: false, error: null, list } }));
    } catch (e) {
      setAttendees((prev) => ({ ...prev, [uid]: { loading: false, error: "Could not load attendees.", list: prev[uid]?.list || [] } }));
    }
  };

  const isHostOf = (uid) => {
    const ev = events.find((e) => e.event_uid === uid);
    return !!ev && !!myUid && String(ev.event_host_uid || "") === myUid;
  };

  const toggleExpanded = (uid) => {
    const opening = expandedUid !== uid;
    setExpandedUid(opening ? uid : null);
    if (opening && isHostOf(uid)) loadAttendees(uid);
  };

  /** One-click register / unregister. The server decides between a seat and a waitlist place, so no optimistic update. */
  const toggleRegister = async (event) => {
    if (registeringUid) return;
    const uid = event.event_uid;
    const act = registrationAction(event);
    if (act.external) {
      openExternalRegistration(event); // imported from Luma / Meetup: guests register there
      return;
    }
    const cancels = act.cancels;
    if (!cancels && eventGroups(event).length) {
      // The event has groups (Recruiter / Attendee ...): register on its page, where the guest picks one.
      navigation.navigate("EventDetail", { event_uid: uid, event });
      return;
    }
    setRegisteringUid(uid);
    try {
      const res = await fetch(`${EVENTS_ENDPOINT}/${encodeURIComponent(uid)}/register`, { method: cancels ? "DELETE" : "POST" });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const error = new Error(`HTTP ${res.status}`);
        error.status = res.status;
        throw error;
      }
      const summary = json?.result;
      if (summary && typeof summary === "object" && !Array.isArray(summary)) patchEvent(uid, summary);
      if (expandedUid === uid && isHostOf(uid)) loadAttendees(uid);
    } catch (e) {
      Alert.alert("Error", registrationErrorMessage(e, cancels));
    } finally {
      setRegisteringUid(null);
    }
  };

  const openProfile = (profileUid) => {
    if (!profileUid) return;
    if (profileUid === myUid) navigation.navigate({ name: "Profile", params: {}, merge: false });
    else navigation.navigate("Profile", { profile_uid: profileUid, returnTo: "Events" });
  };

  // ── render helpers ─────────────────────────────────────────────────────────

  const placeholderColor = darkMode ? "#888" : "#999";

  const renderDateTimeField = (field, label) => {
    const { date, time } = parseDateTime(form[field]);
    return (
      <View style={styles.fieldBlock}>
        <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>{label}</Text>
        <View style={formStyles.inlineControls}>
          {DateTimePicker ? (
            <>
              <TouchableOpacity style={[formStyles.dateTimeButton, darkMode && formStyles.darkDateTimeButton]} onPress={() => setActivePicker({ field, mode: "date" })}>
                <Text style={[formStyles.dateTimeButtonText, darkMode && formStyles.darkDateTimeButtonText]}>{date ? formatDateCompactForDisplay(date) : "Date"}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[formStyles.dateTimeButton, darkMode && formStyles.darkDateTimeButton]}
                onPress={() => setActivePicker({ field, mode: date ? "time" : "date" })}
              >
                <Text style={[formStyles.dateTimeButtonText, darkMode && formStyles.darkDateTimeButtonText]}>{time ? formatTimeForDisplay(time) : "Time"}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <WebScheduleDateTimeInputs
              value={form[field]}
              formStyles={formStyles}
              darkMode={darkMode}
              min={field === "end" ? form.start : undefined}
              onChange={(stored) => setField(field, stored)}
            />
          )}
          {form[field] ? (
            <TouchableOpacity onPress={() => setField(field, "")} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={styles.clearBtn}>
              <Ionicons name='close-circle' size={20} color={darkMode ? "#aaa" : "#999"} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    );
  };

  const renderCreateForm = () => (
    <View style={[styles.card, darkMode && styles.darkCard]}>
      <Text style={[styles.cardTitle, darkMode && styles.darkText]}>Create an Event</Text>

      <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Import (optional)</Text>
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
      <View style={[styles.lumaRow, { flexDirection: "row", flexWrap: "wrap", gap: 8 }]}>
        {[
          ["luma", "Import from Luma", "download-outline"],
          ["meetup", "Import from Meetup", "download-outline"],
          ["eventbrite", "Import from Eventbrite", "ticket-outline"],
          ["google", "Import from Google", "logo-google"],
        ].map(([source, label, icon]) => (
          <TouchableOpacity key={source} style={[styles.imagePickBtn, darkMode && styles.darkChip, !!lumaLoading && styles.primaryBtnDisabled]} onPress={() => handleLumaImport(source)} disabled={!!lumaLoading} activeOpacity={0.8}>
            {lumaLoading === source ? <ActivityIndicator size='small' color={darkMode ? "#ddd" : "#333"} /> : <Ionicons name={icon} size={18} color={darkMode ? "#ddd" : "#333"} />}
            <Text style={[styles.chipText, darkMode && styles.darkText]}>{lumaLoading === source ? "Importing…" : label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {lumaMessage ? <Text style={[styles.metaText, darkMode && styles.darkMeta, styles.lumaMessage]}>{lumaMessage}</Text> : null}
      {form.externalUrl ? (
        <Text style={[styles.metaText, darkMode && styles.darkMeta, styles.lumaMessage]}>
          {form.registerExternal === false
            ? "Guests will register here on SmartLinks360.\n"
            : `Guests will register on ${siteOfUrl(form.externalUrl) || "Luma"} (the Register button opens that page).\n`}
          <Text style={{ color: ACCENT, fontWeight: "600" }} onPress={() => setField("registerExternal", form.registerExternal === false)}>
            {form.registerExternal === false ? `Register on ${siteOfUrl(form.externalUrl) || "Luma"} instead` : "Register here instead"}
          </Text>
        </Text>
      ) : null}

      <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Event Title *</Text>
      <TextInput
        style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput, !form.title.trim() && formStyles.fieldInputError]}
        placeholder='Event Title *'
        placeholderTextColor={placeholderColor}
        value={form.title}
        onChangeText={(t) => setField("title", t)}
      />

      <View style={styles.fieldBlock}>
        <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Description</Text>
        <AutoGrowTextInput
          style={[formStyles.fieldInput, formStyles.descriptionInput, darkMode && formStyles.darkFieldInput]}
          placeholder="What's this event about?"
          placeholderTextColor={placeholderColor}
          value={form.description}
          onChangeText={(t) => setField("description", t)}
        />
      </View>

      {renderDateTimeField("start", "Start Date/Time *")}
      {renderDateTimeField("end", "End Date/Time")}

      <View style={styles.fieldBlock}>
        <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Location</Text>
        <TextInput
          style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
          placeholder='Address, venue or online link'
          placeholderTextColor={placeholderColor}
          value={form.location}
          onChangeText={(t) => setField("location", t)}
        />
      </View>

      <View style={styles.fieldBlock}>
        <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Event Image (optional)</Text>
        {form.image ? (
          <View>
            <Image source={{ uri: form.image.uri }} style={styles.imagePreview} resizeMode='cover' />
            <TouchableOpacity style={styles.imageRemoveBtn} onPress={() => setField("image", null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name='close-circle' size={26} color='#fff' />
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity style={[styles.imagePickBtn, darkMode && styles.darkChip]} onPress={pickEventImage} activeOpacity={0.8}>
            <Ionicons name='image-outline' size={18} color={darkMode ? "#ddd" : "#333"} />
            <Text style={[styles.chipText, darkMode && styles.darkText]}>Add an image</Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.fieldBlock}>
        <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Who can see this event?</Text>
        <View style={styles.chipRow}>
          {VISIBILITY_OPTIONS.map((opt) => {
            const selected = form.visibility === opt.key;
            return (
              <TouchableOpacity key={opt.key} style={[styles.chip, darkMode && styles.darkChip, selected && styles.chipSelected]} onPress={() => setField("visibility", opt.key)}>
                <Ionicons name={opt.icon} size={16} color={selected ? "#fff" : darkMode ? "#ddd" : "#333"} />
                <Text style={[styles.chipText, darkMode && styles.darkText, selected && styles.chipTextSelected]}>{opt.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <TouchableOpacity style={[styles.primaryBtn, submitting && styles.primaryBtnDisabled]} onPress={handleCreate} disabled={submitting} activeOpacity={0.8}>
        {submitting ? <ActivityIndicator color='#fff' /> : <Text style={styles.primaryBtnText}>Create Event</Text>}
      </TouchableOpacity>
    </View>
  );

  const renderRegistrationRow = (event) => {
    const total = Number(event.event_attendee_count) || 0;
    const l1 = Number(event.event_level1_count) || 0;
    const l2 = Number(event.event_level2_count) || 0;
    const action = registrationAction(event);
    const over = isEventOver(event);
    const busy = registeringUid === event.event_uid;
    return (
      <View style={styles.registerRow}>
        <View style={styles.summaryBlock}>
          <View style={styles.metaRow}>
            <Ionicons name='people-outline' size={16} color={ACCENT} />
            <Text style={[styles.metaText, darkMode && styles.darkMeta]}>{total === 0 && event.event_capacity == null ? "No one registered yet" : goingLabel(event)}</Text>
          </View>
          {l1 > 0 || l2 > 0 ? (
            <View style={styles.levelRow}>
              {l1 > 0 ? (
                <View style={[styles.levelPill, darkMode && styles.darkLevelPill]}>
                  <Text style={[styles.levelPillText, darkMode && styles.darkText]}>{l1} Level 1</Text>
                </View>
              ) : null}
              {l2 > 0 ? (
                <View style={[styles.levelPill, darkMode && styles.darkLevelPill]}>
                  <Text style={[styles.levelPillText, darkMode && styles.darkText]}>{l2} Level 2</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
        {over ? (
          <Text style={[styles.endedText, darkMode && styles.darkMeta]}>Ended</Text>
        ) : (
          <TouchableOpacity
            style={[styles.registerBtn, !action.filled && styles.registerBtnOn, (busy || action.disabled) && styles.primaryBtnDisabled]}
            onPress={() => toggleRegister(event)}
            disabled={busy || action.disabled}
            activeOpacity={0.8}
          >
            <Ionicons name={action.icon} size={18} color={action.filled ? "#fff" : ACCENT} />
            <Text style={[styles.registerBtnText, !action.filled && styles.registerBtnTextOn]}>{action.label}</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const renderAttendees = (event) => {
    const state = attendees[event.event_uid];
    return (
      <View style={styles.attendeesBlock}>
        <Text style={[styles.attendeesTitle, darkMode && styles.darkText]}>Who's going</Text>
        {Number(event.event_waitlist_count) > 0 ? (
          <TouchableOpacity onPress={() => navigation.navigate("EventDetail", { event_uid: event.event_uid, event })} activeOpacity={0.7}>
            <Text style={[styles.metaText, { color: ACCENT, fontWeight: "600" }]}>{`${event.event_waitlist_count} waiting for your approval. Tap to manage`}</Text>
          </TouchableOpacity>
        ) : null}
        {state?.loading ? (
          <ActivityIndicator color={ACCENT} style={{ alignSelf: "flex-start" }} />
        ) : state?.error && !(state.list || []).length ? (
          <Text style={[styles.metaText, darkMode && styles.darkMeta]}>{state.error}</Text>
        ) : !(state?.list || []).filter((a) => a.registration_status === "confirmed").length ? (
          <Text style={[styles.metaText, darkMode && styles.darkMeta]}>No one has registered yet.</Text>
        ) : (
          state.list
            .filter((a) => a.registration_status === "confirmed")
            .map((a) => {
            const name = [a.first_name, a.last_name].filter(Boolean).join(" ") || "Unknown";
            const deg = Number(a.connection_degree);
            const isMe = a.profile_uid === myUid;
            return (
              <TouchableOpacity key={a.profile_uid} style={styles.attendeeRow} onPress={() => openProfile(a.profile_uid)} activeOpacity={0.7}>
                {a.image ? (
                  <Image source={{ uri: a.image }} style={styles.avatar} />
                ) : (
                  <View style={[styles.avatar, styles.avatarFallback]}>
                    <Text style={styles.avatarText}>{getInitials(a.first_name, a.last_name)}</Text>
                  </View>
                )}
                <Text style={[styles.attendeeName, darkMode && styles.darkText]} numberOfLines={1}>
                  {name}
                  {isMe ? " (you)" : ""}
                </Text>
                {deg === 1 || deg === 2 ? (
                  <View style={[styles.levelPill, darkMode && styles.darkLevelPill]}>
                    <Text style={[styles.levelPillText, darkMode && styles.darkText]}>Level {deg}</Text>
                  </View>
                ) : null}
              </TouchableOpacity>
            );
          })
        )}
      </View>
    );
  };

  const renderEventCard = (event) => {
    const expanded = expandedUid === event.event_uid;
    const isMine = myUid && String(event.event_host_uid || "") === myUid;
    const hostName = [event.host_first_name, event.host_last_name].filter(Boolean).join(" ");
    const past = isEventOver(event);
    const iconColor = past ? (darkMode ? "#888" : "#9a9a9a") : ACCENT;
    const titleStyle = past ? styles.pastEventTitle : null;
    const metaStyle = past ? styles.pastEventMeta : null;
    return (
      <TouchableOpacity
        key={event.event_uid}
        activeOpacity={0.85}
        onPress={() => toggleExpanded(event.event_uid)}
        style={[styles.card, darkMode && styles.darkCard, past && styles.pastCard, past && darkMode && styles.darkPastCard]}
      >
        <View style={styles.eventHeaderRow}>
          {event.event_image ? (
            <Image source={{ uri: event.event_image }} style={[styles.thumb, past && styles.pastThumb]} resizeMode='cover' />
          ) : (
            <View style={[styles.thumb, styles.thumbPlaceholder, darkMode && styles.darkThumbPlaceholder]}>
              <Ionicons name='calendar-outline' size={28} color={past ? (darkMode ? "#888" : "#9a9a9a") : darkMode ? "#ffffff" : "#222222"} />
            </View>
          )}
          <Text style={[styles.eventTitle, darkMode && styles.darkText, titleStyle]} numberOfLines={expanded ? undefined : 2}>
            {event.event_title}
          </Text>
          <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={20} color={past ? (darkMode ? "#777" : "#aaa") : darkMode ? "#aaa" : "#666"} />
        </View>

        <View style={styles.metaRow}>
          <Ionicons name='calendar-outline' size={16} color={iconColor} />
          <Text style={[styles.metaText, darkMode && styles.darkMeta, metaStyle]}>
            {formatDateTimeCompactForDisplay(event.event_start)}
            {event.event_end ? ` – ${formatDateTimeCompactForDisplay(event.event_end)}` : ""}
          </Text>
        </View>
        {event.event_location ? (
          <View style={styles.metaRow}>
            <Ionicons name='location-outline' size={16} color={iconColor} />
            <Text style={[styles.metaText, darkMode && styles.darkMeta, metaStyle]} numberOfLines={expanded ? undefined : 1}>
              {event.event_location}
            </Text>
          </View>
        ) : null}

        {renderRegistrationRow(event)}

        {expanded ? (
          <View style={styles.expandedBlock}>
            {hostName ? (
              <View style={styles.metaRow}>
                <Ionicons name='person-outline' size={16} color={iconColor} />
                <Text style={[styles.metaText, darkMode && styles.darkMeta, metaStyle]}>Hosted by {hostName}</Text>
              </View>
            ) : null}
            {event.event_description ? <Text style={[styles.descriptionText, darkMode && styles.darkMeta]}>{event.event_description}</Text> : null}
            {isMine ? renderAttendees(event) : null}
            {isMine ? (
              <TouchableOpacity style={styles.deleteBtn} onPress={() => confirmDelete(event)}>
                <Ionicons name='trash-outline' size={16} color='#D32F2F' />
                <Text style={styles.deleteBtnText}>Delete event</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
      </TouchableOpacity>
    );
  };

  const renderMineSection = (title, list, emptyText, spaced = false) => (
    <React.Fragment key={title}>
      <Text style={[styles.sectionLabel, darkMode && styles.darkMeta, spaced && styles.sectionLabelSpaced]}>{title}</Text>
      {list.length > 0 ? list.map(renderEventCard) : <Text style={[styles.sectionEmpty, darkMode && styles.darkMeta]}>{emptyText}</Text>}
    </React.Fragment>
  );

  const renderViewEvents = () => {
    const hosted = splitCurrentAndPast(hostedEvents);
    const registered = splitCurrentAndPast(registeredEvents);

    let body;
    if (loading) {
      body = <ActivityIndicator style={styles.stateBlock} color={ACCENT} />;
    } else if (error) {
      body = (
        <View style={styles.stateBlock}>
          <Text style={[styles.stateText, darkMode && styles.darkMeta]}>{error}</Text>
          <TouchableOpacity onPress={() => loadEvents()} style={styles.retryBtn}>
            <Text style={styles.retryText}>Try again</Text>
          </TouchableOpacity>
        </View>
      );
    } else if (scope === "mine") {
      body =
        events.length === 0 ? (
          <View style={styles.stateBlock}>
            <Ionicons name='calendar-outline' size={40} color={darkMode ? "#666" : "#bbb"} />
            <Text style={[styles.stateText, darkMode && styles.darkMeta]}>You haven't hosted or registered for any events yet.</Text>
            <TouchableOpacity onPress={() => setTab("create")} style={styles.retryBtn}>
              <Text style={styles.retryText}>Create an event</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {renderMineSection("Hosting", hosted.current, "No upcoming hosted events.")}
            {renderMineSection("Registered", registered.current, "No upcoming registered events.", true)}
            {renderMineSection("My Past Events", hosted.past, "No past hosted events.", true)}
            {renderMineSection("Past Event Registrations", registered.past, "No past registrations.", true)}
          </>
        );
    } else if (events.length === 0) {
      body = (
        <View style={styles.stateBlock}>
          <Ionicons name='calendar-outline' size={40} color={darkMode ? "#666" : "#bbb"} />
          <Text style={[styles.stateText, darkMode && styles.darkMeta]}>No upcoming events.</Text>
          <TouchableOpacity onPress={() => setTab("create")} style={styles.retryBtn}>
            <Text style={styles.retryText}>Create an event</Text>
          </TouchableOpacity>
        </View>
      );
    } else {
      body = events.map(renderEventCard);
    }

    return (
      <>
        <View style={styles.chipRow}>
          {VIEW_SCOPES.map((s) => {
            const selected = scope === s.key;
            return (
              <TouchableOpacity key={s.key} style={[styles.chip, darkMode && styles.darkChip, selected && styles.chipSelected]} onPress={() => setScope(s.key)}>
                <Text style={[styles.chipText, darkMode && styles.darkText, selected && styles.chipTextSelected]}>{s.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        {body}
      </>
    );
  };

  return (
    <SafeAreaView style={[styles.safeArea, darkMode && styles.darkSafeArea]} edges={["top", "left", "right"]}>
      <SmartLinksBrandHeader screen='events' pageTitle='Events' />

      <View style={styles.segmentRow}>
        {[
          { key: "view", label: "View Events", icon: "calendar-outline" },
          { key: "create", label: "Create Event", icon: "add-circle-outline" },
        ].map((t) => {
          const selected = tab === t.key;
          return (
            <TouchableOpacity key={t.key} style={[styles.segment, darkMode && styles.darkSegment, selected && styles.segmentSelected]} onPress={() => setTab(t.key)} activeOpacity={0.8}>
              <Ionicons name={t.icon} size={18} color={selected ? "#fff" : darkMode ? "#ddd" : "#333"} />
              <Text style={[styles.segmentText, darkMode && styles.darkText, selected && styles.segmentTextSelected]}>{t.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          contentContainerStyle={styles.page}
          keyboardShouldPersistTaps='handled'
          refreshControl={tab === "view" ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={ACCENT} /> : undefined}
        >
          {tab === "view" ? renderViewEvents() : renderCreateForm()}
          <View style={styles.bottomBuffer} />
        </ScrollView>
      </KeyboardAvoidingView>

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

const BORDER = "#2a2a2a";

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#fff" },
  darkSafeArea: { backgroundColor: "#1a1a1a" },

  page: { paddingHorizontal: 16, paddingTop: 6, alignItems: "center" },

  segmentRow: { flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
  segment: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: BORDER,
    backgroundColor: "#fff",
  },
  darkSegment: { backgroundColor: "#2a2a2a", borderColor: "#444" },
  segmentSelected: { backgroundColor: ACCENT, borderColor: ACCENT },
  segmentText: { fontSize: 14, fontWeight: "700", color: "#111" },
  segmentTextSelected: { color: "#fff" },

  card: {
    width: "100%",
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 22,
    padding: 14,
    marginBottom: 12,
  },
  darkCard: { backgroundColor: "#2a2a2a", borderColor: "#444" },
  pastCard: { backgroundColor: "#f0f0f0", borderColor: "#cfcfcf" },
  darkPastCard: { backgroundColor: "#242424", borderColor: "#3a3a3a" },
  pastThumb: { opacity: 0.45 },
  pastEventTitle: { color: "#8a8a8a" },
  pastEventMeta: { color: "#9a9a9a" },
  cardTitle: { fontSize: 16, fontWeight: "700", color: "#111", marginBottom: 10 },
  darkText: { color: "#fff" },
  darkMeta: { color: "#ccc" },

  fieldBlock: { marginTop: 10 },
  descriptionBox: { height: DESCRIPTION_HEIGHT, minHeight: 60, ...Platform.select({ web: { resize: "vertical", maxHeight: "none" } }) },
  lumaRow: { marginTop: 8 },
  lumaMessage: { marginTop: 6, marginBottom: 4 },
  clearBtn: { marginLeft: 6, alignSelf: "center" },

  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, width: "100%", marginBottom: 10 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#bbb",
    backgroundColor: "#fff",
  },
  darkChip: { backgroundColor: "#2a2a2a", borderColor: "#555" },
  chipSelected: { backgroundColor: ACCENT, borderColor: ACCENT },
  chipText: { fontSize: 14, color: "#222", fontWeight: "600" },
  chipTextSelected: { color: "#fff" },

  sectionLabel: {
    width: "100%",
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: "#666",
    marginBottom: 8,
    marginTop: 4,
  },
  sectionLabelSpaced: { marginTop: 16 },
  sectionEmpty: { width: "100%", fontSize: 14, color: "#777", fontStyle: "italic", marginBottom: 8 },

  primaryBtn: { marginTop: 18, backgroundColor: ACCENT, borderRadius: 24, paddingVertical: 13, alignItems: "center" },
  primaryBtnDisabled: { opacity: 0.6 },
  primaryBtnText: { color: "#fff", fontSize: 16, fontWeight: "700" },

  eventHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 },
  eventTitle: { flex: 1, fontSize: 17, fontWeight: "700", color: "#111" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 },
  metaText: { flex: 1, fontSize: 14, color: "#333" },
  expandedBlock: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#ddd" },
  descriptionText: { marginTop: 8, fontSize: 15, lineHeight: 21, color: "#333" },
  registerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 10 },
  summaryBlock: { flex: 1 },
  levelRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
  levelPill: { paddingVertical: 3, paddingHorizontal: 10, borderRadius: 12, backgroundColor: "#f1f1f1", borderWidth: 1, borderColor: "#d8d8d8" },
  darkLevelPill: { backgroundColor: "#3a3a3a", borderColor: "#555" },
  levelPillText: { fontSize: 12, fontWeight: "600", color: "#222" },
  registerBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 20, backgroundColor: ACCENT, borderWidth: 1, borderColor: ACCENT },
  registerBtnOn: { backgroundColor: "transparent" },
  registerBtnText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  registerBtnTextOn: { color: ACCENT },
  endedText: { fontSize: 14, fontWeight: "600", color: "#777" },
  attendeesBlock: { marginTop: 14 },
  attendeesTitle: { fontSize: 15, fontWeight: "700", color: "#111", marginBottom: 6 },
  attendeeRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 },
  avatar: { width: 34, height: 34, borderRadius: 17 },
  avatarFallback: { backgroundColor: ACCENT, alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  attendeeName: { flex: 1, fontSize: 15, color: "#111" },
  deleteBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", marginTop: 12 },
  deleteBtnText: { color: "#D32F2F", fontWeight: "600", fontSize: 14 },

  thumb: { width: 56, height: 56, borderRadius: 28 },
  thumbPlaceholder: { backgroundColor: "#f1f1f1", alignItems: "center", justifyContent: "center" },
  darkThumbPlaceholder: { backgroundColor: "#3a3a3a" },
  imagePickBtn: { flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", paddingVertical: 9, paddingHorizontal: 16, borderRadius: 18, borderWidth: 1, borderColor: "#bbb", backgroundColor: "#fff" },
  imagePreview: { width: 80, height: 80, borderRadius: 40 },
  imageRemoveBtn: { position: "absolute", top: -4, left: 60, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 13 },

  stateBlock: { alignItems: "center", marginTop: 40, gap: 10 },
  stateText: { fontSize: 15, color: "#555", textAlign: "center" },
  retryBtn: { paddingVertical: 8, paddingHorizontal: 18, borderRadius: 18, borderWidth: 1, borderColor: ACCENT },
  retryText: { color: ACCENT, fontWeight: "700" },

  bottomBuffer: { height: 110 },
});
