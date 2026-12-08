import React from "react";
import { Text, StyleSheet } from "react-native";

/** Inline "Calendar: X, Event: Y" with regular labels and bold names; nest inside a <Text>. */
export function SkedulEventName({ viewName, eventName }) {
  return (
    <>
      <Text style={styles.regular}>Calendar:</Text> <Text style={styles.bold}>{viewName || "Unnamed view"}</Text>
      <Text style={styles.regular}>, Event:</Text> <Text style={styles.bold}>{eventName || "Untitled event"}</Text>
    </>
  );
}

/**
 * "Skedul: Calendar: X, Event: Y" attribute badge (for ProfileItemAttributeBadges, beside Returnable) for an
 * offering with a Skedul event attached, from the names saved when the owner picked it
 * (profile_expertise_skedul_view_name / _event_name). null when no event is attached.
 */
export function getSkedulBadge(offering) {
  const viewName = offering?.profile_expertise_skedul_view_name;
  const eventName = offering?.profile_expertise_skedul_event_name;
  // Non-owners never receive the URL; has_skedul (or the saved names) says an event is attached.
  const attached =
    offering?.profile_expertise_skedul_url !== undefined
      ? !!offering.profile_expertise_skedul_url
      : !!Number(offering?.profile_expertise_has_skedul) || !!(viewName || eventName);
  if (!attached) return null;
  return { key: "skedul", label: "Skedul:", value: <SkedulEventName viewName={viewName} eventName={eventName} /> };
}

const styles = StyleSheet.create({
  bold: { fontWeight: "700" },
  regular: { fontWeight: "400" },
});
