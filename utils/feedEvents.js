/**
 * Events in the Feed: the upcoming events from the Events tab (GET /api/v1/events?scope=upcoming,
 * owned by EventsScreen / events.py), mixed into the Everyone feed between Offering and Seeking posts.
 * The Feed only reads that API and registers through it; the Events feature itself is untouched.
 */
import { Linking, Platform } from "react-native";
import { FEED_ENDPOINT, EVENTS_LUMA_IMPORT_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "./httpMiddleware";
import { utcIsoToLocalStored } from "./profileDateTime";

// Same base URL as the Feed: .../api/v1/feed -> .../api/v1/events
export const FEED_EVENTS_ENDPOINT = FEED_ENDPOINT.replace(/\/feed\/?$/, "/events");
// POST { meetup_url } -> same shape as the Luma import (meetup_import.py)
export const EVENTS_MEETUP_IMPORT_ENDPOINT = `${FEED_EVENTS_ENDPOINT}/import/meetup`;
// POST { google_url } -> same shape (google_import.py); calendar.app.google short links supported
export const EVENTS_GOOGLE_IMPORT_ENDPOINT = `${FEED_EVENTS_ENDPOINT}/import/google`;
// POST { eventbrite_url } -> same shape as the Meetup import (eventbrite_import.py)
export const EVENTS_EVENTBRITE_IMPORT_ENDPOINT = `${FEED_EVENTS_ENDPOINT}/import/eventbrite`;

/**
 * Events imported from Luma / Meetup / Eventbrite keep the original page as event_external_url. When
 * event_register_external is on (the default), guests register there; the host can switch it off
 * in Registration settings so guests register on SmartLinks360 instead.
 */
/** "Luma" | "Meetup" | "Eventbrite" | "Google" | "" for a link. */
export const siteOfUrl = (url) => {
  const u = String(url || "");
  if (/^https:\/\/(www\.)?(luma\.com|lu\.ma)\//i.test(u)) return "Luma";
  if (/^https:\/\/(www\.)?meetup\.com\//i.test(u)) return "Meetup";
  if (/^https:\/\/(www\.)?eventbrite\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})\/e\//i.test(u)) return "Eventbrite";
  if (/^https:\/\/(calendar\.app\.google|calendar\.google\.com|www\.google\.com\/calendar)\b/i.test(u)) return "Google";
  return "";
};

/** The site guests register on ("Luma" / "Meetup" / "Eventbrite"), or "" when they register on SmartLinks360. */
export const externalSite = (event) => {
  const off = event?.event_register_external != null && !Number(event.event_register_external);
  return off ? "" : siteOfUrl(event?.event_external_url);
};

/** Open the Luma / Meetup / Eventbrite page (new tab on the web). */
export function openExternalRegistration(event) {
  const url = event?.event_external_url;
  if (!externalSite(event)) return;
  if (Platform.OS === "web") window.open(url, "_blank", "noopener,noreferrer");
  else Linking.openURL(url).catch(() => {});
}

/** The event's groups (e.g. ["Recruiter", "Attendee"]); [] when it has none. */
export const eventGroups = (event) => (Array.isArray(event?.event_groups) ? event.event_groups.filter((g) => typeof g === "string" && g.trim()) : []);

/** One event after every EVERY posts (the first after the 2nd post), soonest event first. */
const FIRST_AT = 2;
const EVERY = 4;

const NO_CACHE = { "Cache-Control": "no-cache", Pragma: "no-cache" };

/** Events for the Feed. scope "upcoming": everyone's upcoming events you may see; "mine": the ones you host. */
export async function fetchFeedEvents(scope = "upcoming") {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}?scope=${scope}`, { headers: NO_CACHE });
  if (!res.ok) throw new Error(`Events: HTTP ${res.status}`);
  const json = await res.json().catch(() => ({}));
  const raw = json?.result ?? json?.events ?? json;
  return Array.isArray(raw) ? raw : [];
}

/** Events that match the Feed's search words (title, description, location or host name). */
export function matchEvents(events, query) {
  const words = String(query || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return events;
  return events.filter((ev) => {
    const text = [ev.event_title, ev.event_description, ev.event_location, ev.host_first_name, ev.host_last_name].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/**
 * Posts with events mixed in: [post, post, EVENT, post, post, post, post, EVENT, ...].
 * Events left over are added after the last post once there are no more pages to load.
 * Event entries look like { kind: "event", uid: event_uid, event }.
 */
export function mixEvents(posts, events, hasMore) {
  const queue = [...events].sort((a, b) => String(a.event_start || "").localeCompare(String(b.event_start || ""))).map((event) => ({ kind: "event", uid: event.event_uid, event }));
  if (!queue.length) return posts;
  const out = [];
  posts.forEach((post, i) => {
    out.push(post);
    const n = i + 1;
    if (queue.length && n >= FIRST_AT && (n - FIRST_AT) % EVERY === 0) out.push(queue.shift());
  });
  if (!hasMore) out.push(...queue);
  return out;
}

/**
 * Register / unregister for an event; returns the server's updated event fields (counts, event_my_status, ...).
 * Registering can put you on the waitlist instead of confirming you; it throws (error.message from the server,
 * error.status) when the event is full without a waitlist or the host declined you.
 */
export async function setEventRegistration(eventUid, register, group) {
  // group: the guest's group when the event has groups. Registering again with another group switches it.
  const withGroup = register && group ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ group }) } : {};
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}/register`, { method: register ? "POST" : "DELETE", ...withGroup });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new Error(json?.message || `HTTP ${res.status}`);
    error.status = res.status;
    throw error;
  }
  const summary = json?.result;
  return summary && typeof summary === "object" && !Array.isArray(summary) ? summary : null;
}

