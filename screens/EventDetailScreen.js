/**
 * One event, opened from the Feed (like OfferingDetail / WishDetail for posts): image, title, host,
 * when and where, description, who's going, and Register (or Join waitlist / Event full, depending on the
 * event's limit and approval mode). For the host the page doubles as the admin page: registration settings,
 * the guest list with Confirmed / Waitlist / Declined tabs (approve, decline, remove), Edit event, Download list (CSV),
 * Name tags (PDF) and Delete. When the event has groups (Recruiter / Attendee ...), guests pick theirs when they
 * register and the host can move anyone to another group.
 * A guest who has checked in sees "People to meet" (EventMatchesCard): their 3 best matches among the guests who are here.
 * The host sees the "Introductions map" (EventMatchGraph): everyone's 3 recommendations as a graph with arrows.
 *
 * route.params: { event_uid, event? }  event = the Feed's copy, shown at once while a fresh copy loads.
 * Data: the Events API (events.py) through utils/feedEvents.
 */
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Image, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "@react-navigation/native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import BottomNavBar from "../components/BottomNavBar";
import MicroCard from "../components/MicroCard";
import ProfileVisitorActions from "../components/ProfileVisitorActions";
import ExperienceOverviewCard from "../components/ExperienceOverviewCard";
import { SL } from "../config/smartLinksTheme";
import { isEventSaved, setEventSaved } from "../utils/savedEvents";
import NameTagDialog from "../components/NameTagDialog";
import EventCheckInModal from "../components/EventCheckInModal";
import CheckInScanModal from "../components/CheckInScanModal";
import EventMatchesCard from "../components/EventMatchesCard";
import EventMatchGraph from "../components/EventMatchGraph";
import { useDarkMode } from "../contexts/DarkModeContext";
import { downloadAttendeesCsv, downloadNameTags, GROUP_COLORS } from "../utils/eventExports";
import {
  cachedEvent,
  deleteEvent,
  eventGroups,
  externalSite,
  openExternalRegistration,
  siteOfUrl,
  eventIsOver,
  eventWhen,
  fetchEvent,
  fetchEventAttendees,
  goingLabel,
  registrationAction,
  registrationErrorMessage,
  removeAttendee,
  setAttendeeGroup,
  setAttendeeStatus,
  setEventRegistration,
  updateEvent,
  checkInHere,
  checkInState,
} from "../utils/feedEvents";

const EVENT_COLOR = "#C2185B";

/** Yes/no question that works on the web (window.confirm) and on phones (Alert). */
function confirmAction(title, message, confirmLabel, onConfirm, destructive = false) {
  if (Platform.OS === "web") {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: confirmLabel, style: destructive ? "destructive" : "default", onPress: onConfirm },
  ]);
}

const notify = (title, message) => (Platform.OS === "web" ? window.alert(message) : Alert.alert(title, message));

const GUEST_TABS = [
  { key: "confirmed", label: "Confirmed" },
  { key: "waitlisted", label: "Waitlist" },
  { key: "declined", label: "Declined" },
];

function Avatar({ uri, first, last, size = 44 }) {
  const initials = `${(first || "").charAt(0)}${(last || "").charAt(0)}`.toUpperCase() || "?";
  return uri ? (
    <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} />
  ) : (
    <View style={[styles.avatarEmpty, { width: size, height: size, borderRadius: size / 2 }]}>
      <Text style={styles.avatarInitials}>{initials}</Text>
    </View>
  );
}

