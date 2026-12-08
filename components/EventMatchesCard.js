/**
 * "People to meet" on the event page, for a guest who has checked in: their 3 best people to meet among the other
 * guests who are here (GET /api/v1/events/<uid>/matches, event_matching.py).
 * Each recommendation shows its match score, type (Mutual Opportunity, Expertise Match, Strategic Introduction,
 * Collaboration, Shared Interest), why they should meet and the evidence, with View profile and Message.
 * Below the top 3, "Everyone else here" lists the other checked-in guests in the same order of priority.
 * Refresh picks up people who checked in since.
 */
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Image, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { fetchEventMatches } from "../utils/feedEvents";

const EVENT_COLOR = "#C2185B";
const TYPE_STYLE = {
  mutual_opportunity: { color: "#2E7D32", bg: "#E8F5E9", icon: "swap-horizontal" },
  expertise_match: { color: "#1565C0", bg: "#E3F2FD", icon: "bulb-outline" },
  collaboration: { color: "#6A1B9A", bg: "#F3E5F5", icon: "construct-outline" },
  strategic_introduction: { color: "#E65100", bg: "#FFF3E0", icon: "git-network-outline" },
  shared_interest: { color: "#00695C", bg: "#E0F2F1", icon: "people-outline" },
  new_connection: { color: "#616161", bg: "#EEEEEE", icon: "hand-right-outline" },
};
const SCORE_COLOR = { high: "#2E7D32", medium: "#F57C00", low: "#757575" };
const REASON_ICONS = {
  offers: "gift-outline",
  needs: "hand-left-outline",
  background: "briefcase-outline",
  intro: "git-network-outline",
  professional: "business-outline",
  shared: "heart-outline",
  connected: "link-outline",
};

function Avatar({ person, small }) {
  const initials = [person.first_name, person.last_name].map((s) => String(s || "").trim()[0] || "").join("").toUpperCase() || "?";
  const size = small ? styles.avatarSmall : null;
  if (person.image) return <Image source={{ uri: person.image }} style={[styles.avatar, size]} />;
  return (
    <View style={[styles.avatar, size, styles.avatarEmpty]}>
      <Text style={styles.avatarInitials}>{initials}</Text>
    </View>
  );
}

