/**
 * Feed map for the browser (Google Maps JS through utils/googleMapsLoader). Same props and ref
 * methods as FeedMapView.js. Pins are HTML elements on an OverlayView (the poster's photo in a
 * coloured ring, or a count bubble when crowded), so photos from any host work without CORS.
 */
import React, { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { loadGoogleMapsJs } from "../utils/googleMapsLoader";
import { getMapStylesForEveryCircleOnly } from "../utils/mapStyles";
import { areaFromBounds, clusterPoints } from "../utils/feedMapClusters";

const RING = { offering: "#2E7D32", seeking: "#1565C0" };
const PURPLE = "#9C45F7";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function faceHtml(pin, size, ring, border) {
  const inner = pin.image
    ? `<img src="${escapeHtml(pin.image)}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" onerror="this.remove()"/>`
    : `<span style="font:700 ${Math.round(size / 2.6)}px system-ui,sans-serif;color:#555">${escapeHtml(pin.initial)}</span>`;
  return `<div style="width:${size}px;height:${size}px;border-radius:50%;border:${border}px solid ${ring};background:#fff;overflow:hidden;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,.3)">${inner}</div>`;
}

function pinHtml(pin, selected) {
  return faceHtml(pin, selected ? 58 : 46, RING[pin.kind] || PURPLE, selected ? 4 : 3);
}

function clusterHtml(items) {
  const lead = items.find((i) => i.image) || items[0];
  return `<div style="position:relative">${faceHtml(lead, 54, PURPLE, 3)}<div style="position:absolute;top:-6px;right:-8px;min-width:24px;height:24px;padding:0 5px;box-sizing:border-box;border-radius:12px;background:${PURPLE};color:#fff;border:2px solid #fff;font:800 12px system-ui,sans-serif;display:flex;align-items:center;justify-content:center">${items.length}</div></div>`;
}

/** An HTML element pinned to a map position (centred on it). */
function makeHtmlMarkerClass(maps) {
  return class HtmlMarker extends maps.OverlayView {
    constructor(position, html, onClick, zIndex = 1) {
      super();
      this.position = position;
      this.html = html;
      this.onClick = onClick;
      this.zIndex = zIndex;
    }
    onAdd() {
      this.div = document.createElement("div");
      this.div.style.cssText = `position:absolute;transform:translate(-50%,-50%);cursor:pointer;z-index:${this.zIndex}`;
      this.div.innerHTML = this.html;
      this.div.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onClick?.();
      });
      this.getPanes().overlayMouseTarget.appendChild(this.div);
    }
    update(html, zIndex) {
      if (html === this.html && zIndex === this.zIndex) return;
      this.html = html;
      this.zIndex = zIndex;
      if (this.div) {
        this.div.innerHTML = html;
        this.div.style.zIndex = String(zIndex);
      }
    }
    draw() {
      const p = this.getProjection()?.fromLatLngToDivPixel(new maps.LatLng(this.position.lat, this.position.lng));
      if (p && this.div) {
        this.div.style.left = `${p.x}px`;
        this.div.style.top = `${p.y}px`;
      }
    }
    onRemove() {
      this.div?.remove();
      this.div = null;
    }
  };
}