export default function EventDetailScreen({ route, navigation }) {
  const { darkMode } = useDarkMode();
  const passed = route.params?.event && typeof route.params.event === "object" ? route.params.event : null;
  const eventUid = route.params?.event_uid || passed?.event_uid;
  const [event, setEvent] = useState(passed || cachedEvent(eventUid));
  const [myUid, setMyUid] = useState("");
  const [loading, setLoading] = useState(!event);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [guests, setGuests] = useState(null); // host only: [{ profile_uid, first_name, last_name, image, connection_degree, registration_status, registered_at }]
  const [guestTab, setGuestTab] = useState("confirmed");
  const [guestBusy, setGuestBusy] = useState(null); // profile_uid being approved / declined / removed
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ capacity: "", approval: "auto", waitlist: true, external: true });
  const [savingSettings, setSavingSettings] = useState(false);
  const [chosenGroup, setChosenGroup] = useState(null); // guest: the group they'll register in
  const [groupPickerFor, setGroupPickerFor] = useState(null); // host: profile_uid whose group is being changed
  const [exporting, setExporting] = useState(null); // "csv" | "tags"
  const [tagDialog, setTagDialog] = useState(false); // host: the name tag options dialog is open
  const [checkInOpen, setCheckInOpen] = useState(false); // host: the check-in screen is open
  const [qrNote, setQrNote] = useState(null); // { ok, text } after opening a check-in QR link
  const [scanOpen, setScanOpen] = useState(false); // guest: the check-in QR scanner is open
  const [sectionExpanded, setSectionExpanded] = useState(true);
  const [eventSaved, setEventSavedState] = useState(false);

  useEffect(() => {
    let cancelled = false;
    isEventSaved(eventUid).then((v) => !cancelled && setEventSavedState(v));
    return () => {
      cancelled = true;
    };
  }, [eventUid]);

  const isHost = !!event && !!myUid && String(event.event_host_uid || "") === myUid;

  const load = useCallback(async () => {
    if (!eventUid) {
      setGone(true);
      setLoading(false);
      return;
    }
    try {
      const me = String((await AsyncStorage.getItem("profile_uid")) || "").trim();
      setMyUid(me);
      const fresh = await fetchEvent(eventUid);
      if (!fresh) {
        setGone(true);
        return;
      }
      setEvent(fresh);
      if (me && String(fresh.event_host_uid || "") === me) setGuests(await fetchEventAttendees(eventUid).catch(() => []));
    } catch (e) {
      console.warn("EventDetail: couldn't load the event", e?.message || e);
    } finally {
      setLoading(false);
    }
  }, [eventUid]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const goBack = () => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate("Feed"));

  // Opened from the host's check-in QR (phone camera or link: /event/<uid>?checkin=<code>): check in once loaded.
  const qrCode = route.params?.checkin ? String(route.params.checkin) : "";
  const [qrTried, setQrTried] = useState(false);
  useEffect(() => {
    if (!qrCode || qrTried || !event || !myUid || loading) return;
    setQrTried(true);
    if (event.event_my_checked_in) {
      setQrNote({ ok: true, text: "You're already checked in." });
      return;
    }
    if (event.event_my_status !== "confirmed") {
      setQrNote({ ok: false, text: event.event_my_status === "waitlisted" ? "You're on the waitlist, so you can't check in yet. Talk to the host." : "Register for this event first, then scan the check-in QR again." });
      return;
    }
    (async () => {
      const res = await checkInHere(event.event_uid, { code: qrCode });
      setQrNote({ ok: res.ok, text: res.message });
      if (res.ok) setEvent((e) => ({ ...e, ...(res.summary || {}), event_my_checked_in: true }));
    })();
  }, [qrCode, qrTried, event, myUid, loading]);

  const openLink = (url) => {
    if (!url) return;
    if (Platform.OS === "web") window.open(url, "_blank", "noopener,noreferrer");
    else Linking.openURL(url).catch(() => {});
  };

  const toggleRegister = async () => {
    if (!event || busy) return;
    const action = registrationAction(event);
    if (action.disabled) return;
    if (action.external) {
      openExternalRegistration(event); // imported from Luma / Meetup: guests register there
      return;
    }
    setBusy(true);
    // No optimistic update: the server decides between a seat and a waitlist place.
    try {
      const groups = eventGroups(event);
      const group = !action.cancels && groups.length ? chosenGroup || groups[0] : undefined;
      const summary = await setEventRegistration(event.event_uid, !action.cancels, group);
      if (summary) setEvent((e) => ({ ...e, ...summary }));
      if (!action.cancels && summary?.event_my_status === "waitlisted") notify("Waitlisted", "You're on the waitlist. The host will let you know if you're approved.");
    } catch (e) {
      if (e?.status === 409 || e?.status === 403) load(); // the event filled up (or the host declined you) since this page loaded
      notify("Error", registrationErrorMessage(e, action.cancels));
    } finally {
      setBusy(false);
    }
  };

  // Guest already registered: switch to another group (registering again with a group only changes the group).
  const switchMyGroup = async (group) => {
    if (busy || group === event.event_my_group) return;
    setBusy(true);
    try {
      const summary = await setEventRegistration(event.event_uid, true, group);
      if (summary) setEvent((e) => ({ ...e, ...summary }));
    } catch (e) {
      notify("Error", e?.message || "Could not change your group.");
    } finally {
      setBusy(false);
    }
  };

  // Host: put one guest in another group.
  const changeGuestGroup = async (guest, group) => {
    setGroupPickerFor(null);
    if (guestBusy || group === guest.registration_group) return;
    setGuestBusy(guest.profile_uid);
    try {
      await setAttendeeGroup(event.event_uid, guest.profile_uid, group);
      setGuests((list) => (list || []).map((g) => (g.profile_uid === guest.profile_uid ? { ...g, registration_group: group } : g)));
    } catch (e) {
      notify("Error", e?.message || "Could not change the group.");
    } finally {
      setGuestBusy(null);
    }
  };

  // Host: guest list as a CSV file, and name tags as a PDF.
  const exportList = async () => {
    if (exporting) return;
    setExporting("csv");
    try {
      const list = guests || (await fetchEventAttendees(event.event_uid));
      if (!list.length) notify("No guests yet", "Nobody has registered for this event yet.");
      else await downloadAttendeesCsv(event, list);
    } catch (e) {
      notify("Error", e?.message || "Could not download the guest list.");
    } finally {
      setExporting(null);
    }
  };

  // Check-in: load the guest list if needed, then open the door screen.
  const openCheckIn = async () => {
    if (!guests) {
      try {
        setGuests(await fetchEventAttendees(event.event_uid));
      } catch (e) {
        notify("Error", e?.message || "Could not load the guest list.");
        return;
      }
    }
    setCheckInOpen(true);
  };

  // Name tags: the button opens the options dialog; the dialog's Download PDF makes the file.
  const exportNameTags = async () => {
    if (exporting) return;
    if (!guests) {
      setExporting("tags");
      try {
        setGuests(await fetchEventAttendees(event.event_uid));
      } catch (e) {
        notify("Error", e?.message || "Could not load the guest list.");
        return;
      } finally {
        setExporting(null);
      }
    }
    setTagDialog(true);
  };

  const downloadTags = async (options) => {
    if (exporting) return;
    setExporting("tags");
    try {
      const made = await downloadNameTags(event, guests || [], options);
      if (!made) notify("Nothing to print", "No guests match these choices. Add blank tags or choose other groups.");
      else setTagDialog(false);
    } catch (e) {
      notify("Error", e?.message || "Could not make the name tags.");
    } finally {
      setExporting(null);
    }
  };

  // Host: approve / decline / move back to the waitlist / remove one guest, then refresh the counts.
  const changeGuest = async (guest, status) => {
    if (guestBusy) return;
    setGuestBusy(guest.profile_uid);
    try {
      const summary = status === "remove" ? await removeAttendee(event.event_uid, guest.profile_uid) : await setAttendeeStatus(event.event_uid, guest.profile_uid, status);
      if (summary) setEvent((e) => ({ ...e, ...summary }));
      setGuests((list) => (list || []).flatMap((g) => (g.profile_uid !== guest.profile_uid ? [g] : status === "remove" ? [] : [{ ...g, registration_status: status }])));
    } catch (e) {
      notify("Error", e?.message || "Could not update this registration.");
    } finally {
      setGuestBusy(null);
    }
  };

  const guestName = (g) => [g.first_name, g.last_name].filter(Boolean).join(" ") || "this person";

  const approveGuest = (guest) => {
    const cap = event.event_capacity == null ? null : Number(event.event_capacity);
    const confirmedNow = Number(event.event_attendee_count) || 0;
    if (cap != null && confirmedNow >= cap) {
      // Over-admitting is allowed, but never by accident.
      confirmAction("Event is full", `This event is limited to ${cap} ${cap === 1 ? "person" : "people"} and ${confirmedNow} ${confirmedNow === 1 ? "is" : "are"} already confirmed. Approve ${guestName(guest)} anyway? That puts you over the limit.`, "Approve anyway", () => changeGuest(guest, "confirmed"));
      return;
    }
    changeGuest(guest, "confirmed");
  };

  const declineGuest = (guest) => confirmAction("Decline registration", `Decline ${guestName(guest)}? They won't be able to register for this event again.`, "Decline", () => changeGuest(guest, "declined"), true);
  const removeGuest = (guest) => confirmAction("Remove guest", `Remove ${guestName(guest)} from this event? They can register again.`, "Remove", () => changeGuest(guest, "remove"), true);

  const startEditing = () => {
    setDraft({
      capacity: event.event_capacity == null ? "" : String(event.event_capacity),
      approval: event.event_approval_mode === "manual" ? "manual" : "auto",
      waitlist: Number(event.event_waitlist_enabled) !== 0,
      external: event.event_register_external == null || !!Number(event.event_register_external),
    });
    setEditing(true);
  };

  const saveSettings = async () => {
    const cap = draft.capacity.trim();
    if (cap && (!/^\d+$/.test(cap) || Number(cap) < 1)) {
      notify("Check the limit", "The attendee limit must be a whole number of at least 1, or empty for no limit.");
      return;
    }
    const save = async () => {
      setSavingSettings(true);
      try {
        const fields = { event_capacity: cap, event_approval_mode: draft.approval, event_waitlist_enabled: draft.waitlist ? 1 : 0 };
        const fresh = await updateEvent(event.event_uid, fields);
        if (fresh) setEvent((e) => ({ ...e, ...fresh }));
        setEditing(false);
      } catch (e) {
        notify("Error", e?.message || "Could not save the settings.");
      } finally {
        setSavingSettings(false);
      }
    };
    const confirmedNow = Number(event.event_attendee_count) || 0;
    if (cap && Number(cap) < confirmedNow) {
      confirmAction("Limit is below the guest count", `${confirmedNow} people are already confirmed. They keep their seats; the new limit only affects people who register from now on.`, "Save", save);
      return;
    }
    save();
  };

  const confirmDelete = () => {
    const run = async () => {
      try {
        await deleteEvent(event.event_uid);
        goBack();
      } catch {
        Alert.alert("Error", "Could not delete the event.");
      }
    };
    if (Platform.OS === "web") {
      if (window.confirm("Delete this event? This can't be undone.")) run();
      return;
    }
    Alert.alert("Delete event", "This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: run },
    ]);
  };

  const openProfile = (uid) => {
    if (!uid) return;
    if (uid === myUid) navigation.push("Profile", { fromConnection: true, returnTo: "EventDetail" });
    else navigation.push("Profile", { profile_uid: uid, fromConnection: true, returnTo: "EventDetail" });
  };

  const host = event ? [event.host_first_name, event.host_last_name].filter(Boolean).join(" ") || "SmartLinks360 member" : "";
  const going = Number(event?.event_attendee_count) || 0;
  const waiting = Number(event?.event_waitlist_count) || 0;
  const capacity = event?.event_capacity == null ? null : Number(event.event_capacity);
  const action = event ? registrationAction(event) : null;
  const l1 = Number(event?.event_level1_count) || 0;
  const l2 = Number(event?.event_level2_count) || 0;
  const over = event ? eventIsOver(event) : false;
  const groups = eventGroups(event);
  const groupColor = (g) => GROUP_COLORS[Math.max(0, groups.indexOf(g)) % GROUP_COLORS.length];
  const registeredHere = event?.event_my_status === "confirmed" || event?.event_my_status === "waitlisted";
  const myGroupChoice = registeredHere ? event.event_my_group : chosenGroup || groups[0];
  const site = externalSite(event); // where guests register right now ("" = here)
  const importedFrom = siteOfUrl(event?.event_external_url); // the event was imported from this site
  const showGroupPicker = !site && !isHost && !over && groups.length > 0 && event?.event_my_status !== "declined" && !(action?.disabled && !registeredHere);
  const pageBg = darkMode ? "#1a1a1a" : "#D6E6FA";
  const hostProfile = {
    firstName: event?.host_first_name || "",
    lastName: event?.host_last_name || "",
    profileImage: event?.host_image || "",
    imageIsPublic: !!event?.host_image,
  };
  const whereText = event?.event_location || (event?.event_is_online ? "Online" : "");
  const visibilityText = event?.event_visibility === "connections" ? "Connections only" : "Public";

  return (
    <View style={[styles.page, { backgroundColor: pageBg }]}>
      <SmartLinksBrandHeader screen='events' pageTitle='Event' onBackPress={goBack} />
      <SafeAreaView style={[styles.safe, { backgroundColor: pageBg }]} edges={["left", "right", "bottom"]}>

      {loading && !event ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={EVENT_COLOR} />
      ) : gone || !event ? (
        <View style={styles.center}>
          <Ionicons name='calendar-outline' size={40} color='#bbb' />
          <Text style={[styles.muted, { marginTop: 8 }]}>This event isn't available any more.</Text>
        </View>
      ) : (
        <ScrollView style={{ flex: 1, backgroundColor: pageBg }} contentContainerStyle={[styles.content, { backgroundColor: pageBg, flexGrow: 1 }]}>
          {!!qrNote && (
            <View style={[styles.qrNote, { backgroundColor: qrNote.ok ? "#2E7D32" : EVENT_COLOR }]}>
              <Ionicons name={qrNote.ok ? "checkmark-circle" : "information-circle"} size={22} color='#fff' />
              <Text style={styles.qrNoteText}>{qrNote.text}</Text>
            </View>
          )}
          <TouchableOpacity onPress={() => openProfile(event.event_host_uid)} activeOpacity={0.85} accessibilityRole='button' accessibilityLabel={`Open ${host}'s profile`}>
            <MicroCard
              user={hostProfile}
              relationshipMeta={isHost ? "You're hosting" : "Host"}
              headerAccessory={<Ionicons name='chevron-forward' size={18} color='#aaa' />}
              avatarSize={48}
              showRelationship={false}
            />
          </TouchableOpacity>

          <ProfileVisitorActions
            profile={hostProfile}
            profileUid={event.event_host_uid}
            darkMode={darkMode}
            returnTo='EventDetail'
            navigation={navigation}
            showPath={false}
            saveReplacesConnection
            saveItem={{
              kind: "event",
              uid: event.event_uid,
              saved: eventSaved,
              onToggle: async (next) => {
                await setEventSaved(event.event_uid, next);
                setEventSavedState(next);
              },
            }}
          />

          <ExperienceOverviewCard
            title='Event'
            icon='calendar'
            iconColor={EVENT_COLOR}
            iconBg='#FCE4EC'
            expanded={sectionExpanded}
            onToggle={() => setSectionExpanded((open) => !open)}
            darkMode={darkMode}
            headerRight={
              isHost ? (
                <TouchableOpacity
                  style={[styles.actionBtn, darkMode && styles.chipDark]}
                  onPress={() => navigation.navigate("CreateEvent", { event_uid: event.event_uid })}
                  accessibilityRole='button'
                  accessibilityLabel='Edit event'
                >
                  <Ionicons name='create-outline' size={16} color={EVENT_COLOR} />
                  <Text style={[styles.actionText, darkMode && styles.textLight]}>Edit</Text>
                </TouchableOpacity>
              ) : null
            }
          >
          <View style={[styles.eventCard, darkMode && styles.eventCardDark]}>
            <View style={styles.eventTop}>
              {event.event_image ? (
                <Image source={{ uri: event.event_image }} style={styles.thumb} resizeMode='cover' />
              ) : (
                <View style={[styles.thumb, styles.thumbEmpty, darkMode && styles.imageEmptyDark]}>
                  <Ionicons name='calendar' size={28} color={darkMode ? "#777" : "#555"} />
                </View>
              )}
              <View style={styles.eventText}>
                <Text style={[styles.title, darkMode && styles.textLight]}>{event.event_title}</Text>
                {event.event_description ? <Text style={[styles.description, darkMode && styles.textMuted]}>{event.event_description}</Text> : null}
              </View>
            </View>

            <Text style={[styles.whenHeader, darkMode && styles.textMuted]}>WHEN AND WHERE</Text>
            {!!eventWhen(event.event_start, event.event_end) && (
              <View style={styles.whenLine}>
                <Ionicons name='time-outline' size={14} color={darkMode ? "#bbb" : "#666"} />
                <Text style={[styles.whenText, darkMode && styles.textMuted]}>{eventWhen(event.event_start, event.event_end)}</Text>
              </View>
            )}
            <View style={styles.whenLine}>
              {!!whereText && (
                <>
                  <Ionicons name={event.event_is_online ? "videocam-outline" : "location-outline"} size={14} color={darkMode ? "#bbb" : "#666"} />
                  <Text style={[styles.whenText, darkMode && styles.textMuted]}>{whereText}</Text>
                </>
              )}
              <View style={[styles.modeBadge, darkMode && styles.factDark]}>
                <Text style={[styles.modeBadgeText, darkMode && styles.textMuted]}>{visibilityText}</Text>
              </View>
            </View>

            {/* Online event: the join link, for the host and confirmed guests only (the server hides it from others) */}
            {!!event.event_is_online && !over && (
              event.event_online_url ? (
                <TouchableOpacity style={styles.joinBtn} onPress={() => openLink(event.event_online_url)} accessibilityRole='link'>
                  <Ionicons name='videocam' size={18} color='#fff' />
                  <Text style={styles.joinText}>Join online</Text>
                  <Text style={styles.joinUrl} numberOfLines={1}>
                    {event.event_online_url.replace(/^https?:\/\//, "")}
                  </Text>
                </TouchableOpacity>
              ) : (
                <Text style={styles.muted}>
                  {isHost ? "Online event: add the join link in Edit event so confirmed guests can join." : site ? `Online event: ${site} gives you the join link after you register there.` : "Online event: the join link appears here once your place is confirmed."}
                </Text>
              )
            )}

            {/* Recurring event: the other dates (each is its own event to register for) */}
            {Array.isArray(event.event_series) && event.event_series.length > 0 && (
              <View style={styles.seriesBox}>
                <Text style={[styles.settingLabel, darkMode && styles.textLight]}>More dates</Text>
                <View style={styles.chipRow}>
                  {event.event_series.map((d) => (
                    <TouchableOpacity key={d.event_uid} style={[styles.chip, darkMode && styles.chipDark]} onPress={() => navigation.push ? navigation.push("EventDetail", { event_uid: d.event_uid }) : navigation.navigate("EventDetail", { event_uid: d.event_uid })}>
                      <Text style={[styles.chipText, darkMode && styles.textLight]}>{eventWhen(d.event_start, d.event_end).split(" · ")[0]}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={styles.muted}>Each date has its own registration.</Text>
              </View>
            )}

            {/* Groups: the guest picks theirs (before registering, or to switch afterwards) */}
            {showGroupPicker && (
              <View style={styles.groupPick}>
                <Text style={[styles.settingLabel, darkMode && styles.textLight]}>{registeredHere ? "Your group" : "Register as"}</Text>
                <View style={styles.chipRow}>
                  {groups.map((g) => {
                    const on = myGroupChoice === g;
                    return (
                      <TouchableOpacity
                        key={g}
                        style={[styles.chip, darkMode && styles.chipDark, on && { backgroundColor: groupColor(g), borderColor: groupColor(g) }]}
                        onPress={() => (registeredHere ? switchMyGroup(g) : setChosenGroup(g))}
                        disabled={busy}
                        accessibilityRole='button'
                        accessibilityState={{ selected: on }}
                      >
                        <Text style={[styles.chipText, darkMode && styles.textLight, on && styles.chipTextOn]}>{g}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}

            {/* Who's going + Register */}
            <View style={[styles.goingRow, darkMode && styles.goingRowDark]}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={[styles.goingText, darkMode && styles.textLight]}>{site ? `Registration is on ${site}` : going === 0 && capacity == null ? "No one registered yet" : goingLabel(event)}</Text>
                {event.event_is_full && <Text style={styles.fullText}>Event full</Text>}
                {!isHost && !over && event.event_my_status === "waitlisted" && <Text style={styles.muted}>You're on the waitlist. The host approves people from it.</Text>}
                {!isHost && !over && event.event_my_status === "declined" && <Text style={styles.muted}>The host didn't approve your registration.</Text>}
                {!isHost && !over && !event.event_my_status && event.event_approval_mode === "manual" && <Text style={styles.muted}>The host approves each registration.</Text>}
                {(l1 > 0 || l2 > 0) && (
                  <View style={styles.levels}>
                    {l1 > 0 && <Text style={styles.level}>{l1} Level 1</Text>}
                    {l2 > 0 && <Text style={styles.level}>{l2} Level 2</Text>}
                  </View>
                )}
              </View>
              {over ? (
                <Text style={styles.muted}>Ended</Text>
              ) : isHost ? null : (
                <TouchableOpacity
                  style={[styles.register, !action.filled && styles.registerOn, (busy || action.disabled) && { opacity: 0.6 }]}
                  onPress={toggleRegister}
                  disabled={busy || action.disabled}
                  accessibilityRole='button'
                >
                  <Ionicons name={action.icon} size={18} color={action.filled ? "#fff" : EVENT_COLOR} />
                  <Text style={[styles.registerText, !action.filled && styles.registerTextOn]}>{action.label}</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
          </ExperienceOverviewCard>

          {/* Guest, while check-in is open: scan the QR the host put up at the venue */}
          {!site && !isHost && !event.event_is_online && event.event_my_status === "confirmed" && checkInState(event) === "open" && (
            <View style={[styles.card, styles.checkCard, darkMode && styles.cardDark]}>
              <Text style={[styles.sectionTitle, darkMode && styles.textLight]}>Check in</Text>
              {event.event_my_checked_in ? (
                <View style={styles.rowStart}>
                  <Ionicons name='checkmark-circle' size={22} color='#2E7D32' />
                  <Text style={styles.checkedText}>You're checked in</Text>
                </View>
              ) : (
                <>
                  <TouchableOpacity style={styles.scanBtn} onPress={() => setScanOpen(true)} accessibilityRole='button'>
                    <Ionicons name='qr-code-outline' size={18} color='#fff' />
                    <Text style={styles.scanBtnText}>Scan the check-in QR</Text>
                  </TouchableOpacity>
                  <Text style={styles.muted}>The host put a QR code up at the venue. Scan it when you arrive.</Text>
                </>
              )}
              <CheckInScanModal visible={scanOpen} event={event} onClose={() => setScanOpen(false)} onCheckedIn={(summary) => setEvent((e) => ({ ...e, ...(summary || {}), event_my_checked_in: true }))} />
            </View>
          )}

          {/* Guest who checked in: their 3 best people to meet among the guests who are here */}
          {!isHost && event.event_my_checked_in && checkInState(event) === "open" && (
            <EventMatchesCard eventUid={event.event_uid} navigation={navigation} darkMode={darkMode} />
          )}

          {/* Host only: registration settings, guest list and delete */}
          {isHost && (
            <>
              <View style={[styles.card, darkMode && styles.cardDark]}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.sectionTitle, darkMode && styles.textLight]}>Manage event</Text>
                  {!editing && (
                    <TouchableOpacity onPress={startEditing} style={styles.linkBtn} accessibilityRole='button'>
                      <Ionicons name='settings-outline' size={16} color={EVENT_COLOR} />
                      <Text style={styles.linkText}>Registration settings</Text>
                    </TouchableOpacity>
                  )}
                </View>

                <View style={styles.stats}>
                  <View style={[styles.stat, darkMode && styles.statDark]}>
                    <Text style={[styles.statNumber, darkMode && styles.textLight]}>{capacity ? `${going} / ${capacity}` : going}</Text>
                    <Text style={styles.muted}>Confirmed</Text>
                  </View>
                  <View style={[styles.stat, darkMode && styles.statDark]}>
                    <Text style={[styles.statNumber, darkMode && styles.textLight]}>{waiting}</Text>
                    <Text style={styles.muted}>Waitlisted</Text>
                  </View>
                  {!site && (
                    <View style={[styles.stat, darkMode && styles.statDark]}>
                      <Text style={[styles.statNumber, { color: "#2E7D32" }]}>{Number(event.event_checked_in_count) || 0}</Text>
                      <Text style={styles.muted}>Checked in</Text>
                    </View>
                  )}
                  {capacity != null && (
                    <View style={[styles.stat, darkMode && styles.statDark]}>
                      <Text style={[styles.statNumber, darkMode && styles.textLight, going > capacity && { color: EVENT_COLOR }]}>{going > capacity ? `+${going - capacity}` : capacity - going}</Text>
                      <Text style={styles.muted}>{going > capacity ? "Over limit" : "Seats left"}</Text>
                    </View>
                  )}
                </View>

                {groups.length > 0 && guests && (
                  <View style={styles.chipRow}>
                    {groups.map((g) => {
                      const n = guests.filter((x) => x.registration_status === "confirmed" && x.registration_group === g).length;
                      return (
                        <View key={g} style={[styles.groupCount, { borderColor: groupColor(g) }]}>
                          <View style={[styles.groupDot, { backgroundColor: groupColor(g) }]} />
                          <Text style={[styles.groupCountText, darkMode && styles.textLight]}>{`${g} ${n}`}</Text>
                        </View>
                      );
                    })}
                  </View>
                )}

                {editing ? (
                  <View style={styles.settings}>
                    <Text style={[styles.settingLabel, darkMode && styles.textLight]}>Limit attendees</Text>
                    <TextInput
                      style={[styles.input, darkMode && styles.inputDark]}
                      value={draft.capacity}
                      onChangeText={(t) => setDraft((d) => ({ ...d, capacity: t.replace(/[^0-9]/g, "") }))}
                      placeholder='Empty for no limit'
                      placeholderTextColor={darkMode ? "#888" : "#999"}
                      keyboardType='number-pad'
                      maxLength={6}
                    />
                    <Text style={[styles.settingLabel, darkMode && styles.textLight]}>Registration</Text>
                    <View style={styles.chipRow}>
                      {[
                        ["auto", "Automatic"],
                        ["manual", "I approve each person"],
                      ].map(([key, label]) => (
                        <TouchableOpacity key={key} style={[styles.chip, darkMode && styles.chipDark, draft.approval === key && styles.chipOn]} onPress={() => setDraft((d) => ({ ...d, approval: key }))}>
                          <Text style={[styles.chipText, darkMode && styles.textLight, draft.approval === key && styles.chipTextOn]}>{label}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    {draft.approval === "auto" && draft.capacity.trim() ? (
                      <>
                        <Text style={[styles.settingLabel, darkMode && styles.textLight]}>When the event is full</Text>
                        <View style={styles.chipRow}>
                          {[
                            [true, "Join the waitlist"],
                            [false, "Show “Event full”"],
                          ].map(([key, label]) => (
                            <TouchableOpacity key={String(key)} style={[styles.chip, darkMode && styles.chipDark, draft.waitlist === key && styles.chipOn]} onPress={() => setDraft((d) => ({ ...d, waitlist: key }))}>
                              <Text style={[styles.chipText, darkMode && styles.textLight, draft.waitlist === key && styles.chipTextOn]}>{label}</Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      </>
                    ) : null}
                    <Text style={styles.muted}>Changes apply to people who register from now on. Current guests keep their place.</Text>
                    <View style={styles.chipRow}>
                      <TouchableOpacity style={[styles.saveBtn, savingSettings && { opacity: 0.6 }]} onPress={saveSettings} disabled={savingSettings}>
                        {savingSettings ? <ActivityIndicator color='#fff' size='small' /> : <Text style={styles.saveText}>Save</Text>}
                      </TouchableOpacity>
                      <TouchableOpacity style={[styles.chip, darkMode && styles.chipDark]} onPress={() => setEditing(false)} disabled={savingSettings}>
                        <Text style={[styles.chipText, darkMode && styles.textLight]}>Cancel</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <Text style={styles.muted}>
                    {site ? `Guests register on ${site}. ` : importedFrom ? `Guests register here (imported from ${importedFrom}). ` : ""}
                    {capacity ? `Limited to ${capacity}. ` : "No attendee limit. "}
                    {event.event_approval_mode === "manual"
                      ? "You approve each registration."
                      : capacity
                        ? Number(event.event_waitlist_enabled) !== 0
                          ? "Registrations are automatic until it's full, then people join the waitlist."
                          : "Registrations are automatic; once it's full nobody else can register."
                        : "Registrations are automatic."}
                  </Text>
                )}
              </View>

              {/* Host: everyone's 3 recommendations as a graph (A -> B = A should meet B) */}
              {!site && <EventMatchGraph eventUid={event.event_uid} navigation={navigation} darkMode={darkMode} />}

              <View style={[styles.card, darkMode && styles.cardDark]}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.sectionTitle, darkMode && styles.textLight]}>Guests</Text>
                  <View style={styles.hostActions}>
                    {!site && (
                      <TouchableOpacity style={styles.checkInBtn} onPress={openCheckIn} accessibilityRole='button'>
                        <Ionicons name='qr-code-outline' size={16} color='#fff' />
                        <Text style={styles.checkInText}>Check in guests</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity style={[styles.actionBtn, darkMode && styles.chipDark, exporting === "csv" && { opacity: 0.6 }]} onPress={exportList} disabled={!!exporting} accessibilityRole='button'>
                      {exporting === "csv" ? <ActivityIndicator size='small' color={EVENT_COLOR} /> : <Ionicons name='download-outline' size={16} color={EVENT_COLOR} />}
                      <Text style={[styles.actionText, darkMode && styles.textLight]}>Download list (CSV)</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.actionBtn, darkMode && styles.chipDark, exporting === "tags" && { opacity: 0.6 }]} onPress={exportNameTags} disabled={!!exporting} accessibilityRole='button'>
                      {exporting === "tags" ? <ActivityIndicator size='small' color={EVENT_COLOR} /> : <Ionicons name='pricetags-outline' size={16} color={EVENT_COLOR} />}
                      <Text style={[styles.actionText, darkMode && styles.textLight]}>Name tags (PDF)</Text>
                    </TouchableOpacity>
                  </View>
                </View>
                <View style={styles.chipRow}>
                  {GUEST_TABS.map((t) => {
                    const count = (guests || []).filter((g) => g.registration_status === t.key).length;
                    const on = guestTab === t.key;
                    return (
                      <TouchableOpacity key={t.key} style={[styles.chip, darkMode && styles.chipDark, on && styles.chipOn]} onPress={() => setGuestTab(t.key)}>
                        <Text style={[styles.chipText, darkMode && styles.textLight, on && styles.chipTextOn]}>{`${t.label}${guests ? ` (${count})` : ""}`}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                {!!site && (
                  <TouchableOpacity onPress={() => openExternalRegistration(event)} accessibilityRole='link'>
                    <Text style={styles.muted}>
                      {`Guests register on ${site}, so they don't appear in this list. `}
                      <Text style={styles.linkText}>{`Open on ${site}`}</Text>
                    </Text>
                  </TouchableOpacity>
                )}
                {guests === null ? (
                  <ActivityIndicator color={EVENT_COLOR} style={{ alignSelf: "flex-start" }} />
                ) : (
                  (() => {
                    const list = guests
                      .filter((g) => g.registration_status === guestTab)
                      .sort((a, b) => (guestTab === "confirmed" ? 0 : String(a.registered_at || "").localeCompare(String(b.registered_at || "")))); // waitlist: first come, first served
                    if (!list.length) {
                      return <Text style={styles.muted}>{guestTab === "confirmed" ? "No one has registered yet." : guestTab === "waitlisted" ? "No one is waiting for approval." : "You haven't declined anyone."}</Text>;
                    }
                    return list.map((g) => {
                      const name = [g.first_name, g.last_name].filter(Boolean).join(" ") || "Unknown";
                      const deg = Number(g.connection_degree);
                      const rowBusy = guestBusy === g.profile_uid;
                      return (
                        <View key={g.profile_uid}>
                        <View style={styles.guest}>
                          <TouchableOpacity style={styles.guestMain} onPress={() => openProfile(g.profile_uid)} activeOpacity={0.7}>
                            <Avatar uri={g.image} first={g.first_name} last={g.last_name} size={34} />
                            <Text style={[styles.guestName, darkMode && styles.textLight]} numberOfLines={1}>
                              {name}
                              {g.profile_uid === myUid ? " (you)" : ""}
                            </Text>
                            {(deg === 1 || deg === 2) && <Text style={styles.level}>Level {deg}</Text>}
                            {!!g.checked_in_at && <Text style={styles.inBadge}>✓ Checked in</Text>}
                          </TouchableOpacity>
                          {groups.length > 0 && (
                            <TouchableOpacity
                              style={[styles.groupPill, { borderColor: g.registration_group ? groupColor(g.registration_group) : "#ccc" }]}
                              onPress={() => setGroupPickerFor((cur) => (cur === g.profile_uid ? null : g.profile_uid))}
                              disabled={rowBusy}
                              accessibilityRole='button'
                              accessibilityLabel={`Change ${name}'s group`}
                            >
                              <Text style={[styles.groupPillText, { color: g.registration_group ? groupColor(g.registration_group) : "#888" }]} numberOfLines={1}>
                                {g.registration_group || "No group"}
                              </Text>
                              <Ionicons name='chevron-down' size={12} color={g.registration_group ? groupColor(g.registration_group) : "#888"} />
                            </TouchableOpacity>
                          )}
                          {rowBusy ? (
                            <ActivityIndicator color={EVENT_COLOR} />
                          ) : (
                            <View style={styles.guestActions}>
                              {g.registration_status !== "confirmed" && (
                                <TouchableOpacity style={styles.approveBtn} onPress={() => approveGuest(g)} accessibilityRole='button' accessibilityLabel={`Approve ${name}`}>
                                  <Text style={styles.approveText}>Approve</Text>
                                </TouchableOpacity>
                              )}
                              {g.registration_status === "waitlisted" && (
                                <TouchableOpacity style={styles.declineBtn} onPress={() => declineGuest(g)} accessibilityRole='button' accessibilityLabel={`Decline ${name}`}>
                                  <Text style={styles.declineText}>Decline</Text>
                                </TouchableOpacity>
                              )}
                              {g.registration_status === "confirmed" && g.profile_uid !== myUid && (
                                <TouchableOpacity style={styles.declineBtn} onPress={() => removeGuest(g)} accessibilityRole='button' accessibilityLabel={`Remove ${name}`}>
                                  <Text style={styles.declineText}>Remove</Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          )}
                        </View>
                        {groupPickerFor === g.profile_uid && (
                          <View style={[styles.chipRow, styles.guestGroupPicker]}>
                            {groups.map((grp) => {
                              const on = g.registration_group === grp;
                              return (
                                <TouchableOpacity key={grp} style={[styles.chip, darkMode && styles.chipDark, on && { backgroundColor: groupColor(grp), borderColor: groupColor(grp) }]} onPress={() => changeGuestGroup(g, grp)}>
                                  <Text style={[styles.chipText, darkMode && styles.textLight, on && styles.chipTextOn]}>{grp}</Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        )}
                        </View>
                      );
                    });
                  })()
                )}
              </View>

              <View style={[styles.card, darkMode && styles.cardDark]}>
                <TouchableOpacity style={styles.deleteBtn} onPress={confirmDelete}>
                  <Ionicons name='trash-outline' size={16} color='#D32F2F' />
                  <Text style={styles.deleteText}>Delete event</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
          <View style={{ height: 120 }} />
        </ScrollView>
      )}

      {isHost && event && checkInOpen && (
        <EventCheckInModal
          visible={checkInOpen}
          event={event}
          guests={guests}
          onClose={() => setCheckInOpen(false)}
          onGuestsChange={setGuests}
          onSummary={(summary) => setEvent((e) => ({ ...e, ...summary }))}
        />
      )}
      {isHost && event && (
        <NameTagDialog visible={tagDialog} event={event} guests={guests} busy={exporting === "tags"} onClose={() => setTagDialog(false)} onDownload={downloadTags} />
      )}

      <BottomNavBar navigation={navigation} />
    </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  safe: { flex: 1, backgroundColor: "#f5f5f7" },
  safeDark: { backgroundColor: "#121212" },
  eventCard: {
    backgroundColor: SL.pageBg,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    borderRadius: 8,
    padding: 12,
    gap: 8,
  },
  eventCardDark: { backgroundColor: "#252525", borderColor: "#404040" },
  eventTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  eventText: { flex: 1, minWidth: 0, gap: 4 },
  thumb: { width: 56, height: 56, borderRadius: 8, backgroundColor: "#eee" },
  thumbEmpty: { alignItems: "center", justifyContent: "center" },
  whenHeader: { fontSize: 11, fontWeight: "700", letterSpacing: 0.4, color: "#888", marginTop: 4 },
  whenLine: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  whenText: { fontSize: 13, color: "#444", flexShrink: 1 },
  modeBadge: { marginLeft: "auto", backgroundColor: "#fff", borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  modeBadgeText: { fontSize: 12, fontWeight: "600", color: "#555" },
  content: { padding: 16, gap: 12, width: "100%", maxWidth: 1100, alignSelf: "center" },
  center: { alignItems: "center", marginTop: 60 },
  card: { backgroundColor: "#fff", borderRadius: 16, padding: 16, gap: 10 },
  cardDark: { backgroundColor: "#1e1e1e" },
  hostRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  hostName: { fontSize: 16, fontWeight: "700", color: "#222" },
  avatarEmpty: { backgroundColor: "#eee", alignItems: "center", justifyContent: "center" },
  avatarInitials: { fontWeight: "700", color: "#666" },
  facts: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  fact: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "#f3f3f5", borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  factDark: { backgroundColor: "#2a2a2a" },
  factText: { fontSize: 13, color: "#444" },
  sectionTitle: { fontSize: 17, fontWeight: "700", color: "#222" },
  // Every event image sits in the same 16:9 frame, like Meetup's event pages.
  image: { width: "100%", maxWidth: 720, aspectRatio: 16 / 9, alignSelf: "center", borderRadius: 12, backgroundColor: "#f3f3f5" },
  checkCard: { borderWidth: 2, borderColor: "#C8E6C9" },
  rowStart: { flexDirection: "row", alignItems: "center", gap: 6 },
  checkedText: { color: "#2E7D32", fontWeight: "700", fontSize: 15 },
  scanBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#2E7D32", borderRadius: 24, paddingVertical: 12 },
  scanBtnText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  joinBtn: { flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", maxWidth: "100%", backgroundColor: "#1565C0", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 22 },
  joinText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  joinUrl: { color: "#DCEBFF", fontSize: 13, flexShrink: 1 },
  seriesBox: { gap: 6 },
  qrNote: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12, borderRadius: 12 },
  qrNoteText: { color: "#fff", fontWeight: "700", flex: 1 },
  imageEmpty: { backgroundColor: "#eee", alignItems: "center", justifyContent: "center" },
  imageEmptyDark: { backgroundColor: "#2a2a2a" },
  title: { fontSize: 16, fontWeight: "700", color: "#222" },
  description: { fontSize: 14, color: "#555", lineHeight: 20 },
  goingRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 6, paddingTop: 12, borderTopWidth: 1, borderTopColor: "#f0f0f0" },
  goingRowDark: { borderTopColor: "#333" },
  goingText: { fontSize: 15, fontWeight: "600", color: "#222" },
  levels: { flexDirection: "row", gap: 6 },
  level: { fontSize: 12, fontWeight: "600", color: "#555", backgroundColor: "#f0f0f0", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: "hidden" },
  register: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: EVENT_COLOR, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 22 },
  registerOn: { backgroundColor: "#FCE4EC" },
  registerText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  registerTextOn: { color: EVENT_COLOR },
  guest: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 },
  guestMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 },
  guestName: { flex: 1, fontSize: 14, color: "#222" },
  guestActions: { flexDirection: "row", gap: 6 },
  approveBtn: { backgroundColor: EVENT_COLOR, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  approveText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  declineBtn: { borderWidth: 1, borderColor: "#ddd", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  declineText: { color: "#D32F2F", fontWeight: "600", fontSize: 13 },
  fullText: { fontSize: 13, fontWeight: "700", color: EVENT_COLOR },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  linkBtn: { flexDirection: "row", alignItems: "center", gap: 5 },
  linkText: { color: EVENT_COLOR, fontWeight: "600", fontSize: 13 },
  stats: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  stat: { backgroundColor: "#f3f3f5", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8, minWidth: 90 },
  statDark: { backgroundColor: "#2a2a2a" },
  statNumber: { fontSize: 20, fontWeight: "800", color: "#222" },
  settings: { gap: 8 },
  settingLabel: { fontSize: 14, fontWeight: "600", color: "#222", marginTop: 4 },
  input: { borderWidth: 1, borderColor: "#ddd", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15, color: "#222", backgroundColor: "#fff" },
  inputDark: { borderColor: "#444", backgroundColor: "#2a2a2a", color: "#eee" },
  chipRow: { flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 18, borderWidth: 1, borderColor: "#ddd", backgroundColor: "#fff" },
  chipDark: { backgroundColor: "#2a2a2a", borderColor: "#444" },
  chipOn: { backgroundColor: EVENT_COLOR, borderColor: EVENT_COLOR },
  chipText: { fontSize: 14, color: "#333", fontWeight: "500" },
  chipTextOn: { color: "#fff" },
  saveBtn: { backgroundColor: EVENT_COLOR, paddingHorizontal: 20, paddingVertical: 8, borderRadius: 18, minWidth: 70, alignItems: "center" },
  saveText: { color: "#fff", fontWeight: "700" },
  deleteBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", marginTop: 6, paddingVertical: 6 },
  deleteText: { color: "#D32F2F", fontWeight: "600" },
  muted: { fontSize: 13, color: "#777" },
  checkInBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, backgroundColor: "#2E7D32" },
  checkInText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  inBadge: { fontSize: 12, fontWeight: "700", color: "#2E7D32", backgroundColor: "#E8F5E9", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: "hidden" },
  hostActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  actionBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, borderWidth: 1, borderColor: "#F3C1D3", backgroundColor: "#fff" },
  actionText: { fontSize: 13, fontWeight: "600", color: "#333" },
  groupPick: { gap: 6, marginTop: 4 },
  groupCount: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4 },
  groupDot: { width: 8, height: 8, borderRadius: 4 },
  groupCountText: { fontSize: 13, color: "#333", fontWeight: "600" },
  groupPill: { flexDirection: "row", alignItems: "center", gap: 3, borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3, maxWidth: 130 },
  groupPillText: { fontSize: 12, fontWeight: "600", flexShrink: 1 },
  guestGroupPicker: { paddingLeft: 44, paddingBottom: 6 },
  textLight: { color: "#eee" },
  textMuted: { color: "#bbb" },
});
