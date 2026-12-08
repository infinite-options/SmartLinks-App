import { parsePrice } from "./priceUtils";
import { expertiseCartTaxFields } from "./cartLineTax";
import { isBusinessShippingApplicable } from "./businessServiceShipping";
import { isCartItemBuyerPaysShipping, resolveCartLine } from "./cartFulfillmentMethod";
import { buildOfferingCardModel } from "./offeringResubmission";
import { resolvePersonalDisplayFlag, resolveLocationDisplayFlag, PERSONAL_AUDIENCE_KEYS } from "./profileAudience";

/** Parse offering cost string into unit value and unit suffix (e.g. "total", "/hr"). */
export function parseOfferingCostParts(costStr) {
  if (!costStr || String(costStr).toLowerCase() === "free") return { value: 0, units: "" };
  const str = String(costStr).replace(/^\$/, "").trim();
  if (str.toLowerCase().endsWith("total")) {
    const amount = str.replace(/total$/i, "").trim();
    return { value: parseFloat(amount) || 0, units: "total" };
  }
  const match = str.match(/^([\d.]+)\s*(\/[\w\s]+)?$/i) || str.match(/^([\d.]+)/);
  if (!match) return { value: 0, units: "" };
  const value = parseFloat(match[1]) || 0;
  const units = (match[2] || "").trim().toLowerCase();
  return { value, units };
}

export function isOfferingCostTotalUnit(costStr) {
  return parseOfferingCostParts(costStr).units === "total";
}

/** Pretax line total for an offering cart line (unit price × quantity). */
export function getOfferingLinePretax(costStr, qty) {
  const { value } = parseOfferingCostParts(costStr);
  const q = parseInt(qty, 10) || 1;
  return value * q;
}