export default function EventMatchesCard({ eventUid, navigation, darkMode }) {
  const [data, setData] = useState(null); // { recommendations, here_count, me }
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await fetchEventMatches(eventUid));
    } catch (e) {
      setError(e?.message || "Couldn't load your matches.");
    } finally {
      setLoading(false);
    }
  }, [eventUid]);

  useEffect(() => {
    load();
  }, [load]);

  const openProfile = (uid) => navigation.navigate("Profile", { profile_uid: uid });
  const openChat = (m) =>
    navigation.navigate("Chat", {
      other_uid: m.person_id,
      other_name: [m.first_name, m.last_name].filter(Boolean).join(" ") || "Chat",
      other_image: m.image || null,
    });

  const recs = data?.recommendations || [];
  const others = data?.others || []; // everyone else who's checked in, same order of priority
  const me = data?.me || {};
  const missing = [!me.has_offerings && "what you offer", !me.has_wishes && "what you need", !me.has_interests && "your interests"].filter(Boolean);

  return (
    <View style={[styles.card, darkMode && styles.cardDark]}>
      <View style={styles.rowBetween}>
        <Text style={[styles.title, darkMode && styles.textLight]}>People to meet</Text>
        <TouchableOpacity onPress={load} disabled={loading} style={styles.linkBtn} accessibilityRole='button' accessibilityLabel='Refresh matches'>
          <Ionicons name='refresh' size={16} color={EVENT_COLOR} />
          <Text style={styles.linkText}>Refresh</Text>
        </TouchableOpacity>
      </View>
      <Text style={[styles.muted, darkMode && styles.textMuted]}>Your best introductions among the guests who have checked in.</Text>

      {loading && !data ? (
        <ActivityIndicator color={EVENT_COLOR} style={{ marginVertical: 12 }} />
      ) : error ? (
        <Text style={styles.error}>{error}</Text>
      ) : !data?.here_count ? (
        <Text style={[styles.empty, darkMode && styles.textMuted]}>No one else has checked in yet. Refresh as people arrive.</Text>
      ) : !recs.length ? (
        <Text style={[styles.empty, darkMode && styles.textMuted]}>
          No strong matches yet among the {data.here_count} {data.here_count === 1 ? "guest" : "guests"} here. Refresh as more people arrive.
        </Text>
      ) : (
        recs.map((m) => {
          const type = TYPE_STYLE[m.match_type] || TYPE_STYLE.shared_interest;
          const name = [m.first_name, m.last_name].filter(Boolean).join(" ") || "Guest";
          const kinds = m.reason_kinds || [];
          return (
            <View key={m.person_id} style={[styles.match, darkMode && styles.matchDark]}>
              <TouchableOpacity style={styles.head} onPress={() => openProfile(m.person_id)} accessibilityRole='button'>
                <Avatar person={m} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.name, darkMode && styles.textLight]} numberOfLines={1}>
                    {name}
                  </Text>
                  {!!m.tag_line && (
                    <Text style={[styles.muted, darkMode && styles.textMuted]} numberOfLines={1}>
                      {m.tag_line}
                    </Text>
                  )}
                  <View style={styles.pills}>
                    <View style={[styles.pill, { backgroundColor: type.bg }]}>
                      <Ionicons name={type.icon} size={11} color={type.color} />
                      <Text style={[styles.pillText, { color: type.color }]}>{m.match_label}</Text>
                    </View>
                    {m.level === "mutual" && (
                      <View style={[styles.pill, styles.bothPill]}>
                        <Text style={[styles.pillText, styles.bothPillText]}>Both ways</Text>
                      </View>
                    )}
                    {!!m.group && (
                      <View style={[styles.pill, styles.groupPill]}>
                        <Text style={[styles.pillText, styles.groupPillText]}>{m.group}</Text>
                      </View>
                    )}
                  </View>
                </View>
                <View style={[styles.score, { borderColor: SCORE_COLOR[m.confidence] || SCORE_COLOR.low }]} accessibilityLabel={`Match score ${m.match_score}`}>
                  <Text style={[styles.scoreNum, { color: SCORE_COLOR[m.confidence] || SCORE_COLOR.low }]}>{m.match_score}</Text>
                </View>
              </TouchableOpacity>

              <Text style={[styles.why, darkMode && styles.textLight]}>{m.why}</Text>

              {(m.reasons || []).length > 0 && (
                <View style={styles.evidence}>
                  {(m.reasons || []).map((text, j) => (
                    <View key={j} style={styles.reason}>
                      <Ionicons name={REASON_ICONS[kinds[j]] || "checkmark-outline"} size={14} color={darkMode ? "#bbb" : "#666"} style={{ marginTop: 2 }} />
                      <Text style={[styles.reasonText, darkMode && styles.textMuted]}>{text}</Text>
                    </View>
                  ))}
                </View>
              )}

              <View style={styles.actions}>
                <TouchableOpacity style={[styles.btn, styles.btnOutline]} onPress={() => openProfile(m.person_id)} accessibilityRole='button'>
                  <Ionicons name='person-outline' size={15} color={EVENT_COLOR} />
                  <Text style={styles.btnOutlineText}>View profile</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.btn, styles.btnFill]} onPress={() => openChat(m)} accessibilityRole='button'>
                  <Ionicons name='chatbubble-ellipses-outline' size={15} color='#fff' />
                  <Text style={styles.btnFillText}>Message</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })
      )}

      {others.length > 0 && (
        <View style={styles.othersBox}>
          <Text style={[styles.othersTitle, darkMode && styles.textLight]}>Everyone else here</Text>
          {others.map((m) => {
            const type = TYPE_STYLE[m.match_type] || null;
            const name = [m.first_name, m.last_name].filter(Boolean).join(" ") || "Guest";
            return (
              <TouchableOpacity key={m.person_id} style={[styles.otherRow, darkMode && styles.otherRowDark]} onPress={() => openProfile(m.person_id)} accessibilityRole='button'>
                <Avatar person={m} small />
                <View style={{ flex: 1 }}>
                  <View style={styles.otherHead}>
                    <Text style={[styles.otherName, darkMode && styles.textLight]} numberOfLines={1}>
                      {name}
                    </Text>
                    {type ? (
                      <View style={[styles.pill, { backgroundColor: type.bg }]}>
                        <Text style={[styles.pillText, { color: type.color }]}>{m.match_label}</Text>
                      </View>
                    ) : (
                      <Text style={styles.noMatch}>No match yet</Text>
                    )}
                  </View>
                  {!!m.why && (
                    <Text style={[styles.otherWhy, darkMode && styles.textMuted]} numberOfLines={2}>
                      {m.why}
                    </Text>
                  )}
                </View>
                {!!m.match_score && <Text style={[styles.otherScore, { color: SCORE_COLOR[m.confidence] || SCORE_COLOR.low }]}>{m.match_score}</Text>}
                <TouchableOpacity onPress={() => openChat(m)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityRole='button' accessibilityLabel={`Message ${name}`}>
                  <Ionicons name='chatbubble-ellipses-outline' size={20} color={EVENT_COLOR} />
                </TouchableOpacity>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {!!data && missing.length > 0 && (
        <TouchableOpacity style={styles.tip} onPress={() => navigation.navigate("EditProfile")} accessibilityRole='button'>
          <Ionicons name='bulb-outline' size={16} color='#8D6E00' />
          <Text style={styles.tipText}>Add {missing.length > 1 ? missing.slice(0, -1).join(", ") + " and " + missing[missing.length - 1] : missing[0]} to your profile to get better matches.</Text>
          <Ionicons name='chevron-forward' size={16} color='#8D6E00' />
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: "#fff", borderRadius: 16, padding: 16, gap: 10, borderWidth: 2, borderColor: "#F8BBD0" },
  cardDark: { backgroundColor: "#1e1e1e", borderColor: "#5c2a3e" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { fontSize: 17, fontWeight: "700", color: "#222" },
  linkBtn: { flexDirection: "row", alignItems: "center", gap: 5 },
  linkText: { color: EVENT_COLOR, fontWeight: "600", fontSize: 13 },
  muted: { fontSize: 13, color: "#777" },
  empty: { fontSize: 14, color: "#555", paddingVertical: 6 },
  error: { fontSize: 14, color: "#C62828" },
  match: { borderRadius: 12, backgroundColor: "#FAFAFA", padding: 12, gap: 8 },
  matchDark: { backgroundColor: "#2a2a2a" },
  head: { flexDirection: "row", alignItems: "center", gap: 12 },
  avatar: { width: 48, height: 48, borderRadius: 24 },
  avatarEmpty: { backgroundColor: "#eee", alignItems: "center", justifyContent: "center" },
  avatarInitials: { fontWeight: "700", color: "#666" },
  name: { fontSize: 16, fontWeight: "700", color: "#222" },
  pills: { flexDirection: "row", gap: 6, marginTop: 4, flexWrap: "wrap" },
  pill: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 11, fontWeight: "700" },
  bothPill: { backgroundColor: "#E8F5E9" },
  bothPillText: { color: "#2E7D32" },
  groupPill: { backgroundColor: "#FCE4EC" },
  groupPillText: { color: EVENT_COLOR },
  score: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  scoreNum: { fontSize: 16, fontWeight: "800" },
  why: { fontSize: 14, color: "#222", lineHeight: 20, fontWeight: "600" },
  evidence: { gap: 4 },
  reason: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  reasonText: { flex: 1, fontSize: 13, color: "#555", lineHeight: 18 },
  actions: { flexDirection: "row", gap: 8, marginTop: 2 },
  btn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 20, paddingVertical: 9 },
  btnOutline: { borderWidth: 1.5, borderColor: EVENT_COLOR },
  btnOutlineText: { color: EVENT_COLOR, fontWeight: "700", fontSize: 14 },
  btnFill: { backgroundColor: EVENT_COLOR },
  btnFillText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  othersBox: { gap: 6, marginTop: 4 },
  othersTitle: { fontSize: 15, fontWeight: "700", color: "#222", marginBottom: 2 },
  otherRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, backgroundColor: "#FAFAFA" },
  otherRowDark: { backgroundColor: "#2a2a2a" },
  avatarSmall: { width: 36, height: 36, borderRadius: 18 },
  otherHead: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  otherName: { fontSize: 14, fontWeight: "700", color: "#222", flexShrink: 1 },
  otherWhy: { fontSize: 12, color: "#666", marginTop: 2, lineHeight: 16 },
  otherScore: { fontSize: 14, fontWeight: "800", minWidth: 22, textAlign: "right" },
  noMatch: { fontSize: 11, color: "#999" },
  tip: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#FFF8E1", borderRadius: 10, padding: 10 },
  tipText: { flex: 1, color: "#8D6E00", fontSize: 13 },
  textLight: { color: "#eee" },
  textMuted: { color: "#bbb" },
});
