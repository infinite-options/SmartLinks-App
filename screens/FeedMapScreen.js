/**
 * Feed map, Snapchat / Instagram style: full-screen map with each poster's photo as a pin
 * (merged into count bubbles when crowded) and a swipeable row of post cards at the bottom that
 * stays in sync with the selected pin. Floating controls: Back, Offering / Seeking, Show all,
 * Recenter, and "Search this area" after you move the map.
 *
 * Opened from the Feed's map button with route.params.feedQuery (the Feed's own query string:
 * search, filters, scope), so the map shows the same posts. Data: GET /api/v1/feed.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Image, Platform, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import BottomNavBar from "../components/BottomNavBar";
import FeedMapView from "../components/FeedMapView";
import { FEED_ENDPOINT } from "../apiConfig";
import { useDarkMode } from "../contexts/DarkModeContext";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { openPostDetail } from "../utils/feedPost";
import { connectionLabel, formatAgo, formatMiles, formatPrice } from "../utils/feedFormat";
import { milesBetween, postCoords } from "../utils/feedMapClusters";
import { getCitySuggestions, getPlaceAddressDetails } from "../utils/googlePlaces";
import * as Location from "expo-location";

const PURPLE = "#9C45F7";
const KIND_COLORS = { offering: { bg: "#E8F5E9", fg: "#2E7D32" }, seeking: { bg: "#E3F2FD", fg: "#1565C0" } };
const PAGE_LIMIT = 50; // the Feed API's page size cap
const MAX_PAGES = 6; // up to 300 posts on the map
const SAME_SPOT_RADIUS = 0.00035; // ~40 m: posts at the exact same spot are fanned out around it
const keyOf = (p) => `${p.kind}-${p.uid}`;
const NAV_BAR_HEIGHT = 64; // BottomNavBar floats over the screen; the cards sit above it

// Posts saved with a city but no address have no coordinates. Place them at the city's centre.
// Looked up once per city per app session.
const cityCoordsCache = new Map(); // "san jose, ca" -> { lat, lng } | null
const cityKey = (p) => [p.city, p.state].filter(Boolean).join(", ").trim().toLowerCase();
async function lookupCity(key) {
  if (cityCoordsCache.has(key)) return cityCoordsCache.get(key);
  let coords = null;
  try {
    const [first] = await getCitySuggestions(key);
    if (first?.place_id) {
      const pd = await getPlaceAddressDetails(first.place_id);
      if (Number.isFinite(Number(pd?.lat)) && Number.isFinite(Number(pd?.lng))) coords = { lat: Number(pd.lat), lng: Number(pd.lng) };
    }
  } catch (e) {
    console.warn("FeedMap city lookup failed:", key, e);
  }
  cityCoordsCache.set(key, coords);
  return coords;
}

function kindsFromQuery(query) {
  const k = new URLSearchParams(query || "").get("kind") || "all";
  return { offering: k !== "seeking", seeking: k !== "offering" };
}

function MapCard({ post, width, selected, origin, darkMode, onPress }) {
  const name = [post.first_name, post.last_name].filter(Boolean).join(" ") || "SmartLinks360 member";
  const coords = Number.isFinite(post._lat) ? { lat: post._lat, lng: post._lng } : postCoords(post);
  const miles = origin && coords && !post._approx ? milesBetween(origin.lat, origin.lng, coords.lat, coords.lng) : null;
  const where = [[post.city, post.state].filter(Boolean).join(", "), formatMiles(miles)].filter(Boolean).join(" · ");
  const price = formatPrice(post.cost);
  const connection = post.is_own ? "Your post" : connectionLabel(post);
  const colors = KIND_COLORS[post.kind];
  return (
    <TouchableOpacity activeOpacity={Platform.OS === "web" ? 1 : 0.9} onPress={onPress} style={[styles.card, { width }, selected && styles.cardSelected, darkMode && styles.cardDark]}>
      <View style={styles.cardTop}>
        {post.profile_image ? (
          <Image source={{ uri: post.profile_image }} style={styles.avatar} />
        ) : (
          <View style={[styles.avatar, styles.avatarEmpty]}>
            <Text style={styles.avatarInitial}>{(post.first_name || "?").slice(0, 1).toUpperCase()}</Text>
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.name, darkMode && styles.textLight]} numberOfLines={1}>
            {name}
            {!!formatAgo(post.age_seconds) && <Text style={styles.muted}> · {formatAgo(post.age_seconds)}</Text>}
          </Text>
          {!!connection && (
            <Text style={styles.connection} numberOfLines={1}>
              {connection}
            </Text>
          )}
        </View>
        <View style={[styles.kindBadge, { backgroundColor: colors.bg }]}>
          <Text style={[styles.kindBadgeText, { color: colors.fg }]}>{post.kind === "offering" ? "Offering" : "Seeking"}</Text>
        </View>
      </View>
      <Text style={[styles.title, darkMode && styles.textLight]} numberOfLines={1}>
        {post.title || "Untitled"}
      </Text>
      <View style={styles.facts}>
        {!!price && <Text style={[styles.price, darkMode && styles.textLight]}>{post.kind === "seeking" ? `Budget ${price}` : price}</Text>}
        {!!where && (
          <Text style={styles.muted} numberOfLines={1}>
            {where}
          </Text>
        )}
      </View>
    </TouchableOpacity>
  );
}

export default function FeedMapScreen({ navigation, route }) {
  const { darkMode } = useDarkMode();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const baseQuery = route.params?.feedQuery || "";
  const [kinds, setKinds] = useState(() => kindsFromQuery(baseQuery));
  const [posts, setPosts] = useState([]); // every matching post that has a place, with _lat / _lng
  const [home, setHome] = useState(route.params?.origin || null); // home location on the profile
  const [here, setHere] = useState(null); // device location, used when there's no home location
  const [area, setArea] = useState(null); // { lat, lng, radiusMiles } after "Search this area"
  const [pendingArea, setPendingArea] = useState(null); // shown as "Search this area"
  const [selectedKey, setSelectedKey] = useState(null);
  const [fitToken, setFitToken] = useState(0); // bumps after each load so the map fits all pins
  const [loading, setLoading] = useState(true);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState("");
  const mapRef = useRef(null);
  const listRef = useRef(null);
  const requestId = useRef(0);
  const me = home || here; // the blue dot

  const cardWidth = Math.min(320, width - 64);
  const snap = cardWidth + 12;

  // Loads every matching post once (the Feed's search and filters). "Search this area" doesn't reload:
  // it narrows these posts to the visible area, so posts placed by city name are included too.
  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams(baseQuery);
      params.set("kind", kinds.offering && kinds.seeking ? "all" : kinds.offering ? "offering" : "seeking");
      params.set("limit", String(PAGE_LIMIT));
      let all = [];
      let data = {};
      for (let page = 0; page < MAX_PAGES; page++) {
        params.set("page", String(page));
        const res = await fetch(`${FEED_ENDPOINT}?${params.toString()}`);
        data = await res.json().catch(() => ({}));
        if (id !== requestId.current) return;
        if (!res.ok) throw new Error(data?.message || "Couldn't load the map.");
        all = all.concat(data.items || []);
        if (!data.has_more) break;
      }
      const seen = new Set();
      const unique = all.filter((p) => !seen.has(keyOf(p)) && seen.add(keyOf(p)));
      // Exact location first; otherwise the centre of the post's city.
      const cities = [...new Set(unique.filter((p) => !postCoords(p) && cityKey(p)).map(cityKey))].slice(0, 25);
      await Promise.all(cities.map(lookupCity));
      if (id !== requestId.current) return;
      const located = unique
        .map((p) => {
          const c = postCoords(p) || cityCoordsCache.get(cityKey(p));
          return c ? { ...p, _lat: c.lat, _lng: c.lng, _approx: !postCoords(p) } : null;
        })
        .filter(Boolean);
      setPosts(located);
      if (data.origin) setHome(data.origin);
      setArea(null);
      setPendingArea(null);
      setFitToken((t) => t + 1);
    } catch (e) {
      if (id === requestId.current) setError(e instanceof TypeError ? "Couldn't reach the server." : e.message);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [baseQuery, kinds]);

  useEffect(() => {
    load();
  }, [load]);

  // No home location on the profile: use where the device is (asks permission once).
  const locate = useCallback(async ({ center = false } = {}) => {
    if (home) {
      if (center) mapRef.current?.focus(home.lat, home.lng, 13);
      return;
    }
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") return;
      const pos = await Location.getCurrentPositionAsync({});
      const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setHere(loc);
      if (center) mapRef.current?.focus(loc.lat, loc.lng, 13);
    } catch (e) {
      console.warn("FeedMap: couldn't get the device location", e);
    } finally {
      setLocating(false);
    }
  }, [home]);
  useEffect(() => {
    if (!loading && !home && !here) locate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, home]);

  // One pin per post (all posts, always). Posts at the exact same spot are fanned out in a small circle.
  const pins = useMemo(() => {
    const bySpot = new Map();
    posts.forEach((p) => {
      const spot = `${p._lat.toFixed(5)},${p._lng.toFixed(5)}`;
      if (!bySpot.has(spot)) bySpot.set(spot, []);
      bySpot.get(spot).push(p);
    });
    const out = [];
    bySpot.forEach((group) => {
      group.forEach((p, i) => {
        let lat = p._lat;
        let lng = p._lng;
        if (group.length > 1) {
          const angle = (2 * Math.PI * i) / group.length;
          const r = SAME_SPOT_RADIUS * (group.length > 8 ? 1 + Math.floor(i / 8) * 0.6 : 1);
          lat += r * Math.sin(angle);
          lng += (r * Math.cos(angle)) / Math.cos((lat * Math.PI) / 180);
        }
        out.push({ key: keyOf(p), lat, lng, kind: p.kind, image: p.profile_image || null, initial: (p.first_name || "?").slice(0, 1).toUpperCase() });
      });
    });
    return out;
  }, [posts]);
  const pinByKey = useMemo(() => new Map(pins.map((pin) => [pin.key, pin])), [pins]);

  // The cards: every post, or after "Search this area" the posts in that area, nearest first.
  const cards = useMemo(() => {
    if (!area) return posts;
    return posts
      .map((p) => ({ p, d: milesBetween(area.lat, area.lng, p._lat, p._lng) }))
      .filter(({ d }) => d <= area.radiusMiles)
      .sort((a, b) => a.d - b.d)
      .map(({ p }) => p);
  }, [posts, area]);

  // Pin tapped: select it and bring its card into view (if it's outside the searched area, show all cards again).
  const selectPin = (key) => {
    setSelectedKey(key);
    let list = cards;
    if (!cards.some((p) => keyOf(p) === key)) {
      setArea(null);
      list = posts;
    }
    const i = list.findIndex((p) => keyOf(p) === key);
    if (i >= 0) setTimeout(() => listRef.current?.scrollToOffset({ offset: i * snap, animated: true }), 0);
  };
  // Card swiped into view: select it and pan the map to it.
  const settleAt = (x) => {
    const post = cards[Math.max(0, Math.min(cards.length - 1, Math.round(x / snap)))];
    if (!post || keyOf(post) === selectedKey) return;
    setSelectedKey(keyOf(post));
    const pin = pinByKey.get(keyOf(post));
    if (pin) mapRef.current?.focus(pin.lat, pin.lng);
  };
  const onCardSettled = (e) => settleAt(e.nativeEvent.contentOffset.x);
  // Browsers don't send "momentum ended": treat a short pause in scrolling as settled.
  const scrollTimer = useRef(null);
  const onCardScroll = (e) => {
    if (Platform.OS !== "web") return;
    const x = e.nativeEvent.contentOffset.x;
    clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => settleAt(x), 160);
  };
  useEffect(() => () => clearTimeout(scrollTimer.current), []);
  // A bubble that can't split further: jump to its first post.
  const pressCluster = (items, canZoom) => {
    if (!canZoom && items[0]) selectPin(items[0].key);
  };
  const toggleKind = (key) =>
    setKinds((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      return next.offering || next.seeking ? next : prev;
    });
  const showAll = () => {
    setArea(null);
    setPendingArea(null);
    mapRef.current?.showAll();
  };

  return (
    <SafeAreaView style={[styles.container, darkMode && styles.containerDark]} edges={["top", "left", "right"]}>
      <View style={styles.mapWrap}>
        <FeedMapView
          ref={mapRef}
          pins={pins}
          selectedKey={selectedKey}
          origin={me}
          fitToken={fitToken}
          onSelectPin={selectPin}
          onPressCluster={pressCluster}
          onAreaChange={(a, byUser) => byUser && setPendingArea(a)}
        />

        {/* Floating top controls */}
        <View style={styles.topBar} pointerEvents='box-none'>
          <TouchableOpacity style={styles.roundButton} onPress={() => navigation.goBack()} accessibilityLabel='Back to Feed'>
            <Ionicons name='chevron-back' size={22} color='#222' />
          </TouchableOpacity>
          <View style={styles.chips}>
            {[
              ["offering", "Offering"],
              ["seeking", "Seeking"],
            ].map(([key, label]) => (
              <TouchableOpacity key={key} style={[styles.chip, kinds[key] && styles.chipOn]} onPress={() => toggleKind(key)} accessibilityRole='button' accessibilityState={{ selected: kinds[key] }}>
                <Text style={[styles.chipText, kinds[key] && styles.chipTextOn]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <View style={styles.sideButtons}>
            <TouchableOpacity style={styles.pillButton} onPress={() => locate({ center: true })} accessibilityRole='button' accessibilityLabel={home ? "Go to my home" : "Go to my location"}>
              {locating ? <ActivityIndicator size='small' color={PURPLE} /> : <Ionicons name='locate' size={16} color='#222' />}
              <Text style={styles.pillButtonText}>{home ? "Home" : "Me"}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.pillButton} onPress={showAll} accessibilityRole='button' accessibilityLabel='Show all posts'>
              <Ionicons name='scan-outline' size={16} color='#222' />
              <Text style={styles.pillButtonText}>All</Text>
            </TouchableOpacity>
          </View>
        </View>

        {!!pendingArea && (
          <TouchableOpacity
            style={styles.searchArea}
            onPress={() => {
              setArea(pendingArea);
              setPendingArea(null);
              setSelectedKey(null);
              setTimeout(() => listRef.current?.scrollToOffset({ offset: 0, animated: false }), 0);
            }}
            accessibilityRole='button'
          >
            <Ionicons name='search' size={14} color='#fff' />
            <Text style={styles.searchAreaText}>Search this area</Text>
          </TouchableOpacity>
        )}

        {loading && (
          <View style={styles.loading} pointerEvents='none'>
            <ActivityIndicator color={PURPLE} />
          </View>
        )}

        {/* Bottom card row */}
        <View style={[styles.bottom, { bottom: NAV_BAR_HEIGHT + insets.bottom + 12 }]} pointerEvents='box-none'>
          {!loading && !cards.length ? (
            <View style={[styles.emptyCard, darkMode && styles.cardDark]}>
              <Text style={[styles.emptyText, darkMode && styles.textLight]}>
                {error || (area ? "No posts in this area." : "None of these posts have a location to show.")}
              </Text>
              {!!area && !error && (
                <TouchableOpacity onPress={showAll} accessibilityRole='button'>
                  <Text style={styles.emptyAction}>Show all posts</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            <FlatList
              ref={listRef}
              data={cards}
              horizontal
              keyExtractor={keyOf}
              showsHorizontalScrollIndicator={false}
              snapToInterval={snap}
              decelerationRate='fast'
              contentContainerStyle={{ paddingHorizontal: (width - cardWidth) / 2, gap: 12 }}
              onMomentumScrollEnd={onCardSettled}
              onScroll={onCardScroll}
              scrollEventThrottle={32}
              getItemLayout={(_, i) => ({ length: snap, offset: snap * i, index: i })}
              renderItem={({ item }) => (
                <MapCard post={item} width={cardWidth} selected={keyOf(item) === selectedKey} origin={me} darkMode={darkMode} onPress={() => openPostDetail(navigation, item)} />
              )}
            />
          )}
        </View>
      </View>
      <BottomNavBar navigation={navigation} />
    </SafeAreaView>
  );
}

const shadow = { shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 5 };

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  containerDark: { backgroundColor: "#121212" },
  mapWrap: { flex: 1, overflow: "hidden" },
  topBar: { zIndex: 10, position: "absolute", top: 12, left: 12, right: 12, flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" },
  roundButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", ...shadow },
  sideButtons: { gap: 8, alignItems: "flex-end" },
  pillButton: { flexDirection: "row", alignItems: "center", gap: 5, height: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: "#fff", ...shadow },
  pillButtonText: { fontSize: 13, fontWeight: "600", color: "#222" },
  chips: { flexDirection: "row", gap: 6, backgroundColor: "#fff", borderRadius: 22, padding: 4, ...shadow },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18 },
  chipOn: { backgroundColor: PURPLE },
  chipText: { fontSize: 13, fontWeight: "600", color: "#333" },
  chipTextOn: { color: "#fff" },
  searchArea: { zIndex: 10, position: "absolute", top: 66, alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#222", paddingHorizontal: 16, paddingVertical: 9, borderRadius: 20, ...shadow },
  searchAreaText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  loading: { zIndex: 10, position: "absolute", top: 70, alignSelf: "center", backgroundColor: "#fff", borderRadius: 18, padding: 8, ...shadow },
  bottom: { zIndex: 10, position: "absolute", left: 0, right: 0, bottom: 16 },
  card: { backgroundColor: "#fff", borderRadius: 16, padding: 12, gap: 6, borderWidth: 2, borderColor: "transparent", ...shadow },
  cardSelected: { borderColor: PURPLE },
  cardDark: { backgroundColor: "#1e1e1e" },
  cardTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  avatar: { width: 34, height: 34, borderRadius: 17 },
  avatarEmpty: { backgroundColor: "#eee", alignItems: "center", justifyContent: "center" },
  avatarInitial: { fontWeight: "700", color: "#555" },
  name: { fontSize: 13, fontWeight: "700", color: "#222" },
  muted: { fontSize: 12, color: "#777", fontWeight: "400", flexShrink: 1 },
  connection: { fontSize: 11, color: PURPLE, fontWeight: "600" },
  kindBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  kindBadgeText: { fontSize: 11, fontWeight: "700" },
  title: { fontSize: 15, fontWeight: "700", color: "#111" },
  facts: { flexDirection: "row", alignItems: "center", gap: 8 },
  price: { fontSize: 13, fontWeight: "700", color: "#222" },
  textLight: { color: "#eee" },
  emptyCard: { marginHorizontal: 24, backgroundColor: "#fff", borderRadius: 16, padding: 16, ...shadow },
  emptyText: { textAlign: "center", color: "#555" },
  emptyAction: { textAlign: "center", color: PURPLE, fontWeight: "700", marginTop: 8 },
});
