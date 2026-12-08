/**
 * Host tools on the Event page: download the guest list as a CSV file (opens in Google Sheets / Excel)
 * and print name tags as a PDF (8, 6 or 1 per US-letter page; the host picks what's printed in NameTagDialog).
 * Both are built on the phone / in the browser from the guest list the host already loaded,
 * so nothing new is sent to the server.
 */
import { Alert, Platform, Share } from "react-native";
import { jsPDF } from "jspdf";
import QRCode from "qrcode";

// --------------------------------------------------------------------------- //
// Saving a file
// --------------------------------------------------------------------------- //

const safeName = (text) =>
  String(text || "event")
    .replace(/[^A-Za-z0-9 _-]+/g, "")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, 60) || "event";

const toBase64 = (text) => {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return globalThis.btoa(bin);
};

/**
 * Web: the browser downloads the file. Phones: it is saved to the app's cache and the share sheet opens
 * (Save to Files, Mail, Drive, ...). base64 is the file's bytes; text is an optional plain-text fallback.
 */
async function saveFile({ name, mime, base64, blob, text }) {
  if (Platform.OS === "web") {
    const file = blob || new Blob([Uint8Array.from(globalThis.atob(base64), (c) => c.charCodeAt(0))], { type: mime });
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return;
  }
  let FileSystem = null;
  try {
    FileSystem = require("expo-file-system/legacy");
  } catch {
    FileSystem = require("expo-file-system");
  }
  const uri = `${FileSystem.cacheDirectory}${name}`;
  await FileSystem.writeAsStringAsync(uri, base64, { encoding: "base64" });
  if (Platform.OS === "ios") {
    await Share.share({ url: uri, title: name });
  } else if (text != null) {
    await Share.share({ message: text, title: name }); // Android's share sheet takes text, not a file
  } else {
    Alert.alert("Saved", `Saved as ${name}. To print it, open this event on the SmartLinks360 website and press the button there.`);
  }
}

// --------------------------------------------------------------------------- //
// Guest list CSV
// --------------------------------------------------------------------------- //

const STATUS_LABEL = { confirmed: "Confirmed", waitlisted: "Waitlist", declined: "Declined" };
const LEVEL_LABEL = { 1: "Level 1", 2: "Level 2", 3: "Level 3" };

const csvCell = (value) => {
  let text = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // stop Sheets / Excel from running it as a formula
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** The guest list as CSV text (with a byte-order mark so Excel reads names with accents correctly). */
export function attendeesCsv(guests, { hasGroups } = {}) {
  const header = ["First name", "Last name", "Status", ...(hasGroups ? ["Group"] : []), "Connection", "Registered at", "Checked in at", "Profile ID"];
  const order = { confirmed: 0, waitlisted: 1, declined: 2 };
  const rows = [...(guests || [])]
    .sort((a, b) => (order[a.registration_status] ?? 3) - (order[b.registration_status] ?? 3) || String(a.registered_at || "").localeCompare(String(b.registered_at || "")))
    .map((g) => [
      g.first_name || "",
      g.last_name || "",
      STATUS_LABEL[g.registration_status] || g.registration_status || "",
      ...(hasGroups ? [g.registration_group || ""] : []),
      LEVEL_LABEL[Number(g.connection_degree)] || "",
      g.registered_at || "",
      g.checked_in_at ? new Date(g.checked_in_at).toLocaleString() : "",
      g.profile_uid || "",
    ]);
  return "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export async function downloadAttendeesCsv(event, guests) {
  const text = attendeesCsv(guests, { hasGroups: (event?.event_groups || []).length > 0 });
  await saveFile({ name: `${safeName(event?.event_title)}_guests.csv`, mime: "text/csv", base64: toBase64(text), text });
}

// --------------------------------------------------------------------------- //
// Name tags PDF
// --------------------------------------------------------------------------- //

// Tag sheets, in inches. base = the 8-per-page tag; bigger tags scale everything up from it.
export const TAG_LAYOUTS = {
  8: { label: "8 per page", detail: '3⅜" × 2⅓" (Avery 5395)', orientation: "portrait", w: 3.375, h: 2.333, left: 0.6875, top: 0.5906, pitchX: 3.75, pitchY: 2.5, cols: 2, rows: 4 },
  6: { label: "6 per page", detail: '4" × 3" (Avery 5392)', orientation: "portrait", w: 4, h: 3, left: 0.25, top: 1, pitchX: 4, pitchY: 3, cols: 2, rows: 3 },
  1: { label: "1 per page", detail: "Full page, landscape", orientation: "landscape", w: 10, h: 7.5, left: 0.5, top: 0.5, pitchX: 10, pitchY: 7.5, cols: 1, rows: 1 },
};
const BASE_H = 2.333;
// One colour per group, in the order the host listed the groups.
export const GROUP_COLORS = ["#C2185B", "#1565C0", "#2E7D32", "#EF6C00", "#6A1B9A", "#00838F", "#AD1457", "#4E342E", "#283593", "#558B2F", "#D84315", "#37474F"];
const NO_GROUP_COLOR = "#9C45F7";

/** What the dialog starts with. fields: what's printed on each tag. */
export const DEFAULT_TAG_OPTIONS = {
  fields: { first: true, last: true, group: true, event: true, date: false, tagline: false },
  groups: null, // null = every group (and guests with no group); otherwise the group names to include
  includeWaitlist: false,
  blanks: 0, // extra empty tags for walk-ins
  layout: "8",
  color: true,
};

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** jsPDF's built-in fonts only cover Western European letters: swap other characters for "?" so nothing breaks. */
const pdfText = (text) =>
  String(text || "")
    .normalize("NFC")
    .replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "?");

