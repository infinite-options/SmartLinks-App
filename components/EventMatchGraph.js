/**
 * Host only, on the event page: "Introductions map", a graph of the guests and everyone's 3 recommendations
 * (GET /api/v1/events/<uid>/matches/graph, event_matching.py). An arrow A -> B means "A should meet B"; its colour is
 * the match type and it's thicker for a higher score. When two people are recommended to each other there are two
 * arrows, one each way. Tap a person to see who they should meet and who should meet them.
 * Drawn with vis-network, like the Connect graph: an iframe on the web, a WebView on phones.
 * The host sees who and the match type, not the reasons (those come from each guest's own view of the profiles).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { fetchEventMatchGraph } from "../utils/feedEvents";

let WebViewComponent = null;
if (Platform.OS !== "web") {
  try {
    WebViewComponent = require("react-native-webview").WebView;
  } catch {
    WebViewComponent = null;
  }
}

const EVENT_COLOR = "#C2185B";
export const MATCH_COLORS = {
  mutual_opportunity: "#2E7D32",
  expertise_match: "#1565C0",
  strategic_introduction: "#E65100",
  collaboration: "#6A1B9A",
  shared_interest: "#00897B",
  new_connection: "#9E9E9E",
};
const LEGEND = [
  ["mutual_opportunity", "Mutual Opportunity"],
  ["expertise_match", "Expertise Match"],
  ["strategic_introduction", "Strategic Introduction"],
  ["collaboration", "Collaboration"],
  ["shared_interest", "Shared Interest"],
  ["new_connection", "New Connection"],
];

const fullName = (n) => [n?.first_name, n?.last_name].filter(Boolean).join(" ") || "Guest";
const initials = (n) => [n?.first_name, n?.last_name].map((s) => String(s || "").trim()[0] || "").join("").toUpperCase() || "?";

function graphHtml(data) {
  const nodes = (data.nodes || []).map((n) => {
    const base = { id: n.id, label: fullName(n), font: { size: 13, color: "#333" } };
    const border = n.checked_in ? EVENT_COLOR : "#BDBDBD";
    if (n.image) return { ...base, shape: "circularImage", image: n.image, size: 22, borderWidth: 3, color: { border } };
    return { ...base, shape: "circle", label: initials(n), title: fullName(n), font: { size: 14, color: "#fff" }, color: { background: n.checked_in ? "#8E24AA" : "#BDBDBD", border }, borderWidth: 3, margin: 10, name: fullName(n) };
  });
  // Circles show initials inside; the full name goes underneath as a caption (placed once the layout settles)
  const captions = (data.nodes || []).filter((n) => !n.image).map((n) => ({ id: `cap:${n.id}`, label: fullName(n), shape: "text", font: { size: 12, color: "#333" }, physics: false, fixed: false }));
  const edges = (data.edges || []).map((e, i) => ({
    id: i,
    from: e.from,
    to: e.to,
    arrows: { to: { enabled: true, scaleFactor: 0.7 } },
    color: { color: MATCH_COLORS[e.match_type] || "#9E9E9E", opacity: 0.9 },
    width: 1 + Math.round((Number(e.match_score) || 0) / 25),
    dashes: e.match_type === "new_connection",
    title: `${e.match_label} (${e.match_score})`,
    smooth: { enabled: true, type: "curvedCW", roundness: 0.18 },
  }));
  const payload = { nodes, captions, edges };
  const post =
    Platform.OS === "web"
      ? "window.parent.postMessage({ type: 'eventGraphClick', uid: id }, '*');"
      : "if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(String(id));";
  return `<!DOCTYPE html>
<html><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"/>
<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#fff}#g{width:100%;height:100%}</style>
<script src="https://unpkg.com/vis-network/standalone/umd/vis-network.min.js"></script>
</head><body><div id="g"></div>
<script>
(function(){
  var data = ${JSON.stringify(payload)};
  var nodes = new vis.DataSet(data.nodes);
  var edges = new vis.DataSet(data.edges);
  var net = new vis.Network(document.getElementById('g'), { nodes: nodes, edges: edges }, {
    layout: { randomSeed: 7, improvedLayout: true },
    physics: { solver: 'forceAtlas2Based', forceAtlas2Based: { gravitationalConstant: -80, springLength: 140, springConstant: 0.05 }, stabilization: { iterations: 250 } },
    interaction: { hover: true, tooltipDelay: 120, zoomView: true, dragView: true },
    nodes: { shapeProperties: { useBorderWithImage: true } }
  });
  // Name captions under the initials circles
  function placeCaptions(){
    var pos = net.getPositions(data.captions.map(function(c){ return c.id.slice(4); }));
    data.captions.forEach(function(c){
      var p = pos[c.id.slice(4)]; if (!p) return;
      var item = { id: c.id, label: c.label, shape: 'text', font: c.font, x: p.x, y: p.y + 38, physics: false, fixed: true };
      if (nodes.get(c.id)) nodes.update(item); else nodes.add(item);
    });
  }
  net.once('stabilizationIterationsDone', function(){ net.setOptions({ physics: false }); placeCaptions(); net.fit({ animation: { duration: 200 } }); });
  net.on('dragEnd', placeCaptions);
  net.on('click', function(p){
    var id = p && p.nodes && p.nodes[0];
    if (!id) return;
    if (String(id).indexOf('cap:') === 0) id = String(id).slice(4);
    ${post}
  });
  window.addEventListener('message', function(ev){ if (ev && ev.data && ev.data.type === 'fitGraph') net.fit({ animation: { duration: 200 } }); });
  window.addEventListener('resize', function(){ net.fit({ animation: false }); });
})();
</script></body></html>`;
}

export default function EventMatchGraph({ eventUid, navigation, darkMode }) {
  const [who, setWho] = useState("checked_in");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const containerRef = useRef(null);
  const iframeRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await fetchEventMatchGraph(eventUid, who));
    } catch (e) {
      setError(e?.message || "Couldn't load the introductions map.");
    } finally {
      setLoading(false);
    }
  }, [eventUid, who]);

  useEffect(() => {
    load();
  }, [load]);

  const html = useMemo(() => (data && (data.nodes || []).length >= 2 ? graphHtml(data) : ""), [data]);

  // Web: draw the graph in an iframe (same as the Connect graph)
  useEffect(() => {
    if (Platform.OS !== "web" || !html || typeof document === "undefined") return undefined;
    let raf = 0;
    const attach = () => {
      const el = containerRef.current;
      if (!el || !el.nodeName) {
        raf = requestAnimationFrame(attach);
        return;
      }
      while (el.firstChild) el.removeChild(el.firstChild);
      const iframe = document.createElement("iframe");
      iframe.setAttribute("srcDoc", html);
      iframe.setAttribute("title", "Introductions map");
      iframe.style.width = "100%";
      iframe.style.height = "100%";
      iframe.style.border = "none";
      iframeRef.current = iframe;
      el.appendChild(iframe);
    };
    attach();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      iframeRef.current = null;
    };
  }, [html]);

  useEffect(() => {
    if (Platform.OS !== "web") return undefined;
    const onMessage = (ev) => {
      if (ev?.data?.type === "eventGraphClick") setSelected(String(ev.data.uid));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const nodesById = useMemo(() => Object.fromEntries((data?.nodes || []).map((n) => [n.id, n])), [data]);
  const sel = selected && nodesById[selected];
  const outgoing = (data?.edges || []).filter((e) => e.from === selected).sort((a, b) => a.priority - b.priority);
  const incoming = (data?.edges || []).filter((e) => e.to === selected);
  const nodeCount = (data?.nodes || []).length;

  const fit = () => iframeRef.current?.contentWindow?.postMessage({ type: "fitGraph" }, "*");
  const openProfile = (uid) => navigation.navigate("Profile", { profile_uid: uid });

  const PersonLine = ({ uid, edge }) => (
    <TouchableOpacity style={styles.personLine} onPress={() => openProfile(uid)} accessibilityRole='button'>
      <View style={[styles.dot, { backgroundColor: MATCH_COLORS[edge.match_type] || "#9E9E9E" }]} />
      <Text style={[styles.personName, darkMode && styles.textLight]} numberOfLines={1}>
        {fullName(nodesById[uid])}
      </Text>
      <Text style={[styles.personType, { color: MATCH_COLORS[edge.match_type] || "#757575" }]}>
        {edge.match_label} · {edge.match_score}
      </Text>
    </TouchableOpacity>
  );

  return (
    <View style={[styles.card, darkMode && styles.cardDark]}>
      <View style={styles.rowBetween}>
        <Text style={[styles.title, darkMode && styles.textLight]}>Introductions map</Text>
        <TouchableOpacity onPress={load} disabled={loading} style={styles.linkBtn} accessibilityRole='button'>
          <Ionicons name='refresh' size={16} color={EVENT_COLOR} />
          <Text style={styles.linkText}>Refresh</Text>
        </TouchableOpacity>
      </View>
      <Text style={[styles.muted, darkMode && styles.textMuted]}>Each guest's 3 recommended people. An arrow A → B means A should meet B. Tap a person for details.</Text>

      <View style={styles.toggle}>
        {[
          ["checked_in", "Checked in"],
          ["confirmed", "All confirmed"],
        ].map(([key, label]) => (
          <TouchableOpacity key={key} style={[styles.toggleBtn, who === key && styles.toggleOn]} onPress={() => { setSelected(null); setWho(key); }} accessibilityRole='button'>
            <Text style={[styles.toggleText, who === key && styles.toggleTextOn]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading && !data ? (
        <ActivityIndicator color={EVENT_COLOR} style={{ marginVertical: 20 }} />
      ) : error ? (
        <Text style={styles.error}>{error}</Text>
      ) : nodeCount < 2 ? (
        <Text style={[styles.muted, darkMode && styles.textMuted]}>
          {who === "checked_in" ? "The map appears once at least 2 guests have checked in. Switch to “All confirmed” to preview it now." : "The map appears once at least 2 guests are confirmed."}
        </Text>
      ) : (
        <>
          <View style={styles.graphBox}>
            {Platform.OS === "web" ? (
              <View ref={containerRef} style={styles.graph} />
            ) : WebViewComponent ? (
              <WebViewComponent style={styles.graph} originWhitelist={["*"]} source={{ html }} javaScriptEnabled onMessage={(e) => setSelected(String(e?.nativeEvent?.data || ""))} />
            ) : (
              <Text style={styles.error}>The map needs react-native-webview on phones.</Text>
            )}
            {Platform.OS === "web" && (
              <TouchableOpacity style={styles.fitBtn} onPress={fit} accessibilityRole='button' accessibilityLabel='Fit the map'>
                <Ionicons name='locate-outline' size={18} color='#3F51B5' />
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.legend}>
            {LEGEND.map(([key, label]) => (
              <View key={key} style={styles.legendItem}>
                <View style={[styles.legendLine, { backgroundColor: MATCH_COLORS[key] }]} />
                <Text style={[styles.legendText, darkMode && styles.textMuted]}>{label}</Text>
              </View>
            ))}
            {who === "confirmed" && (
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: "#BDBDBD" }]} />
                <Text style={[styles.legendText, darkMode && styles.textMuted]}>Not checked in yet</Text>
              </View>
            )}
          </View>

          {sel ? (
            <View style={[styles.panel, darkMode && styles.panelDark]}>
              <View style={styles.rowBetween}>
                <Text style={[styles.panelTitle, darkMode && styles.textLight]}>{fullName(sel)}</Text>
                <TouchableOpacity onPress={() => setSelected(null)} accessibilityLabel='Close'>
                  <Ionicons name='close' size={18} color='#888' />
                </TouchableOpacity>
              </View>
              <Text style={styles.panelLabel}>Should meet</Text>
              {outgoing.length ? outgoing.map((e) => <PersonLine key={`o${e.to}`} uid={e.to} edge={e} />) : <Text style={styles.muted}>No one yet.</Text>}
              <Text style={styles.panelLabel}>Recommended to</Text>
              {incoming.length ? incoming.map((e) => <PersonLine key={`i${e.from}`} uid={e.from} edge={e} />) : <Text style={styles.muted}>No one yet.</Text>}
            </View>
          ) : (
            <Text style={[styles.muted, darkMode && styles.textMuted]}>
              {nodeCount} guests · {(data?.edges || []).length} recommendations
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: "#fff", borderRadius: 16, padding: 16, gap: 10 },
  cardDark: { backgroundColor: "#1e1e1e" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { fontSize: 17, fontWeight: "700", color: "#222" },
  linkBtn: { flexDirection: "row", alignItems: "center", gap: 5 },
  linkText: { color: EVENT_COLOR, fontWeight: "600", fontSize: 13 },
  muted: { fontSize: 13, color: "#777" },
  error: { fontSize: 14, color: "#C62828" },
  toggle: { flexDirection: "row", gap: 8 },
  toggleBtn: { borderWidth: 1, borderColor: "#ddd", borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  toggleOn: { backgroundColor: EVENT_COLOR, borderColor: EVENT_COLOR },
  toggleText: { fontSize: 13, color: "#555", fontWeight: "600" },
  toggleTextOn: { color: "#fff" },
  graphBox: { height: 460, borderRadius: 12, borderWidth: 1, borderColor: "#eee", overflow: "hidden", backgroundColor: "#fff" },
  graph: { flex: 1, width: "100%", height: "100%" },
  fitBtn: { position: "absolute", top: 10, right: 10, width: 36, height: 36, borderRadius: 18, backgroundColor: "#fff", borderWidth: 1, borderColor: "#ddd", alignItems: "center", justifyContent: "center" },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendLine: { width: 18, height: 3, borderRadius: 2 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendText: { fontSize: 12, color: "#555" },
  panel: { borderRadius: 12, backgroundColor: "#FAFAFA", padding: 12, gap: 6 },
  panelDark: { backgroundColor: "#2a2a2a" },
  panelTitle: { fontSize: 15, fontWeight: "700", color: "#222" },
  panelLabel: { fontSize: 11, fontWeight: "700", color: "#888", textTransform: "uppercase", marginTop: 4 },
  personLine: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 3 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  personName: { fontSize: 14, color: "#222", fontWeight: "600", flexShrink: 1 },
  personType: { fontSize: 12, marginLeft: "auto" },
  textLight: { color: "#eee" },
  textMuted: { color: "#bbb" },
});
