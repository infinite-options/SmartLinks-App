/**
 * Checkout tender helpers for gift cards + wallet + card.
 * FE sends amounts to apply; BE owns remaining balance after redemption.
 */
import { roundCartMoney } from "./cartLineTax";
import { computeCreditCardChargeTotal, computeCreditCardProcessingFee } from "./cartCreditCardFee";
import { GIFT_CARDS_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "./httpMiddleware";
import { withTimeZoneQuery } from "./transactionDateTime";
import {
  isGiftCardItem,
  parseGiftCardRemainingBalance,
  normalizeGiftCardCodeRaw,
  resolveGiftCardCheckoutEligibility,
} from "./giftCard";

const roundMoney = roundCartMoney;

/** True when this seller group includes any gift-card product (GC cannot pay for GC). */
export function sellerGroupContainsGiftCardProduct(group) {
  return Array.isArray(group?.items) && group.items.some((item) => isGiftCardItem(item));
}

/** Pre-tax merchandise amount gift cards may cover for a seller group. */
export function getGiftCardEligiblePreTaxAmount(group) {
  if (!group || sellerGroupContainsGiftCardProduct(group)) return 0;
  return roundMoney(Math.max(0, Number(group.merchandiseSubtotal) || 0));
}

/**
 * GET /api/v1/gift_cards/:profileId
 * @param {string} profileId
 * @param {{ businessId?: string, activeOnly?: boolean }} [opts]
 */
export async function fetchGiftCardsForProfile(profileId, opts = {}) {
  const pid = String(profileId || "").trim();
  if (!pid) return [];
  const params = new URLSearchParams();
  const businessId = String(opts.businessId || "").trim();
  if (businessId) params.set("business_id", businessId);
  if (opts.activeOnly) params.set("active_only", "1");
  const qs = params.toString();
  const url = withTimeZoneQuery(qs ? `${GIFT_CARDS_ENDPOINT}/${encodeURIComponent(pid)}?${qs}` : `${GIFT_CARDS_ENDPOINT}/${encodeURIComponent(pid)}`);
  const res = await fetch(url);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(text || `Failed to load gift cards (${res.status})`);
  }
  const json = await res.json().catch(() => ({}));
  const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
  return rows
    .map((row) => {
      if (!row || typeof row !== "object") return null;
      const code = normalizeGiftCardCodeRaw(row.ti_gift_card_code);
      if (!code) return null;
      const remaining = parseGiftCardRemainingBalance(row);
      const eligibility = resolveGiftCardCheckoutEligibility({ ...row, remaining_balance: remaining });
      return {
        ...row,
        ti_gift_card_code: code,
        remaining_balance: remaining,
        business_id: String(row.business_id || "").trim(),
        business_name: String(row.business_name || "").trim(),
        item_name: String(row.item_name || row.bs_service_name || "Gift Card").trim() || "Gift Card",
        is_shipped: eligibility.shipped,
        is_verified: eligibility.verified,
        can_redeem: eligibility.redeemable,
        shipped_label: eligibility.shippedLabel,
        verified_label: eligibility.verifiedLabel,
      };
    })
    .filter(Boolean);
}

/** Active cards for one seller (remaining > 0). Includes unverified cards so checkout can gray them out. */
export async function fetchActiveGiftCardsForBusiness(profileId, businessId) {
  const cards = await fetchGiftCardsForProfile(profileId, { businessId, activeOnly: true });
  return cards.filter((c) => c.remaining_balance > 0 && (!businessId || c.business_id === String(businessId).trim()));
}

/**
 * Selection map: { [code]: { enabled, useFull, amount } }
 * amount is the dollars the buyer intends to apply (FE-clamped later).
 */
export function emptyGiftCardSelection() {
  return { enabled: false, useFull: true, amount: 0 };
}

/**
 * Build per-seller gift-card applications from selection state + available cards.
 * Gift cards apply against pre-tax merchandise only (not tax/shipping).
 * When the seller cart contains gift-card products, applications are forced to $0
 * (you cannot redeem gift cards to buy gift cards).
 *
 * @returns {{ bySellerId: Record<string, { giftCards: {code, amount}[], giftCardAmount: number }> }}
 */
