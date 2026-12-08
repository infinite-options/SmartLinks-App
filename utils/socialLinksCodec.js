/**
 * Personal social links: platform (icon) + optional title + URL.
 *
 * Storage keys in social_links / social_link.social_link_name:
 *   - untitled → platform key ("linkedin", "youtube", …)
 *   - titled   → the title itself ("Building a Tiny Home")
 *   - legacy   → "youtube::Title" still decoded on read
 *
 * Visibility: backend looks up social_links_public with a LOWERCASED key
 * (`platform_lower`). FE must send public-map keys lowercased; values 1/0.
 */

export const SOCIAL_PLATFORM_OPTIONS = [
  { value: "linkedin", label: "LinkedIn", icon: "logo-linkedin" },
  { value: "instagram", label: "Instagram", icon: "logo-instagram" },
  { value: "twitter", label: "X / Twitter", icon: "logo-twitter" },
  { value: "youtube", label: "YouTube", icon: "logo-youtube" },
  { value: "facebook", label: "Facebook", icon: "logo-facebook" },
  { value: "tiktok", label: "TikTok", icon: "logo-tiktok" },
  { value: "github", label: "GitHub", icon: "logo-github" },
  { value: "website", label: "Website", icon: "link-outline" },
  { value: "link", label: "Other / Link", icon: "link-outline" },
];

const PLATFORM_META = SOCIAL_PLATFORM_OPTIONS.reduce((acc, opt) => {
  acc[opt.value] = opt;
  return acc;
}, {});

const TITLE_SEP = "::";

export function socialPlatformMeta(platform) {
  const key = String(platform || "")
    .toLowerCase()
    .trim();
  if (key === "x") return PLATFORM_META.twitter;
  return PLATFORM_META[key] || PLATFORM_META.link;
}

export function inferPlatformFromUrl(url) {
  const u = String(url || "").toLowerCase();
  if (!u) return "link";
  if (u.includes("linkedin.com")) return "linkedin";
  if (u.includes("instagram.com")) return "instagram";
  if (u.includes("twitter.com") || u.includes("x.com")) return "twitter";
  if (u.includes("youtube.com") || u.includes("youtu.be")) return "youtube";
  if (u.includes("facebook.com") || u.includes("fb.com")) return "facebook";
  if (u.includes("tiktok.com")) return "tiktok";
  if (u.includes("github.com")) return "github";
  return "link";
}

/** Key written on PUT: title if set, otherwise platform. */
export function encodeSocialLinkKey(platform, title) {
  const t = String(title || "").trim();
  if (t) return t.split(TITLE_SEP).join("—");
  return (
    String(platform || "link")
      .toLowerCase()
      .trim() || "link"
  );
}

/** Backend public-map lookup key (must match platform_lower). */
export function socialLinkPublicKey(key) {
  return String(key || "")
    .trim()
    .toLowerCase();
}

export function decodeSocialLinkKey(key, url = "") {
  const raw = String(key || "").trim();
  if (!raw) return { platform: "link", title: "" };
  const sep = raw.indexOf(TITLE_SEP);
  if (sep !== -1) {
    return {
      platform: raw.slice(0, sep).toLowerCase().trim() || "link",
      title: raw.slice(sep + TITLE_SEP.length).trim(),
    };
  }
  const lower = raw.toLowerCase();
  if (PLATFORM_META[lower] || lower === "x") {
    return { platform: lower === "x" ? "twitter" : lower, title: "" };
  }
  const inferred = inferPlatformFromUrl(url);
  return { platform: inferred !== "link" ? inferred : "link", title: raw };
}

export function isSocialLinkPublicFlag(value) {
  if (value === false || value === 0 || value === "0") return false;
  if (value === true || value === 1 || value === "1") return true;
  return null;
}

/**
 * Profile display rows. Prefers links_info (has social_link_is_public).
 * Hidden rows are omitted.
 */
export function normalizeSocialLinks(user) {
  if (!user || typeof user !== "object") return [];
  const out = [];
  const seen = new Set();

  const push = (platform, title, url, isPublic) => {
    const trimmedUrl = String(url || "").trim();
    if (!trimmedUrl) return;
    const flag = isSocialLinkPublicFlag(isPublic);
    if (flag === false) return;
    const meta = socialPlatformMeta(platform);
    const t = String(title || "").trim();
    const dedupe = `${meta.value}|${t}|${trimmedUrl}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    out.push({
      platform: meta.value,
      title: t,
      label: t,
      icon: meta.icon,
      url: trimmedUrl,
      isPublic: true,
    });
  };

  if (Array.isArray(user.socialLinks)) {
    user.socialLinks.forEach((row) => {
      if (!row) return;
      push(row.platform, row.title ?? row.label, row.url, row.isPublic !== false);
    });
  }

  const linksInfo = Array.isArray(user.links_info) ? user.links_info : [];
  if (linksInfo.length > 0) {
    linksInfo.forEach((row) => {
      if (!row) return;
      const url = row.social_link_url || row.url || "";
      const decoded = decodeSocialLinkKey(row.social_link_name || row.platform || "", url);
      const flag = isSocialLinkPublicFlag(row.social_link_is_public ?? row.isPublic);
      push(decoded.platform, decoded.title, url, flag === null ? true : flag);
    });
    return out;
  }

  let socialMap = user.social_links;
  if (typeof socialMap === "string") {
    try {
      socialMap = JSON.parse(socialMap);
    } catch {
      socialMap = null;
    }
  }
  let pub = user.social_links_public;
  if (typeof pub === "string") {
    try {
      pub = JSON.parse(pub);
    } catch {
      pub = null;
    }
  }
  if (!pub || typeof pub !== "object" || Array.isArray(pub)) pub = {};

  if (socialMap && typeof socialMap === "object" && !Array.isArray(socialMap)) {
    Object.entries(socialMap).forEach(([key, url]) => {
      const decoded = decodeSocialLinkKey(key, url);
      const flag = isSocialLinkPublicFlag(pub[key] ?? pub[socialLinkPublicKey(key)]);
      push(decoded.platform, decoded.title, url, flag === null ? true : flag);
    });
  }

  ["linkedin", "instagram", "twitter", "facebook", "youtube", "website"].forEach((key) => {
    if (user[key]) push(key, "", user[key], true);
  });

  return out;
}

export function formatSocialUrlLabel(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  return raw.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}
