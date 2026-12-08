/**
 * Small text helpers for the Feed cards.
 */

/** "just now", "5m ago", "3h ago", "2d ago", "3w ago", "4mo ago", "1y ago" from an age in seconds. */
export function formatAgo(ageSeconds) {
  const s = Number(ageSeconds);
  if (ageSeconds === null || ageSeconds === undefined || !Number.isFinite(s)) return "";
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  if (d < 30) return `${Math.floor(d / 7)}w ago`;
  if (d < 365) return `${Math.floor(d / 30)}mo ago`;
  return `${Math.floor(d / 365)}y ago`;
}

// How posts often start before the thing itself: "Looking for a ...", "I can build ...".
const LEAD_IN =
  /^\s*(?:(?:i'?m|i am|we'?re|we are)\s+)?(?:looking\s+for|seeking|in\s+need\s+of|need(?:ed)?|want(?:\s+to\s+(?:buy|hire))?|offering|selling|providing|i\s+(?:need|want(?:\s+to\s+(?:buy|hire))?|offer|sell|make|teach|provide|can(?:\s+(?:do|provide|build|make|teach))?|will(?:\s+(?:do|build|make|teach))?)|i'?ll(?:\s+(?:do|build|make|teach))?)\s+/i;
const ARTICLE = /^\s*(?:\d+|a|an|the|some|someone\s+to|somebody\s+to|someone\s+who\s+can)\s+/i;

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The description minus a restated title, for a one-line preview under the title.
 * "Build Patios. I can build a 520 sq ft patio..." (title "Build Patios") -> "I can build a 520 sq ft patio..."
 * "Looking for a used mini fridge, can pick up in Santa Clara." (title "Used Mini Fridge") -> "Can pick up in Santa Clara."
 * Returns "" when nothing is left beyond the title.
 */
export function descriptionSnippet(title, description) {
  const text = String(description || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  const words = String(title || "").match(/[A-Za-z0-9$]+/g) || [];
  if (!words.length) return text;

  const titleAtStart = new RegExp(`^${words.map(escapeRegExp).join("[^A-Za-z0-9$]+")}(?![A-Za-z0-9])`, "i");
  let rest = text;
  for (let i = 0; i < 3 && !titleAtStart.test(rest); i++) {
    const next = rest.replace(LEAD_IN, "").replace(ARTICLE, "");
    if (next === rest) break;
    rest = next;
  }
  const m = rest.match(titleAtStart);
  if (!m) return text; // the description doesn't start by repeating the title: show it as written

  rest = rest
    .slice(m[0].length)
    .replace(/^[\s,.;:!?)\-–—]+/, "")
    .replace(/^(?:and|so|but)\s+/i, "")
    .trim();
  if (!/[A-Za-z0-9]/.test(rest)) return "";
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

const ORDINAL = { 1: "1st", 2: "2nd", 3: "3rd" };

/** "1st", "2nd · via Bob B.", "In your circles · friend", or "" when you're not connected. */
/** "personal_friend" -> "Friend", "professional_just_met" -> "Just Met", "colleagues" -> "Colleagues". */
export function circleLabel(value) {
  const v = String(value ?? "").trim().toLowerCase();
  if (!v || v === "none") return "";
  const words = v.replace(/^(personal|professional)_/, "").split("_");
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

export function connectionLabel(item) {
  const rel = item?.in_my_circles ? circleLabel(item.in_my_circles) : "";
  if (item?.connection_degree) {
    const via = item.connection_via && item.connection_degree > 1 ? ` · via ${item.connection_via}` : "";
    return `${ORDINAL[item.connection_degree]}${via || (rel ? ` · ${rel}` : "")}`;
  }
  return rel ? `In your circles · ${rel}` : "";
}

/** "1.4 mi" under 10 miles, "23 mi" above; "" when unknown. */
export function formatMiles(miles) {
  if (miles == null || miles === "") return "";
  const n = Number(miles);
  if (!Number.isFinite(n)) return "";
  return n < 10 ? `${n.toFixed(1)} mi` : `${Math.round(n)} mi`;
}

/** "$3,000 total", "$40 / hr", "Free"; "" when there's no price. */
export function formatPrice(cost) {
  const raw = String(cost ?? "").trim();
  if (!raw) return "";
  if (raw.toLowerCase() === "free") return "Free";
  const m = raw.replace(/^\$/, "").match(/^([\d,]+(?:\.\d+)?)\s*(.*)$/);
  if (!m) return raw;
  const n = Number(m[1].replace(/,/g, ""));
  const cents = Number.isInteger(n) ? 0 : 2;
  const amount = Number.isFinite(n) ? `$${n.toLocaleString("en-US", { minimumFractionDigits: cents, maximumFractionDigits: cents })}` : `$${m[1]}`;
  const unit = m[2].trim();
  if (!unit) return amount;
  return unit.startsWith("/") ? `${amount} / ${unit.slice(1).trim()}` : `${amount} ${unit}`;
}
