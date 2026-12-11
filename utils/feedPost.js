/**
 * Feed post actions: open the detail screen, message the poster, refer (share / recommend),
 * and save. Shared by FeedScreen and PostLinkScreen.
 */
import { Platform, Share } from "react-native";
import * as Clipboard from "expo-clipboard";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { FEED_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "./httpMiddleware";
import { expertiseDataForCartModal, profileDataForCartModal, parseOfferingBountyAmount } from "./offeringCartUtils";
import { pickSeekingListingCommerceFields } from "./wishResubmission";
import { getPersonalDisplayFlags } from "./profileAudience";
import { recordOfferingMessageResponse } from "./offeringMessageResponse";
import { recordWishMessageResponse } from "./wishMessageResponse";
import { buildOfferingReplyContext, buildSeekingReplyContext } from "./chatReplyContext";
import { clearUserProfileCacheStorage } from "./sessionProfile";

const FEED_SAVES_ENDPOINT = `${FEED_ENDPOINT}/saves`;
export const FEED_POST_ENDPOINT = `${FEED_ENDPOINT}/post`;
const FEED_VIEWS_ENDPOINT = `${FEED_ENDPOINT}/views`;
const PUBLIC_SITE = "https://smartlinks360.com";

// ---------------------------------------------------------------------------
// Detail screens: feed rows carry the post's own columns, mapped the same way SearchScreen does.
// ---------------------------------------------------------------------------

export function offeringDetailParams(item) {
  return {
    expertiseData: {
      ...expertiseDataForCartModal(item, item.profile_uid),
      profile_expertise_is_public: item.profile_expertise_is_public,
      profile_expertise_visibility: item.profile_expertise_visibility,
      isPublic: String(item.profile_expertise_is_public) === "1",
    },
    profileData: profileDataForCartModal(item),
    profile_uid: item.profile_uid,
    returnTo: "Feed",
    feedItem: item, // FeedPostContext shows what the card showed (posted, connection, distance, Save, Refer)
  };
}

export function wishDetailParams(item, extra = {}) {
  return {
    wishData: {
      wish_uid: item.profile_wish_uid,
      profile_wish_uid: item.profile_wish_uid,
      title: item.profile_wish_title,
      description: item.profile_wish_description,
      bounty: item.profile_wish_bounty,
      cost: item.profile_wish_cost,
      profile_wish_quantity: item.profile_wish_quantity || "",
      profile_wish_image: item.profile_wish_image || "",
      profile_wish_image_is_public: item.profile_wish_image_is_public,
      profile_wish_start: item.profile_wish_start || "",
      profile_wish_end: item.profile_wish_end || "",
      profile_wish_location: item.profile_wish_location || "",
      profile_wish_latitude: item.profile_wish_latitude ?? null,
      profile_wish_longitude: item.profile_wish_longitude ?? null,
      profile_wish_city: item.profile_wish_city || "",
      profile_wish_state: item.profile_wish_state || "",
      profile_wish_zip: item.profile_wish_zip || "",
      profile_wish_mode: item.profile_wish_mode || "",
      profile_wish_bounty_type: wishBountyType(item),
      ...pickSeekingListingCommerceFields(item),
      profile_wish_updated_at: item.profile_wish_updated_at,
      profile_wish_moderated: item.profile_wish_moderated,
      profile_personal_moderated: item.profile_personal_moderated ?? null,
      profile_wish_is_public: item.profile_wish_is_public,
      profile_wish_visibility: item.profile_wish_visibility,
      isPublic: String(item.profile_wish_is_public) === "1",
    },
    profileData: {
      firstName: item.profile_personal_first_name || "",
      lastName: item.profile_personal_last_name || "",
      image: item.profile_personal_image || "",
      tagLine: item.profile_personal_tag_line || "",
      city: item.profile_personal_city || "",
      state: item.profile_personal_state || "",
      ...getPersonalDisplayFlags(item),
    },
    profile_uid: item.profile_uid,
    returnTo: "Feed",
    feedItem: item,
    ...extra,
  };
}

export function openPostDetail(navigation, item, extra = {}) {
  recordPostView(item.kind, item.uid, item.profile_uid);
  if (item.kind === "offering") navigation.navigate("OfferingDetail", offeringDetailParams(item));
  else navigation.navigate("WishDetail", wishDetailParams(item, extra));
}

// ---------------------------------------------------------------------------
// Bounty / referral. Splits follow transactions.py:
//   Seeking: whoever refers the person who does it (WishDetail's "I am referring someone else")
//            gets 40% of the bounty.
//   Offering: the buyer gets 40%; people on the connection path between seller and buyer share
//            40%, at most 20% each. A friend who joins from your link is connected through you.
// ---------------------------------------------------------------------------

function wishBountyType(item) {
  return String(item.profile_wish_bounty_type || ((item.profile_wish_bounty ?? item.bounty) ? "per_item" : "none")).toLowerCase();
}

/** {amount, each}: the post's whole bounty, or null when it has none. */
function postBounty(item) {
  const type = item.kind === "offering" ? String(item.profile_expertise_bounty_type || "none").toLowerCase() : wishBountyType(item);
  const bounty = parseOfferingBountyAmount({ profile_expertise_bounty_type: type, bounty: item.bounty });
  return bounty > 0 ? { amount: bounty, each: type === "per_item" } : null;
}

/** "Bounty $100" / "Bounty $10 each" for Feed cards; "" without a bounty. */
export function bountyLabel(item) {
  const b = postBounty(item);
  return b ? `Bounty ${formatMoney(b.amount)}${b.each ? " each" : ""}` : "";
}

/** {amount, each} you could earn by referring, or null when the post has no bounty. */
function referralEarning(item) {
  const b = postBounty(item);
  if (!b) return null;
  const share = item.kind === "seeking" ? 0.4 : 0.2;
  return { amount: Math.round(b.amount * share * 100) / 100, each: b.each };
}

function formatMoney(n) {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

/** "Refer a friend · earn up to $20" (short: "Refer · up to $20", for Feed cards). "" without a bounty. */
export function referLabel(item, { short = false } = {}) {
  const earn = referralEarning(item);
  if (!earn) return "";
  const amount = `${formatMoney(earn.amount)}${earn.each ? " each" : ""}`;
  if (short) return `Refer · up to ${amount}`;
  const who = item.kind === "seeking" ? "Refer someone" : "Refer a friend";
  return `${who} · earn up to ${amount}`;
}

/**
 * One sentence on how the bounty is shared, so "up to $20" next to a "$100 bounty" makes sense.
 * Follows transactions.py: Offering = buyer 40%, connection path 40% (max 20% per person),
 * SmartLinks360 20%; Seeking = the person who referred the one chosen 40%, path 40%, SmartLinks360 20%.
 */
export function referralExplanation(item) {
  const earn = referralEarning(item);
  if (!earn) return "";
  const share = item.kind === "seeking" ? 0.4 : 0.2;
  const bounty = formatMoney(Math.round((earn.amount / share) * 100) / 100);
  const each = earn.each ? " per item" : "";
  if (item.kind === "seeking") {
    return `Bounty ${bounty}${each}: if the person you refer is chosen, you get 40% (${formatMoney(earn.amount)}); the people who connect you share 40% with at most 20% each, and 20% goes to SmartLinks360.`;
  }
  return `Bounty ${bounty}${each}: when someone you refer buys, the buyer gets 40%, the people who connect them (you included) share 40% with at most 20% each (${formatMoney(earn.amount)}), and 20% goes to SmartLinks360.`;
}

/** Link to this post that also records you as the referrer for anyone who signs up from it. */
function postShareUrl(item, referrerUid) {
  const base = Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : PUBLIC_SITE;
  const ref = referrerUid ? `?ref=${encodeURIComponent(referrerUid)}` : "";
  return `${base}/post/${item.kind}/${encodeURIComponent(item.uid)}${ref}`;
}

/** Share sheet on phones (and browsers that have one); otherwise copy the link. Returns "shared" | "copied" | "cancelled". */
async function sharePost(item, referrerUid) {
  const url = postShareUrl(item, referrerUid);
  const what = item.kind === "seeking" ? "Someone on SmartLinks360 is looking for" : "On SmartLinks360:";
  const text = `${what} ${item.title || "this"}`;
  if (Platform.OS === "web") {
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: item.title || "SmartLinks360", text, url });
        return "shared";
      } catch (e) {
        if (e?.name === "AbortError") return "cancelled";
      }
    }
    await Clipboard.setStringAsync(url);
    return "copied";
  }
  const result = await Share.share({ message: `${text}\n${url}`, url, title: item.title || "SmartLinks360" });
  return result?.action === Share.dismissedAction ? "cancelled" : "shared";
}