/**
 * What the register button should say and do for this event and viewer.
 * Returns { key, label, icon, filled, disabled, cancels }:
 *   cancels  tapping it takes you off the list (you hold a seat or a waitlist place)
 *   filled   the solid "call to action" look (vs. the outlined "you're in" look)
 */
export function registrationAction(event) {
  const site = externalSite(event);
  if (site) return { key: "external", label: `Register on ${site}`, icon: "open-outline", filled: true, disabled: false, cancels: false, external: true };
  const status = event?.event_my_status || (event?.event_is_registered ? "confirmed" : null);
  if (status === "confirmed") return { key: "confirmed", label: "Registered", icon: "checkmark-circle", filled: false, disabled: false, cancels: true };
  if (status === "waitlisted") return { key: "waitlisted", label: "Waitlisted", icon: "hourglass-outline", filled: false, disabled: false, cancels: true };
  if (status === "declined") return { key: "declined", label: "Not approved", icon: "close-circle-outline", filled: false, disabled: true, cancels: false };
  const waitlistOn = event?.event_approval_mode === "manual" || Number(event?.event_waitlist_enabled) !== 0;
  if (event?.event_approval_mode === "manual") return { key: "request", label: "Join waitlist", icon: "hourglass-outline", filled: true, disabled: false, cancels: false };
  if (event?.event_is_full) {
    return waitlistOn
      ? { key: "full-waitlist", label: "Join waitlist", icon: "hourglass-outline", filled: true, disabled: false, cancels: false }
      : { key: "full", label: "Event full", icon: "lock-closed-outline", filled: false, disabled: true, cancels: false };
  }
  return { key: "open", label: "Register", icon: "add-circle-outline", filled: true, disabled: false, cancels: false };
}

/** "12 going", "12 / 20 going" when the event has a limit. */
export function goingLabel(event) {
  const going = Number(event?.event_attendee_count) || 0;
  const cap = event?.event_capacity == null ? null : Number(event.event_capacity);
  return cap ? `${going} / ${cap} going` : `${going} going`;
}