/** Cut text to fit widthIn at the current font size, ending with "...". */
function truncate(doc, text, widthIn) {
  if (doc.getTextWidth(text) <= widthIn) return text;
  let t = text;
  while (t.length > 1 && doc.getTextWidth(`${t}...`) > widthIn) t = t.slice(0, -1);
  return `${t.trimEnd()}...`;
}

/**
 * Fit text in widthIn: one line, shrinking from max to min pt; if it still doesn't fit, up to maxLines
 * lines (word wrapped) at the largest size that works; the last line is cut with "..." if needed.
 * Returns { size, lines }. Nothing is ever drawn wider than widthIn.
 */
function fitLines(doc, text, widthIn, max, min, maxLines = 1) {
  for (let size = max; size >= min; size -= 0.5) {
    doc.setFontSize(size);
    if (doc.getTextWidth(text) <= widthIn) return { size, lines: [text] };
  }
  if (maxLines > 1) {
    for (let size = Math.min(max, min * 1.6); size >= min; size -= 0.5) {
      doc.setFontSize(size);
      const lines = doc.splitTextToSize(text, widthIn);
      if (lines.length <= maxLines && lines.every((l) => doc.getTextWidth(l) <= widthIn)) return { size, lines };
    }
  }
  doc.setFontSize(min);
  const all = maxLines > 1 ? doc.splitTextToSize(text, widthIn) : [text];
  const lines = all.slice(0, maxLines).map((l) => truncate(doc, l, widthIn));
  if (all.length > maxLines) {
    // More text than fits: end the last line with "..."
    const last = lines.length - 1;
    let t = lines[last].replace(/\.\.\.$/, "");
    while (t.length > 1 && doc.getTextWidth(`${t}...`) > widthIn) t = t.slice(0, -1);
    lines[last] = `${t.trimEnd()}...`;
  }
  return { size: min, lines };
}

/** Draw a QR code for text as black squares, size inches wide, top-left at (x, y). */
function drawQr(doc, text, x, y, size) {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const cell = size / n;
  doc.setFillColor(0, 0, 0);
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (qr.modules.get(r, c)) doc.rect(x + c * cell, y + r * cell, cell + 0.002, cell + 0.002, "F");
    }
  }
}

const eventDate = (event) => {
  const d = event?.event_start ? new Date(String(event.event_start).replace(" ", "T")) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "";
};

/**
 * Who gets a tag: confirmed guests (plus the waitlist if asked), only the chosen groups, sorted by group
 * (in the event's order) then last name, then any blank tags. Returns [{ first, last, group, tagline, blank }].
 */
export function nameTagPeople(event, guests, options = DEFAULT_TAG_OPTIONS) {
  const groups = event?.event_groups || [];
  const pick = options.groups ? new Set(options.groups) : null;
  const rank = (g) => {
    const i = groups.indexOf(g);
    return i < 0 ? groups.length : i;
  };
  const people = (guests || [])
    .filter((g) => g.registration_status === "confirmed" || (options.includeWaitlist && g.registration_status === "waitlisted"))
    .filter((g) => !pick || pick.has(g.registration_group || ""))
    .map((g) => ({ uid: g.profile_uid || "", first: g.first_name || "", last: g.last_name || "", group: g.registration_group || "", tagline: g.tag_line || "" }))
    .sort((a, b) => rank(a.group) - rank(b.group) || a.last.localeCompare(b.last) || a.first.localeCompare(b.first));
  const blanks = Math.max(0, Math.min(200, Number(options.blanks) || 0));
  for (let i = 0; i < blanks; i += 1) people.push({ first: "", last: "", group: "", tagline: "", blank: true });
  return people;
}

