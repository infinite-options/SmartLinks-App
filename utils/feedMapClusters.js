/**
 * Map math for the Feed map: Web-Mercator projection, grouping nearby pins into clusters
 * (Snapchat / Instagram style bubbles), and the size of the visible area.
 * Pure functions, shared by FeedMapView (phones) and FeedMapView.web (browser).
 */

const TILE = 256;
const EARTH_MILES = 3958.8;

/** World pixel position of a point at a zoom level (Google / Apple map zoom scale). */
export function project(lat, lng, zoom) {
  const scale = TILE * Math.pow(2, zoom);
  const siny = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI)) * scale,
  };
}

/** Approximate zoom for a react-native-maps region shown in a view this many pixels wide. */
export function zoomFromRegion(region, widthPx = 390) {
  const delta = Math.max(region?.longitudeDelta || 360, 1e-6);
  return Math.max(0, Math.min(21, Math.log2((360 * (widthPx / TILE)) / delta)));
}

/**
 * Group pins that would overlap on screen. points: [{ key, lat, lng, ... }].
 * Returns [{ key, lat, lng, items }]: one item = a single pin; more = a cluster bubble.
 * Greedy: each point joins the first cluster whose centre is within radiusPx, else starts one.
 */
export function clusterPoints(points, zoom, radiusPx = 60) {
  const clusters = [];
  for (const p of points) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    const px = project(p.lat, p.lng, zoom);
    let home = null;
    for (const c of clusters) {
      if (Math.abs(c.px.x - px.x) <= radiusPx && Math.abs(c.px.y - px.y) <= radiusPx) {
        home = c;
        break;
      }
    }
    if (home) {
      home.items.push(p);
      home.lat = home.items.reduce((s, i) => s + i.lat, 0) / home.items.length;
      home.lng = home.items.reduce((s, i) => s + i.lng, 0) / home.items.length;
    } else {
      clusters.push({ key: p.key, lat: p.lat, lng: p.lng, px, items: [p] });
    }
  }
  return clusters.map(({ key, lat, lng, items }) => ({ key: items.length > 1 ? `cluster-${key}-${items.length}` : key, lat, lng, items }));
}

/** Miles between two points (haversine). */
export function milesBetween(aLat, aLng, bLat, bLng) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return EARTH_MILES * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Centre and radius (miles, centre to corner) of a visible area, for "Search this area". */
export function areaFromBounds(north, south, east, west) {
  const lat = (north + south) / 2;
  const lng = (east + west) / 2;
  return { lat, lng, radiusMiles: Math.max(0.5, Math.min(150, milesBetween(lat, lng, north, east))) };
}

/** Lat / lng of a Feed post, or null when it has no location. */
export function postCoords(post) {
  const lat = parseFloat(post.kind === "offering" ? post.profile_expertise_latitude : post.profile_wish_latitude);
  const lng = parseFloat(post.kind === "offering" ? post.profile_expertise_longitude : post.profile_wish_longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}
