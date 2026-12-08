/**
 * Compatibility wrapper — canonical social-link helpers live in socialLinksCodec.js.
 * Returns [{ platform, label, icon, url, title }] for display components.
 */
export { formatSocialUrlLabel, normalizeSocialLinks, socialPlatformMeta, SOCIAL_PLATFORM_OPTIONS } from "./socialLinksCodec";
import { normalizeSocialLinks } from "./socialLinksCodec";

export function mapSocialLinksForMiniCard(user) {
  return normalizeSocialLinks(user).map((link) => ({
    platform: link.platform,
    label: link.title || "",
    title: link.title || "",
    icon: link.icon,
    url: link.url,
  }));
}
