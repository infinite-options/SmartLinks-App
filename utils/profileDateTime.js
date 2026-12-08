// Shared helpers for Offering / Seeking date-time fields ("YYYY-MM-DD HH:mm" storage).

export const toDateTimeLocalValue = (value) => {
  if (!value || typeof value !== "string" || value.trim() === "") return "";
  return value.trim().replace(" ", "T").substring(0, 16);
};

export const fromDateTimeLocalValue = (value) => {
  if (!value || typeof value !== "string" || value.trim() === "") return "";
  return value.trim().replace("T", " ").substring(0, 16);
};

export const formatDateForDisplay = (date) => {
  if (!date || !(date instanceof Date) || isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${m}-${d}-${y}`;
};

/** Compact date for small controls (e.g. 10/1/2026). */
export const formatDateCompactForDisplay = (date) => {
  if (!date || !(date instanceof Date) || isNaN(date.getTime())) return "";
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
};

/** Compact stored datetime for display (e.g. 10/1/2026 11:07). */
export const formatDateTimeCompactForDisplay = (value) => {
  if (!value || typeof value !== "string" || value.trim() === "") return "";
  const { date, time } = parseDateTime(value);
  if (!date) return value.trim();
  const datePart = formatDateCompactForDisplay(date);
  if (!time) return datePart;
  return `${datePart} ${formatTimeForDisplay(time)}`;
};

/** Web `<input type="date">` value from stored datetime. */
export const toDateInputValue = (value) => {
  const { date } = parseDateTime(value || "");
  if (!date || isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

/** Web `<input type="time">` value from stored datetime. */
export const toTimeInputValue = (value) => {
  const { time } = parseDateTime(value || "");
  if (!time || isNaN(time.getTime())) return "";
  return formatTimeForDisplay(time);
};

export const formatTimeForDisplay = (date) => {
  if (!date || !(date instanceof Date) || isNaN(date.getTime())) return "";
  const h = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${min}`;
};

/** Display stored "YYYY-MM-DD HH:mm" as "mm-dd-yyyy hh:mm" (edit forms). */
export const formatDateTimeForDisplay = (value) => {
  if (!value || typeof value !== "string" || value.trim() === "") return "";
  const { date, time } = parseDateTime(value);
  if (!date || !time) return value;
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const y = date.getFullYear();
  const h = String(time.getHours()).padStart(2, "0");
  const min = String(time.getMinutes()).padStart(2, "0");
  return `${m}-${d}-${y} ${h}:${min}`;
};

export const isStartDateValid = (date) => {
  if (!date || !(date instanceof Date) || isNaN(date.getTime())) return false;
  const now = new Date();
  return date.getTime() >= now.getTime();
};

export const isEndDateValid = (endDateTime, startValue) => {
  if (!endDateTime || !(endDateTime instanceof Date) || isNaN(endDateTime.getTime())) return false;
  if (!startValue || typeof startValue !== "string" || startValue.trim() === "") return true;
  const { date: startDate, time: startTime } = parseDateTime(startValue);
  if (!startDate || !startTime) return true;
  const startDateTime = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate(), startTime.getHours(), startTime.getMinutes());
  return endDateTime.getTime() > startDateTime.getTime();
};

export const parseDateTime = (value) => {
  if (!value || typeof value !== "string" || value.trim() === "") return { date: null, time: null };
  const trimmed = value.trim();
  const spaceMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})/);
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{1,2}):(\d{2})/);
  const match = spaceMatch || isoMatch;
  if (match) {
    const [, y, m, d, h, min] = match;
    const date = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10));
    const time = new Date(2000, 0, 1, parseInt(h, 10), parseInt(min, 10));
    return { date, time };
  }
  const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dateOnlyMatch) {
    const [, y, m, d] = dateOnlyMatch;
    const date = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10));
    return { date, time: new Date(2000, 0, 1, 9, 0) };
  }
  return { date: null, time: null };
};

