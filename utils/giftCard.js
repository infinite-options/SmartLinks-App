/** Truthy TINYINT / boolean gift-card flags from catalog or order lines. */
export function isGiftCardFlag(value) {
  return value === 1 || value === "1" || value === true;
}

/** True when a product/service or order line is a gift card. */
export function isGiftCardItem(item) {
  if (!item || typeof item !== "object") return false;
  return (
    isGiftCardFlag(item.bs_is_gift_card) ||
    isGiftCardFlag(item.ti_bs_is_gift_card) ||
    isGiftCardFlag(item.is_gift_card) ||
    isGiftCardFlag(item.gift_card)
  );
}

/** Preserve BE code casing (12-char hex); trim only. */
export function normalizeGiftCardCodeRaw(raw) {
  const code = String(raw ?? "").trim();
  return code || null;
}

function normalizeGiftCardCode(raw) {
  const code = normalizeGiftCardCodeRaw(raw);
  return code ? code.toUpperCase() : null;
}

/** Remaining balance from gift-card list row or sale line. */
export function parseGiftCardRemainingBalance(item) {
  if (!item || typeof item !== "object") return 0;
  const raw = item.remaining_balance ?? item.ti_gift_card_balance ?? item.gift_card_balance;
  const n = typeof raw === "number" ? raw : parseFloat(String(raw ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

/**
 * Per-code gift-card amount entries from sale / receipt / refund payloads.
 * @param {string[]} keys
 * @param {...object|null} sources
 * @returns {{ code: string, amount: number }[]}
 */
function resolveGiftCardAmountEntries(keys, ...sources) {
  const collected = [];
  const seen = new Set();
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    for (const key of keys) {
      const arr = source[key];
      if (!Array.isArray(arr) || !arr.length) continue;
      for (const entry of arr) {
        if (!entry || typeof entry !== "object") continue;
        const code = normalizeGiftCardCodeRaw(entry.code ?? entry.ti_gift_card_code ?? entry.gift_card_code);
        const amountRaw = typeof entry.amount === "number" ? entry.amount : parseFloat(entry.amount);
        if (!code || !Number.isFinite(amountRaw) || Math.abs(amountRaw) < 0.005) continue;
        const amount = Math.round(Math.abs(amountRaw) * 100) / 100;
        const dedupeKey = `${code.toLowerCase()}:${amount.toFixed(2)}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        collected.push({ code, amount });
      }
      if (collected.length) return collected;
    }
  }
  return collected;
}

/**
 * Per-code gift-card tenders from sale / receipt / order payloads.
 * Looks at gift_cards_applied, gift_cards, transaction_gift_cards.
 * @returns {{ code: string, amount: number }[]}
 */
export function resolveGiftCardsApplied(...sources) {
  return resolveGiftCardAmountEntries(["gift_cards_applied", "gift_cards", "transaction_gift_cards"], ...sources);
}

/**
 * Per-code gift-card restore amounts on a return (BE estimated_refund / completed return).
 * @returns {{ code: string, amount: number }[]}
 */
export function resolveGiftCardsRefunded(...sources) {
  return resolveGiftCardAmountEntries(["gift_cards_refunded", "gift_cards_restored", "refunded_gift_cards"], ...sources);
}

function isTruthyGiftCardStatusFlag(value) {
  if (value === 1 || value === "1" || value === true) return true;
  const s = String(value ?? "")
    .trim()
    .toLowerCase();
  return s === "true" || s === "yes" || s === "shipped" || s === "delivered" || s === "verified" || s === "received" || s === "complete";
}

function parseNonNegativeQty(value) {
  const n = typeof value === "number" ? value : parseInt(String(value ?? "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function giftCardFulfillmentLooksVirtual(item) {
  if (!item || typeof item !== "object") return false;
  const mode = String(item.bs_mode || item.ti_bs_mode || item.fulfillment_mode || item.mode || "").toLowerCase();
  if (mode.includes("virtual")) return true;
  const delivered = String(item.delivered_label ?? item.display?.delivered_label ?? "").toLowerCase();
  return delivered.includes("virtual") || delivered.includes("no shipping");
}

/** True when the purchase line for this gift card has been marked shipped/delivered (or is virtual). */
export function isGiftCardShipped(item) {
  if (!item || typeof item !== "object") return false;
  if (giftCardFulfillmentLooksVirtual(item)) return true;
  if (
    isTruthyGiftCardStatusFlag(item.is_shipped) ||
    isTruthyGiftCardStatusFlag(item.shipped) ||
    isTruthyGiftCardStatusFlag(item.ti_shipped) ||
    isTruthyGiftCardStatusFlag(item.all_items_shipped) ||
    isTruthyGiftCardStatusFlag(item.is_delivered)
  ) {
    return true;
  }
  if (parseNonNegativeQty(item.shipped_qty ?? item.ti_shipped_qty ?? item.units?.shipped_qty) > 0) return true;
  const delivered = String(item.delivered_label ?? item.display?.delivered_label ?? item.fulfillment_status ?? "").toLowerCase();
  return delivered.includes("shipped") || delivered.includes("delivered") || delivered === "complete";
}

/** True when the buyer has verified/received the gift-card purchase (required before redeem). */
export function isGiftCardVerified(item) {
  if (!item || typeof item !== "object") return false;
  if (
    isTruthyGiftCardStatusFlag(item.is_verified) ||
    isTruthyGiftCardStatusFlag(item.verified) ||
    isTruthyGiftCardStatusFlag(item.ti_verified) ||
    isTruthyGiftCardStatusFlag(item.is_received) ||
    isTruthyGiftCardStatusFlag(item.received) ||
    isTruthyGiftCardStatusFlag(item.can_redeem) ||
    isTruthyGiftCardStatusFlag(item.is_redeemable)
  ) {
    return true;
  }
  if (parseNonNegativeQty(item.verified_qty ?? item.ti_received_qty ?? item.received_qty ?? item.units?.verified_qty) > 0) {
    return true;
  }
  const received = String(item.received_label ?? item.display?.received_label ?? item.verification_status ?? "").toLowerCase();
  return received.includes("verified") || received.includes("received") || received === "yes" || received === "complete";
}

/**
 * Checkout eligibility + display labels for a gift-card list row.
 * Unverified cards must not be redeemable even if they have remaining balance.
 */
export function resolveGiftCardCheckoutEligibility(item) {
  const shipped = isGiftCardShipped(item);
  const verified = isGiftCardVerified(item);
  const remaining = parseGiftCardRemainingBalance(item);
  const virtual = giftCardFulfillmentLooksVirtual(item);
  return {
    shipped,
    verified,
    virtual,
    remaining,
    redeemable: verified && remaining > 0,
    shippedLabel: virtual ? (shipped ? "Virtual" : "Virtual") : shipped ? "Shipped" : "Not shipped",
    verifiedLabel: verified ? "Verified" : "Not verified",
  };
}

function parseGiftCardBalanceNumber(raw) {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : parseFloat(String(raw).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/**
 * Current remaining gift-card balance for display.
 * Prefers summing nested purchase lines (each with its own remaining), then top-level fields.
 * Optional giftCardsLookup: Map/object keyed by lowercase code → { remaining_balance }.
 */
export function resolveGiftCardRemainingBalanceForDisplay(item, giftCardsLookup = null) {
  if (!item || typeof item !== "object") return null;

  for (const key of ["lines", "items", "_sale_detail_lines"]) {
    const arr = item[key];
    if (!Array.isArray(arr) || !arr.length) continue;
    let sum = 0;
    let known = 0;
    for (const line of arr) {
      if (!line || typeof line !== "object") continue;
      const bal = parseGiftCardBalanceNumber(line.remaining_balance ?? line.ti_gift_card_balance ?? line.gift_card_balance);
      const code = normalizeGiftCardCodeRaw(line.ti_gift_card_code || line.gift_card_code);
      if (bal != null) {
        sum += bal;
        known += 1;
      } else if (code && giftCardsLookup) {
        const fromList = parseGiftCardBalanceNumber(
          giftCardsLookup.get?.(code.toLowerCase())?.remaining_balance ?? giftCardsLookup[code.toLowerCase()]?.remaining_balance,
        );
        if (fromList != null) {
          sum += fromList;
          known += 1;
        }
      }
    }
    if (known > 0) return Math.round(sum * 100) / 100;
  }

  const codes = resolveGiftCardCodes(item);
  if (codes.length && giftCardsLookup) {
    let sum = 0;
    let known = 0;
    for (const code of codes) {
      const fromList = parseGiftCardBalanceNumber(
        giftCardsLookup.get?.(code.toLowerCase())?.remaining_balance ?? giftCardsLookup[code.toLowerCase()]?.remaining_balance,
      );
      if (fromList != null) {
        sum += fromList;
        known += 1;
      }
    }
    if (known === codes.length) return Math.round(sum * 100) / 100;
  }

  return parseGiftCardBalanceNumber(item.remaining_balance ?? item.ti_gift_card_balance ?? item.gift_card_balance);
}

/** Optional balance label for receipt / list rows. */
export function formatGiftCardBalanceLabel(item, giftCardsLookup = null) {
  const n = resolveGiftCardRemainingBalanceForDisplay(item, giftCardsLookup);
  if (n == null) return null;
  return `Remaining balance: $${n.toFixed(2)}`;
}

/** Redemption history lines from ti_gc_redeemed_by_transaction_uid / redemptions. */
export function resolveGiftCardRedemptions(item) {
  if (!item || typeof item !== "object") return [];
  const raw = item.ti_gc_redeemed_by_transaction_uid ?? item.redemptions;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const transactionUid = String(entry.transaction_uid || "").trim();
      const amount = typeof entry.amount === "number" ? entry.amount : parseFloat(entry.amount);
      if (!transactionUid || !Number.isFinite(amount)) return null;
      return { transaction_uid: transactionUid, amount };
    })
    .filter(Boolean);
}

/**
 * Resolve gift-card redemption code(s) from an order / receipt line.
 * BE may send a single code or an array (multi-qty purchases).
 * @returns {string[]}
 */
export function resolveGiftCardCodes(item) {
  if (!item || typeof item !== "object") return [];

  const collected = [];
  const push = (raw) => {
    const code = normalizeGiftCardCode(raw);
    if (code && !collected.includes(code)) collected.push(code);
  };

  const singleKeys = [
    "gift_card_code",
    "ti_gift_card_code",
    "bs_gift_card_code",
    "gift_code",
    "ti_gift_code",
    "redemption_code",
  ];
  for (const key of singleKeys) {
    push(item[key]);
  }

  const arrayKeys = ["gift_card_codes", "ti_gift_card_codes", "gift_codes"];
  for (const key of arrayKeys) {
    const arr = item[key];
    if (Array.isArray(arr)) arr.forEach(push);
    else if (typeof arr === "string" && arr.trim()) {
      arr.split(/[\s,;]+/).forEach(push);
    }
  }

  const pushFromObject = (obj) => {
    if (!obj || typeof obj !== "object") return;
    for (const key of singleKeys) push(obj[key]);
    for (const key of arrayKeys) {
      const arr = obj[key];
      if (Array.isArray(arr)) arr.forEach(push);
      else if (typeof arr === "string" && arr.trim()) arr.split(/[\s,;]+/).forEach(push);
    }
  };

  // List rows (purchases / seller product summary) may nest the code on line items.
  for (const key of ["lines", "items", "_sale_detail_lines"]) {
    const arr = item[key];
    if (Array.isArray(arr)) arr.forEach(pushFromObject);
  }

  const units = item.units;
  if (units && typeof units === "object") {
    push(units.gift_card_code);
    push(units.ti_gift_card_code);
    if (Array.isArray(units.gift_card_codes)) units.gift_card_codes.forEach(push);
    if (Array.isArray(units.ti_gift_card_codes)) units.ti_gift_card_codes.forEach(push);
    if (Array.isArray(units.items)) {
      for (const unit of units.items) {
        if (unit && typeof unit === "object") {
          push(unit.ti_gift_card_code || unit.gift_card_code || unit.code);
        }
      }
    }
  }

  return collected;
}

/** Single display string for one or more gift-card codes. */
export function formatGiftCardCodeLabel(item) {
  const codes = resolveGiftCardCodes(item);
  if (!codes.length) return null;
  if (codes.length === 1) return `Gift Card Code: ${codes[0]}`;
  return `Gift Card Codes: ${codes.join(", ")}`;
}

/** True when a bounty is restricted to first-time customers. */
export function isNewCustomersOnlyBounty(item) {
  if (!item || typeof item !== "object") return false;
  const flag =
    item.bs_new_customers_only === 1 ||
    item.bs_new_customers_only === "1" ||
    item.bs_new_customers_only === true ||
    item.profile_expertise_new_customers_only === 1 ||
    item.profile_expertise_new_customers_only === "1" ||
    item.profile_expertise_new_customers_only === true ||
    item.ti_bs_new_customers_only === 1 ||
    item.ti_bs_new_customers_only === "1" ||
    item.ti_bs_new_customers_only === true;
  if (!flag) return false;

  const bountyType = String(
    item.bs_bounty_type || item.profile_expertise_bounty_type || item.ti_bs_bounty_type || ""
  )
    .trim()
    .toLowerCase();
  const bountyAmount = String(item.bs_bounty || item.bounty || item.profile_expertise_bounty || item.ti_bs_bounty || "").trim();
  if (bountyType === "none") return false;
  // Business API stores "none" as empty bounty + per_item type.
  if (!bountyAmount || bountyAmount === "0" || bountyAmount === "0.00") return false;
  return true;
}