/** The message to show when register fails. */
export function registrationErrorMessage(error, wasOn) {
  if (error?.status === 409) return "This event is full.";
  if (error?.status === 403) return "The host didn't approve your registration for this event.";
  return wasOn ? "Couldn't cancel your registration." : "Couldn't register for this event.";
}

/** Host only: approve ("confirmed"), decline ("declined") or move back to the waitlist ("waitlisted"). Returns the event's fresh counts. */
export async function setAttendeeStatus(eventUid, profileUid, status) {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}/attendees/${encodeURIComponent(profileUid)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
  return json?.result || null;
}

/** Host only: move a guest to another of the event's groups. Returns the event's fresh counts. */
export async function setAttendeeGroup(eventUid, profileUid, group) {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}/attendees/${encodeURIComponent(profileUid)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ group }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
  return json?.result || null;
}

/** Host only: take a person off the event entirely (they may register again). */
export async function removeAttendee(eventUid, profileUid) {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}/attendees/${encodeURIComponent(profileUid)}`, { method: "DELETE" });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
  return json?.result || null;
}

/**
 * The request body for creating or editing an event. image:
 *   undefined           leave the image as it is (edit only)
 *   null / "remove"     no image (edit: "remove" deletes the current one)
 *   { remote, uri }     a Luma / Meetup / Eventbrite cover the server downloads
 *   { existing, uri }   the image the event already has (edit: unchanged)
 *   { file } (web) or { uri, type, name } (phones)   a new picture, sent as multipart
 */
function eventRequestOptions(fields, image) {
  const json = { ...fields };
  if ("event_end" in json) json.event_end = json.event_end || null;
  if (image === "remove") json.event_image_remove = "1";
  if (image?.remote) json.event_image_source = image.uri;
  const newFile = image && typeof image === "object" && !image.remote && !image.existing;
  if (!newFile) return { headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) };
  const data = new FormData(); // multipart: fetch sets the boundary, so no Content-Type header
  Object.entries(fields).forEach(([k, v]) => data.append(k, Array.isArray(v) ? JSON.stringify(v) : (v ?? "")));
  data.append("event_image", image.file || { uri: image.uri, type: image.type, name: image.name });
  return { body: data };
}

/** Host only: edit any of the event's fields (and optionally its image, see eventRequestOptions). Returns the updated event. */
export async function updateEvent(eventUid, fields, image) {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}`, { method: "PUT", ...eventRequestOptions(fields, image) });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
  return json?.result || null;
}

/** One event, fresh from the server (null if it's gone or not visible to you). */
export async function fetchEvent(eventUid) {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}`, { headers: NO_CACHE });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json().catch(() => ({}));
  return json?.result || null;
}

/** Who registered (host only). */
export async function fetchEventAttendees(eventUid) {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}/attendees`, { headers: NO_CACHE });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json().catch(() => ({}));
  return Array.isArray(json?.result) ? json.result : [];
}

export async function deleteEvent(eventUid) {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

/**
 * Create an event. fields: { event_title, event_description, event_location, event_start, event_end, event_visibility,
 * event_capacity (number or ""), event_approval_mode ("auto" | "manual"), event_waitlist_enabled (0 | 1) }
 * (dates UTC ISO). image: null, { remote: true, uri } (Luma cover the server downloads), { file } on the web,
 * or { uri, type, name } on phones.
 */
export async function createEvent(fields, image) {
  const res = await fetch(FEED_EVENTS_ENDPOINT, { method: "POST", ...eventRequestOptions({ ...fields, event_end: fields.event_end || "" }, image || null) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.message || "Could not create the event.");
  return json?.result || null;
}

/** Prefill data from a public Luma event page: { title, description, location, start, end, image_source } (times UTC ISO). Nothing is saved. */
export async function importLumaEvent(lumaUrl) {
  const res = await fetch(EVENTS_LUMA_IMPORT_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ luma_url: lumaUrl }) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.message || "Could not import from Luma.");
  return json;
}