const FeedMapView = forwardRef(function FeedMapView({ pins = [], selectedKey, origin, fitToken, onSelectPin, onPressCluster, onAreaChange }, ref) {
  const hostRef = useRef(null);
  const mapRef = useRef(null);
  const mapsRef = useRef(null);
  const HtmlMarkerRef = useRef(null);
  const overlaysRef = useRef(new Map()); // cluster / pin key -> overlay, reused between redraws
  const lastInputAt = useRef(0); // last wheel / touch / click on the map (to tell user zooms apart)
  const meRef = useRef(null);
  const userMoved = useRef(false);
  const moving = useRef(false); // true while the app itself moves the map (so it isn't taken as the user's move)
  const latest = useRef({});
  latest.current = { pins, selectedKey, origin, fitToken, onSelectPin, onPressCluster, onAreaChange };

  const fitAll = () => {
    const maps = mapsRef.current;
    const map = mapRef.current;
    const { pins: ps, origin: o } = latest.current;
    if (!maps || !map) return;
    const pts = ps.map((p) => ({ lat: p.lat, lng: p.lng }));
    if (o) pts.push(o);
    moving.current = true;
    if (pts.length > 1) {
      const b = new window.google.maps.LatLngBounds();
      pts.forEach((p) => b.extend(p));
      map.fitBounds(b, { top: 140, right: 60, bottom: 260, left: 60 });
    } else if (pts.length === 1) {
      map.setCenter(pts[0]);
      map.setZoom(14);
    }
  };

  // Draw pins and clusters for the current zoom. Existing pins are kept (only changed ones are
  // updated), so photos don't reload and flicker every time the map moves.
  const redraw = () => {
    const map = mapRef.current;
    const HtmlMarker = HtmlMarkerRef.current;
    if (!map || !HtmlMarker) return;
    const zoom = map.getZoom() ?? 10;
    const { pins: ps, selectedKey: sel } = latest.current;
    const next = new Map();
    // Fully zoomed in: no bubbles, every pin on its own (same-spot pins are fanned out by the screen).
    clusterPoints(ps, zoom, zoom >= 17 ? 0 : 60).forEach((c) => {
      const isCluster = c.items.length > 1;
      const pin = c.items[0];
      const html = isCluster ? clusterHtml(c.items) : pinHtml(pin, pin.key === sel);
      const z = isCluster ? 5 : pin.key === sel ? 20 : 2;
      const onClick = isCluster
        ? () => {
            const zNow = map.getZoom() ?? 10;
            const canZoom = zNow < 17;
            if (canZoom) {
              moving.current = true;
              map.panTo({ lat: c.lat, lng: c.lng });
              map.setZoom(zNow >= 14 ? 17 : zNow + 2);
            }
            latest.current.onPressCluster?.(c.items, canZoom);
          }
        : () => latest.current.onSelectPin?.(pin.key);
      let overlay = overlaysRef.current.get(c.key);
      if (overlay && (overlay.position.lat !== c.lat || overlay.position.lng !== c.lng)) {
        overlay.setMap(null);
        overlay = null;
      }
      if (overlay) {
        overlay.update(html, z);
        overlay.onClick = onClick;
      } else {
        overlay = new HtmlMarker({ lat: c.lat, lng: c.lng }, html, onClick, z);
        overlay.setMap(map);
      }
      next.set(c.key, overlay);
    });
    overlaysRef.current.forEach((o, key) => {
      if (!next.has(key)) o.setMap(null);
    });
    overlaysRef.current = next;
  };

  // Your location: a blue dot.
  const placeMe = () => {
    const map = mapRef.current;
    const HtmlMarker = HtmlMarkerRef.current;
    meRef.current?.setMap(null);
    meRef.current = null;
    const o = latest.current.origin;
    if (!map || !HtmlMarker || !o) return;
    meRef.current = new HtmlMarker(o, '<div style="width:18px;height:18px;border-radius:50%;background:#2434C2;border:3px solid #fff;box-shadow:0 0 0 6px rgba(36,52,194,.18)"></div>', null, 1);
    meRef.current.setMap(map);
  };

  useImperativeHandle(ref, () => ({
    focus: (lat, lng, zoom) => {
      moving.current = true;
      mapRef.current?.panTo({ lat, lng });
      if (zoom) mapRef.current?.setZoom(zoom);
    },
    showAll: fitAll,
    recenter: () => {
      const o = latest.current.origin;
      if (o && mapRef.current) {
        moving.current = true;
        mapRef.current.panTo(o);
        mapRef.current.setZoom(13);
      }
    },
  }));

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    loadGoogleMapsJs()
      .then((api) => {
        if (cancelled || !hostRef.current) return;
        const maps = window.google.maps;
        mapsRef.current = api;
        HtmlMarkerRef.current = makeHtmlMarkerClass(maps);
        const start = latest.current.origin || (latest.current.pins[0] && { lat: latest.current.pins[0].lat, lng: latest.current.pins[0].lng }) || { lat: 37.3382, lng: -121.8863 };
        const map = new maps.Map(hostRef.current, {
          center: start,
          zoom: 11,
          disableDefaultUI: true,
          zoomControl: true,
          gestureHandling: "greedy",
          clickableIcons: false,
          styles: getMapStylesForEveryCircleOnly(true),
        });
        mapRef.current = map;
        map.addListener("dragstart", () => {
          moving.current = false;
          userMoved.current = true;
        });
        map.addListener("zoom_changed", () => {
          // Only a zoom the person made (wheel, pinch, +/- buttons) counts, not the app's own fits.
          if (!moving.current && Date.now() - lastInputAt.current < 1500) userMoved.current = true;
        });
        const markInput = () => {
          lastInputAt.current = Date.now();
          moving.current = false;
        };
        ["wheel", "pointerdown", "touchstart"].forEach((ev) => hostRef.current?.addEventListener(ev, markInput, { passive: true }));
        map.addListener("idle", () => {
          redraw();
          const b = map.getBounds();
          if (b) {
            const ne = b.getNorthEast();
            const sw = b.getSouthWest();
            latest.current.onAreaChange?.(areaFromBounds(ne.lat(), sw.lat(), ne.lng(), sw.lng()), userMoved.current);
          }
          userMoved.current = false;
          moving.current = false;
        });
        fitIfNew();
        placeMe();
        userMoved.current = false;
      })
      .catch((err) => console.error("FeedMapView web init failed:", err));
    return () => {
      cancelled = true;
      overlaysRef.current.forEach((o) => o.setMap(null));
      overlaysRef.current = new Map();
      meRef.current?.setMap(null);
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the map is created once per mount
  }, []);

  // New results (not an area search): fit them all on screen. Runs once the map exists too,
  // because the posts often arrive before Google Maps has loaded (or after).
  const fittedFor = useRef(null);
  const fitIfNew = () => {
    if (!mapRef.current || !latest.current.pins.length || fittedFor.current === latest.current.fitToken) return;
    fittedFor.current = latest.current.fitToken;
    fitAll();
  };
  useEffect(() => {
    fitIfNew();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitToken, pins]);

  // Pins or selection changed: redraw.
  useEffect(() => {
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins, selectedKey]);

  useEffect(() => {
    placeMe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin]);

  return (
    // zIndex 0 keeps Google's own layers inside this box, so the buttons and cards drawn over the map stay visible.
    <View style={[StyleSheet.absoluteFill, { zIndex: 0 }]}>
      <div ref={hostRef} style={{ position: "absolute", inset: 0, isolation: "isolate" }} />
    </View>
  );
});

export default FeedMapView;