/** How many pages the tags will take. */
export const nameTagPages = (count, layoutKey) => {
  const L = TAG_LAYOUTS[layoutKey] || TAG_LAYOUTS[8];
  return Math.ceil(count / (L.cols * L.rows));
};

function drawTag(doc, x, y, L, p, ctx) {
  const { fields, color, groups, title, date } = ctx;
  const k = L.h / BASE_H; // scale from the 8-per-page tag
  const pad = 0.15 * k;
  const inner = L.w - pad * 2;
  const cx = x + L.w / 2;

  // Cutting guide (light, so it also works on pre-cut badge paper)
  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.01);
  doc.roundedRect(x, y, L.w, L.h, 0.08 * k, 0.08 * k, "S");

  // Band: the group, else the event name, else nothing
  const groupInBand = fields.group && p.group;
  // Blank tags (walk-ins) leave the band empty to write the group in; the event name goes to the footer.
  const bandText = p.blank ? "" : groupInBand ? p.group.toUpperCase() : fields.event && title ? title.toUpperCase() : "";
  const bandH = bandText || p.blank ? 0.5 * k : 0;
  if (p.blank) {
    doc.setDrawColor(150, 150, 150);
    doc.setLineWidth(0.01 * k);
    doc.line(x + pad * 2, y + bandH - 0.08 * k, x + L.w - pad * 2, y + bandH - 0.08 * k); // write the group here
  } else if (bandText) {
    const hex = groupInBand ? GROUP_COLORS[Math.max(0, groups.indexOf(p.group)) % GROUP_COLORS.length] : NO_GROUP_COLOR;
    if (color) {
      doc.setFillColor(...hexToRgb(hex));
      doc.roundedRect(x, y, L.w, bandH, 0.08 * k, 0.08 * k, "F"); // rounded top corners, matching the outline
      doc.rect(x, y + bandH / 2, L.w, bandH / 2, "F");
      doc.setTextColor(255, 255, 255);
    } else {
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.02 * k);
      doc.line(x + pad, y + bandH, x + L.w - pad, y + bandH);
      doc.setTextColor(0, 0, 0);
    }
    doc.setFont("helvetica", "bold");
    const fit = fitLines(doc, pdfText(bandText), inner, 16 * k, 6 * k, 2);
    doc.setFontSize(fit.size);
    const lineH = (fit.size / 72) * 1.1;
    const firstBase = y + bandH / 2 - ((fit.lines.length - 1) * lineH) / 2 + (fit.size / 72) * 0.35;
    fit.lines.forEach((line, i) => doc.text(line, cx, firstBase + i * lineH, { align: "center" }));
  }

  // Footer: event name (when the band shows the group) and date
  const footerParts = [];
  if (fields.event && title && (groupInBand || p.blank)) footerParts.push(title);
  if (fields.date && date) footerParts.push(date);
  const footer = pdfText(footerParts.join(" · "));
  let footerH = 0;
  if (footer) {
    doc.setFont("helvetica", "normal");
    doc.setTextColor(110, 110, 110);
    const fit = fitLines(doc, footer, inner, 10 * k, 6 * k, 2); // a long event name wraps onto a second line
    doc.setFontSize(fit.size);
    const lineH = (fit.size / 72) * 1.15;
    const lastBase = y + L.h - 0.2 * k;
    fit.lines.forEach((line, i) => doc.text(line, cx, lastBase - (fit.lines.length - 1 - i) * lineH, { align: "center" }));
    footerH = 0.35 * k + (fit.lines.length - 1) * lineH;
  }

  // Middle: name lines, then the tagline
  const top = y + bandH;
  const bottom = y + L.h - footerH;
  if (p.blank) {
    doc.setDrawColor(150, 150, 150);
    doc.setLineWidth(0.01 * k);
    const lineY = top + (bottom - top) * 0.62;
    doc.line(x + pad * 2, lineY, x + L.w - pad * 2, lineY);
    return;
  }
  const textCx = cx;
  const textW = inner;
  const lines = [];
  const first = fields.first ? pdfText(p.first) : "";
  const last = fields.last ? pdfText(p.last) : "";
  if (first) lines.push({ text: first, max: 32, min: 12, bold: true, grey: false });
  if (last) lines.push({ text: last, max: first ? 18 : 32, min: 9, bold: !first, grey: false });
  if (!lines.length) lines.push({ text: pdfText(p.first || p.last || "Guest"), max: 32, min: 12, bold: true, grey: false });
  if (fields.tagline && p.tagline) lines.push({ text: pdfText(p.tagline), max: 11, min: 7, bold: false, grey: true });

  const sized = lines.map((l) => {
    doc.setFont("helvetica", l.bold ? "bold" : "normal");
    const fit = fitLines(doc, l.text, textW, l.max * k, l.min * k, 1);
    return { ...l, text: fit.lines[0], size: fit.size, h: (fit.size / 72) * 1.2 };
  });
  const total = sized.reduce((sum, l) => sum + l.h, 0);
  let cursor = top + (bottom - top - total) / 2;
  sized.forEach((l) => {
    cursor += l.h;
    doc.setFont("helvetica", l.bold ? "bold" : "normal");
    doc.setFontSize(l.size);
    if (l.grey) doc.setTextColor(100, 100, 100);
    else doc.setTextColor(20, 20, 20);
    doc.text(l.text, textCx, cursor - l.h * 0.25, { align: "center" });
  });
}