// --------------------------------------------------------------------------- //
// Tickets and check-in
// --------------------------------------------------------------------------- //

/**
 * Host: check a guest in by name ({ profile_uid }).
 * Never throws for a refused check-in: returns { ok, message, guest, already, summary } so the scanner can show it.
 */
export async function checkInGuest(eventUid, by) {
  try {
    const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}/checkin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(by),
    });
    const json = await res.json().catch(() => ({}));
    const r = json?.result || {};
    return { ok: res.ok, message: json?.message || (res.ok ? "Checked in" : "Couldn't check in"), guest: r.guest || json?.guest || null, already: !!r.already_checked_in, summary: r.summary || null };
  } catch {
    return { ok: false, message: "No connection. Try again.", guest: null, already: false, summary: null };
  }
}

/** Host: undo a check-in. Returns the event's fresh counts. */
export async function undoCheckIn(eventUid, profileUid) {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}/checkin/${encodeURIComponent(profileUid)}`, { method: "DELETE" });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
  return json?.result || null;
}

/** Guest at the venue: check yourself in with the code from the host's check-in QR. Returns { ok, message, summary }; never throws. */
export async function checkInHere(eventUid, by) {
  try {
    const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}/here`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: by?.code || "" }),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, message: json?.message || (res.ok ? "You're checked in" : "Couldn't check you in"), summary: json?.result?.summary || null };
  } catch {
    return { ok: false, message: "No connection. Try again.", summary: null };
  }
}

// --- The host's check-in QR (put up at the venue; guests scan it) ---------------------------------- //

/** Host: the code behind the check-in QR (created the first time). renew = make a new one; the old QR stops working. */
export async function fetchCheckInCode(eventUid, renew = false) {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}/checkin-poster`, { method: renew ? "POST" : "GET", headers: NO_CACHE });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
  return json?.result?.checkin_code || "";
}

/**
 * People to meet (event_matching.py): a checked-in guest's 3 best people to meet among the other checked-in guests.
 * -> { event_id, attendee_id, here_count, me: { has_offerings, has_wishes, has_interests },
 *      recommendations: [{ person_id, priority, match_score, match_type, match_label, level, confidence, why,
 *                          reasons: [text], reason_kinds: [kind], mutual_benefit,
 *                          first_name, last_name, image, tag_line, group }],
 *      others: [same shape: everyone else who's checked in, in the same order of priority] }
 */
export async function fetchEventMatches(eventUid) {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}/matches`, { headers: NO_CACHE });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
  return json?.result || { recommendations: [], others: [], here_count: 0, me: {} };
}

/**
 * Host only: everyone's 3 recommendations as a graph (event_matching.py, EventMatchGraph).
 * who: "checked_in" (default) or "confirmed" (everyone confirmed, to preview before the event).
 * -> { nodes: [{ id, first_name, last_name, image, group, checked_in }],
 *      edges: [{ from, to, priority, match_type, match_label, match_score, both_ways }] }   from -> to = "from should meet to"
 */
export async function fetchEventMatchGraph(eventUid, who = "checked_in") {
  const res = await fetch(`${FEED_EVENTS_ENDPOINT}/${encodeURIComponent(eventUid)}/matches/graph?who=${encodeURIComponent(who)}`, { headers: NO_CACHE });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
  return json?.result || { nodes: [], edges: [] };
}

/** What the check-in QR holds: a link to the event page that checks you in, so a phone camera works too. */
export function checkInUrl(eventUid, code) {
  const origin = Platform.OS === "web" && typeof window !== "undefined" && window.location?.origin ? window.location.origin : "https://smartlinks360.com";
  return `${origin}/event/${encodeURIComponent(eventUid)}?checkin=${encodeURIComponent(code)}`;
}

