/**
 * The host's door screen on the Event page:
 *   Check-in QR   the QR guests scan to check themselves in (show it on a tablet at the door, or download a
 *                 printable poster). "New QR" makes the old one stop working.
 *   Find by name  check people in by hand (no phone, no app), and undo.
 * Shows "N / M checked in". Data: /api/v1/events/<uid>/checkin-poster and /checkin (events.py).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useDarkMode } from "../contexts/DarkModeContext";
import QRCode from "react-native-qrcode-svg";
import { checkInGuest, checkInState, checkInUrl, fetchCheckInCode, undoCheckIn } from "../utils/feedEvents";
import { downloadCheckInPoster } from "../utils/eventExports";

const ACCENT = "#C2185B";
const GREEN = "#2E7D32";
const AMBER = "#B26A00";
const RED = "#C62828";

const fullName = (g) => [g?.first_name, g?.last_name].filter(Boolean).join(" ") || "Guest";
const timeOf = (iso) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
};

export default function EventCheckInModal({ visible, event, guests, onClose, onGuestsChange, onSummary }) {
  const { darkMode } = useDarkMode();
  const [mode, setMode] = useState("qr"); // "qr" | "search"
  const [code, setCode] = useState(""); // the check-in QR's code
  const [codeState, setCodeState] = useState({ loading: false, error: "" });
  const [result, setResult] = useState(null); // { kind: "ok" | "already" | "error", title, detail }
  const [busy, setBusy] = useState(null); // profile_uid or "scan"
  const [query, setQuery] = useState("");
  const clearTimer = useRef(null);

  const confirmed = useMemo(() => (guests || []).filter((g) => g.registration_status === "confirmed"), [guests]);
  const checkedCount = confirmed.filter((g) => g.checked_in_at).length;
  const state = checkInState(event);

  const loadCode = useCallback(
    async (renew = false) => {
      setCodeState({ loading: true, error: "" });
      try {
        setCode(await fetchCheckInCode(event.event_uid, renew));
        setCodeState({ loading: false, error: "" });
      } catch (e) {
        setCodeState({ loading: false, error: e?.message || "Couldn't load the check-in QR." });
      }
    },
    [event.event_uid],
  );

  useEffect(() => {
    if (visible && !code) loadCode(false);
  }, [visible, code, loadCode]);

  const renew = () => {
    const go = () => loadCode(true);
    if (Platform.OS === "web") {
      if (window.confirm("Make a new check-in QR? The old one (and any printed poster) stops working.")) go();
    } else {
      go(); // phones: the button label already says the old one stops working
    }
  };

  const poster = async () => {
    if (!code) return;
    try {
      await downloadCheckInPoster(event, checkInUrl(event.event_uid, code));
    } catch {
      showResult({ kind: "error", title: "Couldn't make the poster", detail: "" });
    }
  };

  useEffect(() => () => clearTimeout(clearTimer.current), []);

  const showResult = (r) => {
    setResult(r);
    clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(() => setResult(null), 4000);
  };

  const applyCheckIn = useCallback(
    (res) => {
      if (res.summary) onSummary?.(res.summary);
      if (res.guest?.profile_uid) {
        onGuestsChange?.((list) => (list || []).map((g) => (g.profile_uid === res.guest.profile_uid ? { ...g, checked_in_at: res.guest.checked_in_at } : g)));
      }
      const name = res.guest ? fullName(res.guest) : "";
      const group = res.guest?.registration_group ? ` · ${res.guest.registration_group}` : "";
      if (res.ok && !res.already) showResult({ kind: "ok", title: `${name} checked in`, detail: group.replace(" · ", "") });
      else if (res.ok) showResult({ kind: "already", title: `${name} is already checked in`, detail: `Since ${timeOf(res.guest?.checked_in_at)}${group}` });
      else showResult({ kind: "error", title: res.message || "Couldn't check in", detail: "" });
    },
    [onGuestsChange, onSummary],
  );

  const checkInByName = async (g) => {
    if (busy) return;
    setBusy(g.profile_uid);
    applyCheckIn(await checkInGuest(event.event_uid, { profile_uid: g.profile_uid }));
    setBusy(null);
  };

  const undo = async (g) => {
    if (busy) return;
    setBusy(g.profile_uid);
    try {
      const summary = await undoCheckIn(event.event_uid, g.profile_uid);
      if (summary) onSummary?.(summary);
      onGuestsChange?.((list) => (list || []).map((x) => (x.profile_uid === g.profile_uid ? { ...x, checked_in_at: null } : x)));
    } catch (e) {
      showResult({ kind: "error", title: e?.message || "Couldn't undo", detail: "" });
    } finally {
      setBusy(null);
    }
  };

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = confirmed
    .filter((g) => !words.length || words.every((w) => `${fullName(g)} ${g.registration_group || ""}`.toLowerCase().includes(w)))
    .sort((a, b) => (a.checked_in_at ? 1 : 0) - (b.checked_in_at ? 1 : 0) || fullName(a).localeCompare(fullName(b)));

  const banner = result && (
    <View style={[styles.banner, { backgroundColor: result.kind === "ok" ? GREEN : result.kind === "already" ? AMBER : RED }]} accessibilityLiveRegion='polite'>
      <Ionicons name={result.kind === "ok" ? "checkmark-circle" : result.kind === "already" ? "information-circle" : "close-circle"} size={26} color='#fff' />
      <View style={{ flex: 1 }}>
        <Text style={styles.bannerTitle}>{result.title}</Text>
        {!!result.detail && <Text style={styles.bannerDetail}>{result.detail}</Text>}
      </View>
    </View>
  );

  return (
    <Modal visible={visible} animationType='slide' onRequestClose={onClose} presentationStyle='fullScreen'>
      <SafeAreaView style={[styles.screen, darkMode && styles.screenDark]} edges={["top", "bottom", "left", "right"]}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel='Close check-in'>
            <Ionicons name='close' size={26} color={darkMode ? "#eee" : "#222"} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, darkMode && styles.textLight]}>Check in guests</Text>
            <Text style={styles.sub} numberOfLines={1}>
              {event?.event_title}
            </Text>
          </View>
          <View style={styles.counter}>
            <Text style={styles.counterBig}>{`${checkedCount} / ${confirmed.length}`}</Text>
            <Text style={styles.counterSmall}>checked in</Text>
          </View>
        </View>

        <View style={styles.tabs}>
          {[
            ["qr", "Check-in QR", "qr-code-outline"],
            ["search", "Find by name", "search-outline"],
          ].map(([key, label, icon]) => (
            <TouchableOpacity key={key} style={[styles.tab, mode === key && styles.tabOn]} onPress={() => setMode(key)} accessibilityRole='tab' accessibilityState={{ selected: mode === key }}>
              <Ionicons name={icon} size={16} color={mode === key ? "#fff" : darkMode ? "#ddd" : "#333"} />
              <Text style={[styles.tabText, darkMode && styles.textLight, mode === key && { color: "#fff" }]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {state !== "open" && (
          <Text style={styles.windowNote}>
            {state === "early" ? "Check-in opens 1 hour before the event starts." : "Check-in closed 24 hours after the event ended."}
          </Text>
        )}

        {banner}

        {mode === "qr" ? (
          <View style={styles.scanArea}>
            {codeState.loading && !code ? (
              <ActivityIndicator color={ACCENT} style={{ marginTop: 30 }} />
            ) : codeState.error && !code ? (
              <TouchableOpacity onPress={() => loadCode(false)}>
                <Text style={styles.cameraNote}>{`${codeState.error} Tap to try again.`}</Text>
              </TouchableOpacity>
            ) : code ? (
              <>
                <View style={styles.qrBox}>
                  <QRCode value={checkInUrl(event.event_uid, code)} size={280} backgroundColor='#fff' color='#111' ecl='M' />
                </View>
                <Text style={[styles.hint, darkMode && styles.textLight]}>Guests scan this with SmartLinks360 ("Scan the check-in QR" on the event) to check themselves in. Show it on a screen at the door, or print the poster.</Text>
                <View style={styles.qrActions}>
                  <TouchableOpacity style={styles.checkBtn} onPress={poster} accessibilityRole='button'>
                    <Text style={styles.checkBtnText}>Download poster (PDF)</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.tab, darkMode && { backgroundColor: "#2a2a2a", borderColor: "#444" }]} onPress={renew} disabled={codeState.loading} accessibilityRole='button'>
                    <Text style={[styles.tabText, darkMode && styles.textLight]}>New QR (old one stops working)</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : null}
          </View>
        ) : (
          <View style={{ flex: 1 }}>
            <TextInput
              style={[styles.search, darkMode && styles.searchDark]}
              placeholder='Search a name or group'
              placeholderTextColor={darkMode ? "#888" : "#999"}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
            />
            <FlatList
              data={matches}
              keyExtractor={(g) => g.profile_uid}
              contentContainerStyle={{ paddingBottom: 24 }}
              ListEmptyComponent={<Text style={styles.cameraNote}>{confirmed.length ? "No one matches." : "No confirmed guests yet."}</Text>}
              renderItem={({ item: g }) => (
                <View style={[styles.row, darkMode && styles.rowDark]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowName, darkMode && styles.textLight]}>{fullName(g)}</Text>
                    {!!g.registration_group && <Text style={styles.sub}>{g.registration_group}</Text>}
                  </View>
                  {busy === g.profile_uid ? (
                    <ActivityIndicator color={ACCENT} />
                  ) : g.checked_in_at ? (
                    <View style={styles.rowRight}>
                      <Text style={styles.inText}>{`✓ ${timeOf(g.checked_in_at)}`}</Text>
                      <TouchableOpacity onPress={() => undo(g)} accessibilityLabel={`Undo check-in for ${fullName(g)}`}>
                        <Text style={styles.undo}>Undo</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <TouchableOpacity style={styles.checkBtn} onPress={() => checkInByName(g)} accessibilityLabel={`Check in ${fullName(g)}`}>
                      <Text style={styles.checkBtnText}>Check in</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            />
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#f5f5f7" },
  screenDark: { backgroundColor: "#121212" },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 },
  title: { fontSize: 20, fontWeight: "800", color: "#222" },
  sub: { fontSize: 13, color: "#777" },
  counter: { alignItems: "flex-end" },
  counterBig: { fontSize: 22, fontWeight: "800", color: GREEN },
  counterSmall: { fontSize: 12, color: "#777" },
  tabs: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
  tab: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderWidth: 1, borderColor: "#ddd", backgroundColor: "#fff" },
  tabOn: { backgroundColor: ACCENT, borderColor: ACCENT },
  tabText: { fontSize: 14, fontWeight: "600", color: "#333" },
  windowNote: { marginHorizontal: 16, marginBottom: 6, fontSize: 13, color: AMBER, fontWeight: "600" },
  banner: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginBottom: 8, padding: 14, borderRadius: 12 },
  bannerTitle: { color: "#fff", fontSize: 17, fontWeight: "800" },
  bannerDetail: { color: "#fff", fontSize: 13, marginTop: 2 },
  scanArea: { flex: 1, alignItems: "center", paddingHorizontal: 16, gap: 12 },
  qrBox: { padding: 14, backgroundColor: "#fff", borderRadius: 16 },
  qrActions: { flexDirection: "row", flexWrap: "wrap", gap: 10, justifyContent: "center" },
  cameraNote: { textAlign: "center", color: "#777", fontSize: 14, marginTop: 30, paddingHorizontal: 24 },
  hint: { fontSize: 13, color: "#555", textAlign: "center" },
  search: { marginHorizontal: 16, marginBottom: 8, borderWidth: 1, borderColor: "#ddd", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16, backgroundColor: "#fff", color: "#222" },
  searchDark: { backgroundColor: "#1e1e1e", borderColor: "#444", color: "#eee" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginBottom: 6, padding: 12, borderRadius: 12, backgroundColor: "#fff" },
  rowDark: { backgroundColor: "#1e1e1e" },
  rowName: { fontSize: 16, fontWeight: "600", color: "#222" },
  rowRight: { alignItems: "flex-end", gap: 2 },
  inText: { color: GREEN, fontWeight: "700" },
  undo: { color: "#777", fontSize: 13, textDecorationLine: "underline" },
  checkBtn: { backgroundColor: GREEN, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 18 },
  checkBtnText: { color: "#fff", fontWeight: "700" },
  textLight: { color: "#eee" },
});