/** Month/year only fields ("MM/YYYY" storage), used by the Experience / Education date pickers. */
export const parseMonthYear = (value) => {
  if (!value || typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  const month = parseInt(match[1], 10);
  const year = parseInt(match[2], 10);
  if (month < 1 || month > 12) return null;
  return new Date(year, month - 1, 1);
};

export const formatMonthYear = (date) => {
  if (!date || !(date instanceof Date) || isNaN(date.getTime())) return "";
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${m}/${date.getFullYear()}`;
};

/** "MM/YYYY" -> "YYYY-MM" for the web <input type="month"> value. */
export const toMonthInputValue = (value) => {
  const d = parseMonthYear(value);
  if (!d) return "";
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${m}`;
};

/** "YYYY-MM" (from <input type="month">) -> "MM/YYYY" for storage. */
export const fromMonthInputValue = (value) => {
  if (!value || typeof value !== "string") return "";
  const match = value.trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return "";
  return `${match[2]}/${match[1]}`;
};

/**
 * Format month/year while typing. Keeps year digit-by-digit (never expands "1" to "1901").
 * Typical shape: "MM/YYYY". Digits past 2 without a slash become "MM/…".
 */
export const formatMonthYearTyping = (text) => {
  let cleaned = String(text || "").replace(/[^\d/]/g, "");
  const slashIndex = cleaned.indexOf("/");
  if (slashIndex !== -1) {
    cleaned = cleaned.slice(0, slashIndex + 1) + cleaned.slice(slashIndex + 1).replace(/\//g, "");
  }

  if (!cleaned.includes("/")) {
    const digits = cleaned.slice(0, 6);
    if (digits.length <= 2) return digits;
    cleaned = `${digits.slice(0, 2)}/${digits.slice(2)}`;
  }

  const [monthPart = "", yearPart = ""] = cleaned.split("/");
  let month = monthPart.slice(0, 2);
  let year = yearPart.slice(0, 4);

  if (month.length === 2) {
    const m = parseInt(month, 10);
    if (m > 12) {
      year = `${month[1]}${year}`.slice(0, 4);
      month = month[0];
    } else if (m === 0) {
      month = month[0];
    }
  }

  return `${month}/${year}`;
};

/** Pad a single-digit month on blur; leave incomplete years alone. */
export const normalizeMonthYearOnBlur = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^\d{4}$/.test(raw)) return raw;
  if (!raw.includes("/")) {
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    if (digits.length <= 2) return digits.length === 1 && digits !== "0" ? `0${digits}` : digits;
    return normalizeMonthYearOnBlur(`${digits.slice(0, 2)}/${digits.slice(2)}`);
  }
  const [monthPart = "", yearPart = ""] = raw.split("/");
  let month = monthPart.replace(/\D/g, "").slice(0, 2);
  const year = yearPart.replace(/\D/g, "").slice(0, 4);
  if (month.length === 1 && month !== "0") month = `0${month}`;
  if (month === "00") month = "0";
  return year ? `${month}/${year}` : `${month}/`;
};

/** True when the given "MM/YYYY" string (or Date) falls after the current month — used to block future Experience/Education dates. */
export const isMonthYearInFuture = (value) => {
  const date = value instanceof Date ? value : parseMonthYear(value);
  if (!date) return false;
  const now = new Date();
  const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const candidateMonthStart = new Date(date.getFullYear(), date.getMonth(), 1);
  return candidateMonthStart.getTime() > currentMonthStart.getTime();
};

/** Current month as "YYYY-MM", for capping the web <input type="month"> at today. */
export const currentMonthInputValue = () => {
  const now = new Date();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${now.getFullYear()}-${m}`;
};

export const combineDateTime = (date, time) => {
  if (!date || !(date instanceof Date) || isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const h = time && time instanceof Date && !isNaN(time.getTime()) ? String(time.getHours()).padStart(2, "0") : "00";
  const min = time && time instanceof Date && !isNaN(time.getTime()) ? String(time.getMinutes()).padStart(2, "0") : "00";
  return `${y}-${m}-${d} ${h}:${min}`;
};

const pad2 = (n) => String(n).padStart(2, "0");

/** Device-local "YYYY-MM-DD HH:mm" (what the pickers hold) -> UTC ISO string for the API. "" if unparseable. */
export const localStoredToUtcIso = (value) => {
  const { date, time } = parseDateTime(value || "");
  if (!date || !time) return "";
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes()).toISOString();
};

/** UTC ISO string from the API -> device-local "YYYY-MM-DD HH:mm", shown in the user's own time zone. */
export const utcIsoToLocalStored = (value) => {
  if (!value || typeof value !== "string") return "";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