/** A scanned QR -> { event_uid, code } when it's a SmartLinks360 check-in QR (any host name), else null. */
export function parseCheckInQr(data) {
  try {
    const u = new URL(String(data || "").trim());
    const m = u.pathname.match(/\/event\/([^/?#]+)/);
    const code = u.searchParams.get("checkin");
    if (m && code) return { event_uid: decodeURIComponent(m[1]), code };
  } catch {
    /* not a link */
  }
  return null;
}

/** Check-in is open from 1 hour before the start until 24 hours after the end. -> "early" | "open" | "closed" */
export function checkInState(event) {
  const parse = (v) => (v ? new Date(String(v).replace(" ", "T")) : null);
  const start = parse(event?.event_start);
  if (!start || Number.isNaN(start.getTime())) return "closed";
  const end = parse(event?.event_end) || start;
  const now = Date.now();
  if (now < start.getTime() - 60 * 60 * 1000) return "early";
  if (now > end.getTime() + 24 * 60 * 60 * 1000) return "closed";
  return "open";
}

/** Prefill data from a public Meetup event page, same shape as importLumaEvent. Nothing is saved. */
export async function importMeetupEvent(meetupUrl) {
  const res = await fetch(EVENTS_MEETUP_IMPORT_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetup_url: meetupUrl }) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.message || "Could not import from Meetup.");
  return json;
}

/** Prefill data from a public Eventbrite event page, same shape as importMeetupEvent. Nothing is saved. */
export async function importEventbriteEvent(eventbriteUrl) {
  const res = await fetch(EVENTS_EVENTBRITE_IMPORT_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eventbrite_url: eventbriteUrl }) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.message || "Could not import from Eventbrite.");
  return json;
}

/** Prefill from a Google Calendar share / calendar.app.google short link. Same shape as importLumaEvent. */
export async function importGoogleEvent(googleUrl) {
  const res = await fetch(EVENTS_GOOGLE_IMPORT_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ google_url: googleUrl }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.message || "Could not import from Google Calendar.");
  return json;
}

/**
 * Import API start/end → device-local "YYYY-MM-DD HH:mm".
 * UTC ISO (…Z / ±offset) is converted; floating "YYYY-MM-DDTHH:mm:ss" is kept as wall-clock.
 */
export function importTimeToLocalStored(value) {
  if (!value || typeof value !== "string") return "";
  const v = value.trim();
  if (!v) return "";
  if (/[Zz]$/.test(v) || /[+-]\d{2}:?\d{2}$/.test(v)) return utcIsoToLocalStored(v);
  const m = v.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
  return m ? `${m[1]} ${m[2]}` : "";
}

/** "Sat, Nov 22 · 6:00 PM – 9:00 PM" (end date shown only when it's another day). */
export function eventWhen(start, end) {
  const parse = (v) => {
    if (!v) return null;
    const d = new Date(String(v).replace(" ", "T"));
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const s = parse(start);
  if (!s) return "";
  const e = parse(end);
  const day = (d) => d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const time = (d) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  let out = `${day(s)} · ${time(s)}`;
  if (e) out += e.toDateString() === s.toDateString() ? ` – ${time(e)}` : ` – ${day(e)} ${time(e)}`;
  return out;
}

/** True once the event has ended (or started, when it has no end). */
export function eventIsOver(event) {
  const v = event?.event_end || event?.event_start;
  const d = v ? new Date(String(v).replace(" ", "T")) : null;
  return !!d && !Number.isNaN(d.getTime()) && d.getTime() < Date.now();
}

/**
 * The Feed hands the tapped event to EventDetail through this cache instead of the route params,
 * so the web address stays clean (/event/<uid>) and the page still shows the event straight away.
 */
const eventCache = new Map();
export const rememberEvent = (event) => {
  if (event?.event_uid) eventCache.set(String(event.event_uid), event);
};
export const cachedEvent = (uid) => (uid ? eventCache.get(String(uid)) || null : null);