/** The PDF itself (a jsPDF document), so it can be tested without saving. */
export function buildNameTagsPdf(event, people, options = DEFAULT_TAG_OPTIONS) {
  const L = TAG_LAYOUTS[options.layout] || TAG_LAYOUTS[8];
  const doc = new jsPDF({ unit: "in", format: "letter", orientation: L.orientation });
  const ctx = {
    fields: { ...DEFAULT_TAG_OPTIONS.fields, ...(options.fields || {}) },
    color: options.color !== false,
    groups: event?.event_groups || [],
    title: pdfText(event?.event_title || ""),
    date: eventDate(event),
  };
  const perPage = L.cols * L.rows;
  people.forEach((p, i) => {
    if (i > 0 && i % perPage === 0) doc.addPage();
    const slot = i % perPage;
    drawTag(doc, L.left + (slot % L.cols) * L.pitchX, L.top + Math.floor(slot / L.cols) * L.pitchY, L, p, ctx);
  });
  return doc;
}

/** Make and save the name tags. Returns how many tags were made (0 = nothing to print, nothing saved). */
export async function downloadNameTags(event, guests, options = DEFAULT_TAG_OPTIONS) {
  const people = nameTagPeople(event, guests, options);
  if (!people.length) return 0;
  const doc = buildNameTagsPdf(event, people, options);
  const name = `${safeName(event?.event_title)}_name_tags.pdf`;
  if (Platform.OS === "web") await saveFile({ name, blob: doc.output("blob") });
  else await saveFile({ name, mime: "application/pdf", base64: doc.output("datauristring").split(",")[1] });
  return people.length;
}

// --------------------------------------------------------------------------- //
// Check-in QR poster
// --------------------------------------------------------------------------- //

/** A one-page poster for the venue entrance: event name, date, a big QR and "Scan to check in". */
export function buildCheckInPosterPdf(event, url) {
  const doc = new jsPDF({ unit: "in", format: "letter", orientation: "portrait" });
  const W = 8.5;
  const inner = W - 1.5;
  doc.setFillColor(194, 24, 91);
  doc.rect(0, 0, W, 1.1, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(30);
  doc.text("CHECK IN HERE", W / 2, 0.72, { align: "center" });

  doc.setTextColor(20, 20, 20);
  const title = fitLines(doc, pdfText(event?.event_title || "Event"), inner, 28, 14, 2);
  doc.setFontSize(title.size);
  title.lines.forEach((line, i) => doc.text(line, W / 2, 1.85 + i * (title.size / 72) * 1.2, { align: "center" }));

  const date = eventDate(event);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(90, 90, 90);
  doc.setFontSize(16);
  if (date) doc.text(date, W / 2, 2.75, { align: "center" });

  const q = 5;
  drawQr(doc, url, (W - q) / 2, 3.1, q);

  doc.setTextColor(20, 20, 20);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.text("Scan with the SmartLinks360 app to check in", W / 2, 8.75, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(13);
  doc.setTextColor(110, 110, 110);
  doc.text("Open the event in SmartLinks360 and tap \"Scan the check-in QR\", or use your phone's camera.", W / 2, 9.15, { align: "center" });
  doc.text("Registered guests only.", W / 2, 9.45, { align: "center" });
  return doc;
}

export async function downloadCheckInPoster(event, url) {
  const doc = buildCheckInPosterPdf(event, url);
  const name = `${safeName(event?.event_title)}_check_in_QR.pdf`;
  if (Platform.OS === "web") await saveFile({ name, blob: doc.output("blob") });
  else await saveFile({ name, mime: "application/pdf", base64: doc.output("datauristring").split(",")[1] });
}
