import React, { useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SKEDUL_EVENTS_ENDPOINT } from "../apiConfig";
import { fetchMiddleware } from "../utils/httpMiddleware";
import { openSkedul } from "../utils/openSkedul";
import { SkedulEventName } from "./SkedulEventName";

/**
 * Lets an offering owner attach one of their Skedul event types so buyers can book a time.
 * value: the event's booking URL (profile_expertise_skedul_url), "" when none; viewName/eventName: its saved names.
 * onChange(url, viewName, eventName): names are saved with the offering so profiles never look them up.
 */
export default function SkedulEventPicker({ value, viewName, eventName, onChange, darkMode = false }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasAccount, setHasAccount] = useState(true);
  const [events, setEvents] = useState([]);

  const loadEvents = async () => {
    setOpen(true);
    setLoading(true);
    setError("");
    try {
      const response = await fetchMiddleware(SKEDUL_EVENTS_ENDPOINT, { method: "GET" });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.message || "Could not load Skedul events");
      setHasAccount(data?.result?.has_account !== false);
      setEvents(data?.result?.events || []);
    } catch (e) {
      console.log("SkedulEventPicker error:", e);
      setError(e?.message || "Could not load Skedul events");
    } finally {
      setLoading(false);
    }
  };

  const select = (event) => {
    onChange(event.url, event.view_name || "", event.event_name || "");
    setOpen(false);
  };

  const textStyle = [styles.text, darkMode && styles.darkText];
  const mutedStyle = [styles.muted, darkMode && styles.darkMuted];

  return (
    <View>
      {value ? (
        <View style={styles.linkedRow}>
          <Ionicons name='calendar' size={16} color='#4A90E2' style={styles.icon} />
          <Text style={[textStyle, styles.flex]} numberOfLines={1}>
            <SkedulEventName viewName={viewName} eventName={eventName} />
          </Text>
          <TouchableOpacity onPress={loadEvents} style={styles.smallButton}>
            <Text style={styles.linkText}>Change</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => onChange("", "", "")} style={styles.smallButton}>
            <Text style={styles.removeText}>Remove</Text>
          </TouchableOpacity>
        </View>
      ) : !open ? (
        <TouchableOpacity onPress={loadEvents} style={styles.chooseButton}>
          <Ionicons name='calendar-outline' size={16} color='#4A90E2' style={styles.icon} />
          <Text style={styles.linkText}>Choose a Skedul event</Text>
        </TouchableOpacity>
      ) : null}

      {open ? (
        <View style={[styles.list, darkMode && styles.darkList]}>
          {loading ? (
            <ActivityIndicator size='small' color='#4A90E2' style={styles.loading} />
          ) : error ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : !hasAccount ? (
            <View>
              <Text style={mutedStyle}>No Skedul account uses your SmartLinks 360 email yet.</Text>
              <TouchableOpacity onPress={openSkedul} style={styles.smallButton}>
                <Text style={styles.linkText}>Open Skedul to sign up</Text>
              </TouchableOpacity>
            </View>
          ) : events.length === 0 ? (
            <View>
              <Text style={mutedStyle}>You have no Skedul event types yet.</Text>
              <TouchableOpacity onPress={openSkedul} style={styles.smallButton}>
                <Text style={styles.linkText}>Create one in Skedul</Text>
              </TouchableOpacity>
            </View>
          ) : (
            events.map((event) => (
              <TouchableOpacity key={event.event_unique_id} onPress={() => select(event)} style={styles.eventRow}>
                <Ionicons
                  name={event.url === value ? "radio-button-on" : "radio-button-off"}
                  size={18}
                  color='#4A90E2'
                  style={styles.icon}
                />
                <View style={styles.flex}>
                  <Text style={textStyle} numberOfLines={2}>
                    <SkedulEventName viewName={event.view_name} eventName={event.event_name} />
                  </Text>
                  {event.duration || event.location ? (
                    <Text style={mutedStyle} numberOfLines={1}>
                      {[event.duration, event.location].filter(Boolean).join(" · ")}
                    </Text>
                  ) : null}
                </View>
              </TouchableOpacity>
            ))
          )}
          {!loading ? (
            <TouchableOpacity onPress={() => setOpen(false)} style={styles.smallButton}>
              <Text style={mutedStyle}>Cancel</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  icon: { marginRight: 6 },
  text: { fontSize: 14, color: "#333" },
  darkText: { color: "#ffffff" },
  muted: { fontSize: 12, color: "#777" },
  darkMuted: { color: "#cccccc" },
  linkText: { fontSize: 14, color: "#4A90E2", fontWeight: "600" },
  removeText: { fontSize: 14, color: "#D9534F", fontWeight: "600" },
  errorText: { fontSize: 13, color: "#D9534F" },
  linkedRow: { flexDirection: "row", alignItems: "center", paddingVertical: 6 },
  chooseButton: { flexDirection: "row", alignItems: "center", paddingVertical: 6 },
  smallButton: { paddingVertical: 6, paddingHorizontal: 6 },
  list: { borderWidth: 1, borderColor: "#e0e0e0", borderRadius: 8, padding: 8, marginTop: 4 },
  darkList: { borderColor: "#404040" },
  loading: { paddingVertical: 8 },
  eventRow: { flexDirection: "row", alignItems: "center", paddingVertical: 8 },
});