/** Label suffix for the quantity picker (e.g. "number of hrs"). */
export function getOfferingQuantityLabelSuffix(costStr) {
  const { units } = parseOfferingCostParts(costStr);
  if (!units || units === "total") return "number of items";
  const u = units.replace(/^\//, "").toLowerCase();
  if (u === "each") return "number of items";
  if (u === "hr") return "number of hrs";
  if (u === "day") return "number of days";
  if (u === "week") return "number of weeks";
  if (u === "month") return "number of months";
  if (u === "quarter") return "number of quarters";
  if (u === "year") return "number of years";
  return units;
}

/** Cost breakdown label in Add to Cart / cart summaries. */
export function formatOfferingCostLineLabel(qty, costStr) {
  const { value, units } = parseOfferingCostParts(costStr);
  const unitSuffix = !units || units === "total" ? " each" : units;
  const q = parseInt(qty, 10) || 1;
  if (q <= 1) return `Cost ($${value.toFixed(2)}${unitSuffix})`;
  return `Cost (${q} × $${value.toFixed(2)}${unitSuffix})`;
}

/** Unit price display for cart line (e.g. "$300.00 each" or "$50.00/hr"). */
export function formatOfferingUnitPriceLabel(costStr) {
  const { value, units } = parseOfferingCostParts(costStr);
  if (!units || units === "total") return `$${value.toFixed(2)} each`;
  return `$${value.toFixed(2)}${units}`;
}

export function getOfferingBountyType(offering) {
  return String(offering?.profile_expertise_bounty_type ?? offering?.bounty_type ?? "none")
    .trim()
    .toLowerCase();
}

/** Dollar amount configured on the offering (ignores bounty type). */
export function parseOfferingBountyAmount(offering) {
  const bountyType = getOfferingBountyType(offering);
  if (bountyType === "none") return 0;
  const raw = String(offering?.bounty ?? offering?.profile_expertise_bounty ?? "").trim();
  if (!raw || raw.toLowerCase() === "free") return 0;
  const cleaned = raw.replace(/^\$/, "").trim();
  if (!cleaned) return 0;
  if (cleaned.toLowerCase().endsWith("total")) {
    return parsePrice(cleaned.replace(/\s*total$/i, ""));
  }
  const slashIdx = cleaned.indexOf("/");
  const amountStr = slashIdx >= 0 ? cleaned.slice(0, slashIdx).trim() : cleaned;
  return parsePrice(amountStr);
}

export function hasOfferingBounty(offering) {
  return getOfferingBountyType(offering) !== "none" && parseOfferingBountyAmount(offering) > 0;
}

/** Total bounty $ for a cart line (respects per_item vs total). */
export function getOfferingBountyLineTotal(offering, qty) {
  const bountyType = getOfferingBountyType(offering);
  const amount = parseOfferingBountyAmount(offering);
  if (bountyType === "none" || amount <= 0) return 0;
  const q = parseInt(qty, 10) || 1;
  if (bountyType === "total") return amount;
  return amount * q;
}

/** Remaining stock for an offering, or null when unlimited / not set. */
export function getOfferingMaxQuantity(offering) {
  const raw = offering?.profile_expertise_quantity ?? offering?.quantity ?? offering?.bs_quantity;
  if (raw == null || raw === "") return null;
  const str = String(raw).trim().toLowerCase();
  if (!str || str === "unlimited") return null;
  const n = parseInt(str, 10);
  return Number.isNaN(n) ? null : n;
}

/** How many more units the buyer can add given stock and what's already in cart. */
export function getOfferingMaxAddQuantity(offering, existingInCart = 0) {
  const stockMax = getOfferingMaxQuantity(offering);
  if (stockMax == null) return null;
  const inCart = parseInt(existingInCart, 10) || 0;
  return Math.max(0, stockMax - inCart);
}

/** Stock / cart hint for the Add to Cart modal. */
export function formatOfferingAddToCartStockHint(offering, existingInCart = 0, addingQty = 0) {
  const inCart = parseInt(existingInCart, 10) || 0;
  const adding = Math.max(0, parseInt(addingQty, 10) || 0);
  const stockMax = getOfferingMaxQuantity(offering);
  const maxCanAdd = stockMax != null ? getOfferingMaxAddQuantity(offering, inCart) : null;
  const remainingAfter = stockMax != null ? Math.max(0, stockMax - inCart - adding) : null;

  if (stockMax == null) {
    if (inCart > 0 || adding > 0) {
      const parts = [];
      if (inCart > 0) parts.push(`${inCart} in cart`);
      if (adding > 0) parts.push(`adding ${adding}`);
      return parts.join(" · ");
    }
    return null;
  }
  if (maxCanAdd <= 0) {
    return `${inCart} in cart — maximum available (${stockMax})`;
  }
  const parts = [];
  if (inCart > 0) parts.push(`${inCart} in cart`);
  if (adding > 0) {
    if (remainingAfter <= 0) {
      parts.push(`adding ${adding} (maximum)`);
    } else if (remainingAfter <= 5) {
      parts.push(`adding ${adding} · only ${remainingAfter} more after this`);
    } else {
      parts.push(`adding ${adding} · ${remainingAfter} more after this`);
    }
  } else if (maxCanAdd <= 5) {
    parts.push(`only ${maxCanAdd} more can be added`);
  } else {
    parts.push(`${maxCanAdd} more can be added`);
  }
  return parts.join(" · ");
}

/** Total stock limit for a cart line (offering or business product). */
export function getCartLineStockMax(item) {
  if (!item) return null;
  if (item.itemType === "expertise") return getOfferingMaxQuantity(item);
  const raw = item.bs_quantity;
  if (raw == null || raw === "" || String(raw).toLowerCase() === "unlimited") return null;
  const n = parseInt(raw, 10);
  return Number.isNaN(n) ? null : n;
}

/** How many more units can be added on this cart line before hitting stock. */
export function getCartLineRemainingAddQuantity(item) {
  const stockMax = getCartLineStockMax(item);
  if (stockMax == null) return null;
  const inCart = parseInt(item?.quantity, 10) || 0;
  return Math.max(0, stockMax - inCart);
}

/** Stock badge copy for a line already in the shopping cart. */
export function formatCartLineStockBadge(item) {
  const stockMax = getCartLineStockMax(item);
  if (stockMax == null) return null;
  const inCart = parseInt(item?.quantity, 10) || 0;
  const remaining = Math.max(0, stockMax - inCart);

  if (stockMax <= 0) return "Out of stock";
  if (remaining <= 0) {
    return inCart > 0 ? `${inCart} in cart — maximum (${stockMax})` : "Out of stock";
  }
  if (remaining <= 5) {
    return inCart > 0 ? `${inCart} in cart · only ${remaining} more can be added` : `Only ${remaining} left`;
  }
  return inCart > 0 ? `${inCart} in cart · ${remaining} more can be added` : `${remaining} in stock`;
}

/** Badge colors for cart stock status. */
export function getCartLineStockBadgeStyle(item) {
  const stockMax = getCartLineStockMax(item);
  if (stockMax == null) return null;
  const inCart = parseInt(item?.quantity, 10) || 0;
  const remaining = Math.max(0, stockMax - inCart);
  const atMaximum = remaining <= 0 && inCart >= stockMax && stockMax > 0;
  const isSoldOut = stockMax <= 0 || (remaining <= 0 && inCart === 0);
  const isLow = !atMaximum && !isSoldOut && remaining > 0 && remaining <= 5;

  if (isSoldOut) {
    return { backgroundColor: "#fee2e2", color: "#dc2626" };
  }
  if (atMaximum) {
    return { backgroundColor: "#fef9c3", color: "#b45309" };
  }
  if (isLow) {
    return { backgroundColor: "#fef9c3", color: "#b45309" };
  }
  return { backgroundColor: "#dcfce7", color: "#166534" };
}

/** Bounty type string for checkout API (`per_item` | `total`). */
export function getOfferingBountyTypeForCheckout(offering) {
  const t = getOfferingBountyType(offering);
  if (t === "total") return "total";
  if (t === "per_item") return "per_item";
  return "per_item";
}

/** True when an offering explicitly allows returns. */
export function isOfferingReturnable(offering) {
  return offering?.profile_expertise_is_returnable === 1 || offering?.profile_expertise_is_returnable === "1" || offering?.profile_expertise_is_returnable === true;
}

/** True when a cart line (business product or offering) allows returns. */
export function isCartItemReturnable(item) {
  if (!item || typeof item !== "object") return false;
  if (item.itemType === "expertise") return isOfferingReturnable(item);
  return item.bs_is_returnable === 1 || item.bs_is_returnable === "1" || item.bs_is_returnable === true || item.is_returnable === 1 || item.is_returnable === "1" || item.is_returnable === true;
}

/** True when an offering has shipping (free or buyer pays). N/A otherwise. */
export function isOfferingShippingApplicable(offering) {
  return (
    offering?.profile_expertise_free_shipping === 1 ||
    offering?.profile_expertise_free_shipping === "1" ||
    offering?.profile_expertise_free_shipping === true ||
    offering?.profile_expertise_buyer_pays_shipping === 1 ||
    offering?.profile_expertise_buyer_pays_shipping === "1" ||
    offering?.profile_expertise_buyer_pays_shipping === true
  );
}

/** True when a cart line has shipping options (not N/A). */
export function isCartItemShippingApplicable(item) {
  if (!item || typeof item !== "object") return false;
  if (item.itemType === "expertise") return isOfferingShippingApplicable(item);
  return isBusinessShippingApplicable(item);
}

export { isCartItemBuyerPaysShipping };

/**
 * Normalize an offering from search, profile, or detail into the shape expected by
 * AddToCartDetailsModal, OfferingDetailScreen, and cart persistence.
 */
export function expertiseDataForCartModal(source, profileUid = "") {
  if (!source || typeof source !== "object") return null;
  const card = buildOfferingCardModel(source, profileUid);
  const uid = String(card.profile_expertise_uid || source.expertise_uid || source.profile_expertise_uid || "").trim();
  return {
    expertise_uid: uid,
    profile_expertise_uid: uid,
    title: card.name || source.title || source.profile_expertise_title || "",
    profile_expertise_title: card.name || source.title || source.profile_expertise_title || "",
    description: card.description || source.description || source.profile_expertise_description || "",
    profile_expertise_description: card.description || source.description || source.profile_expertise_description || "",
    details: source.details || source.profile_expertise_details || "",
    cost: card.cost || source.profile_expertise_cost || "",
    bounty: card.bounty || source.profile_expertise_bounty || "",
    quantity: card.quantity ?? card.profile_expertise_quantity ?? source.quantity ?? "",
    profile_expertise_quantity: card.profile_expertise_quantity ?? card.quantity ?? source.quantity ?? "",
    profile_expertise_image: card.profile_expertise_image || source.profile_expertise_image || "",
    profile_expertise_image_is_public: card.profile_expertise_image_is_public ?? source.profile_expertise_image_is_public,
    profile_expertise_start: card.profile_expertise_start || source.profile_expertise_start || "",
    profile_expertise_end: card.profile_expertise_end || source.profile_expertise_end || "",
    profile_expertise_location: card.profile_expertise_location || source.profile_expertise_location || "",
    profile_expertise_latitude: card.profile_expertise_latitude ?? source.profile_expertise_latitude ?? null,
    profile_expertise_longitude: card.profile_expertise_longitude ?? source.profile_expertise_longitude ?? null,
    profile_expertise_city: card.profile_expertise_city || source.profile_expertise_city || "",
    profile_expertise_state: card.profile_expertise_state || source.profile_expertise_state || "",
    profile_expertise_zip: card.profile_expertise_zip || source.profile_expertise_zip || "",
    profile_expertise_mode: card.profile_expertise_mode || source.profile_expertise_mode || "",
    profile_expertise_updated_at: card.profile_expertise_updated_at ?? source.profile_expertise_updated_at ?? source.updated_at,
    profile_expertise_moderated: card.profile_expertise_moderated ?? source.profile_expertise_moderated,
    moderation: card.moderation ?? source.moderation,
    profile_expertise_bounty_type: card.profile_expertise_bounty_type || source.profile_expertise_bounty_type || "none",
    profile_expertise_is_taxable: card.profile_expertise_is_taxable ?? source.profile_expertise_is_taxable,
    profile_expertise_tax_rate: card.profile_expertise_tax_rate ?? source.profile_expertise_tax_rate ?? "",
    profile_expertise_condition_type: card.profile_expertise_condition_type || source.profile_expertise_condition_type || "na",
    profile_expertise_condition_detail: card.profile_expertise_condition_detail || source.profile_expertise_condition_detail || "",
    profile_expertise_is_returnable: card.profile_expertise_is_returnable ?? source.profile_expertise_is_returnable ?? 0,
    profile_expertise_return_window_days: card.profile_expertise_return_window_days ?? source.profile_expertise_return_window_days ?? "",
    profile_expertise_shipping: card.profile_expertise_shipping ?? source.profile_expertise_shipping ?? null,
    profile_expertise_shipping_amount: card.profile_expertise_shipping_amount ?? source.profile_expertise_shipping_amount ?? "",
    profile_expertise_shipping_cost_type: card.profile_expertise_shipping_cost_type || source.profile_expertise_shipping_cost_type || "",
    profile_expertise_shipping_refundable: card.profile_expertise_shipping_refundable ?? source.profile_expertise_shipping_refundable ?? 0,
    profile_expertise_free_shipping: card.profile_expertise_free_shipping ?? source.profile_expertise_free_shipping ?? 0,
    profile_expertise_buyer_pays_shipping: card.profile_expertise_buyer_pays_shipping ?? source.profile_expertise_buyer_pays_shipping ?? 0,
    profile_expertise_refund_policy: card.profile_expertise_refund_policy || source.profile_expertise_refund_policy || "",
    profile_expertise_skedul_url: card.profile_expertise_skedul_url || source.profile_expertise_skedul_url || "",
    profile_expertise_has_skedul: card.profile_expertise_has_skedul ?? source.profile_expertise_has_skedul ?? (card.profile_expertise_skedul_url || source.profile_expertise_skedul_url ? 1 : 0),
    profile_personal_moderated: source.profile_personal_moderated ?? source.owner_profile_moderated ?? null,
  };
}

/** MiniCard / modal seller info from profile or search row shapes. */
export function profileDataForCartModal(source) {
  if (!source || typeof source !== "object") return null;
  const personalInfo = source.personal_info;
  return {
    firstName: source.firstName || personalInfo?.profile_personal_first_name || source.profile_personal_first_name || "",
    lastName: source.lastName || personalInfo?.profile_personal_last_name || source.profile_personal_last_name || "",
    email: source.email || source.user_email || personalInfo?.profile_personal_email || source.profile_personal_email || "",
    phoneNumber: source.phoneNumber || source.phone || personalInfo?.profile_personal_phone_number || source.profile_personal_phone_number || "",
    phoneVerified:
      personalInfo?.phone_verified === true ||
      personalInfo?.phone_verified === 1 ||
      source.phone_verified === true ||
      source.phone_verified === 1 ||
      source.phoneVerified === true,
    profileImage: source.profileImage || source.image || personalInfo?.profile_personal_image || source.profile_personal_image || "",
    tagLine: source.tagLine || personalInfo?.profile_personal_tag_line || source.profile_personal_tag_line || "",
    city: source.city || personalInfo?.profile_personal_city || source.profile_personal_city || "",
    state: source.state || personalInfo?.profile_personal_state || source.profile_personal_state || "",
    emailIsPublic: resolvePersonalDisplayFlag(source.emailIsPublic, source, PERSONAL_AUDIENCE_KEYS.email),
    phoneIsPublic: resolvePersonalDisplayFlag(source.phoneIsPublic, source, PERSONAL_AUDIENCE_KEYS.phone),
    tagLineIsPublic: resolvePersonalDisplayFlag(source.tagLineIsPublic, source, PERSONAL_AUDIENCE_KEYS.tagLine),
    imageIsPublic: resolvePersonalDisplayFlag(source.imageIsPublic, source, PERSONAL_AUDIENCE_KEYS.image),
    locationIsPublic: resolveLocationDisplayFlag(source.locationIsPublic, source),
  };
}

/** Fields to persist on expertise cart items so cart/checkout can recompute correctly. */
export function expertiseCartPersistedFields(expertiseData, modalData = {}) {
  const draft = {
    ...expertiseCartTaxFields(expertiseData, modalData),
    profile_expertise_mode: expertiseData?.profile_expertise_mode ?? "",
    profile_expertise_location: expertiseData?.profile_expertise_location ?? "",
    profile_expertise_city: expertiseData?.profile_expertise_city ?? "",
    profile_expertise_state: expertiseData?.profile_expertise_state ?? "",
    profile_expertise_zip: expertiseData?.profile_expertise_zip ?? "",
    profile_expertise_shipping: expertiseData?.profile_expertise_shipping ?? null,
    profile_expertise_shipping_amount: expertiseData?.profile_expertise_shipping_amount ?? "",
    profile_expertise_shipping_cost_type: expertiseData?.profile_expertise_shipping_cost_type ?? "",
    profile_expertise_bounty_type: getOfferingBountyType(expertiseData),
    profile_expertise_quantity: expertiseData?.profile_expertise_quantity ?? expertiseData?.quantity ?? "",
    cost_is_total: isOfferingCostTotalUnit(expertiseData?.cost),
    profile_expertise_is_returnable: isOfferingReturnable(expertiseData) ? 1 : 0,
    profile_expertise_return_window_days: expertiseData?.profile_expertise_return_window_days ?? "",
    profile_expertise_free_shipping:
      expertiseData?.profile_expertise_free_shipping === 1 || expertiseData?.profile_expertise_free_shipping === "1" || expertiseData?.profile_expertise_free_shipping === true ? 1 : 0,
    profile_expertise_buyer_pays_shipping:
      expertiseData?.profile_expertise_buyer_pays_shipping === 1 || expertiseData?.profile_expertise_buyer_pays_shipping === "1" || expertiseData?.profile_expertise_buyer_pays_shipping === true
        ? 1
        : 0,
  };
  return {
    ...draft,
    fulfillment_method: resolveCartLine({ ...draft, itemType: "expertise" }).fulfillment_method,
  };
}