/** Refer: Seeking opens WishDetail's referral form (that's what pays the referrer); Offering shares a link. */
export async function referPost(navigation, item, referrerUid) {
  if (item.kind === "seeking") {
    navigation.navigate("WishDetail", wishDetailParams(item, { initialHelpType: "refer" }));
    return "opened";
  }
  return sharePost(item, referrerUid);
}

// ---------------------------------------------------------------------------
// Message the poster about this post (same steps as the detail screens' Message buttons).
// ---------------------------------------------------------------------------

export async function messagePoster(navigation, item) {
  const me = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
  const title = String(item.title || "").trim() || (item.kind === "offering" ? "Offering" : "Seeking");
  const otherName = [item.first_name, item.last_name].filter(Boolean).join(" ").trim() || "Chat";
  let reply_context;
  if (item.kind === "offering") {
    let expertiseResponseUid = null;
    if (me && me !== item.profile_uid) {
      try {
        expertiseResponseUid = (await recordOfferingMessageResponse(item.uid, me))?.expertise_response_uid || null;
      } catch (e) {
        console.warn("[Feed] recordOfferingMessageResponse failed:", e);
      }
    }
    reply_context = {
      ...buildOfferingReplyContext({ label: `Offering: ${title}`, profileExpertiseUid: item.uid, expertiseResponseUid }),
      draftText: `Hi! Is "${title}" still available?`,
    };
  } else {
    let wishResponseUid = null;
    if (me && me !== item.profile_uid) {
      try {
        wishResponseUid =
          (
            await recordWishMessageResponse(item.uid, me, {
              responderNote: `I can help with: ${title}`,
              helpType: "help",
            })
          )?.wish_response_uid || null;
      } catch (e) {
        console.warn("[Feed] recordWishMessageResponse failed:", e);
      }
    }
    reply_context = buildSeekingReplyContext({
      label: `Responding to need: ${title}`,
      profileWishUid: item.uid,
      wishResponseUid,
      helpType: "help",
      draftText: `Hi! I can help with "${title}". `,
    });
  }
  navigation.navigate("Chat", {
    other_uid: item.profile_uid,
    other_name: otherName,
    other_image: item.profile_image || null, // the feed only sends a photo the poster made public
    reply_context,
  });
}

