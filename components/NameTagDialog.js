/**
 * The host's "Name tags" dialog on the Event page: what to print on each tag, who gets one,
 * the tag size and colour or black & white. "Download PDF" makes the file (utils/eventExports).
 * The choices are kept while the page is open, so a second print starts from the last one.
 */
import React, { useMemo, useState } from "react";
import { ActivityIndicator, Modal, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useDarkMode } from "../contexts/DarkModeContext";
import { DEFAULT_TAG_OPTIONS, GROUP_COLORS, TAG_LAYOUTS, nameTagPages, nameTagPeople } from "../utils/eventExports";

const ACCENT = "#C2185B";
const NO_GROUP = "";

function Check({ label, on, onPress, color, disabled, darkMode }) {
  return (
    <TouchableOpacity
      style={[styles.check, darkMode && styles.checkDark, on && { borderColor: color || ACCENT, backgroundColor: darkMode ? "#2a2a2a" : "#fff" }, disabled && { opacity: 0.4 }]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole='checkbox'
      accessibilityState={{ checked: on, disabled }}
    >
      <Ionicons name={on ? "checkbox" : "square-outline"} size={18} color={on ? color || ACCENT : darkMode ? "#aaa" : "#888"} />
      <Text style={[styles.checkText, darkMode && styles.textLight]}>{label}</Text>
    </TouchableOpacity>
  );
}

function Choice({ title, detail, on, onPress, darkMode }) {
  return (
    <TouchableOpacity style={[styles.choice, darkMode && styles.checkDark, on && styles.choiceOn]} onPress={onPress} accessibilityRole='radio' accessibilityState={{ selected: on }}>
      <Ionicons name={on ? "radio-button-on" : "radio-button-off"} size={18} color={on ? ACCENT : darkMode ? "#aaa" : "#888"} />
      <View style={{ flexShrink: 1 }}>
        <Text style={[styles.checkText, darkMode && styles.textLight, on && { fontWeight: "700" }]}>{title}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
    </TouchableOpacity>
  );
}

export default function NameTagDialog({ visible, event, guests, busy, onClose, onDownload }) {
  const { darkMode } = useDarkMode();
  const groups = event?.event_groups || [];
  const list = useMemo(() => guests || [], [guests]);
  const waitlistCount = list.filter((g) => g.registration_status === "waitlisted").length;
  const hasNoGroup = groups.length > 0 && list.some((g) => (g.registration_status === "confirmed" || g.registration_status === "waitlisted") && !g.registration_group);
  const hasTaglines = list.some((g) => g.tag_line);
  const [opts, setOpts] = useState(() => ({ ...DEFAULT_TAG_OPTIONS, fields: { ...DEFAULT_TAG_OPTIONS.fields, group: groups.length > 0 } }));

  const chosenGroups = opts.groups || [...groups, ...(hasNoGroup ? [NO_GROUP] : [])];
  const people = useMemo(() => nameTagPeople(event, list, opts), [event, list, opts]);
  const realCount = people.filter((p) => !p.blank).length;
  const pages = nameTagPages(people.length, opts.layout);

  const setField = (key) => setOpts((o) => ({ ...o, fields: { ...o.fields, [key]: !o.fields[key] } }));
  const toggleGroup = (g) =>
    setOpts((o) => {
      const current = o.groups || [...groups, ...(hasNoGroup ? [NO_GROUP] : [])];
      const next = current.includes(g) ? current.filter((x) => x !== g) : [...current, g];
      return { ...o, groups: next };
    });
  const setBlanks = (n) => setOpts((o) => ({ ...o, blanks: Math.max(0, Math.min(200, n)) }));
  const nothingOnTag = !opts.fields.first && !opts.fields.last;

  return (
    <Modal visible={visible} transparent animationType='fade' onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, darkMode && styles.sheetDark]}>
          <View style={styles.header}>
            <Text style={[styles.title, darkMode && styles.textLight]}>Name tags</Text>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel='Close'>
              <Ionicons name='close' size={22} color={darkMode ? "#ddd" : "#555"} />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={{ gap: 16, paddingBottom: 4 }}>
            <View style={styles.section}>
              <Text style={[styles.label, darkMode && styles.textLight]}>Print on each tag</Text>
              <View style={styles.row}>
                <Check label='First name' on={opts.fields.first} onPress={() => setField("first")} darkMode={darkMode} />
                <Check label='Last name' on={opts.fields.last} onPress={() => setField("last")} darkMode={darkMode} />
                {groups.length > 0 && <Check label='Group' on={opts.fields.group} onPress={() => setField("group")} darkMode={darkMode} />}
                <Check label='Event name' on={opts.fields.event} onPress={() => setField("event")} darkMode={darkMode} />
                <Check label='Event date' on={opts.fields.date} onPress={() => setField("date")} darkMode={darkMode} />
                <Check label='Headline from profile' on={opts.fields.tagline} onPress={() => setField("tagline")} darkMode={darkMode} />
              </View>
              {nothingOnTag && <Text style={styles.warn}>No name is selected, so tags will show the first name.</Text>}
              {opts.fields.tagline && !hasTaglines && <Text style={styles.detail}>None of the guests share a headline with you yet, so this adds nothing for now.</Text>}
              {opts.fields.tagline && hasTaglines && <Text style={styles.detail}>Only shown for guests whose profile lets you see their headline.</Text>}
            </View>

            <View style={styles.section}>
              <Text style={[styles.label, darkMode && styles.textLight]}>Who gets a tag</Text>
              {groups.length > 0 && (
                <View style={styles.row}>
                  {groups.map((g, i) => (
                    <Check key={g} label={g} on={chosenGroups.includes(g)} onPress={() => toggleGroup(g)} color={GROUP_COLORS[i % GROUP_COLORS.length]} darkMode={darkMode} />
                  ))}
                  {hasNoGroup && <Check label='No group' on={chosenGroups.includes(NO_GROUP)} onPress={() => toggleGroup(NO_GROUP)} darkMode={darkMode} />}
                </View>
              )}
              <View style={styles.row}>
                <Check label={`Confirmed guests${groups.length ? " in those groups" : ""}`} on disabled darkMode={darkMode} />
                <Check
                  label={`Waitlist too (${waitlistCount})`}
                  on={opts.includeWaitlist}
                  onPress={() => setOpts((o) => ({ ...o, includeWaitlist: !o.includeWaitlist }))}
                  disabled={!waitlistCount}
                  darkMode={darkMode}
                />
              </View>
              <View style={styles.stepperRow}>
                <Text style={[styles.checkText, darkMode && styles.textLight]}>Blank tags for walk-ins</Text>
                <View style={styles.stepper}>
                  <TouchableOpacity style={[styles.stepBtn, darkMode && styles.checkDark]} onPress={() => setBlanks(opts.blanks - (opts.blanks % 2 === 0 ? 2 : 1))} disabled={!opts.blanks} accessibilityLabel='Fewer blank tags'>
                    <Ionicons name='remove' size={18} color={opts.blanks ? ACCENT : "#bbb"} />
                  </TouchableOpacity>
                  <Text style={[styles.stepValue, darkMode && styles.textLight]}>{opts.blanks}</Text>
                  <TouchableOpacity style={[styles.stepBtn, darkMode && styles.checkDark]} onPress={() => setBlanks(opts.blanks + 2)} accessibilityLabel='More blank tags'>
                    <Ionicons name='add' size={18} color={ACCENT} />
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            <View style={styles.section}>
              <Text style={[styles.label, darkMode && styles.textLight]}>Tag size</Text>
              <View style={styles.row}>
                {["8", "6", "1"].map((key) => (
                  <Choice key={key} title={TAG_LAYOUTS[key].label} detail={TAG_LAYOUTS[key].detail} on={opts.layout === key} onPress={() => setOpts((o) => ({ ...o, layout: key }))} darkMode={darkMode} />
                ))}
              </View>
            </View>

            <View style={styles.section}>
              <Text style={[styles.label, darkMode && styles.textLight]}>Colors</Text>
              <View style={styles.row}>
                <Choice title='Group colors' detail='A coloured band on each tag' on={opts.color} onPress={() => setOpts((o) => ({ ...o, color: true }))} darkMode={darkMode} />
                <Choice title='Black and white' detail='Saves ink' on={!opts.color} onPress={() => setOpts((o) => ({ ...o, color: false }))} darkMode={darkMode} />
              </View>
            </View>
          </ScrollView>

          <View style={[styles.footer, darkMode && styles.footerDark]}>
            <Text style={[styles.summary, darkMode && styles.textLight]}>
              {people.length
                ? `${realCount} ${realCount === 1 ? "tag" : "tags"}${opts.blanks ? ` + ${opts.blanks} blank` : ""} · ${pages} ${pages === 1 ? "page" : "pages"}`
                : "Nobody to print yet"}
            </Text>
            <View style={styles.row}>
              <TouchableOpacity style={[styles.secondary, darkMode && styles.checkDark]} onPress={onClose}>
                <Text style={[styles.checkText, darkMode && styles.textLight]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.primary, (!people.length || busy) && { opacity: 0.5 }]} onPress={() => onDownload(opts)} disabled={!people.length || busy} accessibilityRole='button'>
                {busy ? <ActivityIndicator color='#fff' size='small' /> : <Ionicons name='download-outline' size={16} color='#fff' />}
                <Text style={styles.primaryText}>Download PDF</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center", padding: 16 },
  sheet: { width: "100%", maxWidth: 620, maxHeight: "92%", backgroundColor: "#fff", borderRadius: 16, overflow: "hidden", ...(Platform.OS === "web" ? { boxShadow: "0 12px 40px rgba(0,0,0,0.25)" } : { elevation: 8 }) },
  sheetDark: { backgroundColor: "#1e1e1e" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, paddingTop: 16, paddingBottom: 8 },
  title: { fontSize: 18, fontWeight: "800", color: "#222" },
  body: { paddingHorizontal: 18 },
  section: { gap: 8 },
  label: { fontSize: 14, fontWeight: "700", color: "#222" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  check: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: "#ddd", backgroundColor: "#fafafa" },
  checkDark: { backgroundColor: "#2a2a2a", borderColor: "#444" },
  checkText: { fontSize: 14, color: "#333" },
  choice: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: "#ddd", backgroundColor: "#fafafa", minWidth: 170 },
  choiceOn: { borderColor: ACCENT, backgroundColor: "#FDF2F6" },
  detail: { fontSize: 12, color: "#888" },
  warn: { fontSize: 12, color: ACCENT },
  stepperRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" },
  stepper: { flexDirection: "row", alignItems: "center", gap: 10 },
  stepBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: "#ddd", alignItems: "center", justifyContent: "center", backgroundColor: "#fff" },
  stepValue: { minWidth: 24, textAlign: "center", fontSize: 16, fontWeight: "700", color: "#222" },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, paddingHorizontal: 18, paddingVertical: 14, borderTopWidth: 1, borderTopColor: "#eee", marginTop: 12 },
  footerDark: { borderTopColor: "#333" },
  summary: { fontSize: 14, fontWeight: "600", color: "#333" },
  secondary: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20, borderWidth: 1, borderColor: "#ddd", backgroundColor: "#fff" },
  primary: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20, backgroundColor: ACCENT },
  primaryText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  textLight: { color: "#eee" },
});