export function buildGiftCardApplicationsBySeller(groups, availableCards, selectionByCode) {
  const cards = Array.isArray(availableCards) ? availableCards : [];
  const selection = selectionByCode && typeof selectionByCode === "object" ? selectionByCode : {};
  const bySellerId = {};

  for (const group of groups || []) {
    const sellerId = String(group?.sellerId || "").trim();
    if (!sellerId) continue;
    // Cannot use gift cards toward gift-card product purchases.
    if (sellerGroupContainsGiftCardProduct(group)) {
      bySellerId[sellerId] = { giftCards: [], giftCardAmount: 0 };
      continue;
    }
    let remainingDue = getGiftCardEligiblePreTaxAmount(group);
    const giftCards = [];
    const sellerCards = cards.filter((c) => String(c.business_id || "").trim() === sellerId);

    for (const card of sellerCards) {
      if (remainingDue < 0.01) break;
      const code = normalizeGiftCardCodeRaw(card.ti_gift_card_code);
      if (!code) continue;
      // Unverified gift cards cannot be redeemed at checkout.
      const eligibility = resolveGiftCardCheckoutEligibility(card);
      if (!eligibility.redeemable) continue;
      const sel = selection[code] || selection[code.toLowerCase()] || selection[code.toUpperCase()];
      if (!sel?.enabled) continue;
      const cardRemaining = eligibility.remaining;
      if (cardRemaining < 0.01) continue;
      const requested = sel.useFull ? cardRemaining : roundMoney(Math.max(0, Number(sel.amount) || 0));
      const apply = roundMoney(Math.min(requested, cardRemaining, remainingDue));
      if (apply < 0.01) continue;
      giftCards.push({ code, amount: apply });
      remainingDue = roundMoney(remainingDue - apply);
    }

    const giftCardAmount = roundMoney(giftCards.reduce((sum, g) => sum + g.amount, 0));
    bySellerId[sellerId] = { giftCards, giftCardAmount };
  }

  return { bySellerId };
}

/** Payable base after gift cards: (merchandise - GC) + tax + shipping. */
export function getSellerPayableBaseAfterGiftCard(group, giftCardAmount = 0) {
  const merch = roundMoney(Math.max(0, Number(group?.merchandiseSubtotal) || 0));
  const tax = roundMoney(Math.max(0, Number(group?.salesTaxTotal) || 0));
  const shipping = roundMoney(Math.max(0, Number(group?.shippingSubtotal) || 0));
  const gc = roundMoney(Math.max(0, Number(giftCardAmount) || 0));
  const merchAfterGc = roundMoney(Math.max(0, merch - Math.min(gc, merch)));
  return roundMoney(merchAfterGc + tax + shipping);
}

/** Max wallet after gift cards: min(useable, sum of bases remaining after GC). */
export function getMaxApplicableWalletAmountAfterGiftCards(groups, useableBalance, giftAppsBySeller) {
  const baseAfterGc = roundMoney(
    (groups || []).reduce((sum, group) => {
      const sellerId = String(group?.sellerId || "").trim();
      const gc = giftAppsBySeller?.[sellerId]?.giftCardAmount || 0;
      return sum + getSellerPayableBaseAfterGiftCard(group, gc);
    }, 0),
  );
  return roundMoney(Math.min(Math.max(0, Number(useableBalance) || 0), baseAfterGc));
}

/**
 * Apply gift cards against pre-tax merch, then wallet across remaining
 * (merch after GC + tax + shipping); card fee on leftover.
 * total = walletApplied + giftCardApplied + cardCharge
 */
export function applyTendersToCheckoutGroups(groups, walletAmountToApply, giftAppsBySeller) {
  let walletRemaining = roundMoney(Math.max(0, Number(walletAmountToApply) || 0));
  return (groups || []).map((group) => {
    const sellerId = String(group?.sellerId || "").trim();
    const gcApp = giftAppsBySeller?.[sellerId] || { giftCards: [], giftCardAmount: 0 };
    const merch = roundMoney(Math.max(0, Number(group.merchandiseSubtotal) || 0));
    const giftCardApplied = roundMoney(Math.min(Math.max(0, Number(gcApp.giftCardAmount) || 0), merch));
    const giftCards = Array.isArray(gcApp.giftCards) ? gcApp.giftCards : [];
    const baseAfterGc = getSellerPayableBaseAfterGiftCard(group, giftCardApplied);
    const walletApplied = roundMoney(Math.min(walletRemaining, baseAfterGc));
    walletRemaining = roundMoney(walletRemaining - walletApplied);
    const cardBase = roundMoney(baseAfterGc - walletApplied);
    const processingFee = computeCreditCardProcessingFee(cardBase, group.buyerPaysCardFee);
    const cardCharge = computeCreditCardChargeTotal(cardBase, group.buyerPaysCardFee);
    const total = roundMoney(walletApplied + giftCardApplied + cardCharge);
    return {
      ...group,
      giftCardApplied,
      giftCards,
      walletApplied,
      processingFee,
      cardCharge,
      total,
    };
  });
}
