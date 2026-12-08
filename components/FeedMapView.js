/**
 * Feed map for phones (react-native-maps). Snapchat-style pins: the poster's photo in a ring
 * (green = Offering, blue = Seeking), merged into a count bubble when crowded. The browser version
 * is FeedMapView.web.js (Google Maps JS); both take the same props and ref methods.
 *
 * Props: pins [{ key, lat, lng, kind, image, initial }], selectedKey, origin {lat,lng} | null,
 *        onSelectPin(key), onPressCluster(items, canZoom), onAreaChange({ lat, lng, radiusMiles }, byUser)
 * Ref:   focus(lat, lng), showAll(), recenter()
 */
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Image, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import MapView, { Marker } from "react-native-maps";
import { getMapStylesForEveryCircleOnly } from "../utils/mapStyles";
import { areaFromBounds, clusterPoints, zoomFromRegion } from "../utils/feedMapClusters";

const RING = { offering: "#2E7D32", seeking: "#1565C0" };
const PURPLE = "#9C45F7";

function regionAround(lat, lng, delta = 0.05) {
  return { latitude: lat, longitude: lng, latitudeDelta: delta, longitudeDelta: delta };
}

/** One person's pin. Redraws until the photo has loaded, then stops (react-native-maps snapshots markers). */
function PinMarker({ pin, selected, onPress }) {
  const [loaded, setLoaded] = useState(!pin.image);
  return (
    <Marker coordinate={{ latitude: pin.lat, longitude: pin.lng }} anchor={{ x: 0.5, y: 0.5 }} onPress={onPress} zIndex={selected ? 10 : 1} tracksViewChanges={!loaded || selected}>
      <View style={[styles.pin, { borderColor: RING[pin.kind] || PURPLE }, selected && styles.pinSelected]}>
        {pin.image ? (
          <Image source={{ uri: pin.image }} style={styles.pinImage} onLoad={() => setLoaded(true)} onError={() => setLoaded(true)} />
        ) : (
          <Text style={styles.pinInitial}>{pin.initial}</Text>
        )}
      </View>
    </Marker>
  );
}

function ClusterFace({ items }) {
  const lead = items.find((i) => i.image) || items[0];
  return (
    <View style={styles.cluster}>
      {lead.image ? <Image source={{ uri: lead.image }} style={styles.clusterImage} /> : <Text style={styles.pinInitial}>{lead.initial}</Text>}
      <View style={styles.clusterCount}>
        <Text style={styles.clusterCountText}>{items.length}</Text>
      </View>
    </View>
  );
}

const FeedMapView = forwardRef(function FeedMapView({ pins = [], selectedKey, origin, fitToken, onSelectPin, onPressCluster, onAreaChange }, ref) {
  const mapRef = useRef(null);
  const { width } = useWindowDimensions();
  const [region, setRegion] = useState(null);
  const userMoved = useRef(false);

  const fitAll = useCallback(() => {
    const coords = pins.map((p) => ({ latitude: p.lat, longitude: p.lng }));
    if (origin) coords.push({ latitude: origin.lat, longitude: origin.lng });
    if (coords.length > 1) mapRef.current?.fitToCoordinates(coords, { edgePadding: { top: 140, right: 60, bottom: 260, left: 60 }, animated: true });
    else if (coords.length === 1) mapRef.current?.animateToRegion(regionAround(coords[0].latitude, coords[0].longitude, 0.03), 400);
  }, [pins, origin]);

  // New results (not an area search): fit them all on screen once the map is ready.
  const [ready, setReady] = useState(false);
  const fittedFor = useRef(null);
  useEffect(() => {
    if (!ready || !pins.length || fittedFor.current === fitToken) return;
    fittedFor.current = fitToken;
    fitAll();
  }, [ready, pins, fitToken, fitAll]);

  useImperativeHandle(
    ref,
    () => ({
      focus: (lat, lng, zoom) => mapRef.current?.animateCamera({ center: { latitude: lat, longitude: lng }, ...(zoom ? { zoom } : {}) }, { duration: 350 }),
      showAll: fitAll,
      recenter: () => origin && mapRef.current?.animateToRegion(regionAround(origin.lat, origin.lng, 0.04), 400),
    }),
    [fitAll, origin],
  );

  const zoom = region ? zoomFromRegion(region, width) : 10;
  const clusters = useMemo(() => clusterPoints(pins, zoom, zoom >= 17 ? 0 : 60), [pins, zoom]);

  const initial = origin ? regionAround(origin.lat, origin.lng, 0.2) : pins[0] ? regionAround(pins[0].lat, pins[0].lng, 0.2) : regionAround(37.3382, -121.8863, 0.6);

  return (
    <MapView
      ref={mapRef}
      style={StyleSheet.absoluteFill}
      initialRegion={initial}
      customMapStyle={getMapStylesForEveryCircleOnly(true)}
      showsCompass={false}
      toolbarEnabled={false}
      onMapReady={() => setReady(true)}
      onPanDrag={() => {
        userMoved.current = true;
      }}
      onRegionChangeComplete={(r) => {
        setRegion(r);
        const area = areaFromBounds(r.latitude + r.latitudeDelta / 2, r.latitude - r.latitudeDelta / 2, r.longitude + r.longitudeDelta / 2, r.longitude - r.longitudeDelta / 2);
        onAreaChange?.(area, userMoved.current);
        userMoved.current = false;
      }}
    >
      {origin && (
        <Marker coordinate={{ latitude: origin.lat, longitude: origin.lng }} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
          <View style={styles.me} />
        </Marker>
      )}
      {clusters.map((c) =>
        c.items.length > 1 ? (
          <Marker
            key={c.key}
            coordinate={{ latitude: c.lat, longitude: c.lng }}
            anchor={{ x: 0.5, y: 0.5 }}
            onPress={() => {
              const canZoom = zoom < 17;
              if (canZoom && region) mapRef.current?.animateToRegion(regionAround(c.lat, c.lng, zoom >= 14 ? 0.004 : region.latitudeDelta / 3), 350);
              onPressCluster?.(c.items, canZoom);
            }}
          >
            <ClusterFace items={c.items} />
          </Marker>
        ) : (
          <PinMarker key={c.key} pin={c.items[0]} selected={c.items[0].key === selectedKey} onPress={() => onSelectPin?.(c.items[0].key)} />
        ),
      )}
    </MapView>
  );
});

export default FeedMapView;

const styles = StyleSheet.create({
  pin: { width: 46, height: 46, borderRadius: 23, borderWidth: 3, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  pinSelected: { width: 58, height: 58, borderRadius: 29, borderWidth: 4 },
  pinImage: { width: "100%", height: "100%" },
  pinInitial: { fontSize: 18, fontWeight: "700", color: "#555" },
  cluster: { width: 54, height: 54, borderRadius: 27, borderWidth: 3, borderColor: PURPLE, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", overflow: "visible" },
  clusterImage: { width: 48, height: 48, borderRadius: 24 },
  clusterCount: { position: "absolute", top: -6, right: -8, minWidth: 24, height: 24, borderRadius: 12, backgroundColor: PURPLE, alignItems: "center", justifyContent: "center", paddingHorizontal: 5, borderWidth: 2, borderColor: "#fff" },
  clusterCountText: { color: "#fff", fontSize: 12, fontWeight: "800" },
  me: { width: 18, height: 18, borderRadius: 9, backgroundColor: "#2434C2", borderWidth: 3, borderColor: "#fff" },
});
