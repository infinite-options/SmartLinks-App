/**
 * Friendly short labels for gift-registry product links.
 * Display "Amazon" while Linking.openURL still uses the full URL.
 */

const KNOWN_HOST_LABELS = [
  { match: /(^|\.)amazon\./i, label: "Amazon" },
  { match: /(^|\.)amzn\.to$/i, label: "Amazon" },
  { match: /(^|\.)walmart\./i, label: "Walmart" },
  { match: /(^|\.)target\./i, label: "Target" },
  { match: /(^|\.)bestbuy\./i, label: "Best Buy" },
  { match: /(^|\.)ebay\./i, label: "eBay" },
  { match: /(^|\.)etsy\./i, label: "Etsy" },
  { match: /(^|\.)apple\./i, label: "Apple" },
  { match: /(^|\.)nike\./i, label: "Nike" },
  { match: /(^|\.)costco\./i, label: "Costco" },
  { match: /(^|\.)homedepot\./i, label: "Home Depot" },
  { match: /(^|\.)lowes\./i, label: "Lowe's" },
  { match: /(^|\.)ikea\./i, label: "IKEA" },
  { match: /(^|\.)wayfair\./i, label: "Wayfair" },
  { match: /(^|\.)chewy\./i, label: "Chewy" },
  { match: /(^|\.)nordstrom\./i, label: "Nordstrom" },
  { match: /(^|\.)macys\./i, label: "Macy's" },
  { match: /(^|\.)sephora\./i, label: "Sephora" },
  { match: /(^|\.)ulta\./i, label: "Ulta" },
  { match: /(^|\.)rei\./i, label: "REI" },
  { match: /(^|\.)adidas\./i, label: "Adidas" },
  { match: /(^|\.)shopify\./i, label: "Shopify" },
  { match: /(^|\.)google\./i, label: "Google" },
];

/** Normalize a raw product link into an absolute http(s) URL, or "" if empty. */
export function normalizeProductLinkUrl(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  if (/^https?:\/\//i.test(text)) return text;
  return `https://${text}`;
}

function hostnameFromUrl(url) {
  try {
    const host = new URL(url).hostname || "";
    return host.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

/** Common multi-part public suffixes where the brand is one segment earlier. */
const MULTI_PART_TLDS = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "com.br",
  "com.mx",
  "co.in",
  "com.cn",
  "co.nz",
  "co.kr",
]);

function titleCaseLabel(raw) {
  const text = String(raw || "");
  if (!text) return "Link";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Brand label from host: use the registrable name, not a subdomain.
 * direct.ps.com → Ps ; shop.nike.com → Nike ; amazon.com → Amazon
 */
function titleCaseHostLabel(host) {
  const parts = String(host || "")
    .toLowerCase()
    .split(".")
    .filter(Boolean);
  if (parts.length === 0) return "Link";
  if (parts.length === 1) return titleCaseLabel(parts[0]);

  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  let brand;
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    brand = parts[parts.length - 3];
  } else {
    brand = parts[parts.length - 2];
  }
  return titleCaseLabel(brand);
}

/** Short label for display (e.g. "Amazon"); empty string when no link. */
export function productLinkDisplayLabel(raw) {
  const url = normalizeProductLinkUrl(raw);
  if (!url) return "";
  const host = hostnameFromUrl(url);
  if (!host) return "Link";
  for (const { match, label } of KNOWN_HOST_LABELS) {
    if (match.test(host)) return label;
  }
  return titleCaseHostLabel(host);
}