// ---------------------------------------------------------------------------
// Save / unsave
// ---------------------------------------------------------------------------

export async function setPostSaved(item, saved) {
  const profileUid = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
  const body = { profile_uid: profileUid, kind: item.kind, uid: item.uid };
  const res = saved
    ? await fetch(FEED_SAVES_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    : await fetch(`${FEED_SAVES_ENDPOINT}?${new URLSearchParams(body).toString()}`, { method: "DELETE" });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.message || "Couldn't update saved posts.");
  }
  return saved;
}

// ---------------------------------------------------------------------------
// Views and your own posts' quick actions
// ---------------------------------------------------------------------------

/** Count a view of someone else's post (one per person per post; fire and forget). */
/** Views / saves / messages on your own post: {views, saves, messages} or null. Uses the same
 * /feed/views route as recordPostView (for the owner it counts nothing and returns the numbers). */
export async function getOwnPostStats(kind, uid) {
  try {
    const me = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
    if (!me || !uid) return null;
    const res = await fetch(FEED_VIEWS_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile_uid: me, kind, uid: String(uid) }),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok && data.stats ? data.stats : null;
  } catch {
    return null;
  }
}

export async function recordPostView(kind, uid, ownerUid) {
  try {
    const me = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
    if (!me || !uid || me === ownerUid) return;
    await fetch(FEED_VIEWS_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile_uid: me, kind, uid }),
    });
  } catch {
    // a missed view count isn't worth bothering anyone about
  }
}

/**
 * Quick action on your own post. action: "hide" | "show" (with visibility) | "sold" | "relist" (with quantity).
 * Returns the updated post. Clears the cached profile so Profile / Edit Profile show the change.
 */
export async function updateOwnPost(item, action, extra = {}) {
  const me = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
  const res = await fetch(`${FEED_POST_ENDPOINT}/${item.kind}/${encodeURIComponent(item.uid)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile_uid: me, action, ...extra }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || "Couldn't update the post.");
  try {
    await clearUserProfileCacheStorage();
  } catch {
    // the profile reloads on its own later
  }
  return data.item;
}
