import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Dimensions, TouchableOpacity, Platform, Modal, Alert, TextInput, useWindowDimensions } from "react-native";
import { openSkedulBooking, fetchSkedulBookingStatus } from "../utils/openSkedulBooking";

/**
 * Purchased offerings linked to a Skedul event: purchases rows carry skedul_url (row-level for
 * single-line orders, per line for multi-line orders). Booking is per purchase line (ti_uid) so
 * Skedul can cap bookings at the quantity bought.
 */
function getSkedulBookableLines(row) {
  const bookings = [];
  const seen = new Set();
  for (const src of [row, ...(Array.isArray(row?.lines) ? row.lines : [])]) {
    const tiUid = src?.ti_uid;
    if (!src?.skedul_url || !tiUid || seen.has(tiUid)) continue;
    seen.add(tiUid);
    bookings.push({ tiUid, name: src.item_name || src.purchased_item || "" });
  }
  return bookings;
}
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import BottomNavBar from "../components/BottomNavBar";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import { SL, getScreenTheme } from "../config/smartLinksTheme";
import { useUnread } from "../contexts/UnreadContext";
import {
  ACCOUNT_SCREEN_PERSONAL_ENDPOINT,
  ACCOUNT_SCREEN_BUSINESS_ENDPOINT,
  WALLET_LEDGER_ENDPOINT,
  TAX_LEDGER_ENDPOINT,
  ORDERS_ENDPOINT,
  API_BASE_URL,
  TRANSACTION_RECEIPT_ENDPOINT,
  TRANSACTIONS_ENDPOINT,
  TRANSACTIONS_RETURN_ENDPOINT,
  TRANSACTIONS_RETURN_CONFIRM_ENDPOINT,
  TRANSACTIONS_RETURNS_DECLINED_ENDPOINT,
  CREATE_REFUND_ENDPOINT,
} from "../apiConfig";
import Svg, { Circle, Line, Text as SvgText, G, Path } from "react-native-svg";
import { useFocusEffect } from "@react-navigation/native";
import { useTabRefresh } from "../hooks/useTabRefresh";
import { useDarkMode } from "../contexts/DarkModeContext";
import FeedbackPopup from "../components/FeedbackPopup";
import { getHeaderColors } from "../config/headerColors";
import { SHOW_NETWORK_DEBUG_UI, SETTINGS_NETWORK_DEBUG_MODE_KEY } from "../config/networkDebug";
import { getSessionProfile, resolveBusinessUid, subscribeSessionProfile } from "../utils/sessionProfile";
import { peekAccountScreenPersonalStale, clearAccountScreenPersonalStale } from "../utils/accountScreenPersonalCache";
import { useSessionBusinesses } from "../contexts/SessionProfileContext";
import { consolidateRestockItemsByProduct, restockReturnedItems, restockReturnedOfferingItems } from "../utils/purchaseService";
import { isOfferingQtyUnlimited } from "../utils/profileOfferingShipping";
// import { Picker } from '@react-native-picker/picker';
import MicroCard from "../components/MicroCard";
import { mapBusinessToMiniCard } from "../utils/mapBusinessToMiniCard";
import { parsePrice } from "../utils/priceUtils";
import { formatChoiceLineText, getItemizedChoiceLines } from "../utils/selectedChoiceItems";
import ProductOrderSummaryLines from "../components/ProductOrderSummaryLines";
import { formatGiftCardBalanceLabel, formatGiftCardCodeLabel, resolveGiftCardCheckoutEligibility, resolveGiftCardCodes, resolveGiftCardsApplied, resolveGiftCardsRefunded } from "../utils/giftCard";
import { fetchGiftCardsForProfile } from "../utils/giftCardCheckout";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import {
  formatLocalMonthDayFromKey,
  formatTransactionDate,
  lastNDaysKeys,
  localDateKey,
  parseTransactionDateTime,
  parseUtcDateTime,
  transactionDateMs,
  withTimeZoneQuery,
} from "../utils/transactionDateTime";
import { businessCcFeePayerFromSource } from "../utils/businessCcFeePayer";
import { roundCreditCardMoney } from "../utils/cartCreditCardFee";
import { getPersonalDisplayFlags } from "../utils/profileAudience";

/** 1 = compact: Purchases (Date, Type, Seller, Delivered, Received, Amount) + Bounty Results (hide ID); 0 = full tables */
const ACCOUNT_TRANSACTION_HISTORY_COMPACT_COLUMNS = 0;

/** Matches React Native Web default body text; SVG chart labels do not inherit this unless set explicitly. */
const ACCOUNT_UI_FONT_FAMILY = Platform.select({
  web: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  default: null,
});
const accountUiFontStyle = ACCOUNT_UI_FONT_FAMILY ? { fontFamily: ACCOUNT_UI_FONT_FAMILY } : {};
const accountChartSvgFontProps = ACCOUNT_UI_FONT_FAMILY ? { fontFamily: ACCOUNT_UI_FONT_FAMILY } : {};

/** Purchased Item cell: list up to two comma-separated names; more than two → "Multiple". */
function formatPurchasedItemDisplay(purchasedItem) {
  const raw = String(purchasedItem || "").trim();
  if (!raw) return "";
  const parts = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length <= 2) return parts.join(", ");
  return "Multiple";
}

function resolvePurchaseSellerId(transaction) {
  if (!transaction || typeof transaction !== "object") return "";
  const profileId = String(transaction.transaction_profile_id || "").trim();
  const businessId = String(transaction.transaction_business_id || "").trim();
  const sellerId = String(transaction.seller_id || "").trim();
  // API sometimes sets seller_id to the buyer profile; prefer the business/seller uid in that case.
  if (businessId && sellerId === profileId) return businessId;
  if (sellerId) return sellerId;
  return businessId;
}

/** GET /api/transactionreceipt/:profile_id/:transaction_uid — optional ?seller_id= for business seller view */
function buildTransactionReceiptUrl(transaction, profileIdOverride, { sellerId } = {}) {
  const profileId = profileIdOverride || transaction?.transaction_profile_id;
  const transactionUid = transaction?.transaction_uid;
  if (!profileId || !transactionUid) return null;
  const base = `${TRANSACTION_RECEIPT_ENDPOINT}/${profileId}/${transactionUid}`;
  const resolvedSellerId = String(sellerId || "").trim();
  return resolvedSellerId ? `${base}?seller_id=${encodeURIComponent(resolvedSellerId)}` : base;
}

/** Business product purchases use business profile; offerings/seeking use personal profile. */
function isPurchaseFromBusiness(transaction) {
  const purchaseType = String(transaction?.purchase_type || "").toLowerCase();
  if (purchaseType === "business" || purchaseType === "service") return true;
  const serviceId = String(transaction?.ti_bs_id ?? transaction?.bs_uid ?? "").trim();
  if (serviceId.startsWith("250-")) return true;
  // Prefer UID prefix when list rows omit purchase_type (common on return rows).
  const sellerUid = resolvePurchaseSellerId(transaction);
  if (sellerUid.startsWith("200-")) return true;
  if (sellerUid.startsWith("110-")) return false;
  return false;
}

function navigateToPurchaseSeller(navigation, transaction) {
  const sellerId = resolvePurchaseSellerId(transaction);
  if (!sellerId) {
    Alert.alert("Unavailable", "Seller profile is not available for this purchase.");
    return;
  }
  if (isPurchaseFromBusiness(transaction) || sellerId.startsWith("200-")) {
    navigation.navigate("BusinessProfile", { business_uid: sellerId, returnTo: "Account" });
    return;
  }
  navigation.navigate("Profile", { profile_uid: sellerId, returnTo: "Account" });
}

/**
 * GET /api/v1/account-screen/personal/:profile_id (schema_version 3).
 * - purchases.rows[] — buyer purchase/return list
 * - sales.transactions — seller order lines
 * - bounty_results.rows — bounty lines + totals
 * - earnings — chart + bounty totals
 * - wallet — wallet balances
 * - wallet_ledger — ledger entries
 * - sales.offerings — SALES table sold counts
 * - profile — personal_info + expertise_info
 */
/** Backend may send numeric or string success codes (e.g. 200 vs "200"). */
function isApiSuccessCode(code) {
  return code === 200 || code === "200" || Number(code) === 200;
}

const ACCOUNT_SCREEN_DISPLAY_NA = "NA";
/** Highlight when Account page expected a per-line API money field but none was present. */
const ACCOUNT_SCREEN_MISSING_MONEY_COLOR = "#E65100";

/** First present money field on a return/order line (no FE allocation or scaling). */
function parseAccountScreenLineMoneyField(source, keys) {
  if (!source || typeof source !== "object") return null;
  for (const key of keys) {
    const n = receiptMoneyNullable(source[key]);
    if (n != null) return Math.round(Math.abs(n) * 100) / 100;
  }
  return null;
}

function resolveReturnLineMerchandiseFromApi(line) {
  return parseAccountScreenLineMoneyField(line, ["line_merchandise_refund", "line_refund_amount", "line_merchandise", "line_total_refund", "merchandise_refund"]);
}

/** Sale-line merchandise from API (v3 — no unit cost × qty on FE). */
function resolveSaleLineMerchandiseFromApi(line) {
  const fromLine = parseAccountScreenLineMoneyField(line, ["line_merchandise_total", "line_merchandise", "line_total", "merchandise_amount", "ti_line_merchandise"]);
  if (fromLine != null) return fromLine;
  const money = line?.money;
  if (money && typeof money === "object") {
    return parseAccountScreenLineMoneyField(money, ["merchandise", "line_total"]);
  }
  return null;
}

/** Sale-line sales tax from API (v3 — display only; no FE estimation). */
function resolveSaleLineTaxFromApi(line) {
  const fromLine = parseAccountScreenLineMoneyField(line, ["line_tax_amount", "ti_line_tax_amount", "sales_tax", "tax_amount", "line_sales_tax"]);
  if (fromLine != null) return fromLine;
  const money = line?.money;
  if (money && typeof money === "object") {
    return parseAccountScreenLineMoneyField(money, ["tax", "sales_tax", "line_tax", "tax_amount"]);
  }
  return null;
}

function resolveReturnLineTaxFromApi(line) {
  const fromLine = parseAccountScreenLineMoneyField(line, ["line_tax_refund", "tax_refund", "line_tax_amount", "ti_line_tax_amount", "returned_tax", "sales_tax"]);
  if (fromLine != null) return fromLine;
  const money = line?.money;
  if (money && typeof money === "object") {
    return parseAccountScreenLineMoneyField(money, ["tax", "tax_refund", "sales_tax", "returned_tax", "line_tax"]);
  }
  return null;
}

function resolveReturnLineShippingFromApi(line) {
  const fromLine = parseReturnRefundShippingFromSource(line, ["line_shipping_refund", "shipping_refund", "returned_shipping", "refund_shipping"]);
  if (fromLine != null) return fromLine;
  const money = line?.money;
  if (money && typeof money === "object") {
    return parseReturnRefundShippingFromSource(money, ["shipping", "shipping_refund", "returned_shipping"]);
  }
  return null;
}

/** Per-line bounty pool on return/sale rows — API only; never use earned share fields here. */
function resolveReturnLineBountyFromApi(line, { isSellerView = false } = {}) {
  const sellerKeys = ["line_bounty_reclaim", "line_bounty_paid", "bounty_paid_reversed", "bounty_paid", "return_bounty"];
  // Buyer pool only — bounty_earned / tb_amount belong in Your Share, not Bounty.
  const buyerKeys = ["line_bounty", "line_bounty_paid", "order_bounty_paid", "bounty_amount", "item_bounty", "line_bounty_reclaim", "return_bounty", "bounty_refund"];
  const fromLine = parseAccountScreenLineMoneyField(line, isSellerView ? sellerKeys : buyerKeys);
  if (fromLine != null) return fromLine;
  const money = line?.money;
  if (money && typeof money === "object") {
    const mk = isSellerView ? ["bounty_paid", "bounty_reclaim", "bounty_to_reclaim", "bounty_paid_reversed"] : ["bounty", "bounty_pool", "bounty_reclaim", "bounty_return", "bounty_refund"];
    return parseAccountScreenLineMoneyField(money, mk);
  }
  return null;
}

function formatAccountScreenMoneyCell(value, { signed = false, known = true } = {}) {
  if (!known || value == null || !Number.isFinite(Number(value))) {
    return { text: ACCOUNT_SCREEN_DISPLAY_NA, missing: true };
  }
  const text = signed ? formatSignedOrderMoney(Number(value)) : formatOrderMoney(Number(value));
  return { text, missing: false };
}

/** Unwrap nested API arrays (bounty, seller_transactions envelopes). Not used for purchases. */
function extractTransactionArray(raw) {
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "object") return [];
  if (isApiSuccessCode(raw.code) && Array.isArray(raw.data)) return raw.data;
  if (Array.isArray(raw.data) && (raw.code === undefined || raw.code === null || isApiSuccessCode(raw.code))) return raw.data;
  for (const key of ["items", "rows", "transactions", "list", "results", "records", "purchase_list"]) {
    if (Array.isArray(raw[key])) return raw[key];
  }
  return [];
}

function getAccountScreenSchemaVersion(json) {
  const root = json && typeof json === "object" ? json : {};
  const v = parseInt(root.schema_version, 10);
  return Number.isFinite(v) ? v : 0;
}

function resolveAccountScreenDisplayField(row, field) {
  const raw = row?.display?.[field];
  if (raw != null && String(raw).trim() !== "" && String(raw).trim() !== "—") {
    return String(raw).trim();
  }
  return ACCOUNT_SCREEN_DISPLAY_NA;
}

/** Wallet block: useable_balance / pending_balance / actual_balance (normalized for legacy wallet_* keys). */
function normalizeAccountScreenWallet(wallet) {
  if (!wallet || typeof wallet !== "object" || Array.isArray(wallet)) return null;
  if (wallet.useable_balance != null || wallet.pending_balance != null || wallet.actual_balance != null) {
    return {
      ...wallet,
      wallet_useable_balance: wallet.useable_balance ?? wallet.wallet_useable_balance,
      wallet_pending: wallet.pending_balance ?? wallet.wallet_pending,
      wallet_actual_balance: wallet.actual_balance ?? wallet.wallet_actual_balance,
    };
  }
  return wallet;
}

/** Tax owed block from account-screen or GET /tax_ledger tax_owed object. */
function normalizeTaxOwed(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const balance = payload.balance ?? payload.tax_owed_balance;
  const lifetimeCollected = payload.lifetime_collected ?? payload.tax_owed_lifetime_collected;
  const lifetimeReversed = payload.lifetime_reversed ?? payload.tax_owed_lifetime_reversed;
  const lifetimeRemitted = payload.lifetime_remitted ?? payload.tax_owed_lifetime_remitted;
  if (balance == null && lifetimeCollected == null && lifetimeReversed == null) return null;
  return {
    balance: balance != null ? Number(balance) || 0 : 0,
    lifetimeCollected: lifetimeCollected != null ? Number(lifetimeCollected) || 0 : 0,
    lifetimeReversed: lifetimeReversed != null ? Number(lifetimeReversed) || 0 : 0,
    lifetimeRemitted: lifetimeRemitted != null ? Number(lifetimeRemitted) || 0 : 0,
    currency: payload.currency || "USD",
  };
}

function mapTaxLedgerEntries(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.filter((e) => e && typeof e === "object");
}

/** Authoritative customer total/credit from account-screen v3 row.money. */
function parseAccountScreenMoneyField(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Parse v3 display.amount_label (e.g. "-$33.00") — authoritative for list-row totals. */
function parseAccountScreenDisplayAmountLabel(row) {
  const label = row?.display?.amount_label;
  if (label == null || String(label).trim() === "" || String(label).trim() === "—") return null;
  const cleaned = String(label)
    .trim()
    .replace(/\u2212/g, "-")
    .replace(/[^0-9.,-]/g, "")
    .replace(/,/g, "");
  if (!cleaned || cleaned === "-") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function resolveAccountScreenRowPurchasedQty(row) {
  const units = row?.units;
  if (units && typeof units === "object") {
    const fromUnits = parseNonNegativeInt(units.purchased_qty);
    if (fromUnits != null && fromUnits > 0) return fromUnits;
  }
  const fromQty = parseNonNegativeInt(row?.ti_bs_qty);
  if (fromQty != null && fromQty > 0) return fromQty;
  return null;
}

/** Read BE-persisted line snapshots when money block is absent (no order-level allocation). */
function resolveAccountScreenRowMoneyFromSnapshots(row) {
  if (!row || typeof row !== "object") return null;
  const money = row.money;
  if (money && typeof money === "object" && money.known !== false) {
    return null;
  }

  const credit = parseAccountScreenMoneyField(money?.customer_credit);
  if (credit != null) return { total: credit, totalKnown: true };

  const explicitTotal = parseAccountScreenMoneyField(money?.customer_total);
  if (explicitTotal != null) return { total: explicitTotal, totalKnown: true };

  const merchandise = parseAccountScreenMoneyField(money?.merchandise);
  const tax = parseAccountScreenMoneyField(money?.tax ?? row.ti_line_tax_amount ?? row.line_tax_amount);
  const shipping = parseAccountScreenMoneyField(money?.shipping ?? row.ti_line_shipping_amount ?? row.line_shipping_amount);

  if (merchandise != null && tax != null && shipping != null) {
    return { total: Math.round((merchandise + tax + shipping) * 100) / 100, totalKnown: true };
  }
  return null;
}

function resolveAccountScreenRowMoney(row) {
  const fromDisplayLabel = parseAccountScreenDisplayAmountLabel(row);
  if (fromDisplayLabel != null) {
    return { total: fromDisplayLabel, totalKnown: true };
  }
  const money = row?.money;
  if (money && typeof money === "object" && money.known !== false) {
    if (money.customer_credit != null && money.customer_credit !== "") {
      return { total: Number(money.customer_credit), totalKnown: Number.isFinite(Number(money.customer_credit)) };
    }
    if (money.customer_total != null && money.customer_total !== "") {
      return { total: Number(money.customer_total), totalKnown: Number.isFinite(Number(money.customer_total)) };
    }
  }
  const fromSnapshots = resolveAccountScreenRowMoneyFromSnapshots(row);
  if (fromSnapshots) return fromSnapshots;
  return { total: null, totalKnown: false };
}

function processEarningsChartFromApi(earnings) {
  const empty = {
    dates: [],
    dailyBounty: [],
    cumulativeBounty: [],
    cumulativePending: [],
    cumulativeUseable: [],
    maxDaily: 0.01,
    maxCumulative: 0.01,
  };
  const series = earnings?.chart?.series;
  if (!Array.isArray(series) || !series.length) return empty;
  const dates = series.map((point) => String(point.date || "").trim()).filter(Boolean);
  const dailyBounty = series.map((point) => parseFloat(point.daily) || 0);
  const cumulativeBounty = series.map((point) => parseFloat(point.cumulative) || 0);
  const pendingTotal = parseFloat(earnings?.bounty_pending);
  const useableTotal = parseFloat(earnings?.bounty_useable);
  const cumulativePending = dates.map(() => (Number.isFinite(pendingTotal) ? pendingTotal : 0));
  const cumulativeUseable = dates.map(() => (Number.isFinite(useableTotal) ? useableTotal : 0));
  return {
    dates,
    dailyBounty,
    cumulativeBounty,
    cumulativePending,
    cumulativeUseable,
    maxDaily: Math.max(...dailyBounty, 0.01),
    maxCumulative: Math.max(...cumulativeBounty, ...cumulativePending, ...cumulativeUseable, 0.01),
  };
}

function parseNonNegativeInt(value) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function getRowDisplayLabel(row, field) {
  const v = row?.display?.[field];
  if (v == null || String(v).trim() === "") return null;
  return String(v).trim();
}

/** Purchases / orders table chip text — backend display only; NA when absent. */
function getAccountScreenDisplayLabel(row, field) {
  return getRowDisplayLabel(row, field) ?? ACCOUNT_SCREEN_DISPLAY_NA;
}

/** Backend-owned banner / helper copy on return rows and order detail. */
function resolveRowStatusBanner(row) {
  if (!row || typeof row !== "object") return "";
  return String(row.status_banner ?? row.banner_text ?? row.status_message ?? "").trim();
}

function resolveRowSectionTitle(row) {
  if (!row || typeof row !== "object") return "";
  return String(row.items_section_title ?? row.return_items_section_title ?? row.section_title ?? "").trim();
}

function resolveRowSellerActionNote(row) {
  if (!row || typeof row !== "object") return "";
  return String(row.seller_action_note ?? row.pending_seller_note ?? row.action_note ?? "").trim();
}

function resolveRowCancelConfirmNote(row) {
  if (!row || typeof row !== "object") return "";
  return String(row.cancel_confirm_note ?? row.seller_cancel_note ?? row.pending_cancel_note ?? "").trim();
}

/** True when backend marks this return/cancel as awaiting seller confirm/decline. */
function rowAwaitingSellerConfirm(row) {
  if (!row || typeof row !== "object") return false;
  if (row.awaiting_seller_confirm === true || row.seller_approval_required === true) return true;
  const returnStatus = String(row.return_status || row.transaction_return_status || "")
    .trim()
    .toLowerCase();
  const refundStatus = String(row.refund_status || row.transaction_refund_status || "")
    .trim()
    .toLowerCase();
  return returnStatus === "returning" && refundStatus === "pending";
}

function getRowDisplayQty(row) {
  const q = parseNonNegativeInt(row?.display?.qty);
  if (q != null) return q;
  const unitsQty = parseNonNegativeInt(row?.units?.purchased_qty);
  return unitsQty;
}

/**
 * Effective unit ledger for a line or order.
 * Priority: line.units → sale/list units only when ti_uid matches that line → orderUnits with ti match.
 * Never apply aggregate order/sale units to a different line (that made return caps say "of 1" while the
 * subtitle still counted line-level verified qty).
 */
function resolveEffectiveUnits({ line = null, orderUnits = null, listSaleRow = null, sale = null } = {}) {
  if (line?.units && typeof line.units === "object") return line.units;
  const lineTi = String(line?.ti_uid || line?.transaction_item_uid || "").trim();
  const saleObj = sale || listSaleRow;
  if (saleObj?.units && typeof saleObj.units === "object") {
    const saleTi = String(saleObj.ti_uid || saleObj.transaction_item_uid || "").trim();
    if (!line) return saleObj.units;
    if (lineTi && saleTi && lineTi === saleTi) return saleObj.units;
  }
  if (orderUnits && typeof orderUnits === "object") {
    const orderTi = String(orderUnits.ti_uid || orderUnits.transaction_item_uid || "").trim();
    if (!line) return orderUnits;
    if (lineTi && orderTi && lineTi === orderTi) return orderUnits;
  }
  if (!line && listSaleRow?.units && typeof listSaleRow.units === "object") return listSaleRow.units;
  return null;
}

function hasEffectiveV2Units(context = {}) {
  return !!resolveEffectiveUnits(context);
}

/** Parse GET transactionreceipt response (v1 array or v2 envelope with units). */
function parseReceiptApiResponse(result) {
  const root = result && typeof result === "object" ? result : {};
  const schemaVersion = getAccountScreenSchemaVersion(root);
  let lines = [];
  let orderUnits = root.units && typeof root.units === "object" ? root.units : null;

  if (Array.isArray(result)) {
    lines = result;
  } else if (Array.isArray(root.lines)) {
    lines = root.lines;
  } else if (Array.isArray(root?.data)) {
    lines = root.data;
    if (root.data.units && typeof root.data.units === "object") orderUnits = root.data.units;
  } else if (root?.data && typeof root.data === "object") {
    if (Array.isArray(root.data.lines)) {
      lines = root.data.lines;
      if (root.data.units && typeof root.data.units === "object") orderUnits = root.data.units;
    } else {
      lines = [root.data];
    }
  } else if (result?.data) {
    lines = [root.data];
  }

  return { lines, orderUnits, schemaVersion };
}

/** Merge list-row units onto order detail when BE has not yet added sale.units. */
function mergeOrderDetailWithListSaleRow(orderDetail, listSaleRow) {
  if (!orderDetail || !listSaleRow) return orderDetail;
  const sale = orderDetail.sale;
  if (!sale || typeof sale !== "object") return orderDetail;
  const enrichedSale = { ...sale };
  if (!enrichedSale.units && listSaleRow.units) enrichedSale.units = listSaleRow.units;
  if (Array.isArray(enrichedSale.lines)) {
    enrichedSale.lines = enrichedSale.lines.map((line) => {
      if (line?.units) return line;
      const units = resolveEffectiveUnits({ line, listSaleRow: enrichedSale.units ? enrichedSale : listSaleRow, sale: enrichedSale });
      return units ? { ...line, units } : line;
    });
  }
  return { ...orderDetail, sale: enrichedSale, schema_version: orderDetail.schema_version ?? getAccountScreenSchemaVersion(orderDetail) };
}

function formatLineFulfillmentDisplayFromUnits(units, line) {
  if (!units || typeof units !== "object") return null;
  const purchased = parseNonNegativeInt(units.purchased_qty) ?? 0;
  const shipped = parseNonNegativeInt(units.shipped_qty) ?? 0;
  const remainingToShip = parseNonNegativeInt(units.remaining_to_ship_qty) ?? 0;
  const cancelled = (parseNonNegativeInt(units.cancelled_pre_ship_qty) ?? 0) + (parseNonNegativeInt(units.returned_unshipped_completed_qty) ?? 0);
  const shippableTotal = parseNonNegativeInt(units.active_qty) ?? Math.max(0, purchased - cancelled);
  const carrier = String(line?.tracking_carrier || line?.ti_tracking_carrier || "").trim();
  const trackingNumber = String(line?.tracking_number || line?.ti_tracking_number || "").trim();
  const trackingPairs = getTrackingPairs(carrier, trackingNumber);
  const trackingLabel = trackingPairs.length ? trackingPairs.join(", ") : "—";
  const cancelNote = cancelled > 0 && purchased > 0 ? `${cancelled}/${purchased} cancelled` : "";

  if (purchased <= 0) return null;
  if (shipped <= 0 && cancelled > 0 && remainingToShip <= 0) {
    return { statusLabel: "Cancelled", trackingLabel: "—", trackingPairs: [], cancelNote };
  }
  if (shipped <= 0) return { statusLabel: "Not shipped", trackingLabel: "—", trackingPairs: [], cancelNote: "" };
  if (remainingToShip <= 0 || shipped >= shippableTotal) return { statusLabel: "Shipped", trackingLabel, trackingPairs, cancelNote };
  return { statusLabel: `${shipped}/${shippableTotal}`, trackingLabel, trackingPairs, cancelNote };
}

function formatOrderDetailLineQtyNoteFromUnits(units) {
  if (!units || typeof units !== "object") return "";
  const purchased = parseNonNegativeInt(units.purchased_qty) ?? 0;
  const shipped = parseNonNegativeInt(units.shipped_qty) ?? 0;
  const cancelledCompleted = parseNonNegativeInt(units.cancelled_pre_ship_qty) ?? 0;
  const cancelledUnshippedReturned = parseNonNegativeInt(units.returned_unshipped_completed_qty) ?? 0;
  const cancelInProgress = parseNonNegativeInt(units.return_in_progress_unshipped_qty) ?? 0;
  const cancelled = cancelledCompleted + cancelledUnshippedReturned + cancelInProgress;
  const returnedCompleted = parseNonNegativeInt(units.returned_shipped_completed_qty) ?? 0;
  const returnInProgress = parseNonNegativeInt(units.return_in_progress_shipped_qty) ?? 0;
  const returned = returnedCompleted + returnInProgress;
  const verified = parseNonNegativeInt(units.verified_qty) ?? 0;
  const parts = [];
  if (purchased > 0) parts.push(`${purchased} ordered`);
  if (shipped > 0) parts.push(`${shipped} shipped`);
  if (cancelled > 0) parts.push(`${cancelled} cancelled`);
  if (returned > 0) parts.push(`${returned} returned`);
  if (verified > 0) parts.push(verified >= purchased && purchased > 0 ? "all verified" : `${verified} verified`);
  return parts.join(" · ");
}

function formatDeliveryVerificationLineStatus(line, orderRow, verifiableQty, orderUnits = null) {
  const units = resolveEffectiveUnits({ line, orderUnits, listSaleRow: orderRow, sale: orderRow });
  if (units) {
    if (verifiableQty <= 0) {
      const verified = parseNonNegativeInt(units.verified_qty) ?? 0;
      const shipped = parseNonNegativeInt(units.shipped_qty) ?? 0;
      if (shipped <= 0) return "Not shipped yet — verify after shipping";
      if (verified >= shipped) return "All shipped units verified";
      return `${Math.max(0, shipped - verified)} shipped — nothing left to verify right now`;
    }
    return `${verifiableQty} ready to verify`;
  }
  const shipDisplay = formatLineFulfillmentDisplay(line, { orderUnits, listSaleRow: orderRow, sale: orderRow });
  if (shipDisplay.statusLabel && shipDisplay.statusLabel !== "—") {
    if (shipDisplay.statusLabel === "Shipped" && getLineShippedQty(line) > 1) {
      return `Shipped ${getLineShippedQty(line)}/${getReceiptLineQty(line)}`;
    }
    return shipDisplay.statusLabel.includes("/") ? `Shipped ${shipDisplay.statusLabel}` : shipDisplay.statusLabel;
  }
  return "Ready to verify";
}

function extractAccountScreenPurchaseRows(root) {
  const purchases = root?.purchases;
  if (purchases && typeof purchases === "object" && Array.isArray(purchases.rows)) {
    return purchases.rows;
  }
  return [];
}

function extractAccountScreenSalesTransactions(root, payload) {
  const salesTx = root?.sales?.transactions ?? payload?.sales?.transactions;
  return Array.isArray(salesTx) ? salesTx : [];
}

function normalizeAccountScreenListRow(row) {
  if (!row || typeof row !== "object") return row;
  if (row.transaction_business_id == null && row.seller_id != null) {
    return { ...row, transaction_business_id: row.seller_id };
  }
  return row;
}

const RECEIPT_TOTAL_EPS = 0.02;

/** Parse optional money from receipt API; `null` if absent (not same as $0). */
function receiptMoneyNullable(v) {
  if (v == null) return null;
  if (typeof v === "string" && v.trim() === "") return null;
  const n = parsePrice(v);
  return Number.isFinite(n) ? n : null;
}

/** Purchased quantity on a receipt line (defaults to 1). */
function getReceiptLineQty(row) {
  const q = parsePrice(row?.ti_bs_qty);
  return q > 0 ? Math.round(q) : 1;
}

/** Quantity already confirmed received on a receipt line (from backend). */
function getPreviouslyReceivedQty(row) {
  const q = parsePrice(row?.ti_received_qty);
  return q > 0 ? Math.round(q) : 0;
}

/** Qty still expected to arrive (purchased minus cancelled / pre-ship returned units). */
function getReceivableQty(row) {
  const purchased = Math.max(getReceiptLineQty(row), getLinePurchasedQty(row) || 0);
  const cancelled = getLineCancelledFromShipQty(row);
  return Math.max(0, purchased - cancelled);
}

/** Remaining quantity the buyer can still confirm on a line (excludes cancelled units). */
function getRemainingQtyToReceive(row) {
  return Math.max(0, getReceivableQty(row) - getPreviouslyReceivedQty(row));
}

/** Stable id for a receipt line in API payloads (prefer transaction line uid). */
function getReceiptLineTransactionItemUid(row) {
  const uid = row?.ti_uid != null && String(row.ti_uid).trim() !== "" ? String(row.ti_uid).trim() : "";
  if (uid) return uid;
  const bsId = row?.ti_bs_id != null && String(row.ti_bs_id).trim() !== "" ? String(row.ti_bs_id).trim() : "";
  return bsId;
}

/** Build user-visible error text from a failed fetch response (status, server message, body). */
async function formatFetchErrorAlertMessage(response, contextLines = []) {
  const lines = [...contextLines];
  if (response?.status != null) {
    const statusText = response.statusText ? ` ${response.statusText}` : "";
    lines.push(`HTTP ${response.status}${statusText}`);
  }
  try {
    const text = await response.text();
    if (text?.trim()) {
      try {
        const json = JSON.parse(text);
        if (json.message) lines.push(String(json.message));
        if (json.error && json.error !== json.message) lines.push(String(json.error));
        const { message, error, ...rest } = json;
        if (Object.keys(rest).length > 0) {
          lines.push(JSON.stringify(rest, null, 2));
        }
      } catch {
        lines.push(text.trim());
      }
    }
  } catch (_) {
    // ignore body read failures
  }
  return lines.filter(Boolean).join("\n\n");
}

/** Load receipt API payload for a transaction (v2-aware). */
async function fetchReceiptForTransaction(transaction) {
  const profileId = transaction.transaction_profile_id || (await AsyncStorage.getItem("profile_uid"));
  const transactionUid = transaction.transaction_uid;
  if (!profileId || !transactionUid) {
    throw new Error("Cannot load receipt: missing transaction data.");
  }

  const url = buildTransactionReceiptUrl(transaction, profileId);
  if (!url) {
    throw new Error("Cannot load receipt: missing transaction data.");
  }
  const response = await fetch(url, { method: "GET" });
  if (!response.ok) {
    throw new Error(`Failed to load receipt: ${response.status}`);
  }

  const result = await response.json();
  return parseReceiptApiResponse(result);
}

/** Load receipt line items for a transaction (delivery verification, returns, etc.). */
async function fetchReceiptLinesForTransaction(transaction) {
  const parsed = await fetchReceiptForTransaction(transaction);
  return parsed.lines;
}

/** True when every receipt line has been fully marked as received (cancelled units excluded). */
function areAllReceiptLinesFullyReceived(receiptRows, selectedItemIds, receivedQuantities) {
  if (!Array.isArray(receiptRows) || receiptRows.length === 0) return false;
  return receiptRows.every((row, index) => {
    const receivableQty = getReceivableQty(row);
    if (receivableQty <= 0) return true;
    const alreadyReceived = getPreviouslyReceivedQty(row);
    const itemId = String(index);
    const newlySelected = selectedItemIds.includes(itemId);
    const raw = receivedQuantities[itemId];
    const newlyReceived = newlySelected ? (typeof raw === "number" ? raw : parseInt(String(raw), 10) || 0) : 0;
    return alreadyReceived + newlyReceived >= receivableQty;
  });
}

/** Sum line merchandise from API fields only (v3 — no unit cost × qty). */
function sumReceiptLineMerchandise(rows) {
  if (!Array.isArray(rows) || !rows.length) return { total: 0, allKnown: false };
  let total = 0;
  let allKnown = true;
  for (const row of rows) {
    const merch = resolveSaleLineMerchandiseFromApi(row);
    if (merch != null) total += merch;
    else allKnown = false;
  }
  return { total: Math.round(total * 100) / 100, allKnown };
}

/** Merchandise subtotal from receipt API: transaction_amount only (not transaction_total). */
function getReceiptTransactionAmount(receiptRows) {
  if (!Array.isArray(receiptRows)) return null;
  for (const row of receiptRows) {
    const amt = receiptMoneyNullable(row?.transaction_amount);
    if (amt != null) return amt;
  }
  return null;
}

/** Merchandise subtotal: transaction_amount when present, else sum of API line merchandise. */
function getReceiptMerchandiseSubtotal(receiptRows) {
  const txnMerch = getReceiptTransactionAmount(receiptRows);
  if (txnMerch != null) return txnMerch;
  const fromLines = sumReceiptLineMerchandise(receiptRows);
  return fromLines.allKnown ? fromLines.total : null;
}

function isReturnReceipt(receiptRows) {
  const merch = getReceiptMerchandiseSubtotal(receiptRows);
  return merch != null && merch < 0;
}

/** Offering rate label from purchase/receipt API fields (no cost-string parsing). */
function resolveOfferingDisplayFields(item, transactionFallback = null) {
  const src = item && typeof item === "object" ? item : {};
  const txn = transactionFallback && typeof transactionFallback === "object" ? transactionFallback : {};
  const rateDisplay = String(
    src.offering_rate_display || txn.offering_rate_display || src.offering_cost_label || src.offering_rate_label || txn.offering_cost_label || txn.offering_rate_label || "",
  ).trim();
  return { rateDisplay };
}

function formatReceiptUsd(n) {
  return Number.isFinite(n) ? `$${n.toFixed(2)}` : "—";
}

function getReceiptLineUnitPrice(row) {
  const baseCost = parseFloat(row?.ti_bs_cost ?? row?.bs_cost ?? 0) || 0;
  const unitFromReceipt = parseFloat(row?.unit_price ?? row?.ti_unit_price);
  if (Number.isFinite(unitFromReceipt) && unitFromReceipt > 0) return unitFromReceipt;
  return baseCost;
}

function receiptLineSpecialInstructions(row) {
  return String(row?.special_instructions ?? row?.ti_special_instructions ?? "").trim();
}

/** First non-null money field from a receipt row or transaction summary. */
function receiptMoneyFromSources(row, fallback, keys) {
  for (const key of keys) {
    const fromRow = receiptMoneyNullable(row?.[key]);
    if (fromRow != null) return fromRow;
    const fromFallback = receiptMoneyNullable(fallback?.[key]);
    if (fromFallback != null) return fromFallback;
  }
  return null;
}

/** Sum gift-card tender from gift_cards / gift_cards_applied arrays on a sale or receipt row. */
function sumGiftCardTenderFromArrays(...sources) {
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    for (const key of ["gift_cards_applied", "gift_cards", "transaction_gift_cards"]) {
      const arr = source[key];
      if (!Array.isArray(arr) || !arr.length) continue;
      let sum = 0;
      let known = false;
      for (const entry of arr) {
        const n = typeof entry?.amount === "number" ? entry.amount : parseFloat(entry?.amount);
        if (Number.isFinite(n)) {
          sum += Math.abs(n);
          known = true;
        }
      }
      if (known) return roundCreditCardMoney(sum);
    }
  }
  return null;
}

/**
 * Wallet / gift-card / card tenders for a purchase.
 * BE equation: total_amount_paid (transaction_total) = wallet + gift_card + card.
 * Amount paid in the UI is the card charge after wallet and gift cards.
 */
function resolveTransactionTenderBreakdown(primary, fallback = null, totalDue = null) {
  const walletRaw = receiptMoneyFromSources(primary, fallback, ["transaction_wallet_amount", "wallet_amount", "total_wallet_amount"]);
  const giftCardsApplied = resolveGiftCardsApplied(primary, fallback);
  const giftRaw =
    receiptMoneyFromSources(primary, fallback, ["transaction_gift_card_amount", "gift_card_amount", "total_gift_card_amount", "gift_cards_amount"]) ??
    sumGiftCardTenderFromArrays(primary, fallback) ??
    (giftCardsApplied.length ? giftCardsApplied.reduce((sum, g) => sum + g.amount, 0) : null);

  const walletAmount = walletRaw != null && Math.abs(walletRaw) > RECEIPT_TOTAL_EPS ? roundCreditCardMoney(Math.abs(walletRaw)) : 0;
  const giftCardAmount = giftRaw != null && Math.abs(giftRaw) > RECEIPT_TOTAL_EPS ? roundCreditCardMoney(Math.abs(giftRaw)) : 0;

  const cardRaw = receiptMoneyFromSources(primary, fallback, ["transaction_card_amount", "card_amount", "stripe_amount", "amount_charged_to_card"]);

  let cardAmount = null;
  if (cardRaw != null) {
    cardAmount = roundCreditCardMoney(Math.abs(cardRaw));
  } else if (totalDue != null && Number.isFinite(Number(totalDue))) {
    cardAmount = roundCreditCardMoney(Math.max(0, Math.abs(Number(totalDue)) - walletAmount - giftCardAmount));
  }

  return {
    walletAmount,
    giftCardAmount,
    giftCardsApplied,
    cardAmount,
    hasNonCardTender: walletAmount > 0 || giftCardAmount > 0,
  };
}

/** Match personal bounty_results row to a receipt line (ti_uid / tb_ti_id). */
function findBountyResultForReceiptLine(bountyRows, receiptLine, transactionUid) {
  if (!Array.isArray(bountyRows) || !receiptLine) return null;
  const tiUid = String(receiptLine.ti_uid || receiptLine.transaction_item_uid || "").trim();
  const txnUid = String(transactionUid || "").trim();
  if (tiUid) {
    const byTi = bountyRows.find((row) => String(row?.ti_uid || row?.tb_ti_id || "").trim() === tiUid);
    if (byTi) return byTi;
  }
  if (txnUid) {
    const bsId = String(receiptLine.ti_bs_id || receiptLine.bs_uid || "").trim();
    if (bsId) {
      return bountyRows.find((row) => String(row?.ti_transaction_id || row?.transaction_uid || "").trim() === txnUid && String(row?.ti_bs_id || row?.bs_uid || "").trim() === bsId) || null;
    }
  }
  return null;
}

/**
 * Resolve item bounty (seller pool for the line) and this user's share.
 * Prefers receipt fields; falls back to bounty_results (amount + percentage).
 */
function resolveReceiptLineBountyDisplay(receiptLine, bountyRow) {
  const qty = getReceiptLineQty(receiptLine);
  const bountyType = String(receiptLine?.bs_bounty_type || receiptLine?.ti_bs_bounty_type || bountyRow?.profile_expertise_bounty_type || bountyRow?.bs_bounty_type || "per_item")
    .trim()
    .toLowerCase();
  const unitRaw = parseFloat(
    receiptLine?.bs_bounty ?? receiptLine?.ti_bs_bounty ?? receiptLine?.bounty_amount ?? receiptLine?.item_bounty ?? receiptLine?.profile_expertise_bounty ?? bountyRow?.bs_bounty ?? NaN,
  );
  let lineBounty = Number.isFinite(unitRaw) && unitRaw > 0 ? (bountyType === "total" ? unitRaw : unitRaw * Math.max(1, qty)) : null;

  const earnedRaw = parseFloat(bountyRow?.bounty_earned ?? bountyRow?.tb_amount ?? receiptLine?.bounty_earned ?? receiptLine?.tb_amount ?? NaN);
  const earned = Number.isFinite(earnedRaw) ? earnedRaw : null;
  const pctRaw = parseFloat(bountyRow?.tb_percentage ?? receiptLine?.tb_percentage ?? receiptLine?.bounty_percentage ?? NaN);
  const percentage = Number.isFinite(pctRaw) ? pctRaw : null;

  if (lineBounty == null && earned != null && percentage != null && percentage > 0) {
    const pctFactor = percentage > 0 && percentage <= 1 ? percentage : percentage / 100;
    if (pctFactor > 0) lineBounty = earned / pctFactor;
  }

  if (lineBounty == null && earned == null) return null;

  const pctLabel = percentage != null ? (percentage > 0 && percentage <= 1 ? `${Math.round(percentage * 1000) / 10}%` : `${Math.round(percentage * 10) / 10}%`) : null;

  let itemLabel = null;
  if (lineBounty != null) {
    if (bountyType === "per_item" && Number.isFinite(unitRaw) && unitRaw > 0 && qty > 1) {
      itemLabel = `$${lineBounty.toFixed(2)} ($${unitRaw.toFixed(2)} × ${qty})`;
    } else {
      itemLabel = `$${lineBounty.toFixed(2)}${bountyType === "per_item" ? " / item total" : bountyType === "total" ? " total" : ""}`;
    }
  }

  const shareLabel = earned != null ? `$${earned.toFixed(2)}${pctLabel ? ` (${pctLabel})` : ""}` : null;

  return { itemLabel, shareLabel, lineBounty, earned, percentage };
}

/** Format tb_percentage for display (0.25 → 25%, 25 → 25%). */
function formatBountySharePercentLabel(percentage) {
  if (percentage == null || !Number.isFinite(Number(percentage))) return null;
  const pct = Number(percentage);
  return pct > 0 && pct <= 1 ? `${Math.round(pct * 1000) / 10}%` : `${Math.round(pct * 10) / 10}%`;
}

function parseBountyDisplayMoneyLabel(label) {
  const raw = String(label ?? "").trim();
  const match = raw.match(/\$?\s*([\d,]+(?:\.\d+)?)/);
  if (!match) return null;
  const n = parseFloat(match[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function parseBountyDisplayPercentLabel(label) {
  const raw = String(label ?? "").trim();
  const match = raw.match(/([\d.]+)\s*%/);
  if (!match) return null;
  const n = parseFloat(match[1]);
  return Number.isFinite(n) ? n : null;
}

/** Personal bounty_results row: total pool bounty, this user's earned share, and %. */
function resolveBountyResultsRowDisplay(item) {
  const display = resolveReceiptLineBountyDisplay(item, item);
  const itemDisplay = item?.display && typeof item.display === "object" ? item.display : null;
  let earned = display?.earned;
  let percentage = display?.percentage;
  if (earned == null && itemDisplay?.earned_label) earned = parseBountyDisplayMoneyLabel(itemDisplay.earned_label);
  if (percentage == null && itemDisplay?.percent_label) percentage = parseBountyDisplayPercentLabel(itemDisplay.percent_label);

  if (earned != null && percentage != null && percentage > 0) {
    const pctFactor = percentage > 0 && percentage <= 1 ? percentage : percentage / 100;
    if (pctFactor > 0) {
      const poolFromShare = Math.round((earned / pctFactor) * 100) / 100;
      if (Number.isFinite(poolFromShare) && poolFromShare > 0) {
        return { ...display, earned, percentage, lineBounty: poolFromShare };
      }
    }
  }
  return display?.earned == null && earned != null ? { ...display, earned, percentage } : display;
}

/** Below receipt line items: merchandise, tax, shipping, bounty, fees, Total Due, tenders, Amount paid (card). */
function ReceiptTransactionTotalsFooter({ receiptRows, transactionFallback, darkMode, bountyRows = [] }) {
  if (!Array.isArray(receiptRows) || receiptRows.length === 0) return null;
  const first = receiptRows[0] || {};
  const fallback = transactionFallback && typeof transactionFallback === "object" ? transactionFallback : {};
  const lineMerchSum = sumReceiptLineMerchandise(receiptRows);
  const fromLines = lineMerchSum.allKnown ? lineMerchSum.total : null;
  const txnMerch = getReceiptTransactionAmount(receiptRows);
  const txnTaxes = receiptMoneyFromSources(first, fallback, ["transaction_taxes", "total_taxes"]);
  const txnFeesReported = receiptMoneyFromSources(first, fallback, ["transaction_fees", "total_fees"]);
  const txnOtherFees = receiptMoneyFromSources(first, fallback, ["other_fees", "service_fees", "platform_fees"]);
  const txnShippingFromTxn = receiptMoneyFromSources(first, fallback, ["transaction_shipping", "total_shipping", "shipping_amount", "shipping_cost", "shipping"]);
  let txnShipping = txnShippingFromTxn;
  if (txnShipping == null) {
    let lineShipSum = 0;
    let lineShipKnown = false;
    for (const row of receiptRows) {
      const lineShip = getOrderLineShippingAmount(row);
      if (lineShip != null) {
        lineShipSum += lineShip;
        lineShipKnown = true;
      }
    }
    if (lineShipKnown) txnShipping = roundCreditCardMoney(lineShipSum);
  }
  const txnBountyReported = receiptMoneyFromSources(first, fallback, ["bounty_paid", "transaction_bounty", "total_bounty_paid", "order_bounty_paid", "total_bounty"]);
  const txnTotal = receiptMoneyFromSources(first, fallback, ["transaction_total", "total_amount_paid", "seller_total"]);

  const merchDisplay = txnMerch != null ? txnMerch : fromLines;
  const merchLabel = txnMerch != null ? "Merchandise (subtotal)" : "Merchandise (from line items)";

  // Line bounty pool from receipt rows / bounty_results (seeking table already shows this).
  let lineBountySum = 0;
  let lineBountyKnown = false;
  const txnUid = String(fallback?.transaction_uid || first?.transaction_uid || first?.ti_transaction_id || "").trim();
  for (const row of receiptRows) {
    const bountyRow = findBountyResultForReceiptLine(bountyRows, row, txnUid);
    const display = resolveReceiptLineBountyDisplay(row, bountyRow);
    if (display?.lineBounty != null && display.lineBounty > 0) {
      lineBountySum += display.lineBounty;
      lineBountyKnown = true;
    }
  }
  lineBountySum = Math.round(lineBountySum * 100) / 100;

  // Seeking: buyer pays bounty — included in Total Due but often omitted from API breakdown fields.
  // Offering/product: bounty is seller-funded; Total Due ≈ merch+tax+shipping+fees (gap ≈ 0).
  const withoutBuyerBounty = roundCreditCardMoney((merchDisplay || 0) + (txnTaxes || 0) + (txnShipping || 0) + (txnOtherFees && txnOtherFees > 0 ? txnOtherFees : 0) + (txnFeesReported || 0));
  const paidGap = txnTotal != null ? roundCreditCardMoney(txnTotal - withoutBuyerBounty) : 0;
  let buyerPaidBounty = 0;
  if (paidGap > RECEIPT_TOTAL_EPS) {
    if (txnBountyReported != null && txnBountyReported > 0 && Math.abs(txnBountyReported - paidGap) <= 0.05) {
      buyerPaidBounty = txnBountyReported;
    } else if (lineBountyKnown && lineBountySum > 0 && Math.abs(lineBountySum - paidGap) <= 0.05) {
      buyerPaidBounty = lineBountySum;
    } else {
      buyerPaidBounty = paidGap;
    }
  } else if (txnBountyReported != null && txnBountyReported > 0 && paidGap <= RECEIPT_TOTAL_EPS) {
    // Reported seller-side bounty that is not part of Total Due — do not itemize.
    buyerPaidBounty = 0;
  }

  const isReturn = merchDisplay != null && merchDisplay < 0;
  const tenders = isReturn ? { walletAmount: 0, giftCardAmount: 0, giftCardsApplied: [], cardAmount: txnTotal, hasNonCardTender: false } : resolveTransactionTenderBreakdown(first, fallback, txnTotal);
  const amountPaidCard = tenders.cardAmount;

  const hasAnyBreakdown = txnMerch != null || txnTaxes != null || txnFeesReported != null || txnShipping != null || buyerPaidBounty > 0 || txnTotal != null;
  if (!hasAnyBreakdown) return null;

  const labelColor = darkMode ? "#ccc" : "#444";
  const valueColor = darkMode ? "#eee" : "#222";
  const secondaryColor = darkMode ? "#aaa" : "#666";
  const borderColor = darkMode ? "#444" : "#ddd";
  const emphasizeColor = darkMode ? "#81C784" : "#2E7D32";

  const row = (label, valueText, { emphasize = false, key = label, valueOverrideColor = null } = {}) => (
    <View key={key} style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 5, paddingHorizontal: 2 }}>
      <Text style={{ fontSize: 12, fontWeight: emphasize ? "700" : "400", color: emphasize ? emphasizeColor : labelColor, flex: 1, paddingRight: 8 }} numberOfLines={1}>
        {label}
      </Text>
      <Text
        style={{
          fontSize: 12,
          fontWeight: emphasize ? "700" : "600",
          color: valueOverrideColor || (emphasize ? emphasizeColor : valueColor),
          flexShrink: 0,
          ...(Platform.OS === "web" ? { whiteSpace: "nowrap" } : {}),
        }}
        numberOfLines={1}
      >
        {valueText}
      </Text>
    </View>
  );

  const taxesStr = txnTaxes != null ? formatReceiptUsd(txnTaxes) : ACCOUNT_SCREEN_DISPLAY_NA;
  const shippingStr = txnShipping != null ? formatReceiptUsd(txnShipping) : ACCOUNT_SCREEN_DISPLAY_NA;
  const feesStr = txnFeesReported != null ? formatReceiptUsd(txnFeesReported) : ACCOUNT_SCREEN_DISPLAY_NA;
  const totalDueStr = txnTotal != null ? formatReceiptUsd(txnTotal) : ACCOUNT_SCREEN_DISPLAY_NA;
  const amountPaidStr = amountPaidCard != null ? formatReceiptUsd(amountPaidCard) : ACCOUNT_SCREEN_DISPLAY_NA;
  const giftCardTenderRows =
    Array.isArray(tenders.giftCardsApplied) && tenders.giftCardsApplied.length > 0
      ? tenders.giftCardsApplied.map((gc) =>
          row(`Gift card · ${gc.code}`, formatSignedOrderMoney(-gc.amount), {
            key: `gc-${gc.code}`,
            valueOverrideColor: "#B71C1C",
          }),
        )
      : tenders.giftCardAmount > 0
        ? [row("Gift card", formatSignedOrderMoney(-tenders.giftCardAmount), { valueOverrideColor: "#B71C1C" })]
        : [];

  const linesVsMerch = txnMerch != null && fromLines != null && fromLines > 0 && Math.abs(fromLines - txnMerch) > RECEIPT_TOTAL_EPS;

  let verifyText = "";
  let verifyColor = secondaryColor;

  if (txnTotal != null) {
    const sumParts = [merchDisplay || 0];
    if (txnTaxes != null) sumParts.push(txnTaxes);
    if (txnShipping != null) sumParts.push(txnShipping);
    if (buyerPaidBounty > 0) sumParts.push(buyerPaidBounty);
    if (txnOtherFees != null && txnOtherFees > 0) sumParts.push(txnOtherFees);
    if (txnFeesReported != null && txnFeesReported > 0) sumParts.push(txnFeesReported);
    const sum = roundCreditCardMoney(sumParts.reduce((a, b) => a + b, 0));
    if (txnTaxes != null || txnShipping != null || txnFeesReported != null || txnOtherFees != null || buyerPaidBounty > 0) {
      if (Math.abs(sum - txnTotal) <= RECEIPT_TOTAL_EPS) {
        verifyText = "";
        verifyColor = "#18884A";
      } else {
        const partsLabel = [
          formatReceiptUsd(merchDisplay || 0),
          txnTaxes != null ? formatReceiptUsd(txnTaxes) : null,
          txnShipping != null ? formatReceiptUsd(txnShipping) : null,
          buyerPaidBounty > 0 ? formatReceiptUsd(buyerPaidBounty) : null,
          txnOtherFees != null && txnOtherFees > 0 ? formatReceiptUsd(txnOtherFees) : null,
          txnFeesReported != null && txnFeesReported > 0 ? formatReceiptUsd(txnFeesReported) : null,
        ]
          .filter(Boolean)
          .join(" + ");
        verifyText = `Totals do not match: ${partsLabel} = ${formatReceiptUsd(sum)}, but Total Due is ${formatReceiptUsd(txnTotal)}.`;
        verifyColor = "#B71C1C";
      }
    }
  }

  return (
    <View style={{ marginTop: 8, paddingTop: 14, borderTopWidth: 1, borderTopColor: borderColor, width: "100%" }}>
      {row(merchLabel, formatReceiptUsd(merchDisplay))}
      {txnMerch != null && linesVsMerch ? (
        <Text style={{ fontSize: 12, color: secondaryColor, marginBottom: 8, paddingHorizontal: 2 }}>
          Note: Sum of unit cost × quantity on lines ({formatReceiptUsd(fromLines)}) differs from reported merchandise subtotal ({formatReceiptUsd(txnMerch)}).
        </Text>
      ) : null}
      {row("Sales tax", taxesStr)}
      {row("Shipping", shippingStr)}
      {buyerPaidBounty > 0 ? row("Bounty", formatReceiptUsd(buyerPaidBounty)) : null}
      {row("Credit card fees", feesStr)}
      {row("Total Due", totalDueStr, { emphasize: true })}
      {giftCardTenderRows}
      {tenders.walletAmount > 0 ? row("Wallet", formatSignedOrderMoney(-tenders.walletAmount), { valueOverrideColor: "#B71C1C" }) : null}
      {row("Amount paid", amountPaidStr, { emphasize: true })}
      {tenders.hasNonCardTender ? (
        <Text style={{ fontSize: 11, color: secondaryColor, marginTop: 2, paddingHorizontal: 2 }}>Amount paid is the credit card charge after gift card and wallet.</Text>
      ) : null}
      {verifyText && verifyColor === "#B71C1C" ? (
        <Text
          style={{
            fontSize: 11,
            color: verifyColor,
            marginTop: 4,
            fontWeight: "600",
            paddingHorizontal: 2,
          }}
        >
          {verifyText}
        </Text>
      ) : null}
    </View>
  );
}

/** Normalize bounty_results / legacy bounty shapes to { data, total_bounty_earned, total_bounties }. */
function normalizePersonalBounty(bountyRaw, root, payload) {
  if (bountyRaw == null) return null;
  const earnings = root?.earnings ?? payload?.earnings;
  if (bountyRaw && typeof bountyRaw === "object" && Array.isArray(bountyRaw.rows)) {
    return {
      data: bountyRaw.rows,
      total_bounty_earned: earnings?.bounty_total_earned ?? bountyRaw.total_bounty_earned ?? root?.total_bounty_earned ?? payload?.total_bounty_earned,
      total_bounties: bountyRaw.rows.length,
    };
  }
  if (Array.isArray(bountyRaw)) {
    return {
      data: bountyRaw,
      total_bounty_earned: root?.total_bounty_earned ?? payload?.total_bounty_earned,
      total_bounties: root?.total_bounties ?? payload?.total_bounties,
    };
  }
  if (typeof bountyRaw !== "object") return null;
  const rows = Array.isArray(bountyRaw.data)
    ? bountyRaw.data
    : Array.isArray(bountyRaw.bounty_items)
      ? bountyRaw.bounty_items
      : isApiSuccessCode(bountyRaw.code) && Array.isArray(bountyRaw.data)
        ? bountyRaw.data
        : [];
  return {
    data: rows,
    total_bounty_earned: bountyRaw.total_bounty_earned ?? root?.total_bounty_earned ?? payload?.total_bounty_earned,
    total_bounties: bountyRaw.total_bounties ?? root?.total_bounties ?? payload?.total_bounties,
  };
}

function formatWalletUsd(val) {
  return `$${parsePrice(val).toFixed(2)}`;
}

/** Wallet ledger Pending/Useable columns — v3 display.* labels only (no client-side column routing). */
function resolveWalletLedgerDisplayLabel(entry, field) {
  const label = entry?.display?.[field];
  if (label == null || String(label).trim() === "") return ACCOUNT_SCREEN_DISPLAY_NA;
  return String(label).trim();
}

/**
 * Wallet Ledger ID column: prefer the original sale / order so returns & clawbacks
 * group with the purchase they affect (transaction_original_uid / order_uid).
 */
function resolveWalletLedgerDisplayTxnId(entry) {
  const id = String(entry?.transaction_original_uid || entry?.original_transaction_uid || entry?.order_uid || entry?.transaction_uid || "").trim();
  return id || "—";
}

/** Order detail open target for a ledger row — same original-sale preference as the ID column. */
function resolveWalletLedgerOrderUid(entry, ...sources) {
  const preferred = String(entry?.order_uid || entry?.transaction_original_uid || entry?.original_transaction_uid || "").trim();
  if (preferred.startsWith("500-")) return preferred;
  const txnUid = String(entry?.transaction_uid || "").trim();
  return resolveOrderUidForTransactionUid(txnUid, ...sources) || (txnUid.startsWith("500-") ? txnUid : null);
}

function ledgerDisplayLabelColor(label, darkMode) {
  const raw = String(label ?? "").trim();
  if (!raw || raw === "—" || raw === "-" || raw === ACCOUNT_SCREEN_DISPLAY_NA || raw === "NA") return undefined;
  if (raw.startsWith("+")) return darkMode ? "#81c784" : "#2e7d32";
  if (raw.startsWith("−") || raw.startsWith("-")) return darkMode ? "#ef5350" : "#c62828";
  if (/^\$/.test(raw)) return darkMode ? "#81c784" : "#2e7d32";
  return undefined;
}

function formatLedgerEntryDate(entry) {
  if (!entry || typeof entry !== "object") return "N/A";
  return formatTransactionDate({
    transaction_datetime: entry.entry_datetime,
    transaction_datetime_local: entry.entry_datetime_local,
  });
}

/** Map backend proceeds_status enum to display label. */
function bountyProceedsStatusLabel(status) {
  switch (status) {
    case "useable":
      return "Available";
    case "pending_until_window":
      return "Pending (return window)";
    case "pending":
    default:
      return status ? "Pending" : ACCOUNT_SCREEN_DISPLAY_NA;
  }
}

function resolveOrderUidForTransactionUid(txnUid, ...sources) {
  const uid = String(txnUid || "").trim();
  if (!uid) return null;
  for (const list of sources) {
    if (!Array.isArray(list)) continue;
    for (const row of list) {
      const rowTxn = String(row?.transaction_uid || row?.ti_transaction_id || "").trim();
      if (rowTxn !== uid) continue;
      const orderUid = resolveListRowOrderUid(row);
      if (orderUid && orderUid !== "—") return orderUid;
    }
  }
  return null;
}

/** Settings Debug Mode: log account-screen/personal purchase extraction (txRaw + duplicate txn uids). */
function summarizeAccountScreenPurchaseRow(row, index) {
  if (!row || typeof row !== "object") return { index, row };
  return {
    index,
    transaction_uid: row.transaction_uid ?? null,
    trr_uid: row.trr_uid ?? row.pending_return?.trr_uid ?? null,
    trr_transaction_uid: row.trr_transaction_uid ?? null,
    transaction_original_uid: row.transaction_original_uid ?? null,
    order_uid: row.order_uid ?? null,
    resolved_order_uid: resolveListRowOrderUid(row),
    is_return: row.is_return ?? null,
    is_pending_return: row.is_pending_return ?? null,
    transaction_type: row.transaction_type ?? null,
    ti_uid: row.ti_uid ?? null,
  };
}

function logAccountScreenPersonalPurchasesDebug({ source, purchasesRawKey, txRaw, transactions }) {
  const rows = Array.isArray(transactions) ? transactions : [];
  const uidCounts = {};
  for (const row of rows) {
    const uid = String(row?.transaction_uid || "").trim();
    if (!uid) continue;
    uidCounts[uid] = (uidCounts[uid] || 0) + 1;
  }
  const duplicateTransactionUids = Object.entries(uidCounts)
    .filter(([, count]) => count > 1)
    .map(([transaction_uid, count]) => ({ transaction_uid, count }));

  console.log(
    `[AccountScreen] Debug — account-screen/personal purchases (${source}):`,
    JSON.stringify(
      {
        purchasesRawKey,
        txRawType: txRaw == null ? "null" : Array.isArray(txRaw) ? "array" : typeof txRaw,
        txRaw,
        extractedCount: rows.length,
        duplicateTransactionUids,
        rowSummaries: rows.map(summarizeAccountScreenPurchaseRow),
      },
      null,
      2,
    ),
  );
}

function mapAccountScreenPersonalResponse(json, options = {}) {
  const root = json && typeof json === "object" ? json : {};
  const schemaVersion = getAccountScreenSchemaVersion(root);
  const payload = root.data !== undefined && root.data !== null && typeof root.data === "object" && !Array.isArray(root.data) ? root.data : root;

  const transactions = extractAccountScreenPurchaseRows({ ...root, ...payload, purchases: root.purchases ?? payload.purchases }).map(normalizeAccountScreenListRow);

  if (options.debug) {
    logAccountScreenPersonalPurchasesDebug({
      source: "purchases.rows (v3)",
      purchasesRawKey: "root.purchases.rows",
      txRaw: root.purchases,
      transactions,
    });
  }

  const bountyRaw = root.bounty_results ?? payload.bounty_results ?? null;
  const bounty = normalizePersonalBounty(bountyRaw, root, payload);
  const wallet = normalizeAccountScreenWallet(root.wallet ?? payload.wallet);
  const sellerTransactions = extractAccountScreenSalesTransactions(root, payload).map(normalizeAccountScreenListRow);
  const profile = root.profile ?? payload.profile ?? payload.user_profile ?? payload.personal_profile ?? null;
  const earnings = root.earnings ?? payload.earnings ?? null;
  const walletLedger = root.wallet_ledger ?? payload.wallet_ledger ?? null;
  const taxOwed = normalizeTaxOwed(root.tax_owed ?? payload.tax_owed);
  const taxLedger = root.tax_ledger ?? payload.tax_ledger ?? null;
  const salesOfferings = Array.isArray(root.sales?.offerings ?? payload.sales?.offerings) ? (root.sales.offerings ?? payload.sales.offerings) : [];

  return { transactions, bounty, sellerTransactions, profile, wallet, schemaVersion, earnings, walletLedger, taxOwed, taxLedger, salesOfferings };
}

/**
 * Expected GET /api/v1/account-screen/business/:business_uid JSON (flexible keys):
 * - data.bounty_results | business_bounty_results | business_bounty | bounty: { data: [...] } (business bounty lines)
 * - data.seller_transactions | transactions_seller: seller line rows OR { code, data } (same as legacy /transactions/seller/:id)
 * - data.business | business_profile | profile (optional): same field names as GET /api/v1/businessinfo/:uid `business` object for MiniCard
 * - data.services | business_services | business_info.services: product catalog for Product Inventory
 */
/** Seller line is a business product sale (purchase_type "service" or bs_uid 250-*). */
function isBusinessProductSellerLine(item) {
  if (!item || typeof item !== "object") return false;
  const purchaseType = String(item.purchase_type || "").toLowerCase();
  if (purchaseType === "business" || purchaseType === "service") return true;
  const serviceId = String(item.ti_bs_id ?? item.bs_uid ?? "").trim();
  return serviceId.startsWith("250-");
}

function resolveProductUidFromSaleLine(row) {
  return String(row?.ti_bs_id ?? row?.bs_uid ?? "").trim();
}

function getSaleLineQty(row) {
  const q = parseInt(row?.ti_bs_qty, 10);
  return Number.isFinite(q) && q > 0 ? q : 1;
}

/** Signed qty for product-sales totals; return lines store negative ti_bs_qty. */
function getSignedProductSalesLineQty(row) {
  const q = parseInt(row?.ti_bs_qty, 10);
  if (Number.isFinite(q) && q !== 0) return q;
  if (isReturnListRow(row)) return 0;
  return 1;
}

function getSaleLineUnitCost(row) {
  const cost = parseFloat(row?.ti_bs_cost ?? row?.bs_cost ?? 0);
  return Number.isFinite(cost) ? cost : 0;
}

/** Product Sales summary rows from account-screen v3 sales.products (BE authoritative). */
function mapAccountScreenSalesProducts(root, payload) {
  const products = payload?.sales?.products ?? root?.sales?.products;
  if (!Array.isArray(products)) return [];
  return products
    .map((p) => {
      const productUid = String(p.product_uid ?? p.bs_uid ?? "").trim();
      const nameRaw = p.title ?? p.product_name ?? p.bs_service_name ?? p.bs_service_desc;
      const productName = nameRaw != null && String(nameRaw).trim() !== "" ? String(nameRaw).trim() : null;
      const qtyRaw = p.quantity_sold ?? p.units_sold;
      const qtyParsed = parseInt(qtyRaw, 10);
      const unitsSold = qtyRaw != null && String(qtyRaw).trim() !== "" && Number.isFinite(qtyParsed) ? Math.max(0, qtyParsed) : null;
      const availRaw = p.quantity_available_label ?? p.quantity_available;
      const unitsAvailable = availRaw != null && String(availRaw).trim() !== "" ? String(availRaw).trim() : null;
      const revenue = parseAccountScreenMoneyField(p.revenue ?? p.revenue_total ?? p.merchandise_total ?? p.line_merchandise_total ?? p.money?.merchandise);
      const bountyPaid = parseAccountScreenMoneyField(p.bounty_paid ?? p.total_bounty_paid ?? p.bounty_total);
      return {
        productUid: productUid || null,
        productUidKnown: !!productUid,
        productName,
        productNameKnown: productName != null,
        unitsSold,
        unitsSoldKnown: unitsSold != null,
        unitsAvailable,
        unitsAvailableKnown: unitsAvailable != null,
        revenue,
        revenueKnown: revenue != null,
        bountyPaid,
        bountyPaidKnown: bountyPaid != null,
        sales: [],
      };
    })
    .filter((row) => row.productUidKnown);
}

function formatProductSalesCell(value, known, { money = false } = {}) {
  if (!known || value == null) return { text: ACCOUNT_SCREEN_DISPLAY_NA, missing: true };
  if (money) return { text: `$${Number(value).toFixed(2)}`, missing: false };
  return { text: String(value), missing: false };
}

function findReceiptLineForProductSale(receiptLines, saleRow, productUid) {
  if (!Array.isArray(receiptLines)) return null;
  const tiUid = saleRow?.ti_uid != null ? String(saleRow.ti_uid).trim() : "";
  if (tiUid) {
    const byTiUid = receiptLines.find((line) => String(line?.ti_uid ?? "").trim() === tiUid);
    if (byTiUid) return byTiUid;
  }
  return receiptLines.find((line) => resolveProductUidFromSaleLine(line) === productUid) || null;
}

function getProductSaleAmountCharged(saleRow, receiptLine) {
  const fromReceipt = receiptLine ? resolveSaleLineMerchandiseFromApi(receiptLine) : null;
  if (fromReceipt != null) return fromReceipt;
  const fromSale = resolveSaleLineMerchandiseFromApi(saleRow);
  if (fromSale != null) return fromSale;
  const v3Money = resolveAccountScreenRowMoney(saleRow);
  if (v3Money.totalKnown && v3Money.total != null) return v3Money.total;
  return null;
}

function formatProductSaleReceivedStatus(receiptLine, saleRow) {
  const purchasedQty = receiptLine ? getReceiptLineQty(receiptLine) : getSaleLineQty(saleRow);
  const receivedQty = receiptLine ? getPreviouslyReceivedQty(receiptLine) : Math.max(0, Math.round(parsePrice(saleRow?.ti_received_qty)));
  if (receivedQty >= purchasedQty) return "Yes";
  if (receivedQty > 0) return `${receivedQty}/${purchasedQty}`;
  return "No";
}

function formatProductSaleDeliveryStatus(saleRow, receiptLine) {
  const displayLabel = getRowDisplayLabel(saleRow, "delivered_label");
  if (displayLabel) return displayLabel;
  if (orderNeedsShipping(saleRow) || (receiptLine && orderNeedsShipping(receiptLine))) {
    const progress = getOrderShippingProgress([saleRow, receiptLine].filter(Boolean));
    if (progress === "none" || progress === "unknown") return "Not Shipped";
    if (progress === "partial") return "Partial";
  }
  if (purchaseHasVerifiableRemaining(saleRow)) return "Pending";
  if (receiptLine) {
    const purchasedQty = getReceiptLineQty(receiptLine);
    const receivedQty = getPreviouslyReceivedQty(receiptLine);
    if (receivedQty >= purchasedQty) return "Complete";
  }
  return "Delivered";
}

function formatProductSaleShortDate(saleRow) {
  const date = parseTransactionDateTime(saleRow);
  if (!date) return "—";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** True for return-request / cancel-request uids (not sale transaction 500-…). */
function isReturnRequestUid(value) {
  const s = String(value || "").trim();
  if (!s) return false;
  return s.startsWith("540-") || s.startsWith("return-request-") || s.startsWith("batch:");
}

function resolveListRowOrderUid(row) {
  // Parent purchase uid (500-…): return-request sale link, completed-return original, else self.
  // Never treat trr_uid / pending-row transaction_uid (540-…) as the order/sale id.
  const candidates = [row?.trr_transaction_uid, row?.transaction_original_uid, row?.original_transaction_uid, row?.order_uid, row?.transaction_uid];
  for (const candidate of candidates) {
    const resolved = String(candidate || "").trim();
    if (resolved && !isReturnRequestUid(resolved)) return resolved;
  }
  if (isReturnListRow(row)) {
    console.error("Error: cannot resolve parent sale uid for return row", {
      transaction_uid: row?.transaction_uid,
      trr_uid: row?.trr_uid,
      trr_uids: row?.trr_uids,
      trr_transaction_uid: row?.trr_transaction_uid,
      transaction_original_uid: row?.transaction_original_uid,
      original_transaction_uid: row?.original_transaction_uid,
      order_uid: row?.order_uid,
      transaction_type: row?.transaction_type,
      parent_sale_resolve_error: row?.parent_sale_resolve_error,
    });
  }
  return "—";
}

function resolveSaleOrderUid(saleRow) {
  return resolveListRowOrderUid(saleRow);
}

/** True for reverse-txn returns and pending return request rows (is_pending_return / row_kind). */
function isReturnListRow(row) {
  const kind = String(row?.row_kind || "").toLowerCase();
  if (kind === "return" || kind === "pending_return") return true;
  return Number(row?.is_return) === 1 || row?.is_pending_return === true || Number(row?.is_pending_return) === 1 || String(row?.transaction_type || "").toLowerCase() === "return";
}

/** Open return-request list rows — not ledger yet; must not affect sold counts. */
function isPendingReturnListRow(row) {
  if (String(row?.row_kind || "").toLowerCase() === "pending_return") return true;
  return row?.is_pending_return === true || Number(row?.is_pending_return) === 1;
}

function findSaleRowInPurchaseList(rows, orderUid) {
  if (!orderUid || orderUid === "—" || !Array.isArray(rows)) return null;
  return rows.find((row) => !isReturnListRow(row) && resolveListRowOrderUid(row) === orderUid) || null;
}

/** True for seller sale / sale_line rows (not returns or pending-return stubs). */
function isSellerSaleListRow(row) {
  if (!row || typeof row !== "object") return false;
  if (isReturnListRow(row) || isPendingReturnListRow(row)) return false;
  const kind = String(row.row_kind || "").toLowerCase();
  if (kind === "sale" || kind === "sale_line") return true;
  return String(row.transaction_type || "").toLowerCase() !== "return";
}

/** Stable list-row id — prefer row_uid for sale_line rows. */
function resolveSellerListRowKey(row) {
  if (!row || typeof row !== "object") return "";
  const kind = String(row.row_kind || "").toLowerCase();
  const rowUid = String(row.row_uid || "").trim();
  if (kind === "sale_line" && rowUid) return rowUid;
  if (isReturnListRow(row)) {
    if (rowUid) return rowUid;
    const trrUid = resolveTrrUid(row);
    const tiUid = String(row.ti_uid || row.transaction_item_uid || "").trim();
    if (trrUid && tiUid) return `${trrUid}:${tiUid}`;
    if (trrUid) return trrUid;
  }
  const tiUid = String(row.ti_uid || row.transaction_item_uid || "").trim();
  if (tiUid) return tiUid;
  const txnUid = String(row.transaction_uid || "").trim();
  if (txnUid) return txnUid;
  return resolveListRowOrderUid(row);
}

/** Product Summary money — API line fields only (no unit cost × qty). */
function resolveProductSummaryLineTotal(row) {
  const fromApi = resolveSaleLineMerchandiseFromApi(row);
  if (fromApi != null) return fromApi;
  const v3Money = resolveAccountScreenRowMoney(row);
  if (v3Money.totalKnown && v3Money.total != null) return v3Money.total;
  return null;
}

function resolveProductSummaryLineBounty(row) {
  const lineBounty = parseFloat(row?.line_bounty_paid ?? row?.line_bounty ?? NaN);
  if (Number.isFinite(lineBounty)) return lineBounty;
  const fromRow = parseFloat(row?.bounty_paid ?? row?.order_bounty_paid ?? NaN);
  return Number.isFinite(fromRow) ? fromRow : 0;
}

/** Match return/cancel list rows to one offering/product via ti_uid and/or ti_bs_id. */
function returnRowMatchesProductScope(row, productUid, saleTiUids = null) {
  if (!row || !isReturnListRow(row)) return false;
  const bsId = String(row.ti_bs_id || "").trim();
  if (productUid && bsId && bsId === productUid) return true;
  const tiUid = String(row.ti_uid || row.transaction_item_uid || "").trim();
  if (tiUid && saleTiUids instanceof Set && saleTiUids.size && saleTiUids.has(tiUid)) return true;
  return false;
}

/** Sale sibling for a return row — match line first, then order fallback. */
function findSaleSiblingForReturnRow(returnRow, sellerLines) {
  if (!returnRow || !Array.isArray(sellerLines)) return null;
  const orderUid = resolveListRowOrderUid(returnRow);
  const returnTiUid = String(returnRow.ti_uid || returnRow.transaction_item_uid || "").trim();
  const returnBsId = String(returnRow.ti_bs_id || "").trim();
  let orderFallback = null;
  for (const row of sellerLines) {
    if (isReturnListRow(row)) continue;
    if (resolveListRowOrderUid(row) !== orderUid) continue;
    if (!orderFallback) orderFallback = row;
    if (returnTiUid && String(row.ti_uid || row.transaction_item_uid || "").trim() === returnTiUid) return row;
    if (returnBsId && String(row.ti_bs_id || "").trim() === returnBsId) return row;
  }
  return orderFallback;
}

/**
 * Return-request uid for concurrent pending returns.
 * Prefer explicit trr_uid / trr_uids; only use transaction_uid when it is clearly a 540-… request id
 * (pending Cancel/Return list rows often put trr_uid into transaction_uid).
 */
function resolveTrrUid(row) {
  if (!row || typeof row !== "object") return "";
  const explicit = String(row.trr_uid ?? row.pending_return?.trr_uid ?? "").trim();
  if (explicit && !explicit.startsWith("return-request-") && !explicit.startsWith("batch:")) return explicit;
  const fromList = Array.isArray(row.trr_uids) ? String(row.trr_uids[0] || "").trim() : "";
  if (fromList && !fromList.startsWith("return-request-") && !fromList.startsWith("batch:")) return fromList;
  const fromPendingList = Array.isArray(row.pending_return?.trr_uids) ? String(row.pending_return.trr_uids[0] || "").trim() : "";
  if (fromPendingList && !fromPendingList.startsWith("return-request-") && !fromPendingList.startsWith("batch:")) return fromPendingList;
  const fromTxnUid = String(row.transaction_uid || "").trim();
  if (isReturnRequestUid(fromTxnUid)) return fromTxnUid;
  return "";
}

/** Concurrent pending returns: prefer open_returns[] (v2), then pending_returns[], else singular pending_return. */
function getPendingReturnsList(row) {
  if (!row || typeof row !== "object") return [];
  if (Array.isArray(row.open_returns) && row.open_returns.length) {
    return row.open_returns.filter((p) => p && typeof p === "object");
  }
  if (Array.isArray(row.pending_returns) && row.pending_returns.length) {
    return row.pending_returns.filter((p) => p && typeof p === "object");
  }
  if (row.pending_return && typeof row.pending_return === "object") return [row.pending_return];
  return [];
}

/** Collect unique trr_uid values from rows / arrays / scalar ids (skip synthetic batch keys). */
function normalizeTrrUidList(...sources) {
  const out = [];
  const seen = new Set();
  const push = (id) => {
    const s = String(id || "").trim();
    if (!s || s.startsWith("return-request-") || s.startsWith("batch:")) return;
    if (seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  const walk = (src) => {
    if (src == null) return;
    if (Array.isArray(src)) {
      src.forEach(walk);
      return;
    }
    if (typeof src === "object") {
      push(src.trr_uid);
      push(src.trrUid);
      if (Array.isArray(src.trr_uids)) src.trr_uids.forEach(push);
      if (Array.isArray(src.trrUids)) src.trrUids.forEach(push);
      if (src.pending_return) walk(src.pending_return);
      return;
    }
    push(src);
  };
  sources.forEach(walk);
  return out;
}

function pendingMatchesTrrScope(pending, trrUidSet) {
  if (!pending || !trrUidSet?.size) return false;
  return normalizeTrrUidList(pending).some((id) => trrUidSet.has(id));
}

function completedReturnMatchesScope(ret, trrUidSet, returnTxnUid = "") {
  if (!ret || typeof ret !== "object") return false;
  const txn = String(ret.transaction_uid || "").trim();
  const wantTxn = String(returnTxnUid || "").trim();
  if (wantTxn && txn && txn === wantTxn) return true;
  if (!trrUidSet?.size) return false;
  return normalizeTrrUidList(ret, ret.linked_trr_uid, ret.return_request_uid, ret.request_uid).some((id) => trrUidSet.has(id));
}

/** Merge concurrent pending entries that belong to one list-row batch into one estimate/note/items object. */
function mergePendingReturnEstimates(pendings) {
  const list = (Array.isArray(pendings) ? pendings : []).filter((p) => p && typeof p === "object");
  if (!list.length) return null;
  if (list.length === 1) return list[0];

  let subtotal = 0;
  let taxes = 0;
  let shipping = 0;
  let fees = 0;
  let totalCredit = 0;
  let bounty = 0;
  const notes = [];
  const items = [];
  const trrUids = normalizeTrrUidList(list);
  for (const pending of list) {
    const est = pending.estimated_refund || {};
    subtotal += Math.abs(parseOrderMoneyField(est.subtotal) || 0);
    taxes += Math.abs(parseOrderMoneyField(est.taxes ?? est.transaction_taxes) || 0);
    shipping += Math.abs(parseOrderMoneyField(est.shipping_refund ?? est.returned_shipping ?? est.shipping) || 0);
    fees += Math.abs(parseOrderMoneyField(est.fees_allocated ?? est.fees) || 0);
    totalCredit += Math.abs(parseOrderMoneyField(est.total_customer_credit ?? est.total) || 0);
    bounty += Math.abs(parseOrderMoneyField(pending.bounty_to_reclaim) || 0);
    const note = String(pending.note || "").trim();
    if (note && !notes.includes(note)) notes.push(note);
    if (Array.isArray(pending.items)) items.push(...pending.items);
  }
  const computedTotal = Math.round((subtotal + taxes + shipping) * 100) / 100;
  return {
    ...list[0],
    trr_uid: trrUids[0] || list[0].trr_uid,
    trr_uids: trrUids,
    items,
    note: notes.join("\n") || list[0].note,
    bounty_to_reclaim: bounty || list[0].bounty_to_reclaim,
    estimated_refund: {
      ...(list[0].estimated_refund || {}),
      subtotal: subtotal || list[0].estimated_refund?.subtotal,
      taxes: taxes || list[0].estimated_refund?.taxes,
      shipping_refund: shipping || list[0].estimated_refund?.shipping_refund || list[0].estimated_refund?.shipping,
      fees_allocated: fees || list[0].estimated_refund?.fees_allocated,
      total_customer_credit: computedTotal || totalCredit || list[0].estimated_refund?.total_customer_credit,
      total: computedTotal || totalCredit || list[0].estimated_refund?.total,
    },
  };
}

/**
 * Scope order-detail return payload to the clicked return request / reverse txn.
 * Without scope keys, returns empty matched sets (caller may fall back to order-wide).
 */
function resolveScopedReturnDetail(orderDetail, { trrUids = [], trrUid = null, returnTxnUid = null } = {}) {
  const scopedTrrUids = normalizeTrrUidList(trrUids, trrUid);
  const trrUidSet = new Set(scopedTrrUids);
  const wantReturnTxn = String(returnTxnUid || "").trim();
  const hasScope = trrUidSet.size > 0 || !!wantReturnTxn;
  if (!hasScope) {
    return { hasScope: false, trrUids: [], trrUidSet, matchedPendings: [], matchedReturns: [], scopedPending: null };
  }

  const sale = orderDetail?.sale || null;
  const pendingCandidates = [];
  const seenPending = new Set();
  for (const pending of [...getPendingReturnsList(orderDetail), ...getPendingReturnsList(sale)]) {
    if (!pendingMatchesTrrScope(pending, trrUidSet)) continue;
    const key = String(pending.trr_uid || normalizeTrrUidList(pending).join(",") || JSON.stringify(pending.items || [])).trim();
    if (seenPending.has(key)) continue;
    seenPending.add(key);
    pendingCandidates.push(pending);
  }

  const allReturns = Array.isArray(orderDetail?.returns) ? orderDetail.returns : [];
  const matchedReturns = allReturns.filter((ret) => completedReturnMatchesScope(ret, trrUidSet, wantReturnTxn));

  return {
    hasScope: true,
    trrUids: scopedTrrUids,
    trrUidSet,
    matchedPendings: pendingCandidates,
    matchedReturns,
    scopedPending: mergePendingReturnEstimates(pendingCandidates),
  };
}

/** Scope Return Details to the product on a combined account-screen return list row. */
function resolveReturnListRowProductScope(sourceRow) {
  if (!sourceRow || typeof sourceRow !== "object") return null;
  const tiUid = String(sourceRow.ti_uid || sourceRow.transaction_item_uid || "").trim();
  return tiUid ? { tiUid, returnKind: null, rowUid: null } : null;
}

/** Highlight the order-detail line that matches the seller list row the user clicked. */
function orderDetailLineMatchesListRow(line, listRow) {
  if (!line || !listRow || typeof listRow !== "object") return false;
  const lineTi = String(line.ti_uid || line.transaction_item_uid || "").trim();
  const rowTi = String(listRow.ti_uid || listRow.transaction_item_uid || "").trim();
  if (lineTi && rowTi && lineTi === rowTi) return true;
  const lineBs = String(line.ti_bs_id || line.bs_uid || "").trim();
  const rowBs = String(listRow.ti_bs_id || listRow.bs_uid || "").trim();
  return !!(lineBs && rowBs && lineBs === rowBs);
}

function returnDetailLineMatchesScope(line, lineScope) {
  if (!lineScope || typeof lineScope !== "object") return true;
  if (!lineScope.tiUid && !lineScope.rowUid && !lineScope.returnKind) return true;

  if (lineScope.rowUid) {
    const lineRowUid = String(line.row_uid || line.trr_line_uid || line.return_line_uid || "").trim();
    if (lineRowUid && lineRowUid !== lineScope.rowUid) return false;
  }

  if (lineScope.tiUid) {
    const lineTi = String(line.ti_uid || line.transaction_item_uid || line.parent_ti_uid || "").trim();
    if (lineTi && lineTi !== lineScope.tiUid) return false;
  }

  if (lineScope.returnKind) {
    const kind = line.return_kind === "cancel" ? "cancel" : line.return_kind === "return" ? "return" : null;
    if (kind && kind !== lineScope.returnKind) return false;
    if (!kind) {
      const shipped = Math.max(0, parseInt(line.return_shipped_qty ?? line.ti_return_shipped_qty, 10) || 0);
      const cancel = Math.max(0, parseInt(line.cancel_unshipped_qty ?? line.ti_cancel_unshipped_qty, 10) || 0);
      if (lineScope.returnKind === "return" && !(shipped > 0 && cancel === 0)) return false;
      if (lineScope.returnKind === "cancel" && !(cancel > 0 && shipped === 0)) return false;
    }
  }

  return true;
}

function filterReturnDetailLinesByScope(lines, lineScope) {
  if (!lineScope || !Array.isArray(lines)) return lines || [];
  return lines.filter((line) => returnDetailLineMatchesScope(line, lineScope));
}

/** Flatten return-line stubs across concurrent pending returns. */
function collectItemsFromPendingReturns(row) {
  const items = [];
  for (const pending of getPendingReturnsList(row)) {
    if (Array.isArray(pending?.items) && pending.items.length) items.push(...pending.items);
  }
  if (!items.length && Array.isArray(row?.transaction_return_items)) {
    items.push(...row.transaction_return_items);
  }
  return items;
}

function resolvePendingReturnEntryMoney(pending) {
  if (!pending || typeof pending !== "object") return { total: 0, bountyPaid: 0 };
  const est = pending.estimated_refund || {};
  const subtotal = Math.abs(parseOrderMoneyField(est.subtotal) || 0);
  const taxes = Math.abs(parseOrderMoneyField(est.taxes ?? est.transaction_taxes) || 0);
  const shipping = Math.abs(parseOrderMoneyField(est.shipping_refund ?? est.returned_shipping ?? est.shipping) || 0);
  const fromComponents = Math.round((subtotal + taxes + shipping) * 100) / 100;
  const credit = parseFloat(est.total_customer_credit ?? est.total ?? pending.estimated_total ?? pending.total_customer_credit ?? pending.total ?? NaN);
  let total = 0;
  if (fromComponents > 0.01) {
    total = -fromComponents;
  } else if (Number.isFinite(credit) && credit !== 0) {
    total = -Math.abs(credit);
  }
  const bounty = parseFloat(pending.bounty_to_reclaim ?? NaN);
  return {
    total,
    bountyPaid: Number.isFinite(bounty) && bounty !== 0 ? -Math.abs(bounty) : 0,
  };
}

/**
 * Seller confirm note selects which Stripe account (IO-Payments business_code) to refund on.
 * Test codes (ECTEST / PMTEST) must match the account used at purchase; anything else → EC / PM live.
 */
function resolveRefundBusinessCode(sellerNote) {
  const n = String(sellerNote || "")
    .trim()
    .toUpperCase();
  if (n === "ECTEST" || n === "PMTEST") return n;
  if (n === "EC" || n === "PM") return n;
  // Default live checkout uses EC; dev builds use ECTEST (see defaultStripeBusinessCode).
  return "EC";
}

function saleHadGiftCardTender(sale) {
  if (!sale || typeof sale !== "object") return false;
  const amount = Math.abs(Number(sale.transaction_gift_card_amount ?? sale.gift_card_amount) || 0);
  if (amount > 0.005) return true;
  return resolveGiftCardsApplied(sale).length > 0;
}

function saleHadWalletTender(sale) {
  if (!sale || typeof sale !== "object") return false;
  return Math.abs(Number(sale.transaction_wallet_amount ?? sale.wallet_amount) || 0) > 0.005;
}

/**
 * Split a return credit across gift card / wallet / Stripe from BE estimated_refund only.
 * FE never invents ratios across tenders. When the sale used GC or wallet and BE omits
 * the split, returns zeros with splitIncomplete=true so confirm can abort.
 */
function splitReturnRefundByPaymentMethod(sale, refundGrand, estimatedRefund = null) {
  const totalCredit = Math.max(0, Math.abs(Number(refundGrand) || 0));
  const est = estimatedRefund && typeof estimatedRefund === "object" ? estimatedRefund : null;
  const giftCardsRefunded = resolveGiftCardsRefunded(est, sale);
  const giftFromEst = est ? receiptMoneyNullable(est.gift_card_refund ?? est.transaction_gift_card_refund ?? est.total_gift_card_refund) : null;
  const giftCardRefund =
    giftFromEst != null ? Math.round(Math.abs(giftFromEst) * 100) / 100 : giftCardsRefunded.length ? Math.round(giftCardsRefunded.reduce((sum, g) => sum + g.amount, 0) * 100) / 100 : 0;

  const hasGiftSplit = giftFromEst != null || giftCardsRefunded.length > 0;
  const hasWalletSplit = est?.wallet_refund != null;
  const hasStripeSplit = est?.stripe_refund != null;
  const hasBeSplit = !!(est && (hasGiftSplit || hasWalletSplit || hasStripeSplit));
  const usedGift = saleHadGiftCardTender(sale);
  const usedWallet = saleHadWalletTender(sale);
  const usedNonCard = usedGift || usedWallet;

  const emptyIncomplete = {
    giftCardRefund: 0,
    giftCardsRefunded: [],
    walletRefund: 0,
    stripeRefund: 0,
    hasBeSplit: false,
    splitIncomplete: true,
  };

  if (hasBeSplit) {
    // Mixed tenders require explicit BE fields for every tender that was used (incl. stripe_refund: 0).
    if (usedGift && !hasGiftSplit) return { ...emptyIncomplete, hasBeSplit: true };
    if (usedWallet && !hasWalletSplit) return { ...emptyIncomplete, hasBeSplit: true };
    if (usedNonCard && !hasStripeSplit) return { ...emptyIncomplete, hasBeSplit: true };

    const walletRefund = hasWalletSplit ? Math.round(Math.abs(Number(est.wallet_refund) || 0) * 100) / 100 : 0;
    let stripeRefund = 0;
    if (hasStripeSplit) {
      stripeRefund = Math.round(Math.abs(Number(est.stripe_refund) || 0) * 100) / 100;
    } else if (!usedNonCard) {
      // Card-only: safe to derive residual after wallet/GC (both typically 0).
      stripeRefund = Math.round(Math.max(0, totalCredit - walletRefund - giftCardRefund) * 100) / 100;
    }

    return {
      giftCardRefund,
      giftCardsRefunded,
      walletRefund,
      stripeRefund,
      hasBeSplit: true,
      splitIncomplete: false,
    };
  }

  // No BE tender split. Mixed GC/wallet sales must not invent a full card refund.
  if (usedNonCard && totalCredit > 0) {
    return emptyIncomplete;
  }
  return {
    giftCardRefund: 0,
    giftCardsRefunded: [],
    walletRefund: 0,
    stripeRefund: Math.round(totalCredit * 100) / 100,
    hasBeSplit: false,
    splitIncomplete: false,
  };
}

/**
 * POST createRefund on IO-Payments — same shape as createPaymentIntent, plus payment_intent.
 * Caller is responsible for using the same business_code family as the original charge.
 */
async function createStripeRefund({ customerUid, businessCode, paymentIntent, refundAmount, tax = 0, metadata = null }) {
  const total = Number(refundAmount);
  if (!customerUid) throw new Error("customer_uid is required for refund");
  if (!paymentIntent) throw new Error("payment_intent is required for refund");
  if (!Number.isFinite(total) || total <= 0) throw new Error("Invalid refund amount");

  const requestBody = {
    customer_uid: customerUid,
    business_code: businessCode || "EC",
    payment_intent: String(paymentIntent).split("_secret_")[0],
    payment_summary: {
      tax: parseFloat(Number(tax || 0).toFixed(2)),
      total: Number(total).toFixed(2),
    },
  };
  if (metadata && typeof metadata === "object") {
    requestBody.metadata = metadata;
  }

  console.log("============================================");
  console.log("ENDPOINT: CREATE_REFUND");
  console.log("URL:", CREATE_REFUND_ENDPOINT);
  console.log("METHOD: POST");
  console.log("REQUEST BODY:", JSON.stringify(requestBody, null, 2));
  console.log("============================================");

  const response = await fetch(CREATE_REFUND_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requestBody),
  });

  console.log("RESPONSE STATUS:", response.status);
  console.log("RESPONSE OK:", response.ok);

  let data = null;
  try {
    data = await response.json();
  } catch (_) {
    data = null;
  }
  console.log("RESPONSE BODY:", JSON.stringify(data, null, 2));

  if (!response.ok) {
    const message = (data && typeof data === "object" && (data.error || data.message)) || `Refund request failed (HTTP ${response.status})`;
    return {
      ok: false,
      skipped: false,
      refund_id: null,
      message: String(message),
      stripe_response: data,
      http_status: response.status,
    };
  }

  const refundId = (typeof data === "string" && data.startsWith("re_") ? data : null) || data?.id || data?.refund_id || data?.refund?.id || null;

  return {
    ok: true,
    skipped: false,
    refund_id: refundId,
    message: data?.message || "Refund created",
    stripe_response: data,
    http_status: response.status,
  };
}

/**
 * Read return/refund fields from API rows — no lifecycle remapping or inferred transitions.
 * Only fills missing return_status/refund_status from display_status when those fields are absent.
 */
function extractReturnRefundState(source = {}, override = {}) {
  const pick = (...vals) => {
    for (const v of vals) {
      if (v == null || v === "") continue;
      return String(v).trim().toLowerCase();
    }
    return "";
  };

  let returnStatus = pick(override.return_status, override.returnStatus, source.return_status, source.transaction_return_status);
  let refundStatus = pick(override.refund_status, override.refundStatus, source.refund_status, source.transaction_refund_status);
  let displayStatus = String(override.display_status ?? source.display_status ?? "").trim();

  if (returnStatus === "canceled") returnStatus = "cancelled";
  if (refundStatus === "declined") refundStatus = "rejected";
  if (refundStatus === "accepted") refundStatus = "refunded";
  if (refundStatus === "stripe_failed") refundStatus = "stripe_fail";

  const returnDisplayMatch = displayStatus.match(/^(returning|returned|cancell?ed)\s*[-–]\s*(pending|refunded|rejected|stripe\s*fail|stripe_fail|stripe_failed|cc\s*issue)$/i);
  if (returnDisplayMatch) {
    if (!returnStatus) {
      const word = returnDisplayMatch[1].toLowerCase();
      returnStatus = word.startsWith("cancel") ? "cancelled" : word;
    }
    if (!refundStatus) {
      const received = returnDisplayMatch[2].toLowerCase().replace(/\s+/g, "_");
      refundStatus = received === "stripe_fail" || received === "stripe_failed" || received === "cc_issue" ? "stripe_fail" : received;
    }
  }

  const isKnownReturnStatus = returnStatus === "returning" || returnStatus === "returned" || returnStatus === "cancelled";
  const isKnownRefundStatus = refundStatus === "pending" || refundStatus === "refunded" || refundStatus === "rejected" || refundStatus === "stripe_fail";
  const returnRequested =
    override.returnRequested === true ||
    override.returnRequested === 1 ||
    Number(source.transaction_return_requested) === 1 ||
    isReturnListRow(source) ||
    !!returnDisplayMatch ||
    isKnownReturnStatus ||
    (isKnownRefundStatus && isKnownReturnStatus);

  if (!returnRequested && ["accepted", "declined", "resolved", "completed", "rejected"].includes(returnStatus)) {
    returnStatus = "";
  }

  const isCancelBeforeShip =
    override.is_cancel_before_ship === true ||
    override.cancel_unshipped === true ||
    override.cancel_unshipped === 1 ||
    source.is_cancel_before_ship === true ||
    Number(source.is_cancel_before_ship) === 1 ||
    source.pre_ship_cancel === true ||
    Number(source.pre_ship_cancel) === 1 ||
    source.cancel_unshipped === true ||
    Number(source.cancel_unshipped) === 1;

  return {
    return_status: returnStatus,
    refund_status: refundStatus,
    display_status: displayStatus,
    active: returnRequested && (!!returnStatus || !!refundStatus || !!displayStatus),
    is_cancel_before_ship: isCancelBeforeShip,
  };
}

/**
 * Delivered / Received chips for returns.
 * Canonical:
 *   Returning - Pending
 *   Returned  - Pending
 *   Returned  - Refunded
 *   Returned  - CC Issue     (confirm ok, Stripe refund failed/skipped)
 *   Returning - Rejected     (seller rejects before receiving)
 *   Cancelled - Pending|Refunded|CC Issue  (pre-shipment cancel; no physical return)
 */
function resolveReturnLogisticsLabels(row, override = {}) {
  if (!row || typeof row !== "object") return null;

  const displayDelivered = getRowDisplayLabel(row, "delivered_label");
  const displayReceived = getRowDisplayLabel(row, "received_label");
  const state = extractReturnRefundState(row, override);
  const hasReturnSignal =
    state.active ||
    isReturnListRow(row) ||
    Number(row.transaction_return_requested) === 1 ||
    !!displayDelivered ||
    !!displayReceived ||
    !!state.return_status ||
    !!state.refund_status ||
    !!state.display_status;

  if (!hasReturnSignal) return null;

  const displayStatus = state.display_status || "";

  return {
    delivered: displayDelivered || "",
    received: displayReceived || "",
    return_status: state.return_status || "",
    refund_status: state.refund_status || "",
    display_status: displayStatus,
    is_cancel_before_ship: state.is_cancel_before_ship,
    status_banner: resolveRowStatusBanner(row),
  };
}

/** Sale-level evidence that inventory already shipped and/or was buyer-verified. */
function saleHasLeftSellerEvidence(sale) {
  if (!sale || typeof sale !== "object" || isReturnListRow(sale)) return false;
  if (isTruthyShippingFlag(sale.all_items_shipped)) return true;
  const shippedCount = parseInt(sale.shipped_item_count ?? sale.shipped_count ?? sale.items_shipped, 10);
  if (Number.isFinite(shippedCount) && shippedCount > 0) return true;
  const receivedUnits = parseInt(sale.received_units ?? sale.received_units_total ?? sale.received_item_count ?? sale.delivered_item_count ?? sale.ti_received_qty, 10);
  if (Number.isFinite(receivedUnits) && receivedUnits > 0) return true;
  const saleFs = String(sale.fulfillment_status || sale.shipping_status || sale.order_fulfillment_status || sale.transaction_fulfillment_status || "")
    .trim()
    .toLowerCase();
  if (SHIPPED_FULFILLMENT_STATUSES.has(saleFs) || saleFs === "complete" || saleFs === "partial" || saleFs === "partially_shipped" || saleFs === "received" || saleFs === "paid") {
    return true;
  }
  const saleLines = Array.isArray(sale.lines) ? sale.lines : Array.isArray(sale.items) ? sale.items : null;
  if (saleLines && saleLines.some((line) => lineHasLeftSeller(line))) return true;
  return false;
}

/** True when a line has already shipped and/or been buyer-verified (not eligible for pre-ship cancel). */
function lineHasLeftSeller(line) {
  if (!line || typeof line !== "object") return false;
  if (getLineShippedQty(line) > 0) return true;
  if (getPreviouslyReceivedQty(line) > 0) return true;
  const status = getLineFulfillmentStatus(line);
  return SHIPPED_FULFILLMENT_STATUSES.has(status) || status === "complete" || status === "partial" || status === "partially_shipped" || status === "received" || status === "paid";
}

/** True when backend marks this row as a pre-shipment cancel (no FE inference from sale sibling). */
function isPreShipCancelReturn(row) {
  if (!row || typeof row !== "object") return false;
  if (row.is_cancel_before_ship === true || Number(row.is_cancel_before_ship) === 1) return true;
  if (row.cancel_unshipped === true || Number(row.cancel_unshipped) === 1) return true;
  if (row.pre_ship_cancel === true || Number(row.pre_ship_cancel) === 1) return true;
  if (row.cancel_only === true || Number(row.cancel_only) === 1) return true;
  const status = String(row.return_status || row.transaction_return_status || "")
    .trim()
    .toLowerCase();
  if (status === "cancelled" || status === "canceled") return true;
  const displayDelivered = getRowDisplayLabel(row, "delivered_label");
  if (displayDelivered === "Cancelled" || displayDelivered === "Cancelling") return true;
  const displayStatus = String(row.display_status || "");
  if (/^cancell?(?:ed|ing)\s*[-–]/i.test(displayStatus)) return true;
  return false;
}

/**
 * Given order-detail sale lines + return lines, true when every returned unit
 * maps to an original sale line that still has shipped_qty === 0.
 */
function areScopedReturnItemsUnshipped(orderDetail, returnLines) {
  const saleLines = Array.isArray(orderDetail?.sale?.lines) ? orderDetail.sale.lines : [];
  const lines = Array.isArray(returnLines) ? returnLines : [];
  if (!saleLines.length || !lines.length) return false;
  let matched = 0;
  for (const retLine of lines) {
    const originalTi = String(retLine?.ti_original_ti_uid || retLine?.transaction_item_uid || retLine?.ti_uid || "").trim();
    if (!originalTi) continue;
    const saleLine = saleLines.find((line) => String(line?.ti_uid || line?.transaction_item_uid || "").trim() === originalTi);
    if (!saleLine) continue;
    matched += 1;
    if (lineHasLeftSeller(saleLine)) return false;
  }
  return matched > 0;
}

/** Ship / pickup / virtual from checkout snapshot (ti_fulfillment_method). */
function getLineFulfillmentMethod(line) {
  return String(line?.ti_fulfillment_method || line?.fulfillment_method || "")
    .trim()
    .toLowerCase();
}

/** True when the line was purchased for ship fulfillment (not pickup/virtual). */
function lineWasPurchasedForShipping(line) {
  if (!line || typeof line !== "object") return false;
  const method = getLineFulfillmentMethod(line);
  if (method === "pickup" || method === "virtual") return false;
  if (method === "ship") return true;
  if (NOT_REQUIRED_FULFILLMENT_STATUSES.has(getLineFulfillmentStatus(line))) return false;
  return lineRequiresShipping(line);
}

/**
 * True when return lines include units that were purchased for shipping
 * and have not left the seller yet (pre-ship cancel, not pickup/virtual).
 */
function returnIncludesUnshippedShippableUnits(orderDetail, returnLines) {
  const saleLines = Array.isArray(orderDetail?.sale?.lines) ? orderDetail.sale.lines : [];
  const lines = Array.isArray(returnLines) ? returnLines : [];
  if (!lines.length) return false;

  for (const retLine of lines) {
    const originalTi = String(retLine?.ti_original_ti_uid || retLine?.transaction_item_uid || retLine?.ti_uid || "").trim();
    const saleLine = (originalTi && saleLines.find((line) => String(line?.ti_uid || line?.transaction_item_uid || "").trim() === originalTi)) || retLine;
    if (!lineWasPurchasedForShipping(saleLine)) continue;
    if (lineHasLeftSeller(saleLine)) continue;
    return true;
  }
  return false;
}

function getReturnLogisticsForRow(row) {
  return resolveReturnLogisticsLabels(row || {});
}

function buildBountyPaidByOrderUid(bountyLines) {
  const map = {};
  for (const row of bountyLines || []) {
    const orderUid = resolveListRowOrderUid(row);
    if (orderUid === "—" || isReturnListRow(row)) continue;
    map[orderUid] = (map[orderUid] || 0) + (parseFloat(row.bounty_paid ?? 0) || 0);
  }
  return map;
}

function buildBountyPaidByTransactionUid(bountyLines) {
  const map = {};
  for (const row of bountyLines || []) {
    const txnUid = String(row?.transaction_uid ?? "").trim();
    if (!txnUid) continue;
    map[txnUid] = (map[txnUid] || 0) + (parseFloat(row.bounty_paid ?? 0) || 0);
  }
  return map;
}

function resolveListRowBountyPaid(row, bountyLines, bountyByOrderUid, bountyByTransactionUid) {
  const isReturn = isReturnListRow(row);
  const listTxnUid = String(row?.transaction_uid ?? "").trim();
  const fromRow = parseFloat(row?.bounty_paid);
  // Return rows must never inherit the parent sale's order-level bounty.
  if (isReturn) {
    const reclaim = parseFloat(row?.pending_return?.bounty_to_reclaim ?? row?.bounty_to_reclaim ?? NaN);
    if (Number.isFinite(reclaim) && reclaim !== 0) return -Math.abs(reclaim);
    if (Number.isFinite(fromRow) && fromRow !== 0) return fromRow;
    const returnedBounty = parseFloat(row?.returned_bounty ?? row?.return_bounty_paid ?? row?.pending_return?.bounty_paid ?? row?.pending_return?.bounty ?? row?.transaction_bounty ?? NaN);
    if (Number.isFinite(returnedBounty) && returnedBounty !== 0) return -Math.abs(returnedBounty);
    if (listTxnUid && bountyByTransactionUid?.[listTxnUid] != null) {
      const mapped = bountyByTransactionUid[listTxnUid];
      if (Number.isFinite(mapped) && mapped !== 0) return mapped > 0 ? -Math.abs(mapped) : mapped;
    }
    return 0;
  }
  // Order bounty paid by the business — prefer dedicated order-level field.
  const orderBounty = parseFloat(row?.order_bounty_paid);
  if (Number.isFinite(orderBounty)) return orderBounty;
  if (Number.isFinite(fromRow)) return fromRow;
  return 0;
}

/** Order Total / Bounty columns for Business ORDERS (seller_transactions row). */
function resolveSellerOrderTableBounty(row) {
  const orderBounty = parseFloat(row?.order_bounty_paid);
  if (Number.isFinite(orderBounty)) return orderBounty;
  const fromRow = parseFloat(row?.bounty_paid);
  return Number.isFinite(fromRow) ? fromRow : 0;
}

/** Seller bounty pool paid on the original sale (order detail or seller_transactions row). */
function resolveSaleOrderBountyPaid(sale) {
  if (!sale || typeof sale !== "object") return 0;
  const n = parseFloat(sale.order_bounty_paid ?? sale.bounty_paid ?? sale.bounty_amount ?? sale.transaction_bounty ?? NaN);
  return Number.isFinite(n) && n !== 0 ? Math.abs(n) : 0;
}

/** First finite money field on a wallet-ledger row (or nested line). */
function parseWalletLedgerEntryMoney(source, keys) {
  if (!source || typeof source !== "object") return null;
  for (const key of keys) {
    const n = parseFloat(source[key]);
    if (Number.isFinite(n)) return Math.round(n * 100) / 100;
  }
  return null;
}

/** Bounty pool on a wallet-ledger sale-proceeds row (authoritative when order API omits bounty). */
function resolveWalletLedgerEntryBountyAbs(entry) {
  const n = parseWalletLedgerEntryMoney(entry, ["bounty_amount", "bounty_paid"]);
  return n != null && n !== 0 ? Math.abs(n) : 0;
}

function resolveWalletLedgerEntryMerchandiseAmount(entry) {
  return parseWalletLedgerEntryMoney(entry, ["merchandise_amount"]);
}

function resolveWalletLedgerEntryTaxAmount(entry) {
  return parseWalletLedgerEntryMoney(entry, ["sales_tax_amount"]);
}

function resolveWalletLedgerEntryShippingAmount(entry) {
  return parseWalletLedgerEntryMoney(entry, ["shipping_amount"]);
}

function mapWalletLedgerEntryLinesToMerchandiseRows(entry, sale, statusNote = "") {
  const ledgerLines = Array.isArray(entry?.lines) ? entry.lines : [];
  if (!ledgerLines.length) return null;
  const saleLines = Array.isArray(sale?.lines) ? sale.lines : [];
  const saleByUid = {};
  for (const line of saleLines) {
    const uid = String(line?.ti_uid || line?.transaction_item_uid || "").trim();
    if (uid) saleByUid[uid] = line;
  }
  return ledgerLines.map((line, index) => {
    const uid = String(line?.ti_uid || line?.transaction_item_uid || "").trim();
    const saleLine = uid ? saleByUid[uid] : null;
    const qty = Math.max(0, parseInt(line?.qty ?? line?.ti_bs_qty ?? line?.quantity, 10) || 0);
    const totalAbs = Math.abs(parseWalletLedgerEntryMoney(line, ["merchandise_amount", "line_total", "amount"]) ?? 0);
    const unitFromLine = Math.abs(parseFloat(line?.ti_bs_cost ?? line?.unit_cost) || 0);
    const safeQty = qty > 0 ? qty : 0;
    const unitCost = safeQty > 0 && totalAbs > 0 ? Math.round((totalAbs / safeQty) * 100) / 100 : unitFromLine;
    const total = totalAbs;
    return {
      key: uid || `ledger-line-${index}`,
      description: line?.item_name || saleLine?.item_name || saleLine?.bs_service_name || saleLine?.bs_service_desc || "Item",
      qty: safeQty,
      unitCost,
      total,
      statusNote: index === 0 ? statusNote : "",
    };
  });
}

/** Merchandise table rows from wallet ledger entry only (no order-sale fallback). */
function resolveWalletLedgerMerchandiseRows(entry, sale, statusNote = "") {
  const fromLedgerLines = mapWalletLedgerEntryLinesToMerchandiseRows(entry, sale, statusNote);
  if (fromLedgerLines?.length) return fromLedgerLines;

  const ledgerMerch = resolveWalletLedgerEntryMerchandiseAmount(entry);
  if (ledgerMerch != null) {
    return [{ key: "ledger-merchandise", description: "Merchandise", qty: "", unitCost: "", total: Math.abs(ledgerMerch), statusNote }];
  }
  return [];
}

/** Order-level bounty from wallet ledger sale_proceeds entries for one transaction. */
function resolveBountyPaidFromWalletLedgerEntries(entries, transactionUid) {
  const txnUid = String(transactionUid || "").trim();
  if (!txnUid || !Array.isArray(entries)) return 0;
  for (const entry of entries) {
    if (!isWalletLedgerSaleProceedsEntry(entry)) continue;
    if (String(entry.transaction_uid || "").trim() !== txnUid) continue;
    const bounty = resolveWalletLedgerEntryBountyAbs(entry);
    if (bounty > 0) return bounty;
  }
  return 0;
}

/** Sum per-line bounty pool from order/receipt lines (bs_bounty × qty, line_bounty_paid, etc.). */
function sumBountyFromSaleLines(saleLines) {
  if (!Array.isArray(saleLines) || !saleLines.length) return 0;
  return saleLines.reduce((sum, line) => {
    const lineBountyPaid = parseFloat(line?.line_bounty_paid ?? NaN);
    if (Number.isFinite(lineBountyPaid) && lineBountyPaid !== 0) return sum + Math.abs(lineBountyPaid);
    const qty = Math.max(1, parseInt(line?.ti_bs_qty, 10) || 1);
    const display = resolveReceiptLineBountyDisplay(line, null);
    const pool = Number(display?.lineBounty);
    if (Number.isFinite(pool) && pool > 0) return sum + pool;
    const paid = parseFloat(line?.bounty_paid ?? line?.ti_bounty ?? line?.order_bounty_paid ?? NaN);
    if (Number.isFinite(paid) && paid !== 0) return sum + Math.abs(paid);
    return sum;
  }, 0);
}

/** Order-level bounty_paid on seller_transactions rows for one sale transaction. */
function sumOrderBountyFromSellerTransactionRows(rows, transactionUid) {
  const txnUid = String(transactionUid || "").trim();
  if (!txnUid || !Array.isArray(rows)) return 0;
  for (const row of rows) {
    if (String(row?.transaction_uid || "").trim() !== txnUid) continue;
    const orderBounty = parseFloat(row?.order_bounty_paid ?? NaN);
    if (Number.isFinite(orderBounty) && orderBounty !== 0) return Math.abs(orderBounty);
  }
  return rows.reduce((sum, row) => {
    if (String(row?.transaction_uid || "").trim() !== txnUid) return sum;
    return sum + Math.abs(parseFloat(row?.bounty_paid) || 0);
  }, 0);
}

/** Resolve seller order bounty for Order Details — sale, bounty rows, list fallbacks, line fields. */
function resolveOrderDetailSaleBountyPaid(sale, bountyRows, transactionUid, { bountyPaidFallback = 0, orderDetail = null, sellerTransactionRows = [], walletLedgerEntries = [] } = {}) {
  const fromSale = resolveSaleOrderBountyPaid(sale);
  if (fromSale > 0) return fromSale;

  const summary = orderDetail?.summary;
  const fromSummary = parseFloat(summary?.order_bounty_paid ?? summary?.bounty_paid ?? summary?.bounty_amount ?? summary?.transaction_bounty ?? NaN);
  if (Number.isFinite(fromSummary) && fromSummary !== 0) return Math.abs(fromSummary);

  const fromRows = sumBountyPaidForTransaction(bountyRows, transactionUid);
  if (fromRows > 0) return fromRows;

  const fromSellerRows = sumOrderBountyFromSellerTransactionRows(sellerTransactionRows, transactionUid);
  if (fromSellerRows > 0) return fromSellerRows;

  const fromLedger = resolveBountyPaidFromWalletLedgerEntries(walletLedgerEntries, transactionUid);
  if (fromLedger > 0) return fromLedger;

  const fallback = Math.abs(Number(bountyPaidFallback) || 0);
  if (fallback > 0) return fallback;

  const fromLines = sumBountyFromSaleLines(sale?.lines);
  if (fromLines > 0) return fromLines;

  return 0;
}

/** Bounty reversed on a return list row — API bounty_to_reclaim only (no order-pool scaling). */
function resolveReturnBountyFromSaleRow(returnRow, saleRow) {
  if (!returnRow || typeof returnRow !== "object") return 0;
  const reclaim = parseFloat(returnRow?.pending_return?.bounty_to_reclaim ?? returnRow?.bounty_to_reclaim ?? NaN);
  if (Number.isFinite(reclaim) && reclaim !== 0) return -Math.abs(reclaim);
  return 0;
}

/** Sum seller bounty_paid on bounty_results rows for one sale transaction. */
function sumBountyPaidForTransaction(bountyRows, transactionUid) {
  const txnUid = String(transactionUid || "").trim();
  if (!txnUid || !Array.isArray(bountyRows)) return 0;
  return bountyRows.reduce((sum, row) => {
    const rowTxn = String(row?.transaction_uid || row?.ti_transaction_id || "").trim();
    if (rowTxn !== txnUid) return sum;
    return sum + Math.abs(parseFloat(row?.bounty_paid) || 0);
  }, 0);
}

/** Bounty pool for Return Details — sale fields, bounty rows, list-row fallback, pending reclaim. */
function resolveReturnDetailBountyPool(sale, bountyRows, transactionUid, { bountyPaidFallback = 0, sourceReturnRow = null } = {}) {
  const fromSale = resolveSaleOrderBountyPaid(sale);
  if (fromSale > 0) return fromSale;
  const fromRows = sumBountyPaidForTransaction(bountyRows, transactionUid);
  if (fromRows > 0) return fromRows;
  const fromFallback = Math.abs(Number(bountyPaidFallback) || 0);
  if (fromFallback > 0) return fromFallback;
  const fromSource = Math.abs(parseFloat(sourceReturnRow?.order_bounty_paid ?? 0) || 0);
  if (fromSource > 0) return fromSource;
  return 0;
}

/** Bounty rows for return/refund UI — offering sellers on personal account use personal bounty data. */
function resolveAccountBountyRowsForReturn(isSellerView, selectedAccount, bountyData, businessBountyData) {
  const personalRows = bountyData?.data || [];
  const businessRows = businessBountyData?.data || [];
  if (!isSellerView) return personalRows;
  if (selectedAccount && selectedAccount !== "personal") return businessRows;
  return personalRows;
}

/** Order detail line bounty lookup — buyer uses referrer bounty_results; seller merges bounty_results + seller tx lines. */
function resolveOrderDetailBountyRows(isSellerView, selectedAccount, bountyData, businessBountyData, sellerTxData, businessSellerTransactionList, transactionUid) {
  const txnUid = String(transactionUid || "").trim();
  const filterRowsForTxn = (rows) => {
    if (!Array.isArray(rows) || !rows.length) return [];
    if (!txnUid) return rows;
    const scoped = rows.filter((row) => String(row?.transaction_uid || row?.ti_transaction_id || "").trim() === txnUid);
    return scoped.length ? scoped : rows;
  };

  if (!isSellerView) return filterRowsForTxn(bountyData?.data || []);

  const accountBountyRows = selectedAccount && selectedAccount !== "personal" ? businessBountyData?.data || [] : bountyData?.data || [];
  const scopedBounty = filterRowsForTxn(accountBountyRows);

  const sellerLines = Array.isArray(sellerTxData) ? sellerTxData : [];
  const scopedSeller = txnUid ? sellerLines.filter((row) => String(row?.transaction_uid || "").trim() === txnUid) : sellerLines;

  if (scopedBounty.length && scopedSeller.length) {
    const bountyKeys = new Set(scopedBounty.map((row) => String(row?.ti_uid || row?.tb_ti_id || row?.transaction_uid || row?.ti_transaction_id || "").trim()).filter(Boolean));
    const extraSeller = scopedSeller.filter((row) => {
      const key = String(row?.ti_uid || row?.transaction_item_uid || row?.transaction_uid || "").trim();
      return !key || !bountyKeys.has(key);
    });
    return [...scopedBounty, ...extraSeller];
  }
  if (scopedBounty.length) return scopedBounty;
  return scopedSeller.length ? scopedSeller : sellerLines;
}

function resolveOrderDetailBountyPaidFallback(orderRow) {
  const fromTable = parseFloat(orderRow?.bountyPaid);
  if (Number.isFinite(fromTable) && fromTable !== 0) return Math.abs(fromTable);
  const raw = orderRow?.rawRow && typeof orderRow.rawRow === "object" ? orderRow.rawRow : orderRow;
  return resolveSaleOrderBountyPaid(raw);
}

/**
 * Pending (or just-completed) return money from seller_transactions.pending_return(s).
 * Total = estimated customer credit (subtotal + tax + shipping; card fees excluded); Bounty = bounty_to_reclaim.
 * Sums concurrent pending_returns when present.
 */
function resolvePendingReturnTableMoney(row) {
  const list = getPendingReturnsList(row);
  if (list.length) {
    let total = 0;
    let bountyPaid = 0;
    for (const pending of list) {
      const m = resolvePendingReturnEntryMoney(pending);
      total += m.total;
      bountyPaid += m.bountyPaid;
    }
    if (total || bountyPaid) return { total, bountyPaid };
  }
  return { total: 0, bountyPaid: 0 };
}

/**
 * Per-line bounty on order/return detail rows.
 * Buyer Bounty column = pool (line_bounty / bounty_results reconstruction).
 * Your Share = bounty_earned / tb_amount (never shown as Bounty).
 * Seller = bounty paid/reclaim from API.
 */
function resolveReturnLineBountyAmounts(line, _returnQty, bountyRows, transactionUid, saleBountyPaid = 0, _salePurchasedQty = null, { isSellerView = false } = {}) {
  const fromApi = resolveReturnLineBountyFromApi(line, { isSellerView });
  const bountyRow = findBountyResultForReceiptLine(bountyRows, line, transactionUid);
  const receiptDisplay = !isSellerView ? resolveReceiptLineBountyDisplay(line, bountyRow) : null;
  const earnedShare = receiptDisplay?.earned ?? parseAccountScreenLineMoneyField(line, ["bounty_earned", "tb_amount", "your_share"]) ?? 0;
  const percentage = receiptDisplay?.percentage ?? null;

  let poolAbs = null;
  if (!isSellerView) {
    if (fromApi != null) poolAbs = fromApi;
    else if (receiptDisplay?.lineBounty != null) poolAbs = receiptDisplay.lineBounty;
    else if (saleBountyPaid > 0) poolAbs = Math.abs(saleBountyPaid);
  }

  const sellerAbs = isSellerView && fromApi != null ? fromApi : 0;
  const known = isSellerView ? fromApi != null : poolAbs != null;
  return {
    lineBounty: isSellerView ? 0 : known ? Math.abs(poolAbs) : 0,
    bountyPaidReversed: sellerAbs,
    earnedShare: Math.abs(earnedShare || 0),
    bountyKnown: known,
    lineBountyKnown: known,
    bountyPaidKnown: known,
    percentage,
    itemLabel: receiptDisplay?.itemLabel || null,
    shareLabel: receiptDisplay?.shareLabel || null,
  };
}

/** Snapshot pending-return fields from GET /orders/:uid onto a seller list row (legacy helper). */
function pendingReturnFieldsFromOrderDetail(orderDetail, _bountyLines = []) {
  if (!orderDetail || typeof orderDetail !== "object") return null;
  const sale = orderDetail.sale || null;
  const pending = orderDetail.pending_return || sale?.pending_return || (Array.isArray(orderDetail.pending_return_items) ? { items: orderDetail.pending_return_items } : null) || null;
  const returnItems = sale?.transaction_return_items || orderDetail.transaction_return_items || pending?.items || null;
  const lines = Array.isArray(sale?.lines) ? sale.lines : [];
  const money = resolvePendingReturnTableMoney({
    ...(sale || {}),
    transaction_uid: sale?.transaction_uid || orderDetail.order_uid,
    order_uid: orderDetail.order_uid || sale?.order_uid,
    pending_return: pending,
    pending_returns: orderDetail.pending_returns || sale?.pending_returns,
    transaction_return_items: returnItems,
    lines,
    returned_total: orderDetail.returned_total ?? sale?.returned_total ?? pending?.total,
    return_taxes: pending?.taxes ?? pending?.transaction_taxes,
    returned_bounty: pending?.bounty_paid ?? pending?.bounty,
  });
  if (!money.total && !money.bountyPaid && !(pending?.items || []).length && !(returnItems || []).length && !lines.length) {
    if (!pending && !returnItems) return null;
  }
  return {
    pending_return: pending || (returnItems ? { items: returnItems } : undefined),
    transaction_return_items: returnItems || undefined,
    lines: lines.length ? lines : undefined,
    returned_total: money.total ? Math.abs(money.total) : pending?.total,
    return_taxes: pending?.taxes ?? pending?.transaction_taxes,
    returned_bounty: money.bountyPaid ? Math.abs(money.bountyPaid) : pending?.bounty_paid,
    _pending_return_money: money,
  };
}

function mapTransactionListRowToOrderTableRow(row, saleSibling = null, sellerLines = null, options = {}) {
  const productSummary = options.productSummary === true;
  const orderUid = resolveListRowOrderUid(row);
  const isReturn = isReturnListRow(row);
  const dateMs = transactionDateMs(row);
  const trrUidEarly = resolveTrrUid(row);
  const listTransactionUid = String(row.transaction_uid || trrUidEarly || "").trim();
  const display = row?.display && typeof row.display === "object" ? row.display : null;
  const statusOverride = {};
  const returnLogistics = resolveReturnLogisticsLabels(row, {
    ...statusOverride,
    saleSibling,
  });

  // Keep Order rows on shipping/receipt chips. Return logistics belong on the Return row only.
  if (isReturn) {
    const v3Money = resolveAccountScreenRowMoney(row);
    const money = v3Money.totalKnown
      ? {
          total: v3Money.total,
          bountyPaid: parseFloat(row?.bounty?.bounty_to_reclaim ?? row?.bounty_paid ?? 0) || 0,
          totalKnown: true,
          bountyKnown: row?.bounty?.bounty_to_reclaim != null || row?.bounty_paid != null,
        }
      : { total: null, bountyPaid: 0, totalKnown: false, bountyKnown: false };
    const trrUid = trrUidEarly;
    const trrUids = normalizeTrrUidList(row);
    const lineScope = resolveReturnListRowProductScope(row);
    const delivered = resolveAccountScreenDisplayField(row, "delivered_label");
    const received = resolveAccountScreenDisplayField(row, "received_label");
    return {
      key: resolveSellerListRowKey(row) || String(trrUid || row.transaction_uid || `return-${orderUid}-${dateMs}`),
      orderUid,
      rowLabel: display?.type_label || "Return",
      listTransactionUid,
      trrUid: trrUid || undefined,
      trrUids: trrUids.length ? trrUids : undefined,
      lineScope,
      isReturn: true,
      isSyntheticReturn: false,
      placedBy: resolveSalePlacedByUid(row),
      dateLabel: display?.date_label || ACCOUNT_SCREEN_DISPLAY_NA,
      dateMs,
      total: money.total,
      bountyPaid: money.bountyPaid,
      totalKnown: money.totalKnown,
      bountyKnown: money.bountyKnown,
      delivered,
      received,
      attentionLevel: row.attention_level ?? resolveSellerReturnRowAttentionLevel(row),
      daysOpen: display?.days_open || ACCOUNT_SCREEN_DISPLAY_NA,
      returnWindowCloses: resolveReturnWindowClosesLabel(row, { isReturnRow: true }),
      returnLogistics,
      rawRow: row,
    };
  }

  const v3Money = resolveAccountScreenRowMoney(row);
  const total = v3Money.totalKnown ? v3Money.total : null;
  const totalKnown = v3Money.totalKnown;
  const bountyPaid = productSummary ? resolveProductSummaryLineBounty(row) : resolveSellerOrderTableBounty(row);
  const delivered = resolveAccountScreenDisplayField(row, "delivered_label");
  const received = resolveAccountScreenDisplayField(row, "received_label");
  const attentionLevel = row.attention_level ?? resolveSellerOrderAttentionLevel(row, sellerLines);
  return {
    key: resolveSellerListRowKey(row) || String(row.transaction_uid || `${orderUid}-${dateMs}`),
    orderUid,
    rowLabel: display?.type_label || "Order",
    listTransactionUid,
    trrUid: resolveTrrUid(row) || undefined,
    isReturn: false,
    isSyntheticReturn: false,
    placedBy: resolveSalePlacedByUid(row),
    dateLabel: display?.date_label || ACCOUNT_SCREEN_DISPLAY_NA,
    dateMs,
    total: totalKnown ? total : 0,
    totalKnown,
    bountyPaid: Number.isFinite(bountyPaid) ? bountyPaid : 0,
    delivered,
    received,
    attentionLevel,
    daysOpen: display?.days_open || ACCOUNT_SCREEN_DISPLAY_NA,
    returnWindowCloses: resolveReturnWindowClosesLabel(row),
    returnLogistics,
    rawRow: row,
  };
}

/**
 * Business ORDERS table from account-screen seller_transactions.
 * Renders API sale + return rows only (backend owns pending/completed return rows).
 * Order bounty: order_bounty_paid
 * Return money: pending_return.estimated_refund.total_customer_credit + bounty_to_reclaim
 *   (or return txn fields when present — no FE estimation)
 * Return chips: display_status / return_status + refund_status on the list row
 */
function buildBusinessOrdersListFromSellerTransactions(sellerLines, bountyLines, options = {}) {
  if (!Array.isArray(sellerLines)) return [];
  const mapped = sellerLines.map((row) => {
    const saleSibling = isReturnListRow(row) ? findSaleSiblingForReturnRow(row, sellerLines) : null;
    const mappedRow = mapTransactionListRowToOrderTableRow(row, saleSibling, sellerLines, options);
    if (mappedRow.isReturn && !mappedRow.totalKnown && saleSibling) {
      const scoped = resolveScopedPendingReturnMoney(row, saleSibling, {
        productUid: options.productUid,
        saleTiUids: options.saleTiUids,
      });
      if (scoped?.totalKnown) {
        return {
          ...mappedRow,
          total: scoped.total ?? mappedRow.total,
          bountyPaid: scoped.bountyPaid ?? mappedRow.bountyPaid,
          totalKnown: true,
          bountyKnown: scoped.bountyKnown ?? mappedRow.bountyKnown,
        };
      }
    }
    return mappedRow;
  });

  return mapped.sort((a, b) => {
    const byDate = (b.dateMs || 0) - (a.dateMs || 0);
    if (byDate !== 0) return byDate;
    if (a.orderUid === b.orderUid) {
      // Same order: Return above Order (processed after the original purchase).
      return (b.isReturn ? 1 : 0) - (a.isReturn ? 1 : 0);
    }
    return 0;
  });
}

/** Real product/service name from a line or pending-return stub (ignores placeholder "Item"). */
function resolveLineItemDisplayName(line) {
  if (!line || typeof line !== "object") return null;
  const candidates = [
    line.item_name,
    line.bs_service_name,
    line.bs_service_desc,
    line.profile_expertise_title,
    line.profile_wish_title,
    line.service_name,
    line.product_name,
    line.purchased_item,
    line.name,
    line.description,
  ];
  for (const candidate of candidates) {
    const s = String(candidate ?? "").trim();
    if (!s) continue;
    if (s.toLowerCase() === "item") continue;
    // Pending-return stubs sometimes put the ti_uid in item_name / purchased_item.
    if (/^\d{3}-\d+$/.test(s)) continue;
    return s;
  }
  return null;
}

/**
 * Purchased Item + Qty for a return list row: only items being returned (not the full original order).
 * Uses pending_returns[] / pending_return / transaction_return_items / local return request / return txn lines.
 */
function resolveReturnRowItemSummary(returnOrSaleRow, saleSibling) {
  const lookupLines = [
    ...(Array.isArray(saleSibling?._sale_detail_lines) ? saleSibling._sale_detail_lines : []),
    ...(Array.isArray(saleSibling?.lines) ? saleSibling.lines : []),
    ...(Array.isArray(returnOrSaleRow?._sale_detail_lines) ? returnOrSaleRow._sale_detail_lines : []),
    ...(Array.isArray(returnOrSaleRow?._return_detail_lines) ? returnOrSaleRow._return_detail_lines : []),
    ...(Array.isArray(returnOrSaleRow?.return_lines) ? returnOrSaleRow.return_lines : []),
    ...(Array.isArray(returnOrSaleRow?.lines) ? returnOrSaleRow.lines : []),
  ];
  // De-dupe lookup lines by ti_uid while keeping first occurrence.
  const seenLookup = new Set();
  const uniqueLookupLines = [];
  for (const line of lookupLines) {
    const uid = String(line?.ti_uid || line?.transaction_item_uid || "").trim();
    const key = uid || `anon-${uniqueLookupLines.length}`;
    if (seenLookup.has(key)) continue;
    seenLookup.add(key);
    uniqueLookupLines.push(line);
  }

  const isPendingReturnRow =
    returnOrSaleRow?.is_pending_return === true || Number(returnOrSaleRow?.is_pending_return) === 1 || String(returnOrSaleRow?.transaction_uid || "").startsWith("return-request-");

  // Prefer this return row's own lines first (pending or completed).
  // Do not use order-wide pending_returns[] / sale-sibling pending items — concurrent
  // returns for the same order would otherwise share each other's item lists.
  // Use one source only — hydration often mirrors the same lines onto `_return_detail_lines`,
  // `return_lines`, and `lines`; concatenating them triple-counts Qty.
  const ownReturnLines = (() => {
    // For a specific pending return list row, trust backend return_lines over hydrated
    // order-wide `_return_detail_lines` (which can include sibling concurrent returns).
    if (isPendingReturnRow && Array.isArray(returnOrSaleRow?.return_lines) && returnOrSaleRow.return_lines.length) {
      return returnOrSaleRow.return_lines;
    }
    if (Array.isArray(returnOrSaleRow?._return_detail_lines) && returnOrSaleRow._return_detail_lines.length) {
      return returnOrSaleRow._return_detail_lines;
    }
    if (Array.isArray(returnOrSaleRow?.return_lines) && returnOrSaleRow.return_lines.length) {
      return returnOrSaleRow.return_lines;
    }
    if (isReturnListRow(returnOrSaleRow) && Array.isArray(returnOrSaleRow.lines) && returnOrSaleRow.lines.length) {
      return returnOrSaleRow.lines;
    }
    return [];
  })();

  let enriched = [];
  if (ownReturnLines.length) {
    enriched = ownReturnLines.map((line) => {
      const qty = Math.abs(parseInt(line.return_quantity ?? line.ti_bs_qty ?? line.quantity, 10) || 1);
      return {
        ...line,
        item_name: resolveLineItemDisplayName(line) || "Item",
        return_quantity: qty,
        ti_bs_qty: qty,
      };
    });
  }

  if (!enriched.length) {
    // Scope to this row's singular pending_return first (trr-specific), not pending_returns[]
    // which order-detail hydration may fill with every open return for the sale.
    const thisRowPendingItems = (() => {
      const singular = returnOrSaleRow?.pending_return;
      if (singular && typeof singular === "object" && Array.isArray(singular.items) && singular.items.length) {
        return singular.items;
      }
      return collectItemsFromPendingReturns(returnOrSaleRow);
    })();
    const pendingCandidates = [thisRowPendingItems, returnOrSaleRow?.transaction_return_items];
    let pendingItems = [];
    for (const candidate of pendingCandidates) {
      if (Array.isArray(candidate) && candidate.length) {
        pendingItems = candidate;
        break;
      }
    }
    enriched = mapPendingReturnItemsToLines(pendingItems, uniqueLookupLines);
  }

  // Sale lines marked with returned_qty > 0.
  if (!enriched.length && uniqueLookupLines.length) {
    const marked = uniqueLookupLines.filter((line) => {
      const returnedQty = parseInt(line.returned_qty ?? line.return_quantity, 10);
      return Number.isFinite(returnedQty) && returnedQty > 0;
    });
    if (marked.length) {
      enriched = marked.map((line) => {
        const qty = Math.max(1, parseInt(line.returned_qty ?? line.return_quantity, 10) || 1);
        return {
          ...line,
          item_name: resolveLineItemDisplayName(line) || "Item",
          return_quantity: qty,
          ti_bs_qty: qty,
        };
      });
    }
  }

  if (!enriched.length) return { purchased_item: null, qty: null };

  // Re-resolve placeholder names ("Item") against sale/order lines by ti_uid.
  enriched = enriched.map((line) => {
    const name = resolveLineItemDisplayName(line);
    if (name) return { ...line, item_name: name };
    const uid = String(line.ti_uid || line.transaction_item_uid || "").trim();
    if (!uid) return line;
    const match = uniqueLookupLines.find((l) => String(l.ti_uid || l.transaction_item_uid || "").trim() === uid);
    const matchedName = resolveLineItemDisplayName(match);
    return matchedName ? { ...line, item_name: matchedName, bs_service_name: matchedName } : line;
  });

  const byKey = {};
  const order = [];
  for (const line of enriched) {
    const key = String(line.ti_uid || line.transaction_item_uid || line.item_name || "").trim() || `idx-${order.length}`;
    const qty = Math.max(1, parseInt(line.return_quantity ?? line.ti_bs_qty ?? line.quantity, 10) || 1);
    const name = resolveLineItemDisplayName(line) || "Item";
    if (!byKey[key]) {
      byKey[key] = { name, qty: 0 };
      order.push(key);
    }
    // Same ti_uid twice is a duplicate source, not additive qty.
    byKey[key].qty = Math.max(byKey[key].qty, qty);
    if (byKey[key].name === "Item" && name !== "Item") byKey[key].name = name;
  }

  const names = order.map((k) => byKey[k].name);
  // If we still only have placeholders, don't show the misleading "Item" label.
  const hasRealName = names.some((n) => n && n !== "Item");
  return {
    purchased_item: hasRealName ? names.filter((n) => n && n !== "Item").join(", ") || names.join(", ") : null,
    qty: order.reduce((sum, k) => sum + byKey[k].qty, 0),
  };
}

/**
 * Personal PURCHASES list from account-screen purchase rows.
 * Renders API sale + return rows only (backend owns pending/completed return rows).
 * Return Amount = expected customer refund (pending_return / reverse txn), not the original sale.
 */
function buildPersonalPurchasesListWithReturns(purchaseRows, bountyLines = []) {
  if (!Array.isArray(purchaseRows) || purchaseRows.length === 0) return [];

  const orderSaleByUid = {};
  for (const row of purchaseRows) {
    if (isReturnListRow(row)) continue;
    const orderUid = resolveListRowOrderUid(row);
    if (orderUid && orderUid !== "—") orderSaleByUid[orderUid] = row;
  }

  const normalizedPurchaseRows = purchaseRows.map((row) => {
    if (!isReturnListRow(row)) return row;
    const v3Money = resolveAccountScreenRowMoney(row);
    if (v3Money.totalKnown) {
      const orderUid = resolveListRowOrderUid(row);
      const saleSibling = orderSaleByUid[orderUid] || null;
      return {
        ...row,
        business_name: row.business_name || saleSibling?.business_name || saleSibling?.transaction_business_name || null,
        seller_id: row.seller_id || saleSibling?.seller_id || saleSibling?.transaction_business_id || null,
        transaction_business_id: row.transaction_business_id || saleSibling?.transaction_business_id || saleSibling?.seller_id || null,
        purchase_type: row.purchase_type || saleSibling?.purchase_type || null,
        transaction_total: v3Money.total,
        seller_total: v3Money.total,
        original_transaction_uid: row.original_transaction_uid || row.transaction_original_uid || saleSibling?.transaction_uid || null,
      };
    }
    return row;
  });

  return normalizedPurchaseRows.sort((a, b) => {
    const aMs = a._sortDateMs || transactionDateMs(a) || 0;
    const bMs = b._sortDateMs || transactionDateMs(b) || 0;
    const byDate = bMs - aMs;
    if (byDate !== 0) return byDate;
    const aOrder = resolveListRowOrderUid(a);
    const bOrder = resolveListRowOrderUid(b);
    if (aOrder === bOrder) {
      return (isReturnListRow(b) ? 1 : 0) - (isReturnListRow(a) ? 1 : 0);
    }
    return 0;
  });
}

function normalizeOrderDetailPayload(json) {
  const root = json && typeof json === "object" ? json : {};
  const payload = root.data !== undefined && root.data !== null && typeof root.data === "object" && !Array.isArray(root.data) ? root.data : root;
  if (!isApiSuccessCode(payload.code ?? root.code) && payload.sale == null && root.sale == null) {
    throw new Error(String(payload.message || root.message || "Failed to load order detail."));
  }
  const normalized = payload.sale != null ? payload : root;
  if (normalized.schema_version == null && root.schema_version != null) {
    normalized.schema_version = root.schema_version;
  }
  return normalized;
}

function buildOrderDetailUrl(orderUid, { profileId, businessUid, sellerId } = {}) {
  const params = new URLSearchParams();
  if (profileId) params.set("profile_id", profileId);
  if (businessUid) params.set("business_uid", businessUid);
  if (sellerId) params.set("seller_id", sellerId);
  const qs = params.toString();
  const base = `${ORDERS_ENDPOINT}/${encodeURIComponent(orderUid)}`;
  return withTimeZoneQuery(qs ? `${base}?${qs}` : base);
}

/** GET /orders/:uid — personal offering sellers use profile_id + seller_id; business sellers use business_uid + seller_id. */
function buildSellerOrderDetailFetchContext(sellerId, selectedAccount) {
  const sid = String(sellerId || "").trim();
  const ctx = {};
  if (!sid) return ctx;
  ctx.sellerId = sid;
  if (selectedAccount && selectedAccount !== "personal") {
    ctx.businessUid = sid;
  } else {
    ctx.profileId = sid;
  }
  return ctx;
}

async function fetchOrderDetailApi(orderUid, ctx = {}) {
  const url = buildOrderDetailUrl(orderUid, ctx);
  const response = await fetch(url, { method: "GET" });
  if (!response.ok) {
    let message = `Failed to load order (${response.status})`;
    try {
      const errJson = await response.json();
      if (errJson?.message) message = String(errJson.message);
    } catch (_) {
      /* ignore */
    }
    throw new Error(message);
  }
  const json = await response.json();
  return normalizeOrderDetailPayload(json);
}

function formatOrderMoney(value) {
  const n = parseFloat(value);
  return Number.isFinite(n) ? `$${n.toFixed(2)}` : ACCOUNT_SCREEN_DISPLAY_NA;
}

function formatSignedOrderMoney(value) {
  const n = parseFloat(value);
  if (!Number.isFinite(n)) return ACCOUNT_SCREEN_DISPLAY_NA;
  if (n < 0) return `-$${Math.abs(n).toFixed(2)}`;
  return `$${n.toFixed(2)}`;
}

function formatSignedOrderMoneyOrNa(value, known = true) {
  if (!known) return ACCOUNT_SCREEN_DISPLAY_NA;
  return formatSignedOrderMoney(value);
}

/** Return rows for one sale already included in the account-screen payload. */
function getExistingReturnRowsForOrder(rows, orderUid, extraSources = []) {
  if (!orderUid || orderUid === "—") return [];
  const events = [];
  const seen = new Set();

  const addEvent = (eventRow) => {
    if (!eventRow || typeof eventRow !== "object") return;
    const eventUid = String(resolveTrrUid(eventRow) || eventRow.trr_uid || eventRow.transaction_uid || "").trim();
    const eventKey = eventUid || JSON.stringify(eventRow);
    if (seen.has(eventKey)) return;
    seen.add(eventKey);
    events.push(eventRow);
  };

  for (const row of rows || []) {
    if (resolveListRowOrderUid(row) !== orderUid) continue;
    if (isReturnListRow(row)) addEvent(row);
  }

  const saleRow = (rows || []).find((row) => !isReturnListRow(row) && resolveListRowOrderUid(row) === orderUid);
  if (saleRow) {
    const listedTrrUids = new Set(events.map((eventRow) => resolveTrrUid(eventRow)).filter(Boolean));
    for (const pending of getPendingReturnsList(saleRow)) {
      const trrUid = resolveTrrUid(pending);
      if (trrUid && listedTrrUids.has(trrUid)) continue;
      addEvent({
        ...pending,
        is_pending_return: true,
        return_status: pending.return_status,
        refund_status: pending.refund_status,
        display_status: pending.display_status,
        return_lines: pending.return_lines || pending.items,
      });
    }
  }

  for (const src of extraSources || []) {
    if (!src || typeof src !== "object") continue;
    if (isReturnListRow(src) && resolveListRowOrderUid(src) === orderUid) addEvent(src);
    for (const pending of getPendingReturnsList(src)) {
      addEvent({
        ...pending,
        return_status: pending.return_status,
        refund_status: pending.refund_status,
        display_status: pending.display_status,
      });
    }
  }

  return events;
}

/** Line payloads attached to one return / pending-return event on the account screen. */
function collectReturnEventLinesFromRow(row) {
  if (!row || typeof row !== "object") return [];
  if (Array.isArray(row.return_lines) && row.return_lines.length) return row.return_lines;
  if (Array.isArray(row.pending_return?.items) && row.pending_return.items.length) return row.pending_return.items;
  if (Array.isArray(row.pending_returns) && row.pending_returns.length) {
    return row.pending_returns.flatMap((pending) => (Array.isArray(pending?.items) ? pending.items : []));
  }
  if (Array.isArray(row.transaction_return_items) && row.transaction_return_items.length) return row.transaction_return_items;
  if (Array.isArray(row.lines) && row.lines.length) return row.lines;
  if (row.ti_uid || row.transaction_item_uid) return [row];
  return [];
}

function isReturnEventExplicitPreShipCancel(eventRow) {
  if (!eventRow || typeof eventRow !== "object") return false;
  if (eventRow.cancel_unshipped === true || Number(eventRow.cancel_unshipped) === 1) return true;
  if (eventRow.pre_ship_cancel === true || eventRow.is_cancel_before_ship === true) return true;
  const status = String(eventRow.return_status || eventRow.trr_return_status || eventRow.transaction_return_status || "").toLowerCase();
  if (status === "cancelled" || status === "canceled") return true;
  if (/^cancell?ed\s*[-–]/i.test(String(eventRow.display_status || ""))) return true;
  return false;
}

/** Physical return of goods that left the seller (Returning / Returned), including in-progress requests. */
function isReturnEventPhysicalReturn(eventRow) {
  if (!eventRow || typeof eventRow !== "object") return false;
  if (isReturnEventExplicitPreShipCancel(eventRow)) return false;
  const status = String(eventRow.return_status || eventRow.trr_return_status || eventRow.transaction_return_status || "")
    .trim()
    .toLowerCase();
  if (status === "returning" || status === "returned") return true;
  const display = String(eventRow.display_status || "");
  if (/^returning\s*[-–]/i.test(display) || /^returned\s*[-–]/i.test(display)) return true;
  if (isReturnListRow(eventRow)) return true;
  return false;
}

function isReturnEventCancelUnshipped(eventRow) {
  if (isReturnEventExplicitPreShipCancel(eventRow)) return true;
  // Refunding shipping on a post-ship return is not a pre-ship cancel.
  if (returnEventRefundedShipping(eventRow) && !isReturnEventPhysicalReturn(eventRow)) return true;
  return false;
}

/** True when a completed return event refunded shipping — strong signal of pre-ship cancel. */
function returnEventRefundedShipping(eventRow) {
  if (!eventRow || typeof eventRow !== "object") return false;
  const shipping = parseFloat(eventRow.transaction_shipping ?? eventRow.shipping_refund ?? 0);
  return Number.isFinite(shipping) && shipping < 0;
}

/** Shipped vs unshipped split for one return line on a prior return request or ledger row. */
function parseReturnEventLineSplit(line, eventRow) {
  if (!line || typeof line !== "object") return { shipped: 0, unshipped: 0, total: 0, splitKnown: true };

  const shippedRaw = line.return_shipped_qty ?? line.ti_return_shipped_qty;
  const unshippedRaw = line.cancel_unshipped_qty ?? line.ti_cancel_unshipped_qty;
  const hasExplicitShipped = shippedRaw != null && String(shippedRaw).trim() !== "";
  const hasExplicitUnshipped = unshippedRaw != null && String(unshippedRaw).trim() !== "";

  if (hasExplicitShipped || hasExplicitUnshipped) {
    const shipped = Math.max(0, parseInt(shippedRaw, 10) || 0);
    const unshipped = Math.max(0, parseInt(unshippedRaw, 10) || 0);
    const total = shipped + unshipped;
    if (total > 0) return { shipped, unshipped, total, splitKnown: true };
  }

  const qty = Math.abs(parseInt(line.return_quantity ?? line.ti_bs_qty ?? line.quantity, 10) || 0);
  if (qty <= 0) return { shipped: 0, unshipped: 0, total: 0, splitKnown: true };

  if (isReturnEventPhysicalReturn(eventRow)) {
    return { shipped: qty, unshipped: 0, total: qty, splitKnown: true };
  }

  if (isReturnEventCancelUnshipped(eventRow)) {
    return { shipped: 0, unshipped: qty, total: qty, splitKnown: true };
  }

  return { shipped: 0, unshipped: 0, total: qty, splitKnown: false };
}

/**
 * Shipped vs unshipped quantities already returned/reserved, keyed by transaction-item UID.
 * Uses return_shipped_qty / cancel_unshipped_qty when stored on prior requests.
 */
function buildExistingReturnSplitByLine(returnRows) {
  const splitByLine = {};
  const seenEvents = new Set();

  for (const row of returnRows || []) {
    if (!row || typeof row !== "object") continue;
    const eventUid = String(resolveTrrUid(row) || row.transaction_uid || "").trim();
    const eventKey = eventUid || JSON.stringify(row);
    if (seenEvents.has(eventKey)) continue;
    seenEvents.add(eventKey);

    const eventSplitByLine = {};
    for (const line of collectReturnEventLinesFromRow(row)) {
      const tiUid = String(line?.ti_original_ti_uid || line?.transaction_item_uid || line?.ti_uid || "").trim();
      if (!tiUid) continue;
      const parsed = parseReturnEventLineSplit(line, row);
      const prev = eventSplitByLine[tiUid];
      if (!prev || parsed.total > prev.total) {
        eventSplitByLine[tiUid] = parsed;
      }
    }

    for (const [tiUid, parsed] of Object.entries(eventSplitByLine)) {
      if (!splitByLine[tiUid]) {
        splitByLine[tiUid] = { shipped: 0, unshipped: 0, total: 0, splitKnown: true };
      }
      const bucket = splitByLine[tiUid];
      if (parsed.splitKnown) {
        bucket.shipped += parsed.shipped;
        bucket.unshipped += parsed.unshipped;
        bucket.total += parsed.total;
      } else {
        bucket.total += parsed.total;
        bucket.splitKnown = false;
      }
    }
  }

  return splitByLine;
}

/**
 * Quantities already unavailable for return, keyed by transaction-item UID.
 * Uses one line source per backend return row so mirrored return_lines/lines/pending_return
 * payloads are not counted more than once.
 */
function buildExistingReturnQtyByLine(returnRows) {
  const quantities = {};
  const seenEvents = new Set();

  for (const row of returnRows || []) {
    if (!row || typeof row !== "object") continue;
    const eventUid = String(resolveTrrUid(row) || row.transaction_uid || "").trim();
    const eventKey = eventUid || JSON.stringify(row);
    if (seenEvents.has(eventKey)) continue;
    seenEvents.add(eventKey);

    const eventQtyByLine = {};
    for (const line of collectReturnEventLinesFromRow(row)) {
      const tiUid = String(line?.ti_original_ti_uid || line?.transaction_item_uid || line?.ti_uid || "").trim();
      if (!tiUid) continue;
      const qty = Math.abs(parseInt(line.return_quantity ?? line.ti_bs_qty ?? line.quantity, 10) || 1);
      eventQtyByLine[tiUid] = Math.max(eventQtyByLine[tiUid] || 0, qty);
    }

    for (const [tiUid, qty] of Object.entries(eventQtyByLine)) {
      quantities[tiUid] = (quantities[tiUid] || 0) + qty;
    }
  }

  return quantities;
}

function parseOptionalBoolean(value) {
  if (value === true || value === 1 || String(value).trim().toLowerCase() === "true" || String(value).trim() === "1") return true;
  if (value === false || value === 0 || String(value).trim().toLowerCase() === "false" || String(value).trim() === "0") return false;
  return null;
}

/** Snapshotted return-policy fields from order-detail or receipt line items. */
const RETURN_POLICY_LINE_FIELD_KEYS = [
  "return_eligible",
  "is_return_eligible",
  "return_ineligible_reason",
  "return_eligibility_reason",
  "returnable",
  "is_returnable",
  "bs_is_returnable",
  "ti_bs_is_returnable",
  "return_window_days",
  "bs_return_window_days",
  "ti_bs_return_window_days",
  "return_window_expired",
  "is_return_window_expired",
  "return_window_expires_at",
  "return_eligible_until",
  "return_deadline",
  "profile_expertise_is_returnable",
  "profile_expertise_return_window_days",
  "returned_qty",
  "remaining_qty",
];

function pickReturnPolicyFields(line) {
  if (!line || typeof line !== "object") return {};
  const out = {};
  for (const key of RETURN_POLICY_LINE_FIELD_KEYS) {
    const val = line[key];
    if (val === undefined || val === null) continue;
    if (typeof val === "string" && val.trim() === "") continue;
    out[key] = val;
  }
  return out;
}

function formatReturnWindowClosesDate(raw) {
  if (raw == null || String(raw).trim() === "") return null;
  const parsed = parseTransactionDateTime({ transaction_datetime: raw, transaction_datetime_local: raw });
  if (parsed && !isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }
  const fallback = new Date(raw);
  if (!isNaN(fallback.getTime())) {
    return fallback.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }
  return null;
}

/** Item Fulfillment / product-summary table — when the buyer return window ends for this line. */
function resolveReturnWindowClosesLabel(row, { isReturnRow = false } = {}) {
  if (!row || typeof row !== "object") return ACCOUNT_SCREEN_DISPLAY_NA;
  if (isReturnRow) return "—";

  const display = row.display && typeof row.display === "object" ? row.display : null;
  for (const key of ["return_window_closes_label", "return_window_close_label", "return_window_expires_label"]) {
    const label = display?.[key];
    if (label != null && String(label).trim() !== "" && String(label).trim() !== "—") {
      return String(label).trim();
    }
  }

  const policy = { ...pickReturnPolicyFields(row), ...pickReturnPolicyFields(row?.line ?? row?.sale_line ?? null) };
  const returnable = parseOptionalBoolean(policy.returnable ?? policy.is_returnable ?? policy.bs_is_returnable ?? policy.ti_bs_is_returnable ?? policy.profile_expertise_is_returnable);
  const windowDaysRaw = policy.return_window_days ?? policy.bs_return_window_days ?? policy.ti_bs_return_window_days ?? policy.profile_expertise_return_window_days;
  const windowDays = windowDaysRaw == null || String(windowDaysRaw).trim() === "" ? null : parseInt(windowDaysRaw, 10);

  const expired = parseOptionalBoolean(policy.return_window_expired ?? policy.is_return_window_expired);
  if (expired === true) return "Closed";

  const expiresAtRaw = policy.return_window_expires_at ?? policy.return_eligible_until ?? policy.return_deadline;
  const formattedExpiry = formatReturnWindowClosesDate(expiresAtRaw);
  if (formattedExpiry) return formattedExpiry;

  if (returnable === false || (returnable == null && windowDays === 0)) return "Not returnable";

  return ACCOUNT_SCREEN_DISPLAY_NA;
}

function mergeReceiptLineWithOrderDetail(receiptLine, orderLine) {
  if (!orderLine) return receiptLine;
  if (!receiptLine) return { ...orderLine, ...pickReturnPolicyFields(orderLine) };
  // Order detail wins for overlapping fields (gift-card code/remaining are authoritative there).
  return {
    ...receiptLine,
    ...orderLine,
    ...pickReturnPolicyFields(orderLine),
    ti_uid: orderLine.ti_uid || orderLine.transaction_item_uid || receiptLine.ti_uid,
    ti_bs_id: orderLine.ti_bs_id || orderLine.bs_uid || receiptLine.ti_bs_id,
    bs_uid: orderLine.bs_uid || orderLine.ti_bs_id || receiptLine.bs_uid,
    bs_service_name: orderLine.item_name || orderLine.bs_service_name || receiptLine.bs_service_name,
    ti_bs_cost: orderLine.ti_bs_cost ?? receiptLine.ti_bs_cost,
    ti_bs_qty: orderLine.ti_bs_qty ?? receiptLine.ti_bs_qty,
    returned_qty: orderLine.returned_qty ?? receiptLine.returned_qty,
    remaining_qty: orderLine.remaining_qty ?? receiptLine.remaining_qty,
  };
}

/**
 * Prefer GET /orders/:uid sale.lines (snapshotted return policy + fulfillment qty).
 * Receipt API omits those fields; merge from order detail when both exist.
 * Match by ti_uid (or index); never reuse one receipt line for multiple same-bs_id gift cards.
 */
function resolveReturnModalOrderLines(receiptOrderDetail, receiptLines) {
  const orderLines = Array.isArray(receiptOrderDetail?.sale?.lines) ? receiptOrderDetail.sale.lines : [];
  const receipt = Array.isArray(receiptLines) ? receiptLines : [];

  if (orderLines.length > 0) {
    if (receipt.length === 0) return orderLines;
    const usedReceiptIdx = new Set();
    return orderLines.map((orderLine, index) => {
      const tiUid = String(orderLine?.ti_uid || orderLine?.transaction_item_uid || "").trim();
      const bsId = String(orderLine?.ti_bs_id || orderLine?.bs_uid || "").trim();

      let receiptIdx = -1;
      if (tiUid) {
        receiptIdx = receipt.findIndex((row, i) => {
          if (usedReceiptIdx.has(i)) return false;
          return String(row?.ti_uid || row?.transaction_item_uid || "").trim() === tiUid;
        });
      }
      if (receiptIdx < 0 && receipt.length === orderLines.length && !usedReceiptIdx.has(index)) {
        receiptIdx = index;
      }
      if (receiptIdx < 0 && bsId) {
        const candidates = [];
        receipt.forEach((row, i) => {
          if (usedReceiptIdx.has(i)) return;
          if (String(row?.ti_bs_id || row?.bs_uid || "").trim() === bsId) candidates.push(i);
        });
        if (candidates.length === 1) receiptIdx = candidates[0];
      }

      if (receiptIdx < 0) return orderLine;
      usedReceiptIdx.add(receiptIdx);
      return mergeReceiptLineWithOrderDetail(receipt[receiptIdx], orderLine);
    });
  }

  return receipt.map((line) => ({ ...line, ...pickReturnPolicyFields(line) }));
}

/**
 * Prefer the backend's authoritative per-line eligibility. Older payloads may
 * only include the snapshotted returnable/window fields; unknown stays eligible
 * for backward compatibility and is still enforced by the POST endpoint.
 */
function resolveLineReturnEligibility(line) {
  if (!line || typeof line !== "object") return { eligible: true, reason: null };

  const backendEligible = parseOptionalBoolean(line.return_eligible ?? line.is_return_eligible);
  const backendReason = String(line.return_ineligible_reason ?? line.return_eligibility_reason ?? "").trim();
  const snapshottedReturnable = parseOptionalBoolean(line.returnable ?? line.is_returnable ?? line.bs_is_returnable ?? line.ti_bs_is_returnable ?? line.profile_expertise_is_returnable);
  if (backendEligible === false) {
    return {
      eligible: false,
      reason: backendReason || (snapshottedReturnable === false ? "Not returnable" : "Outside return window"),
    };
  }

  const returnable = snapshottedReturnable;
  const windowDaysRaw = line.return_window_days ?? line.bs_return_window_days ?? line.ti_bs_return_window_days ?? line.profile_expertise_return_window_days;
  const windowDays = windowDaysRaw == null || String(windowDaysRaw).trim() === "" ? null : parseInt(windowDaysRaw, 10);
  if (returnable === false || (returnable == null && windowDays === 0)) {
    return { eligible: false, reason: "Not returnable" };
  }

  const expired = parseOptionalBoolean(line.return_window_expired ?? line.is_return_window_expired);
  const expiresAtRaw = line.return_window_expires_at ?? line.return_eligible_until ?? line.return_deadline;
  const expiresAt = expiresAtRaw ? new Date(expiresAtRaw).getTime() : NaN;
  if (expired === true || (Number.isFinite(expiresAt) && Date.now() > expiresAt)) {
    return { eligible: false, reason: backendReason || "Outside return window" };
  }

  return { eligible: true, reason: null };
}

function resolveActionableReturnCancelFromUnits(units, { purchasedQty = 0 } = {}) {
  if (!units || typeof units !== "object") return null;
  let maxReturnShipped = parseNonNegativeInt(units.max_return_shipped_qty);
  let maxCancelUnshipped = parseNonNegativeInt(units.max_cancel_unshipped_qty);
  if (maxReturnShipped == null || maxCancelUnshipped == null) return null;

  const shippedOnLine = parseNonNegativeInt(units.shipped_qty) ?? 0;
  const unshippedOnLine = parseNonNegativeInt(units.remaining_to_ship_qty) ?? Math.max(0, purchasedQty - shippedOnLine);
  const returnInProgressUnshipped = parseNonNegativeInt(units.return_in_progress_unshipped_qty) ?? 0;

  // Concurrent returns: keep cancel available for unshipped units not already in a pending cancel.
  if (unshippedOnLine > 0) {
    const cancelableUnshipped = Math.max(0, unshippedOnLine - returnInProgressUnshipped);
    if (cancelableUnshipped > maxCancelUnshipped) {
      maxCancelUnshipped = cancelableUnshipped;
    }
  }

  return {
    maxReturnShipped,
    maxCancelUnshipped,
    remainingQty: maxReturnShipped + maxCancelUnshipped,
    shippedOnLine,
    unshippedOnLine,
  };
}

function buildReturnModalCapsFromV2Units(units, row) {
  const purchasedQty = parseNonNegativeInt(units.purchased_qty) ?? Math.max(0, row?.purchasedQty ?? 0);
  const actionable = resolveActionableReturnCancelFromUnits(units, { purchasedQty });
  if (!actionable) return null;

  const { maxReturnShipped, maxCancelUnshipped, remainingQty, shippedOnLine, unshippedOnLine } = actionable;
  const returnedFromLeft = (parseNonNegativeInt(units.returned_shipped_completed_qty) ?? 0) + (parseNonNegativeInt(units.return_in_progress_shipped_qty) ?? 0);
  const returnInProgressUnshipped = parseNonNegativeInt(units.return_in_progress_unshipped_qty) ?? 0;
  const returnedFromNotLeft = (parseNonNegativeInt(units.returned_unshipped_completed_qty) ?? 0) + (parseNonNegativeInt(units.cancelled_pre_ship_qty) ?? 0) + returnInProgressUnshipped;
  const verifiedQty = parseNonNegativeInt(units.verified_qty);
  const remainingLeft = maxReturnShipped;
  const remainingNotLeft = maxCancelUnshipped;

  return {
    purchasedQty,
    remainingQty,
    shippedOnLine,
    unshippedOnLine,
    verifiedQty: verifiedQty ?? null,
    remainingLeft,
    remainingNotLeft,
    returnedFromLeft,
    returnedFromNotLeft,
    // Dual steppers only when both return (shipped) and cancel (unshipped) pools are actionable.
    hasMixedFulfillment: maxReturnShipped > 0 && maxCancelUnshipped > 0,
    allShipped: remainingLeft > 0 && remainingNotLeft <= 0,
    allUnshipped: remainingNotLeft > 0 && remainingLeft <= 0,
    maxReturnShippedQty: maxReturnShipped,
    maxCancelUnshippedQty: maxCancelUnshipped,
    needsVerificationBeforeReturn: shippedOnLine > 0 && maxReturnShipped <= 0 && unshippedOnLine >= 0 && (verifiedQty == null || verifiedQty < shippedOnLine),
  };
}

function resolveReturnModalSaleRow(saleRow, orderDetail, listSaleRow) {
  const orderSale = orderDetail?.sale;
  if (orderSale?.units) return orderSale;
  if (saleRow?.units) return saleRow;
  if (listSaleRow?.units) return listSaleRow;
  return saleRow || orderSale || listSaleRow || null;
}

function buildReturnModalSelectableLines(orderLines, receiptLines, existingReturnRows = [], saleRow = null, orderDetail = null) {
  const backendReturnQtyByLine = buildExistingReturnQtyByLine(existingReturnRows);
  const backendReturnSplitByLine = buildExistingReturnSplitByLine(existingReturnRows);
  const effectiveSaleRow = resolveReturnModalSaleRow(saleRow, orderDetail, saleRow);
  const v2Units = effectiveSaleRow?.units && typeof effectiveSaleRow.units === "object" ? effectiveSaleRow.units : null;
  const v2RemainingReturnable = v2Units ? parseNonNegativeInt(v2Units.remaining_returnable_qty) : null;
  const saleRowTiUid = String(effectiveSaleRow?.ti_uid || saleRow?.ti_uid || "").trim();

  if (Array.isArray(orderLines) && orderLines.length > 0) {
    return orderLines
      .map((line) => {
        const lineUnits = resolveEffectiveUnits({ line, listSaleRow: effectiveSaleRow, sale: effectiveSaleRow });
        const purchasedQty = parseNonNegativeInt(lineUnits?.purchased_qty) ?? Math.max(0, parseInt(line.ti_bs_qty, 10) || 0);
        const transactionItemUid = String(line.ti_uid || "").trim();
        if (!transactionItemUid) return null;
        let remainingQty;
        const actionable = lineUnits ? resolveActionableReturnCancelFromUnits(lineUnits, { purchasedQty }) : null;
        if (actionable) {
          remainingQty = actionable.remainingQty;
        } else if (lineUnits && parseNonNegativeInt(lineUnits.remaining_returnable_qty) != null) {
          remainingQty = parseNonNegativeInt(lineUnits.remaining_returnable_qty);
        } else {
          const completedQty = getLineCancelledQty(line) + getLineReturnedQty(line);
          const backendUnavailableQty = backendReturnQtyByLine[transactionItemUid] || 0;
          const unavailableQty = Math.max(completedQty, backendUnavailableQty);
          const explicitRemaining = parseInt(line.remaining_qty, 10);
          const calculatedRemaining = Math.max(0, purchasedQty - unavailableQty);
          remainingQty = Number.isFinite(explicitRemaining) ? Math.min(explicitRemaining, calculatedRemaining) : calculatedRemaining;
          if (v2RemainingReturnable != null && (!saleRowTiUid || saleRowTiUid === transactionItemUid)) {
            remainingQty = Math.min(remainingQty, v2RemainingReturnable);
          }
        }
        const eligibility = resolveLineReturnEligibility(line);
        const shippedOnLine = lineUnits ? (parseNonNegativeInt(lineUnits.shipped_qty) ?? 0) : Math.min(purchasedQty, getLineShippedQty(line));
        const unshippedOnLine = lineUnits ? (parseNonNegativeInt(lineUnits.remaining_to_ship_qty) ?? Math.max(0, purchasedQty - shippedOnLine)) : Math.max(0, purchasedQty - shippedOnLine);
        const backendSplit = backendReturnSplitByLine[transactionItemUid] || { shipped: 0, unshipped: 0, splitKnown: false };
        const returnedShippedQty = lineUnits
          ? (parseNonNegativeInt(lineUnits.returned_shipped_completed_qty) ?? 0) + (parseNonNegativeInt(lineUnits.return_in_progress_shipped_qty) ?? 0)
          : backendSplit.shipped;
        const returnedUnshippedQty = lineUnits
          ? (parseNonNegativeInt(lineUnits.returned_unshipped_completed_qty) ?? 0) +
            (parseNonNegativeInt(lineUnits.cancelled_pre_ship_qty) ?? 0) +
            (parseNonNegativeInt(lineUnits.return_in_progress_unshipped_qty) ?? 0)
          : backendSplit.unshipped;
        const returnSplitKnown = lineUnits != null || (backendSplit.splitKnown && (backendSplit.shipped + backendSplit.unshipped > 0 || backendSplit.total === 0));
        return {
          itemId: transactionItemUid,
          itemName: resolveLineItemDisplayName(line) || "Item",
          unitCost: line.ti_bs_cost,
          purchasedQty,
          remainingQty,
          transactionItemUid,
          shippedQty: shippedOnLine,
          unshippedOnLine,
          returnedShippedQty,
          returnedUnshippedQty,
          returnSplitKnown,
          returnEligible: eligibility.eligible,
          returnIneligibleReason: eligibility.reason,
          line,
          saleRow: effectiveSaleRow,
          lineUnits,
        };
      })
      .filter(Boolean);
  }

  return (receiptLines || []).map((item, index) => {
    const lineUnits = resolveEffectiveUnits({ line: item, listSaleRow: effectiveSaleRow, sale: effectiveSaleRow });
    const purchasedQty = parseNonNegativeInt(lineUnits?.purchased_qty) ?? getReceiptLineQty(item);
    const transactionItemUid = getReceiptLineTransactionItemUid(item);
    let remainingQty;
    const actionable = lineUnits ? resolveActionableReturnCancelFromUnits(lineUnits, { purchasedQty }) : null;
    if (actionable) {
      remainingQty = actionable.remainingQty;
    } else if (lineUnits && parseNonNegativeInt(lineUnits.remaining_returnable_qty) != null) {
      remainingQty = parseNonNegativeInt(lineUnits.remaining_returnable_qty);
    } else {
      const backendUnavailableQty = backendReturnQtyByLine[transactionItemUid] || 0;
      remainingQty = Math.max(0, purchasedQty - backendUnavailableQty);
      if (v2RemainingReturnable != null && (!saleRowTiUid || saleRowTiUid === transactionItemUid)) {
        remainingQty = Math.min(remainingQty, v2RemainingReturnable);
      }
    }
    const eligibility = resolveLineReturnEligibility(item);
    const shippedOnLine = lineUnits ? (parseNonNegativeInt(lineUnits.shipped_qty) ?? 0) : Math.min(purchasedQty, getLineShippedQty(item));
    const unshippedOnLine = lineUnits ? (parseNonNegativeInt(lineUnits.remaining_to_ship_qty) ?? Math.max(0, purchasedQty - shippedOnLine)) : Math.max(0, purchasedQty - shippedOnLine);
    const backendSplit = backendReturnSplitByLine[transactionItemUid] || { shipped: 0, unshipped: 0, splitKnown: false };
    const returnedShippedQty = lineUnits
      ? (parseNonNegativeInt(lineUnits.returned_shipped_completed_qty) ?? 0) + (parseNonNegativeInt(lineUnits.return_in_progress_shipped_qty) ?? 0)
      : backendSplit.shipped;
    const returnedUnshippedQty = lineUnits
      ? (parseNonNegativeInt(lineUnits.returned_unshipped_completed_qty) ?? 0) +
        (parseNonNegativeInt(lineUnits.cancelled_pre_ship_qty) ?? 0) +
        (parseNonNegativeInt(lineUnits.return_in_progress_unshipped_qty) ?? 0)
      : backendSplit.unshipped;
    const returnSplitKnown = lineUnits != null || (backendSplit.splitKnown && (backendSplit.shipped + backendSplit.unshipped > 0 || backendSplit.total === 0));
    return {
      itemId: String(index),
      itemName: resolveLineItemDisplayName(item) || "Item",
      unitCost: item.ti_bs_cost,
      purchasedQty,
      remainingQty,
      transactionItemUid,
      receiptIndex: index,
      shippedQty: shippedOnLine,
      unshippedOnLine,
      returnedShippedQty,
      returnedUnshippedQty,
      returnSplitKnown,
      returnEligible: eligibility.eligible,
      returnIneligibleReason: eligibility.reason,
      line: item,
      saleRow: effectiveSaleRow,
      lineUnits,
    };
  });
}

function getReturnModalLineLeftSellerQty(line, purchasedQty) {
  if (!line || purchasedQty <= 0) return 0;
  const shipped = Math.min(purchasedQty, getLineShippedQty(line));
  const verified = Math.min(purchasedQty, getPreviouslyReceivedQty(line));
  // Shipping-required lines: buyer may only return units they have verified received.
  if (lineWasPurchasedForShipping(line)) return Math.min(shipped, verified);
  return Math.max(shipped, verified);
}

function getReturnModalQtyLabels(line) {
  const receivedWording = !lineWasPurchasedForShipping(line);
  if (receivedWording) {
    return {
      leftShort: "Received items to return",
      notLeftShort: "Unreceived items to cancel",
      leftSimple: "How many received items are you returning?",
      notLeftSimple: "How many unreceived items are you cancelling?",
      mixedIntro: "This item has both received and unreceived units",
      hintMixed: (left, notLeft) => `${left} received · ${notLeft} unreceived`,
      hintAllLeft: (n) => `${n} received`,
      hintAllNotLeft: (n) => `${n} unreceived`,
    };
  }
  return {
    leftShort: "Shipped items to return",
    notLeftShort: "Unshipped items to cancel",
    leftSimple: "How many shipped items are you returning?",
    notLeftSimple: "How many unshipped items are you cancelling?",
    mixedIntro: "This item has both shipped and unshipped units.",
    hintMixed: (left, notLeft) => `${left} shipped · ${notLeft} not shipped`,
    hintAllLeft: (n) => `${n} shipped`,
    hintAllNotLeft: (n) => `${n} not shipped`,
  };
}

function getReturnModalLineFulfillmentCaps(row, saleRow = null) {
  const line = row?.line || row;
  const effectiveSaleRow = saleRow || row?.saleRow || null;
  const unitsSource = row?.lineUnits || resolveEffectiveUnits({ line, listSaleRow: effectiveSaleRow, sale: effectiveSaleRow });
  if (unitsSource && typeof unitsSource === "object") {
    const v2Caps = buildReturnModalCapsFromV2Units(unitsSource, row);
    if (v2Caps) return v2Caps;
  }

  const purchasedQty = Math.max(0, row?.purchasedQty ?? getLinePurchasedQty(line));
  const remainingQty = Math.max(0, row?.remainingQty ?? 0);
  const shippedOnOrder = Math.min(purchasedQty, getLineShippedQty(line));
  const verifiedOnOrder = Math.min(purchasedQty, getPreviouslyReceivedQty(line));
  const returnableShippedPool = lineWasPurchasedForShipping(line) ? Math.min(shippedOnOrder, verifiedOnOrder) : Math.max(shippedOnOrder, verifiedOnOrder);
  const unshippedOnOrder = Math.max(0, purchasedQty - shippedOnOrder);
  const alreadyCancelled = getLineCancelledQty(line);
  const cancelableUnshippedPool = Math.max(0, unshippedOnOrder - alreadyCancelled);
  const alreadyReturned = Math.max(0, purchasedQty - remainingQty);

  let returnedFromLeft = 0;
  let returnedFromNotLeft = 0;
  if (row?.returnSplitKnown) {
    returnedFromLeft = Math.max(0, parseInt(row.returnedShippedQty, 10) || 0);
    returnedFromNotLeft = Math.max(0, parseInt(row.returnedUnshippedQty, 10) || 0);
    const splitTotal = returnedFromLeft + returnedFromNotLeft;
    if (alreadyReturned > 0 && splitTotal > alreadyReturned) {
      // Prefer unshipped when prior cancels were misclassified as shipped returns.
      if (returnedFromNotLeft >= alreadyReturned) {
        returnedFromNotLeft = alreadyReturned;
        returnedFromLeft = 0;
      } else {
        returnedFromLeft = Math.min(returnedFromLeft, Math.max(0, alreadyReturned - returnedFromNotLeft));
        returnedFromNotLeft = Math.max(0, alreadyReturned - returnedFromLeft);
      }
    }
  } else if (alreadyReturned > 0) {
    // Legacy rows without split metadata: assume unshipped/cancel units returned first.
    returnedFromNotLeft = Math.min(alreadyReturned, cancelableUnshippedPool + alreadyCancelled);
    returnedFromLeft = Math.max(0, alreadyReturned - returnedFromNotLeft);
  }

  let remainingLeft = Math.max(0, returnableShippedPool - returnedFromLeft);
  let remainingNotLeft = Math.max(0, cancelableUnshippedPool - returnedFromNotLeft);
  if (remainingLeft + remainingNotLeft > remainingQty && remainingQty > 0) {
    remainingLeft = Math.min(remainingLeft, remainingQty);
    remainingNotLeft = Math.min(remainingNotLeft, Math.max(0, remainingQty - remainingLeft));
  }
  // Dual steppers only when both return (shipped) and cancel (unshipped) pools are actionable.
  const hasMixedFulfillment = maxReturnShippedQty > 0 && maxCancelUnshippedQty > 0;
  const maxReturnShippedQty = Math.min(remainingQty, remainingLeft);
  const maxCancelUnshippedQty = Math.min(remainingQty, remainingNotLeft);
  return {
    purchasedQty,
    remainingQty: maxReturnShippedQty + maxCancelUnshippedQty,
    shippedOnLine: shippedOnOrder,
    unshippedOnLine: unshippedOnOrder,
    verifiedQty: verifiedOnOrder,
    remainingLeft,
    remainingNotLeft,
    returnedFromLeft,
    returnedFromNotLeft,
    hasMixedFulfillment,
    allShipped: remainingLeft > 0 && remainingNotLeft <= 0,
    allUnshipped: remainingNotLeft > 0 && remainingLeft <= 0,
    maxReturnShippedQty,
    maxCancelUnshippedQty,
    needsVerificationBeforeReturn: shippedOnOrder > 0 && maxReturnShippedQty <= 0 && verifiedOnOrder < shippedOnOrder,
  };
}

/** Subtitle under item row, e.g. "2 shipped (1 verified returnable) · 1 not shipped (can cancel)". */
function buildReturnModalFulfillmentSubtitle(row, caps) {
  const line = row?.line || row;
  const shippedOnOrder = Math.max(0, caps?.shippedOnLine ?? 0);
  const returnedFromLeft = Math.max(0, caps?.returnedFromLeft ?? 0);
  const shippedCount = Math.max(0, shippedOnOrder - Math.min(shippedOnOrder, returnedFromLeft));
  // Prefer remaining shipped still on the order for display when returns-in-progress reduced the pool.
  const shippedDisplay = Math.max(shippedCount, Math.max(0, shippedOnOrder - returnedFromLeft));
  const notShippedCount = Math.max(0, caps?.remainingNotLeft ?? caps?.maxCancelUnshippedQty ?? 0);
  if (shippedDisplay < 1 && notShippedCount < 1 && shippedOnOrder < 1) return null;

  const forShipping = lineWasPurchasedForShipping(line);
  const verifiedQty = caps?.verifiedQty != null && Number.isFinite(Number(caps.verifiedQty)) ? Math.max(0, Number(caps.verifiedQty)) : Math.min(shippedOnOrder, getPreviouslyReceivedQty(line));
  const returnableNow = Math.max(0, caps?.maxReturnShippedQty ?? 0);
  const unverifiedShipped = Math.max(0, shippedOnOrder - verifiedQty);
  const parts = [];
  if (shippedOnOrder > 0) {
    if (forShipping) {
      if (returnableNow > 0) {
        parts.push(`${shippedOnOrder} shipped (${returnableNow} verified returnable)`);
      } else if (unverifiedShipped > 0) {
        parts.push(`${shippedOnOrder} shipped (${unverifiedShipped} need verification before return)`);
      } else {
        parts.push(`${shippedOnOrder} shipped`);
      }
    } else if (returnableNow > 0) {
      parts.push(`${shippedOnOrder} received (${returnableNow} returnable)`);
    } else if (unverifiedShipped > 0) {
      parts.push(`${shippedOnOrder} received (${unverifiedShipped} need verification before return)`);
    } else {
      parts.push(`${shippedOnOrder} received`);
    }
  }
  if (notShippedCount > 0) {
    parts.push(forShipping ? `${notShippedCount} not shipped (can cancel)` : `${notShippedCount} unreceived (can cancel)`);
  }
  return parts.join(" · ");
}

function normalizeReturnItemSplitQty(split, caps) {
  const shipped = Math.max(0, parseInt(split?.shipped, 10) || 0);
  const unshipped = Math.max(0, parseInt(split?.unshipped, 10) || 0);
  let s = Math.min(shipped, caps.maxReturnShippedQty);
  let u = Math.min(unshipped, caps.maxCancelUnshippedQty);
  if (s + u > caps.remainingQty) {
    u = Math.max(0, Math.min(u, caps.remainingQty - s));
    s = Math.max(0, Math.min(s, caps.remainingQty - u));
  }
  if (s + u < 1 && caps.remainingQty > 0) {
    if (caps.allUnshipped) u = Math.min(1, caps.maxCancelUnshippedQty);
    else if (caps.hasMixedFulfillment) {
      // Prefer cancel when shipped units aren't returnable yet (max return 0).
      if (caps.maxReturnShippedQty > 0) s = Math.min(1, caps.maxReturnShippedQty);
      else u = Math.min(1, caps.maxCancelUnshippedQty);
    } else if (caps.allShipped) s = Math.min(1, caps.maxReturnShippedQty);
    else u = Math.min(1, caps.maxCancelUnshippedQty);
  }
  return { shipped: s, unshipped: u };
}

function initialReturnItemSplitQty(row) {
  const caps = getReturnModalLineFulfillmentCaps(row, row?.saleRow);
  if (caps.hasMixedFulfillment) {
    return { shipped: 0, unshipped: Math.min(1, caps.maxCancelUnshippedQty) };
  }
  if (caps.allUnshipped) {
    return { shipped: 0, unshipped: Math.min(1, caps.remainingQty) };
  }
  return { shipped: Math.min(1, caps.remainingQty), unshipped: 0 };
}

function isReturnItemSplitValid(row, split) {
  const caps = getReturnModalLineFulfillmentCaps(row, row?.saleRow);
  if (caps.remainingQty <= 0) return false;
  const { shipped, unshipped } = normalizeReturnItemSplitQty(split, caps);
  if (shipped + unshipped < 1) return false;
  if (shipped + unshipped > caps.remainingQty) return false;
  if (shipped > caps.maxReturnShippedQty || unshipped > caps.maxCancelUnshippedQty) return false;
  return true;
}

function buildTransactionReturnItemPayload(row, split) {
  const caps = getReturnModalLineFulfillmentCaps(row, row?.saleRow);
  const { shipped, unshipped } = normalizeReturnItemSplitQty(split, caps);
  return {
    transaction_item_uid: row.transactionItemUid,
    return_quantity: shipped + unshipped,
    return_shipped_qty: shipped,
    cancel_unshipped_qty: unshipped,
    item_name: row.itemName || undefined,
    bs_service_name: row.itemName || undefined,
  };
}

function resolveReturnRequestCancelFlags(transactionReturnItems) {
  const items = Array.isArray(transactionReturnItems) ? transactionReturnItems : [];
  const hasCancelUnshipped = items.some((item) => (parseInt(item.cancel_unshipped_qty, 10) || 0) > 0);
  const hasShippedReturn = items.some((item) => (parseInt(item.return_shipped_qty, 10) || 0) > 0);
  const cancelOnly = hasCancelUnshipped && !hasShippedReturn && items.every((item) => (parseInt(item.return_shipped_qty, 10) || 0) === 0);
  return { hasCancelUnshipped, hasShippedReturn, cancelOnly };
}

function parseOrderMoneyField(value) {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

const ORDER_TRANSACTION_SHIPPING_KEYS = ["transaction_shipping", "total_shipping", "shipping_amount", "shipping_cost", "shipping"];

function parseOrderTransactionShipping(source, fallback) {
  const value = receiptMoneyFromSources(source, fallback, ORDER_TRANSACTION_SHIPPING_KEYS);
  return value != null ? value : null;
}

const ORDER_LINE_SHIPPING_PER_LINE_KEYS = [
  "ti_shipping_amount_per_line",
  "ti_line_shipping_amount",
  "line_shipping_amount",
  "ti_shipping_total",
  "line_shipping_total",
  "shipping_total",
  "ti_total_shipping",
  "total_line_shipping",
];
const ORDER_LINE_SHIPPING_PER_UNIT_KEYS = ["ti_shipping_amount_per_unit", "ti_shipping_amount", "ti_shipping_unit", "shipping_unit", "ti_shipping_per_unit", "unit_shipping"];
const ORDER_LINE_SHIPPING_LEGACY_KEYS = ["line_shipping", "shipping_amount", "shipping_cost", "shipping", "ti_shipping", "ti_shipping_cost", "item_shipping"];

/** Per-line flat shipping when checkout did not use a per-unit rate (0.00 when free). */
function getReturnLinePerLineShippingAmount(line) {
  if (!line || typeof line !== "object") return null;
  for (const key of ORDER_LINE_SHIPPING_PER_LINE_KEYS) {
    const amount = receiptMoneyNullable(line[key]);
    if (amount != null) return amount;
  }
  return null;
}

/** Per-unit buyer shipping snapshotted at checkout — ti_shipping_amount_per_unit when present. */
function getReturnLinePerUnitShippingAmount(line) {
  if (!line || typeof line !== "object") return null;
  for (const key of ORDER_LINE_SHIPPING_PER_UNIT_KEYS) {
    const unit = receiptMoneyNullable(line[key]);
    if (unit != null) return unit;
  }
  return null;
}

/** Line shipping for display — BE-computed ti_line_shipping_amount / line_shipping_amount only (no FE per-unit scaling). */
function getOrderLineShippingAmount(line, _qty = 1) {
  if (!line || typeof line !== "object") return null;
  for (const key of ["ti_line_shipping_amount", "line_shipping_amount"]) {
    const flat = receiptMoneyNullable(line[key]);
    if (flat != null) return flat;
  }
  const money = line?.money;
  if (money && typeof money === "object") {
    const fromMoney = receiptMoneyNullable(money.shipping);
    if (fromMoney != null) return fromMoney;
  }
  const perLine = getReturnLinePerLineShippingAmount(line);
  if (perLine != null) return perLine;
  for (const key of ORDER_LINE_SHIPPING_LEGACY_KEYS) {
    const amount = receiptMoneyNullable(line[key]);
    if (amount != null) return amount;
  }
  return null;
}

const ORDER_LINE_SHIPPING_REFUNDABLE_KEYS = [
  "ti_shipping_refundable",
  "ti_bs_shipping_refundable",
  "shipping_refundable",
  "is_shipping_refundable",
  "bs_shipping_refundable",
  "profile_wish_shipping_refundable",
  "profile_expertise_shipping_refundable",
];

function hasExplicitShippingRefundableFlag(line) {
  if (!line || typeof line !== "object") return false;
  for (const key of ORDER_LINE_SHIPPING_REFUNDABLE_KEYS) {
    const v = line[key];
    if (v === true || v === 1 || v === "1" || v === false || v === 0 || v === "0") return true;
  }
  return false;
}

function isLineShippingRefundable(line) {
  if (!line || typeof line !== "object") return false;
  for (const key of ORDER_LINE_SHIPPING_REFUNDABLE_KEYS) {
    const v = line[key];
    if (v === true || v === 1 || v === "1") return true;
    if (v === false || v === 0 || v === "0") return false;
  }
  return false;
}

/** Return-line qty that never shipped — canonical cancel_unshipped_qty on the line. */
function getReturnLineUnshippedQty(line, returnQtyOverride) {
  if (!line || typeof line !== "object") return 0;
  const returnQty = Math.max(0, parseInt(returnQtyOverride ?? line?.return_quantity ?? line?.ti_bs_qty, 10) || 0);
  if (returnQty <= 0) return 0;
  for (const key of ["cancel_unshipped_qty", "ti_cancel_unshipped_qty"]) {
    const explicit = parseInt(line[key], 10);
    if (Number.isFinite(explicit) && explicit >= 0) return Math.min(returnQty, explicit);
  }
  const purchasedQty = Math.max(1, getLinePurchasedQty(line) || 1);
  const shippedQty = Math.min(purchasedQty, getLineShippedQty(line));
  const unshippedOnLine = Math.max(0, purchasedQty - shippedQty);
  return Math.min(returnQty, unshippedOnLine);
}

/** Total line shipping charged at checkout (all units on the line). */
function getReturnLineFlatShippingAmount(line) {
  const purchasedQty = Math.max(1, getLinePurchasedQty(line) || 1);
  const fromLine = getOrderLineShippingAmount(line, purchasedQty);
  if (fromLine == null) return null;
  return Math.round(fromLine * 100) / 100;
}

/** Refundable shipping for a return line — API line_shipping_refund, else $0 when snapshot says not refundable. */
function getReturnLineRefundableShippingAmount(line, _returnQtyOverride) {
  const fromApi = resolveReturnLineShippingFromApi(line);
  if (fromApi != null) return fromApi;
  if (hasExplicitShippingRefundableFlag(line) && !isLineShippingRefundable(line)) return 0;
  return null;
}

function parseReturnRefundShippingFromSource(source, keys = ["shipping_refund", "returned_shipping", "refund_shipping", "transaction_shipping", "total_shipping", "shipping_amount"]) {
  if (!source || typeof source !== "object") return null;
  for (const key of keys) {
    const n = receiptMoneyNullable(source[key]);
    if (n != null) return Math.abs(n);
  }
  return null;
}

function parseEstimatedRefundShipping(estimated) {
  return parseReturnRefundShippingFromSource(estimated, ["shipping_refund", "returned_shipping", "refund_shipping"]);
}

/** True when returned merchandise equals the original sale merchandise (full-line or full-order return). */
function isFullMerchandiseReturn(sale, itemMerchandise) {
  const saleAmount = Math.abs(parseOrderMoneyField(sale?.transaction_amount));
  const merch = Math.abs(Number(itemMerchandise) || 0);
  if (!saleAmount || !merch) return false;
  return merch >= saleAmount - 0.02;
}

/** Customer credit for a return row: merchandise + tax + shipping (excludes non-refundable card fees). */
function resolveReturnCustomerCreditTotal(row) {
  if (!row || typeof row !== "object") return 0;
  const amount = Math.abs(parseOrderMoneyField(row.transaction_amount));
  const taxes = Math.abs(parseOrderMoneyField(row.transaction_taxes));
  const shipping = Math.abs(parseOrderTransactionShipping(row, null) ?? parseReturnRefundShippingFromSource(row) ?? 0);
  const fromComponents = Math.round((amount + taxes + shipping) * 100) / 100;
  // List rows may omit transaction_shipping; transaction_total is refund_grand (authoritative when larger).
  // For pre-fix returns, component sum can exceed an under-credited transaction_total.
  const txnTotalAbs = Math.abs(parseOrderMoneyField(row.transaction_total));
  const creditAbs = Math.round(Math.max(fromComponents, txnTotalAbs) * 100) / 100;
  if (creditAbs > 0.01) return -creditAbs;
  return 0;
}

/** Customer-refundable order total (merchandise + tax + shipping; excludes non-refundable card fees). */
function orderRefundableCustomerTotal(sale) {
  const amount = Math.abs(parseOrderMoneyField(sale?.transaction_amount));
  const taxes = Math.abs(parseOrderMoneyField(sale?.transaction_taxes));
  const shipping = Math.abs(parseOrderTransactionShipping(sale, null) ?? 0);
  return Math.round((amount + taxes + shipping) * 100) / 100;
}

function formatOrderShippingCell(value, signedRows) {
  if (value == null || !Number.isFinite(value)) return ACCOUNT_SCREEN_DISPLAY_NA;
  return signedRows ? formatSignedOrderMoney(value) : formatOrderMoney(value);
}

function buildOrderDetailFinancialBreakdown(sale, returns, summary) {
  const saleAmount = parseOrderMoneyField(sale?.transaction_amount);
  const saleTaxes = parseOrderMoneyField(sale?.transaction_taxes);
  const saleShipping = parseOrderTransactionShipping(sale, summary) ?? 0;
  const saleFees = parseOrderMoneyField(sale?.transaction_fees);
  const saleTotal = parseOrderMoneyField(sale?.transaction_total) || parseOrderMoneyField(summary?.gross_total);

  let returnedAmount = 0;
  let returnedTaxes = 0;
  let returnedShipping = 0;
  let returnedFees = 0;
  let returnedTotal = 0;
  for (const ret of returns || []) {
    returnedAmount += parseOrderMoneyField(ret.transaction_amount);
    returnedTaxes += parseOrderMoneyField(ret.transaction_taxes);
    returnedShipping += parseOrderTransactionShipping(ret, null) ?? 0;
    returnedFees += parseOrderMoneyField(ret.transaction_fees);
    returnedTotal += parseOrderMoneyField(ret.transaction_total);
  }

  const hasReturns = (returns || []).length > 0;
  const netAmount = saleAmount + returnedAmount;
  const netTaxes = saleTaxes + returnedTaxes;
  const netShipping = saleShipping + returnedShipping;
  const netFees = saleFees + returnedFees;
  const netTotal = parseOrderMoneyField(summary?.net_total) || saleTotal + returnedTotal;

  // Seeking: buyer pays bounty — it is in transaction_total but not in transaction_amount.
  // Offering/product: bounty is seller-funded; paid ≈ merch+tax+ship+fees (do not show a buyer bounty line).
  const withoutBuyerBounty = Math.round((saleAmount + saleTaxes + saleShipping + saleFees) * 100) / 100;
  const paidGap = Math.round((saleTotal - withoutBuyerBounty) * 100) / 100;
  const orderBounty = resolveSaleOrderBountyPaid(sale);
  let buyerPaidBounty = 0;
  if (paidGap > 0.02) {
    if (orderBounty > 0 && Math.abs(orderBounty - paidGap) <= 0.05) buyerPaidBounty = orderBounty;
    else buyerPaidBounty = paidGap;
  }

  const tenders = resolveTransactionTenderBreakdown(sale, summary, saleTotal);

  return {
    saleAmount,
    saleTaxes,
    saleShipping,
    saleFees,
    saleTotal,
    buyerPaidBounty,
    giftCardAmount: tenders.giftCardAmount,
    giftCardsApplied: tenders.giftCardsApplied,
    walletAmount: tenders.walletAmount,
    cardAmount: tenders.cardAmount != null ? tenders.cardAmount : saleTotal,
    hasNonCardTender: tenders.hasNonCardTender,
    returnedAmount,
    returnedTaxes,
    returnedShipping,
    returnedFees,
    returnedTotal: parseOrderMoneyField(summary?.returned_total) || returnedTotal,
    netAmount,
    netTaxes,
    netShipping,
    netFees,
    netTotal,
    hasReturns,
  };
}

/** Reverse (return) money details for Return Details modal — amount, tax, fees, bounty, total. */
function mapPendingReturnItemsToLines(pendingItems, saleLines = []) {
  if (!Array.isArray(pendingItems) || !pendingItems.length) return [];
  const byUid = {};
  for (const line of saleLines || []) {
    const uid = String(line.ti_uid || line.transaction_item_uid || "").trim();
    if (uid) byUid[uid] = line;
  }
  return pendingItems
    .map((item) => {
      const uid = String(item.transaction_item_uid || item.ti_uid || "").trim();
      const base = byUid[uid] || {};
      const shippedReturnQty = Math.max(0, parseInt(item.return_shipped_qty, 10) || 0);
      const cancelUnshippedQty = Math.max(0, parseInt(item.cancel_unshipped_qty, 10) || 0);
      const explicitTotal = shippedReturnQty + cancelUnshippedQty;
      const qty = Math.max(1, parseInt(item.return_quantity ?? item.quantity ?? item.qty, 10) || explicitTotal || 1);
      const purchasedQty = Math.max(qty, parseInt(base.ti_bs_qty ?? base.purchased_qty ?? item.purchased_qty, 10) || qty);
      const itemName = resolveLineItemDisplayName(item) || resolveLineItemDisplayName(base) || "Item";
      return {
        ...base,
        ...item,
        ti_uid: uid || base.ti_uid,
        item_name: itemName,
        bs_service_name: item.bs_service_name || base.bs_service_name || (itemName !== "Item" ? itemName : undefined),
        ti_bs_id: item.ti_bs_id || base.ti_bs_id,
        ti_bs_cost: item.ti_bs_cost ?? base.ti_bs_cost,
        return_quantity: qty,
        ti_bs_qty: qty,
        return_shipped_qty: item.return_shipped_qty,
        cancel_unshipped_qty: item.cancel_unshipped_qty,
        purchased_qty: purchasedQty,
        ti_purchased_qty: purchasedQty,
      };
    })
    .filter((line) => line.ti_uid || resolveLineItemDisplayName(line));
}

function collectReturnDetailLines(orderDetail, scope = null) {
  const scoped = resolveScopedReturnDetail(orderDetail, scope || {});
  const sale = orderDetail?.sale || null;
  const saleLines = Array.isArray(sale?.lines) ? sale.lines : [];
  const sourceRow = scope?.sourceReturnRow && typeof scope.sourceReturnRow === "object" ? scope.sourceReturnRow : null;
  const lineScope = scope?.lineScope || resolveReturnListRowProductScope(sourceRow);

  const returns = scoped.hasScope ? scoped.matchedReturns : Array.isArray(orderDetail?.returns) ? orderDetail.returns : [];
  const fromReturns = [];
  for (const ret of returns) {
    for (const line of ret.lines || []) {
      fromReturns.push(line);
    }
  }
  if (fromReturns.length) return filterReturnDetailLinesByScope(fromReturns, lineScope);

  let pendingItems = [];
  if (scoped.hasScope) {
    pendingItems = (scoped.matchedPendings || []).flatMap((pending) => (Array.isArray(pending?.items) ? pending.items : []));
    if (!pendingItems.length && sourceRow) {
      pendingItems = collectItemsFromPendingReturns(sourceRow);
    }
  } else {
    pendingItems = orderDetail?.pending_return?.items || sale?.pending_return?.items || orderDetail?.pending_return_items || sale?.transaction_return_items || [];
  }
  pendingItems = filterReturnDetailLinesByScope(pendingItems, lineScope);
  const fromPending = mapPendingReturnItemsToLines(pendingItems, saleLines);
  if (fromPending.length) return fromPending;

  // When scoped to a specific return, never fall back to other returns / all marked lines.
  if (scoped.hasScope) return [];

  const markedReturned = saleLines.filter((line) => {
    const returnedQty = parseInt(line.returned_qty ?? line.return_quantity, 10);
    return Number.isFinite(returnedQty) && returnedQty > 0;
  });
  if (markedReturned.length) {
    return markedReturned.map((line) => ({
      ...line,
      return_quantity: Math.max(1, parseInt(line.returned_qty ?? line.return_quantity, 10) || 1),
      ti_bs_qty: Math.max(1, parseInt(line.returned_qty ?? line.return_quantity, 10) || 1),
    }));
  }

  // Do not fall back to the full order — that inflates reverse totals.
  return [];
}

/** Shipped-return vs pre-ship-cancel quantities on one pending return line. */
function parseReturnDetailLineSplit(line, saleLine = null) {
  if (!line || typeof line !== "object") return { shipped: 0, unshipped: 0, total: 0, splitKnown: false };
  const shipped = Math.max(0, parseInt(line.return_shipped_qty ?? line.ti_return_shipped_qty, 10) || 0);
  const unshipped = Math.max(0, parseInt(line.cancel_unshipped_qty ?? line.ti_cancel_unshipped_qty, 10) || 0);
  if (shipped > 0 || unshipped > 0) {
    return { shipped, unshipped, total: shipped + unshipped, splitKnown: true };
  }
  const total = Math.max(0, parseInt(line.return_quantity ?? line.ti_bs_qty ?? line.quantity, 10) || 0);
  if (total <= 0) return { shipped: 0, unshipped: 0, total: 0, splitKnown: false };
  if (saleLine && lineHasLeftSeller(saleLine)) {
    return { shipped: total, unshipped: 0, total, splitKnown: false };
  }
  if (saleLine && !lineHasLeftSeller(saleLine)) {
    return { shipped: 0, unshipped: total, total, splitKnown: false };
  }
  return { shipped: total, unshipped: 0, total, splitKnown: false };
}

/** Drop parent-level refund totals before FE splits one API row into return + cancel rows. */
function omitReturnLineParentMoneyFields(line) {
  if (!line || typeof line !== "object") return line;
  const {
    line_bounty_reclaim,
    line_bounty_paid,
    bounty_paid_reversed,
    bounty_paid,
    return_bounty,
    bounty_earned,
    tb_amount,
    line_bounty,
    bounty_refund,
    line_shipping_refund,
    shipping_refund,
    returned_shipping,
    refund_shipping,
    line_tax_refund,
    tax_refund,
    line_tax_amount,
    ti_line_tax_amount,
    returned_tax,
    line_merchandise_refund,
    line_refund_amount,
    line_merchandise,
    line_total_refund,
    merchandise_refund,
    money,
    ...rest
  } = line;
  const cleaned = { ...rest };
  if (money && typeof money === "object") {
    const {
      bounty,
      bounty_paid,
      bounty_reclaim,
      bounty_to_reclaim,
      bounty_paid_reversed,
      bounty_return,
      bounty_refund: moneyBountyRefund,
      shipping,
      shipping_refund: moneyShippingRefund,
      returned_shipping: moneyReturnedShipping,
      tax,
      tax_refund: moneyTaxRefund,
      merchandise,
      merchandise_refund,
      ...moneyRest
    } = money;
    if (Object.keys(moneyRest).length) cleaned.money = moneyRest;
  }
  return cleaned;
}

/** Expand raw return lines into separate return vs cancel rows for seller confirmation. */
function collectReturnDetailSplitLines(orderDetail, scope = null) {
  const rawLines = collectReturnDetailLines(orderDetail, scope);
  const saleLines = Array.isArray(orderDetail?.sale?.lines) ? orderDetail.sale.lines : [];
  const lineScope = scope?.lineScope || resolveReturnListRowProductScope(scope?.sourceReturnRow || null);
  const splitLines = [];
  for (const line of rawLines) {
    const tiUid = String(line.ti_uid || line.transaction_item_uid || "").trim();
    const saleLine = saleLines.find((row) => String(row?.ti_uid || row?.transaction_item_uid || "").trim() === tiUid) || null;
    const bePreSplit = line.return_kind === "return" || line.return_kind === "cancel";
    const split = parseReturnDetailLineSplit(line, saleLine);
    const isHybridSplit = !bePreSplit && split.shipped > 0 && split.unshipped > 0;
    const baseLine = isHybridSplit ? omitReturnLineParentMoneyFields(line) : line;

    if (bePreSplit) {
      splitLines.push({
        ...line,
        return_quantity: Math.max(1, parseInt(line.return_quantity ?? line.ti_bs_qty, 10) || split.total || 1),
        ti_bs_qty: Math.max(1, parseInt(line.return_quantity ?? line.ti_bs_qty, 10) || split.total || 1),
        _splitKey: String(line.row_uid || line.trr_line_uid || line._splitKey || `${tiUid || "line"}:${line.return_kind}`).trim(),
        parent_ti_uid: tiUid || null,
      });
      continue;
    }

    if (split.shipped > 0) {
      splitLines.push({
        ...baseLine,
        return_quantity: split.shipped,
        ti_bs_qty: split.shipped,
        return_kind: "return",
        return_shipped_qty: split.shipped,
        cancel_unshipped_qty: 0,
        _splitKey: `${tiUid || "line"}:return`,
        parent_ti_uid: tiUid || null,
      });
    }
    if (split.unshipped > 0) {
      splitLines.push({
        ...baseLine,
        return_quantity: split.unshipped,
        ti_bs_qty: split.unshipped,
        return_kind: "cancel",
        return_shipped_qty: 0,
        cancel_unshipped_qty: split.unshipped,
        _splitKey: `${tiUid || "line"}:cancel`,
        parent_ti_uid: tiUid || null,
      });
    }
    if (split.shipped === 0 && split.unshipped === 0 && split.total > 0) {
      const kind = saleLine && !lineHasLeftSeller(saleLine) ? "cancel" : "return";
      splitLines.push({
        ...line,
        return_quantity: split.total,
        ti_bs_qty: split.total,
        return_kind: kind,
        _splitKey: `${tiUid || "line"}:${kind}`,
        parent_ti_uid: tiUid || null,
      });
    }
  }
  return filterReturnDetailLinesByScope(splitLines, lineScope);
}

function analyzeReturnDetailSplit(returnItems) {
  const items = Array.isArray(returnItems) ? returnItems : [];
  let returnQty = 0;
  let cancelQty = 0;
  for (const item of items) {
    const qty = Math.max(0, parseInt(item.qty, 10) || 0);
    if (item.returnKind === "cancel") cancelQty += qty;
    else returnQty += qty;
  }
  const hasReturn = returnQty > 0;
  const hasCancel = cancelQty > 0;
  return {
    hasReturn,
    hasCancel,
    isHybrid: hasReturn && hasCancel,
    cancelOnly: hasCancel && !hasReturn,
    returnOnly: hasReturn && !hasCancel,
    returnQty,
    cancelQty,
  };
}

/** Seller receipt summary keyed by split row — for confirm payload / future backend sync. */
function buildReturnReceivedSplitSummary(returnItems, receivedKeys = []) {
  const receivedSet = new Set(receivedKeys || []);
  return (returnItems || []).map((item) => ({
    transaction_item_uid: String(item.line?.ti_uid || item.line?.transaction_item_uid || item.parentKey || "").trim() || null,
    return_kind: item.returnKind || null,
    qty: Math.max(0, parseInt(item.qty, 10) || 0),
    received: item.returnKind === "cancel" ? true : receivedSet.has(item.key),
  }));
}

/** Enriched return-line rows for Return Details (options, amounts, bounty). */
function buildReturnDetailDisplayItems(orderDetail, bountyRows = [], scope = null, _saleBountyPool = null, { splitByKind = true, isSellerView = false } = {}) {
  const sale = orderDetail?.sale || null;
  const transactionUid = String(sale?.transaction_uid || orderDetail?.order_uid || "").trim();
  const lines = splitByKind ? collectReturnDetailSplitLines(orderDetail, scope) : collectReturnDetailLines(orderDetail, scope);
  return lines.map((line, index) => {
    const parentKey = String(line.parent_ti_uid || line.ti_uid || line.transaction_item_uid || `return-line-${index}`).trim();
    const key = String(line._splitKey || parentKey).trim();
    const returnKind = line.return_kind === "cancel" ? "cancel" : line.return_kind === "return" ? "return" : null;
    const qty = Math.max(1, parseInt(line.return_quantity ?? line.ti_bs_qty, 10) || 1);
    const unitCost = Math.abs(parseFloat(line.ti_bs_cost ?? line.unit_cost ?? line.unit_price ?? 0) || 0);
    const baseCost = Math.abs(parseFloat(line.unit_price ?? line.ti_unit_price ?? line.base_cost ?? line.ti_bs_cost ?? unitCost) || 0);
    const lineMerchFromApi = resolveReturnLineMerchandiseFromApi(line);
    const lineTotalKnown = lineMerchFromApi != null;
    const lineTotal = lineMerchFromApi ?? 0;
    const lineTaxFromApi = resolveReturnLineTaxFromApi(line);
    const taxKnown = lineTaxFromApi != null;
    const choiceSource = line;
    const bountyAmounts = resolveReturnLineBountyAmounts(line, qty, bountyRows, transactionUid, 0, null, { isSellerView });
    const refundableShipping = getReturnLineRefundableShippingAmount(line, qty);
    const shippingKnown = refundableShipping != null;
    const lineBountyValue = isSellerView ? bountyAmounts.bountyPaidReversed : bountyAmounts.lineBounty;

    return {
      key,
      parentKey,
      returnKind,
      itemName: line.item_name || line.bs_service_name || "Item",
      description: line.item_name || line.bs_service_desc || line.bs_service_name || "Item",
      qty,
      unitCost,
      baseCost,
      lineTotal,
      lineTotalKnown,
      lineTax: taxKnown ? lineTaxFromApi : null,
      taxKnown,
      refundableShipping: shippingKnown ? refundableShipping : null,
      shippingKnown,
      lineBounty: lineBountyValue,
      bountyKnown: bountyAmounts.bountyKnown,
      earnedShare: bountyAmounts.earnedShare,
      bountyPaidReversed: bountyAmounts.bountyPaidReversed,
      bountyItemLabel: bountyAmounts.itemLabel,
      bountyShareLabel: bountyAmounts.shareLabel,
      choiceSource,
      specialInstructions: receiptLineSpecialInstructions(line),
      line,
    };
  });
}

/** Sum return-detail line money — every row must have API value or the total is unknown (NA). */
function sumReturnDetailItemsMoney(items, { isSellerView = false } = {}) {
  const rows = Array.isArray(items) ? items : [];
  if (!rows.length) {
    return {
      merchandise: null,
      tax: null,
      shipping: null,
      bounty: null,
      merchandiseKnown: false,
      taxKnown: false,
      shippingKnown: false,
      bountyKnown: false,
    };
  }
  const merchandiseKnown = rows.every((row) => row.lineTotalKnown);
  const taxKnown = rows.every((row) => row.taxKnown);
  const shippingKnown = rows.every((row) => row.shippingKnown);
  const bountyKnown = rows.every((row) => row.bountyKnown);
  return {
    merchandise: merchandiseKnown ? rows.reduce((sum, row) => sum + (Number(row.lineTotal) || 0), 0) : null,
    tax: taxKnown ? rows.reduce((sum, row) => sum + (Number(row.lineTax) || 0), 0) : null,
    shipping: shippingKnown ? rows.reduce((sum, row) => sum + (Number(row.refundableShipping) || 0), 0) : null,
    bounty: bountyKnown ? rows.reduce((sum, row) => sum + (Number(isSellerView ? row.bountyPaidReversed : row.lineBounty) || 0), 0) : null,
    merchandiseKnown,
    taxKnown,
    shippingKnown,
    bountyKnown,
  };
}

/**
 * Bounty reversed on a return — line sums or explicit pending_return.bounty_to_reclaim only (no order pool scaling).
 */
function resolveReverseTransactionBountyAmount({ items, itemBounty, pendingBountyExplicit, itemBountyKnown = true }) {
  const pending = Math.round(Math.abs(Number(pendingBountyExplicit) || 0) * 100) / 100;
  if (pending > 0) return { value: pending, known: true };
  const lineTotal = Math.round(Math.abs(Number(itemBounty) || 0) * 100) / 100;
  const hasReturnLineItems = Array.isArray(items) && items.length > 0;
  if (hasReturnLineItems && !itemBountyKnown) return { value: null, known: false };
  if (lineTotal > 0) return { value: lineTotal, known: true };
  if (hasReturnLineItems && itemBountyKnown) return { value: 0, known: true };
  return { value: null, known: false };
}

/**
 * Reverse totals for Return Details summary.
 * Pending/open returns: sum per-line API money only (no estimated_refund fallback).
 * Completed returns: refund_breakdown or returns[] transaction fields from API.
 */
function buildReverseTransactionFromReturnItems(items, sale, { refundBreakdown, returns, pendingReturn, refundTotalFallback = 0, isSellerView = false } = {}) {
  const asNegative = (n) => (n === 0 ? 0 : n == null ? null : -Math.abs(n));

  if (refundBreakdown && typeof refundBreakdown === "object") {
    const amountRaw = parseOrderMoneyField(refundBreakdown.amount ?? refundBreakdown.merchandise ?? refundBreakdown.transaction_amount);
    const taxesRaw = parseOrderMoneyField(refundBreakdown.taxes ?? refundBreakdown.transaction_taxes);
    const shippingRaw = parseEstimatedRefundShipping(refundBreakdown) ?? parseReturnRefundShippingFromSource(refundBreakdown);
    const bountyRaw = parseOrderMoneyField(refundBreakdown.bounty ?? refundBreakdown.bounty_paid ?? 0);
    const amount = amountRaw != null ? asNegative(amountRaw) : null;
    const taxes = taxesRaw != null ? asNegative(taxesRaw) : null;
    const shipping = shippingRaw != null ? asNegative(shippingRaw) : null;
    const bounty = bountyRaw != null && bountyRaw !== 0 ? asNegative(bountyRaw) : null;
    const totalAbs = Math.abs(amount || 0) + Math.abs(taxes || 0) + Math.abs(shipping || 0);
    return {
      amount,
      taxes,
      shipping,
      bounty,
      total: totalAbs > 0 ? asNegative(totalAbs) : null,
      amountKnown: amountRaw != null,
      taxesKnown: taxesRaw != null,
      shippingKnown: shippingRaw != null,
      bountyKnown: bountyRaw != null && bountyRaw !== 0,
      totalKnown: amountRaw != null && taxesRaw != null && shippingRaw != null,
      returnTxnUids: refundBreakdown.return_transaction_uid ? [String(refundBreakdown.return_transaction_uid)] : [],
      isEstimate: false,
    };
  }

  const returnRows = Array.isArray(returns) ? returns : [];
  if (returnRows.length > 0) {
    let amountRaw = 0;
    let taxesRaw = 0;
    let shippingRaw = 0;
    let bountyRaw = 0;
    let amountKnown = true;
    let taxesKnown = true;
    let shippingKnown = true;
    let bountyKnown = true;
    const txnIds = [];
    for (const ret of returnRows) {
      const rowAmount = parseOrderMoneyField(ret.transaction_amount);
      const rowTaxes = parseOrderMoneyField(ret.transaction_taxes);
      const rowShipping = parseReturnRefundShippingFromSource(ret) ?? parseOrderTransactionShipping(ret, null);
      const rowBounty = parseOrderMoneyField(ret.bounty_paid ?? ret.transaction_bounty ?? ret.total_bounty ?? ret.bounty);
      if (rowAmount == null) amountKnown = false;
      else amountRaw += rowAmount;
      if (rowTaxes == null) taxesKnown = false;
      else taxesRaw += rowTaxes;
      if (rowShipping == null) shippingKnown = false;
      else shippingRaw += rowShipping;
      if (rowBounty == null) bountyKnown = false;
      else bountyRaw += rowBounty;
      if (ret.transaction_uid) txnIds.push(String(ret.transaction_uid));
    }
    const lineSums = sumReturnDetailItemsMoney(items, { isSellerView });
    if (!amountKnown && lineSums.merchandiseKnown) {
      amountRaw = lineSums.merchandise;
      amountKnown = true;
    }
    const amount = amountKnown ? asNegative(amountRaw) : null;
    const taxes = taxesKnown ? asNegative(taxesRaw) : null;
    const shipping = shippingKnown ? asNegative(shippingRaw) : null;
    const bountyResolved = resolveReverseTransactionBountyAmount({
      items,
      itemBounty: lineSums.bounty,
      pendingBountyExplicit: bountyKnown ? Math.abs(bountyRaw) : null,
      itemBountyKnown: lineSums.bountyKnown,
    });
    const bounty = bountyResolved.known ? asNegative(bountyResolved.value) : null;
    let totalAbs = Math.abs(amount || 0) + Math.abs(taxes || 0) + Math.abs(shipping || 0);
    const refundTarget = refundTotalFallback > 0 ? Math.abs(refundTotalFallback) : 0;
    if (refundTarget > 0 && Math.abs(totalAbs - refundTarget) <= 0.02) {
      totalAbs = refundTarget;
    }
    return {
      amount,
      taxes,
      shipping,
      bounty,
      total: amountKnown && taxesKnown && shippingKnown ? asNegative(totalAbs) : null,
      amountKnown,
      taxesKnown,
      shippingKnown,
      bountyKnown: bountyResolved.known,
      totalKnown: amountKnown && taxesKnown && shippingKnown,
      returnTxnUids: txnIds,
      isEstimate: false,
    };
  }

  const lineSums = sumReturnDetailItemsMoney(items, { isSellerView });
  const pending = pendingReturn || sale?.pending_return || null;
  const pendingBountyExplicit = pending?.bounty_to_reclaim != null && String(pending.bounty_to_reclaim).trim() !== "" ? parseOrderMoneyField(pending.bounty_to_reclaim) : null;
  const bountyResolved = resolveReverseTransactionBountyAmount({
    items,
    itemBounty: lineSums.bounty,
    pendingBountyExplicit,
    itemBountyKnown: lineSums.bountyKnown,
  });

  const amount = lineSums.merchandiseKnown ? asNegative(lineSums.merchandise) : null;
  const taxes = lineSums.taxKnown ? asNegative(lineSums.tax) : null;
  const shipping = lineSums.shippingKnown ? asNegative(lineSums.shipping) : null;
  const bounty = bountyResolved.known ? asNegative(bountyResolved.value) : null;
  const totalKnown = lineSums.merchandiseKnown && lineSums.taxKnown && lineSums.shippingKnown;
  const totalAbs = totalKnown ? Math.abs(lineSums.merchandise) + Math.abs(lineSums.tax) + Math.abs(lineSums.shipping) : null;

  return {
    amount,
    taxes,
    shipping,
    bounty,
    total: totalKnown ? asNegative(totalAbs) : null,
    amountKnown: lineSums.merchandiseKnown,
    taxesKnown: lineSums.taxKnown,
    shippingKnown: lineSums.shippingKnown,
    bountyKnown: bountyResolved.known,
    totalKnown,
    returnTxnUids: [],
    isEstimate: !(String(sale?.refund_status || pending?.refund_status || "").toLowerCase() === "refunded"),
  };
}

function filterWalletLedgerEntriesForOrder(entries, orderUid) {
  const uid = String(orderUid || "").trim();
  if (!uid || !Array.isArray(entries)) return [];
  return entries.filter((entry) => {
    const txnUid = String(entry?.transaction_uid || "").trim();
    const entryOrderUid = String(entry?.order_uid || "").trim();
    const originalUid = String(entry?.transaction_original_uid || entry?.original_transaction_uid || "").trim();
    return txnUid === uid || entryOrderUid === uid || originalUid === uid;
  });
}

/** Refresh wallet ledger pending-shipment counts — API provides status_note; no client patching. */
function patchWalletLedgerEntriesPendingShipment(entries, _sale) {
  return entries;
}

function resolveOrderDetailBuyerLabel({ orderDetail, sale, walletLedgerEntries = [], purchaseListRow = null, isSellerView = false }) {
  for (const entry of walletLedgerEntries || []) {
    const fromLedger = walletLedgerCounterpartyLabel(entry);
    if (fromLedger) return fromLedger;
  }
  const src = sale || orderDetail || {};
  const list = purchaseListRow && typeof purchaseListRow === "object" ? purchaseListRow : {};

  if (isSellerView) {
    const buyer = String(
      src.purchaser_name || src.buyer_name || src.transaction_profile_name || src.profile_name || src.customer_name || src.buyer_profile_name || list.purchaser_name || list.buyer_name || "",
    ).trim();
    if (buyer) return buyer;
    const shipping = extractShippingAddress(sale) || extractShippingAddress(orderDetail);
    if (shipping) {
      const name = [shipping.first_name, shipping.last_name].filter(Boolean).join(" ").trim();
      if (name) return name;
    }
    return String(src.transaction_profile_id || orderDetail?.transaction_profile_id || list.transaction_profile_id || "").trim();
  }

  // Buyer / personal purchases: show the other party (seller / helper), not the buyer.
  const seller = String(
    src.seller_name ||
      src.business_name ||
      src.transaction_business_name ||
      src.seller_profile_name ||
      src.recommended_profile_name ||
      list.business_name ||
      list.transaction_business_name ||
      list.seller_name ||
      list.seller_profile_name ||
      "",
  ).trim();
  if (seller) return seller;
  return String(src.transaction_business_id || list.transaction_business_id || list.seller_id || "").trim();
}

/** Order Details subtitle: `500-000702. 8/03. PM Test28` */
function formatOrderDetailModalSubtitle({ orderUid, orderDetail, sale, buyerLabel }) {
  const id = String(orderDetail?.order_uid || orderUid || "—").trim();
  const parts = [id];
  const date = sale?.transaction_datetime ? parseTransactionDateTime({ transaction_datetime: sale.transaction_datetime }) : null;
  if (date) {
    parts.push(`${date.getMonth() + 1}/${String(date.getDate()).padStart(2, "0")}`);
  }
  const name = String(buyerLabel || "").trim();
  if (name) parts.push(name);
  return parts.join(". ");
}

function resolveOrderDetailPendingReturn(orderDetail, listRow = null, ledgerEntry = null) {
  if (!orderDetail || typeof orderDetail !== "object") return null;
  const sale = orderDetail.sale || null;
  const pendingReturns =
    (Array.isArray(orderDetail.pending_returns) && orderDetail.pending_returns.length ? orderDetail.pending_returns : null) ||
    (Array.isArray(sale?.pending_returns) && sale.pending_returns.length ? sale.pending_returns : null) ||
    null;
  const candidates = pendingReturns?.length ? pendingReturns : [orderDetail.pending_return, sale?.pending_return].filter((entry) => entry && typeof entry === "object");
  if (!candidates.length) return null;
  if (listRow) {
    const matched = candidates.find((pendingReturn) => pendingReturnAppliesToListRow(pendingReturn, listRow));
    if (matched) return matched;
  }
  if (ledgerEntry) {
    const exact = candidates.filter((pendingReturn) => pendingReturnMatchesWalletLedgerEntry(pendingReturn, ledgerEntry, { exact: true }));
    if (exact.length === 1) return exact[0];
    const scoped = candidates.filter((pendingReturn) => pendingReturnMatchesWalletLedgerEntry(pendingReturn, ledgerEntry));
    if (scoped.length === 1) return scoped[0];
    if (scoped.length > 1) return scoped[0];
  }
  return candidates[0] || null;
}

/** Match pending_return scope to a wallet-ledger sale-proceeds entry (via entry.lines ti_uid). */
function pendingReturnMatchesWalletLedgerEntry(pendingReturn, entry, { exact = false } = {}) {
  if (!pendingReturn || !entry || typeof pendingReturn !== "object") return false;
  const ledgerTiUids = new Set((Array.isArray(entry.lines) ? entry.lines : []).map((line) => String(line?.ti_uid || line?.transaction_item_uid || "").trim()).filter(Boolean));
  if (!ledgerTiUids.size) return false;
  const items = Array.isArray(pendingReturn.items) ? pendingReturn.items : [];
  const itemTiUids = items.map((item) => String(item.ti_uid || item.transaction_item_uid || "").trim()).filter(Boolean);
  if (!itemTiUids.length) return false;
  if (!itemTiUids.every((uid) => ledgerTiUids.has(uid))) return false;
  if (exact) return itemTiUids.length === ledgerTiUids.size;
  return true;
}

/** Seller list row for the product scoped on a wallet-ledger entry (for Order Details highlight). */
function resolvePurchaseListRowFromWalletLedgerEntry(entry, sellerLines, orderUid) {
  const uid = String(orderUid || entry?.transaction_uid || "").trim();
  if (!entry || !uid || !Array.isArray(sellerLines)) return null;
  const ledgerLines = Array.isArray(entry.lines) ? entry.lines : [];
  const findRowForTi = (tiUid) => {
    const fromSellerList =
      sellerLines.find((row) => {
        if (isReturnListRow(row) || isPendingReturnListRow(row)) return false;
        const rowOrder = resolveListRowOrderUid(row);
        if (rowOrder !== uid && rowOrder !== "—") return false;
        return String(row.ti_uid || row.transaction_item_uid || "").trim() === tiUid;
      }) || null;
    if (fromSellerList) return fromSellerList;
    return sellerLines.find((row) => String(row?.ti_uid || row?.transaction_item_uid || "").trim() === tiUid) || null;
  };

  const tiUids = [...new Set(ledgerLines.map((line) => String(line?.ti_uid || line?.transaction_item_uid || "").trim()).filter(Boolean))];
  if (tiUids.length === 1) return findRowForTi(tiUids[0]);

  for (const ledgerLine of ledgerLines) {
    const merch = Math.abs(parseWalletLedgerEntryMoney(ledgerLine, ["merchandise_amount", "line_total", "amount"]) ?? 0);
    if (merch <= 0) continue;
    const tiUid = String(ledgerLine?.ti_uid || ledgerLine?.transaction_item_uid || "").trim();
    if (!tiUid) continue;
    const match = findRowForTi(tiUid);
    if (match) return match;
  }
  return tiUids.length ? findRowForTi(tiUids[0]) : null;
}

function sumPendingReturnItemsShipping(items) {
  if (!Array.isArray(items) || !items.length) return null;
  let total = 0;
  let anyKnown = false;
  for (const item of items) {
    const lineShip = parseReturnRefundShippingFromSource(item, ["line_shipping_refund", "shipping_refund", "returned_shipping", "refund_shipping"]);
    if (lineShip != null) {
      total += lineShip;
      anyKnown = true;
    }
  }
  return anyKnown ? Math.round(total * 100) / 100 : null;
}

function collectAllOrderDetailPendingReturns(orderDetail) {
  if (!orderDetail || typeof orderDetail !== "object") return [];
  const sale = orderDetail.sale || null;
  const raw = [
    ...(Array.isArray(orderDetail.pending_returns) ? orderDetail.pending_returns : []),
    ...(Array.isArray(sale?.pending_returns) ? sale.pending_returns : []),
    orderDetail.pending_return,
    sale?.pending_return,
  ].filter((entry) => entry && typeof entry === "object");
  const seen = new Set();
  return raw.filter((entry) => {
    const key = String(entry.trr_uid || entry.return_request_uid || entry.pending_return_uid || JSON.stringify(entry.items?.map((i) => i.ti_uid) || [])).trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sumPendingReturnItemMoney(items, sale, saleLine = null) {
  const saleLines = Array.isArray(sale?.lines) ? sale.lines : [];
  let merchandise = 0;
  let tax = 0;
  let shipping = 0;
  let bounty = 0;
  let merchandiseKnown = items.length > 0;
  let taxKnown = items.length > 0;
  let shippingKnown = items.length > 0;
  let bountyKnown = items.length > 0;

  for (const item of items) {
    const uid = String(item.ti_uid || item.transaction_item_uid || "").trim();
    const orderLine = saleLines.find((line) => String(line?.ti_uid || line?.transaction_item_uid || "").trim() === uid) || saleLine || item;

    const merch = parseAccountScreenLineMoneyField(item, ["line_merchandise_refund", "line_refund_amount", "line_merchandise", "merchandise_refund"]);
    if (merch != null) merchandise += merch;
    else merchandiseKnown = false;

    const lineTax = parseAccountScreenLineMoneyField(item, ["line_tax_refund", "tax_refund", "line_tax_amount", "ti_line_tax_amount"]);
    if (lineTax != null) tax += lineTax;
    else taxKnown = false;

    const lineShip = parseReturnRefundShippingFromSource(item, ["line_shipping_refund", "shipping_refund", "returned_shipping", "refund_shipping"]);
    if (lineShip != null) shipping += lineShip;
    else shippingKnown = false;

    const lineBounty = parseAccountScreenLineMoneyField(item, ["line_bounty_reclaim", "line_bounty_paid", "return_bounty", "bounty_paid_reversed", "bounty_paid"]);
    if (lineBounty != null) bounty += lineBounty;
    else bountyKnown = false;
  }

  const total = merchandiseKnown && taxKnown && shippingKnown ? Math.round((merchandise + tax + shipping) * 100) / 100 : null;
  return { merchandise, tax, shipping, bounty, total, merchandiseKnown, taxKnown, shippingKnown, bountyKnown, totalKnown: total != null };
}

/** Pending-return buyer refund display — line sums when scoped to one product; order estimate otherwise. */
function resolvePendingReturnSummaryDisplay(pendingReturn, { saleLine = null, sale = null } = {}) {
  if (!pendingReturn || typeof pendingReturn !== "object") {
    return { subtotal: null, taxes: null, shipping: null, total: null, bounty: null };
  }
  let items = Array.isArray(pendingReturn.items) ? pendingReturn.items : [];
  if (saleLine) {
    items = items.filter((item) => orderDetailLineMatchesListRow(item, saleLine));
    if (!items.length) return null;
    const lineSums = sumPendingReturnItemMoney(items, sale, saleLine);
    return {
      subtotal: lineSums.merchandiseKnown ? lineSums.merchandise : null,
      taxes: lineSums.taxKnown ? lineSums.tax : null,
      shipping: lineSums.shippingKnown ? lineSums.shipping : null,
      total: lineSums.totalKnown ? lineSums.total : null,
      bounty: lineSums.bountyKnown ? lineSums.bounty : null,
    };
  }

  const estimated = pendingReturn.estimated_refund || {};
  const subtotal = parseOrderMoneyField(estimated.subtotal);
  const taxes = parseOrderMoneyField(estimated.taxes ?? estimated.transaction_taxes);
  let shipping = parseOrderMoneyField(estimated.shipping_refund ?? estimated.returned_shipping ?? estimated.shipping);
  const lineShipping = sumPendingReturnItemsShipping(items);
  if ((shipping == null || shipping === 0) && lineShipping != null) shipping = lineShipping;

  const apiTotal = parseOrderMoneyField(estimated.total ?? estimated.total_customer_credit ?? pendingReturn.estimated_total ?? pendingReturn.total);
  const total = apiTotal;
  const bounty = parseOrderMoneyField(pendingReturn.bounty_to_reclaim);
  return { subtotal, taxes, shipping, total, bounty };
}

function resolvePendingReturnUnitsForSaleLine(pendingReturns, saleLine) {
  let shipped = 0;
  let cancelled = 0;
  for (const pendingReturn of pendingReturns || []) {
    for (const item of pendingReturn.items || []) {
      if (!orderDetailLineMatchesListRow(item, saleLine)) continue;
      shipped += Math.max(0, parseInt(item.return_shipped_qty, 10) || 0);
      cancelled += Math.max(0, parseInt(item.cancel_unshipped_qty, 10) || 0);
    }
  }
  return { shipped, cancelled, total: shipped + cancelled };
}

/** Match a wallet-ledger sale-proceeds row to one order line (ti_uid, or return/verify merchandise signature). */
function walletLedgerEntryMatchesSaleLine(entry, saleLine, sale, pendingReturns = []) {
  if (!entry || !saleLine) return false;
  const saleTi = String(saleLine.ti_uid || saleLine.transaction_item_uid || "").trim();
  const ledgerLines = Array.isArray(entry.lines) ? entry.lines : [];
  const ledgerTiUids = ledgerLines.map((line) => String(line?.ti_uid || line?.transaction_item_uid || "").trim()).filter(Boolean);
  if (saleTi && ledgerTiUids.length) {
    if (ledgerTiUids.includes(saleTi)) return true;
    if (ledgerTiUids.length === 1 && ledgerTiUids[0] !== saleTi) return false;
  }

  const entryMerch = Math.abs(
    resolveWalletLedgerEntryMerchandiseAmount(entry) ?? ledgerLines.reduce((sum, line) => sum + Math.abs(parseWalletLedgerEntryMoney(line, ["merchandise_amount", "line_total", "amount"]) ?? 0), 0),
  );
  if (entryMerch <= 0) return false;

  const unit = Math.abs(getReceiptLineUnitPrice(saleLine) || parseFloat(saleLine.ti_bs_cost) || 0);
  if (unit <= 0) return false;

  const { shipped, cancelled, total: returnUnits } = resolvePendingReturnUnitsForSaleLine(pendingReturns, saleLine);
  if (returnUnits > 0 && Math.abs(returnUnits * unit - entryMerch) < 0.02) return true;

  const purchasedQty = Math.max(1, parseInt(saleLine.ti_bs_qty, 10) || 1);
  if (parsePrice(entry.amount) > 0) {
    if (Math.abs(unit - entryMerch) < 0.02) return true;
    if (Math.abs(purchasedQty * unit - entryMerch) < 0.02) return false;
    const impliedQty = Math.round(entryMerch / unit);
    if (impliedQty > 0 && impliedQty <= purchasedQty && Math.abs(impliedQty * unit - entryMerch) < 0.02) return true;
  }

  if (parsePrice(entry.amount) < 0 && shipped > 0 && Math.abs(shipped * unit - entryMerch) < 0.02) return true;
  if (parsePrice(entry.amount) < 0 && cancelled > 0 && Math.abs(cancelled * unit - entryMerch) < 0.02) return true;

  return false;
}

function resolveOrderDetailFocusTiUid({ purchaseListRow, focusLedgerEntry, saleLines, orderDetail }) {
  const pendingReturns = collectAllOrderDetailPendingReturns(orderDetail);
  const sale = orderDetail?.sale || null;

  if (focusLedgerEntry && Array.isArray(saleLines) && saleLines.length) {
    const matches = saleLines.filter((line) => walletLedgerEntryMatchesSaleLine(focusLedgerEntry, line, sale, pendingReturns));
    if (matches.length === 1) return String(matches[0].ti_uid || matches[0].transaction_item_uid || "").trim();
    if (matches.length > 1) {
      const fromRow = String(purchaseListRow?.ti_uid || purchaseListRow?.transaction_item_uid || "").trim();
      if (fromRow && matches.some((line) => String(line.ti_uid || line.transaction_item_uid || "").trim() === fromRow)) return fromRow;
    }
  }

  const fromRow = String(purchaseListRow?.ti_uid || purchaseListRow?.transaction_item_uid || "").trim();
  if (fromRow) return fromRow;

  const fromBs = String(purchaseListRow?.ti_bs_id || purchaseListRow?.bs_uid || "").trim();
  if (fromBs && Array.isArray(saleLines)) {
    const match = saleLines.find((line) => String(line.ti_bs_id || line.bs_uid || "").trim() === fromBs);
    if (match) return String(match.ti_uid || match.transaction_item_uid || "").trim();
  }
  return null;
}

function resolveScopedPendingReturnForSaleLine(orderDetail, saleLine) {
  if (!orderDetail || !saleLine) return null;
  const pendingReturns = collectAllOrderDetailPendingReturns(orderDetail);
  for (const pendingReturn of pendingReturns) {
    if (String(pendingReturn.refund_status || "").toLowerCase() !== "pending") continue;
    const items = (pendingReturn.items || []).filter((item) => orderDetailLineMatchesListRow(item, saleLine));
    if (!items.length) continue;
    return { ...pendingReturn, items };
  }
  return null;
}

function filterWalletLedgerEntriesForSaleLine(entries, saleLine, sale, pendingReturns = []) {
  if (!Array.isArray(entries) || !saleLine) return [];
  return entries.filter((entry) => walletLedgerEntryMatchesSaleLine(entry, saleLine, sale, pendingReturns));
}

/** True when a pending-return estimate includes the seller list row the user clicked. */
function pendingReturnAppliesToListRow(pendingReturn, listRow) {
  if (!pendingReturn || !listRow || typeof listRow !== "object") return false;
  if (isReturnListRow(listRow) || isPendingReturnListRow(listRow)) return true;
  const items = Array.isArray(pendingReturn.items) ? pendingReturn.items : [];
  if (!items.length) return true;
  return items.some((item) => orderDetailLineMatchesListRow(item, listRow));
}

function OrderDetailPendingReturnSummary({ pendingReturn, darkMode, highlighted = false, saleLine = null, sale = null, embedded = false }) {
  if (!pendingReturn || typeof pendingReturn !== "object") return null;
  const items = saleLine
    ? (Array.isArray(pendingReturn.items) ? pendingReturn.items : []).filter((item) => orderDetailLineMatchesListRow(item, saleLine))
    : Array.isArray(pendingReturn.items)
      ? pendingReturn.items
      : [];
  const summary = resolvePendingReturnSummaryDisplay(pendingReturn, { saleLine, sale });
  if (!summary || (saleLine && !items.length)) return null;
  const { subtotal, taxes, shipping, total, bounty } = summary;
  const labelStyle = [styles.orderDetailSectionText, darkMode && { color: "#ddd" }];
  const valueStyle = [styles.orderDetailSummaryValue, darkMode && { color: "#eee" }];
  const row = (label, value, { signed = false } = {}) => (
    <View style={styles.orderDetailSummaryRow} key={label}>
      <Text style={labelStyle}>{label}</Text>
      <Text style={[...valueStyle, signed && Number.isFinite(parseFloat(value)) && parseFloat(value) < 0 && { color: "#B71C1C" }]}>
        {value == null || !Number.isFinite(parseFloat(value)) ? ACCOUNT_SCREEN_DISPLAY_NA : signed ? formatSignedOrderMoney(value) : formatOrderMoney(value)}
      </Text>
    </View>
  );

  return (
    <View
      style={[
        embedded ? { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: darkMode ? "#444" : "#eee" } : styles.orderDetailSummaryCard,
        !embedded && darkMode && styles.orderDetailSectionCardDark,
        !embedded && { marginTop: 12 },
        !embedded && highlighted && { backgroundColor: darkMode ? "#3a2a2a" : "#fff8f8" },
      ]}
    >
      <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>Pending return (buyer refund estimate)</Text>
      <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }]}>
        This is what the buyer will be refunded if the return is confirmed. It is separate from your sale-proceeds wallet adjustment below.
      </Text>
      {items.map((item, index) => {
        const hasShippedField = item.return_shipped_qty != null && String(item.return_shipped_qty).trim() !== "";
        const hasCancelField = item.cancel_unshipped_qty != null && String(item.cancel_unshipped_qty).trim() !== "";
        const shipped = hasShippedField ? Math.max(0, parseInt(item.return_shipped_qty, 10) || 0) : null;
        const cancelled = hasCancelField ? Math.max(0, parseInt(item.cancel_unshipped_qty, 10) || 0) : null;
        let splitLabel = ACCOUNT_SCREEN_DISPLAY_NA;
        if (hasShippedField || hasCancelField) {
          const parts = [];
          if (shipped > 0) parts.push(`${shipped} returning`);
          if (cancelled > 0) parts.push(`${cancelled} cancelling`);
          splitLabel = parts.length ? parts.join(", ") : "0 unit(s)";
        } else {
          const total = parseInt(item.return_quantity, 10);
          if (Number.isFinite(total) && total > 0) splitLabel = `${total} unit(s)`;
        }
        return (
          <Text key={`pending-item-${index}`} style={[styles.orderDetailSectionText, darkMode && { color: "#ddd" }, { marginTop: index === 0 ? 8 : 4 }]}>
            {splitLabel}
          </Text>
        );
      })}
      {row("Returned items", subtotal != null && subtotal > 0 ? -Math.abs(subtotal) : null, { signed: true })}
      {row("Sales tax", taxes != null && taxes > 0 ? -Math.abs(taxes) : null, { signed: true })}
      {row("Shipping", shipping != null ? (shipping > 0 ? -Math.abs(shipping) : 0) : null, { signed: true })}
      <View style={[styles.orderDetailSummaryRow, styles.orderDetailSummaryRowTotal]}>
        <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>Refund total</Text>
        <Text style={[styles.orderDetailSummaryValue, styles.orderDetailSummaryNet, { color: "#B71C1C" }]}>
          {total != null && total > 0 ? formatSignedOrderMoney(-Math.abs(total)) : ACCOUNT_SCREEN_DISPLAY_NA}
        </Text>
      </View>
      {row("Bounty reversed", bounty != null && bounty > 0 ? -Math.abs(bounty) : null, { signed: true })}
    </View>
  );
}

/** Wallet ledger status note — explicit API field only (no description parsing). */
function walletLedgerEntryStatusNote(entry) {
  return String(entry?.status_note ?? entry?.entry_status_note ?? "").trim();
}

function walletLedgerCounterpartyLabel(entry) {
  return String(entry?.counterparty_name ?? entry?.counterparty_label ?? entry?.counterparty ?? "").trim();
}

function isWalletLedgerSaleProceedsEntry(entry) {
  if (!entry || typeof entry !== "object") return false;
  const type = String(entry.entry_type || "")
    .trim()
    .toLowerCase();
  return type === "sale_proceeds" || type.startsWith("sale_proceeds_");
}

/** Status notes from wallet ledger sale-proceeds rows (API status_note field). */
function resolveOrderDetailSaleProceedsStatusNotes(walletLedgerEntries) {
  if (!Array.isArray(walletLedgerEntries)) return [];
  const notes = [];
  const seen = new Set();
  for (const entry of walletLedgerEntries) {
    if (!isWalletLedgerSaleProceedsEntry(entry)) continue;
    const statusNote = walletLedgerEntryStatusNote(entry);
    if (!statusNote || seen.has(statusNote)) continue;
    seen.add(statusNote);
    notes.push({
      entryId: entry.entry_id || null,
      statusNote,
      availability: entry.availability || null,
    });
  }
  return notes;
}

function computeWalletLedgerItemizedTotal({ merchandiseTotal, taxTotal, shippingTotal, bountyAbs, isSellerView }) {
  const tax = Math.abs(Number(taxTotal) || 0);
  const shipping = Math.abs(Number(shippingTotal) || 0);
  const bounty = isSellerView ? Math.abs(Number(bountyAbs) || 0) : 0;
  return Math.round((merchandiseTotal + tax + shipping - bounty) * 100) / 100;
}

/** Itemized wallet-ledger breakdown from ledger entry fields only (missing fields → 0). */
function buildWalletLedgerProceedsBreakdown({ sale, entry, isSellerView = true }) {
  const statusNote = walletLedgerEntryStatusNote(entry);
  const ledgerAmount = Math.round(parsePrice(entry?.amount) * 100) / 100;
  const merchandiseRows = resolveWalletLedgerMerchandiseRows(entry, sale, statusNote);
  const merchandiseTotal = Math.round(merchandiseRows.reduce((sum, row) => sum + row.total, 0) * 100) / 100;
  const taxTotal = Math.abs(resolveWalletLedgerEntryTaxAmount(entry) ?? 0);
  const shippingTotal = Math.abs(resolveWalletLedgerEntryShippingAmount(entry) ?? 0);
  const bountyRaw = parseWalletLedgerEntryMoney(entry, ["bounty_amount"]);
  const bountyAbs = isSellerView && bountyRaw != null ? Math.abs(bountyRaw) : 0;
  const computedTotal = computeWalletLedgerItemizedTotal({
    merchandiseTotal,
    taxTotal,
    shippingTotal,
    bountyAbs,
    isSellerView,
  });

  return {
    merchandiseRows,
    shippingTotal,
    taxTotal,
    isSellerView,
    bounty:
      isSellerView && bountyAbs > 0
        ? {
            description: "Bounty",
            total: -bountyAbs,
          }
        : null,
    computedTotal,
    ledgerAmount,
  };
}

function OrderDetailWalletLedgerBreakdownTable({ breakdown, darkMode }) {
  if (!breakdown) return null;
  const { merchandiseRows, shippingTotal, taxTotal, bounty, computedTotal, ledgerAmount } = breakdown;
  const headerColor = darkMode ? "#ccc" : "#555";
  const cellColor = darkMode ? "#ddd" : "#333";
  const metaColor = darkMode ? "#aaa" : "#777";
  const borderColor = darkMode ? "#444" : "#ddd";

  const col = {
    desc: { flex: 1.6, paddingRight: 6 },
    qty: { width: 36, textAlign: "right" },
    unit: { width: 72, textAlign: "right", paddingHorizontal: 4 },
    total: { width: 72, textAlign: "right" },
  };

  const Header = () => (
    <View style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: borderColor, paddingBottom: 4, marginBottom: 4 }}>
      <Text style={{ ...col.desc, fontSize: 11, fontWeight: "700", color: headerColor }}>Description</Text>
      <Text style={{ ...col.qty, fontSize: 11, fontWeight: "700", color: headerColor }}>Qty</Text>
      <Text style={{ ...col.unit, fontSize: 11, fontWeight: "700", color: headerColor }}>Unit Cost</Text>
      <Text style={{ ...col.total, fontSize: 11, fontWeight: "700", color: headerColor }}>Total</Text>
    </View>
  );

  const DataRow = ({ description, qty, unitCost, total, statusNote, emphasize = false }) => (
    <View style={{ marginBottom: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
        <Text style={{ ...col.desc, fontSize: 12, color: cellColor, fontWeight: emphasize ? "700" : "400" }} numberOfLines={3}>
          {description}
        </Text>
        <Text style={{ ...col.qty, fontSize: 12, color: cellColor, fontWeight: emphasize ? "700" : "400" }}>{qty != null && qty !== "" ? qty : ""}</Text>
        <Text style={{ ...col.unit, fontSize: 12, color: cellColor, fontWeight: emphasize ? "700" : "400" }}>
          {unitCost != null && unitCost !== "" ? (Number(unitCost) < 0 ? formatSignedOrderMoney(unitCost) : formatOrderMoney(unitCost)) : ""}
        </Text>
        <Text style={{ ...col.total, fontSize: 12, color: total < 0 ? "#B71C1C" : cellColor, fontWeight: emphasize ? "700" : "600" }}>
          {total != null && total !== "" ? formatSignedOrderMoney(total) : ""}
        </Text>
      </View>
      {statusNote ? (
        <Text style={{ fontSize: 10, color: metaColor, fontStyle: "italic", marginTop: 2, paddingLeft: 2 }} numberOfLines={3}>
          {statusNote}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View style={{ marginTop: 8 }}>
      <Header />
      {merchandiseRows.map((row) => (
        <DataRow key={row.key} description={row.description} qty={row.qty} unitCost={row.unitCost} total={row.total} statusNote={row.statusNote} />
      ))}
      {taxTotal > 0 ? <DataRow description='Sales tax' total={taxTotal} /> : null}
      {shippingTotal > 0 ? <DataRow description='Shipping' total={shippingTotal} /> : null}
      {bounty ? <DataRow description={bounty.description} total={bounty.total} /> : null}
      <View style={{ borderTopWidth: 1, borderTopColor: borderColor, marginTop: 4, paddingTop: 6 }}>
        <DataRow description='Total' total={ledgerAmount ?? computedTotal} emphasize />
      </View>
      {(() => {
        const signedComputed = ledgerAmount < 0 ? -Math.abs(computedTotal) : computedTotal;
        const hasLedgerAmount = ledgerAmount != null && Number.isFinite(ledgerAmount);
        const hasMismatch = hasLedgerAmount && Math.abs(signedComputed - ledgerAmount) > 0.02;
        if (hasMismatch) {
          return (
            <Text style={{ fontSize: 10, color: "#B71C1C", marginTop: 4 }}>
              Itemized total ({formatSignedOrderMoney(signedComputed)}) differs from ledger entry ({formatSignedOrderMoney(ledgerAmount)}).
            </Text>
          );
        }
        if (hasLedgerAmount) {
          return (
            <Text style={{ fontSize: 10, color: "#18884A", marginTop: 4 }}>
              Merchandise + tax + shipping{bounty ? " − bounty" : ""} matches ledger entry ({formatSignedOrderMoney(ledgerAmount)}).
            </Text>
          );
        }
        return null;
      })()}
    </View>
  );
}

function OrderDetailWalletLedgerSummary({
  entries,
  highlightEntryId,
  darkMode,
  sale,
  bountyRows = [],
  transactionUid = "",
  saleBountyPaid = 0,
  salePurchasedQty = null,
  isSellerView = true,
  embedded = false,
}) {
  if (!Array.isArray(entries) || !entries.length) return null;
  const labelStyle = [styles.orderDetailSectionText, darkMode && { color: "#ddd" }];
  const valueStyle = [styles.orderDetailSummaryValue, darkMode && { color: "#eee" }];

  return (
    <View
      style={[
        embedded ? { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: darkMode ? "#444" : "#eee" } : styles.orderDetailSummaryCard,
        !embedded && darkMode && styles.orderDetailSectionCardDark,
        !embedded && { marginTop: 12 },
      ]}
    >
      <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>{isSellerView ? "Wallet ledger (your sale proceeds)" : "Wallet ledger"}</Text>
      <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }]}>
        {isSellerView
          ? "Itemized below is how your sale proceeds are calculated. Product-specific pending returns are listed below."
          : "Itemized below is how this wallet entry is calculated (items + tax + shipping). Bounty is tracked separately in your wallet."}
      </Text>
      {entries.map((entry, index) => {
        const isHighlight = highlightEntryId != null && String(entry.entry_id || "") === String(highlightEntryId);
        const amount = parsePrice(entry.amount);
        const signed = amount < 0 ? amount : amount > 0 ? amount : 0;
        const entryType = String(entry?.entry_type || "").toLowerCase();
        const canItemize = sale && entryType.startsWith("sale_proceeds");
        const breakdown = canItemize
          ? buildWalletLedgerProceedsBreakdown({
              sale,
              bountyRows,
              transactionUid,
              saleBountyPaid,
              salePurchasedQty,
              entry,
              isSellerView,
            })
          : null;

        return (
          <View
            key={entry.entry_id || `wallet-entry-${index}`}
            style={[
              { marginTop: index === 0 ? 8 : 14, paddingTop: index === 0 ? 0 : 10, borderTopWidth: index === 0 ? 0 : 1, borderTopColor: darkMode ? "#444" : "#eee" },
              isHighlight && { backgroundColor: darkMode ? "#3a2a2a" : "#fff8f8", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 4 },
            ]}
          >
            <View style={[styles.orderDetailSummaryRow, { alignItems: "flex-start", paddingVertical: breakdown ? 4 : 6 }]}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={[labelStyle, { fontWeight: isHighlight ? "600" : "400" }]} numberOfLines={4}>
                  {entry.description || entry.entry_type_label || "Sale proceeds"}
                </Text>
                <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }, { marginTop: 2 }]}>
                  {entry.entry_type_label || entry.entry_type || "—"} · {entry.availability || "—"}
                </Text>
              </View>
              <Text style={[...valueStyle, signed < 0 && { color: "#B71C1C" }, signed > 0 && { color: "#2e7d32" }]}>{formatSignedOrderMoney(signed)}</Text>
            </View>
            {breakdown ? <OrderDetailWalletLedgerBreakdownTable breakdown={breakdown} darkMode={darkMode} /> : null}
          </View>
        );
      })}
    </View>
  );
}

function OrderDetailFinancialSummary({ sale, returns, summary, darkMode }) {
  const breakdown = buildOrderDetailFinancialBreakdown(sale, returns, summary);
  const labelStyle = [styles.orderDetailSectionText, darkMode && { color: "#ddd" }];
  const valueStyle = [styles.orderDetailSummaryValue, darkMode && { color: "#eee" }];
  const sectionTitle = (text) => <Text style={[styles.orderDetailSummarySectionLabel, darkMode && { color: "#aaa" }]}>{text}</Text>;
  const row = (label, value, { signed = false, emphasize = false } = {}) => (
    <View style={styles.orderDetailSummaryRow} key={label}>
      <Text style={[labelStyle, emphasize && styles.orderDetailSectionTitle, emphasize && darkMode && styles.darkTitle]}>{label}</Text>
      <Text style={[...valueStyle, emphasize && styles.orderDetailSummaryNet, signed && parseFloat(value) < 0 && { color: "#B71C1C" }]}>
        {signed ? formatSignedOrderMoney(value) : formatOrderMoney(value)}
      </Text>
    </View>
  );

  const giftCardRows =
    Array.isArray(breakdown.giftCardsApplied) && breakdown.giftCardsApplied.length > 0
      ? breakdown.giftCardsApplied.map((gc) => (
          <View style={styles.orderDetailSummaryRow} key={`gc-${gc.code}`}>
            <Text style={labelStyle} numberOfLines={1}>
              Gift card · {gc.code}
            </Text>
            <Text style={[...valueStyle, { color: "#B71C1C" }]}>{formatSignedOrderMoney(-gc.amount)}</Text>
          </View>
        ))
      : breakdown.giftCardAmount > 0
        ? [row("Gift card", -breakdown.giftCardAmount, { signed: true })]
        : [];

  const tenderRows = (
    <>
      {giftCardRows}
      {breakdown.walletAmount > 0 ? row("Wallet", -breakdown.walletAmount, { signed: true }) : null}
    </>
  );

  return (
    <View style={[styles.orderDetailSummaryCard, darkMode && styles.orderDetailSectionCardDark]}>
      {breakdown.hasReturns ? sectionTitle("Original order") : null}
      {row("Merchandise (subtotal)", breakdown.saleAmount)}
      {row("Sales tax", breakdown.saleTaxes)}
      {row("Shipping", breakdown.saleShipping)}
      {breakdown.buyerPaidBounty > 0 ? row("Bounty", breakdown.buyerPaidBounty) : null}
      {row("Credit card fees", breakdown.saleFees)}
      {row("Total Due", breakdown.saleTotal, { emphasize: true })}
      {tenderRows}
      {!breakdown.hasReturns ? (
        <View style={[styles.orderDetailSummaryRow, styles.orderDetailSummaryRowTotal]}>
          <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>Amount paid</Text>
          <Text style={[styles.orderDetailSummaryValue, styles.orderDetailSummaryNet, darkMode && { color: "#eee" }]}>{formatOrderMoney(breakdown.cardAmount)}</Text>
        </View>
      ) : (
        row("Amount paid", breakdown.cardAmount, { emphasize: true })
      )}
      {breakdown.hasNonCardTender && !breakdown.hasReturns ? (
        <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }, { marginTop: 4 }]}>Amount paid is the credit card charge after gift card and wallet.</Text>
      ) : null}

      {breakdown.hasReturns ? (
        <>
          {sectionTitle("Returns")}
          {row("Returned merchandise", breakdown.returnedAmount, { signed: true })}
          {row("Returned sales tax", breakdown.returnedTaxes, { signed: true })}
          {row("Returned shipping", breakdown.returnedShipping, { signed: true })}
          {row("Returned credit card fees", breakdown.returnedFees, { signed: true })}
          {row("Returned total", breakdown.returnedTotal, { signed: true, emphasize: true })}
          {sectionTitle("Net after returns")}
          {row("Net merchandise", breakdown.netAmount, { signed: breakdown.netAmount < 0 })}
          {row("Net sales tax", breakdown.netTaxes, { signed: breakdown.netTaxes < 0 })}
          {row("Net shipping", breakdown.netShipping, { signed: breakdown.netShipping < 0 })}
          {row("Net credit card fees", breakdown.netFees, { signed: breakdown.netFees < 0 })}
          <View style={[styles.orderDetailSummaryRow, styles.orderDetailSummaryRowTotal]}>
            <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>Net total</Text>
            <Text style={[styles.orderDetailSummaryValue, styles.orderDetailSummaryNet, darkMode && { color: "#eee" }]}>{formatOrderMoney(breakdown.netTotal)}</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

function OrderDetailReturnHeader({ transaction, darkMode }) {
  const txnId = transaction?.transaction_uid || "—";
  const dateLabel = transaction?.transaction_datetime ? formatTransactionDate({ transaction_datetime: transaction.transaction_datetime }) : "—";
  const buyerNote = String(transaction?.transaction_return_note || "").trim();

  return (
    <Text style={[styles.productSalesModalSubtitle, styles.orderDetailReturnSubtitle, darkMode && { color: "#aaa" }]}>
      {txnId}
      {dateLabel !== "—" ? ` · ${dateLabel}` : ""}
      {buyerNote ? ` · Buyer's note: ${buyerNote}` : ""}
    </Text>
  );
}

function OrderDetailLinesTable({
  lines,
  darkMode,
  footerLabel,
  footerAmount,
  footerAmountSigned,
  signedRows: signedRowsProp,
  showFulfillmentColumns,
  bountyRows = [],
  transactionUid = "",
  saleBountyPaid = 0,
  salePurchasedQty = null,
  isSellerView = false,
  selectable = false,
  selectedKeys = [],
  onToggleSelect,
  selectionDisabled = false,
  purchaseListRow = null,
  sale = null,
  highlightLineTiUid = null,
}) {
  const signedRows = signedRowsProp ?? !!footerAmountSigned;
  const includeFulfillment = !!showFulfillmentColumns && !signedRows;
  const selected = Array.isArray(selectedKeys) ? selectedKeys : [];
  const [expandedTrackingKeys, setExpandedTrackingKeys] = useState({});
  const unitsContext = { listSaleRow: purchaseListRow, sale: sale || purchaseListRow };
  const detailRows = (lines || []).map((line, index) => {
    const qty = Math.abs(line.return_quantity != null ? parseInt(line.return_quantity, 10) || 0 : parseInt(line.ti_bs_qty, 10) || 0);
    const choiceLines = getItemizedChoiceLines(line);
    const specialInstructions = receiptLineSpecialInstructions(line);
    const unitCost = Math.abs(getReceiptLineUnitPrice(line) || parseFloat(line.ti_bs_cost) || 0);
    const lineMerchFromApi = signedRows ? resolveReturnLineMerchandiseFromApi(line) : resolveSaleLineMerchandiseFromApi(line);
    const lineTotalKnown = lineMerchFromApi != null;
    const lineTotal = lineMerchFromApi ?? 0;
    const lineTaxFromApi = signedRows ? resolveReturnLineTaxFromApi(line) : resolveSaleLineTaxFromApi(line);
    const lineTaxKnown = lineTaxFromApi != null;
    const lineTax = lineTaxKnown ? Math.abs(lineTaxFromApi) : null;
    const rawLineShipping = signedRows ? getReturnLineRefundableShippingAmount(line, qty) : getOrderLineShippingAmount(line, qty);
    const lineShippingKnown = rawLineShipping != null;
    const lineShipping = lineShippingKnown ? Math.abs(rawLineShipping) : null;
    const bountyAmounts = resolveReturnLineBountyAmounts(line, qty || 1, bountyRows, transactionUid, saleBountyPaid, salePurchasedQty, { isSellerView });
    const bountyAmount = isSellerView ? bountyAmounts.bountyPaidReversed : bountyAmounts.lineBounty;
    const bountyKnown = bountyAmounts.bountyKnown;
    const shareAmount = Math.abs(bountyAmounts.earnedShare || 0);
    const displayPct = bountyAmounts.percentage;
    const bountyPctLabel =
      displayPct != null && Number.isFinite(displayPct)
        ? displayPct > 0 && displayPct <= 1
          ? `${Math.round(displayPct * 1000) / 10}%`
          : `${Math.round(displayPct * 10) / 10}%`
        : ACCOUNT_SCREEN_DISPLAY_NA;
    const displayQty = signedRows ? -qty : qty;
    const displayUnitCost = signedRows ? -unitCost : unitCost;
    const displayLineTotal = signedRows ? -lineTotal : lineTotal;
    const displayLineTax = lineTax == null ? null : signedRows ? -lineTax : lineTax;
    const displayLineShipping = lineShipping == null ? null : signedRows ? -lineShipping : lineShipping;
    const displayBounty = bountyKnown ? (signedRows ? -Math.abs(bountyAmount) : Math.abs(bountyAmount)) : null;
    const displayShare = signedRows ? -shareAmount : shareAmount;
    const fulfillment = includeFulfillment ? formatLineFulfillmentDisplay(line, unitsContext) : null;
    const qtyNote = signedRows ? "" : formatOrderDetailLineQtyNote(line, unitsContext);
    const returnKind = line.return_kind === "cancel" ? "cancel" : line.return_kind === "return" ? "return" : null;
    const typeLabel = returnKind === "cancel" ? "Cancellation · not shipped" : returnKind === "return" ? "Return · must receive" : "";
    const rowKey = String(line._splitKey || line.ti_uid || line.transaction_item_uid || `${line.ti_bs_id}-${index}`).trim();
    const rowSelectable = selectable && returnKind !== "cancel";
    const isHighlighted =
      (highlightLineTiUid && String(line.ti_uid || line.transaction_item_uid || "").trim() === String(highlightLineTiUid).trim()) ||
      (isSellerView && !!purchaseListRow && orderDetailLineMatchesListRow(line, purchaseListRow));
    return {
      key: rowKey,
      productId: line.ti_bs_id || "—",
      description: line.item_name || line.bs_service_name || line.bs_service_desc || "—",
      typeLabel,
      returnKind,
      choiceLines,
      specialInstructions,
      giftCardCodeLabel: formatGiftCardCodeLabel(line),
      giftCardBalanceLabel: formatGiftCardBalanceLabel(line),
      unitCost: displayUnitCost,
      qty: displayQty,
      qtyNote,
      bounty: displayBounty,
      bountyKnown,
      lineTotalKnown,
      taxKnown: lineTaxKnown,
      shippingKnown: lineShippingKnown,
      bountyPctLabel,
      share: displayShare,
      lineTotal: displayLineTotal,
      lineTax: displayLineTax,
      lineShipping: displayLineShipping,
      shippedStatus: fulfillment?.statusLabel || "—",
      tracking: fulfillment?.trackingLabel || "—",
      trackingPairs: fulfillment?.trackingPairs || [],
      isLast: index === lines.length - 1,
      isSelected: selected.includes(rowKey),
      isHighlighted,
      rowSelectable,
    };
  });

  if (!detailRows.length) {
    return <Text style={[styles.noDataText, darkMode && { color: "#aaa" }]}>No line items.</Text>;
  }

  const formatFooterAmount = footerAmountSigned ? formatSignedOrderMoney : formatOrderMoney;
  const formatCellAmount = signedRows ? formatSignedOrderMoney : formatOrderMoney;
  const renderAccountMoneyCell = (value, known, extraStyle = null) => {
    const formatted = formatAccountScreenMoneyCell(value, { signed: signedRows, known });
    return (
      <Text
        style={[extraStyle, signedCellStyle, darkMode && !signedRows && { color: "#ccc" }, formatted.missing && { color: ACCOUNT_SCREEN_MISSING_MONEY_COLOR, fontWeight: "600" }]}
        numberOfLines={1}
      >
        {formatted.text}
      </Text>
    );
  };
  const footerAllLinesKnown = detailRows.every((row) => row.lineTotalKnown);
  const footerValue = footerAmount ?? (footerAllLinesKnown ? detailRows.reduce((sum, row) => sum + row.lineTotal, 0) : null);
  const signedCellStyle = signedRows ? { color: "#B71C1C" } : null;
  const optionTextColor = darkMode ? "#bbb" : "#666";
  const noteTextColor = darkMode ? "#aaa" : "#777";
  const showBuyerShareColumns = !isSellerView;

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View
        style={[
          styles.businessOrderDetailTable,
          styles.businessOrderDetailTableWithBounty,
          showBuyerShareColumns && styles.businessOrderDetailTableWithBuyerShare,
          includeFulfillment && styles.businessOrderDetailTableWithFulfillment,
        ]}
      >
        <View style={[styles.businessOrderDetailHeaderRow, darkMode && styles.productSalesDetailHeaderRowDark]}>
          {selectable ? <View style={styles.businessOrderDetailColSelect} /> : null}
          <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColProductId]} numberOfLines={1}>
            Product ID
          </Text>
          <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColDescription]} numberOfLines={1}>
            Description
          </Text>
          <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColQty]} numberOfLines={1}>
            Qty
          </Text>
          <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColUnitCost]} numberOfLines={1}>
            Unit Cost
          </Text>
          <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColMoney]} numberOfLines={1}>
            Line Total
          </Text>
          <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColTax]} numberOfLines={1}>
            Sales Tax
          </Text>
          <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColShipping]} numberOfLines={1}>
            Shipping
          </Text>
          <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColBounty]} numberOfLines={1}>
            Bounty
          </Text>
          {showBuyerShareColumns ? (
            <>
              <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColBountyPct]} numberOfLines={1}>
                Bounty %
              </Text>
              <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColShare]} numberOfLines={1}>
                Your Share
              </Text>
            </>
          ) : null}
          {includeFulfillment ? (
            <>
              <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColShipped]} numberOfLines={1}>
                Shipped
              </Text>
              <Text style={[styles.businessOrderDetailHeaderCell, styles.businessOrderDetailColTracking]} numberOfLines={1}>
                Tracking
              </Text>
            </>
          ) : null}
        </View>
        {detailRows.map((row) => {
          const rowContent = (
            <>
              {selectable ? (
                <View style={[styles.businessOrderDetailColSelect, { justifyContent: "flex-start", paddingTop: 2 }]}>
                  {row.rowSelectable ? (
                    <Ionicons name={row.isSelected ? "checkbox" : "square-outline"} size={20} color={row.isSelected ? "#18884A" : darkMode ? "#aaa" : "#555"} />
                  ) : (
                    <Text style={{ fontSize: 11, color: noteTextColor }}>—</Text>
                  )}
                </View>
              ) : null}
              <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColProductId, styles.businessOrderDetailProductId, darkMode && { color: "#eee" }]}>{row.productId}</Text>
              <View style={[styles.businessOrderDetailCell, styles.businessOrderDetailColDescription]}>
                <Text style={[{ fontSize: 13, color: darkMode ? "#ccc" : "#333" }]} numberOfLines={3}>
                  {row.description}
                </Text>
                {row.typeLabel ? (
                  <Text
                    style={{
                      fontSize: 11,
                      color: row.returnKind === "cancel" ? "#E65100" : "#1565C0",
                      marginTop: 2,
                      fontWeight: "600",
                      lineHeight: 15,
                    }}
                    numberOfLines={2}
                  >
                    {row.typeLabel}
                  </Text>
                ) : null}
                {row.qtyNote ? (
                  <Text style={{ fontSize: 10, color: noteTextColor, marginTop: 4, lineHeight: 14 }} numberOfLines={3}>
                    {row.qtyNote}
                  </Text>
                ) : null}
                {(row.choiceLines || []).map((choiceLine, choiceIdx) => (
                  <Text key={`${row.key}-opt-${choiceIdx}`} style={{ fontSize: 11, color: optionTextColor, marginTop: 2, lineHeight: 15 }} numberOfLines={2}>
                    {formatChoiceLineText(choiceLine)}
                  </Text>
                ))}
                {row.specialInstructions ? (
                  <Text style={{ fontSize: 11, color: noteTextColor, marginTop: 2, fontStyle: "italic", lineHeight: 15 }} numberOfLines={2}>
                    Note: {row.specialInstructions}
                  </Text>
                ) : null}
                {row.giftCardCodeLabel ? (
                  <Text style={{ fontSize: 11, color: darkMode ? "#81C784" : "#2E7D32", marginTop: 4, fontWeight: "600", lineHeight: 15 }} numberOfLines={3}>
                    {row.giftCardCodeLabel}
                  </Text>
                ) : null}
                {row.giftCardBalanceLabel ? (
                  <Text style={{ fontSize: 11, color: darkMode ? "#81C784" : "#2E7D32", marginTop: 2, fontWeight: "600", lineHeight: 15 }} numberOfLines={2}>
                    {row.giftCardBalanceLabel}
                  </Text>
                ) : null}
              </View>
              <View style={[styles.businessOrderDetailCell, styles.businessOrderDetailColQty, { alignItems: "flex-end" }]}>
                <Text style={[signedCellStyle, darkMode && !signedRows && { color: "#ccc" }, { fontSize: 13 }]}>{row.qty}</Text>
              </View>
              <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColUnitCost, signedCellStyle, darkMode && !signedRows && { color: "#ccc" }]}>
                {formatCellAmount(row.unitCost)}
              </Text>
              {renderAccountMoneyCell(row.lineTotal, row.lineTotalKnown !== false, [styles.businessOrderDetailCell, styles.businessOrderDetailColMoney, signedCellStyle])}
              {renderAccountMoneyCell(row.lineTax, row.taxKnown !== false, [styles.businessOrderDetailCell, styles.businessOrderDetailColTax, signedCellStyle])}
              {renderAccountMoneyCell(row.lineShipping, row.shippingKnown !== false, [styles.businessOrderDetailCell, styles.businessOrderDetailColShipping, signedCellStyle])}
              {renderAccountMoneyCell(row.bounty, row.bountyKnown !== false, [styles.businessOrderDetailCell, styles.businessOrderDetailColBounty, signedCellStyle])}
              {showBuyerShareColumns ? (
                <>
                  <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColBountyPct, darkMode && { color: "#ccc" }]}>{row.bountyPctLabel}</Text>
                  <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColShare, signedCellStyle, darkMode && !signedRows && { color: "#ccc" }]}>
                    {Math.abs(row.share) > 0 ? formatCellAmount(row.share) : "—"}
                  </Text>
                </>
              ) : null}
              {includeFulfillment ? (
                <>
                  <View style={[styles.businessOrderDetailColShipped, styles.productSalesDetailStatusCell]}>
                    {row.shippedStatus && row.shippedStatus !== "—" ? (
                      (() => {
                        const badgeStyle = getProductSaleStatusBadgeStyle("shippedLine", row.shippedStatus);
                        return (
                          <View style={[styles.productSalesDetailStatusBadge, badgeStyle.badge]}>
                            <Text style={[styles.productSalesDetailStatusBadgeText, badgeStyle.text]} numberOfLines={1}>
                              {row.shippedStatus}
                            </Text>
                          </View>
                        );
                      })()
                    ) : (
                      <Text style={[styles.businessOrderDetailCell, darkMode && { color: "#aaa" }]}>—</Text>
                    )}
                  </View>
                  {(() => {
                    const trackingExpanded = !!expandedTrackingKeys[row.key];
                    const trackingPairs = Array.isArray(row.trackingPairs) ? row.trackingPairs : [];
                    const hasTracking = trackingPairs.length > 0;
                    const longestPair = trackingPairs.reduce((max, pair) => Math.max(max, pair.length), 0);
                    const trackingLikelyTruncated = hasTracking && (trackingPairs.length > 2 || longestPair > 48);
                    const visiblePairs = trackingExpanded || !trackingLikelyTruncated ? trackingPairs : trackingPairs.slice(0, 2);
                    const showExpandControl = hasTracking && trackingLikelyTruncated;
                    return (
                      <TouchableOpacity
                        style={[styles.businessOrderDetailCell, styles.businessOrderDetailColTracking]}
                        disabled={!showExpandControl}
                        onPress={() => {
                          if (!showExpandControl) return;
                          setExpandedTrackingKeys((prev) => ({ ...prev, [row.key]: !prev[row.key] }));
                        }}
                        activeOpacity={0.7}
                      >
                        {hasTracking ? (
                          visiblePairs.map((pair, pairIndex) => (
                            <Text
                              key={`${row.key}-tracking-${pairIndex}`}
                              style={[styles.businessOrderDetailTrackingText, pairIndex > 0 && styles.businessOrderDetailTrackingTextSpaced, darkMode && { color: "#ccc" }]}
                              numberOfLines={trackingExpanded ? undefined : 1}
                            >
                              {pair}
                            </Text>
                          ))
                        ) : (
                          <Text style={[styles.businessOrderDetailTrackingText, darkMode && { color: "#ccc" }]}>—</Text>
                        )}
                        {showExpandControl ? <Text style={styles.businessOrderDetailTrackingExpandHint}>{trackingExpanded ? "Show less" : "…"}</Text> : null}
                      </TouchableOpacity>
                    );
                  })()}
                </>
              ) : null}
            </>
          );

          return selectable && row.rowSelectable ? (
            <TouchableOpacity
              key={row.key}
              style={[
                styles.businessOrderDetailDataRow,
                !row.isLast && styles.productSalesDetailDataRowBorder,
                darkMode && styles.productSalesDetailDataRowDark,
                row.isHighlighted && { backgroundColor: darkMode ? "#3a2a2a" : "#fff8f8" },
              ]}
              onPress={() => onToggleSelect?.(row.key)}
              activeOpacity={0.7}
              disabled={selectionDisabled}
            >
              {rowContent}
            </TouchableOpacity>
          ) : (
            <View
              key={row.key}
              style={[
                styles.businessOrderDetailDataRow,
                !row.isLast && styles.productSalesDetailDataRowBorder,
                darkMode && styles.productSalesDetailDataRowDark,
                row.isHighlighted && { backgroundColor: darkMode ? "#3a2a2a" : "#fff8f8" },
              ]}
            >
              {rowContent}
            </View>
          );
        })}
        {footerLabel ? (
          <View style={[styles.orderDetailLineTableFooterRow, darkMode && styles.productSalesDetailTotalRowDark]}>
            {selectable ? <View style={styles.businessOrderDetailColSelect} /> : null}
            <Text style={[styles.orderDetailLineTableFooterLabel, styles.businessOrderDetailColProductId, darkMode && { color: "#eee" }]}>{footerLabel}</Text>
            <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColDescription]} />
            <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColQty]} />
            <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColUnitCost]} />
            <Text
              style={[
                styles.orderDetailLineTableFooterValue,
                styles.businessOrderDetailColMoney,
                footerAmountSigned && { color: "#B71C1C" },
                darkMode && !footerAmountSigned && { color: "#eee" },
                footerValue == null && { color: ACCOUNT_SCREEN_MISSING_MONEY_COLOR, fontWeight: "600" },
              ]}
            >
              {footerValue != null ? formatFooterAmount(footerValue) : ACCOUNT_SCREEN_DISPLAY_NA}
            </Text>
            <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColTax]} />
            <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColShipping]} />
            <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColBounty]} />
            {showBuyerShareColumns ? (
              <>
                <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColBountyPct]} />
                <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColShare]} />
              </>
            ) : null}
            {includeFulfillment ? (
              <>
                <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColShipped]} />
                <Text style={[styles.businessOrderDetailCell, styles.businessOrderDetailColTracking]} />
              </>
            ) : null}
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

function OrderDetailShippingCard({ shippingAddress, darkMode }) {
  if (!shippingAddress) return null;
  const name = [shippingAddress.first_name, shippingAddress.last_name].filter(Boolean).join(" ").trim();
  const cityPart = shippingAddress.city || "";
  const stateZip = [shippingAddress.state, shippingAddress.zip].filter(Boolean).join(" ");
  const locality = [cityPart, stateZip].filter(Boolean).join(cityPart && stateZip ? ", " : "");

  return (
    <View style={[styles.orderDetailSummaryCard, darkMode && styles.orderDetailSectionCardDark, { marginTop: 12 }]}>
      <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>Shipping details</Text>
      {name ? <Text style={[styles.orderDetailSectionText, darkMode && { color: "#ddd" }]}>{name}</Text> : null}
      {shippingAddress.address_line_1 ? <Text style={[styles.orderDetailSectionText, darkMode && { color: "#ddd" }]}>{shippingAddress.address_line_1}</Text> : null}
      {shippingAddress.address_line_2 ? <Text style={[styles.orderDetailSectionText, darkMode && { color: "#ddd" }]}>{shippingAddress.address_line_2}</Text> : null}
      {locality ? <Text style={[styles.orderDetailSectionText, darkMode && { color: "#ddd" }]}>{locality}</Text> : null}
      {!name && !shippingAddress.address_line_1 && !locality ? <Text style={[styles.orderDetailSectionText, darkMode && { color: "#aaa" }]}>No shipping address on file.</Text> : null}
    </View>
  );
}

/** Original sale-proceeds entry first, then adjustments in API order. */
function sortOrderDetailWalletLedgerEntries(entries) {
  if (!Array.isArray(entries) || !entries.length) return [];
  const saleProceeds = entries.filter(isWalletLedgerSaleProceedsEntry);
  if (!saleProceeds.length) return entries;
  const original = saleProceeds.find((entry) => parsePrice(entry.amount) > 0) || saleProceeds[0];
  const rest = saleProceeds.filter((entry) => entry !== original);
  return [original, ...rest];
}

function OrderDetailWalletLedgerEntryCard({ entry, sale, darkMode, highlighted, buyerLabel, bountyRows = [], transactionUid = "", saleBountyPaid = 0, salePurchasedQty = null }) {
  if (!entry) return null;
  const amount = parsePrice(entry.amount);
  const signed = amount < 0 ? amount : amount > 0 ? amount : 0;
  const entryType = String(entry?.entry_type || "").toLowerCase();
  const canItemize = sale && entryType.startsWith("sale_proceeds");
  const breakdown = canItemize
    ? buildWalletLedgerProceedsBreakdown({
        sale,
        bountyRows,
        transactionUid,
        saleBountyPaid,
        salePurchasedQty,
        entry,
        isSellerView: true,
      })
    : null;
  const title = (() => {
    const desc = String(entry.description || entry.entry_type_label || "Sale proceeds").trim();
    const buyer = String(buyerLabel || "").trim();
    if (buyer && !desc.includes(buyer)) return `${desc} — ${buyer}`;
    return desc;
  })();
  const valueStyle = [styles.orderDetailSummaryValue, darkMode && { color: "#eee" }];

  return (
    <View style={[styles.orderDetailSummaryCard, darkMode && styles.orderDetailSectionCardDark, { marginTop: 12 }, highlighted && { backgroundColor: darkMode ? "#3a2a2a" : "#fff8f8" }]}>
      <View style={[styles.orderDetailSummaryRow, { alignItems: "flex-start", paddingVertical: 4 }]}>
        <View style={{ flex: 1, paddingRight: 8 }}>
          <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle, { fontSize: 15 }]} numberOfLines={4}>
            {title}
          </Text>
          <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }, { marginTop: 2 }]}>
            {entry.entry_type_label || entry.entry_type || "—"} · {entry.availability || "—"}
          </Text>
        </View>
        <Text style={[...valueStyle, styles.orderDetailSummaryNet, signed < 0 && { color: "#B71C1C" }, signed > 0 && { color: "#2e7d32" }]}>{formatSignedOrderMoney(signed)}</Text>
      </View>

      {breakdown ? <OrderDetailWalletLedgerBreakdownTable breakdown={breakdown} darkMode={darkMode} /> : null}
    </View>
  );
}

function OrderDetailSellerProductSections({
  saleLines,
  sale,
  darkMode,
  focusTiUid,
  highlightLedgerEntryId,
  showFulfillmentColumns,
  bountyRows,
  transactionUid,
  saleBountyPaid,
  salePurchasedQty,
  walletLedgerEntries,
  purchaseListRow,
  buyerLabel = "",
}) {
  if (!Array.isArray(saleLines) || !saleLines.length) {
    return <Text style={[styles.noDataText, darkMode && { color: "#aaa" }]}>No line items.</Text>;
  }

  const sortedLedgerEntries = sortOrderDetailWalletLedgerEntries(walletLedgerEntries);

  return (
    <>
      {/* Card 1 — all products summary table */}
      <View style={[styles.orderDetailSummaryCard, darkMode && styles.orderDetailSectionCardDark, { marginTop: 8 }]}>
        <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>Items purchased</Text>
        <OrderDetailLinesTable
          lines={saleLines}
          darkMode={darkMode}
          showFulfillmentColumns={showFulfillmentColumns}
          bountyRows={bountyRows}
          transactionUid={transactionUid}
          saleBountyPaid={saleBountyPaid}
          salePurchasedQty={salePurchasedQty}
          isSellerView
          sale={sale}
          purchaseListRow={purchaseListRow}
          highlightLineTiUid={focusTiUid}
        />
      </View>

      {/* Cards 2+ — one wallet-ledger entry per card (+$344, then −$172, −$66, +$24, …) */}
      {sortedLedgerEntries.map((entry, index) => (
        <OrderDetailWalletLedgerEntryCard
          key={entry.entry_id || `ledger-card-${index}`}
          entry={entry}
          sale={sale}
          darkMode={darkMode}
          highlighted={highlightLedgerEntryId != null && String(entry.entry_id || "") === String(highlightLedgerEntryId)}
          buyerLabel={buyerLabel}
          bountyRows={bountyRows}
          transactionUid={transactionUid}
          saleBountyPaid={saleBountyPaid}
          salePurchasedQty={salePurchasedQty}
        />
      ))}
    </>
  );
}

const SHIPPING_CARRIER_OPTIONS = ["USPS", "UPS", "FedEx", "DHL", "Other"];

function OrderDetailModal({
  visible,
  onClose,
  orderUid,
  orderDetail,
  loading,
  error,
  darkMode,
  isSellerView,
  onSaveFulfillment,
  bountyRows = [],
  bountyPaidFallback = 0,
  walletLedgerEntries = [],
  highlightLedgerEntryId = null,
  sellerTransactionRows = [],
  purchaseListRow = null,
}) {
  const sale = orderDetail?.sale || null;
  const returns = Array.isArray(orderDetail?.returns) ? orderDetail.returns : [];
  const summary = orderDetail?.summary || null;
  const saleLines = Array.isArray(sale?.lines) ? sale.lines : [];
  const transactionUid = String(sale?.transaction_uid || orderDetail?.transaction_uid || orderUid || "").trim();
  const orderWalletEntries = Array.isArray(walletLedgerEntries) && walletLedgerEntries.length ? walletLedgerEntries : [];
  const focusLedgerEntry = useMemo(() => {
    if (highlightLedgerEntryId == null || !orderWalletEntries.length) return null;
    return orderWalletEntries.find((entry) => String(entry.entry_id || "") === String(highlightLedgerEntryId)) || null;
  }, [highlightLedgerEntryId, orderWalletEntries]);
  const saleBountyPaid = useMemo(
    () =>
      resolveOrderDetailSaleBountyPaid(sale, bountyRows, transactionUid, {
        bountyPaidFallback,
        orderDetail,
        sellerTransactionRows,
        walletLedgerEntries: orderWalletEntries,
      }),
    [sale, bountyRows, transactionUid, bountyPaidFallback, orderDetail, sellerTransactionRows, orderWalletEntries],
  );
  const salePurchasedQty = useMemo(() => {
    if (!sale) return null;
    const fromLines = saleLines.reduce((sum, line) => sum + Math.max(0, parseInt(line?.ti_bs_qty, 10) || 0), 0);
    return Math.max(1, parseInt(sale?.ti_bs_qty ?? (fromLines > 0 ? fromLines : null) ?? NaN, 10) || 1);
  }, [sale, saleLines]);
  const orderReturnLogistics = resolveReturnLogisticsLabels(sale || orderDetail || {}, {
    return_status: sale?.return_status || orderDetail?.return_status,
    refund_status: sale?.refund_status || orderDetail?.refund_status,
    display_status: sale?.display_status || orderDetail?.display_status,
  });
  const shippingAddress = extractShippingAddress(sale) || extractShippingAddress(orderDetail);
  const needsShipping = orderNeedsShipping(sale) || orderNeedsShipping(orderDetail) || !!shippingAddress;

  const shippableLines = useMemo(
    () =>
      saleLines
        .map((line, index) => {
          const transactionItemUid = String(line.ti_uid || line.transaction_item_uid || "").trim();
          if (!transactionItemUid) return null;
          // Backend rejects in_transit updates when fulfillment_status=not_required.
          if (!lineRequiresShipping(line) && getLineShippedQty(line) <= 0) return null;
          const purchasedQty = Math.max(1, getLinePurchasedQty(line) || 1);
          const shippedQty = getLineShippedQty(line);
          const returnedQty = getLineReturnedQty(line);
          const remainingQty = getLineRemainingShipQty(line);
          const cancelledQty = getLineCancelledQty(line) || getLineCancelledFromShipQty(line);
          const trackingCarrier = String(line.tracking_carrier || line.ti_tracking_carrier || "").trim();
          const trackingNumber = String(line.tracking_number || line.ti_tracking_number || "").trim();
          return {
            key: transactionItemUid || `line-${index}`,
            transactionItemUid,
            itemName: line.item_name || line.ti_bs_id || "Item",
            purchasedQty,
            shippedQty,
            returnedQty,
            cancelledQty,
            remainingQty,
            alreadyShipped: remainingQty <= 0,
            trackingCarrier,
            trackingNumber,
            line,
          };
        })
        .filter(Boolean),
    [saleLines],
  );

  const unshippedItemUids = useMemo(() => shippableLines.filter((row) => row.remainingQty > 0).map((row) => row.transactionItemUid), [shippableLines]);

  const [selectedShipItemUids, setSelectedShipItemUids] = useState([]);
  const [shipItemQuantities, setShipItemQuantities] = useState({});
  const [shippingCarrier, setShippingCarrier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [savingFulfillment, setSavingFulfillment] = useState(false);

  useEffect(() => {
    if (!visible) {
      setSelectedShipItemUids([]);
      setShipItemQuantities({});
      setShippingCarrier("");
      setTrackingNumber("");
      setSavingFulfillment(false);
      return;
    }
    setSelectedShipItemUids([]);
    setShipItemQuantities({});
    setShippingCarrier("");
    setTrackingNumber("");
  }, [visible, transactionUid, orderDetail?.sale?.transaction_uid]);

  const saleProceedsStatusNotes = useMemo(() => resolveOrderDetailSaleProceedsStatusNotes(orderWalletEntries), [orderWalletEntries]);
  const buyerLabel = useMemo(
    () =>
      resolveOrderDetailBuyerLabel({
        orderDetail,
        sale,
        walletLedgerEntries: orderWalletEntries,
        purchaseListRow,
        isSellerView,
      }),
    [isSellerView, orderDetail, sale, orderWalletEntries, purchaseListRow],
  );
  const orderDetailSubtitle = useMemo(() => formatOrderDetailModalSubtitle({ orderUid, orderDetail, sale, buyerLabel }), [orderUid, orderDetail, sale, buyerLabel]);
  const focusTiUid = useMemo(
    () =>
      resolveOrderDetailFocusTiUid({
        purchaseListRow,
        focusLedgerEntry,
        saleLines,
        orderDetail,
      }),
    [purchaseListRow, focusLedgerEntry, saleLines, orderDetail],
  );

  if (!visible) return null;

  const showSellerShipControls = isSellerView && needsShipping && unshippedItemUids.length > 0;
  const showFulfillmentColumns = needsShipping || saleLines.some((line) => lineRequiresShipping(line) || isLineFullyShipped(line) || getLineShippedQty(line) > 0 || !!getLineFulfillmentStatus(line));
  const useSellerProductSections = isSellerView && saleLines.length > 0;
  const pendingReturn = useSellerProductSections ? null : resolveOrderDetailPendingReturn(orderDetail, purchaseListRow, focusLedgerEntry);
  const showPendingReturnSummary = !useSellerProductSections && !!pendingReturn && String(pendingReturn.refund_status || "").toLowerCase() === "pending";
  const highlightPendingReturnCard =
    !useSellerProductSections &&
    isSellerView &&
    showPendingReturnSummary &&
    ((purchaseListRow && pendingReturnAppliesToListRow(pendingReturn, purchaseListRow)) || (focusLedgerEntry && pendingReturnMatchesWalletLedgerEntry(pendingReturn, focusLedgerEntry)));
  const allUnshippedSelected = unshippedItemUids.length > 0 && unshippedItemUids.every((uid) => selectedShipItemUids.includes(uid));
  const canSaveShipSelection = selectedShipItemUids.some((uid) => unshippedItemUids.includes(uid));

  const toggleShipItem = (transactionItemUid, remainingQty) => {
    if (remainingQty <= 0) return;
    setSelectedShipItemUids((prev) => {
      if (prev.includes(transactionItemUid)) {
        setShipItemQuantities((qtyPrev) => {
          const next = { ...qtyPrev };
          delete next[transactionItemUid];
          return next;
        });
        return prev.filter((id) => id !== transactionItemUid);
      }
      setShipItemQuantities((qtyPrev) => ({ ...qtyPrev, [transactionItemUid]: remainingQty }));
      return [...prev, transactionItemUid];
    });
  };

  const handleSelectAllShipped = () => {
    if (!unshippedItemUids.length) return;
    if (allUnshippedSelected) {
      setSelectedShipItemUids([]);
      setShipItemQuantities({});
      return;
    }
    const nextQty = {};
    for (const row of shippableLines) {
      if (row.remainingQty > 0) nextQty[row.transactionItemUid] = row.remainingQty;
    }
    setSelectedShipItemUids([...unshippedItemUids]);
    setShipItemQuantities(nextQty);
  };

  const handleSaveShipped = async () => {
    const toShip = selectedShipItemUids.filter((uid) => unshippedItemUids.includes(uid));
    if (!toShip.length || !transactionUid || typeof onSaveFulfillment !== "function") return;
    const carrier = String(shippingCarrier || "").trim();
    const tracking = String(trackingNumber || "").trim();
    const remainingByUid = Object.fromEntries(shippableLines.map((row) => [row.transactionItemUid, row.remainingQty]));
    setSavingFulfillment(true);
    try {
      const ok = await onSaveFulfillment({
        transaction_uid: transactionUid,
        fulfillment_updates: toShip.map((transaction_item_uid) => {
          const remaining = remainingByUid[transaction_item_uid] || 1;
          const qty = Math.min(Math.max(1, parseInt(shipItemQuantities[transaction_item_uid], 10) || remaining), remaining);
          const update = {
            transaction_item_uid,
            fulfillment_status: "in_transit",
            shipped_quantity: qty,
          };
          if (carrier) update.tracking_carrier = carrier;
          if (tracking) update.tracking_number = tracking;
          return update;
        }),
      });
      if (ok) {
        setSelectedShipItemUids([]);
        setShipItemQuantities({});
        setShippingCarrier("");
        setTrackingNumber("");
      }
    } finally {
      setSavingFulfillment(false);
    }
  };

  return (
    <Modal animationType='fade' transparent visible={visible} onRequestClose={onClose}>
      <View style={[styles.productSalesModalOverlay, darkMode && styles.darkModalOverlay]}>
        <View style={[styles.productSalesModalContent, styles.businessOrderDetailModalContent, darkMode && styles.darkModalContent]}>
          <Text style={[styles.productSalesModalTitle, darkMode && styles.darkTitle]}>Order Details</Text>
          <Text style={[styles.productSalesModalSubtitle, darkMode && { color: "#aaa" }]}>{orderDetailSubtitle}</Text>

          {loading ? (
            <ActivityIndicator size='large' color='#18884A' style={{ marginVertical: 24 }} />
          ) : error ? (
            <Text style={[styles.errorText, darkMode && { color: "#f88" }]}>{error}</Text>
          ) : !sale ? (
            <Text style={[styles.noDataText, darkMode && { color: "#aaa" }]}>No order data available.</Text>
          ) : (
            <ScrollView style={styles.businessOrderDetailScroll} nestedScrollEnabled keyboardShouldPersistTaps='handled'>
              {needsShipping ? <OrderDetailShippingCard shippingAddress={shippingAddress} darkMode={darkMode} /> : null}

              {useSellerProductSections ? (
                <OrderDetailSellerProductSections
                  saleLines={saleLines}
                  sale={sale}
                  darkMode={darkMode}
                  focusTiUid={focusTiUid}
                  highlightLedgerEntryId={highlightLedgerEntryId}
                  showFulfillmentColumns={showFulfillmentColumns}
                  bountyRows={bountyRows}
                  transactionUid={transactionUid}
                  saleBountyPaid={saleBountyPaid}
                  salePurchasedQty={salePurchasedQty}
                  walletLedgerEntries={orderWalletEntries}
                  purchaseListRow={purchaseListRow}
                  buyerLabel={buyerLabel}
                />
              ) : (
                <>
                  <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle, { marginTop: 8 }]}>Items purchased</Text>
                  <OrderDetailLinesTable
                    lines={saleLines}
                    darkMode={darkMode}
                    showFulfillmentColumns={showFulfillmentColumns}
                    bountyRows={bountyRows}
                    transactionUid={transactionUid}
                    saleBountyPaid={saleBountyPaid}
                    salePurchasedQty={salePurchasedQty}
                    isSellerView={isSellerView}
                    purchaseListRow={purchaseListRow}
                    sale={sale}
                    highlightLineTiUid={focusTiUid}
                  />

                  {isSellerView && saleProceedsStatusNotes.length ? (
                    <View style={[styles.orderDetailSummaryCard, darkMode && styles.orderDetailSectionCardDark, { marginTop: 12 }]}>
                      <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>Order payment status</Text>
                      <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }]}>Wallet ledger summary for this order (all products). Line counts above are per product.</Text>
                      {saleProceedsStatusNotes.map((note) => (
                        <Text key={note.entryId || note.statusNote} style={[styles.orderDetailSectionText, darkMode && { color: "#ddd" }, { marginTop: 6 }]}>
                          {note.statusNote}
                          {note.availability ? ` · ${note.availability}` : ""}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </>
              )}

              {showSellerShipControls ? (
                <View style={[styles.orderDetailSummaryCard, darkMode && styles.orderDetailSectionCardDark, { marginTop: 12 }]}>
                  <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>Mark items shipped</Text>
                  <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }]}>
                    Check items to ship and set how many are going out now. Qty defaults to the remaining amount (cancelled units are excluded). Carrier and tracking are optional.
                  </Text>

                  {shippableLines
                    .filter((row) => row.remainingQty > 0)
                    .map((row) => {
                      const isSelected = selectedShipItemUids.includes(row.transactionItemUid);
                      const shipQty = shipItemQuantities[row.transactionItemUid] ?? row.remainingQty;
                      const needsQtyPicker = isSelected && row.remainingQty > 1;
                      return (
                        <View key={row.key} style={styles.orderDetailShipRowBlock}>
                          <TouchableOpacity style={styles.orderDetailShipRow} disabled={savingFulfillment} onPress={() => toggleShipItem(row.transactionItemUid, row.remainingQty)} activeOpacity={0.7}>
                            <Ionicons name={isSelected ? "checkbox" : "square-outline"} size={20} color={isSelected ? "#9C45F7" : darkMode ? "#aaa" : "#555"} style={{ marginRight: 10 }} />
                            <View style={{ flex: 1 }}>
                              <Text style={[styles.orderDetailSectionText, darkMode && { color: "#ddd" }]} numberOfLines={2}>
                                {row.itemName}
                              </Text>
                              <Text style={[styles.orderDetailShipTrackingMeta, darkMode && { color: "#aaa" }]}>{formatOrderDetailShipLineMeta(row)}</Text>
                            </View>
                          </TouchableOpacity>
                          {needsQtyPicker ? (
                            <View style={styles.orderDetailShipQtyPicker}>
                              <Text style={[styles.orderDetailShipQtyLabel, darkMode && { color: "#ccc" }]}>How many are you shipping?</Text>
                              <View style={styles.orderDetailShipQtyControls}>
                                <TouchableOpacity
                                  style={[styles.orderDetailShipQtyButton, darkMode && styles.orderDetailShipQtyButtonDark]}
                                  disabled={savingFulfillment}
                                  onPress={() =>
                                    setShipItemQuantities((prev) => ({
                                      ...prev,
                                      [row.transactionItemUid]: Math.max(1, (prev[row.transactionItemUid] ?? row.remainingQty) - 1),
                                    }))
                                  }
                                >
                                  <Text style={[styles.orderDetailShipQtyButtonText, darkMode && { color: "#fff" }]}>−</Text>
                                </TouchableOpacity>
                                <TextInput
                                  style={[styles.orderDetailShipQtyInput, darkMode && styles.orderDetailTrackingInputDark]}
                                  value={String(shipQty)}
                                  keyboardType='number-pad'
                                  editable={!savingFulfillment}
                                  onChangeText={(text) => {
                                    const parsed = parseInt(String(text).replace(/[^\d]/g, ""), 10);
                                    if (!Number.isFinite(parsed)) {
                                      setShipItemQuantities((prev) => ({ ...prev, [row.transactionItemUid]: 1 }));
                                      return;
                                    }
                                    setShipItemQuantities((prev) => ({
                                      ...prev,
                                      [row.transactionItemUid]: Math.min(row.remainingQty, Math.max(1, parsed)),
                                    }));
                                  }}
                                />
                                <TouchableOpacity
                                  style={[styles.orderDetailShipQtyButton, darkMode && styles.orderDetailShipQtyButtonDark]}
                                  disabled={savingFulfillment}
                                  onPress={() =>
                                    setShipItemQuantities((prev) => ({
                                      ...prev,
                                      [row.transactionItemUid]: Math.min(row.remainingQty, (prev[row.transactionItemUid] ?? row.remainingQty) + 1),
                                    }))
                                  }
                                >
                                  <Text style={[styles.orderDetailShipQtyButtonText, darkMode && { color: "#fff" }]}>+</Text>
                                </TouchableOpacity>
                                <Text style={[styles.orderDetailShipQtyHint, darkMode && { color: "#aaa" }]}>of {row.remainingQty}</Text>
                              </View>
                            </View>
                          ) : null}
                        </View>
                      );
                    })}

                  <Text style={[styles.orderDetailShipFieldLabel, darkMode && { color: "#ddd" }]}>Carrier</Text>
                  <View style={styles.orderDetailCarrierRow}>
                    {SHIPPING_CARRIER_OPTIONS.map((carrier) => {
                      const selected = shippingCarrier === carrier;
                      return (
                        <TouchableOpacity
                          key={carrier}
                          style={[styles.orderDetailCarrierChip, darkMode && styles.orderDetailCarrierChipDark, selected && styles.orderDetailCarrierChipSelected]}
                          disabled={savingFulfillment || !unshippedItemUids.length}
                          onPress={() => setShippingCarrier((prev) => (prev === carrier ? "" : carrier))}
                        >
                          <Text style={[styles.orderDetailCarrierChipText, darkMode && { color: "#ddd" }, selected && styles.orderDetailCarrierChipTextSelected]}>{carrier}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <Text style={[styles.orderDetailShipFieldLabel, darkMode && { color: "#ddd" }]}>Tracking number</Text>
                  <TextInput
                    style={[styles.orderDetailTrackingInput, darkMode && styles.orderDetailTrackingInputDark]}
                    value={trackingNumber}
                    onChangeText={setTrackingNumber}
                    placeholder='Enter tracking number'
                    placeholderTextColor={darkMode ? "#888" : "#999"}
                    autoCapitalize='characters'
                    autoCorrect={false}
                    editable={!savingFulfillment && unshippedItemUids.length > 0}
                  />

                  <View style={styles.orderDetailShipActions}>
                    <TouchableOpacity
                      style={[styles.orderDetailShipSecondaryButton, (!unshippedItemUids.length || savingFulfillment) && { opacity: 0.5 }]}
                      disabled={!unshippedItemUids.length || savingFulfillment}
                      onPress={handleSelectAllShipped}
                    >
                      <Text style={styles.orderDetailShipSecondaryButtonText}>{allUnshippedSelected ? "Clear selection" : "Select all"}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.orderDetailShipSaveButton, (!canSaveShipSelection || savingFulfillment) && styles.orderDetailShipSaveButtonDisabled]}
                      disabled={!canSaveShipSelection || savingFulfillment}
                      onPress={handleSaveShipped}
                    >
                      {savingFulfillment ? <ActivityIndicator size='small' color='#fff' /> : <Text style={styles.orderDetailShipSaveButtonText}>Save</Text>}
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}

              {returns.length > 0 ? (
                <>
                  <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle, { marginTop: 16 }]}>Returns</Text>
                  {returns.map((ret, retIndex) => (
                    <View key={ret.transaction_uid || retIndex} style={styles.orderDetailReturnBlock}>
                      <OrderDetailReturnHeader transaction={ret} darkMode={darkMode} />
                      <OrderDetailLinesTable
                        lines={ret.lines || []}
                        darkMode={darkMode}
                        signedRows
                        bountyRows={bountyRows}
                        transactionUid={String(ret.transaction_uid || transactionUid || "").trim()}
                        saleBountyPaid={saleBountyPaid}
                        salePurchasedQty={salePurchasedQty}
                        isSellerView={isSellerView}
                      />
                    </View>
                  ))}
                </>
              ) : null}

              {showPendingReturnSummary ? <OrderDetailPendingReturnSummary pendingReturn={pendingReturn} darkMode={darkMode} highlighted={highlightPendingReturnCard} /> : null}

              {!useSellerProductSections && orderWalletEntries.length > 0 ? (
                <OrderDetailWalletLedgerSummary
                  entries={orderWalletEntries}
                  highlightEntryId={highlightLedgerEntryId}
                  darkMode={darkMode}
                  sale={sale}
                  bountyRows={bountyRows}
                  transactionUid={transactionUid}
                  saleBountyPaid={saleBountyPaid}
                  salePurchasedQty={salePurchasedQty}
                  isSellerView={isSellerView}
                />
              ) : null}

              <OrderDetailFinancialSummary sale={sale} returns={returns} summary={summary} darkMode={darkMode} />

              {orderReturnLogistics ? (
                <Text
                  style={[
                    styles.businessOrderDetailReturnBanner,
                    orderReturnLogistics.refund_status === "refunded" ? styles.businessOrderDetailReturnBannerAccepted : styles.businessOrderDetailReturnBanner,
                  ]}
                >
                  {orderReturnLogistics.display_status || `Delivery Status: ${orderReturnLogistics.delivered || "—"} - Received Status: ${orderReturnLogistics.received || "—"}`}
                </Text>
              ) : null}
            </ScrollView>
          )}

          <TouchableOpacity onPress={onClose} style={styles.productSalesModalCloseButton} disabled={savingFulfillment}>
            <Text style={styles.productSalesModalCloseButtonText}>Close</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

function ReturnDetailsModal({
  visible,
  onClose,
  orderUid,
  orderDetail,
  loading,
  error,
  darkMode,
  statusOverride,
  bountyRows,
  receivedItemKeys,
  onToggleReceivedItem,
  confirming,
  declining,
  confirmResult,
  onConfirmReceipt,
  onDecline,
  isSellerView = true,
  trrUid = null,
  trrUids = null,
  returnTxnUid = null,
  sourceReturnRow = null,
  lineScope: lineScopeProp = null,
  restockCandidates = [],
  restockQtyByKey = {},
  onRestockQtyChange,
  onRestockFillAll,
  onRestockClearAll,
  bountyPaidFallback = 0,
  refundTotalFallback = 0,
}) {
  const sale = orderDetail?.sale || null;
  const lineScope = lineScopeProp || resolveReturnListRowProductScope(sourceReturnRow);
  const scope = {
    trrUid,
    trrUids: Array.isArray(trrUids) && trrUids.length ? trrUids : normalizeTrrUidList(trrUid, sourceReturnRow),
    returnTxnUid,
    sourceReturnRow,
    lineScope,
  };
  const scoped = resolveScopedReturnDetail(orderDetail, scope);
  const transactionUid = String(sale?.transaction_uid || orderUid || "").trim();
  const saleBountyPool = resolveReturnDetailBountyPool(sale, bountyRows, transactionUid, { bountyPaidFallback, sourceReturnRow });
  const salePurchasedQty = Math.max(
    1,
    parseInt(sale?.ti_bs_qty ?? (Array.isArray(sale?.lines) && sale.lines.length ? Math.max(...sale.lines.map((l) => parseInt(l?.ti_bs_qty ?? 0, 10) || 0)) : null) ?? NaN, 10) || 1,
  );
  const returns = scoped.hasScope ? scoped.matchedReturns : Array.isArray(orderDetail?.returns) ? orderDetail.returns : [];
  const returnLines = collectReturnDetailSplitLines(orderDetail, scope);
  const returnItems = buildReturnDetailDisplayItems(orderDetail, bountyRows, scope, saleBountyPool, { isSellerView });
  const splitInfo = analyzeReturnDetailSplit(returnItems);
  const reverse = buildReverseTransactionFromReturnItems(returnItems, sale, {
    refundBreakdown: confirmResult?.refund_breakdown || orderDetail?.refund_breakdown || null,
    returns,
    pendingReturn: scoped.hasScope ? scoped.scopedPending || sourceReturnRow?.pending_return || null : sale?.pending_return || orderDetail?.pending_return || null,
    refundTotalFallback,
    isSellerView,
  });
  const statusSource = (lineScope && sourceReturnRow) || (scoped.hasScope && scoped.scopedPending) || sourceReturnRow || (scoped.hasScope && scoped.matchedReturns[0]) || sale || orderDetail || {};
  const logistics = resolveReturnLogisticsLabels(statusSource, {
    returnRequested: true,
    ...(statusOverride || {}),
  });
  const returnStatus = logistics?.return_status || "";
  const refundStatus = logistics?.refund_status || "";
  const displayStatus = logistics?.display_status || "";
  const isCancelBeforeShip = !!logistics?.is_cancel_before_ship && !splitInfo.isHybrid;
  const includesUnshippedShippableUnits = returnIncludesUnshippedShippableUnits(orderDetail, returnLines);
  const pendingSellerDecision = rowAwaitingSellerConfirm(statusSource);
  const cancelOnlyFlow = statusSource.cancel_only === true || splitInfo.cancelOnly;
  const pendingCancelDecision = isSellerView && pendingSellerDecision && cancelOnlyFlow;
  const awaitingReturnReceipt = isSellerView && pendingSellerDecision && splitInfo.hasReturn;
  const awaitingHybridConfirm = isSellerView && pendingSellerDecision && splitInfo.isHybrid;
  const awaitingSellerAction = awaitingReturnReceipt;
  const awaitingCancelConfirm = pendingCancelDecision;
  const refundPendingAfterConfirm = (returnStatus === "returned" || returnStatus === "cancelled") && refundStatus === "pending";
  const isRefunded = refundStatus === "refunded";
  const isRejected = refundStatus === "rejected";
  const isStripeFail = refundStatus === "stripe_fail" || refundStatus === "stripe_failed";
  const receivedKeys = Array.isArray(receivedItemKeys) ? receivedItemKeys : [];
  const returnReceiptItems = returnItems.filter((item) => item.returnKind === "return");
  const allReturnUnitsReceived = returnReceiptItems.length === 0 || returnReceiptItems.every((item) => receivedKeys.includes(item.key));
  const completedReturnTenderSource = (scoped.hasScope && scoped.matchedReturns?.[0]) || (Array.isArray(returns) && returns[0]) || confirmResult || null;
  const pendingEstimatedForTenders =
    (scoped.hasScope ? scoped.scopedPending?.estimated_refund : null) ||
    sourceReturnRow?.pending_return?.estimated_refund ||
    sourceReturnRow?.estimated_refund ||
    sale?.pending_return?.estimated_refund ||
    orderDetail?.pending_return?.estimated_refund ||
    completedReturnTenderSource?.estimated_refund ||
    (completedReturnTenderSource &&
    (completedReturnTenderSource.gift_card_refund != null ||
      completedReturnTenderSource.wallet_refund != null ||
      completedReturnTenderSource.stripe_refund != null ||
      Array.isArray(completedReturnTenderSource.gift_cards_refunded))
      ? completedReturnTenderSource
      : null) ||
    confirmResult?.estimated_refund ||
    reverse?.estimated_refund ||
    null;
  const refundTenders = splitReturnRefundByPaymentMethod(sale, reverse?.total, pendingEstimatedForTenders);
  const canConfirmReceipt = pendingSellerDecision && !refundTenders.splitIncomplete && (splitInfo.cancelOnly ? returnItems.length > 0 : allReturnUnitsReceived);
  const canConfirmCancel = awaitingCancelConfirm && !refundTenders.splitIncomplete && returnItems.length > 0;
  const receivedSplitSummary = buildReturnReceivedSplitSummary(returnItems, receivedKeys);
  const receivedReturnQty = receivedSplitSummary.filter((row) => row.return_kind === "return" && row.received).reduce((sum, row) => sum + row.qty, 0);
  const pendingReturnQty = receivedSplitSummary.filter((row) => row.return_kind === "return").reduce((sum, row) => sum + row.qty, 0);
  const cancelQtyTotal = receivedSplitSummary.filter((row) => row.return_kind === "cancel").reduce((sum, row) => sum + row.qty, 0);
  const buyerNote = String(
    (scoped.hasScope
      ? scoped.scopedPending?.note || scoped.matchedReturns[0]?.transaction_return_note || sourceReturnRow?.pending_return?.note || sourceReturnRow?.transaction_return_note || ""
      : sale?.transaction_return_note || orderDetail?.pending_return?.note || returns[0]?.transaction_return_note || "") || "",
  ).trim();
  const stripeRefund = confirmResult?.stripe_refund || orderDetail?.stripe_refund || null;
  const sellerBusinessName = String(sale?.business_name || sale?.transaction_business_name || orderDetail?.business_name || "").trim();
  const labelStyle = [styles.orderDetailSectionText, darkMode && { color: "#ddd" }];
  const valueStyle = [styles.orderDetailSummaryValue, darkMode && { color: "#eee" }];
  const moneyRow = (label, value, { known = true, key = label } = {}) => {
    const formatted = formatAccountScreenMoneyCell(value, { signed: true, known: known && value != null && Number.isFinite(parseFloat(value)) });
    return (
      <View style={styles.orderDetailSummaryRow} key={key}>
        <Text style={labelStyle} numberOfLines={1}>
          {label}
        </Text>
        <Text
          style={[
            ...valueStyle,
            formatted.missing && { color: ACCOUNT_SCREEN_MISSING_MONEY_COLOR, fontWeight: "600" },
            !formatted.missing && Number.isFinite(parseFloat(value)) && parseFloat(value) < 0 && { color: "#B71C1C" },
          ]}
        >
          {formatted.text}
        </Text>
      </View>
    );
  };

  const showRestockSection = isSellerView && restockCandidates.length > 0 && (awaitingSellerAction || awaitingCancelConfirm || awaitingHybridConfirm);
  const renderRestockSection = () => {
    if (!showRestockSection) return null;
    return (
      <View style={[styles.orderDetailSummaryCard, darkMode && styles.orderDetailSectionCardDark, { marginTop: 12 }]}>
        <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>Restore to inventory (optional)</Text>
        <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }]}>
          {splitInfo.cancelOnly
            ? "Add cancelled units back to inventory when they are sellable again."
            : splitInfo.isHybrid
              ? "For returned units you received, choose how many to put back on sale. Cancelled units can also be restocked if applicable."
              : "For each item you received, choose how many units to put back on sale."}
        </Text>
        {restockCandidates.map((candidate) => (
          <ReturnModalQtyStepper
            key={candidate.key}
            label={`${candidate.itemName} · available now ${candidate.currentAvailableLabel}`}
            value={restockQtyByKey[candidate.key] ?? 0}
            max={candidate.maxQty}
            onChange={(next) => onRestockQtyChange?.(candidate.key, next)}
            darkMode={darkMode}
            suffix={`of ${candidate.maxQty} ${candidate.returnKind === "cancel" ? "cancelled" : "returned"}`}
          />
        ))}
        <View style={{ flexDirection: "row", gap: 10, marginTop: 4 }}>
          <TouchableOpacity
            style={[styles.orderDetailShipSecondaryButton, { flex: 1 }, (confirming || declining) && { opacity: 0.5 }]}
            disabled={confirming || declining}
            onPress={() => onRestockFillAll?.()}
          >
            <Text style={styles.orderDetailShipSecondaryButtonText}>Restock all</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.orderDetailShipSecondaryButton, { flex: 1 }, (confirming || declining) && { opacity: 0.5 }]}
            disabled={confirming || declining}
            onPress={() => onRestockClearAll?.()}
          >
            <Text style={styles.orderDetailShipSecondaryButtonText}>Restock none</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const itemsSectionTitle = resolveRowSectionTitle(statusSource) || resolveRowSectionTitle(orderDetail) || resolveRowSectionTitle(scoped.scopedPending);
  const sellerPendingNote = resolveRowSellerActionNote(statusSource) || resolveRowSellerActionNote(orderDetail) || resolveRowSellerActionNote(scoped.scopedPending);
  const cancelConfirmNote = resolveRowCancelConfirmNote(statusSource) || resolveRowCancelConfirmNote(orderDetail) || resolveRowCancelConfirmNote(scoped.scopedPending);
  const statusBanner = resolveRowStatusBanner(statusSource) || resolveRowStatusBanner(orderDetail) || resolveRowStatusBanner(scoped.scopedPending) || logistics?.status_banner || "";

  return (
    <Modal animationType='fade' transparent visible={visible} onRequestClose={onClose}>
      <View style={[styles.productSalesModalOverlay, darkMode && styles.darkModalOverlay]}>
        <View style={[styles.productSalesModalContent, styles.businessOrderDetailModalContent, darkMode && styles.darkModalContent]}>
          <Text style={[styles.productSalesModalTitle, { color: "#B71C1C" }, darkMode && styles.darkTitle]}>Return Details</Text>
          <Text style={[styles.productSalesModalSubtitle, darkMode && { color: "#aaa" }]}>
            {orderDetail?.order_uid || orderUid || "—"}
            {sale?.transaction_datetime ? ` · ${formatTransactionDate({ transaction_datetime: sale.transaction_datetime })}` : ""}
            {isSellerView && sale?.transaction_profile_id ? ` · Buyer ${sale.transaction_profile_id}` : ""}
            {!isSellerView && sellerBusinessName ? ` · ${sellerBusinessName}` : ""}
          </Text>
          {displayStatus ? <Text style={[styles.productSalesModalSubtitle, { color: "#B71C1C", fontWeight: "600" }]}>{displayStatus}</Text> : null}

          {loading ? (
            <ActivityIndicator size='large' color='#B71C1C' style={{ marginVertical: 24 }} />
          ) : error ? (
            <Text style={[styles.errorText, darkMode && { color: "#f88" }]}>{error}</Text>
          ) : !sale ? (
            <Text style={[styles.noDataText, darkMode && { color: "#aaa" }]}>No return data available.</Text>
          ) : (
            <ScrollView style={styles.businessOrderDetailScroll} nestedScrollEnabled keyboardShouldPersistTaps='handled'>
              {itemsSectionTitle ? <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle, { marginTop: 8 }]}>{itemsSectionTitle}</Text> : null}

              {awaitingSellerAction && sellerPendingNote ? <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }, { marginBottom: 8 }]}>{sellerPendingNote}</Text> : null}

              {returnLines.length > 0 ? (
                <OrderDetailLinesTable
                  lines={returnLines}
                  darkMode={darkMode}
                  signedRows
                  bountyRows={bountyRows}
                  transactionUid={transactionUid}
                  saleBountyPaid={saleBountyPool}
                  salePurchasedQty={salePurchasedQty}
                  isSellerView={isSellerView}
                  selectable={awaitingSellerAction || awaitingHybridConfirm}
                  selectedKeys={receivedKeys}
                  onToggleSelect={onToggleReceivedItem}
                  selectionDisabled={confirming || declining}
                />
              ) : null}

              {buyerNote ? (
                <View style={[styles.orderDetailSummaryCard, darkMode && styles.orderDetailSectionCardDark, { marginTop: 12 }]}>
                  <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>{isSellerView ? "Buyer's note" : "Your note"}</Text>
                  <Text style={[styles.orderDetailSectionText, darkMode && { color: "#ddd" }]}>{buyerNote}</Text>
                </View>
              ) : null}

              <View style={[styles.orderDetailSummaryCard, darkMode && styles.orderDetailSectionCardDark, { marginTop: 12 }]}>
                <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>
                  {isSellerView ? `Reverse transaction${reverse.isEstimate ? " (estimated)" : ""}` : `Expected refund${reverse.isEstimate ? " (estimated)" : ""}`}
                </Text>
                {confirmResult?.return_transaction_uid || reverse.returnTxnUids.length > 0 ? (
                  <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }]}>Return txn: {confirmResult?.return_transaction_uid || reverse.returnTxnUids.join(", ")}</Text>
                ) : null}
                {moneyRow("Returned items", reverse.amount, { known: reverse.amountKnown })}
                {moneyRow("Sales tax", reverse.taxes, { known: reverse.taxesKnown })}
                {moneyRow("Shipping", reverse.shipping, { known: reverse.shippingKnown })}
                <View style={[styles.orderDetailSummaryRow, styles.orderDetailSummaryRowTotal]}>
                  <Text style={[styles.orderDetailSectionTitle, darkMode && styles.darkTitle]}>{isSellerView ? "Refund total" : "Refund you should expect"}</Text>
                  {(() => {
                    const totalCell = formatAccountScreenMoneyCell(reverse.total, { signed: true, known: reverse.totalKnown });
                    return (
                      <Text
                        style={[
                          styles.orderDetailSummaryValue,
                          styles.orderDetailSummaryNet,
                          totalCell.missing && { color: ACCOUNT_SCREEN_MISSING_MONEY_COLOR, fontWeight: "600" },
                          !totalCell.missing && { color: "#B71C1C" },
                        ]}
                      >
                        {totalCell.text}
                      </Text>
                    );
                  })()}
                </View>
                {Array.isArray(refundTenders.giftCardsRefunded) && refundTenders.giftCardsRefunded.length > 0
                  ? refundTenders.giftCardsRefunded.map((gc) => moneyRow(`Gift card · ${gc.code}`, -Math.abs(gc.amount), { key: `gc-refund-${gc.code}` }))
                  : refundTenders.giftCardRefund > 0
                    ? moneyRow("Gift card", -Math.abs(refundTenders.giftCardRefund), { key: "gc-refund-total" })
                    : null}
                {refundTenders.walletRefund > 0 ? moneyRow("Wallet", -Math.abs(refundTenders.walletRefund), { key: "wallet-refund" }) : null}
                {refundTenders.stripeRefund > 0 ? moneyRow(isSellerView ? "Card refund" : "Card", -Math.abs(refundTenders.stripeRefund), { key: "card-refund" }) : null}
                {refundTenders.splitIncomplete ? (
                  <Text style={[styles.orderDetailSectionNote, { color: "#E65100", marginTop: 4 }]}>
                    Gift card / wallet / card refund split not provided by server yet. Confirm is blocked until the backend sends exact tender amounts.
                  </Text>
                ) : refundTenders.giftCardRefund > 0 || refundTenders.walletRefund > 0 ? (
                  <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }, { marginTop: 4 }]}>
                    Gift card and wallet amounts restore to the original tenders; card amount is refunded to the credit card.
                  </Text>
                ) : null}
                {moneyRow(isSellerView ? "Bounty reversed" : "Bounty returned", reverse.bounty, { known: reverse.bountyKnown })}
              </View>

              {isStripeFail || stripeRefund?.message || (stripeRefund && (stripeRefund.ok === false || stripeRefund.skipped)) ? (
                <Text style={[styles.orderDetailSectionNote, { marginTop: 10, color: "#E65100" }]}>
                  {stripeRefund?.message || (stripeRefund?.skipped ? "Stripe Fail — refund skipped." : "Stripe Fail — refund did not complete. Debug later from this status.")}
                </Text>
              ) : null}

              {statusBanner ? (
                <Text style={[styles.businessOrderDetailReturnBanner, isRefunded ? styles.businessOrderDetailReturnBannerAccepted : styles.businessOrderDetailReturnBanner, { marginTop: 12 }]}>
                  {statusBanner}
                </Text>
              ) : null}

              {awaitingSellerAction ? (
                <View style={[styles.orderDetailSummaryCard, darkMode && styles.orderDetailSectionCardDark, { marginTop: 12 }]}>
                  {!allReturnUnitsReceived && returnReceiptItems.length > 0 ? (
                    <Text style={{ color: "#B71C1C", fontSize: 12, marginTop: 8, textAlign: "center" }}>Please confirm receipt of every returned (shipped) item.</Text>
                  ) : null}
                  {renderRestockSection()}

                  <View style={[styles.orderDetailShipActions, { marginTop: 14 }]}>
                    <TouchableOpacity
                      style={[styles.orderDetailShipSaveButton, { backgroundColor: "#18884A", flex: 1 }, (!canConfirmReceipt || confirming || declining) && styles.orderDetailShipSaveButtonDisabled]}
                      disabled={!canConfirmReceipt || confirming || declining}
                      onPress={onConfirmReceipt}
                    >
                      {confirming ? (
                        <ActivityIndicator size='small' color='#fff' />
                      ) : (
                        <Text style={styles.orderDetailShipSaveButtonText}>{splitInfo.isHybrid ? "Confirm receipt & refund" : "Confirm receipt"}</Text>
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.orderDetailShipSecondaryButton, { borderColor: "#B71C1C", flex: 1 }, (confirming || declining) && { opacity: 0.5 }]}
                      disabled={confirming || declining}
                      onPress={onDecline}
                    >
                      {declining ? <ActivityIndicator size='small' color='#B71C1C' /> : <Text style={[styles.orderDetailShipSecondaryButtonText, { color: "#B71C1C" }]}>Reject return</Text>}
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}

              {awaitingCancelConfirm ? (
                <View style={[styles.orderDetailSummaryCard, darkMode && styles.orderDetailSectionCardDark, { marginTop: 12 }]}>
                  {cancelConfirmNote ? <Text style={[styles.orderDetailSectionNote, darkMode && { color: "#aaa" }]}>{cancelConfirmNote}</Text> : null}
                  {renderRestockSection()}
                  <View style={[styles.orderDetailShipActions, { marginTop: 14 }]}>
                    <TouchableOpacity
                      style={[styles.orderDetailShipSaveButton, { backgroundColor: "#18884A", flex: 1 }, (!canConfirmCancel || confirming || declining) && styles.orderDetailShipSaveButtonDisabled]}
                      disabled={!canConfirmCancel || confirming || declining}
                      onPress={onConfirmReceipt}
                    >
                      {confirming ? <ActivityIndicator size='small' color='#fff' /> : <Text style={styles.orderDetailShipSaveButtonText}>Confirm cancel & refund</Text>}
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.orderDetailShipSecondaryButton, { borderColor: "#B71C1C", flex: 1 }, (confirming || declining) && { opacity: 0.5 }]}
                      disabled={confirming || declining}
                      onPress={onDecline}
                    >
                      {declining ? <ActivityIndicator size='small' color='#B71C1C' /> : <Text style={[styles.orderDetailShipSecondaryButtonText, { color: "#B71C1C" }]}>Reject cancel</Text>}
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}
            </ScrollView>
          )}

          <TouchableOpacity onPress={onClose} style={[styles.productSalesModalCloseButton, { borderColor: "#B71C1C" }]} disabled={confirming || declining}>
            <Text style={[styles.productSalesModalCloseButtonText, { color: "#B71C1C" }]}>Close</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

function resolveSalePlacedByUid(saleRow) {
  return String(saleRow?.transaction_profile_id ?? saleRow?.purchaser_profile_id ?? "").trim() || "—";
}

function formatOrderShortDate(dateMs) {
  if (!dateMs) return "—";
  return new Date(dateMs).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatOrderDaysOpen(dateMs) {
  if (!dateMs) return "—";
  const days = Math.max(1, Math.ceil((Date.now() - dateMs) / 86400000));
  return days === 1 ? "1 day" : `${days} days`;
}

function shouldDisplayOrderDaysOpen(delivered, received) {
  const deliveredStatus = String(delivered || "")
    .trim()
    .toLowerCase();
  const receivedStatus = String(received || "")
    .trim()
    .toLowerCase();
  // Cancelled - Refunded/Rejected are closed (—). Cancelled - Pending still counts via received=pending.
  return (
    deliveredStatus === "not shipped" ||
    deliveredStatus === "returning" ||
    deliveredStatus === "partial" ||
    /^\d+\/\d+$/.test(deliveredStatus) ||
    receivedStatus === "no" ||
    receivedStatus === "pending" ||
    receivedStatus === "partial" ||
    /^\d+\/\d+$/.test(receivedStatus)
  );
}

/** Normalize shipping_address from order detail / list transaction payloads. */
function extractShippingAddress(source) {
  if (!source || typeof source !== "object") return null;
  const nested = source.shipping_address || source.transaction_shipping_address || source.shippingAddress || null;
  const addr = nested && typeof nested === "object" && !Array.isArray(nested) ? nested : source;
  const first_name = String(addr.first_name || addr.shipping_first_name || "").trim();
  const last_name = String(addr.last_name || addr.shipping_last_name || "").trim();
  const address_line_1 = String(addr.address_line_1 || addr.shipping_address_line_1 || addr.street_address || "").trim();
  const address_line_2 = String(addr.address_line_2 || addr.shipping_address_line_2 || "").trim();
  const city = String(addr.city || addr.shipping_city || "").trim();
  const state = String(addr.state || addr.shipping_state || "").trim();
  const zip = String(addr.zip || addr.zip_code || addr.postal_code || addr.shipping_zip || "").trim();
  if (!first_name && !last_name && !address_line_1 && !city && !state && !zip) return null;
  const out = { first_name, last_name, address_line_1, city, state, zip };
  if (address_line_2) out.address_line_2 = address_line_2;
  return out;
}

function isTruthyShippingFlag(value) {
  return (
    value === true ||
    value === 1 ||
    value === "1" ||
    String(value || "")
      .trim()
      .toLowerCase() === "true"
  );
}

const SHIPPED_FULFILLMENT_STATUSES = new Set(["in_transit", "shipped", "delivered", "fulfilled"]);
const NOT_REQUIRED_FULFILLMENT_STATUSES = new Set(["not_required", "n/a", "na", "none"]);

/** True when buyer opted into shipping / a ship-to address exists. */
function orderNeedsShipping(source) {
  if (!source || typeof source !== "object") return false;
  if (orderFulfillmentIsNotRequired(source)) return false;
  if (
    isTruthyShippingFlag(source.needs_shipping) ||
    isTruthyShippingFlag(source.requires_shipping) ||
    isTruthyShippingFlag(source.has_shipping_address) ||
    isTruthyShippingFlag(source.shipping_required) ||
    isTruthyShippingFlag(source.transaction_needs_shipping)
  ) {
    return true;
  }
  if (extractShippingAddress(source)) return true;
  const lines = Array.isArray(source.lines) ? source.lines : Array.isArray(source.items) ? source.items : null;
  if (lines && lines.some((line) => orderNeedsShipping(line))) return true;
  return false;
}

/**
 * Order/line does not require shipping (pickup, virtual, or fulfillment_status=not_required).
 * Delivered column shows "—" — not Shipped / Delivered / Pending.
 */
function orderFulfillmentIsNotRequired(row) {
  if (!row || typeof row !== "object") return false;
  const method = getLineFulfillmentMethod(row);
  if (method === "pickup" || method === "virtual") return true;
  if (isTruthyShippingFlag(row.ti_shipping_not_required) || isTruthyShippingFlag(row.shipping_not_required)) return true;

  const status = String(row.fulfillment_status || row.shipping_status || row.order_fulfillment_status || row.transaction_fulfillment_status || row.ti_fulfillment_status || "")
    .trim()
    .toLowerCase();
  if (NOT_REQUIRED_FULFILLMENT_STATUSES.has(status)) return true;
  if (isTruthyShippingFlag(row.fulfillment_not_required)) return true;

  if (row.has_shippable_items === 0 || row.has_shippable_items === "0" || row.has_shippable_items === false) return true;

  const shippableCount = parseInt(row.shippable_item_count ?? row.items_requiring_shipping, 10);
  if (row.shippable_item_count != null && String(row.shippable_item_count).trim() !== "" && Number.isFinite(shippableCount) && shippableCount <= 0) {
    return true;
  }

  if (
    (row.requires_shipping === false || row.requires_shipping === 0 || row.requires_shipping === "0") &&
    !extractShippingAddress(row) &&
    !isTruthyShippingFlag(row.needs_shipping) &&
    !isTruthyShippingFlag(row.needs_shipment)
  ) {
    return true;
  }
  return false;
}

function getLineFulfillmentStatus(line) {
  return String(line?.fulfillment_status || line?.ti_fulfillment_status || line?.shipping_status || line?.ti_shipping_status || "")
    .trim()
    .toLowerCase();
}

/** False when backend marks the line as not requiring shipping (do not send in_transit for these). */
function lineRequiresShipping(line) {
  if (!line || typeof line !== "object") return false;
  const method = getLineFulfillmentMethod(line);
  if (method === "pickup" || method === "virtual") return false;
  if (isTruthyShippingFlag(line.ti_shipping_not_required) || isTruthyShippingFlag(line.shipping_not_required)) return false;

  const status = getLineFulfillmentStatus(line);
  if (NOT_REQUIRED_FULFILLMENT_STATUSES.has(status)) return false;
  if (isTruthyShippingFlag(line.shipping_required) || isTruthyShippingFlag(line.needs_shipping) || isTruthyShippingFlag(line.requires_shipping)) {
    return true;
  }
  if (isTruthyShippingFlag(line.shipping_not_required) || isTruthyShippingFlag(line.fulfillment_not_required)) {
    return false;
  }
  // Explicit pending/ship statuses mean shipping applies; empty status is treated as shippable when the order has an address.
  if (SHIPPED_FULFILLMENT_STATUSES.has(status)) return true;
  if (["not_shipped", "pending_shipment", "awaiting_shipment", "unfulfilled", "pending", "ready_to_ship", "partial", "partially_shipped"].includes(status)) {
    return true;
  }
  // If backend already set a fulfillment_status and it isn't shippable/shipped, don't assume shipping.
  if (status) return false;
  return true;
}

function getLinePurchasedQty(line) {
  const qty = parseInt(line?.purchased_qty ?? line?.ti_purchased_qty ?? line?.original_qty ?? line?.ti_bs_qty, 10);
  return Number.isFinite(qty) && qty >= 0 ? qty : 0;
}

function getLineShippedQty(line) {
  if (!line || typeof line !== "object") return 0;
  const explicit = parseInt(line.shipped_qty ?? line.ti_shipped_qty ?? line.fulfillment_shipped_qty ?? line.shipped_quantity ?? line.ti_shipped_quantity, 10);
  if (Number.isFinite(explicit) && explicit >= 0) return explicit;

  const purchased = getLinePurchasedQty(line);
  const status = getLineFulfillmentStatus(line);
  const hasSellerShipEvidence =
    isTruthyShippingFlag(line.shipped) ||
    isTruthyShippingFlag(line.is_shipped) ||
    isTruthyShippingFlag(line.ti_shipped) ||
    !!line.ti_shipped_at ||
    !!line.shipped_at ||
    !!line.fulfilled_at ||
    !!(line.ti_tracking_number || line.tracking_number || line.ti_tracking_carrier || line.tracking_carrier);

  // Seller ship workflow only — buyer verify-only ti_fulfillment_status=delivered must not count as shipped.
  if (hasSellerShipEvidence && (status === "in_transit" || status === "shipped" || status === "fulfilled")) {
    return purchased > 0 ? purchased : 0;
  }
  return 0;
}

/** Pre-shipment cancels — units removed from the shipping obligation before ship. */
function getLineCancelledQty(line) {
  if (!line || typeof line !== "object") return 0;
  const explicit = parseInt(
    line.cancelled_qty ?? line.canceled_qty ?? line.cancelled_quantity ?? line.canceled_quantity ?? line.cancel_qty ?? line.cancel_unshipped_qty ?? line.ti_cancel_unshipped_qty,
    10,
  );
  return Number.isFinite(explicit) && explicit > 0 ? explicit : 0;
}

/** Post-shipment physical returns — does not reduce remaining_to_ship. */
function getLineReturnedQty(line) {
  if (!line || typeof line !== "object") return 0;
  const explicit = parseInt(line.returned_qty ?? line.returned_quantity ?? line.return_quantity_completed ?? line.return_shipped_qty ?? line.ti_return_shipped_qty, 10);
  return Number.isFinite(explicit) && explicit > 0 ? explicit : 0;
}

/**
 * Qty still allowed to ship. Prefer backend remaining_to_ship (accounts for
 * ledger returns + open cancel/return reservations). Fallback subtracts cancelled_qty.
 */
function getLineRemainingShipQty(line) {
  if (!line || typeof line !== "object") return 0;
  const purchased = getLinePurchasedQty(line);
  if (purchased <= 0) return 0;
  const backendRemaining = parseInt(line.remaining_to_ship ?? line.remaining_ship_qty, 10);
  if (Number.isFinite(backendRemaining) && backendRemaining >= 0) {
    return Math.min(purchased, backendRemaining);
  }
  const shipped = getLineShippedQty(line);
  const cancelled = getLineCancelledQty(line);
  const unshipped = Math.max(0, purchased - shipped);
  const cancelledUnshipped = Math.min(cancelled, unshipped);
  return Math.max(0, unshipped - cancelledUnshipped);
}

/** Pre-ship cancels that remove units from the shipping obligation. */
function getLineCancelledFromShipQty(line) {
  if (!line || typeof line !== "object") return 0;
  const explicit = getLineCancelledQty(line);
  if (explicit > 0) return explicit;
  const purchased = getLinePurchasedQty(line);
  const shipped = getLineShippedQty(line);
  const remaining = getLineRemainingShipQty(line);
  return Math.max(0, purchased - shipped - remaining);
}

function isLineFullyShipped(line) {
  if (!line || typeof line !== "object") return false;
  if (!lineRequiresShipping(line) && getLineShippedQty(line) <= 0) return false;
  const purchased = getLinePurchasedQty(line);
  if (purchased <= 0) {
    const status = getLineFulfillmentStatus(line);
    return (
      SHIPPED_FULFILLMENT_STATUSES.has(status) ||
      isTruthyShippingFlag(line.shipped) ||
      isTruthyShippingFlag(line.is_shipped) ||
      isTruthyShippingFlag(line.ti_shipped) ||
      !!(line.ti_shipped_at || line.shipped_at || line.fulfilled_at)
    );
  }
  return getLineRemainingShipQty(line) <= 0;
}

/** @deprecated use isLineFullyShipped — kept as alias for existing call sites */
function isLineShipped(line) {
  return isLineFullyShipped(line);
}

/** Split multi-shipment carrier / tracking fields (backend joins with " | "). */
function splitTrackingField(value) {
  const raw = String(value ?? "").trim();
  if (!raw || raw === "—") return [];
  return raw
    .split(/\s*\|\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Build carrier+number pairs for one or more shipments.
 * e.g. carriers "UPS | DHL" + numbers "111 | 222" → ["UPS 111", "DHL 222"]
 */
function getTrackingPairs(carrierRaw, trackingRaw) {
  const carriers = splitTrackingField(carrierRaw);
  const numbers = splitTrackingField(trackingRaw);
  if (!carriers.length && !numbers.length) return [];

  if (carriers.length === 1 && numbers.length > 1) {
    return numbers.map((n) => `${carriers[0]} ${n}`.trim()).filter(Boolean);
  }
  if (numbers.length === 1 && carriers.length > 1) {
    return carriers.map((c) => `${c} ${numbers[0]}`.trim()).filter(Boolean);
  }

  const count = Math.max(carriers.length, numbers.length);
  const pairs = [];
  for (let i = 0; i < count; i++) {
    const pair = [carriers[i], numbers[i]].filter(Boolean).join(" ");
    if (pair) pairs.push(pair);
  }
  return pairs;
}

/** Inline label (comma-separated) for compact contexts like Delivery Verification. */
function formatTrackingLabel(carrierRaw, trackingRaw) {
  const pairs = getTrackingPairs(carrierRaw, trackingRaw);
  return pairs.length ? pairs.join(", ") : "—";
}

function formatLineFulfillmentDisplay(line, unitsContext = null) {
  if (!line || typeof line !== "object") {
    return { statusLabel: "—", trackingLabel: "—", trackingPairs: [], cancelNote: "" };
  }
  const units = resolveEffectiveUnits({
    line,
    orderUnits: unitsContext?.orderUnits,
    listSaleRow: unitsContext?.listSaleRow,
    sale: unitsContext?.sale,
  });
  const fromUnits = formatLineFulfillmentDisplayFromUnits(units, line);
  if (fromUnits) return fromUnits;

  const status = getLineFulfillmentStatus(line);
  const carrier = String(line.tracking_carrier || line.ti_tracking_carrier || "").trim();
  const trackingNumber = String(line.tracking_number || line.ti_tracking_number || "").trim();
  const trackingPairs = getTrackingPairs(carrier, trackingNumber);
  const trackingLabel = trackingPairs.length ? trackingPairs.join(", ") : "—";
  const purchased = getLinePurchasedQty(line);
  const shipped = getLineShippedQty(line);

  if (NOT_REQUIRED_FULFILLMENT_STATUSES.has(status) || (!lineRequiresShipping(line) && shipped <= 0)) {
    return { statusLabel: "—", trackingLabel: "—", trackingPairs: [], cancelNote: "" };
  }
  if (purchased > 0) {
    const returned = getLineReturnedQty(line);
    const remaining = getLineRemainingShipQty(line);
    const cancelled = getLineCancelledFromShipQty(line);
    const cancelNote = cancelled > 0 ? `${cancelled}/${purchased} cancelled` : "";
    if (shipped <= 0 && cancelled > 0 && remaining <= 0) {
      return { statusLabel: "Cancelled", trackingLabel: "—", trackingPairs: [], cancelNote };
    }
    if (shipped <= 0) return { statusLabel: "Not shipped", trackingLabel: "—", trackingPairs: [], cancelNote: "" };
    // Nothing left to ship (remaining shipped and/or cancelled).
    if (remaining <= 0 && shipped >= purchased - Math.max(returned, cancelled)) {
      if (cancelled > 0 && shipped < purchased) {
        return { statusLabel: `Shipped ${shipped}/${purchased}`, trackingLabel, trackingPairs, cancelNote };
      }
      return { statusLabel: "Shipped", trackingLabel, trackingPairs, cancelNote };
    }
    if (shipped >= purchased) return { statusLabel: "Shipped", trackingLabel, trackingPairs, cancelNote };
    // Still awaiting more units to ship.
    return { statusLabel: `${shipped}/${purchased}`, trackingLabel, trackingPairs, cancelNote };
  }
  if (isLineFullyShipped(line) || SHIPPED_FULFILLMENT_STATUSES.has(status)) {
    return { statusLabel: "Shipped", trackingLabel, trackingPairs, cancelNote: "" };
  }
  if (["not_shipped", "pending_shipment", "awaiting_shipment", "unfulfilled", "pending", "ready_to_ship"].includes(status) || lineRequiresShipping(line)) {
    return { statusLabel: "Not shipped", trackingLabel: "—", trackingPairs: [], cancelNote: "" };
  }
  return { statusLabel: "—", trackingLabel: "—", trackingPairs: [], cancelNote: "" };
}

/** Sub-label under Description in order detail — unit counts for this line only. */
function formatOrderDetailLineQtyNote(line, unitsContext = null) {
  if (!line || typeof line !== "object") return "";
  const units = resolveEffectiveUnits({
    line,
    orderUnits: unitsContext?.orderUnits,
    listSaleRow: unitsContext?.listSaleRow,
    sale: unitsContext?.sale,
  });
  const fromUnits = formatOrderDetailLineQtyNoteFromUnits(units);
  if (fromUnits) return fromUnits;

  const purchased = getLinePurchasedQty(line);
  if (purchased <= 0) return "";
  const shipped = getLineShippedQty(line);
  const cancelled = getLineCancelledFromShipQty(line);
  const returned = getLineReturnedQty(line);
  const verified = getPreviouslyReceivedQty(line);
  const parts = [`${purchased} ordered`];
  if (shipped > 0) parts.push(`${shipped} shipped`);
  if (cancelled > 0) parts.push(`${cancelled} cancelled`);
  if (returned > 0) parts.push(`${returned} returned`);
  if (verified > 0) {
    parts.push(verified >= purchased ? "all verified" : `${verified} verified`);
  }
  return parts.join(" · ");
}

function mergeReturnRowWithSaleContext(returnRow, saleSibling) {
  if (!returnRow || typeof returnRow !== "object") return returnRow;
  if (!saleSibling) return returnRow;
  return {
    ...returnRow,
    pending_return: returnRow.pending_return || saleSibling.pending_return,
    pending_returns: returnRow.pending_returns || saleSibling.pending_returns,
    lines: Array.isArray(returnRow.lines) && returnRow.lines.length ? returnRow.lines : saleSibling.lines,
    transaction_return_items: returnRow.transaction_return_items || saleSibling.transaction_return_items,
  };
}

function pendingReturnItemMatchesProductScope(item, productUid, saleTiUids, saleLines = []) {
  if (!item || typeof item !== "object") return false;
  const tiUid = String(item.transaction_item_uid || item.ti_uid || "").trim();
  const bsId = String(item.ti_bs_id || "").trim();
  if (productUid && bsId && bsId === productUid) return true;
  if (tiUid && saleTiUids instanceof Set && saleTiUids.size && saleTiUids.has(tiUid)) return true;
  if (productUid && tiUid && Array.isArray(saleLines)) {
    const saleLine = saleLines.find((line) => String(line?.ti_uid || line?.transaction_item_uid || "").trim() === tiUid);
    if (saleLine && String(saleLine.ti_bs_id || "").trim() === productUid) return true;
  }
  return false;
}

/** Product-scoped return credit from pending_return.items (same API fields Return Details uses). */
function resolveScopedPendingReturnMoney(returnRow, saleSibling, { productUid, saleTiUids } = {}) {
  const merged = mergeReturnRowWithSaleContext(returnRow, saleSibling);
  const pendingList = getPendingReturnsList(merged);
  if (!pendingList.length) return null;

  const saleLines = Array.isArray(merged.lines) ? merged.lines : Array.isArray(saleSibling?.lines) ? saleSibling.lines : [];
  const hasScope = !!(productUid || (saleTiUids instanceof Set && saleTiUids.size));

  let subtotal = 0;
  let shipping = 0;
  let scopedItemCount = 0;
  let totalItemCount = 0;
  let bountyPaid = 0;
  let subtotalKnown = true;

  for (const pending of pendingList) {
    const items = Array.isArray(pending.items) ? pending.items : [];
    totalItemCount += items.length;
    for (const item of items) {
      if (hasScope && !pendingReturnItemMatchesProductScope(item, productUid, saleTiUids, saleLines)) continue;
      scopedItemCount += 1;
      const uid = String(item.transaction_item_uid || item.ti_uid || "").trim();
      const saleLine = saleLines.find((line) => String(line?.ti_uid || line?.transaction_item_uid || "").trim() === uid) || item;
      const shippedRet = Math.max(0, parseInt(item.return_shipped_qty, 10) || 0);
      const cancelUnshipped = Math.max(0, parseInt(item.cancel_unshipped_qty, 10) || 0);
      const qty = Math.max(0, parseInt(item.return_quantity ?? item.quantity ?? item.qty, 10) || shippedRet + cancelUnshipped);
      if (qty <= 0) continue;
      const lineMerch = parseAccountScreenLineMoneyField(item, ["line_merchandise_refund", "line_refund_amount", "line_merchandise", "merchandise_refund"]);
      if (lineMerch != null) subtotal += lineMerch;
      else subtotalKnown = false;
      const lineShip = parseReturnRefundShippingFromSource(item, ["line_shipping_refund", "shipping_refund", "returned_shipping", "refund_shipping"]);
      if (lineShip != null) {
        shipping += lineShip;
      }
      const lineBounty = parseFloat(item.line_bounty_reclaim ?? item.return_bounty ?? item.bounty_paid ?? NaN);
      if (Number.isFinite(lineBounty) && lineBounty !== 0) {
        bountyPaid += Math.abs(lineBounty);
      }
    }
  }

  if (!subtotalKnown && subtotal <= 0 && shipping <= 0) return null;

  // When every pending item belongs to this product, use the API estimated_refund total (includes tax).
  if (hasScope && scopedItemCount > 0 && scopedItemCount === totalItemCount && pendingList.length === 1) {
    const entryMoney = resolvePendingReturnEntryMoney(pendingList[0]);
    if (entryMoney.total) {
      return {
        total: entryMoney.total,
        bountyPaid: entryMoney.bountyPaid || (bountyPaid > 0 ? -bountyPaid : 0),
        totalKnown: true,
        bountyKnown: !!(entryMoney.bountyPaid || bountyPaid),
      };
    }
  }

  if (!subtotalKnown) {
    return {
      total: null,
      bountyPaid: bountyPaid > 0 ? -bountyPaid : 0,
      totalKnown: false,
      bountyKnown: bountyPaid > 0,
    };
  }

  const totalAbs = Math.round((subtotal + shipping) * 100) / 100;
  return {
    total: totalAbs > 0 ? -totalAbs : 0,
    bountyPaid: bountyPaid > 0 ? -bountyPaid : 0,
    totalKnown: totalAbs > 0,
    bountyKnown: bountyPaid > 0,
  };
}

/** Meta line under Mark items shipped rows (Ordered · cancelled · returned · left to ship). */
function formatOrderDetailShipLineMeta(row) {
  if (!row) return "";
  const parts = [`Ordered ${row.purchasedQty}`];
  if (row.cancelledQty > 0) parts.push(`${row.cancelledQty} cancelled`);
  if (row.returnedQty > 0) parts.push(`${row.returnedQty} returned`);
  if (row.remainingQty > 0) {
    parts.push(`${row.remainingQty} left to ship`);
  } else if (row.cancelledQty > 0 || row.returnedQty > 0) {
    parts.push("nothing left to ship");
  } else if (row.shippedQty > 0) {
    parts.push(`${row.shippedQty}/${row.purchasedQty} shipped`);
  } else {
    parts.push(`Qty ${row.purchasedQty}`);
  }
  return parts.join(" · ");
}

/** Order-level buyer verification summary for Order Details header / section. */
function formatOrderDetailVerifiedSummary(orderDetail, isSellerView = false, listSaleRow = null) {
  const units = listSaleRow?.units || orderDetail?.sale?.units;
  if (units && typeof units === "object") {
    const verified = parseNonNegativeInt(units.verified_qty) ?? 0;
    const active = parseNonNegativeInt(units.active_qty) ?? parseNonNegativeInt(units.purchased_qty) ?? 0;
    if (verified <= 0) return null;
    if (active > 0 && verified >= active) return isSellerView ? "Buyer verified all units" : "All units verified";
    return isSellerView ? `Buyer verified ${verified} of ${active} units` : `Verified ${verified} of ${active} units`;
  }

  const totals = summarizeReceivedUnitsFromOrderDetail(orderDetail);
  if (!totals || totals.received <= 0) return null;
  if (totals.received >= totals.purchased) {
    return isSellerView ? "Buyer verified all units" : "All units verified";
  }
  return isSellerView ? `Buyer verified ${totals.received} of ${totals.purchased} units` : `Verified ${totals.received} of ${totals.purchased} units`;
}

/**
 * How many units on a receipt line the buyer may still mark received.
 * Shipping-required lines are capped to shipped − already received − returned/reserved.
 * Lines with fulfillment_status=not_required (no shipping) stay fully verifiable.
 */
function getLineReturnShippedReservedQty(line, returnRows) {
  const fromLine = getLineReturnedQty(line);
  const tiUid = String(line?.ti_uid || line?.transaction_item_uid || "").trim();
  if (!tiUid || !Array.isArray(returnRows) || !returnRows.length) return fromLine;
  const split = buildExistingReturnSplitByLine(returnRows);
  const bucket = split[tiUid];
  const fromReturns = bucket?.splitKnown ? Math.max(0, bucket.shipped) : 0;
  return Math.max(fromLine, fromReturns);
}

function getVerifiableReceiveRemaining(line, orderRow, returnRows = null, orderUnits = null) {
  const units = resolveEffectiveUnits({ line, orderUnits, listSaleRow: orderRow, sale: orderRow });
  if (units && typeof units === "object") {
    const v2Remaining = parseNonNegativeInt(units.verifiable_remaining_qty);
    if (v2Remaining != null) return v2Remaining;
  }

  const remaining = getRemainingQtyToReceive(line);
  if (remaining <= 0) return 0;

  const status = getLineFulfillmentStatus(line);
  if (NOT_REQUIRED_FULFILLMENT_STATUSES.has(status)) return remaining;

  const hasShipFields =
    !!status ||
    line?.shipped_qty != null ||
    line?.ti_shipped_qty != null ||
    line?.shipped_quantity != null ||
    line?.ti_shipped_quantity != null ||
    line?.fulfillment_shipped_qty != null ||
    isTruthyShippingFlag(line?.shipped) ||
    isTruthyShippingFlag(line?.is_shipped) ||
    !!line?.ti_shipped_at ||
    !!line?.shipped_at;

  const orderNeedsShip = orderRow ? orderNeedsShipping(orderRow) : false;
  // Pickup / non-ship orders (or lines with no ship signal and no order shipping) → fully verifiable.
  if (!hasShipFields && !orderNeedsShip) return remaining;
  if (!hasShipFields && !lineRequiresShipping(line) && !orderNeedsShip) return remaining;

  const shipped = getLineShippedQty(line);
  const alreadyReceived = getPreviouslyReceivedQty(line);
  const returned = getLineReturnShippedReservedQty(line, returnRows);
  const shippedHeldByBuyer = Math.max(0, shipped - returned);
  const shippedNotYetReceived = Math.max(0, shippedHeldByBuyer - alreadyReceived);
  return Math.min(remaining, shippedNotYetReceived);
}

function canSelectReceiptLineForVerification(line, orderRow, returnRows = null, orderUnits = null) {
  return getVerifiableReceiveRemaining(line, orderRow, returnRows, orderUnits) > 0;
}

/**
 * Shipping progress for an order: none | partial | complete | unknown.
 * Works for transaction summary rows and order-detail `sale` objects with `lines`.
 * Lines with fulfillment_status=not_required are ignored.
 * Cancelled / returned unshipped units do not keep the order in "partial" —
 * remaining_to_ship (or returned_qty fallback) is the source of truth.
 */
function getOrderShippingProgress(sources) {
  const rows = Array.isArray(sources) ? sources.filter(Boolean) : sources ? [sources] : [];
  if (!rows.length) return "unknown";

  if (rows.every(orderFulfillmentIsNotRequired)) return "not_required";

  let candidateLines = [];
  for (const row of rows) {
    const lines = Array.isArray(row.lines) ? row.lines : Array.isArray(row.items) ? row.items : null;
    if (lines && lines.length) {
      candidateLines = candidateLines.concat(lines);
      continue;
    }
    candidateLines.push(row);
  }

  const withItemUid = candidateLines.filter((line) => String(line?.ti_uid || line?.transaction_item_uid || "").trim());
  // Only score real line items. Transaction summary rows (no ti_uid) must not be treated as unshipped items.
  const scoreLines = withItemUid.filter(lineRequiresShipping);

  const first = rows[0] || {};
  const unshippedCount = parseInt(first.unshipped_item_count ?? first.unshipped_count ?? first.items_unshipped ?? first.open_shipping_count, 10);
  const shippedCountField = parseInt(first.shipped_item_count ?? first.shipped_count ?? first.items_shipped, 10);
  const shippableCount = parseInt(first.shippable_item_count ?? first.items_requiring_shipping ?? first.shipping_required_count, 10);
  const txnStatus = String(first.fulfillment_status || first.shipping_status || first.order_fulfillment_status || first.transaction_fulfillment_status || "")
    .trim()
    .toLowerCase();

  if (NOT_REQUIRED_FULFILLMENT_STATUSES.has(txnStatus)) return "not_required";
  if (Number.isFinite(shippableCount) && shippableCount <= 0 && (first.shippable_item_count != null || first.has_shippable_items != null)) {
    return "not_required";
  }

  // Prefer line-level remaining qty when available — summary "partial" often still counts cancelled units.
  if (scoreLines.length) {
    let anyRemaining = false;
    let anyShipped = false;
    let anyKnownStatus = false;
    for (const line of scoreLines) {
      const status = getLineFulfillmentStatus(line);
      const shippedQty = getLineShippedQty(line);
      const remaining = getLineRemainingShipQty(line);
      if (status || isTruthyShippingFlag(line.shipped) || line.ti_shipped_at || line.shipped_at || shippedQty > 0 || remaining > 0) {
        anyKnownStatus = true;
      }
      if (remaining > 0) anyRemaining = true;
      if (shippedQty > 0) anyShipped = true;
    }
    if (!anyRemaining) {
      // Nothing left to ship (all shipped and/or cancelled before ship).
      return "complete";
    }
    if (anyShipped) return "partial";
    return anyKnownStatus || rows.some(orderNeedsShipping) ? "none" : "unknown";
  }

  if (Number.isFinite(unshippedCount)) {
    if (unshippedCount <= 0) return "complete";
    if (Number.isFinite(shippedCountField) && shippedCountField > 0) return "partial";
    if (Number.isFinite(shippableCount) && unshippedCount < shippableCount) return "partial";
    return "none";
  }
  if (Number.isFinite(shippableCount) && Number.isFinite(shippedCountField)) {
    if (shippableCount <= 0) return "not_required";
    if (shippedCountField >= shippableCount) return "complete";
    if (shippedCountField > 0) return "partial";
    return "none";
  }

  if (isTruthyShippingFlag(first.all_items_shipped)) {
    return "complete";
  }
  if (txnStatus === "delivered") {
    // Buyer receipt verify can set delivered without seller ship — require shipped qty evidence.
    if (Number.isFinite(shippedCountField) && Number.isFinite(shippableCount) && shippableCount > 0) {
      if (shippedCountField >= shippableCount) return "complete";
      if (shippedCountField > 0) return "partial";
    }
    return "none";
  }
  if (["in_transit", "shipped", "fulfilled", "complete"].includes(txnStatus)) {
    if (Number.isFinite(shippedCountField) && shippedCountField > 0) {
      if (Number.isFinite(shippableCount) && shippableCount > 0) {
        return shippedCountField >= shippableCount ? "complete" : "partial";
      }
      return "complete";
    }
    return "none";
  }
  if (txnStatus === "partial" || txnStatus === "partially_shipped") return "partial";
  // Summary status can stay not_shipped while individual lines are partially shipped.
  if (Number.isFinite(shippedCountField) && shippedCountField > 0) {
    if (Number.isFinite(unshippedCount) && unshippedCount > 0) return "partial";
    if (Number.isFinite(shippableCount) && shippedCountField < shippableCount) return "partial";
    return "complete";
  }
  if (["not_shipped", "pending_shipment", "awaiting_shipment", "unfulfilled"].includes(txnStatus)) return "none";

  // Summary-only list row (shipping address, no line statuses) → unknown until hydrated from order detail.
  if (withItemUid.length > 0 && withItemUid.every((line) => !lineRequiresShipping(line))) {
    return "not_required";
  }
  return "unknown";
}

/**
 * Receipt APIs should include ti_shipped_qty, remaining_to_ship, and cancelled_qty.
 * Log when delivery verification would have required order-detail enrich.
 */
function assertReceiptLinesHaveFulfillmentFields(receiptLines, orderUid) {
  if (!Array.isArray(receiptLines)) return;
  for (const line of receiptLines) {
    if (!lineRequiresShipping(line)) continue;
    const purchased = Math.max(getLinePurchasedQty(line), getReceiptLineQty(line));
    if (purchased <= 0) continue;

    const tiUid = String(line.ti_uid || line.transaction_item_uid || "").trim();
    const shipped = getLineShippedQty(line);
    const hasRemainingField = line.remaining_to_ship != null || line.remaining_ship_qty != null;
    const hasCancelledField = line.cancelled_qty != null || line.canceled_qty != null;

    if (shipped > 0 && shipped < purchased && !hasRemainingField && !hasCancelledField) {
      console.error("[AccountScreen] Receipt line missing fulfillment fields for delivery verification (previously required order-detail enrich)", { orderUid, ti_uid: tiUid, purchased, shipped });
    }
  }
}

/** True when list payload itself has enough fulfillment signal (no order-detail fetch needed). */
function listRowHasExplicitShippingProgress(row) {
  if (!row || typeof row !== "object") return false;
  if (Number.isFinite(parseInt(row.unshipped_item_count ?? row.unshipped_count ?? row.items_unshipped ?? row.open_shipping_count, 10))) {
    return true;
  }
  if (Number.isFinite(parseInt(row.shipped_item_count ?? row.shipped_count ?? row.items_shipped, 10))) return true;
  if (Number.isFinite(parseInt(row.shippable_item_count ?? row.items_requiring_shipping, 10))) return true;
  if (row.all_items_shipped != null && String(row.all_items_shipped).trim() !== "") return true;
  const status = String(row.fulfillment_status || row.shipping_status || row.order_fulfillment_status || row.transaction_fulfillment_status || "")
    .trim()
    .toLowerCase();
  if (status) return true;
  const lines = Array.isArray(row.lines) ? row.lines : Array.isArray(row.items) ? row.items : null;
  if (lines && lines.some((line) => getLineFulfillmentStatus(line) || isLineShipped(line) || NOT_REQUIRED_FULFILLMENT_STATUSES.has(getLineFulfillmentStatus(line)))) {
    return true;
  }
  if (String(row.ti_uid || row.transaction_item_uid || "").trim() && getLineFulfillmentStatus(row)) return true;
  return false;
}

/** True when the purchase list Delivered column should show "—" (pickup/virtual/no shippable items). */
function purchaseRowDeliveredNotApplicable(row) {
  if (!row || typeof row !== "object") return true;
  if (row.has_shippable_items === 0 || row.has_shippable_items === "0" || row.has_shippable_items === false) return true;
  const status = String(row.fulfillment_status || row.ti_fulfillment_status || row.shipping_status || "")
    .trim()
    .toLowerCase();
  if (status === "not_required") return true;
  return orderFulfillmentIsNotRequired(row);
}

/** Purchased units on a purchase list row — backend source: ti_bs_qty. */
function resolvePurchaseRowShippableUnits(row) {
  if (!row || typeof row !== "object") return 0;
  return Math.max(0, parseInt(row.ti_bs_qty, 10) || 0);
}

/** Seller-shipped units on a purchase list row — backend source: ti_shipped_qty, all_items_shipped. */
function resolvePurchaseRowShippedUnits(row) {
  if (!row || typeof row !== "object") return 0;
  const purchased = resolvePurchaseRowShippableUnits(row);
  if (isTruthyShippingFlag(row.all_items_shipped) && purchased > 0) return purchased;
  return Math.max(0, parseInt(row.ti_shipped_qty, 10) || 0);
}

/** Resolve shipping progress for Delivered column — trust list row fields; override from optimistic ship saves only. */
function resolveShippingProgressForDisplay(saleRows, shippingProgressOverride) {
  const rows = Array.isArray(saleRows) ? saleRows.filter(Boolean) : [];
  if (rows.every(purchaseRowDeliveredNotApplicable)) return "not_required";

  if (shippingProgressOverride === "complete" || shippingProgressOverride === "partial" || shippingProgressOverride === "none" || shippingProgressOverride === "not_required") {
    return shippingProgressOverride;
  }
  return getOrderShippingProgress(rows);
}

function getOrderDeliveredStatus(saleRows, shippingProgressOverride) {
  if (!Array.isArray(saleRows) || !saleRows.length) return "—";
  const displayLabel = getRowDisplayLabel(saleRows[0], "delivered_label");
  if (displayLabel) return displayLabel;

  // Pickup / virtual / not_required — shipping column does not apply.
  if (saleRows.every(purchaseRowDeliveredNotApplicable)) {
    return "—";
  }

  const progress = resolveShippingProgressForDisplay(saleRows, shippingProgressOverride);
  if (progress === "not_required") return "—";
  if (progress === "none") return "Not Shipped";
  if (progress === "partial") return "Partial";
  // progress === "complete": all shipping work done → Shipped until buyer verifies receipt
  // progress === "unknown" with shipping but no line-level data: wait for order-detail hydration (don't flash Not Shipped)
  if (progress === "unknown" && saleRows.some((row) => orderNeedsShipping(row))) {
    return "—";
  }
  if (progress === "complete") {
    if (saleRows.some((row) => isPurchaseFullyReceivedByQty(row))) return "Delivered";
    return "Shipped";
  }
  if (saleRows.some(purchaseHasVerifiableRemaining)) return "Pending";
  return "Not Shipped";
}

/** True when purchase qty evidence shows the buyer has confirmed full receipt. */
function isPurchaseFullyReceivedByQty(transaction) {
  if (!transaction || typeof transaction !== "object") return false;
  if (isTruthyShippingFlag(transaction.all_items_received)) return true;

  const hydratedReceived = parseInt(transaction.received_units ?? transaction.received_units_total, 10);
  const hydratedPurchased = parseInt(transaction.purchased_units ?? transaction.purchased_units_total, 10);
  if (Number.isFinite(hydratedReceived) && Number.isFinite(hydratedPurchased) && hydratedPurchased > 0) {
    return hydratedReceived >= hydratedPurchased;
  }

  const purchased = Math.max(0, parseInt(transaction.ti_bs_qty, 10) || 0);
  const unitTotal = hydratedPurchased > 0 ? hydratedPurchased : purchased;

  if (unitTotal > 0 && transaction.ti_received_qty != null && String(transaction.ti_received_qty).trim() !== "") {
    const received = Math.max(0, Math.round(parsePrice(transaction.ti_received_qty)));
    if (received >= unitTotal) return true;
  }

  const receivedCount = parseInt(transaction.received_item_count ?? transaction.delivered_item_count ?? transaction.items_received, 10);
  const shippableCount = parseInt(transaction.shippable_item_count ?? transaction.items_requiring_shipping ?? transaction.shipping_required_count, 10);
  const itemCount = parseInt(transaction.item_count ?? transaction.total_item_count, 10);

  // shippable_item_count is often line-item count (1) while ti_bs_qty / purchased_units is unit count (3).
  let totalItems = unitTotal > 0 ? unitTotal : 0;
  if (Number.isFinite(itemCount) && itemCount > totalItems) totalItems = itemCount;
  if (Number.isFinite(shippableCount) && shippableCount > 0) {
    if (shippableCount >= totalItems) totalItems = shippableCount;
    else if (totalItems <= 0) totalItems = shippableCount;
  }

  if (Number.isFinite(receivedCount) && totalItems > 0 && receivedCount >= totalItems) {
    return true;
  }

  return false;
}

/** True when the buyer can still verify at least one unit on this purchase row. */
function purchaseHasVerifiableRemaining(row) {
  if (!row || typeof row !== "object") return false;
  if (isTruthyShippingFlag(row.all_items_received)) return false;
  const units = row?.units;
  if (units && typeof units === "object") {
    const remaining = parseNonNegativeInt(units.verifiable_remaining_qty);
    if (remaining != null) return remaining > 0;
    const verified = parseNonNegativeInt(units.verified_qty) ?? 0;
    const active = parseNonNegativeInt(units.active_qty) ?? parseNonNegativeInt(units.purchased_qty) ?? 0;
    if (active > 0) return verified < active;
  }
  return !isPurchaseFullyReceivedByQty(row);
}

/** Extract v3 purchases.rows[] item from PUT /api/v1/transactions (delivery verification / fulfillment). */
function extractPurchaseRowFromTransactionWriteResponse(json) {
  const root = json && typeof json === "object" ? json : {};
  const data = root.data && typeof root.data === "object" ? root.data : root;
  if (data.purchase_row && typeof data.purchase_row === "object") return data.purchase_row;
  if (root.purchase_row && typeof root.purchase_row === "object") return root.purchase_row;
  const rows = data.purchases?.rows ?? root.purchases?.rows;
  if (Array.isArray(rows) && rows.length === 1 && rows[0] && typeof rows[0] === "object") return rows[0];
  return null;
}

function applyAccountScreenPurchaseRowUpdate(rows, purchaseRow) {
  if (!purchaseRow || typeof purchaseRow !== "object") return Array.isArray(rows) ? rows : [];
  const list = Array.isArray(rows) ? rows : [];
  const txnKey = String(purchaseRow.transaction_uid || purchaseRow.order_uid || purchaseRow.row_uid || "").trim();
  if (!txnKey) return list;
  let replaced = false;
  const next = list.map((row) => {
    const rowTxn = String(row?.transaction_uid || row?.original_transaction_uid || row?.order_uid || row?.row_uid || "").trim();
    if (rowTxn !== txnKey) return row;
    replaced = true;
    return { ...row, ...purchaseRow };
  });
  return replaced ? next : list;
}

/**
 * True when this purchase row should show the buyer "Verify" received action.
 * Prefer BE `display.received_action`; fall back to received_label patterns that mean
 * units are still awaiting buyer confirmation (e.g. "4/8", "Partial", "No").
 */
function buyerPurchaseNeedsReceiptVerification(transaction, receivedLabel = null, deliveredLabel = null) {
  if (!transaction || isReturnListRow(transaction)) return false;

  const action = String(transaction.display?.received_action || "")
    .trim()
    .toLowerCase();
  if (action === "verify") return true;
  if (action === "status") return false;

  const label = String(receivedLabel || transaction.display?.received_label || getRowDisplayLabel(transaction, "received_label") || "").trim();
  if (/^verify$/i.test(label)) return true;
  if (/^(yes|refunded|pending|rejected|cc issue|stripe fail|stripe_fail|—|–|-|na|n\/a)$/i.test(label)) {
    return false;
  }

  const fraction = parseFractionStatusLabel(label);
  const needsVerifyLabel = label === "No" || label === "Partial" || !!fraction;
  if (!needsVerifyLabel) return false;

  const delivered = String(deliveredLabel || transaction.display?.delivered_label || getRowDisplayLabel(transaction, "delivered_label") || "")
    .trim()
    .toLowerCase();
  const deliveredIndicatesShipped = delivered === "partial" || delivered === "shipped" || delivered === "delivered" || delivered === "returning" || !!parseFractionStatusLabel(delivered);

  if (deliveredIndicatesShipped) return true;
  // Units remain verifiable — allow verify even if delivered label is sparse.
  if (purchaseHasVerifiableRemaining(transaction)) return true;
  return false;
}

/** Yes/No/Partial from ti_received_qty vs purchased units on list rows (buyer-confirmed receipt). */
function getUnitReceivedStatusFromSaleRows(saleRows) {
  if (!Array.isArray(saleRows) || !saleRows.length) return null;
  let hasExplicitLineReceived = false;
  let purchasedTracked = 0;
  let receivedTracked = 0;
  for (const row of saleRows) {
    if (row?.ti_received_qty == null || String(row.ti_received_qty).trim() === "") continue;
    hasExplicitLineReceived = true;
    purchasedTracked += getSaleLineQty(row);
    receivedTracked += Math.max(0, Math.round(parsePrice(row.ti_received_qty)));
  }
  if (!hasExplicitLineReceived || purchasedTracked <= 0) return null;
  if (receivedTracked <= 0) return "No";
  if (receivedTracked >= purchasedTracked) return "Yes";
  return "Partial";
}

/**
 * Received status for seller ORDERS (and product-sales order rows).
 * Prefers unit totals / ti_received_qty / list counts.
 * Partial = some but not all units confirmed received while order is still open.
 */
function getOrderReceivedStatusFromSaleRows(saleRows) {
  if (!Array.isArray(saleRows) || !saleRows.length) return "—";
  const first = saleRows[0] || {};

  if (isTruthyShippingFlag(first.all_items_received)) return "Yes";

  // Hydrated unit totals from order-detail lines (most accurate for Partial).
  const hydratedReceived = parseInt(first.received_units ?? first.received_units_total, 10);
  const hydratedPurchased = parseInt(first.purchased_units ?? first.purchased_units_total, 10);
  if (Number.isFinite(hydratedReceived) && Number.isFinite(hydratedPurchased) && hydratedPurchased > 0) {
    if (hydratedReceived <= 0) return "No";
    if (hydratedReceived >= hydratedPurchased) return "Yes";
    return "Partial";
  }

  // ti_received_qty is unit-level buyer confirmation — prefer over received_item_count (often line counts).
  const fromUnitReceived = getUnitReceivedStatusFromSaleRows(saleRows);
  if (fromUnitReceived) return fromUnitReceived;

  const receivedCount = parseInt(first.received_item_count ?? first.delivered_item_count ?? first.items_received, 10);
  const shippableCount = parseInt(first.shippable_item_count ?? first.items_requiring_shipping, 10);
  const purchasedUnits = saleRows.reduce((sum, row) => sum + getSaleLineQty(row), 0);

  if (Number.isFinite(receivedCount) && receivedCount >= 0) {
    // Prefer shippable line-item counts when the API provides them.
    if (Number.isFinite(shippableCount) && shippableCount > 0) {
      if (receivedCount >= shippableCount) return "Yes";
      if (receivedCount > 0) return "Partial";
    } else if (purchasedUnits > 0) {
      // Unit totals on summary rows (no shippable line counts).
      if (receivedCount >= purchasedUnits) return "Yes";
      if (receivedCount > 0) return "Partial";
    }
  }

  // No buyer-verified receipt evidence.
  return "No";
}

/** Seller order-table Received label — backend display.received_label only. */
function formatOrderReceivedStatusLabel(saleRows, sellerLines = null) {
  const row = saleRows?.[0];
  if (!row) return ACCOUNT_SCREEN_DISPLAY_NA;
  if (isReturnListRow(row)) {
    const logistics = resolveReturnLogisticsLabels(row);
    return logistics?.received || ACCOUNT_SCREEN_DISPLAY_NA;
  }
  return getAccountScreenDisplayLabel(row, "received_label");
}

function parseFractionStatusLabel(label) {
  const match = String(label || "")
    .trim()
    .match(/^(\d+)\/(\d+)$/);
  if (!match) return null;
  const num = parseInt(match[1], 10);
  const den = parseInt(match[2], 10);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  return { num, den };
}

function getReturnRowUnits(row) {
  const qty = parseInt(row?.ti_bs_qty, 10);
  if (Number.isFinite(qty) && qty !== 0) return Math.abs(qty);
  const returnQty = parseInt(row?.return_quantity ?? row?.return_qty, 10);
  if (Number.isFinite(returnQty) && returnQty > 0) return returnQty;
  return 1;
}

function sellerReturnRowIsPendingAttention(row, returnStatusesByKey) {
  if (!row || !isReturnListRow(row)) return false;
  if (isPendingReturnListRow(row)) return true;
  const logistics = resolveReturnLogisticsLabels(row);
  if (!logistics) return false;
  if (logistics.return_status === "returning") return true;
  if (logistics.refund_status === "pending" || logistics.refund_status === "stripe_fail") return true;
  return false;
}

function sumCompletedReturnUnitsForOrder(orderUid, sellerLines, expertiseUid, returnStatusesByKey) {
  let total = 0;
  for (const row of sellerLines || []) {
    if (!isReturnListRow(row)) continue;
    if (resolveListRowOrderUid(row) !== orderUid) continue;
    if (expertiseUid) {
      const rowProduct = String(row.ti_bs_id || "").trim();
      if (rowProduct && rowProduct !== expertiseUid) continue;
    }
    if (isPendingReturnListRow(row)) continue;
    const logistics = resolveReturnLogisticsLabels(row);
    if (!logistics) continue;
    const completed = (logistics.return_status === "returned" && logistics.refund_status === "refunded") || (logistics.return_status === "cancelled" && logistics.refund_status === "refunded");
    if (completed) total += getReturnRowUnits(row);
  }
  return total;
}

/** Same-order sale + return list rows only (never cross-order product totals). */
function filterListRowsForOrder(orderUid, rows) {
  if (!orderUid || orderUid === "—" || !Array.isArray(rows) || !rows.length) return null;
  const scoped = rows.filter((row) => resolveListRowOrderUid(row) === orderUid);
  return scoped.length ? scoped : null;
}

/** Purchased/received totals with completed returns subtracted from the verification denominator. */
function summarizeSaleRowVerification(row, sellerLines, returnStatusesByKey) {
  const orderUid = resolveListRowOrderUid(row);
  const expertiseUid = String(row?.ti_bs_id || "").trim();

  let purchased = 0;
  let received = 0;

  const hydratedPurchased = parseInt(row?.purchased_units ?? row?.purchased_units_total, 10);
  const hydratedReceived = parseInt(row?.received_units ?? row?.received_units_total, 10);
  if (Number.isFinite(hydratedPurchased) && hydratedPurchased > 0) {
    purchased = hydratedPurchased;
    received = Number.isFinite(hydratedReceived) ? Math.max(0, hydratedReceived) : 0;
  } else {
    purchased = getSaleLineQty(row);
    if (row?.ti_received_qty != null && String(row.ti_received_qty).trim() !== "") {
      received = Math.max(0, Math.round(parsePrice(row.ti_received_qty)));
    } else {
      const receivedCount = parseInt(row?.received_item_count ?? row?.delivered_item_count ?? row?.items_received, 10);
      if (Number.isFinite(receivedCount) && receivedCount >= 0) received = receivedCount;
    }
  }

  let cancelledFromLines = 0;
  let returnedFromLines = 0;
  for (const line of [...(Array.isArray(row?.lines) ? row.lines : []), ...(Array.isArray(row?._sale_detail_lines) ? row._sale_detail_lines : [])]) {
    cancelledFromLines += getLineCancelledQty(line);
    returnedFromLines += getLineReturnedQty(line);
  }
  const returnedFromRows = sumCompletedReturnUnitsForOrder(orderUid, sellerLines, expertiseUid, returnStatusesByKey);
  const hasLineSplit = cancelledFromLines > 0 || returnedFromLines > 0;
  const cancelled = cancelledFromLines;
  const returned = hasLineSplit ? returnedFromLines : Math.max(returnedFromLines, returnedFromRows);
  const activePurchased = hasLineSplit ? Math.max(0, purchased - cancelled - returned) : Math.max(0, purchased - returned);

  return { purchased, received, cancelled, returned, activePurchased };
}

/**
 * True when shippable_item_count is a line-item count, not unit count.
 * Post-cancel rows often have shippable=2 with purchased=3 — trust those when unit fields reconcile.
 */
function listRowShippableCountLooksLikeLineItems({ shippableCount, purchasedUnits, shipped, unshippedCount, cancelled }) {
  if (!Number.isFinite(shippableCount) || shippableCount <= 0) return false;
  if (purchasedUnits <= shippableCount) return false;

  const unshipped = Number.isFinite(unshippedCount) ? Math.max(0, unshippedCount) : null;
  const cancel = Math.max(0, cancelled || 0);
  const ship = Math.max(0, shipped || 0);
  // Unit-level aggregates agree — shippable_item_count is already in units (e.g. 3 ordered, 1 cancelled → 2).
  if (unshipped != null && ship + unshipped + cancel === purchasedUnits && shippableCount === ship + unshipped) {
    return false;
  }
  // Typical mismatch: one line item row, multi-qty purchase (shippable=1, purchased=3).
  return shippableCount < purchasedUnits;
}

/** Shipped vs active shippable units (returns reduce the ship obligation). */
function summarizeSaleRowShipping(row, sellerLines, returnStatusesByKey) {
  const verification = summarizeSaleRowVerification(row, sellerLines, returnStatusesByKey);
  const activeTotal = verification.activePurchased > 0 ? verification.activePurchased : verification.purchased;

  let shipped = 0;
  let shippableTotal = 0;
  let hasLineData = false;

  for (const line of [...(Array.isArray(row?.lines) ? row.lines : []), ...(Array.isArray(row?._sale_detail_lines) ? row._sale_detail_lines : [])]) {
    if (!lineRequiresShipping(line) && getLineShippedQty(line) <= 0) continue;
    hasLineData = true;
    const purchased = getLinePurchasedQty(line) || getSaleLineQty(line);
    const cancelled = getLineCancelledQty(line);
    const shippableLine = Math.max(0, purchased - cancelled);
    shippableTotal += shippableLine;
    shipped += Math.min(getLineShippedQty(line), shippableLine);
  }

  if (!hasLineData) {
    const shippedCount = parseInt(row?.shipped_item_count ?? row?.shipped_count ?? row?.items_shipped, 10);
    const tiShippedQty = parseInt(row?.ti_shipped_qty, 10);
    const shippableCount = parseInt(row?.shippable_item_count ?? row?.items_requiring_shipping ?? row?.shipping_required_count, 10);
    const unshippedCount = parseInt(row?.unshipped_item_count ?? row?.unshipped_count ?? row?.items_unshipped ?? row?.open_shipping_count, 10);
    if (Number.isFinite(shippedCount) && shippedCount >= 0) shipped = shippedCount;
    if (Number.isFinite(tiShippedQty) && tiShippedQty >= 0 && tiShippedQty > shipped) shipped = tiShippedQty;

    const shippableLooksLikeLineItems = listRowShippableCountLooksLikeLineItems({
      shippableCount,
      purchasedUnits: verification.purchased,
      shipped,
      unshippedCount,
      cancelled: verification.cancelled,
    });
    if (shippableLooksLikeLineItems) {
      // activeTotal = purchased minus cancelled/returned when line split is known.
      shippableTotal = activeTotal;
    } else if (Number.isFinite(shippableCount) && shippableCount > 0) {
      shippableTotal = Math.max(0, shippableCount - verification.cancelled);
    } else {
      shippableTotal = activeTotal;
    }

    if (shipped <= 0 && Number.isFinite(unshippedCount) && shippableTotal > unshippedCount) {
      shipped = Math.max(0, shippableTotal - unshippedCount);
    }
  }

  if (shippableTotal <= 0 && orderNeedsShipping(row)) shippableTotal = activeTotal;
  shipped = Math.min(Math.max(0, shipped), shippableTotal > 0 ? shippableTotal : Math.max(0, shipped));

  return { shipped: Math.max(0, shipped), shippableTotal: Math.max(0, shippableTotal), activeTotal, returned: verification.returned };
}

/** Seller order-table Delivered label — backend display.delivered_label only. */
function formatOrderDeliveredStatusLabel(saleRows, sellerLines = null) {
  const row = saleRows?.[0];
  if (!row) return ACCOUNT_SCREEN_DISPLAY_NA;
  if (isReturnListRow(row)) {
    const logistics = resolveReturnLogisticsLabels(row);
    return logistics?.delivered || ACCOUNT_SCREEN_DISPLAY_NA;
  }
  return getAccountScreenDisplayLabel(row, "delivered_label");
}

const SELLER_ATTENTION_PRIORITY = { red: 3, orange: 2, purple: 1 };

function maxSellerAttentionLevel(current, next) {
  if (!next) return current;
  if (!current) return next;
  return SELLER_ATTENTION_PRIORITY[next] > SELLER_ATTENTION_PRIORITY[current] ? next : current;
}

/** True when the seller still has units to ship on a shipping-required order. */
function sellerOrderNeedsShippingAction(row, shippingProgressOverride, sellerLines = null, returnStatusesByKey = null) {
  if (!row || isReturnListRow(row)) return false;
  if (!orderNeedsShipping(row) || orderFulfillmentIsNotRequired(row)) return false;

  const units = row?.units;
  if (units && typeof units === "object") {
    const remaining = parseNonNegativeInt(units.remaining_to_ship_qty);
    if (remaining != null) return remaining > 0;
    const shipped = parseNonNegativeInt(units.shipped_qty) ?? 0;
    const active = parseNonNegativeInt(units.active_qty) ?? parseNonNegativeInt(units.purchased_qty) ?? 0;
    if (active > 0) return shipped < active;
  }

  if (sellerLines) {
    const shipping = summarizeSaleRowShipping(row, sellerLines, returnStatusesByKey);
    const total = shipping.shippableTotal > 0 ? shipping.shippableTotal : shipping.activeTotal;
    if (total > 0) return shipping.shipped < total;
  }

  const progress =
    shippingProgressOverride === "complete" || shippingProgressOverride === "partial" || shippingProgressOverride === "none" || shippingProgressOverride === "not_required"
      ? shippingProgressOverride
      : getOrderShippingProgress([row]);

  if (progress === "complete" || progress === "not_required") return false;

  const unshippedCount = parseInt(row.unshipped_item_count ?? row.unshipped_count ?? row.items_unshipped ?? row.open_shipping_count, 10);
  if (Number.isFinite(unshippedCount) && unshippedCount <= 0) return false;
  if (isTruthyShippingFlag(row.all_items_shipped)) return false;

  const delivered = getOrderDeliveredStatus([row], progress);
  if (delivered === "Not Shipped" || delivered === "Partial" || delivered === "Pending") return true;
  const fraction = parseFractionStatusLabel(delivered);
  if (fraction && fraction.num < fraction.den) return true;
  return progress === "partial" || progress === "none";
}

/** Sale where the buyer has not fully verified active (non-returned) units. */
function sellerOrderNeedsVerificationAction(row, sellerLines, returnStatusesByKey) {
  if (!row || isReturnListRow(row)) return false;

  const units = row?.units;
  if (units && typeof units === "object") {
    const verified = parseNonNegativeInt(units.verified_qty) ?? 0;
    const active = parseNonNegativeInt(units.active_qty) ?? parseNonNegativeInt(units.purchased_qty) ?? 0;
    if (active <= 0) return false;
    return verified < active;
  }

  const totals = summarizeSaleRowVerification(row, sellerLines, returnStatusesByKey);
  if (totals.activePurchased <= 0) return false;
  return totals.received < totals.activePurchased;
}

function sellerOrderHasPendingReturnAttention(row, sellerLines, returnStatusesByKey) {
  if (!row || isReturnListRow(row)) return false;
  const orderUid = resolveListRowOrderUid(row);
  const expertiseUid = String(row.ti_bs_id || "").trim();
  for (const sibling of sellerLines || []) {
    if (!isReturnListRow(sibling)) continue;
    if (resolveListRowOrderUid(sibling) !== orderUid) continue;
    if (expertiseUid && String(sibling.ti_bs_id || "").trim() !== expertiseUid) continue;
    if (sellerReturnRowIsPendingAttention(sibling, returnStatusesByKey)) return true;
  }
  if (isPendingReturnListRow(row)) return true;
  if (row.pending_return || (Array.isArray(row.pending_returns) && row.pending_returns.length)) return true;
  return false;
}

/** Priority: red (shipping) > orange (verification) > purple (pending return/refund). */
function resolveSellerOrderAttentionLevel(row, sellerLines, returnStatusesByKey) {
  if (!row || isReturnListRow(row)) return null;
  if (sellerOrderNeedsShippingAction(row, null, sellerLines, returnStatusesByKey)) return "red";
  if (sellerOrderNeedsVerificationAction(row, sellerLines, returnStatusesByKey)) return "orange";
  if (sellerOrderHasPendingReturnAttention(row, sellerLines, returnStatusesByKey)) return "purple";
  return null;
}

function resolveSellerReturnRowAttentionLevel(row, returnStatusesByKey) {
  return sellerReturnRowIsPendingAttention(row, returnStatusesByKey) ? "purple" : null;
}

function resolveOfferingSoldQtyAttentionLevel(expertiseUid, sellerTx, returnStatusesByKey) {
  const uid = String(expertiseUid || "").trim();
  if (!uid) return null;
  let level = null;
  for (const row of sellerTx || []) {
    if (String(row.ti_bs_id || "").trim() !== uid) continue;
    if (isReturnListRow(row)) {
      level = maxSellerAttentionLevel(level, resolveSellerReturnRowAttentionLevel(row, returnStatusesByKey));
      continue;
    }
    level = maxSellerAttentionLevel(level, resolveSellerOrderAttentionLevel(row, sellerTx, returnStatusesByKey));
  }
  return level;
}

/** Sum purchased vs received units from an order-detail sale.lines payload. */
function summarizeReceivedUnitsFromOrderDetail(orderDetail) {
  const sale = orderDetail?.sale || orderDetail;
  const lines = Array.isArray(sale?.lines) ? sale.lines : [];
  if (!lines.length) return null;
  let purchased = 0;
  let received = 0;
  for (const line of lines) {
    purchased += Math.max(0, getLinePurchasedQty(line) || getReceiptLineQty(line));
    received += Math.max(0, Math.round(parsePrice(line.ti_received_qty ?? line.received_qty)));
  }
  if (purchased <= 0) return null;
  return { purchased, received };
}

/** Sum shipped vs shippable units from order-detail sale.lines (source of truth for Delivered column). */
function summarizeShippedUnitsFromOrderDetail(orderDetail) {
  const sale = orderDetail?.sale || orderDetail;
  const lines = Array.isArray(sale?.lines) ? sale.lines : [];
  if (lines.length) {
    let shipped = 0;
    let shippable = 0;
    for (const line of lines) {
      if (!lineRequiresShipping(line) && getLineShippedQty(line) <= 0) continue;
      const purchased = Math.max(0, getLinePurchasedQty(line) || getReceiptLineQty(line));
      const cancelled = getLineCancelledQty(line);
      const shippableLine = Math.max(0, purchased - cancelled);
      shippable += shippableLine;
      shipped += Math.min(getLineShippedQty(line), shippableLine);
    }
    if (shippable > 0) return { shipped, shippable, lines };
  }
  const shippedField = parseInt(sale?.shipped_item_count ?? sale?.shipped_count ?? sale?.items_shipped, 10);
  const shippableField = parseInt(sale?.shippable_item_count ?? sale?.items_requiring_shipping ?? sale?.shipping_required_count, 10);
  if (Number.isFinite(shippedField) || Number.isFinite(shippableField)) {
    return {
      shipped: Number.isFinite(shippedField) ? Math.max(0, shippedField) : 0,
      shippable: Number.isFinite(shippableField) ? Math.max(0, shippableField) : 0,
      lines,
    };
  }
  return null;
}

function sumBusinessOrderRows(rows) {
  return (rows || []).reduce(
    (acc, row) => ({
      total: acc.total + (row.total || 0),
      bountyPaid: acc.bountyPaid + (row.bountyPaid || 0),
    }),
    { total: 0, bountyPaid: 0 },
  );
}

function sellerSaleRowMatchesProduct(row, productUid, saleTiUids) {
  if (!isSellerSaleListRow(row)) return false;
  const bsId = String(row.ti_bs_id || "").trim();
  if (productUid && bsId && bsId === productUid) return true;
  const tiUid = String(row.ti_uid || row.transaction_item_uid || "").trim();
  if (tiUid && saleTiUids instanceof Set && saleTiUids.size && saleTiUids.has(tiUid)) return true;
  return false;
}

function buildProductSalesOrderRows(product, sellerLines, bountyLines) {
  const productUid = String(product?.productUid || product?.expertiseUid || "").trim();
  const bountySaleRows = (product?.sales || []).filter((row) => isSellerSaleListRow(row));
  const saleTiUids = new Set();
  for (const sale of bountySaleRows) {
    const tiUid = String(sale.ti_uid || sale.transaction_item_uid || "").trim();
    if (tiUid) saleTiUids.add(tiUid);
  }
  for (const row of sellerLines || []) {
    if (!isSellerSaleListRow(row)) continue;
    const bsId = String(row.ti_bs_id || "").trim();
    if (productUid && bsId === productUid) {
      const tiUid = String(row.ti_uid || row.transaction_item_uid || "").trim();
      if (tiUid) saleTiUids.add(tiUid);
    }
  }
  const sellerSaleRows = (sellerLines || []).filter((row) => sellerSaleRowMatchesProduct(row, productUid, saleTiUids));
  const saleRows = sellerSaleRows.length ? sellerSaleRows : bountySaleRows;
  const orderUids = new Set();
  for (const sale of saleRows) {
    const tiUid = String(sale.ti_uid || sale.transaction_item_uid || "").trim();
    if (tiUid) saleTiUids.add(tiUid);
    const orderUid = resolveListRowOrderUid(sale);
    if (orderUid !== "—") orderUids.add(orderUid);
  }
  const returnRows = (sellerLines || []).filter((row) => {
    if (!isReturnListRow(row)) return false;
    if (!orderUids.has(resolveListRowOrderUid(row))) return false;
    return returnRowMatchesProductScope(row, productUid, saleTiUids);
  });
  const scopedLines = [...saleRows, ...returnRows];
  return buildBusinessOrdersListFromSellerTransactions(scopedLines, bountyLines, {
    productSummary: true,
    productUid,
    saleTiUids,
  }).map(enrichProductSummaryTableRow);
}

function getProductSummaryLinePayload(row) {
  if (!row || typeof row !== "object") return row;
  const hasReturnQty = row.return_quantity != null || row.return_qty != null;
  if (hasReturnQty) return row;
  const lines = collectReturnEventLinesFromRow(row);
  if (lines.length === 1) return { ...row, ...lines[0] };
  if (lines.length > 1) {
    const tiUid = String(row.ti_uid || row.transaction_item_uid || "").trim();
    const bsId = String(row.ti_bs_id || "").trim();
    const match = lines.find((line) => {
      const lineTi = String(line?.ti_uid || line?.transaction_item_uid || "").trim();
      const lineBs = String(line?.ti_bs_id || "").trim();
      return (tiUid && lineTi === tiUid) || (bsId && lineBs === bsId);
    });
    if (match) return { ...row, ...match };
  }
  return row;
}

function resolveProductSummaryPurchasedQty(row) {
  if (!row || typeof row !== "object") return 0;
  const units = row.units;
  if (units && typeof units === "object") {
    const q = parseNonNegativeInt(units.purchased_qty);
    if (q != null && q > 0) return q;
  }
  const fromDisplay = getRowDisplayQty(row);
  if (fromDisplay != null && fromDisplay > 0) return fromDisplay;
  return getSaleLineQty(row);
}

function resolveProductSummaryReturnQty(row) {
  const line = getProductSummaryLinePayload(row);
  if (!line || typeof line !== "object") return 0;
  const explicit = parseInt(line.return_quantity ?? line.return_qty ?? NaN, 10);
  if (Number.isFinite(explicit) && explicit !== 0) return Math.abs(explicit);
  const units = line.units;
  if (units && typeof units === "object") {
    const fromUnits = parseNonNegativeInt(units.return_quantity ?? units.return_qty);
    if (fromUnits != null && fromUnits > 0) return fromUnits;
  }
  const lineQty = parseInt(line.ti_bs_qty, 10);
  if (Number.isFinite(lineQty) && lineQty !== 0) return Math.abs(lineQty);
  return getReturnRowUnits(line);
}

function resolveProductSummaryReturnCancelQty(row) {
  const units = row?.units;
  if (units && typeof units === "object") {
    const fromUnits = parseNonNegativeInt(units.cancel_unshipped_qty);
    if (fromUnits != null && fromUnits > 0) return fromUnits;
  }
  const cancelledLabel = String(row?.display?.cancelled_label ?? "").trim();
  if (cancelledLabel && cancelledLabel !== "—" && cancelledLabel !== "-") {
    const fromDisplay = parseInt(cancelledLabel, 10);
    if (Number.isFinite(fromDisplay) && fromDisplay > 0) return fromDisplay;
  }
  const line = getProductSummaryLinePayload(row);
  if (line && typeof line === "object") {
    if (line.cancel_unshipped_qty != null && String(line.cancel_unshipped_qty).trim() !== "") {
      return Math.max(0, parseInt(line.cancel_unshipped_qty, 10) || 0);
    }
  }
  for (const eventLine of collectReturnEventLinesFromRow(row)) {
    const split = parseReturnEventLineSplit(eventLine, row);
    if (split.unshipped > 0) return split.unshipped;
  }
  if (isPreShipCancelReturn(row)) {
    return resolveProductSummaryReturnQty(row);
  }
  return 0;
}

function resolveProductSummaryReturnShippedQty(row) {
  const units = row?.units;
  if (units && typeof units === "object") {
    const fromUnits = parseNonNegativeInt(units.return_shipped_qty);
    if (fromUnits != null && fromUnits > 0) return fromUnits;
  }
  const displayQty = parseNonNegativeInt(row?.display?.qty);
  if (displayQty != null && displayQty > 0) return displayQty;
  const line = getProductSummaryLinePayload(row);
  if (line && typeof line === "object") {
    if (line.return_shipped_qty != null && String(line.return_shipped_qty).trim() !== "") {
      return Math.max(0, parseInt(line.return_shipped_qty, 10) || 0);
    }
  }
  for (const eventLine of collectReturnEventLinesFromRow(row)) {
    const split = parseReturnEventLineSplit(eventLine, row);
    if (split.shipped > 0) return split.shipped;
  }
  if (isPreShipCancelReturn(row)) return 0;
  const total = resolveProductSummaryReturnQty(row);
  const cancelUnshipped = resolveProductSummaryReturnCancelQty(row);
  if (cancelUnshipped > 0 && total > cancelUnshipped) return total - cancelUnshipped;
  if (cancelUnshipped > 0) return 0;
  return total;
}

function resolveProductSummaryOrderUnitPrice(row) {
  if (!row || typeof row !== "object") return 0;
  const unitPrice = parseFloat(row.unit_price ?? row.ti_unit_price ?? NaN);
  if (Number.isFinite(unitPrice) && unitPrice > 0) return Math.abs(unitPrice);
  const fallback = parseFloat(row.ti_bs_cost ?? row.bs_cost ?? NaN);
  return Number.isFinite(fallback) && fallback > 0 ? Math.abs(fallback) : 0;
}

function resolveProductSummaryCancelledQty(row) {
  if (!row || typeof row !== "object") return 0;
  const units = row.units;
  if (!units || typeof units !== "object") return 0;
  const completed = parseNonNegativeInt(units.cancelled_pre_ship_qty) ?? 0;
  const inProgress = parseNonNegativeInt(units.cancelled_pre_ship_in_progress_qty) ?? 0;
  return completed + inProgress;
}

/** Order total: v3 money.customer_total, else original line_total. */
function resolveProductSummaryOrderTotal(row) {
  if (!row || typeof row !== "object") return { total: 0, totalKnown: false };
  const v3Money = resolveAccountScreenRowMoney(row);
  if (v3Money.totalKnown && v3Money.total != null) {
    return { total: v3Money.total, totalKnown: true };
  }
  return { total: null, totalKnown: false };
}

function enrichProductSummaryTableRow(mappedRow) {
  const raw = mappedRow?.rawRow && typeof mappedRow.rawRow === "object" ? mappedRow.rawRow : mappedRow;
  const isReturn = !!mappedRow?.isReturn;
  const v3Money = resolveAccountScreenRowMoney(raw);
  const money = v3Money.totalKnown ? { total: v3Money.total, totalKnown: true } : { total: null, totalKnown: false };
  const giftCardSource = getProductSummaryLinePayload(raw) || raw;
  const giftCardCodes = isReturn ? [] : resolveGiftCardCodes(giftCardSource);
  return {
    ...mappedRow,
    lineQty: isReturn ? resolveProductSummaryReturnShippedQty(raw) : resolveProductSummaryPurchasedQty(raw),
    cancelledQty: isReturn ? resolveProductSummaryReturnCancelQty(raw) : 0,
    total: money.total,
    totalKnown: money.totalKnown,
    giftCardCodeLabel: giftCardCodes.length ? formatGiftCardCodeLabel({ gift_card_codes: giftCardCodes }) : null,
    giftCardBalanceLabel: isReturn ? null : formatGiftCardBalanceLabel(giftCardSource),
  };
}

function groupProductSummaryRowsByOrder(rows) {
  const map = new Map();
  for (const row of rows || []) {
    const orderUid = row.orderUid || "—";
    if (!map.has(orderUid)) {
      map.set(orderUid, { orderUid, placedBy: "—", dateLabel: "—", dateMs: 0, rows: [] });
    }
    const group = map.get(orderUid);
    group.rows.push(row);
    if (!row.isReturn) {
      group.placedBy = row.placedBy || group.placedBy;
      group.dateLabel = row.dateLabel || group.dateLabel;
      group.dateMs = Math.max(group.dateMs || 0, row.dateMs || 0);
    } else if (group.placedBy === "—") {
      group.placedBy = row.placedBy || group.placedBy;
    }
  }
  for (const group of map.values()) {
    if (!group.dateMs && group.rows.length) {
      const anchor = group.rows.find((row) => !row.isReturn) || group.rows[0];
      group.dateLabel = anchor.dateLabel;
      group.dateMs = anchor.dateMs || 0;
      group.placedBy = anchor.placedBy || group.placedBy;
    }
    group.rows.sort((a, b) => {
      const byDate = (a.dateMs || 0) - (b.dateMs || 0);
      if (byDate !== 0) return byDate;
      // Same timestamp: original order before returns/cancellations.
      return (a.isReturn ? 1 : 0) - (b.isReturn ? 1 : 0);
    });
  }
  return [...map.values()].sort((a, b) => (b.dateMs || 0) - (a.dateMs || 0));
}

function sumProductSummaryDisplayTotals(rows) {
  let total = 0;
  let allKnown = true;
  for (const row of rows || []) {
    if (row.totalKnown === false) {
      allKnown = false;
      continue;
    }
    total += Number(row.total) || 0;
  }
  return { total, allKnown };
}

function ProductSummaryOrdersTable({ rows, darkMode, maxBodyHeight = 360, onOrderPress, onReturnPress }) {
  const groups = groupProductSummaryRowsByOrder(rows);
  const grandTotal = sumProductSummaryDisplayTotals(rows);

  const renderStatusBadge = (kind, label, attentionLevel = null) => {
    let badgeStyle;
    if (attentionLevel === "red") {
      badgeStyle = { badge: { backgroundColor: "#FFEBEE" }, text: { color: "#B71C1C", fontWeight: "600" } };
    } else if (attentionLevel === "orange") {
      badgeStyle = { badge: { backgroundColor: "#FFF3E0" }, text: { color: "#E65100", fontWeight: "600" } };
    } else if (attentionLevel === "purple") {
      badgeStyle = { badge: { backgroundColor: "#F3E5F5" }, text: { color: "#7B1FA2", fontWeight: "600" } };
    } else {
      badgeStyle = getProductSaleStatusBadgeStyle(kind, label);
    }
    return (
      <View style={[styles.productSalesDetailStatusBadge, badgeStyle.badge]}>
        <Text style={[styles.productSalesDetailStatusBadgeText, badgeStyle.text]} numberOfLines={1}>
          {label}
        </Text>
      </View>
    );
  };

  const isShipActionDeliveredLabel = (label) => {
    const normalized = String(label || "")
      .trim()
      .toLowerCase();
    if (normalized === "not shipped" || normalized === "partial") return true;
    const fraction = parseFractionStatusLabel(label);
    return !!(fraction && fraction.num < fraction.den);
  };

  if (!groups.length) return null;

  const metaColor = darkMode ? "#aaa" : "#666";
  const headerColor = darkMode ? "#ccc" : "#555";

  const renderLineRow = (row) => {
    const isReturnRow = !!row.isReturn;
    const openReturn = () => {
      if (typeof onReturnPress === "function") onReturnPress(row);
      else if (typeof onOrderPress === "function") onOrderPress(row);
    };
    const openOrder = () => {
      if (typeof onOrderPress === "function") onOrderPress(row);
    };
    const cancelledLabel = row.cancelledQty > 0 ? String(row.cancelledQty) : "—";

    return (
      <View key={row.key}>
        <View style={[styles.productSummaryLineRow, styles.productSummaryTableRow, darkMode && styles.productSalesDetailDataRowDark]}>
          <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColDate, darkMode && { color: "#ccc" }]} numberOfLines={1}>
            {row.dateLabel || "—"}
          </Text>
          <Text style={[styles.productSalesDetailCell, styles.productSummaryColType, isReturnRow && { color: "#B71C1C", fontWeight: "600" }, darkMode && !isReturnRow && { color: "#ccc" }]}>
            {row.rowLabel || "Order"}
          </Text>
          <Text style={[styles.productSalesDetailCell, styles.productSummaryColQty, darkMode && { color: "#ccc" }]}>{row.lineQty > 0 ? row.lineQty : "—"}</Text>
          <Text style={[styles.productSalesDetailCell, styles.productSummaryColCancelled, darkMode && { color: "#ccc" }]}>{cancelledLabel}</Text>
          <Text
            style={[styles.productSalesDetailCell, styles.productSummaryColTotal, isReturnRow && { color: "#B71C1C", fontWeight: "600" }, darkMode && !isReturnRow && { color: "#ccc" }]}
            numberOfLines={1}
          >
            {formatSignedOrderMoneyOrNa(row.total, row.totalKnown !== false)}
          </Text>
          <View style={[styles.productSummaryColStatus, styles.productSalesDetailStatusCell]}>
            {isReturnRow && onReturnPress ? (
              <TouchableOpacity onPress={openReturn} activeOpacity={0.7}>
                {renderStatusBadge("delivered", row.delivered, row.attentionLevel === "purple" ? "purple" : null)}
              </TouchableOpacity>
            ) : onOrderPress && !isReturnRow && isShipActionDeliveredLabel(row.delivered) ? (
              <TouchableOpacity onPress={openOrder} activeOpacity={0.7}>
                {renderStatusBadge("delivered", row.delivered, row.attentionLevel === "red" ? "red" : null)}
              </TouchableOpacity>
            ) : (
              renderStatusBadge("delivered", row.delivered, row.attentionLevel === "red" ? "red" : null)
            )}
          </View>
          <View style={[styles.productSummaryColStatus, styles.productSalesDetailStatusCell]}>
            {isReturnRow && onReturnPress ? (
              <TouchableOpacity onPress={openReturn} activeOpacity={0.7}>
                {renderStatusBadge("received", row.received, row.attentionLevel === "purple" ? "purple" : null)}
              </TouchableOpacity>
            ) : (
              renderStatusBadge("received", row.received, row.attentionLevel)
            )}
          </View>
          <Text style={[styles.productSalesDetailCell, styles.productSummaryColDaysOpen, darkMode && { color: "#ccc" }]} numberOfLines={1}>
            {row.daysOpen}
          </Text>
          <Text style={[styles.productSalesDetailCell, styles.productSummaryColReturnWindow, darkMode && { color: "#ccc" }]} numberOfLines={2}>
            {row.returnWindowCloses ?? ACCOUNT_SCREEN_DISPLAY_NA}
          </Text>
        </View>
        {row.giftCardCodeLabel ? (
          <Text
            style={{
              fontSize: 11,
              color: darkMode ? "#81C784" : "#2E7D32",
              fontWeight: "600",
              paddingLeft: 64,
              paddingBottom: row.giftCardBalanceLabel ? 2 : 6,
              lineHeight: 15,
            }}
            numberOfLines={2}
          >
            {row.giftCardCodeLabel}
          </Text>
        ) : null}
        {row.giftCardBalanceLabel ? (
          <Text
            style={{
              fontSize: 11,
              color: darkMode ? "#81C784" : "#2E7D32",
              fontWeight: "600",
              paddingLeft: 64,
              paddingBottom: 6,
              lineHeight: 15,
            }}
            numberOfLines={2}
          >
            {row.giftCardBalanceLabel}
          </Text>
        ) : null}
      </View>
    );
  };

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator nestedScrollEnabled>
      <ScrollView style={{ maxHeight: maxBodyHeight, minWidth: 780 }} nestedScrollEnabled showsVerticalScrollIndicator>
        {groups.map((group, groupIndex) => {
          const openGroupOrder = () => {
            const saleRow = group.rows.find((row) => !row.isReturn) || group.rows[0];
            if (saleRow && typeof onOrderPress === "function") onOrderPress(saleRow);
          };
          return (
            <View key={group.orderUid} style={[styles.productSummaryOrderGroup, groupIndex > 0 && styles.productSummaryOrderGroupSpacing, darkMode && styles.productSummaryOrderGroupDark]}>
              <View style={styles.productSummaryOrderHeader}>
                {onOrderPress ? (
                  <TouchableOpacity onPress={openGroupOrder} activeOpacity={0.7}>
                    <Text style={styles.productSummaryOrderHeaderLine} numberOfLines={2}>
                      <Text style={[styles.productSummaryOrderHeaderUid, styles.productSalesDetailTxnLink]}>{group.orderUid}</Text>
                      <Text style={[styles.productSummaryOrderHeaderMeta, { color: metaColor }]}>
                        {"  "}
                        {group.dateLabel || "—"} · Placed by {group.placedBy || "—"}
                      </Text>
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={styles.productSummaryOrderHeaderLine} numberOfLines={2}>
                    <Text style={[styles.productSummaryOrderHeaderUid, darkMode && { color: "#eee" }]}>{group.orderUid}</Text>
                    <Text style={[styles.productSummaryOrderHeaderMeta, { color: metaColor }]}>
                      {"  "}
                      {group.dateLabel || "—"} · Placed by {group.placedBy || "—"}
                    </Text>
                  </Text>
                )}
              </View>
              <View style={[styles.productSummaryLineHeaderRow, styles.productSummaryTableRow, darkMode && styles.productSalesDetailHeaderRowDark]}>
                <Text style={[styles.productSalesDetailHeaderCell, styles.productSalesDetailColDate, { color: headerColor }]} numberOfLines={1}>
                  Date
                </Text>
                <Text style={[styles.productSalesDetailHeaderCell, styles.productSummaryColType, { color: headerColor }]} numberOfLines={1}>
                  Type
                </Text>
                <Text style={[styles.productSalesDetailHeaderCell, styles.productSummaryColQty, { color: headerColor }]} numberOfLines={1}>
                  Qty
                </Text>
                <Text style={[styles.productSalesDetailHeaderCell, styles.productSummaryColCancelled, { color: headerColor }]} numberOfLines={1}>
                  Cancelled
                </Text>
                <Text style={[styles.productSalesDetailHeaderCell, styles.productSummaryColTotal, { color: headerColor }]} numberOfLines={1}>
                  Total
                </Text>
                <Text style={[styles.productSalesDetailHeaderCell, styles.productSummaryColStatus, { color: headerColor }]} numberOfLines={1}>
                  Shipped
                </Text>
                <Text style={[styles.productSalesDetailHeaderCell, styles.productSummaryColStatus, { color: headerColor }]} numberOfLines={1}>
                  Received
                </Text>
                <Text style={[styles.productSalesDetailHeaderCell, styles.productSummaryColDaysOpen, { color: headerColor }]} numberOfLines={1}>
                  Days open
                </Text>
                <Text style={[styles.productSalesDetailHeaderCell, styles.productSummaryColReturnWindow, { color: headerColor }]} numberOfLines={2}>
                  Return window closes
                </Text>
              </View>
              {group.rows.map(renderLineRow)}
            </View>
          );
        })}
        <View style={[styles.productSummaryGrandTotalRow, styles.productSummaryTableRow, darkMode && styles.productSalesDetailTotalRowDark]}>
          <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColDate]} />
          <Text style={[styles.productSalesDetailTotalLabel, styles.productSummaryColType, darkMode && { color: "#eee" }]}>Total</Text>
          <Text style={[styles.productSalesDetailCell, styles.productSummaryColQty]} />
          <Text style={[styles.productSalesDetailCell, styles.productSummaryColCancelled]} />
          <Text style={[styles.productSalesDetailTotalValue, styles.productSummaryColTotal, darkMode && { color: "#eee" }]} numberOfLines={1}>
            {formatSignedOrderMoneyOrNa(grandTotal.total, grandTotal.allKnown)}
          </Text>
          <Text style={[styles.productSalesDetailCell, styles.productSummaryColStatus]} />
          <Text style={[styles.productSalesDetailCell, styles.productSummaryColStatus]} />
          <Text style={[styles.productSalesDetailCell, styles.productSummaryColDaysOpen]} />
          <Text style={[styles.productSalesDetailCell, styles.productSummaryColReturnWindow]} />
        </View>
      </ScrollView>
    </ScrollView>
  );
}

function BusinessOrdersTable({ rows, darkMode, maxBodyHeight = 320, onOrderPress, onReturnPress }) {
  const detailRows = rows || [];
  const totals = sumBusinessOrderRows(detailRows);

  const renderStatusBadge = (kind, label, attentionLevel = null) => {
    let badgeStyle;
    if (attentionLevel === "red") {
      badgeStyle = { badge: { backgroundColor: "#FFEBEE" }, text: { color: "#B71C1C", fontWeight: "600" } };
    } else if (attentionLevel === "orange") {
      badgeStyle = { badge: { backgroundColor: "#FFF3E0" }, text: { color: "#E65100", fontWeight: "600" } };
    } else if (attentionLevel === "purple") {
      badgeStyle = { badge: { backgroundColor: "#F3E5F5" }, text: { color: "#7B1FA2", fontWeight: "600" } };
    } else {
      badgeStyle = getProductSaleStatusBadgeStyle(kind, label);
    }
    return (
      <View style={[styles.productSalesDetailStatusBadge, badgeStyle.badge]}>
        <Text style={[styles.productSalesDetailStatusBadgeText, badgeStyle.text]}>{label}</Text>
      </View>
    );
  };

  const isShipActionDeliveredLabel = (label) => {
    const normalized = String(label || "")
      .trim()
      .toLowerCase();
    if (normalized === "not shipped" || normalized === "partial") return true;
    const fraction = parseFractionStatusLabel(label);
    return !!(fraction && fraction.num < fraction.den);
  };

  if (!detailRows.length) {
    return null;
  }

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.productSalesDetailTableScroll}>
      <View style={styles.productSalesDetailTable}>
        <View style={[styles.productSalesDetailHeaderRow, darkMode && styles.productSalesDetailHeaderRowDark]}>
          <Text style={[styles.productSalesDetailHeaderCell, styles.productSalesDetailColType]}>Type</Text>
          <Text style={[styles.productSalesDetailHeaderCell, styles.productSalesDetailColOrder]}>Order</Text>
          <Text style={[styles.productSalesDetailHeaderCell, styles.productSalesDetailColPlacedBy]}>Placed by</Text>
          <Text style={[styles.productSalesDetailHeaderCell, styles.productSalesDetailColDate]}>Date</Text>
          <Text style={[styles.productSalesDetailHeaderCell, styles.productSalesDetailColTotal]}>Total</Text>
          <Text style={[styles.productSalesDetailHeaderCell, styles.productSalesDetailColMoney]}>Bounty</Text>
          <Text style={[styles.productSalesDetailHeaderCell, styles.productSalesDetailColStatus]}>Shipped</Text>
          <Text style={[styles.productSalesDetailHeaderCell, styles.productSalesDetailColStatus]}>Received</Text>
          <Text style={[styles.productSalesDetailHeaderCell, styles.productSalesDetailColDaysOpen]}>Days open</Text>
        </View>

        <ScrollView style={[styles.productSalesDetailBodyScroll, { maxHeight: maxBodyHeight }]} nestedScrollEnabled>
          {detailRows.map((row, index) => {
            const openReturn = () => {
              if (typeof onReturnPress === "function") onReturnPress(row);
              else if (typeof onOrderPress === "function") onOrderPress(row);
            };
            const openOrder = () => {
              if (typeof onOrderPress === "function") onOrderPress(row);
            };
            const isReturnRow = !!row.isReturn;

            return (
              <View key={row.key} style={[styles.productSalesDetailDataRow, index < detailRows.length - 1 && styles.productSalesDetailDataRowBorder, darkMode && styles.productSalesDetailDataRowDark]}>
                <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColType, isReturnRow && { color: "#B71C1C", fontWeight: "600" }, darkMode && !isReturnRow && { color: "#ccc" }]}>
                  {row.rowLabel || "Order"}
                </Text>
                {onOrderPress || onReturnPress ? (
                  <TouchableOpacity style={styles.productSalesDetailColOrder} onPress={() => (isReturnRow ? openReturn() : openOrder())} activeOpacity={0.7}>
                    <Text style={[styles.productSalesDetailCell, styles.productSalesDetailTxnLink]}>{row.orderUid}</Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColOrder, styles.productSalesDetailTxnLink]}>{row.orderUid}</Text>
                )}
                <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColPlacedBy, styles.productSalesDetailOrderText, darkMode && { color: "#eee" }]}>{row.placedBy}</Text>
                <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColDate, darkMode && { color: "#ccc" }]}>{row.dateLabel}</Text>
                <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColTotal, isReturnRow && { color: "#B71C1C" }, darkMode && !isReturnRow && { color: "#ccc" }]} numberOfLines={1}>
                  {formatSignedOrderMoneyOrNa(row.total, row.isReturn ? row.totalKnown !== false : true)}
                </Text>
                <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColMoney, isReturnRow && { color: "#B71C1C" }, darkMode && !isReturnRow && { color: "#ccc" }]}>
                  {formatSignedOrderMoneyOrNa(row.bountyPaid, row.isReturn ? row.bountyKnown !== false : true)}
                </Text>
                <View style={[styles.productSalesDetailColStatus, styles.productSalesDetailStatusCell]}>
                  {isReturnRow && onReturnPress ? (
                    <TouchableOpacity onPress={openReturn} activeOpacity={0.7}>
                      {renderStatusBadge("delivered", row.delivered, row.attentionLevel === "purple" ? "purple" : null)}
                    </TouchableOpacity>
                  ) : onOrderPress && !isReturnRow && isShipActionDeliveredLabel(row.delivered) ? (
                    <TouchableOpacity onPress={openOrder} activeOpacity={0.7}>
                      {renderStatusBadge("delivered", row.delivered, row.attentionLevel === "red" ? "red" : null)}
                    </TouchableOpacity>
                  ) : (
                    renderStatusBadge("delivered", row.delivered, row.attentionLevel === "red" ? "red" : null)
                  )}
                </View>
                <View style={[styles.productSalesDetailColStatus, styles.productSalesDetailStatusCell]}>
                  {isReturnRow && onReturnPress ? (
                    <TouchableOpacity onPress={openReturn} activeOpacity={0.7}>
                      {renderStatusBadge("received", row.received, row.attentionLevel === "purple" ? "purple" : null)}
                    </TouchableOpacity>
                  ) : (
                    renderStatusBadge("received", row.received, row.attentionLevel)
                  )}
                </View>
                <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColDaysOpen, darkMode && { color: "#ccc" }]}>{row.daysOpen}</Text>
              </View>
            );
          })}
        </ScrollView>

        <View style={[styles.productSalesDetailTotalRow, darkMode && styles.productSalesDetailTotalRowDark]}>
          <Text style={[styles.productSalesDetailTotalLabel, styles.productSalesDetailColType, darkMode && { color: "#eee" }]}>Total</Text>
          <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColOrder]} />
          <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColPlacedBy]} />
          <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColDate]} />
          <Text style={[styles.productSalesDetailTotalValue, styles.productSalesDetailColTotal, darkMode && { color: "#eee" }]} numberOfLines={1}>
            {formatSignedOrderMoney(totals.total)}
          </Text>
          <Text style={[styles.productSalesDetailTotalValue, styles.productSalesDetailColMoney, darkMode && { color: "#eee" }]}>{formatSignedOrderMoney(totals.bountyPaid)}</Text>
          <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColStatus]} />
          <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColStatus]} />
          <Text style={[styles.productSalesDetailCell, styles.productSalesDetailColDaysOpen]} />
        </View>
      </View>
    </ScrollView>
  );
}

function getProductSaleStatusBadgeStyle(kind, label) {
  const normalized = String(label || "").toLowerCase();
  if (kind === "delivered") {
    if (normalized === "—" || normalized === "-" || normalized === "–" || normalized === "n/a" || normalized === "na") {
      return { badge: { backgroundColor: "#F5F5F5" }, text: { color: "#9E9E9E" } };
    }
    if (normalized === "not shipped") {
      return { badge: { backgroundColor: "#FFF3E0" }, text: { color: "#E65100" } };
    }
    if (normalized === "partial") {
      return { badge: { backgroundColor: "#FFF8E1" }, text: { color: "#F57F17" } };
    }
    if (/^\d+\/\d+$/.test(normalized)) {
      return { badge: { backgroundColor: "#FFF8E1" }, text: { color: "#F57F17" } };
    }
    if (normalized === "pending") {
      return { badge: { backgroundColor: "#FFF8E1" }, text: { color: "#F57F17" } };
    }
    if (normalized === "shipped") {
      return { badge: { backgroundColor: "#E3F2FD" }, text: { color: "#1565C0" } };
    }
    if (normalized === "returning") {
      return { badge: { backgroundColor: "#FFF3E0" }, text: { color: "#E65100" } };
    }
    if (normalized === "cancelled" || normalized === "canceled" || normalized === "returned") {
      return { badge: { backgroundColor: "#ECEFF1" }, text: { color: "#546E7A" } };
    }
    if (normalized === "delivered" || normalized === "paid") {
      return { badge: { backgroundColor: "#E8F5E9" }, text: { color: "#2E7D32" } };
    }
    return { badge: { backgroundColor: "#E8F5E9" }, text: { color: "#2E7D32" } };
  }
  if (kind === "shippedLine") {
    if (normalized === "shipped") {
      return { badge: { backgroundColor: "#E3F2FD" }, text: { color: "#1565C0" } };
    }
    if (normalized === "not shipped") {
      return { badge: { backgroundColor: "#FFF3E0" }, text: { color: "#E65100" } };
    }
    if (normalized === "cancelled" || normalized === "canceled") {
      return { badge: { backgroundColor: "#ECEFF1" }, text: { color: "#546E7A" } };
    }
    if (normalized.includes("/")) {
      return { badge: { backgroundColor: "#FFF8E1" }, text: { color: "#F57F17" } };
    }
    return { badge: { backgroundColor: "#F5F5F5" }, text: { color: "#616161" } };
  }
  if (normalized === "yes" || normalized === "complete" || normalized === "refunded") {
    return { badge: { backgroundColor: "#E8F5E9" }, text: { color: "#2E7D32" } };
  }
  if (normalized === "na" || normalized === "n/a") {
    return { badge: { backgroundColor: "#F5F5F5" }, text: { color: "#9E9E9E" } };
  }
  if (normalized === "verify") {
    return { badge: { backgroundColor: "#FFEBEE" }, text: { color: "#B71C1C" } };
  }
  if (/^\d+\/\d+$/.test(normalized) || normalized === "partial" || normalized === "pending") {
    return { badge: { backgroundColor: "#FFF8E1" }, text: { color: "#F57F17" } };
  }
  if (normalized === "returning") {
    return { badge: { backgroundColor: "#FFF3E0" }, text: { color: "#E65100" } };
  }
  if (normalized === "stripe fail" || normalized === "stripe_fail" || normalized === "stripe_failed" || normalized === "cc issue" || normalized === "cc_issue") {
    return { badge: { backgroundColor: "#FFF3E0" }, text: { color: "#E65100" } };
  }
  if (normalized === "cancelled" || normalized === "canceled" || normalized === "returned") {
    return { badge: { backgroundColor: "#ECEFF1" }, text: { color: "#546E7A" } };
  }
  if (normalized === "rejected") {
    return { badge: { backgroundColor: "#FFEBEE" }, text: { color: "#B71C1C" } };
  }
  if (normalized.startsWith("no")) {
    return { badge: { backgroundColor: "#FFF3E0" }, text: { color: "#E65100" } };
  }
  return { badge: { backgroundColor: "#F5F5F5" }, text: { color: "#616161" } };
}

function extractBusinessRawFromAccountScreenPayload(root, payload) {
  const tryNode = (node) => {
    if (node == null || typeof node !== "object") return null;
    if (node.business && typeof node.business === "object" && !Array.isArray(node.business)) {
      return tryNode(node.business);
    }
    if (node.business_name != null || node.profile_business_name != null || node.business_phone_number != null) {
      return node;
    }
    return null;
  };
  for (const bag of [payload, root]) {
    if (!bag || typeof bag !== "object") continue;
    for (const key of ["business", "business_profile", "business_details", "business_info"]) {
      const hit = tryNode(bag[key]);
      if (hit) return hit;
    }
    const prof = bag.profile;
    if (prof && typeof prof === "object") {
      const hit = tryNode(prof);
      if (hit) return hit;
      const infoHit = tryNode(prof.business_info);
      if (infoHit) return infoHit;
    }
  }
  return null;
}

function mapRawBusinessToSelectedBusinessFullData(rawBusiness) {
  return mapBusinessToMiniCard(rawBusiness);
}

function mapSessionBusinessRowToMiniCard(row) {
  if (!row || typeof row !== "object") return null;
  return mapBusinessToMiniCard({
    ...row,
    business_name: row.business_name || row.profile_business_name || "",
    business_tag_line: row.business_tag_line || row.profile_business_tag_line || row.tag_line || "",
    business_location: row.business_location || row.profile_business_location || "",
    business_phone_number: row.business_phone_number || row.profile_business_phone_number || "",
    business_profile_img: row.business_profile_img || row.profile_business_image || null,
  });
}

function mapAccountScreenBusinessResponse(json) {
  const root = json && typeof json === "object" ? json : {};
  let payload = root;
  if (root.data !== undefined && typeof root.data === "object" && !Array.isArray(root.data)) {
    payload = root.data;
  }

  let bountyResult = payload.bounty_results ?? payload.business_bounty_results ?? payload.business_bounty ?? payload.bounty ?? null;
  if (bountyResult && !bountyResult.data && Array.isArray(payload.bounty_lines)) {
    bountyResult = { ...bountyResult, data: payload.bounty_lines };
  }
  if (bountyResult && !Array.isArray(bountyResult.data)) {
    const bountyLines = extractTransactionArray(bountyResult);
    if (bountyLines.length) {
      bountyResult = { ...bountyResult, data: bountyLines };
    }
  }

  let sellerLines = [];
  const sellerRaw = payload.sales?.transactions ?? root.sales?.transactions ?? payload.seller_transactions ?? payload.transactions_seller ?? payload.business_seller_transactions;
  if (Array.isArray(sellerRaw)) {
    sellerLines = sellerRaw;
  } else if (sellerRaw && isApiSuccessCode(sellerRaw.code) && Array.isArray(sellerRaw.data)) {
    sellerLines = sellerRaw.data;
  } else if (isApiSuccessCode(root.code) && Array.isArray(root.data) && !sellerRaw) {
    sellerLines = root.data;
  }

  if (bountyResult && Array.isArray(bountyResult.rows) && !Array.isArray(bountyResult.data)) {
    bountyResult = { ...bountyResult, data: bountyResult.rows };
  }

  if (!bountyResult) {
    bountyResult = { data: [] };
  }

  const businessForMiniCardRaw = extractBusinessRawFromAccountScreenPayload(root, payload);
  const businessServices = extractBusinessServicesFromAccountScreenPayload(root, payload);
  let offerings = [];
  for (const bag of [payload, root]) {
    if (!bag || typeof bag !== "object") continue;
    if (Array.isArray(bag.offerings)) {
      offerings = bag.offerings;
      break;
    }
    const info = bag.business_info;
    if (info && typeof info === "object" && Array.isArray(info.offerings)) {
      offerings = info.offerings;
      break;
    }
  }

  const wallet = normalizeAccountScreenWallet(root.wallet ?? payload.wallet);
  const walletLedger = root.wallet_ledger ?? payload.wallet_ledger ?? null;
  const taxOwed = normalizeTaxOwed(root.tax_owed ?? payload.tax_owed);
  const taxLedger = root.tax_ledger ?? payload.tax_ledger ?? null;

  return {
    bountyResult,
    sellerLines,
    businessForMiniCardRaw,
    businessServices,
    offerings,
    salesProducts: mapAccountScreenSalesProducts(payload, root),
    wallet,
    walletLedger,
    taxOwed,
    taxLedger,
  };
}

/** Services list from account-screen/business (profile.services, business_info.services, or top-level). */
function extractBusinessServicesFromAccountScreenPayload(root, payload) {
  const bags = [payload, root].filter((bag) => bag && typeof bag === "object");
  for (const bag of bags) {
    const prof = bag.profile;
    if (prof && typeof prof === "object") {
      if (Array.isArray(prof.services)) return prof.services;
      if (Array.isArray(prof.business_services)) return prof.business_services;
      const info = prof.business_info;
      if (info && typeof info === "object") {
        if (Array.isArray(info.services)) return info.services;
        if (Array.isArray(info.business_services)) return info.business_services;
      }
    }
    const info = bag.business_info;
    if (info && typeof info === "object") {
      if (Array.isArray(info.services)) return info.services;
      if (Array.isArray(info.business_services)) return info.business_services;
    }
    if (Array.isArray(bag.services)) return bag.services;
    if (Array.isArray(bag.business_services)) return bag.business_services;
  }
  return [];
}

/** Display remaining inventory from bs_quantity ("unlimited" → ∞). */
function formatBusinessServiceUnitsAvailable(rawQty) {
  if (rawQty == null || rawQty === "") return "—";
  const asString = String(rawQty).trim();
  if (!asString) return "—";
  if (/^unlimited$/i.test(asString) || asString === "∞") return "∞";
  const n = parseInt(asString, 10);
  if (Number.isFinite(n)) return String(Math.max(0, n));
  return asString;
}

function formatBusinessServiceUnitsAvailableFromService(service) {
  const unlimited = service?.bs_qty_unlimited === 1 || service?.bs_qty_unlimited === "1" || service?.bs_qty_unlimited === true;
  if (unlimited) return "∞";
  return formatBusinessServiceUnitsAvailable(service?.bs_quantity ?? service?.bs_available_quantity ?? service?.quantity);
}

function isBusinessServiceInventoryLimited(service) {
  if (!service || typeof service !== "object") return false;
  return !(service.bs_qty_unlimited === 1 || service.bs_qty_unlimited === "1" || service.bs_qty_unlimited === true);
}

function findBusinessServiceForLine(services, line) {
  const productUid = String(line?.ti_bs_id || line?.bs_uid || "").trim();
  if (!productUid) return null;
  return (services || []).find((service) => String(service?.bs_uid || service?.ti_bs_id || "").trim() === productUid) || null;
}

function findOfferingForLine(catalog, line) {
  const uid = String(line?.ti_bs_id || line?.profile_expertise_uid || line?.bs_uid || "").trim();
  if (!uid) return null;
  return (catalog || []).find((row) => String(row?.profile_expertise_uid || "").trim() === uid) || null;
}

function formatOfferingUnitsAvailable(offering) {
  if (!offering || isOfferingQtyUnlimited(offering)) return "∞";
  const raw = offering.profile_expertise_quantity ?? offering.quantity;
  if (raw == null || raw === "") return "—";
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? String(Math.max(0, n)) : String(raw).trim();
}

function isOfferingInventoryLimited(offering) {
  return offering && typeof offering === "object" && !isOfferingQtyUnlimited(offering);
}

/** Limited-inventory return lines — business products and personal offerings. */
function buildReturnRestockCandidates(returnItems, inventorySources = {}, { receivedKeys = [], isPreShipCancel = false } = {}) {
  const businessServices = inventorySources.businessServices || inventorySources || [];
  const expertiseCatalog = inventorySources.expertiseCatalog || [];
  const receivedSet = new Set(receivedKeys || []);
  const candidates = [];

  for (const item of returnItems || []) {
    const line = item?.line || {};
    const maxQty = Math.max(0, parseInt(item.qty, 10) || 0);
    if (maxQty <= 0) continue;
    const isCancelRow = item.returnKind === "cancel";
    const isReturnRow = item.returnKind === "return";
    if (isReturnRow && !receivedSet.has(item.key)) continue;
    if (!isPreShipCancel && !isCancelRow && !isReturnRow && !receivedSet.has(item.key)) continue;

    const service = findBusinessServiceForLine(businessServices, line);
    if (service && isBusinessServiceInventoryLimited(service)) {
      const bs_uid = String(service.bs_uid || line.ti_bs_id || "").trim();
      if (bs_uid) {
        candidates.push({
          key: item.key,
          bs_uid,
          itemName: item.itemName || item.description || "Item",
          maxQty,
          returnKind: item.returnKind || null,
          currentAvailableLabel: formatBusinessServiceUnitsAvailableFromService(service),
          kind: "business",
        });
        continue;
      }
    }

    const offering = findOfferingForLine(expertiseCatalog, line);
    if (offering && isOfferingInventoryLimited(offering)) {
      const profile_expertise_uid = String(offering.profile_expertise_uid || line.ti_bs_id || "").trim();
      if (profile_expertise_uid) {
        candidates.push({
          key: item.key,
          profile_expertise_uid,
          itemName: item.itemName || item.description || offering.profile_expertise_title || "Item",
          maxQty,
          returnKind: item.returnKind || null,
          currentAvailableLabel: formatOfferingUnitsAvailable(offering),
          kind: "offering",
        });
      }
    }
  }

  return candidates;
}

function buildRestockItemsPayload(candidates, restockQtyByKey) {
  const rows = (candidates || [])
    .map((candidate) => {
      const quantity = Math.max(0, Math.min(candidate.maxQty, parseInt(restockQtyByKey?.[candidate.key], 10) || 0));
      if (quantity <= 0) return null;
      if (candidate.profile_expertise_uid) {
        return { profile_expertise_uid: candidate.profile_expertise_uid, quantity, kind: "offering" };
      }
      return { bs_uid: candidate.bs_uid, quantity, kind: "business" };
    })
    .filter(Boolean);
  return consolidateRestockItemsByProduct(rows);
}

function partitionRestockItems(items) {
  const business = [];
  const offering = [];
  for (const item of items || []) {
    const quantity = Math.max(0, parseInt(item.quantity, 10) || 0);
    if (quantity <= 0) continue;
    if (item.profile_expertise_uid) {
      offering.push({ profile_expertise_uid: String(item.profile_expertise_uid).trim(), quantity });
    } else if (item.bs_uid) {
      business.push({ bs_uid: String(item.bs_uid).trim(), quantity });
    }
  }
  return { business, offering };
}

function applyLocalInventoryRestock(setter, results) {
  if (!Array.isArray(results) || !results.length) return;
  setter((prev) =>
    (prev || []).map((service) => {
      const uid = String(service?.bs_uid || service?.ti_bs_id || "").trim();
      const hit = results.find((row) => String(row.bs_uid || "").trim() === uid);
      if (!hit) return service;
      if (hit.remaining != null && Number.isFinite(hit.remaining)) {
        const nextQty = String(Math.max(0, hit.remaining));
        return { ...service, bs_available_quantity: nextQty, bs_quantity: nextQty };
      }
      const current = parseInt(service.bs_available_quantity ?? service.bs_quantity, 10);
      const base = Number.isFinite(current) ? current : 0;
      const nextQty = String(base + (parseInt(hit.quantity, 10) || 0));
      return { ...service, bs_available_quantity: nextQty, bs_quantity: nextQty };
    }),
  );
}

function nextOfferingRemainingAfterRestock(currentRemaining, hit) {
  if (hit?.remaining != null && Number.isFinite(hit.remaining)) {
    return Math.max(0, hit.remaining);
  }
  const current = currentRemaining != null && Number.isFinite(Number(currentRemaining)) ? Number(currentRemaining) : 0;
  return Math.max(0, current + (parseInt(hit?.quantity, 10) || 0));
}

/**
 * Optimistic SALES "Left" update after restock. Writes overrides synchronously so a following
 * refreshAccountScreenPersonal merge still sees them before React re-renders the catalog.
 */
function applyLocalOfferingRestock(setExpertiseData, setExpertiseCatalog, results, restockOverridesRef, catalogRef) {
  if (!Array.isArray(results) || !results.length) return;
  const byUid = {};
  for (const row of results) {
    const uid = String(row.profile_expertise_uid || "").trim();
    if (uid) byUid[uid] = row;
  }
  if (!Object.keys(byUid).length) return;

  const overrides = restockOverridesRef?.current && typeof restockOverridesRef.current === "object" ? restockOverridesRef.current : null;
  const catalog = catalogRef?.current;

  // Sync overrides before any await/refresh so mergeExpertiseListWithRestockOverrides can see them.
  if (overrides) {
    for (const [uid, hit] of Object.entries(byUid)) {
      const catalogRow = Array.isArray(catalog) ? catalog.find((row) => String(row?.profile_expertise_uid || "").trim() === uid) : null;
      const catalogQty = parseInt(catalogRow?.profile_expertise_quantity, 10);
      const base = Number.isFinite(catalogQty) ? catalogQty : 0;
      overrides[uid] = nextOfferingRemainingAfterRestock(base, hit);
    }
  }

  setExpertiseCatalog((prev) =>
    (prev || []).map((offering) => {
      const uid = String(offering?.profile_expertise_uid || "").trim();
      const hit = byUid[uid];
      if (!hit) return offering;
      const current = parseInt(offering.profile_expertise_quantity, 10);
      const nextQty = nextOfferingRemainingAfterRestock(Number.isFinite(current) ? current : 0, hit);
      return { ...offering, profile_expertise_quantity: nextQty };
    }),
  );

  setExpertiseData((prev) =>
    (prev || []).map((row) => {
      const uid = String(row?.expertiseUid || "").trim();
      const hit = byUid[uid];
      if (!hit) return row;
      return { ...row, remaining: nextOfferingRemainingAfterRestock(row.remaining, hit) };
    }),
  );
}

function formatInventoryMoney(raw, currency) {
  const n = parsePrice(raw);
  if (!Number.isFinite(n)) return "—";
  const prefix = !currency || currency === "USD" ? "$" : `${currency} `;
  return `${prefix}${n.toFixed(2)}`;
}

function formatInventoryBounty(service) {
  const n = parsePrice(service?.bs_bounty);
  if (!Number.isFinite(n) || n <= 0) return "—";
  const prefix = !service?.bs_bounty_currency || service.bs_bounty_currency === "USD" ? "$" : `${service.bs_bounty_currency} `;
  const suffix = String(service?.bs_bounty_type || "").toLowerCase() === "per_item" ? " / item" : "";
  return `${prefix}${n.toFixed(2)}${suffix}`;
}

/** Catalog rows for Product Inventory from account-screen business services. */
function buildProductInventoryRows(services) {
  if (!Array.isArray(services)) return [];
  return services
    .map((service, index) => {
      const productUid = String(service?.bs_uid || service?.ti_bs_id || "").trim();
      const productName = String(service?.bs_service_name || service?.bs_service_desc || "Unnamed product").trim() || "Unnamed product";
      const sku = String(service?.bs_sku || "").trim();
      return {
        key: productUid || `inventory-${index}`,
        productUid: productUid || "—",
        productName,
        sku: sku || "—",
        costLabel: formatInventoryMoney(service?.bs_cost, service?.bs_cost_currency),
        bountyLabel: formatInventoryBounty(service),
        unitsAvailable: formatBusinessServiceUnitsAvailableFromService(service),
      };
    })
    .sort((a, b) => a.productName.localeCompare(b.productName));
}

function buildUnitsAvailableByProductUid(services, offerings) {
  const map = {};
  for (const service of services || []) {
    const uid = String(service?.bs_uid || service?.ti_bs_id || "").trim();
    if (!uid) continue;
    map[uid] = formatBusinessServiceUnitsAvailableFromService(service);
  }
  for (const offering of offerings || []) {
    const uid = String(offering?.profile_expertise_uid || "").trim();
    if (!uid || map[uid]) continue;
    map[uid] = formatOfferingUnitsAvailable(offering);
  }
  return map;
}

/** Drop stale account-screen responses when the API tags type/id or the user switched profiles. */
function accountScreenResponseMatches(json, expectedType, expectedId) {
  if (!json || typeof json !== "object") return true;
  const root = json.data !== undefined && json.data !== null && typeof json.data === "object" && !Array.isArray(json.data) ? json.data : json;
  const type = json.account_screen_type ?? root.account_screen_type;
  const id = json.account_screen_id ?? root.account_screen_id;
  if (type != null && String(type).toLowerCase() !== String(expectedType).toLowerCase()) {
    return false;
  }
  if (id != null && expectedId != null && String(id) !== String(expectedId)) {
    return false;
  }
  return true;
}

function parseExpertiseInfo(raw) {
  if (raw == null) return [];
  try {
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }
}

function buildExpertiseRows(expertiseList, sellerTransactions, salesOfferings = null) {
  const list = Array.isArray(expertiseList) ? expertiseList : [];
  const sellerTx = Array.isArray(sellerTransactions) ? sellerTransactions : [];
  const offeringSoldByUid = {};
  if (Array.isArray(salesOfferings)) {
    for (const offering of salesOfferings) {
      const uid = String(offering.offering_uid || offering.profile_expertise_uid || "").trim();
      if (!uid) continue;
      offeringSoldByUid[uid] = Math.max(0, parseInt(offering.quantity_sold, 10) || 0);
    }
  }
  return list.map((exp) => {
    const expertiseUid = exp.profile_expertise_uid;
    const costString = exp.profile_expertise_cost || "";
    let cost = "";
    let unit = "";
    if (costString) {
      const match = costString.match(/\$?(\d+(?:\.\d+)?)\s*(\/\w+|\w+)?/);
      if (match) {
        cost = match[1] || "";
        unit = match[2] || "";
      } else {
        cost = costString;
      }
    }
    const offeringUid = String(expertiseUid || "").trim();
    let soldQty = offeringSoldByUid[offeringUid];
    if (soldQty == null) {
      soldQty = 0;
    }
    const remainingLabel = resolveExpertiseRemainingLabel(exp, soldQty);
    const remaining = remainingLabel === "∞" || remainingLabel === "NA" ? null : parseInt(remainingLabel, 10);
    return {
      expertiseUid,
      name: exp.profile_expertise_title || "",
      cost,
      unit,
      bounty: exp.profile_expertise_bounty || "",
      soldQty,
      remaining,
      remainingLabel,
      isPublic: exp.profile_expertise_is_public === 1 || exp.isPublic === true,
    };
  });
}

/** SALES "Left" column — ∞ unlimited, NA when BE omitted quantity, else BE numeric (incl. 0). */
function resolveExpertiseRemainingLabel(exp, _soldQty) {
  if (isOfferingQtyUnlimited(exp)) return "∞";
  const raw = exp.profile_expertise_quantity;
  if (raw == null || String(raw).trim() === "") return "NA";
  const dbQty = parseInt(raw, 10);
  if (!Number.isFinite(dbQty)) return "NA";
  return String(Math.max(0, dbQty));
}

/**
 * @deprecated Restock overrides removed — inventory must come from account-screen profile only.
 */
function mergeExpertiseListWithRestockOverrides(incoming, restockOverrides) {
  const overrides = restockOverrides && typeof restockOverrides === "object" ? restockOverrides : null;
  return (incoming || []).map((exp) => {
    const uid = String(exp?.profile_expertise_uid || "").trim();
    if (!uid || !overrides || !Object.prototype.hasOwnProperty.call(overrides, uid)) return exp;
    const overrideQty = parseInt(overrides[uid], 10);
    if (!Number.isFinite(overrideQty)) {
      delete overrides[uid];
      return exp;
    }
    const profileQty = parseInt(exp.profile_expertise_quantity, 10);
    if (Number.isFinite(profileQty) && profileQty >= overrideQty) {
      delete overrides[uid];
      return exp;
    }
    return { ...exp, profile_expertise_quantity: overrideQty };
  });
}

function ReturnModalQtyStepper({ label, value, max, onChange, darkMode, suffix }) {
  const safeMax = Math.max(0, parseInt(max, 10) || 0);
  const safeValue = Math.max(0, Math.min(safeMax, parseInt(value, 10) || 0));
  return (
    <View style={{ marginBottom: 10 }}>
      {label ? <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 6 }}>{label}</Text> : null}
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <TouchableOpacity
          style={{
            width: 36,
            height: 36,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: darkMode ? "#555" : "#ccc",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: darkMode ? "#3a3a3a" : "#f5f5f5",
          }}
          onPress={() => onChange(Math.max(0, safeValue - 1))}
        >
          <Text style={{ fontSize: 18, color: darkMode ? "#fff" : "#333" }}>−</Text>
        </TouchableOpacity>
        <TextInput
          style={{
            width: 48,
            marginHorizontal: 10,
            borderWidth: 1,
            borderColor: darkMode ? "#555" : "#ccc",
            borderRadius: 8,
            paddingVertical: 6,
            textAlign: "center",
            fontSize: 14,
            color: darkMode ? "#fff" : "#333",
            backgroundColor: darkMode ? "#3a3a3a" : "#fff",
          }}
          value={String(safeValue)}
          onChangeText={(t) => {
            const digits = t.replace(/[^0-9]/g, "");
            const n = digits === "" ? 0 : parseInt(digits, 10);
            onChange(Math.max(0, Math.min(safeMax, n)));
          }}
          keyboardType='number-pad'
          maxLength={4}
        />
        <TouchableOpacity
          style={{
            width: 36,
            height: 36,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: darkMode ? "#555" : "#ccc",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: darkMode ? "#3a3a3a" : "#f5f5f5",
          }}
          onPress={() => onChange(Math.min(safeMax, safeValue + 1))}
        >
          <Text style={{ fontSize: 18, color: darkMode ? "#fff" : "#333" }}>+</Text>
        </TouchableOpacity>
        {suffix ? <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#666", marginLeft: 8 }}>{suffix}</Text> : null}
      </View>
    </View>
  );
}

export default function AccountScreen({ navigation, route }) {
  const { darkMode } = useDarkMode();
  const { hasUnread, unreadMessageCount } = useUnread();
  const { businesses, primaryBusinessUid, refreshFromSession } = useSessionBusinesses();
  const { width: windowWidth } = useWindowDimensions();
  const [userUID, setUserUID] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [bountyData, setBountyData] = useState(null);
  const [bountyLoading, setBountyLoading] = useState(true);
  const [personalWallet, setPersonalWallet] = useState(null);
  const [personalEarnings, setPersonalEarnings] = useState(null);
  const [walletLedgerRows, setWalletLedgerRows] = useState([]);
  const [walletLedgerTotalEntries, setWalletLedgerTotalEntries] = useState(0);
  const [walletLedgerLoading, setWalletLedgerLoading] = useState(true);
  const [walletLedgerError, setWalletLedgerError] = useState(null);
  const [personalTaxOwed, setPersonalTaxOwed] = useState(null);
  const [taxLedgerRows, setTaxLedgerRows] = useState([]);
  const [taxLedgerTotalEntries, setTaxLedgerTotalEntries] = useState(0);
  const [taxLedgerLoading, setTaxLedgerLoading] = useState(true);
  const [taxLedgerError, setTaxLedgerError] = useState(null);
  const [showTaxRemitModal, setShowTaxRemitModal] = useState(false);
  const [taxRemitAmount, setTaxRemitAmount] = useState("");
  const [taxRemitSubmitting, setTaxRemitSubmitting] = useState(false);
  const [transactionData, setTransactionData] = useState([]);
  const [transactionLoading, setTransactionLoading] = useState(true);
  const [expertiseData, setExpertiseData] = useState([]);
  const [expertiseCatalog, setExpertiseCatalog] = useState([]);
  const expertiseCatalogRef = useRef([]);
  /** uid -> remaining qty after local restock; cleared once profile payload catches up */
  const expertiseRestockOverridesRef = useRef({});
  const [expertiseLoading, setExpertiseLoading] = useState(true);
  const [sellerTxData, setSellerTxData] = useState([]);
  const [salesModal, setSalesModal] = useState({ visible: false, item: null, transactions: [], sellerLines: null, loading: false });
  const salesDeepLinkKeyRef = useRef("");
  const [productSalesModal, setProductSalesModal] = useState({
    visible: false,
    product: null,
    sales: [],
    receiptByTxn: {},
    loading: false,
  });
  const [businessSellerTransactionList, setBusinessSellerTransactionList] = useState([]);
  const [orderDetailModal, setOrderDetailModal] = useState({
    visible: false,
    orderUid: null,
    orderDetail: null,
    loading: false,
    error: null,
    isSellerView: false,
    sellerId: null,
    bountyPaidFallback: 0,
    walletLedgerEntries: [],
    highlightLedgerEntryId: null,
    purchaseListRow: null,
  });
  const [returnDetailModal, setReturnDetailModal] = useState({
    visible: false,
    orderUid: null,
    transactionUid: null,
    trrUid: null,
    trrUids: [],
    returnTxnUid: null,
    sourceReturnRow: null,
    lineScope: null,
    orderDetail: null,
    loading: false,
    error: null,
    bountyPaidFallback: 0,
    refundTotalFallback: 0,
    isSellerView: true,
    sellerId: null,
  });
  const [returnReceivedItemKeys, setReturnReceivedItemKeys] = useState([]);
  const [returnRestockQtyByKey, setReturnRestockQtyByKey] = useState({});
  const [returnDetailAccepting, setReturnDetailAccepting] = useState(false);
  const [returnDetailDeclining, setReturnDetailDeclining] = useState(false);
  const [returnConfirmResult, setReturnConfirmResult] = useState(null);
  const [businessTransactionData, setBusinessTransactionData] = useState([]);
  const [businessTransactionLoading, setBusinessTransactionLoading] = useState(true);
  const [businessBountyData, setBusinessBountyData] = useState(null);
  const [businessBountyLoading, setBusinessBountyLoading] = useState(true);
  const [businessSalesProducts, setBusinessSalesProducts] = useState([]);
  const [businessWallet, setBusinessWallet] = useState(null);
  const [businessWalletLedgerRows, setBusinessWalletLedgerRows] = useState([]);
  const [businessWalletLedgerTotalEntries, setBusinessWalletLedgerTotalEntries] = useState(0);
  const [businessWalletLedgerLoading, setBusinessWalletLedgerLoading] = useState(true);
  const [businessWalletLedgerError, setBusinessWalletLedgerError] = useState(null);
  const [businessTaxOwed, setBusinessTaxOwed] = useState(null);
  const [businessTaxLedgerRows, setBusinessTaxLedgerRows] = useState([]);
  const [businessTaxLedgerTotalEntries, setBusinessTaxLedgerTotalEntries] = useState(0);
  const [businessTaxLedgerLoading, setBusinessTaxLedgerLoading] = useState(true);
  const [businessTaxLedgerError, setBusinessTaxLedgerError] = useState(null);
  const [businessServices, setBusinessServices] = useState([]);
  const [showAccountDropdown, setShowAccountDropdown] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState("personal"); // 'personal' or business UID
  const [selectedBusinessFullData, setSelectedBusinessFullData] = useState(null);
  const [expandedTransactionId, setExpandedTransactionId] = useState(null);
  const [transactionServices, setTransactionServices] = useState({});
  const [personalProfileData, setPersonalProfileData] = useState(null);

  // Section collapse states
  const [showExpertise, setShowExpertise] = useState(true);
  const [showTransactionHistory, setShowTransactionHistory] = useState(true);
  const [showMyGiftCards, setShowMyGiftCards] = useState(false);
  const [myGiftCards, setMyGiftCards] = useState([]);
  const [myGiftCardsLoading, setMyGiftCardsLoading] = useState(false);
  const [myGiftCardsError, setMyGiftCardsError] = useState(null);
  const [showNetEarning, setShowNetEarning] = useState(true);
  const [showBountyResults, setShowBountyResults] = useState(true);
  const [showProductResults, setShowProductResults] = useState(true);
  const [showBusinessOrders, setShowBusinessOrders] = useState(true);
  const [showBusinessNetEarning, setShowBusinessNetEarning] = useState(true);
  const [showBusinessTransactionHistory, setShowBusinessTransactionHistory] = useState(true);
  const [showProductInventory, setShowProductInventory] = useState(true);
  const [showWallet, setShowWallet] = useState(true);
  const [showWalletLedger, setShowWalletLedger] = useState(false);
  const [showTaxOwed, setShowTaxOwed] = useState(true);
  const [showTaxLedger, setShowTaxLedger] = useState(false);

  const [showFeedbackPopup, setShowFeedbackPopup] = useState(false);
  const [showReceiveItemModal, setShowReceiveItemModal] = useState(false);
  const [pendingTransactionForConfirm, setPendingTransactionForConfirm] = useState(null);
  const [confirmingDelivery, setConfirmingDelivery] = useState(false);
  const [deliveryVerificationReceiptData, setDeliveryVerificationReceiptData] = useState([]);
  const [deliveryVerificationOrderUnits, setDeliveryVerificationOrderUnits] = useState(null);
  const [deliveryVerificationLoading, setDeliveryVerificationLoading] = useState(false);
  const [selectedReceivedItems, setSelectedReceivedItems] = useState([]);
  const [receivedItemQuantities, setReceivedItemQuantities] = useState({});
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [receiptData, setReceiptData] = useState([]);
  const [receiptLoading, setReceiptLoading] = useState(false);

  const accountFeedbackInstructions = "Instructions for Account";

  // Define custom questions for the Account page
  const accountFeedbackQuestions = ["Account - Question 1?", "Account - Question 2?", "Account - Question 3?"];

  const [settingsDebugModeEnabled, setSettingsDebugModeEnabled] = useState(false);

  const [receiptTransaction, setReceiptTransaction] = useState(null);

  const handleAccountMiniCardPress = async () => {
    if (selectedAccount === "personal") {
      const profileId = (await getSessionProfile())?.profileUid || (await AsyncStorage.getItem("profile_uid"));
      if (profileId) {
        navigation.navigate("Profile", { profile_uid: profileId, returnTo: "Account" });
      } else {
        navigation.navigate("Profile");
      }
      return;
    }

    if (selectedAccount && selectedAccount !== "personal") {
      navigation.navigate("BusinessProfile", { business_uid: selectedAccount, returnTo: "Account" });
    }
  };

  //for return message
  const [returnNote, setReturnNote] = useState("");
  const [showReturnNoteModal, setShowReturnNoteModal] = useState(false);

  /** Coalesce overlapping refreshAccountScreenPersonal calls (focus + delivery verification, Strict Mode, etc.) */
  const refreshPersonalInFlightRef = useRef(null);
  const accountScreenSchemaVersionRef = useRef(0);
  const [accountScreenSchemaVersion, setAccountScreenSchemaVersion] = useState(0);
  /** Skip account-screen/personal GET until a mutation marks data stale; cleared after HTTP 200. */
  const accountScreenPersonalDirtyRef = useRef(true);
  const accountScreenPersonalLoadedRef = useRef(false);
  /** profile_uid last applied to account-screen/personal state (detect logout/login while screen stays mounted). */
  const accountScreenPersonalProfileIdRef = useRef("");
  const sellerTxDataRef = useRef([]);
  /** Coalesce overlapping wallet ledger fetches (focus + selectedAccount effect on mount). */
  const refreshWalletLedgerInFlightRef = useRef(null);
  /** Coalesce overlapping account-screen/business fetches (focus reload + selectedAccount effect). */
  const refreshBusinessInFlightRef = useRef(null);
  /** Skip wallet fetch in selectedAccount effect when useFocusEffect already loaded it. */
  const skipWalletOnNextPersonalEffectRef = useRef(true);
  /** Skip personal account-screen fetch in selectedAccount effect when useFocusEffect already loaded it. */
  const skipPersonalOnNextSelectedAccountEffectRef = useRef(true);
  /** Ignore in-flight account-screen responses after a profile switch. */
  const personalFetchGenRef = useRef(0);
  const businessFetchGenRef = useRef(0);

  /** Avoid stale `selectedAccount` / `primaryBusinessUid` / `businesses` inside `refreshAccountScreenBusiness` when invoked from a focus callback with `[]` deps */
  const selectedAccountRef = useRef(selectedAccount);
  const businessUIDRef = useRef(primaryBusinessUid);
  const businessesRef = useRef(businesses);

  useEffect(() => {
    selectedAccountRef.current = selectedAccount;
  }, [selectedAccount]);
  useEffect(() => {
    businessUIDRef.current = primaryBusinessUid;
  }, [primaryBusinessUid]);
  useEffect(() => {
    businessesRef.current = businesses;
  }, [businesses]);
  useEffect(() => {
    expertiseCatalogRef.current = expertiseCatalog;
  }, [expertiseCatalog]);

  const clearPersonalAccountSections = () => {
    accountScreenPersonalLoadedRef.current = false;
    accountScreenPersonalDirtyRef.current = true;
    accountScreenPersonalProfileIdRef.current = "";
    sellerTxDataRef.current = [];
    setTransactionData([]);
    setExpertiseData([]);
    setExpertiseCatalog([]);
    expertiseRestockOverridesRef.current = {};
    setSellerTxData([]);
    setBountyData(null);
    setPersonalWallet(null);
    setWalletLedgerRows([]);
    setWalletLedgerTotalEntries(0);
    setWalletLedgerError(null);
    setWalletLedgerLoading(true);
    setPersonalTaxOwed(null);
    setTaxLedgerRows([]);
    setTaxLedgerTotalEntries(0);
    setTaxLedgerError(null);
    setTaxLedgerLoading(true);
    setTransactionLoading(true);
    setBountyLoading(true);
    setExpertiseLoading(true);
  };

  const clearBusinessAccountSections = () => {
    setBusinessTransactionData([]);
    setBusinessBountyData(null);
    setBusinessSalesProducts([]);
    setBusinessWallet(null);
    setBusinessWalletLedgerRows([]);
    setBusinessWalletLedgerTotalEntries(0);
    setBusinessWalletLedgerError(null);
    setBusinessWalletLedgerLoading(true);
    setBusinessTaxOwed(null);
    setBusinessTaxLedgerRows([]);
    setBusinessTaxLedgerTotalEntries(0);
    setBusinessTaxLedgerError(null);
    setBusinessTaxLedgerLoading(true);
    setBusinessServices([]);
    setBusinessReceiptCache({});
    businessReceiptFetchedRef.current = new Set();
    setSelectedBusinessFullData(null);
    setBusinessTransactionLoading(true);
    setBusinessBountyLoading(true);
  };

  const handleProfileSelection = (nextAccount) => {
    setShowAccountDropdown(false);
    const current = selectedAccountRef.current;
    if (nextAccount === current) return;

    if (nextAccount === "personal") {
      businessFetchGenRef.current += 1;
      personalFetchGenRef.current += 1;
      refreshPersonalInFlightRef.current = null;
      refreshWalletLedgerInFlightRef.current = null;
      refreshBusinessInFlightRef.current = null;
      skipWalletOnNextPersonalEffectRef.current = false;
      skipPersonalOnNextSelectedAccountEffectRef.current = false;
      clearBusinessAccountSections();
      clearPersonalAccountSections();
    } else {
      personalFetchGenRef.current += 1;
      businessFetchGenRef.current += 1;
      refreshBusinessInFlightRef.current = null;
      clearBusinessAccountSections();
    }
    setSelectedAccount(nextAccount);
  };

  //select item to return
  const [selectedReturnItems, setSelectedReturnItems] = useState([]);
  const [returnItemQuantities, setReturnItemQuantities] = useState({});
  const [returnItemSplitQty, setReturnItemSplitQty] = useState({});
  const [returnModalReceiptData, setReturnModalReceiptData] = useState([]);
  const [returnModalOrderLines, setReturnModalOrderLines] = useState([]);
  const [returnModalLoading, setReturnModalLoading] = useState(false);
  const [returnSubmitLoading, setReturnSubmitLoading] = useState(false);
  const [receiptOrderDetail, setReceiptOrderDetail] = useState(null);
  // Skedul booking allowance per purchased line (ti_uid) for the open receipt.
  const [skedulBookingStatus, setSkedulBookingStatus] = useState({});

  useEffect(() => {
    if (!showReceiptModal || !receiptTransaction) return undefined;
    const lines = getSkedulBookableLines(receiptTransaction);
    if (!lines.length) return undefined;
    let cancelled = false;
    const refresh = () =>
      lines.forEach(({ tiUid }) =>
        fetchSkedulBookingStatus(tiUid)
          .then((status) => {
            if (!cancelled) setSkedulBookingStatus((prev) => ({ ...prev, [tiUid]: status }));
          })
          .catch((err) => console.log("Skedul booking status error:", err)),
      );
    refresh();
    // Web: the booking happens in another tab; re-check when the user comes back.
    const canListen = Platform.OS === "web" && typeof window !== "undefined";
    if (canListen) window.addEventListener("focus", refresh);
    return () => {
      cancelled = true;
      if (canListen) window.removeEventListener("focus", refresh);
    };
  }, [showReceiptModal, receiptTransaction]);

  const [businessReceiptCache, setBusinessReceiptCache] = useState({});
  /** Avoid duplicate receipt GETs when re-expanding the same business transaction */
  const businessReceiptFetchedRef = useRef(new Set());

  const [showDeclineNoteModal, setShowDeclineNoteModal] = useState(false);
  const [declineNote, setDeclineNote] = useState("");
  const [showConfirmReceiptNoteModal, setShowConfirmReceiptNoteModal] = useState(false);
  const [confirmReceiptNote, setConfirmReceiptNote] = useState("");
  const [pendingConfirmReceipt, setPendingConfirmReceipt] = useState(null); // { transactionUid, orderUid, trrUid, orderDetail, listIdx }
  const [pendingDeclineIdx, setPendingDeclineIdx] = useState(null);

  // above your effect or focus logic
  const checkAuth = async () => {
    try {
      const uid = await AsyncStorage.getItem("user_uid");
      setUserUID(uid ?? "");
    } catch {
      setUserUID("");
    } finally {
      setIsLoading(false);
    }
  };

  const fetchReceipt = async (transaction) => {
    const profileId = transaction.transaction_profile_id || (await AsyncStorage.getItem("profile_uid"));
    const transactionUid = transaction.transaction_uid;
    if (!profileId || !transactionUid) {
      Alert.alert("Error", "Cannot load receipt: missing transaction data.");
      return;
    }
    try {
      setReceiptLoading(true);
      setReceiptData([]);
      setReceiptOrderDetail(null);
      setShowReceiptModal(true);
      setReceiptTransaction({ ...transaction });

      const parsed = await fetchReceiptForTransaction(transaction);
      let items = parsed.lines;
      setReceiptData(items);

      const orderUid = resolveListRowOrderUid(transaction);
      const listSaleRow = findSaleRowInPurchaseList(transactionData, orderUid) || transaction;
      if (orderUid && orderUid !== "—") {
        try {
          let orderDetail = await fetchOrderDetailApi(orderUid, { profileId });
          orderDetail = mergeOrderDetailWithListSaleRow(orderDetail, listSaleRow);
          setReceiptOrderDetail(orderDetail);
          const enrichedLines = resolveReturnModalOrderLines(orderDetail, items);
          if (enrichedLines.length > 0) {
            setReceiptData(enrichedLines);
          }
        } catch (orderErr) {
          console.warn("fetchReceipt - order detail unavailable:", orderErr?.message || orderErr);
          setReceiptOrderDetail(null);
        }
      }
    } catch (error) {
      console.error("Error fetching receipt:", error);
      Alert.alert("Error", error.message || "Failed to load receipt.");
      setShowReceiptModal(false);
    } finally {
      setReceiptLoading(false);
    }
  };

  const handleReturnRequest = async (transaction, buyerNote, transactionReturnItems, options = {}) => {
    const saleUid = resolveListRowOrderUid(transaction);
    if (!saleUid || saleUid === "—") return false;
    if (!Array.isArray(transactionReturnItems) || transactionReturnItems.length === 0) {
      Alert.alert("Error", "No return line items to submit.");
      return false;
    }
    const profileId = transaction?.transaction_profile_id || (await AsyncStorage.getItem("profile_uid"));
    if (!profileId) {
      Alert.alert("Error", "Cannot submit return: missing profile.");
      return false;
    }
    const cancelUnshipped = options.cancel_unshipped === true;
    const cancelOnly = options.cancel_only === true;
    try {
      // One note per return request row (trr_note); do not append prior returns.
      const note = (buyerNote || "").trim();
      const response = await fetch(TRANSACTIONS_RETURN_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile_id: profileId,
          transaction_uid: saleUid,
          transaction_return_requested: 1,
          transaction_return_note: note,
          transaction_return_items: transactionReturnItems,
          ...(cancelUnshipped || cancelOnly ? { cancel_unshipped: true } : {}),
          ...(cancelOnly ? { pre_ship_cancel: true } : {}),
        }),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      try {
        await response.json();
      } catch (_) {
        /* response body optional */
      }
      setReturnNote("");
      setReturnItemQuantities({});
      setReturnItemSplitQty({});
      if (selectedAccountRef.current === "personal") {
        markAccountScreenPersonalDirty();
        await refreshAccountScreenPersonal();
      }
      return true;
    } catch (error) {
      console.error("Error requesting return:", error);
      Alert.alert("Error", "Failed to submit return request. Please try again.");
      return false;
    }
  };

  const resolveSellerIdForReturn = (transactionUid) => {
    const fromModal = String(returnDetailModal.sellerId || "").trim();
    if (fromModal) return fromModal;
    if (selectedAccount && selectedAccount !== "personal") {
      return String(selectedAccount).trim();
    }
    const sale = returnDetailModal.orderDetail?.sale;
    const fromSale = String(sale?.seller_id || sale?.transaction_seller_id || sale?.profile_seller_id || "").trim();
    if (fromSale) return fromSale;
    const fromList = (businessSellerTransactionList || []).find((row) => {
      const uid = String(row.transaction_uid || "").trim();
      const orderUid = resolveListRowOrderUid(row);
      return uid === transactionUid || orderUid === transactionUid;
    });
    return String(fromList?.seller_id || fromList?.transaction_seller_id || "").trim();
  };

  /**
   * Persist Stripe-fail outcome on the backend so account-screen reads match local chips.
   * Uses confirm endpoint with action=set_refund_status (no Stripe re-attempt).
   * Status field names stay canonical: return_status=returned, refund_status=stripe_fail.
   */
  const persistStripeFailRefundStatusToBackend = async ({ transactionUid, sellerId, orderUid, returnTransactionUid, state, stripeRefund }) => {
    const body = {
      transaction_uid: transactionUid,
      seller_id: sellerId,
      action: "set_refund_status",
      return_status: "returned",
      refund_status: "stripe_fail",
      display_status: state?.display_status || "Returned - CC Issue",
      transaction_return_status: "returned",
      transaction_refund_status: "stripe_fail",
    };
    const orderKey = String(orderUid || "").trim();
    const returnTxn = String(returnTransactionUid || "").trim();
    if (orderKey) body.order_uid = orderKey;
    if (returnTxn) body.return_transaction_uid = returnTxn;
    if (stripeRefund && typeof stripeRefund === "object") body.stripe_refund = stripeRefund;

    const response = await fetch(TRANSACTIONS_RETURN_CONFIRM_ENDPOINT, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    let result = null;
    try {
      result = await response.json();
    } catch (_) {
      result = null;
    }
    const apiCode = result?.code ?? result?.data?.code;
    if (!response.ok || (apiCode != null && !isApiSuccessCode(apiCode))) {
      const message = result?.message || result?.data?.message || `HTTP ${response.status}`;
      console.warn("Failed to persist stripe_fail refund status to backend:", message, body);
      return { ok: false, result };
    }
    return { ok: true, result: result?.data && typeof result.data === "object" ? result.data : result };
  };

  /**
   * Persist successful IO-Payments createRefund when confirm still stored rejected/CC Issue
   * (SmartLinks360 local Stripe path had no secret key).
   */
  const persistRefundedStatusToBackend = async ({ transactionUid, sellerId, orderUid, returnTransactionUid, state, stripeRefund, trrUids = null }) => {
    const body = {
      transaction_uid: transactionUid,
      seller_id: sellerId,
      action: "set_refund_status",
      return_status: "returned",
      refund_status: "refunded",
      display_status: state?.display_status || "Returned - Refunded",
      transaction_return_status: "returned",
      transaction_refund_status: "refunded",
    };
    const orderKey = String(orderUid || "").trim();
    const returnTxn = String(returnTransactionUid || "").trim();
    const resolvedTrrUids = normalizeTrrUidList(trrUids);
    if (orderKey) body.order_uid = orderKey;
    if (returnTxn) body.return_transaction_uid = returnTxn;
    if (resolvedTrrUids.length > 1) {
      body.trr_uids = resolvedTrrUids;
      body.trr_uid = resolvedTrrUids[0];
    } else if (resolvedTrrUids[0]) {
      body.trr_uid = resolvedTrrUids[0];
    }
    if (stripeRefund && typeof stripeRefund === "object") body.stripe_refund = stripeRefund;
    if (stripeRefund?.refund_id) body.stripe_refund_id = stripeRefund.refund_id;

    console.log("============================================");
    console.log("ENDPOINT: TRANSACTIONS_RETURN_CONFIRM (set_refund_status → refunded)");
    console.log("URL:", TRANSACTIONS_RETURN_CONFIRM_ENDPOINT);
    console.log("METHOD: PUT");
    console.log("REQUEST BODY:", JSON.stringify(body, null, 2));
    console.log("============================================");

    const response = await fetch(TRANSACTIONS_RETURN_CONFIRM_ENDPOINT, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    let result = null;
    try {
      result = await response.json();
    } catch (_) {
      result = null;
    }
    const apiCode = result?.code ?? result?.data?.code;
    if (!response.ok || (apiCode != null && !isApiSuccessCode(apiCode))) {
      const message = result?.message || result?.data?.message || `HTTP ${response.status}`;
      // Deployed API may still be the old confirm handler (confirm|decline only).
      if (/action must be ['"]confirm['"] or ['"]decline['"]/i.test(String(message))) {
        console.warn("SmartLinks360-Backend is not deployed with set_refund_status yet. Deploy transactions.py so refunded/CC Issue can be persisted. Local UI will still show refunded.", body);
        return { ok: false, undeployed: true, result };
      }
      console.warn("Failed to persist refunded status to backend:", message, body);
      return { ok: false, result };
    }
    return { ok: true, result: result?.data && typeof result.data === "object" ? result.data : result };
  };

  const handleSellerReturnConfirmAction = async ({ transactionUid, orderUidForStatus, trrUid = null, trrUids = null, action, sellerNote = "", stripeRefundResult = null, restockItems = null }) => {
    // Backend batch-confirm: pass trr_uids[] for a multi-item wave → one ledger + one Stripe.
    const batchTrrUids = normalizeTrrUidList(trrUids, trrUid);
    // transaction_uid must ALWAYS be the sale (500-… / order_uid). On pending rows, transaction_uid is the trr_uid.
    const saleUid = String(orderUidForStatus || transactionUid || "").trim();
    const resolvedTrr = String(batchTrrUids[0] || trrUid || "").trim();
    const sellerId = resolveSellerIdForReturn(saleUid);
    if (!sellerId) {
      Alert.alert("Error", "Missing seller_id for return confirmation.");
      return { ok: false };
    }
    try {
      const body = {
        transaction_uid: saleUid,
        seller_id: sellerId,
        action,
        transaction_return_seller_note: sellerNote || (action === "confirm" ? "Item received" : ""),
      };
      if (batchTrrUids.length > 1) {
        body.trr_uids = batchTrrUids;
        body.trr_uid = batchTrrUids[0];
      } else if (resolvedTrr) {
        body.trr_uid = resolvedTrr;
      }
      // When FE already called IO-Payments createRefund, pass result so backend does not re-call Stripe.
      if (action === "confirm" && stripeRefundResult && typeof stripeRefundResult === "object") {
        body.stripe_refund = {
          ok: Boolean(stripeRefundResult.ok),
          skipped: Boolean(stripeRefundResult.skipped),
          refund_id: stripeRefundResult.refund_id || null,
          message: stripeRefundResult.message || null,
        };
        if (stripeRefundResult.refund_id) {
          body.stripe_refund_id = stripeRefundResult.refund_id;
        }
      }
      if (action === "confirm" && Array.isArray(restockItems) && restockItems.length) {
        body.restock_items = consolidateRestockItemsByProduct(restockItems)
          .map((item) => {
            const quantity = Math.max(0, parseInt(item.quantity, 10) || 0);
            const profileExpertiseUid = String(item.profile_expertise_uid || "").trim();
            const bsUid = String(item.bs_uid || "").trim();
            if (profileExpertiseUid) {
              return { profile_expertise_uid: profileExpertiseUid, quantity };
            }
            return { bs_uid: bsUid, quantity };
          })
          .filter((item) => (item.bs_uid || item.profile_expertise_uid) && item.quantity > 0);
      }
      const response = await fetch(TRANSACTIONS_RETURN_CONFIRM_ENDPOINT, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      let result = null;
      try {
        result = await response.json();
      } catch (_) {
        result = null;
      }
      const apiCode = result?.code ?? result?.data?.code;
      if (!response.ok || (apiCode != null && !isApiSuccessCode(apiCode))) {
        Alert.alert("Error", result?.message || result?.data?.message || `Failed to ${action} return (${response.status}).`);
        return { ok: false, result };
      }
      const payload = result?.data && typeof result.data === "object" ? result.data : result || {};
      const clientStripeOk = action === "confirm" && stripeRefundResult?.ok === true;
      const stripeRefund = clientStripeOk
        ? {
            ok: true,
            skipped: false,
            refund_id: stripeRefundResult.refund_id || payload.stripe_refund?.refund_id || null,
            message: stripeRefundResult.message || "Refund created",
          }
        : payload.stripe_refund || stripeRefundResult || null;

      const stripeFailedOnConfirm =
        action === "confirm" &&
        !clientStripeOk &&
        (payload.refund_status === "rejected" || payload.refund_status === "stripe_fail" || payload.refund_status === "stripe_failed" || stripeRefund?.ok === false || stripeRefund?.skipped === true);

      const state = extractReturnRefundState(payload, { returnRequested: 1 });
      if (clientStripeOk) {
        const backendRefund = String(payload.refund_status || payload.transaction_refund_status || "")
          .trim()
          .toLowerCase();
        if (backendRefund !== "refunded") {
          try {
            await persistRefundedStatusToBackend({
              transactionUid: saleUid,
              sellerId,
              orderUid: saleUid,
              returnTransactionUid: payload.return_transaction_uid || payload.transaction_uid,
              state,
              stripeRefund,
              trrUids: batchTrrUids.length ? batchTrrUids : normalizeTrrUidList(payload.trr_uids, payload.trr_uid, resolvedTrr),
            });
          } catch (persistErr) {
            console.warn("Error persisting refunded status after successful createRefund:", persistErr);
          }
        }
      } else if (stripeFailedOnConfirm) {
        Alert.alert(
          "Stripe Fail",
          stripeRefund?.message ||
            (stripeRefund?.skipped ? "Stripe refund was skipped. Marked as Stripe Fail for later debugging." : "Stripe refund failed. Marked as Stripe Fail for later debugging."),
        );
        const alreadyPersisted =
          String(payload.refund_status || payload.transaction_refund_status || "")
            .trim()
            .toLowerCase() === "stripe_fail";
        if (!alreadyPersisted) {
          try {
            await persistStripeFailRefundStatusToBackend({
              transactionUid: saleUid,
              sellerId,
              orderUid: saleUid,
              returnTransactionUid: payload.return_transaction_uid || payload.transaction_uid,
              state,
              stripeRefund,
            });
          } catch (persistErr) {
            console.warn("Error persisting stripe_fail refund status:", persistErr);
          }
        }
        return {
          ok: false,
          stripeFailed: true,
          state,
          result: payload,
          stripe_refund: payload.stripe_refund,
          return_transaction_uid: payload.return_transaction_uid,
          refund_breakdown: payload.refund_breakdown,
          pending_return: payload.pending_return,
        };
      }
      return {
        ok: true,
        state,
        result: payload,
        stripe_refund: payload.stripe_refund,
        return_transaction_uid: payload.return_transaction_uid,
        refund_breakdown: payload.refund_breakdown,
        pending_return: payload.pending_return,
      };
    } catch (error) {
      console.error(`Error on return ${action}:`, error);
      Alert.alert("Error", action === "confirm" ? "Failed to confirm return receipt." : "Failed to reject return.");
      return { ok: false };
    }
  };

  const handleReturnAccept = async (transactionUid, orderUidForStatus, sellerNote = "Item received", stripeRefundResult = null, trrUid = null, trrUids = null, restockItems = null) => {
    return handleSellerReturnConfirmAction({
      transactionUid,
      orderUidForStatus,
      trrUid,
      trrUids,
      action: "confirm",
      sellerNote,
      stripeRefundResult,
      restockItems,
    });
  };

  /**
   * Prompt for seller note, call IO-Payments createRefund (business_code from note), then confirm on EC backend.
   */
  const openConfirmReceiptNoteModal = ({ transactionUid, orderUid, trrUid = null, trrUids = null, orderDetail = null, listIdx = null, restockItems = null, receivedSplit = null }) => {
    const detail = orderDetail || returnDetailModal.orderDetail || null;
    const resolvedTrrUids = normalizeTrrUidList(trrUids, trrUid, returnDetailModal.trrUids, returnDetailModal.trrUid, returnDetailModal.sourceReturnRow);
    setPendingConfirmReceipt({
      transactionUid,
      orderUid,
      trrUid: trrUid || resolvedTrrUids[0] || null,
      trrUids: resolvedTrrUids,
      orderDetail: detail,
      listIdx,
      restockItems: Array.isArray(restockItems) ? restockItems : [],
      receivedSplit: Array.isArray(receivedSplit) ? receivedSplit : [],
    });
    setConfirmReceiptNote("");
    setReturnDetailModal((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    setShowConfirmReceiptNoteModal(true);
  };

  const submitConfirmReceiptWithNote = async () => {
    const pending = pendingConfirmReceipt;
    if (!pending?.transactionUid && !pending?.orderUid) {
      setShowConfirmReceiptNoteModal(false);
      return;
    }
    const sellerNote = String(confirmReceiptNote || "").trim() || "Item received";
    const businessCode = resolveRefundBusinessCode(sellerNote);
    const orderDetail = pending.orderDetail || returnDetailModal.orderDetail;
    const sale = orderDetail?.sale || orderDetail || {};
    const paymentIntent = String(sale.transaction_stripe_pi || "").split("_secret_")[0];
    const buyerUid = String(sale.transaction_profile_id || "").trim();
    const trrUids = normalizeTrrUidList(pending.trrUids, pending.trrUid, returnDetailModal.trrUids, returnDetailModal.trrUid, returnDetailModal.sourceReturnRow);
    const returnScope = {
      trrUid: pending.trrUid || returnDetailModal.trrUid || trrUids[0] || null,
      trrUids,
      returnTxnUid: returnDetailModal.returnTxnUid || null,
      sourceReturnRow: returnDetailModal.sourceReturnRow || null,
      lineScope: resolveReturnListRowProductScope(returnDetailModal.sourceReturnRow || null),
    };
    const scoped = resolveScopedReturnDetail(orderDetail, returnScope);
    const confirmBountyRows = resolveAccountBountyRowsForReturn(returnDetailModal.isSellerView, selectedAccount, bountyData, businessBountyData);
    const confirmTxnUid = String(sale?.transaction_uid || pending.transactionUid || pending.orderUid || "").trim();
    const confirmBountyPool = resolveReturnDetailBountyPool(sale, confirmBountyRows, confirmTxnUid, {
      bountyPaidFallback: returnDetailModal.bountyPaidFallback,
      sourceReturnRow: returnDetailModal.sourceReturnRow || null,
    });
    const returnItems = buildReturnDetailDisplayItems(orderDetail, confirmBountyRows, returnScope, confirmBountyPool, {
      isSellerView: returnDetailModal.isSellerView,
    });
    const reverse = buildReverseTransactionFromReturnItems(returnItems, sale, {
      refundBreakdown: orderDetail?.refund_breakdown || null,
      returns: scoped.hasScope ? scoped.matchedReturns : Array.isArray(orderDetail?.returns) ? orderDetail.returns : [],
      pendingReturn: scoped.hasScope ? scoped.scopedPending || returnDetailModal.sourceReturnRow?.pending_return || null : sale?.pending_return || orderDetail?.pending_return || null,
      refundTotalFallback: returnDetailModal.refundTotalFallback,
      isSellerView: returnDetailModal.isSellerView,
    });
    const refundAmount = Math.abs(Number(reverse?.total) || 0);
    const refundTax = Math.abs(Number(reverse?.taxes) || 0);
    const pendingEstimated =
      (scoped.hasScope ? scoped.scopedPending?.estimated_refund : null) || sale?.pending_return?.estimated_refund || orderDetail?.pending_return?.estimated_refund || reverse?.estimated_refund || null;
    const { giftCardRefund, giftCardsRefunded, walletRefund, stripeRefund, splitIncomplete } = splitReturnRefundByPaymentMethod(sale, refundAmount, pendingEstimated);
    const saleUid = String(pending.orderUid || pending.transactionUid || "").trim();
    const trrUid = String(pending.trrUid || returnDetailModal.trrUid || trrUids[0] || "").trim();

    if (splitIncomplete) {
      Alert.alert("Refund split unavailable", "The server did not provide exact gift card / wallet / card refund amounts for this return. Confirm was not completed — no card refund was issued.");
      setReturnDetailModal((prev) => ({ ...prev, visible: true }));
      return;
    }

    setReturnDetailAccepting(true);
    setShowConfirmReceiptNoteModal(false);
    let stripeRefundResult = null;
    let confirmSucceeded = false;
    try {
      // Only refund the card portion to Stripe. Wallet + gift-card amounts are restored
      // to the original tenders by the backend confirm/ledger path (BE-owned amounts only).
      if (paymentIntent && stripeRefund > 0 && buyerUid) {
        const stripeTaxFromApi = parseOrderMoneyField(pendingEstimated?.stripe_tax ?? pendingEstimated?.taxes_stripe);
        const stripeTaxShare = stripeTaxFromApi != null ? Math.abs(stripeTaxFromApi) : refundAmount > 0 && stripeRefund > 0 && stripeRefund >= refundAmount - 0.01 ? refundTax : 0;
        stripeRefundResult = await createStripeRefund({
          customerUid: buyerUid,
          businessCode,
          paymentIntent,
          refundAmount: stripeRefund,
          tax: stripeTaxShare,
          metadata: {
            order_uid: saleUid,
            transaction_uid: saleUid,
            ...(trrUid ? { trr_uid: trrUid } : {}),
            ...(trrUids.length > 1 ? { trr_uids: trrUids.join(",") } : {}),
            seller_note: sellerNote,
            gift_card_refund: giftCardRefund,
            wallet_refund: walletRefund,
            stripe_refund: stripeRefund,
            ...(giftCardsRefunded.length ? { gift_cards_refunded: giftCardsRefunded.map((g) => `${g.code}:${g.amount}`).join(",") } : {}),
          },
        });
        if (!stripeRefundResult.ok) {
          Alert.alert("Refund failed", stripeRefundResult.message || "Could not refund the buyer's card. The return was not confirmed and inventory was not restocked.");
          setReturnDetailModal((prev) => ({ ...prev, visible: true }));
          return;
        }
      } else {
        stripeRefundResult = {
          ok: true,
          skipped: true,
          refund_id: null,
          message:
            stripeRefund <= 0
              ? giftCardRefund > 0 || walletRefund > 0
                ? "No card portion to refund (gift card / wallet covered refund)"
                : "No card portion to refund"
              : !paymentIntent
                ? "No Stripe payment intent on sale"
                : !buyerUid
                  ? "Missing buyer customer_uid"
                  : "Refund amount too small",
        };
      }

      const outcome = await handleReturnAccept(saleUid, saleUid, sellerNote, stripeRefundResult, trrUid || null, trrUids, pending.restockItems || null);
      if (outcome?.ok) {
        confirmSucceeded = true;
        const restockItems = Array.isArray(pending.restockItems) ? pending.restockItems.filter((item) => (parseInt(item.quantity, 10) || 0) > 0) : [];
        if (restockItems.length) {
          const sellerId = resolveSellerIdForReturn(saleUid);
          const { business: businessRestockItems, offering: offeringRestockItems } = partitionRestockItems(restockItems);
          const backendRestocked = Boolean(outcome.result?.restock_applied || outcome.result?.inventory_restocked);
          const restockCtx = { sellerId, trrUid, orderUid: saleUid };
          let businessRestockFailed = false;
          let offeringRestockFailed = false;

          if (!backendRestocked && businessRestockItems.length) {
            const restockOutcome = await restockReturnedItems(businessRestockItems, restockCtx);
            if (restockOutcome.ok) {
              applyLocalInventoryRestock(setBusinessServices, restockOutcome.results);
            } else if (restockOutcome.partial) {
              applyLocalInventoryRestock(setBusinessServices, restockOutcome.results);
              businessRestockFailed = true;
            } else {
              businessRestockFailed = true;
            }
          }

          if (offeringRestockItems.length) {
            const offeringOutcome = await restockReturnedOfferingItems(offeringRestockItems, restockCtx);
            if (offeringOutcome.ok) {
              applyLocalOfferingRestock(setExpertiseData, setExpertiseCatalog, offeringOutcome.results, expertiseRestockOverridesRef, expertiseCatalogRef);
            } else if (offeringOutcome.partial) {
              applyLocalOfferingRestock(setExpertiseData, setExpertiseCatalog, offeringOutcome.results, expertiseRestockOverridesRef, expertiseCatalogRef);
              offeringRestockFailed = true;
            } else {
              offeringRestockFailed = true;
            }
          }

          if (businessRestockFailed || offeringRestockFailed) {
            Alert.alert(
              "Inventory",
              businessRestockFailed && offeringRestockFailed
                ? "Return confirmed, but some product and offering units could not be restocked. Update inventory manually if needed."
                : businessRestockFailed
                  ? "Return confirmed, but some product units could not be restocked. Update Product Inventory manually if needed."
                  : "Return confirmed, but some offering units could not be restocked. Update offering quantity on your profile if needed.",
            );
          }
        }
        setReturnConfirmResult(outcome.result || outcome);
        try {
          const sellerId = String(returnDetailModal.sellerId || "").trim();
          const ctx = sellerId
            ? buildSellerOrderDetailFetchContext(sellerId, selectedAccount)
            : selectedAccount !== "personal"
              ? buildSellerOrderDetailFetchContext(selectedAccount || primaryBusinessUid, selectedAccount)
              : {};
          if (pending.orderUid || saleUid) {
            const refreshed = await fetchOrderDetailApi(pending.orderUid || saleUid, ctx);
            setReturnDetailModal((prev) => (prev.visible ? { ...prev, orderDetail: refreshed } : prev));
          }
        } catch (_) {
          /* rely on account-screen refresh */
        }
        if (selectedAccountRef.current && selectedAccountRef.current !== "personal") {
          try {
            await refreshAccountScreenBusiness();
          } catch (refreshErr) {
            console.warn("Error refreshing business account after return confirm:", refreshErr);
          }
        } else if (confirmSucceeded) {
          try {
            markAccountScreenPersonalDirty();
            await refreshAccountScreenPersonal();
          } catch (refreshErr) {
            console.warn("Error refreshing personal account after return confirm:", refreshErr);
          }
        }
        // Refresh gift-card remainings after BE restores GC tenders on confirm.
        if (confirmSucceeded && giftCardRefund > 0) {
          try {
            const profileId = userUID || (await AsyncStorage.getItem("profile_uid"));
            if (profileId) {
              const cards = await fetchGiftCardsForProfile(profileId, { activeOnly: false });
              setMyGiftCards(cards);
            }
          } catch (gcErr) {
            console.warn("Gift cards refresh after return confirm failed:", gcErr);
          }
        }
      }
    } finally {
      setReturnDetailAccepting(false);
      setPendingConfirmReceipt(null);
      setConfirmReceiptNote("");
    }
  };

  const handleReturnDecline = async (transactionUid, note = "", orderUidForStatus, trrUid = null, trrUids = null) => {
    return handleSellerReturnConfirmAction({
      transactionUid,
      orderUidForStatus,
      trrUid,
      trrUids,
      action: "decline",
      sellerNote: note,
    });
  };

  const fetchPersonalProfileData = async () => {
    try {
      const session = await getSessionProfile();
      const profileId = session?.profileUid || (await AsyncStorage.getItem("profile_uid"));
      if (!profileId) return;
      const result = session?.rawProfile;
      if (result && result.personal_info) {
        const flags = getPersonalDisplayFlags(result.personal_info);
        setPersonalProfileData({
          firstName: result.personal_info.profile_personal_first_name || "",
          lastName: result.personal_info.profile_personal_last_name || "",
          email: result.user_email || "",
          phoneNumber: result.personal_info.profile_personal_phone_number || "",
          phoneVerified: result.personal_info.phone_verified === true || result.personal_info.phone_verified === 1,
          tagLine: result.personal_info.profile_personal_tag_line || "",
          city: result.personal_info.profile_personal_city || "",
          state: result.personal_info.profile_personal_state || "",
          profileImage: result.personal_info.profile_personal_image || "",
          ...flags,
        });
      }
    } catch (error) {
      console.error("Error fetching personal profile data:", error);
    }
  };

  const markAccountScreenPersonalDirty = useCallback(() => {
    accountScreenPersonalDirtyRef.current = true;
  }, []);

  /** GET /api/v1/account-screen/personal/:profile_id — maps to purchases, bounties, sales (expertise qty). One in-flight request; no GET /transactions fallbacks. */
  const refreshAccountScreenPersonal = async (options = {}) => {
    const force = options?.force === true;
    const rawProfileId = await AsyncStorage.getItem("profile_uid");
    const profileId = rawProfileId ? String(rawProfileId).trim() : "";
    const lastProfileId = accountScreenPersonalProfileIdRef.current || "";
    const staleFlagged = await peekAccountScreenPersonalStale();
    const profileChanged = profileId !== lastProfileId;
    const sessionChanged = staleFlagged || profileChanged;

    if (sessionChanged && (staleFlagged || lastProfileId || accountScreenPersonalLoadedRef.current)) {
      personalFetchGenRef.current += 1;
      refreshPersonalInFlightRef.current = null;
      refreshWalletLedgerInFlightRef.current = null;
      clearPersonalAccountSections();
    }

    const needsFetch = force || sessionChanged || accountScreenPersonalDirtyRef.current || !accountScreenPersonalLoadedRef.current;
    if (!needsFetch) {
      return Array.isArray(sellerTxDataRef.current) ? sellerTxDataRef.current : [];
    }
    // Account focus / mutations should not hit personal while a business profile is selected.
    if (selectedAccountRef.current && selectedAccountRef.current !== "personal") {
      return Array.isArray(sellerTxDataRef.current) ? sellerTxDataRef.current : [];
    }
    if (refreshPersonalInFlightRef.current) {
      if (!force) return refreshPersonalInFlightRef.current;
      try {
        await refreshPersonalInFlightRef.current;
      } catch (_) {
        /* stale in-flight — fetch again below */
      }
    }
    const fetchGen = personalFetchGenRef.current;
    const task = (async () => {
      try {
        const isInitialLoad = !accountScreenPersonalLoadedRef.current;
        if (isInitialLoad) {
          setTransactionData([]);
          setExpertiseData([]);
          setExpertiseCatalog([]);
        }
        setTransactionLoading(true);
        setBountyLoading(true);
        setExpertiseLoading(true);
        if (!profileId) {
          console.log("No profile ID found, skipping account-screen personal fetch");
          accountScreenPersonalProfileIdRef.current = "";
          if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return;
          setTransactionData([]);
          setBountyData(null);
          setPersonalWallet(null);
          setExpertiseData([]);
          setExpertiseCatalog([]);
          expertiseRestockOverridesRef.current = {};
          return;
        }
        const url = withTimeZoneQuery(`${ACCOUNT_SCREEN_PERSONAL_ENDPOINT}/${profileId}`);
        const response = await fetch(url, {
          method: "GET",
        });
        if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return;
        if (response.status === 400) {
          // Aggregate unavailable: show empty purchases/bounties; no expertise without account-screen profile.
          setTransactionData([]);
          setBountyData({ data: [] });
          setExpertiseCatalog([]);
          setExpertiseData([]);
          setSellerTxData([]);
          sellerTxDataRef.current = [];
          accountScreenPersonalDirtyRef.current = false;
          accountScreenPersonalLoadedRef.current = true;
          accountScreenPersonalProfileIdRef.current = profileId;
          await clearAccountScreenPersonalStale();
          await fetchPersonalProfileData();
          return [];
        }
        if (!response.ok) {
          throw new Error(`account-screen personal HTTP ${response.status}`);
        }
        const contentType = response.headers.get("content-type");
        if (!contentType || !contentType.includes("application/json")) {
          throw new Error("account-screen personal returned non-JSON");
        }
        const json = await response.json();
        if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return;
        if (!accountScreenResponseMatches(json, "personal", profileId)) return;
        let debugPurchases = false;
        if (SHOW_NETWORK_DEBUG_UI !== 0) {
          try {
            const nd = await AsyncStorage.getItem(SETTINGS_NETWORK_DEBUG_MODE_KEY);
            debugPurchases = nd !== null && JSON.parse(nd) === true;
          } catch (_) {}
        }
        const mapped = mapAccountScreenPersonalResponse(json, { debug: debugPurchases });
        accountScreenSchemaVersionRef.current = mapped.schemaVersion || 0;
        setAccountScreenSchemaVersion(mapped.schemaVersion || 0);

        const normalizedPurchases = Array.isArray(mapped.transactions) ? mapped.transactions : [];

        if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return;
        setTransactionData(normalizedPurchases);
        setPersonalEarnings(mapped.earnings ?? null);

        if (mapped.bounty) {
          setBountyData(mapped.bounty);
        } else {
          setBountyData({ data: [] });
        }
        setPersonalWallet(mapped.wallet ?? null);

        if (mapped.walletLedger) {
          const ledgerEntries = Array.isArray(mapped.walletLedger.entries) ? mapped.walletLedger.entries : [];
          setWalletLedgerRows(ledgerEntries);
          setWalletLedgerTotalEntries(Number(mapped.walletLedger.total_entries) || ledgerEntries.length);
          setWalletLedgerError(null);
          setWalletLedgerLoading(false);
        }

        setPersonalTaxOwed(mapped.taxOwed ?? null);
        if (mapped.taxLedger) {
          const taxEntries = mapTaxLedgerEntries(mapped.taxLedger.entries);
          setTaxLedgerRows(taxEntries);
          setTaxLedgerTotalEntries(Number(mapped.taxLedger.total_entries) || taxEntries.length);
          setTaxLedgerError(null);
          setTaxLedgerLoading(false);
        } else {
          setTaxLedgerRows([]);
          setTaxLedgerTotalEntries(0);
          setTaxLedgerLoading(false);
        }

        if (mapped.profile?.personal_info) {
          const result = mapped.profile;
          const flags = getPersonalDisplayFlags(result.personal_info);
          setPersonalProfileData({
            firstName: result.personal_info.profile_personal_first_name || "",
            lastName: result.personal_info.profile_personal_last_name || "",
            email: result.user_email || "",
            phoneNumber: result.personal_info.profile_personal_phone_number || "",
            phoneVerified: result.personal_info.phone_verified === true || result.personal_info.phone_verified === 1,
            tagLine: result.personal_info.profile_personal_tag_line || "",
            city: result.personal_info.profile_personal_city || "",
            state: result.personal_info.profile_personal_state || "",
            profileImage: result.personal_info.profile_personal_image || "",
            ...flags,
          });
        } else {
          await fetchPersonalProfileData();
        }

        let sellerTx = Array.isArray(mapped.sellerTransactions) ? mapped.sellerTransactions : [];

        let expertiseList = [];
        if (mapped.profile?.expertise_info != null) {
          expertiseList = parseExpertiseInfo(mapped.profile.expertise_info);
        }
        if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return [];
        const mergedExpertiseList = expertiseList;
        setSellerTxData(sellerTx);
        sellerTxDataRef.current = sellerTx;
        setExpertiseCatalog(mergedExpertiseList);
        setExpertiseData(buildExpertiseRows(mergedExpertiseList, sellerTx, mapped.salesOfferings));
        accountScreenPersonalDirtyRef.current = false;
        accountScreenPersonalLoadedRef.current = true;
        accountScreenPersonalProfileIdRef.current = profileId;
        await clearAccountScreenPersonalStale();
        return sellerTx;
      } catch (error) {
        if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return [];
        console.error("Error loading account-screen personal:", error);
        accountScreenPersonalLoadedRef.current = false;
        setTransactionData([]);
        setBountyData({ error: error.message });
        setPersonalWallet(null);
        setPersonalEarnings(null);
        setExpertiseData([]);
        setExpertiseCatalog([]);
        return [];
      } finally {
        if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return;
        setTransactionLoading(false);
        setBountyLoading(false);
        setExpertiseLoading(false);
      }
    })();
    refreshPersonalInFlightRef.current = task;
    task.finally(() => {
      if (refreshPersonalInFlightRef.current === task) {
        refreshPersonalInFlightRef.current = null;
      }
    });
    return task;
  };

  /** Profile uid may hydrate after login while Account stays mounted — refetch when session profile changes. */
  useEffect(() => {
    return subscribeSessionProfile((session) => {
      if (!session?.profileUid) {
        if (accountScreenPersonalLoadedRef.current || accountScreenPersonalProfileIdRef.current) {
          personalFetchGenRef.current += 1;
          refreshPersonalInFlightRef.current = null;
          refreshWalletLedgerInFlightRef.current = null;
          clearPersonalAccountSections();
        }
        return;
      }
      const nextProfileId = String(session.profileUid || "").trim();
      if (!nextProfileId || selectedAccountRef.current !== "personal") return;
      const lastProfileId = accountScreenPersonalProfileIdRef.current || "";
      if (nextProfileId === lastProfileId && accountScreenPersonalLoadedRef.current) return;
      personalFetchGenRef.current += 1;
      refreshPersonalInFlightRef.current = null;
      refreshWalletLedgerInFlightRef.current = null;
      clearPersonalAccountSections();
      void refreshAccountScreenPersonal();
    });
  }, []);

  /** GET /api/v1/wallet_ledger/:profile_id — bounty credits, sale proceeds, wallet payments/refunds. */
  const refreshWalletLedger = async (options = {}) => {
    const force = options?.force === true;
    if (refreshWalletLedgerInFlightRef.current) {
      if (!force) return refreshWalletLedgerInFlightRef.current;
      try {
        await refreshWalletLedgerInFlightRef.current;
      } catch (_) {
        /* stale in-flight — fetch again below */
      }
    }
    const fetchGen = personalFetchGenRef.current;
    const task = (async () => {
      try {
        setWalletLedgerLoading(true);
        setWalletLedgerError(null);
        const rawProfileId = await AsyncStorage.getItem("profile_uid");
        const profileId = rawProfileId ? String(rawProfileId).trim() : "";
        if (!profileId) {
          if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return [];
          setWalletLedgerRows([]);
          setWalletLedgerTotalEntries(0);
          return [];
        }
        const url = withTimeZoneQuery(`${WALLET_LEDGER_ENDPOINT}/${profileId}`);
        const response = await fetch(url, { method: "GET" });
        if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return [];
        if (!response.ok) {
          throw new Error(`wallet ledger HTTP ${response.status}`);
        }
        const contentType = response.headers.get("content-type");
        if (!contentType || !contentType.includes("application/json")) {
          throw new Error("wallet ledger returned non-JSON");
        }
        const json = await response.json();
        if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return [];
        const rows = Array.isArray(json.data) ? json.data : [];
        setWalletLedgerRows(rows);
        setWalletLedgerTotalEntries(Number(json.total_entries) || rows.length);
        // Some ledger responses also include the wallet snapshot — apply when present.
        const walletFromLedger = normalizeAccountScreenWallet(json.wallet ?? (json.data && !Array.isArray(json.data) ? json.data.wallet : null) ?? null);
        if (walletFromLedger) {
          setPersonalWallet(walletFromLedger);
        }
        return rows;
      } catch (error) {
        if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return [];
        console.warn("[AccountScreen] wallet ledger fetch failed:", error?.message || error);
        setWalletLedgerError(error?.message || "Unable to load wallet ledger.");
        setWalletLedgerRows([]);
        setWalletLedgerTotalEntries(0);
        return [];
      } finally {
        if (fetchGen === personalFetchGenRef.current && selectedAccountRef.current === "personal") {
          setWalletLedgerLoading(false);
        }
      }
    })();
    refreshWalletLedgerInFlightRef.current = task;
    task.finally(() => {
      if (refreshWalletLedgerInFlightRef.current === task) {
        refreshWalletLedgerInFlightRef.current = null;
      }
    });
    return task;
  };

  /**
   * Refresh personal Wallet balances from account-screen without replacing purchases.
   * Used after delivery verification so Available/Pending/Total update immediately
   * (ledger already refreshes via GET /wallet_ledger) while keeping the PUT purchase_row snapshot.
   */
  const refreshPersonalWallet = async () => {
    const fetchGen = personalFetchGenRef.current;
    try {
      if (selectedAccountRef.current && selectedAccountRef.current !== "personal") return null;
      const rawProfileId = await AsyncStorage.getItem("profile_uid");
      const profileId = rawProfileId ? String(rawProfileId).trim() : "";
      if (!profileId) return null;
      const url = withTimeZoneQuery(`${ACCOUNT_SCREEN_PERSONAL_ENDPOINT}/${profileId}`);
      const response = await fetch(url, { method: "GET" });
      if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return null;
      if (!response.ok) {
        throw new Error(`account-screen personal wallet HTTP ${response.status}`);
      }
      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        throw new Error("account-screen personal wallet returned non-JSON");
      }
      const json = await response.json();
      if (fetchGen !== personalFetchGenRef.current || selectedAccountRef.current !== "personal") return null;
      const mapped = mapAccountScreenPersonalResponse(json);
      if (mapped.wallet) {
        setPersonalWallet(mapped.wallet);
      }
      if (mapped.earnings != null) {
        setPersonalEarnings(mapped.earnings);
      }
      return mapped.wallet ?? null;
    } catch (error) {
      console.warn("[AccountScreen] personal wallet refresh failed:", error?.message || error);
      return null;
    }
  };

  const resetDeliveryVerificationModal = () => {
    setShowReceiveItemModal(false);
    setPendingTransactionForConfirm(null);
    setDeliveryVerificationReceiptData([]);
    setDeliveryVerificationOrderUnits(null);
    setSelectedReceivedItems([]);
    setReceivedItemQuantities({});
    setDeliveryVerificationLoading(false);
  };

  const openDeliveryVerification = async (transaction) => {
    setPendingTransactionForConfirm(transaction);
    setDeliveryVerificationReceiptData([]);
    setDeliveryVerificationOrderUnits(null);
    setSelectedReceivedItems([]);
    setReceivedItemQuantities({});
    setShowReceiveItemModal(true);
    setDeliveryVerificationLoading(true);
    try {
      const parsed = await fetchReceiptForTransaction(transaction);
      if (!hasEffectiveV2Units({ line: parsed.lines[0], orderUnits: parsed.orderUnits, listSaleRow: transaction })) {
        assertReceiptLinesHaveFulfillmentFields(parsed.lines, resolveListRowOrderUid(transaction));
      }
      setDeliveryVerificationOrderUnits(parsed.orderUnits);
      setDeliveryVerificationReceiptData(parsed.lines);
    } catch (error) {
      console.error("Error loading delivery verification items:", error);
      Alert.alert("Error", error.message || "Failed to load order items.");
      resetDeliveryVerificationModal();
    } finally {
      setDeliveryVerificationLoading(false);
    }
  };

  const confirmDeliveryVerification = async (transactionUid, deliveryVerificationItems, allItemsFullyReceived) => {
    const profileId = pendingTransactionForConfirm?.transaction_profile_id || (await getSessionProfile())?.profileUid || (await AsyncStorage.getItem("profile_uid"));
    if (!profileId) {
      Alert.alert("Error", "Cannot confirm delivery: missing profile.");
      return;
    }
    const requestBody = {
      profile_id: profileId,
      transaction_uid: transactionUid,
      delivery_verification_items: deliveryVerificationItems,
    };
    const txnKey = String(transactionUid || "").trim();
    try {
      setConfirmingDelivery(true);
      const response = await fetch(TRANSACTIONS_ENDPOINT, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      if (!response.ok) {
        const detail = await formatFetchErrorAlertMessage(response, ["Failed to confirm delivery.", `Request:\n${JSON.stringify(requestBody, null, 2)}`]);
        console.error("Error confirming delivery verification:", detail);
        Alert.alert("Could not confirm delivery", detail);
        return;
      }
      let writePurchaseRow = null;
      try {
        const contentType = response.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
          const result = await response.json();
          writePurchaseRow = extractPurchaseRowFromTransactionWriteResponse(result);
        }
      } catch (parseErr) {
        console.warn("Delivery verification PUT response parse failed:", parseErr?.message || parseErr);
      }
      if (writePurchaseRow && txnKey) {
        setTransactionData((prev) => applyAccountScreenPurchaseRowUpdate(prev, writePurchaseRow));
      }
      resetDeliveryVerificationModal();
      markAccountScreenPersonalDirty();
      void refreshWalletLedger({ force: true });
      // Wallet balances come from BE (account-screen.wallet) — refresh immediately like the ledger,
      // without replacing purchases so a lagging purchases.rows aggregate cannot overwrite the PUT snapshot.
      void refreshPersonalWallet();
      if (!allItemsFullyReceived) {
        Alert.alert("Partial delivery recorded", "Receipt confirmation saved. Earnings may remain pending until all items are verified and any return window ends.");
      } else {
        Alert.alert("Delivery confirmed", "Receipt confirmed. Bounty and seller proceeds may stay pending until any return window ends before they become available to spend.");
      }
    } catch (error) {
      console.error("Error confirming delivery verification:", error);
      const detail = ["Failed to confirm delivery.", error?.message ? String(error.message) : "Please try again.", `Request:\n${JSON.stringify(requestBody, null, 2)}`].filter(Boolean).join("\n\n");
      Alert.alert("Could not confirm delivery", detail);
    } finally {
      setConfirmingDelivery(false);
    }
  };

  const fetchTransactionServices = async (transactionUid) => {
    try {
      // Check if we already have this data cached
      if (transactionServices[transactionUid]) {
        return transactionServices[transactionUid];
      }

      const response = await fetch(`${API_BASE_URL}/api/v1/business_services/transaction/${transactionUid}`, {
        method: "GET",
      });

      if (response.ok) {
        const result = await response.json();
        if (result && result.code === 200 && Array.isArray(result.data)) {
          // Cache the data
          setTransactionServices((prev) => ({
            ...prev,
            [transactionUid]: result.data,
          }));
          return result.data;
        }
      }
      return [];
    } catch (error) {
      console.error("Error fetching transaction services:", error);
      return [];
    }
  };

  /** Loads receipt line items for one business transaction (seller_id = current business). Call only when user expands a row or opens return details. */
  const prefetchBusinessReceiptForTransaction = useCallback(
    async (txn) => {
      const uid = txn?.transaction_uid;
      const biz = selectedAccount !== "personal" ? selectedAccount : primaryBusinessUid;
      if (!uid || !biz || !txn?.transaction_profile_id) return;
      if (businessReceiptFetchedRef.current.has(uid)) return;
      businessReceiptFetchedRef.current.add(uid);
      try {
        const r = await fetch(buildTransactionReceiptUrl(txn, txn.transaction_profile_id, { sellerId: biz }), {
          method: "GET",
        });
        let items = [];
        if (r.ok) {
          const data = await r.json();
          items = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
        }
        setBusinessReceiptCache((prev) => ({ ...prev, [uid]: items }));
      } catch {
        businessReceiptFetchedRef.current.delete(uid);
        setBusinessReceiptCache((prev) => ({ ...prev, [uid]: [] }));
      }
    },
    [selectedAccount, primaryBusinessUid],
  );

  const openProductSalesModal = useCallback((product) => {
    if (!product) return;
    setProductSalesModal({
      visible: true,
      product,
      sales: product.sales || [],
      receiptByTxn: {},
      loading: false,
    });
  }, []);

  const openOfferingSalesHistory = useCallback((item) => {
    if (!item) return;
    const expertiseUid = String(item.expertiseUid || "").trim();
    const sellerLines = Array.isArray(sellerTxDataRef.current) ? sellerTxDataRef.current : [];
    const transactions = sellerLines.filter((tx) => isSellerSaleListRow(tx) && String(tx.ti_bs_id || "").trim() === expertiseUid);
    setSalesModal({ visible: true, item, transactions, sellerLines, loading: false });
  }, []);

  useEffect(() => {
    const expertiseUid = String(route?.params?.offeringSalesUid || "").trim();
    if (!expertiseUid || expertiseLoading) return;

    const deepLinkKey = `${expertiseUid}:${String(route?.params?.offeringSalesToken || "")}`;
    if (salesDeepLinkKeyRef.current === deepLinkKey) return;

    const item = expertiseData.find((entry) => String(entry.expertiseUid || "").trim() === expertiseUid);
    if (!item) return;

    salesDeepLinkKeyRef.current = deepLinkKey;
    openOfferingSalesHistory(item);
  }, [route?.params?.offeringSalesUid, route?.params?.offeringSalesToken, expertiseLoading, expertiseData, openOfferingSalesHistory]);

  const openOfferingListing = useCallback(
    async (item) => {
      const expertiseUid = String(item?.expertiseUid || "").trim();
      if (!expertiseUid) return;
      const session = await getSessionProfile();
      const profileUid = String(session?.profileUid || (await AsyncStorage.getItem("profile_uid")) || "").trim();
      if (!profileUid) {
        Alert.alert("Error", "Profile not loaded. Please try again.");
        return;
      }
      navigation.navigate("Profile", {
        profile_uid: profileUid,
        returnTo: "Account",
        focusOfferingUid: expertiseUid,
        focusOfferingToken: Date.now(),
      });
    },
    [navigation],
  );

  const closeProductSalesModal = useCallback(() => {
    setProductSalesModal({
      visible: false,
      product: null,
      sales: [],
      receiptByTxn: {},
      loading: false,
    });
  }, []);

  const closeOrderDetailModal = useCallback(() => {
    setOrderDetailModal({
      visible: false,
      orderUid: null,
      orderDetail: null,
      loading: false,
      error: null,
      isSellerView: false,
      sellerId: null,
      bountyPaidFallback: 0,
      walletLedgerEntries: [],
      highlightLedgerEntryId: null,
      purchaseListRow: null,
    });
  }, []);

  const closeReturnDetailModal = useCallback(() => {
    setReturnDetailModal({
      visible: false,
      orderUid: null,
      transactionUid: null,
      trrUid: null,
      trrUids: [],
      returnTxnUid: null,
      sourceReturnRow: null,
      orderDetail: null,
      loading: false,
      error: null,
      bountyPaidFallback: 0,
      refundTotalFallback: 0,
      isSellerView: true,
      sellerId: null,
    });
    setReturnReceivedItemKeys([]);
    setReturnRestockQtyByKey({});
    setReturnDetailAccepting(false);
    setReturnDetailDeclining(false);
    setReturnConfirmResult(null);
  }, []);

  const openReturnDetails = useCallback(
    async (orderRow, options = {}) => {
      const orderUid = orderRow?.orderUid || resolveListRowOrderUid(orderRow?.rawRow || orderRow);
      if (!orderUid || orderUid === "—") return;
      const raw = orderRow?.rawRow || orderRow;
      // On pending return rows, transaction_uid is the trr_uid — keep sale uid separate.
      const saleUid = String(orderUid).trim();
      const trrUids = normalizeTrrUidList(orderRow?.trrUid, orderRow?.trrUids, raw);
      const trrUid = String(orderRow?.trrUid || resolveTrrUid(raw) || trrUids[0] || "").trim();
      const isPendingReturn = Number(raw?.is_pending_return) === 1 || raw?.is_pending_return === true;
      const candidateReturnTxn = String(orderRow?.returnTxnUid || raw?.return_transaction_uid || (!isPendingReturn && isReturnListRow(raw) ? raw?.transaction_uid : "") || "").trim();
      const returnTxnUid = candidateReturnTxn && candidateReturnTxn !== saleUid && candidateReturnTxn !== trrUid ? candidateReturnTxn : "";
      const transactionUid = String(
        orderRow?.original_transaction_uid || raw?.original_transaction_uid || (!trrUid || String(raw?.transaction_uid || "").trim() !== trrUid ? raw?.transaction_uid : null) || saleUid,
      ).trim();
      const saleSibling = (selectedAccount === "personal" ? sellerTxData : businessSellerTransactionList).find((row) => !isReturnListRow(row) && resolveListRowOrderUid(row) === saleUid) || null;
      const bountyPaidFallback = resolveSaleOrderBountyPaid(saleSibling);
      const refundTotalFallback = Math.abs(Number(orderRow?.total ?? orderRow?.transaction_total ?? raw?.transaction_total ?? 0) || 0);
      const isSellerView = options.isSellerView ?? selectedAccount !== "personal";
      let sellerId = String(options.sellerId || "").trim();
      if (isSellerView && !sellerId) {
        if (selectedAccount !== "personal") {
          sellerId = String(selectedAccount || primaryBusinessUid || "").trim();
        } else {
          sellerId = String((await AsyncStorage.getItem("profile_uid")) || "").trim();
        }
      }
      const sourceReturnRow = isReturnListRow(raw) ? raw : null;
      const lineScope = orderRow?.lineScope || resolveReturnListRowProductScope(raw);

      setReturnReceivedItemKeys([]);
      setReturnRestockQtyByKey({});
      setReturnConfirmResult(null);
      setReturnDetailModal({
        visible: true,
        orderUid: saleUid,
        transactionUid,
        trrUid: trrUid || null,
        trrUids: trrUids.length ? trrUids : trrUid ? [trrUid] : [],
        returnTxnUid: returnTxnUid || null,
        sourceReturnRow,
        lineScope,
        orderDetail: null,
        loading: true,
        error: null,
        bountyPaidFallback,
        refundTotalFallback,
        isSellerView,
        sellerId: sellerId || null,
      });

      try {
        const ctx = {};
        if (isSellerView) {
          Object.assign(ctx, buildSellerOrderDetailFetchContext(sellerId, selectedAccount));
        } else {
          const profileId = (await AsyncStorage.getItem("profile_uid")) || "";
          if (profileId) ctx.profileId = String(profileId).trim();
        }
        const orderDetail = await fetchOrderDetailApi(saleUid, ctx);
        const saleTxnUid = String(orderDetail?.sale?.transaction_uid || transactionUid || saleUid).trim();
        setReturnDetailModal((prev) => ({
          ...prev,
          orderDetail,
          loading: false,
          error: null,
          // Prefer sale transaction_uid; never keep a pending-row trr_uid here.
          transactionUid: saleTxnUid,
          // Keep the clicked return scope — do not replace with orderDetail.pending_return (first only).
          trrUid: prev.trrUid || null,
          trrUids: Array.isArray(prev.trrUids) && prev.trrUids.length ? prev.trrUids : prev.trrUid ? [prev.trrUid] : [],
          returnTxnUid: prev.returnTxnUid || null,
          sourceReturnRow: prev.sourceReturnRow || null,
          lineScope: prev.lineScope || null,
        }));
      } catch (err) {
        setReturnDetailModal((prev) => ({
          ...prev,
          loading: false,
          error: err?.message || "Failed to load return details.",
        }));
      }
    },
    [selectedAccount, primaryBusinessUid, sellerTxData, businessSellerTransactionList],
  );

  const openOrderDetail = useCallback(
    async (orderRow, options = {}) => {
      const orderUid = orderRow?.orderUid || resolveListRowOrderUid(orderRow?.rawRow || orderRow);
      if (!orderUid || orderUid === "—") return;

      const isSellerView = options.isSellerView ?? selectedAccount !== "personal";
      let sellerId = String(options.sellerId || "").trim();
      if (isSellerView && !sellerId) {
        if (selectedAccount !== "personal") {
          sellerId = String(selectedAccount || primaryBusinessUid || "").trim();
        } else {
          sellerId = String((await AsyncStorage.getItem("profile_uid")) || "").trim();
        }
      }
      let ledgerEntries =
        Array.isArray(options.walletLedgerEntries) && options.walletLedgerEntries.length
          ? options.walletLedgerEntries
          : filterWalletLedgerEntriesForOrder(selectedAccount !== "personal" ? businessWalletLedgerRows : walletLedgerRows, orderUid);
      if (isSellerView && selectedAccount === "personal" && !ledgerEntries.length) {
        const refreshedRows = await refreshWalletLedger();
        ledgerEntries = filterWalletLedgerEntriesForOrder(refreshedRows || walletLedgerRows, orderUid);
      }
      const ledgerEntry = options.ledgerEntry && typeof options.ledgerEntry === "object" ? options.ledgerEntry : null;
      const sellerLinesForScope = isSellerView ? [...(sellerTxData || []), ...(businessSellerTransactionList || [])] : transactionData || [];
      const purchaseListRowInitial =
        (orderRow?.rawRow && typeof orderRow.rawRow === "object" ? orderRow.rawRow : null) ||
        (ledgerEntry && isSellerView ? resolvePurchaseListRowFromWalletLedgerEntry(ledgerEntry, sellerLinesForScope, orderUid) : null) ||
        (isSellerView ? findSaleRowInPurchaseList(sellerTxData, orderUid) : findSaleRowInPurchaseList(transactionData, orderUid)) ||
        null;
      setOrderDetailModal({
        visible: true,
        orderUid,
        orderDetail: null,
        loading: true,
        error: null,
        isSellerView,
        sellerId: sellerId || null,
        bountyPaidFallback: resolveOrderDetailBountyPaidFallback(orderRow),
        walletLedgerEntries: ledgerEntries,
        highlightLedgerEntryId: options.highlightLedgerEntryId || options.ledgerEntry?.entry_id || null,
        purchaseListRow: purchaseListRowInitial,
      });

      try {
        const ctx = {};
        if (isSellerView) {
          Object.assign(ctx, buildSellerOrderDetailFetchContext(sellerId, selectedAccount));
        } else {
          const profileId = (await AsyncStorage.getItem("profile_uid")) || "";
          if (profileId) ctx.profileId = String(profileId).trim();
        }
        const listSaleRow = purchaseListRowInitial;
        let orderDetail = await fetchOrderDetailApi(orderUid, ctx);
        orderDetail = mergeOrderDetailWithListSaleRow(orderDetail, listSaleRow);
        const saleLines = Array.isArray(orderDetail?.sale?.lines) ? orderDetail.sale.lines : [];
        const purchaseListRowResolved = purchaseListRowInitial || (ledgerEntry && isSellerView ? resolvePurchaseListRowFromWalletLedgerEntry(ledgerEntry, saleLines, orderUid) : null);
        const focusTiUid = resolveOrderDetailFocusTiUid({
          purchaseListRow: purchaseListRowResolved,
          focusLedgerEntry: ledgerEntry,
          saleLines,
          orderDetail,
        });
        const purchaseListRowFinal = (focusTiUid && saleLines.find((line) => String(line.ti_uid || line.transaction_item_uid || "").trim() === focusTiUid)) || purchaseListRowResolved;
        const txnUid = String(orderDetail?.sale?.transaction_uid || "").trim();
        const bountyRowsForOrder = resolveOrderDetailBountyRows(isSellerView, selectedAccount, bountyData, businessBountyData, sellerTxData, businessSellerTransactionList, txnUid);
        const bountyPaidFallback =
          resolveOrderDetailBountyPaidFallback(orderRow) ||
          resolveOrderDetailSaleBountyPaid(orderDetail?.sale, bountyRowsForOrder, txnUid, {
            orderDetail,
            sellerTransactionRows: sellerTxData,
          });
        const resolvedLedgerEntries = patchWalletLedgerEntriesPendingShipment(
          ledgerEntries.length ? ledgerEntries : filterWalletLedgerEntriesForOrder(selectedAccount !== "personal" ? businessWalletLedgerRows : walletLedgerRows, orderUid),
          orderDetail?.sale,
        );
        setOrderDetailModal((prev) => ({
          ...prev,
          orderDetail,
          loading: false,
          error: null,
          bountyPaidFallback,
          purchaseListRow: purchaseListRowFinal || prev.purchaseListRow,
          walletLedgerEntries: resolvedLedgerEntries.length ? resolvedLedgerEntries : prev.walletLedgerEntries,
        }));
      } catch (error) {
        setOrderDetailModal((prev) => ({
          ...prev,
          loading: false,
          error: error?.message || "Failed to load order.",
        }));
      }
    },
    [selectedAccount, primaryBusinessUid, walletLedgerRows, businessWalletLedgerRows, bountyData, businessBountyData, sellerTxData, businessSellerTransactionList, transactionData],
  );

  const saveOrderFulfillmentUpdates = useCallback(
    async (requestBody) => {
      if (!orderDetailModal.isSellerView) {
        return false;
      }
      if (!requestBody?.transaction_uid || !Array.isArray(requestBody.fulfillment_updates) || !requestBody.fulfillment_updates.length) {
        return false;
      }
      const sellerIdFromModal = String(orderDetailModal.sellerId || "").trim();
      const sellerIdFromAccount = selectedAccount && selectedAccount !== "personal" ? String(selectedAccount).trim() : primaryBusinessUid ? String(primaryBusinessUid).trim() : "";
      const sellerIdFromOrder = String(
        orderDetailModal.orderDetail?.sale?.transaction_business_id ||
          orderDetailModal.orderDetail?.sale?.business_id ||
          orderDetailModal.orderDetail?.sale?.seller_id ||
          orderDetailModal.orderDetail?.business_uid ||
          "",
      ).trim();
      const sellerId = sellerIdFromModal || sellerIdFromAccount || sellerIdFromOrder;
      if (!sellerId) {
        Alert.alert("Could not save shipment", "Missing seller id. Close the order and open it from Sales, then try again.");
        return false;
      }
      const payload = {
        ...requestBody,
        seller_id: sellerId,
      };
      try {
        const response = await fetch(TRANSACTIONS_ENDPOINT, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!response.ok) {
          const detail = await formatFetchErrorAlertMessage(response, ["Failed to save shipped items.", `Request:\n${JSON.stringify(payload, null, 2)}`]);
          Alert.alert("Could not save shipment", detail);
          return false;
        }

        const orderUid = orderDetailModal.orderUid;
        const isSellerView = orderDetailModal.isSellerView;
        const transactionUid = String(payload.transaction_uid || "").trim();

        // Optimistic order-detail update only (same modal). Product Summary reloads from BE on next open.
        const shippedItemUids = new Set((payload.fulfillment_updates || []).map((u) => String(u.transaction_item_uid || "").trim()).filter(Boolean));
        const priorDetail = orderDetailModal.orderDetail;
        const priorSale = priorDetail?.sale || null;
        const priorLines = Array.isArray(priorSale?.lines) ? priorSale.lines : [];
        const optimisticSale =
          priorSale && priorLines.length
            ? {
                ...priorSale,
                lines: priorLines.map((line) => {
                  const lineUid = String(line.ti_uid || line.transaction_item_uid || "").trim();
                  if (!lineUid || !shippedItemUids.has(lineUid)) return line;
                  const update = (payload.fulfillment_updates || []).find((u) => String(u.transaction_item_uid) === lineUid);
                  const purchased = getLinePurchasedQty(line) || 1;
                  const cancelled = getLineCancelledQty(line);
                  const prevShipped = getLineShippedQty(line);
                  const thisShipQty = Math.max(1, parseInt(update?.shipped_quantity, 10) || purchased - prevShipped);
                  const nextShipped = Math.min(purchased, prevShipped + thisShipQty);
                  const unshipped = Math.max(0, purchased - nextShipped);
                  const cancelledUnshipped = Math.min(cancelled, unshipped);
                  const nextRemaining = Math.max(0, unshipped - cancelledUnshipped);
                  return {
                    ...line,
                    fulfillment_status: nextRemaining <= 0 ? "in_transit" : "partial",
                    ti_fulfillment_status: nextRemaining <= 0 ? "in_transit" : "partial",
                    shipped_qty: nextShipped,
                    ti_shipped_qty: nextShipped,
                    shipped_quantity: nextShipped,
                    remaining_to_ship: nextRemaining,
                    remaining_ship_qty: nextRemaining,
                    ti_remaining_to_ship: nextRemaining,
                    tracking_carrier: update?.tracking_carrier || line.tracking_carrier,
                    tracking_number: update?.tracking_number || line.tracking_number,
                  };
                }),
              }
            : priorSale
              ? { ...priorSale, fulfillment_status: "in_transit", all_items_shipped: 1 }
              : { transaction_uid: transactionUid, fulfillment_status: "in_transit", all_items_shipped: 1 };
        const optimisticOrderDetail = priorDetail ? { ...priorDetail, sale: optimisticSale } : { order_uid: orderUid, sale: optimisticSale };
        setOrderDetailModal((prev) => ({
          ...prev,
          orderDetail: optimisticOrderDetail,
          walletLedgerEntries: patchWalletLedgerEntriesPendingShipment(prev.walletLedgerEntries, optimisticSale),
        }));

        // Product Sales / ORDERS read seller_transactions from account-screen — wait for refresh (spinner via businessTransactionLoading).
        if (selectedAccount !== "personal") {
          await refreshAccountScreenBusiness();
        } else {
          markAccountScreenPersonalDirty();
          await refreshAccountScreenPersonal({ force: true });
        }
        let refreshedLedgerRows = null;
        if (orderUid && orderUid !== "—") {
          try {
            const ctx = {};
            if (isSellerView) {
              Object.assign(ctx, buildSellerOrderDetailFetchContext(sellerId, selectedAccount));
            } else {
              const profileId = (await AsyncStorage.getItem("profile_uid")) || "";
              if (profileId) ctx.profileId = String(profileId).trim();
            }
            const ledgerRefreshPromise = selectedAccount === "personal" || !selectedAccount ? refreshWalletLedger() : Promise.resolve(null);
            const [orderDetail, ledgerRows] = await Promise.all([fetchOrderDetailApi(orderUid, ctx), ledgerRefreshPromise]);
            refreshedLedgerRows = ledgerRows;
            const sumShippedQty = (detail) => (Array.isArray(detail?.sale?.lines) ? detail.sale.lines : []).reduce((sum, line) => sum + getLineShippedQty(line), 0);
            const detailToApply = sumShippedQty(orderDetail) >= sumShippedQty(optimisticOrderDetail) ? orderDetail : optimisticOrderDetail;
            const ledgerEntriesForOrder = Array.isArray(refreshedLedgerRows) && refreshedLedgerRows.length ? filterWalletLedgerEntriesForOrder(refreshedLedgerRows, orderUid) : null;
            setOrderDetailModal((prev) => ({
              ...prev,
              orderDetail: detailToApply,
              loading: false,
              error: null,
              ...(ledgerEntriesForOrder?.length ? { walletLedgerEntries: ledgerEntriesForOrder } : {}),
            }));
          } catch (reloadError) {
            console.warn("Could not reload order detail after fulfillment save:", reloadError);
          }
        }
        Alert.alert("Saved", "Shipped items were recorded.");
        return true;
      } catch (error) {
        console.error("Error saving fulfillment updates:", error);
        Alert.alert(
          "Could not save shipment",
          ["Failed to save shipped items.", error?.message ? String(error.message) : "Please try again.", `Request:\n${JSON.stringify(payload, null, 2)}`].filter(Boolean).join("\n\n"),
        );
        return false;
      }
    },
    [orderDetailModal.orderUid, orderDetailModal.isSellerView, orderDetailModal.orderDetail, orderDetailModal.sellerId, selectedAccount, primaryBusinessUid, refreshAccountScreenPersonal],
  );

  const openReturnNoteModalFromReceipt = useCallback(() => {
    setReturnModalOrderLines([]);
    setReturnModalReceiptData([]);
    setSelectedReturnItems([]);
    setReturnItemQuantities({});
    setReturnItemSplitQty({});
    setReturnSubmitLoading(false);
    setShowReceiptModal(false);
    setShowReturnNoteModal(true);
    setReturnModalLoading(true);

    const modalLines = resolveReturnModalOrderLines(receiptOrderDetail, receiptData);
    if (modalLines.length > 0) {
      setReturnModalOrderLines(modalLines);
    } else {
      Alert.alert("Error", "No receipt lines are available for return.");
      setShowReturnNoteModal(false);
    }
    setReturnModalLoading(false);
  }, [receiptTransaction, receiptOrderDetail, receiptData]);

  /**
   * GET /api/v1/account-screen/business/:business_uid — product results + seller lines for grouping/receipts.
   * @param {string} [primaryBusinessUidOverride] — optional first-business uid before session primaryBusinessUid is available in refs.
   */
  const refreshAccountScreenBusiness = async (primaryBusinessUidOverride) => {
    if (refreshBusinessInFlightRef.current) {
      return refreshBusinessInFlightRef.current;
    }

    const task = (async () => {
      const fetchGen = businessFetchGenRef.current;
      const targetBusinessUID = selectedAccountRef.current !== "personal" ? selectedAccountRef.current : (primaryBusinessUidOverride ?? businessUIDRef.current);

      const shouldApplyBusinessResponse = () =>
        fetchGen === businessFetchGenRef.current && selectedAccountRef.current !== "personal" && targetBusinessUID != null && String(selectedAccountRef.current) === String(targetBusinessUID);

      try {
        setBusinessTransactionData([]);
        setBusinessBountyData(null);
        setBusinessSalesProducts([]);
        setBusinessWallet(null);
        setBusinessWalletLedgerRows([]);
        setBusinessWalletLedgerTotalEntries(0);
        setBusinessWalletLedgerError(null);
        setBusinessTaxOwed(null);
        setBusinessTaxLedgerRows([]);
        setBusinessTaxLedgerTotalEntries(0);
        setBusinessTaxLedgerError(null);
        setBusinessSellerTransactionList([]);
        setBusinessServices([]);
        setBusinessTransactionLoading(true);
        setBusinessBountyLoading(true);
        setBusinessWalletLedgerLoading(true);
        setBusinessTaxLedgerLoading(true);

        if (!targetBusinessUID) {
          console.log("No business UID available");
          if (!shouldApplyBusinessResponse()) return;
          setBusinessReceiptCache({});
          businessReceiptFetchedRef.current = new Set();
          setSelectedBusinessFullData(null);
          setBusinessServices([]);
          return;
        }

        businessReceiptFetchedRef.current = new Set();
        setBusinessReceiptCache({});

        const response = await fetch(withTimeZoneQuery(`${ACCOUNT_SCREEN_BUSINESS_ENDPOINT}/${targetBusinessUID}`), {
          method: "GET",
        });

        if (!shouldApplyBusinessResponse()) return;

        if (response.status === 400) {
          setBusinessBountyData({ data: [] });
          setBusinessTransactionData([]);
          setBusinessWallet(null);
          setBusinessWalletLedgerRows([]);
          setBusinessWalletLedgerTotalEntries(0);
          setBusinessWalletLedgerError(null);
          setBusinessWalletLedgerLoading(false);
          setBusinessTaxOwed(null);
          setBusinessTaxLedgerRows([]);
          setBusinessTaxLedgerTotalEntries(0);
          setBusinessTaxLedgerError(null);
          setBusinessTaxLedgerLoading(false);
          setBusinessServices([]);
          setBusinessReceiptCache({});
          businessReceiptFetchedRef.current = new Set();
          const row = businessesRef.current.find((b) => resolveBusinessUid(b) === targetBusinessUID);
          setSelectedBusinessFullData(mapSessionBusinessRowToMiniCard(row));
          return;
        }

        if (!response.ok) {
          console.error(`account-screen business HTTP ${response.status}`);
          setBusinessTransactionData([]);
          setBusinessBountyData(null);
          setBusinessSalesProducts([]);
          setBusinessWallet(null);
          setBusinessWalletLedgerRows([]);
          setBusinessWalletLedgerTotalEntries(0);
          setBusinessWalletLedgerError(null);
          setBusinessWalletLedgerLoading(false);
          setBusinessTaxOwed(null);
          setBusinessTaxLedgerRows([]);
          setBusinessTaxLedgerTotalEntries(0);
          setBusinessTaxLedgerError(null);
          setBusinessTaxLedgerLoading(false);
          setBusinessServices([]);
          businessReceiptFetchedRef.current = new Set();
          const row = businessesRef.current.find((b) => resolveBusinessUid(b) === targetBusinessUID);
          setSelectedBusinessFullData(mapSessionBusinessRowToMiniCard(row));
          return;
        }

        const json = await response.json();
        if (!shouldApplyBusinessResponse()) return;
        if (!accountScreenResponseMatches(json, "business", targetBusinessUID)) return;

        const {
          bountyResult,
          sellerLines,
          businessForMiniCardRaw,
          businessServices: servicesFromPayload,
          offerings: offeringsFromPayload,
          salesProducts,
          wallet: walletFromPayload,
          walletLedger,
          taxOwed: taxOwedFromPayload,
          taxLedger,
        } = mapAccountScreenBusinessResponse(json);
        setBusinessServices(Array.isArray(servicesFromPayload) ? servicesFromPayload : []);
        setBusinessSalesProducts(Array.isArray(salesProducts) ? salesProducts : []);
        setBusinessWallet(walletFromPayload ?? null);
        if (walletLedger) {
          const ledgerEntries = Array.isArray(walletLedger.entries) ? walletLedger.entries : [];
          setBusinessWalletLedgerRows(ledgerEntries);
          setBusinessWalletLedgerTotalEntries(Number(walletLedger.total_entries) || ledgerEntries.length);
          setBusinessWalletLedgerError(null);
        } else {
          setBusinessWalletLedgerRows([]);
          setBusinessWalletLedgerTotalEntries(0);
        }
        setBusinessWalletLedgerLoading(false);
        setBusinessTaxOwed(taxOwedFromPayload ?? null);
        if (taxLedger) {
          const taxEntries = mapTaxLedgerEntries(taxLedger.entries);
          setBusinessTaxLedgerRows(taxEntries);
          setBusinessTaxLedgerTotalEntries(Number(taxLedger.total_entries) || taxEntries.length);
          setBusinessTaxLedgerError(null);
        } else {
          setBusinessTaxLedgerRows([]);
          setBusinessTaxLedgerTotalEntries(0);
        }
        setBusinessTaxLedgerLoading(false);
        if (Array.isArray(offeringsFromPayload) && offeringsFromPayload.length) {
          setExpertiseCatalog(offeringsFromPayload);
        }

        const selectedBusiness = businessesRef.current.find((b) => resolveBusinessUid(b) === targetBusinessUID);

        let miniForCard = businessForMiniCardRaw ? mapRawBusinessToSelectedBusinessFullData(businessForMiniCardRaw) : null;
        if (!miniForCard) miniForCard = mapSessionBusinessRowToMiniCard(selectedBusiness);
        setSelectedBusinessFullData(miniForCard);

        const bountyRows = bountyResult?.data && Array.isArray(bountyResult.data) ? bountyResult.data : [];
        if (bountyRows.length) {
          const normalizedBountyResult = { ...bountyResult, data: bountyRows };
          normalizedBountyResult.data.forEach((bounty) => {
            bounty.business_name = selectedBusiness?.business_name || selectedBusiness?.profile_business_name || bounty.business_name || "Unknown Business";
          });
          normalizedBountyResult.data.sort((a, b) => {
            const dateA = parseTransactionDateTime(a);
            const dateB = parseTransactionDateTime(b);
            return (dateB?.getTime() || 0) - (dateA?.getTime() || 0);
          });
          setBusinessBountyData(normalizedBountyResult);
        } else {
          setBusinessBountyData(null);
        }

        const bountyDataByTransaction = {};
        if (bountyRows.length) {
          bountyRows.forEach((item) => {
            const txnId = item.transaction_uid;
            if (!bountyDataByTransaction[txnId]) {
              bountyDataByTransaction[txnId] = { total_bounty: 0, items: [] };
            }
            const bountyPaid = parseFloat(item.bounty_paid) || 0;
            bountyDataByTransaction[txnId].total_bounty += bountyPaid;
            bountyDataByTransaction[txnId].items.push(item);
          });
        }

        if (!sellerLines.length) {
          setBusinessSellerTransactionList([]);
          setBusinessTransactionData([]);
          setBusinessReceiptCache({});
          businessReceiptFetchedRef.current = new Set();
          if (!shouldApplyBusinessResponse()) return;
          setBusinessTransactionLoading(false);
          setBusinessBountyLoading(false);
          return;
        }

        const normalizedSellerLines = sellerLines;
        setBusinessSellerTransactionList(normalizedSellerLines);

        const businessTransactions = sellerLines.filter(isBusinessProductSellerLine).filter((row) => !isReturnListRow(row));
        businessTransactions.forEach((txn) => {
          txn.business_name = selectedBusiness?.business_name || selectedBusiness?.profile_business_name || "Unknown Business";
        });

        const transactionMap = {};
        businessTransactions.forEach((item) => {
          const txnId = item.transaction_uid;
          if (!transactionMap[txnId]) {
            const total = parseFloat(item.transaction_total || 0);
            const taxes = parseFloat(item.transaction_taxes || 0);
            const bounty = bountyDataByTransaction[txnId]?.total_bounty || 0;
            const proceedsStatus = item.proceeds_status || null;
            const netEarning = proceedsStatus === "useable" ? total - bounty - taxes : item.net_earning != null ? parseFloat(item.net_earning) : 0;
            transactionMap[txnId] = {
              transaction_uid: item.transaction_uid,
              transaction_datetime: item.transaction_datetime,
              transaction_profile_id: item.transaction_profile_id,
              transaction_business_id: item.transaction_business_id,
              transaction_total: total,
              transaction_taxes: taxes,
              bounty_paid: bounty,
              net_earning: netEarning,
              proceeds_status: proceedsStatus,
              business_name: item.business_name,
              transaction_return_requested: item.transaction_return_requested || 0,
              transaction_return_note: item.transaction_return_note || "",
              transaction_return_status: item.return_status || item.transaction_return_status || "",
              transaction_refund_status: item.refund_status || item.transaction_refund_status || "",
              return_status: item.return_status || item.transaction_return_status || "",
              refund_status: item.refund_status || item.transaction_refund_status || "",
              display_status: item.display_status || "",
            };
          }
        });

        const filteredTransactions = Object.values(transactionMap).sort((a, b) => {
          const dateA = parseTransactionDateTime(a);
          const dateB = parseTransactionDateTime(b);
          return (dateB?.getTime() || 0) - (dateA?.getTime() || 0);
        });

        if (!shouldApplyBusinessResponse()) return;
        setBusinessTransactionData(filteredTransactions);
      } catch (error) {
        if (!shouldApplyBusinessResponse()) return;
        console.error("Error loading account-screen business:", error);
        setBusinessTransactionData([]);
        setBusinessBountyData({ error: error.message });
        setBusinessWallet(null);
        setBusinessWalletLedgerRows([]);
        setBusinessWalletLedgerTotalEntries(0);
        setBusinessWalletLedgerError(error?.message || "Unable to load wallet ledger.");
        setBusinessTaxOwed(null);
        setBusinessTaxLedgerRows([]);
        setBusinessTaxLedgerTotalEntries(0);
        setBusinessTaxLedgerError(error?.message || "Unable to load tax ledger.");
        setBusinessReceiptCache({});
        businessReceiptFetchedRef.current = new Set();
        const row = businessesRef.current.find((b) => resolveBusinessUid(b) === targetBusinessUID);
        setSelectedBusinessFullData(mapSessionBusinessRowToMiniCard(row));
      } finally {
        if (!shouldApplyBusinessResponse()) return;
        setBusinessTransactionLoading(false);
        setBusinessBountyLoading(false);
        setBusinessWalletLedgerLoading(false);
        setBusinessTaxLedgerLoading(false);
      }
    })();

    refreshBusinessInFlightRef.current = task;
    task.finally(() => {
      if (refreshBusinessInFlightRef.current === task) {
        refreshBusinessInFlightRef.current = null;
      }
    });
    return task;
  };

  const openTaxRemitModal = () => {
    const taxOwed = selectedAccountRef.current === "personal" || !selectedAccountRef.current ? personalTaxOwed : businessTaxOwed;
    const balance = Number(taxOwed?.balance) || 0;
    if (balance <= 0) {
      Alert.alert("No tax owed", "There is no outstanding tax to record as paid.");
      return;
    }
    setTaxRemitAmount(balance.toFixed(2));
    setShowTaxRemitModal(true);
  };

  const submitTaxRemit = async () => {
    const isPersonal = selectedAccountRef.current === "personal" || !selectedAccountRef.current;
    let profileId = null;
    if (isPersonal) {
      profileId = (await getSessionProfile())?.profileUid || (await AsyncStorage.getItem("profile_uid"));
    } else {
      profileId = selectedAccountRef.current;
    }
    if (!profileId) {
      Alert.alert("Error", "Missing profile for tax remittance.");
      return;
    }
    const parsed = Number(String(taxRemitAmount || "").replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      Alert.alert("Invalid amount", "Enter a tax amount greater than zero.");
      return;
    }
    const maxOwed = Number((isPersonal ? personalTaxOwed : businessTaxOwed)?.balance) || 0;
    if (maxOwed <= 0) {
      Alert.alert("No tax owed", "There is no outstanding tax to record as paid.");
      return;
    }
    const amount = Math.min(parsed, maxOwed);
    setTaxRemitSubmitting(true);
    try {
      const response = await fetch(`${TAX_LEDGER_ENDPOINT}/${encodeURIComponent(profileId)}/remit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || (json.code && json.code !== 200)) {
        throw new Error(json.message || `HTTP ${response.status}`);
      }
      const updated = normalizeTaxOwed(json.tax_owed);
      if (isPersonal) {
        if (updated) setPersonalTaxOwed(updated);
        try {
          markAccountScreenPersonalDirty();
          await refreshAccountScreenPersonal({ force: true });
        } catch (_) {}
      } else {
        if (updated) setBusinessTaxOwed(updated);
        try {
          await refreshAccountScreenBusiness();
        } catch (_) {}
      }
      setShowTaxRemitModal(false);
      setTaxRemitAmount("");
      Alert.alert("Tax recorded", `Recorded ${formatWalletUsd(json.remitted ?? amount)} as paid. Taxes owed was reduced.`);
    } catch (error) {
      Alert.alert("Could not record tax paid", error?.message || "Please try again.");
    } finally {
      setTaxRemitSubmitting(false);
    }
  };

  const reloadAccountScreen = useCallback(() => {
    checkAuth();

    const loadAccountData = async () => {
      await refreshFromSession({ forceRefresh: true });
      // Only refresh the active profile. Personal was previously force-fetched on every
      // Account focus even while viewing a business, which doubled network traffic.
      if (selectedAccountRef.current && selectedAccountRef.current !== "personal") {
        await refreshAccountScreenBusiness();
      } else {
        setBusinessTransactionLoading(false);
        setBusinessBountyLoading(false);
        void refreshAccountScreenPersonal({ force: true });
      }
    };
    loadAccountData();

    (async () => {
      try {
        const nd = await AsyncStorage.getItem(SETTINGS_NETWORK_DEBUG_MODE_KEY);
        if (nd !== null) setSettingsDebugModeEnabled(JSON.parse(nd) === true);
        else setSettingsDebugModeEnabled(false);
      } catch {
        setSettingsDebugModeEnabled(false);
      }
    })();
  }, []);

  useFocusEffect(
    useCallback(() => {
      reloadAccountScreen();
    }, [reloadAccountScreen]),
  );

  useTabRefresh("Account", reloadAccountScreen);

  // Refresh the active profile's account-screen payload when selection changes.
  // Do not depend on `businesses` — session refresh updates that array on focus and would
  // re-fire account-screen/business after reloadAccountScreen already fetched it.
  useEffect(() => {
    if (selectedAccount === "personal" || !selectedAccount) {
      setSelectedBusinessFullData(null);
      setBusinessSellerTransactionList([]);
      if (skipPersonalOnNextSelectedAccountEffectRef.current) {
        skipPersonalOnNextSelectedAccountEffectRef.current = false;
      } else {
        refreshAccountScreenPersonal();
      }
      if (skipWalletOnNextPersonalEffectRef.current) {
        skipWalletOnNextPersonalEffectRef.current = false;
      }
      return;
    }
    refreshAccountScreenBusiness();
  }, [selectedAccount]);

  const budgetData = [
    { item: "per Impression", costPer: "$0.01", monthlyCap: "$10.00", currentSpend: "$0.50" },
    { item: "per Click", costPer: "$0.10", monthlyCap: "$10.00", currentSpend: "$7.20" },
    { item: "per Request", costPer: "$1.00", monthlyCap: "$10.00", currentSpend: "$3.00" },
  ];

  const screenWidth = Dimensions.get("window").width - 40;

  // Process business transaction data for business Bounties chart
  const processBusinessTransactionDataForChart = () => {
    if (!businessTransactionData || !Array.isArray(businessTransactionData) || businessTransactionData.length === 0) {
      return {
        dates: [],
        dailyEarnings: [],
        cumulativeEarnings: [],
        maxDaily: 0,
        maxCumulative: 0,
      };
    }

    // Group earnings by date
    const earningsByDate = {};

    businessTransactionData.forEach((transaction) => {
      if (!transaction.transaction_datetime || transaction.net_earning == null) return;

      const date = parseTransactionDateTime(transaction);
      if (!date) return;
      const dateKey = localDateKey(date);

      if (!earningsByDate[dateKey]) {
        earningsByDate[dateKey] = 0;
      }
      earningsByDate[dateKey] += parseFloat(transaction.net_earning) || 0;
    });

    const recentDates = lastNDaysKeys(12);
    const dailyEarnings = recentDates.map((date) => earningsByDate[date] || 0);

    const cumulativeEarnings = [];
    let runningTotal = 0;
    recentDates.forEach((date) => {
      runningTotal += earningsByDate[date] || 0;
      cumulativeEarnings.push(runningTotal);
    });

    const maxDaily = Math.max(...dailyEarnings, 0.01);
    const maxCumulative = Math.max(...cumulativeEarnings, 0.01);

    return {
      dates: recentDates,
      dailyEarnings,
      cumulativeEarnings,
      maxDaily,
      maxCumulative,
    };
  };

  // Linear scale helper for right axis (with different scale)
  const linearScale = (value, maxValue, height) => {
    if (value <= 0 || !isFinite(value)) return height;
    if (maxValue <= 0 || !isFinite(maxValue)) return height;
    const normalized = Math.max(0, Math.min(1, value / maxValue));
    const result = height - normalized * height;
    return isFinite(result) ? result : height;
  };

  const formatDateLabel = (dateKey) => formatLocalMonthDayFromKey(dateKey);

  /** Mobile earnings charts: month abbr on calendar day 1 only (e.g. Apr); on 7,14,21,28 show day number only; else no label. */
  const formatEarningsChartXAxisLabelMobile = (dateString) => {
    const [y, m, d] = String(dateString).split("-").map(Number);
    if (!y || !m || !d) return "";
    const dt = new Date(y, m - 1, d, 12, 0, 0);
    const day = dt.getDate();
    if (day === 1) {
      return dt.toLocaleString("en-US", { month: "short" });
    }
    if (day >= 7 && day <= 28 && day % 7 === 0) {
      return String(day);
    }
    return "";
  };

  /** Milliseconds at local noon for chart YYYY-MM-DD keys (matches label rules). */
  const dayMsFromChartDateKey = (dateString) => {
    const [y, m, d] = String(dateString).split("-").map(Number);
    if (!y || !m || !d) return NaN;
    return new Date(y, m - 1, d, 12, 0, 0).getTime();
  };

  /**
   * Mobile: place month / 7-14-21-28 labels on a **time** scale between sparse data points
   * (so e.g. Apr 28 and May 1 still appear between Apr 21 and May 7 when those days have no rows).
   */
  const buildMobileEarningsXAxisTicksByTime = (dates, xPositions, clipMinX, clipMaxX) => {
    if (!dates.length) return [];
    const tKey = dayMsFromChartDateKey;

    const xAtTime = (t) => {
      const t0 = tKey(dates[0]);
      const tN = tKey(dates[dates.length - 1]);
      if (!Number.isFinite(t0) || !Number.isFinite(tN) || !Number.isFinite(t)) return xPositions[0];
      if (dates.length === 1 || t0 === tN) return xPositions[0];
      if (t <= t0) return xPositions[0];
      if (t >= tN) return xPositions[dates.length - 1];
      for (let i = 0; i < dates.length - 1; i++) {
        const ta = tKey(dates[i]);
        const tb = tKey(dates[i + 1]);
        if (t >= ta && t <= tb) {
          const denom = Math.max(1, tb - ta);
          const frac = (t - ta) / denom;
          return xPositions[i] + frac * (xPositions[i + 1] - xPositions[i]);
        }
      }
      return xPositions[dates.length - 1];
    };

    const ticks = [];
    const [y0, mo0, da0] = dates[0].split("-").map(Number);
    const [y1, mo1, da1] = dates[dates.length - 1].split("-").map(Number);
    let cur = new Date(y0, mo0 - 1, da0, 12, 0, 0);
    const end = new Date(y1, mo1 - 1, da1, 12, 0, 0);

    while (cur.getTime() <= end.getTime()) {
      const y = cur.getFullYear();
      const mo = cur.getMonth() + 1;
      const da = cur.getDate();
      const key = `${y}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}`;
      const label = formatEarningsChartXAxisLabelMobile(key);
      if (label) {
        const t = new Date(y, mo - 1, da, 12, 0, 0).getTime();
        const rawX = xAtTime(t);
        const x = Math.min(clipMaxX, Math.max(clipMinX, rawX));
        ticks.push({ key: `mob-x-${key}`, x, label });
      }
      cur.setDate(cur.getDate() + 1);
    }
    return ticks;
  };

  // Format Y-axis label with 2 decimal places
  const formatYLabel = (value) => {
    if (value >= 1000) return `$${(value / 1000).toFixed(2)}K`;
    return `$${value.toFixed(2)}`;
  };

  // Generate linear tick values for right axis
  const generateLinearTicks = (maxValue, numTicks = 6) => {
    const ticks = [];
    const step = maxValue / numTicks;
    for (let i = 0; i <= numTicks; i++) {
      ticks.push(step * i);
    }
    return ticks;
  };

  const NetEarningChart = () => {
    const chartData = processEarningsChartFromApi(personalEarnings);
    const screenWidth = Dimensions.get("window").width - 40;
    const chartWidth = screenWidth;
    const chartHeight = 200; // Increased from 180 to make room for x-axis label
    const paddingLeft = 50;
    const paddingRight = 50;
    const paddingTop = 20;
    const paddingBottom = 50; // Increased from 30 to make room for x-axis label
    const plotWidth = chartWidth - paddingLeft - paddingRight;
    const plotHeight = chartHeight - paddingTop - paddingBottom;

    if (chartData.dates.length === 0) {
      return (
        <View style={{ width: chartWidth, height: chartHeight, justifyContent: "center", alignItems: "center" }}>
          <Text style={{ color: "#717171" }}>No data available</Text>
        </View>
      );
    }

    const dataPoints = chartData.dates.length;
    const xStep = plotWidth / Math.max(dataPoints - 1, 1);

    // Calculate Y positions for daily bounty (linear, left axis)
    const dailyYPositions = chartData.dailyBounty.map((value) => {
      const normalized = Math.max(0, Math.min(1, value / chartData.maxDaily));
      const y = paddingTop + plotHeight - normalized * plotHeight;
      return isFinite(y) ? y : paddingTop + plotHeight;
    });

    // Calculate Y positions for cumulative bounty (linear, right axis with different scale)
    const cumulativeYPositions = chartData.cumulativeBounty.map((value) => {
      const normalized = Math.max(0, Math.min(1, value / chartData.maxCumulative));
      const y = paddingTop + plotHeight - normalized * plotHeight;
      return isFinite(y) ? y : paddingTop + plotHeight;
    });

    const cumulativePendingYPositions = (chartData.cumulativePending || []).map((value) => {
      const normalized = Math.max(0, Math.min(1, value / chartData.maxCumulative));
      const y = paddingTop + plotHeight - normalized * plotHeight;
      return isFinite(y) ? y : paddingTop + plotHeight;
    });

    const cumulativeUseableYPositions = (chartData.cumulativeUseable || []).map((value) => {
      const normalized = Math.max(0, Math.min(1, value / chartData.maxCumulative));
      const y = paddingTop + plotHeight - normalized * plotHeight;
      return isFinite(y) ? y : paddingTop + plotHeight;
    });

    // Generate X positions
    const xPositions = chartData.dates.map((_, index) => paddingLeft + index * xStep);

    // Generate left Y-axis ticks (linear) - Limited to 4 ticks
    const leftTickCount = 4;
    const leftTickValues = [];
    for (let i = 0; i <= leftTickCount; i++) {
      leftTickValues.push((chartData.maxDaily / leftTickCount) * i);
    }

    // Generate right Y-axis ticks (linear) - Limited to 4 ticks
    const rightTickCount = 4;
    const rightTickValues = [];
    for (let i = 0; i <= rightTickCount; i++) {
      rightTickValues.push((chartData.maxCumulative / rightTickCount) * i);
    }

    // Build path strings for lines
    const buildPath = (positions) => {
      return positions
        .map((y, index) => {
          const x = xPositions[index];
          const safeX = isFinite(x) ? x : 0;
          const safeY = isFinite(y) ? y : paddingTop + plotHeight;
          return index === 0 ? `M ${safeX} ${safeY}` : `L ${safeX} ${safeY}`;
        })
        .join(" ");
    };

    const dailyPath = buildPath(dailyYPositions);
    const cumulativePath = buildPath(cumulativeYPositions);
    const cumulativePendingPath = buildPath(cumulativePendingYPositions);
    const cumulativeUseablePath = buildPath(cumulativeUseableYPositions);

    return (
      <View style={{ width: chartWidth, height: chartHeight, marginVertical: 8 }}>
        {/* Legend */}
        <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", marginBottom: 8, gap: 16, flexWrap: "wrap" }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ width: 12, height: 3, backgroundColor: "#B71C1C", marginRight: 6 }} />
            <Text style={{ fontSize: 12, color: "#666", ...accountUiFontStyle }}>Daily Bounty</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ width: 12, height: 3, backgroundColor: "#000", marginRight: 6 }} />
            <Text style={{ fontSize: 12, color: "#666", ...accountUiFontStyle }}>Cumulative Bounty</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ width: 12, height: 3, backgroundColor: "#2E7D32", marginRight: 6 }} />
            <Text style={{ fontSize: 12, color: "#666", ...accountUiFontStyle }}>Cumulative Useable</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ width: 12, height: 3, backgroundColor: "#E65100", marginRight: 6 }} />
            <Text style={{ fontSize: 12, color: "#666", ...accountUiFontStyle }}>Cumulative Pending</Text>
          </View>
        </View>
        <Svg width={chartWidth} height={chartHeight}>
          {/* Grid lines (horizontal) */}
          {leftTickValues.map((tick, index) => {
            const y = paddingTop + plotHeight - (tick / chartData.maxDaily) * plotHeight;
            return <Line key={`grid-${index}`} x1={paddingLeft} y1={y} x2={paddingLeft + plotWidth} y2={y} stroke='#ddd' strokeWidth='1' />;
          })}

          {/* Left Y-axis (linear) - Red to match Daily Bounty line */}
          <Line x1={paddingLeft} y1={paddingTop} x2={paddingLeft} y2={paddingTop + plotHeight} stroke='#B71C1C' strokeWidth='2' />
          {leftTickValues.map((tick, index) => {
            const y = paddingTop + plotHeight - (tick / chartData.maxDaily) * plotHeight;
            return (
              <G key={`left-tick-${index}`}>
                <Line x1={paddingLeft} y1={y} x2={paddingLeft - 5} y2={y} stroke='#B71C1C' strokeWidth='1' />
                <SvgText x={paddingLeft - 8} y={y + 4} fontSize='10' fill='#B71C1C' textAnchor='end' {...accountChartSvgFontProps}>
                  {formatYLabel(tick)}
                </SvgText>
              </G>
            );
          })}

          {/* Right Y-axis (linear) */}
          <Line x1={paddingLeft + plotWidth} y1={paddingTop} x2={paddingLeft + plotWidth} y2={paddingTop + plotHeight} stroke='#666' strokeWidth='2' />
          {rightTickValues.map((tick, index) => {
            const y = paddingTop + plotHeight - (tick / chartData.maxCumulative) * plotHeight;
            return (
              <G key={`right-tick-${index}`}>
                <Line x1={paddingLeft + plotWidth} y1={y} x2={paddingLeft + plotWidth + 5} y2={y} stroke='#666' strokeWidth='1' />
                <SvgText x={paddingLeft + plotWidth + 8} y={y + 4} fontSize='10' fill='#666' textAnchor='start' {...accountChartSvgFontProps}>
                  {formatYLabel(tick)}
                </SvgText>
              </G>
            );
          })}

          {/* X-axis */}
          <Line x1={paddingLeft} y1={paddingTop + plotHeight} x2={paddingLeft + plotWidth} y2={paddingTop + plotHeight} stroke='#666' strokeWidth='2' />

          {/* X-axis labels (web: per point; mobile: calendar ticks interpolated by time between points) */}
          {Platform.OS === "web"
            ? chartData.dates.map((date, index) => {
                const x = xPositions[index];
                return (
                  <SvgText key={`x-label-${index}`} x={x} y={paddingTop + plotHeight + 15} fontSize='10' fill='#666' textAnchor='middle' {...accountChartSvgFontProps}>
                    {formatDateLabel(date)}
                  </SvgText>
                );
              })
            : buildMobileEarningsXAxisTicksByTime(chartData.dates, xPositions, paddingLeft, paddingLeft + plotWidth).map((tick) => (
                <SvgText key={tick.key} x={tick.x} y={paddingTop + plotHeight + 15} fontSize='10' fill='#666' textAnchor='middle' {...accountChartSvgFontProps}>
                  {tick.label}
                </SvgText>
              ))}

          {/* X-axis title label */}
          <SvgText x={paddingLeft + plotWidth / 2} y={paddingTop + plotHeight + 35} fontSize='12' fill='#333' fontWeight='600' textAnchor='middle' {...accountChartSvgFontProps}>
            Date
          </SvgText>

          {/* Daily bounty line (red, left axis) */}
          <Path d={dailyPath} stroke='#B71C1C' strokeWidth='3' fill='none' />
          {dailyYPositions.map((y, index) => (
            <Circle key={`daily-dot-${index}`} cx={xPositions[index]} cy={y} r='4' fill='#B71C1C' />
          ))}

          {/* Cumulative bounty line (black, right axis) */}
          <Path d={cumulativePath} stroke='black' strokeWidth='3' fill='none' />
          {cumulativeYPositions.map((y, index) => (
            <Circle key={`cumulative-dot-${index}`} cx={xPositions[index]} cy={y} r='4' fill='black' />
          ))}

          {/* Cumulative pending line (orange, right axis) */}
          <Path d={cumulativePendingPath} stroke='#E65100' strokeWidth='3' fill='none' strokeDasharray='6,4' />
          {cumulativePendingYPositions.map((y, index) => (
            <Circle key={`pending-dot-${index}`} cx={xPositions[index]} cy={y} r='4' fill='#E65100' />
          ))}

          {/* Cumulative useable line (green, right axis) */}
          <Path d={cumulativeUseablePath} stroke='#2E7D32' strokeWidth='3' fill='none' />
          {cumulativeUseableYPositions.map((y, index) => (
            <Circle key={`useable-dot-${index}`} cx={xPositions[index]} cy={y} r='4' fill='#2E7D32' />
          ))}
        </Svg>
      </View>
    );
  };

  const BusinessNetEarningChart = () => {
    const chartData = processBusinessTransactionDataForChart();
    const screenWidth = Dimensions.get("window").width - 40;
    const chartWidth = screenWidth;
    const chartHeight = 200; // Increased from 180
    const paddingLeft = 50;
    const paddingRight = 50;
    const paddingTop = 20;
    const paddingBottom = 50; // Increased from 30
    const plotWidth = chartWidth - paddingLeft - paddingRight;
    const plotHeight = chartHeight - paddingTop - paddingBottom;

    if (chartData.dates.length === 0) {
      return (
        <View style={{ width: chartWidth, height: chartHeight, justifyContent: "center", alignItems: "center" }}>
          <Text style={{ color: "#888" }}>No data available</Text>
        </View>
      );
    }

    const dataPoints = chartData.dates.length;
    const xStep = plotWidth / Math.max(dataPoints - 1, 1);

    const dailyYPositions = chartData.dailyEarnings.map((value) => {
      const normalized = Math.max(0, Math.min(1, value / chartData.maxDaily));
      const y = paddingTop + plotHeight - normalized * plotHeight;
      return isFinite(y) ? y : paddingTop + plotHeight;
    });

    const cumulativeYPositions = chartData.cumulativeEarnings.map((value) => {
      const y = paddingTop + linearScale(value, chartData.maxCumulative, plotHeight);
      return isFinite(y) ? y : paddingTop + plotHeight;
    });

    const xPositions = chartData.dates.map((_, index) => paddingLeft + index * xStep);

    // Generate left Y-axis ticks - Limited to 4 ticks
    const leftTickCount = 4;
    const leftTickValues = [];
    for (let i = 0; i <= leftTickCount; i++) {
      leftTickValues.push((chartData.maxDaily / leftTickCount) * i);
    }

    // Generate right Y-axis ticks - Limited to 4 ticks
    const rightTickCount = 4;
    const rightTickValues = [];
    for (let i = 0; i <= rightTickCount; i++) {
      rightTickValues.push((chartData.maxCumulative / rightTickCount) * i);
    }

    const buildPath = (positions) => {
      return positions
        .map((y, index) => {
          const x = xPositions[index];
          const safeX = isFinite(x) ? x : 0;
          const safeY = isFinite(y) ? y : paddingTop + plotHeight;
          return index === 0 ? `M ${safeX} ${safeY}` : `L ${safeX} ${safeY}`;
        })
        .join(" ");
    };

    const dailyPath = buildPath(dailyYPositions);
    const cumulativePath = buildPath(cumulativeYPositions);

    return (
      <View style={{ width: chartWidth, height: chartHeight, marginVertical: 8 }}>
        {/* Legend */}
        <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", marginBottom: 8, gap: 20 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ width: 12, height: 3, backgroundColor: "#B71C1C", marginRight: 6 }} />
            <Text style={{ fontSize: 12, color: "#666", ...accountUiFontStyle }}>Daily Net Earnings</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ width: 12, height: 3, backgroundColor: "#000", marginRight: 6 }} />
            <Text style={{ fontSize: 12, color: "#666", ...accountUiFontStyle }}>Cumulative Net Earnings</Text>
          </View>
        </View>
        <Svg width={chartWidth} height={chartHeight}>
          {/* Grid lines */}
          {leftTickValues.map((tick, index) => {
            const y = paddingTop + plotHeight - (tick / chartData.maxDaily) * plotHeight;
            return <Line key={`grid-${index}`} x1={paddingLeft} y1={y} x2={paddingLeft + plotWidth} y2={y} stroke='#ddd' strokeWidth='1' />;
          })}

          {/* Left Y-axis */}
          <Line x1={paddingLeft} y1={paddingTop} x2={paddingLeft} y2={paddingTop + plotHeight} stroke='#666' strokeWidth='2' />
          {leftTickValues.map((tick, index) => {
            const y = paddingTop + plotHeight - (tick / chartData.maxDaily) * plotHeight;
            return (
              <G key={`left-tick-${index}`}>
                <Line x1={paddingLeft} y1={y} x2={paddingLeft - 5} y2={y} stroke='#666' strokeWidth='1' />
                <SvgText x={paddingLeft - 8} y={y + 4} fontSize='10' fill='#666' textAnchor='end' {...accountChartSvgFontProps}>
                  {formatYLabel(tick)}
                </SvgText>
              </G>
            );
          })}

          {/* Right Y-axis */}
          <Line x1={paddingLeft + plotWidth} y1={paddingTop} x2={paddingLeft + plotWidth} y2={paddingTop + plotHeight} stroke='#666' strokeWidth='2' />
          {rightTickValues.map((tick, index) => {
            const y = paddingTop + linearScale(tick, chartData.maxCumulative, plotHeight);
            return (
              <G key={`right-tick-${index}`}>
                <Line x1={paddingLeft + plotWidth} y1={y} x2={paddingLeft + plotWidth + 5} y2={y} stroke='#666' strokeWidth='1' />
                <SvgText x={paddingLeft + plotWidth + 8} y={y + 4} fontSize='10' fill='#666' textAnchor='start' {...accountChartSvgFontProps}>
                  {formatYLabel(tick)}
                </SvgText>
              </G>
            );
          })}

          {/* X-axis */}
          <Line x1={paddingLeft} y1={paddingTop + plotHeight} x2={paddingLeft + plotWidth} y2={paddingTop + plotHeight} stroke='#666' strokeWidth='2' />

          {/* X-axis labels (web: per point; mobile: calendar ticks by time) */}
          {Platform.OS === "web"
            ? chartData.dates.map((date, index) => {
                const x = xPositions[index];
                return (
                  <SvgText key={`x-label-${index}`} x={x} y={paddingTop + plotHeight + 15} fontSize='10' fill='#666' textAnchor='middle' {...accountChartSvgFontProps}>
                    {formatDateLabel(date)}
                  </SvgText>
                );
              })
            : buildMobileEarningsXAxisTicksByTime(chartData.dates, xPositions, paddingLeft, paddingLeft + plotWidth).map((tick) => (
                <SvgText key={tick.key} x={tick.x} y={paddingTop + plotHeight + 15} fontSize='10' fill='#666' textAnchor='middle' {...accountChartSvgFontProps}>
                  {tick.label}
                </SvgText>
              ))}

          {/* X-axis title label */}
          <SvgText x={paddingLeft + plotWidth / 2} y={paddingTop + plotHeight + 35} fontSize='12' fill='#333' fontWeight='600' textAnchor='middle' {...accountChartSvgFontProps}>
            Date
          </SvgText>

          {/* Daily earnings line */}
          <Path d={dailyPath} stroke='#B71C1C' strokeWidth='3' fill='none' />
          {dailyYPositions.map((y, index) => (
            <Circle key={`daily-dot-${index}`} cx={xPositions[index]} cy={y} r='4' fill='#B71C1C' />
          ))}

          {/* Cumulative earnings line */}
          <Path d={cumulativePath} stroke='black' strokeWidth='3' fill='none' />
          {cumulativeYPositions.map((y, index) => (
            <Circle key={`cumulative-dot-${index}`} cx={xPositions[index]} cy={y} r='4' fill='black' />
          ))}
        </Svg>
      </View>
    );
  };

  const personalPendingBountyTotal = useMemo(() => {
    if (personalEarnings?.bounty_pending != null) return parsePrice(personalEarnings.bounty_pending);
    return null;
  }, [personalEarnings]);

  const personalUseableBountyTotal = useMemo(() => {
    if (personalEarnings?.bounty_useable != null) return parsePrice(personalEarnings.bounty_useable);
    return null;
  }, [personalEarnings]);

  const businessNetEarningsTotal = businessTransactionData.reduce((s, t) => {
    if (t.proceeds_status && t.proceeds_status !== "useable") return s;
    return s + parseFloat(t.net_earning || 0);
  }, 0);
  const productInventorySummary = useMemo(() => buildProductInventoryRows(businessServices), [businessServices]);
  const returnDetailBountyRows = useMemo(
    () => resolveAccountBountyRowsForReturn(returnDetailModal.isSellerView, selectedAccount, bountyData, businessBountyData),
    [returnDetailModal.isSellerView, selectedAccount, bountyData, businessBountyData],
  );
  const sellerOrderBountyRows = useMemo(() => resolveAccountBountyRowsForReturn(true, selectedAccount, bountyData, businessBountyData), [selectedAccount, bountyData, businessBountyData]);
  const returnDetailRestockCandidates = useMemo(() => {
    if (!returnDetailModal.visible || returnDetailModal.isSellerView === false || !returnDetailModal.orderDetail) return [];
    const returnScope = {
      trrUid: returnDetailModal.trrUid || null,
      trrUids: returnDetailModal.trrUids || [],
      returnTxnUid: returnDetailModal.returnTxnUid || null,
      sourceReturnRow: returnDetailModal.sourceReturnRow || null,
      lineScope: resolveReturnListRowProductScope(returnDetailModal.sourceReturnRow || null),
    };
    const restockTxnUid = String(returnDetailModal.orderDetail?.sale?.transaction_uid || returnDetailModal.orderUid || "").trim();
    const restockBountyPool = resolveReturnDetailBountyPool(returnDetailModal.orderDetail?.sale, returnDetailBountyRows, restockTxnUid, {
      bountyPaidFallback: returnDetailModal.bountyPaidFallback,
      sourceReturnRow: returnDetailModal.sourceReturnRow || null,
    });
    const returnItems = buildReturnDetailDisplayItems(returnDetailModal.orderDetail, returnDetailBountyRows, returnScope, restockBountyPool, {
      isSellerView: returnDetailModal.isSellerView,
    });
    const splitInfo = analyzeReturnDetailSplit(returnItems);
    return buildReturnRestockCandidates(
      returnItems,
      { businessServices, expertiseCatalog },
      {
        receivedKeys: returnReceivedItemKeys,
        isPreShipCancel: splitInfo.cancelOnly,
      },
    );
  }, [
    returnDetailModal.visible,
    returnDetailModal.isSellerView,
    returnDetailModal.orderDetail,
    returnDetailModal.trrUid,
    returnDetailModal.trrUids,
    returnDetailModal.returnTxnUid,
    returnDetailModal.sourceReturnRow,
    businessServices,
    expertiseCatalog,
    returnDetailModal.bountyPaidFallback,
    returnDetailBountyRows,
    returnReceivedItemKeys,
  ]);
  useEffect(() => {
    if (!returnDetailRestockCandidates.length) return;
    setReturnRestockQtyByKey((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const candidate of returnDetailRestockCandidates) {
        if (next[candidate.key] == null) {
          next[candidate.key] = candidate.maxQty;
          changed = true;
        } else if (next[candidate.key] > candidate.maxQty) {
          next[candidate.key] = candidate.maxQty;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [returnDetailRestockCandidates]);
  const businessOrdersSummary = useMemo(
    () => buildBusinessOrdersListFromSellerTransactions(businessSellerTransactionList, sellerOrderBountyRows),
    [businessSellerTransactionList, sellerOrderBountyRows],
  );
  const personalPurchasesDisplayList = useMemo(() => buildPersonalPurchasesListWithReturns(transactionData, bountyData?.data || []), [transactionData, bountyData]);
  const giftCardsByCode = useMemo(() => {
    const map = new Map();
    for (const card of myGiftCards || []) {
      const code = String(card?.ti_gift_card_code || "")
        .trim()
        .toLowerCase();
      if (code) map.set(code, card);
    }
    return map;
  }, [myGiftCards]);

  // Prefetch gift cards so Purchases remaining balances can resolve by code after redemptions.
  useEffect(() => {
    if (selectedAccount !== "personal") return;
    let cancelled = false;
    (async () => {
      try {
        setMyGiftCardsLoading(true);
        setMyGiftCardsError(null);
        const profileId = userUID || (await AsyncStorage.getItem("profile_uid"));
        const cards = await fetchGiftCardsForProfile(profileId, { activeOnly: false });
        if (!cancelled) setMyGiftCards(cards);
      } catch (e) {
        if (!cancelled) {
          console.warn("Gift cards prefetch failed:", e);
          setMyGiftCardsError(e?.message || "Failed to load gift cards");
        }
      } finally {
        if (!cancelled) setMyGiftCardsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedAccount, userUID]);

  /** Debug Mode Yes (Settings): show Transaction ID, Type, Purchased Item. Narrow web (<700px) uses the same compact layout as mobile without those debug columns. Purchased Item also shows on web when width > 600 regardless of Debug Mode (unless compact dev flag hides it). */
  const purchasesShowDebugColumns = SHOW_NETWORK_DEBUG_UI !== 0 && settingsDebugModeEnabled;
  const narrowWebPurchasesLayout = Platform.OS === "web" && windowWidth < 700;
  const effectivePurchasesShowDebugColumns = purchasesShowDebugColumns && !narrowWebPurchasesLayout;
  const compactPurchasesLayout = ACCOUNT_TRANSACTION_HISTORY_COMPACT_COLUMNS === 1;
  /** Purchases: Transaction ID; Bounty Results: ID — same visibility (debug + wide web, not compact dev flag). */
  const showPurchasesTxnIdColumn = effectivePurchasesShowDebugColumns && !compactPurchasesLayout;
  const showPurchasesTypeColumn = effectivePurchasesShowDebugColumns;
  const showWebWidePurchasedItemColumn = Platform.OS === "web" && windowWidth > 600;
  const showPurchasesPurchasedItemColumn = !compactPurchasesLayout && (effectivePurchasesShowDebugColumns || showWebWidePurchasedItemColumn);
  /** Purchases always show item column so receipt opens from the purchased item, not the seller. */
  const showPurchasesItemColumn = true;
  /** Native phones: stacked cards instead of the wide multi-column table (web keeps the table). */
  const usePurchasesCardLayout = Platform.OS !== "web";

  if (isLoading) {
    return (
      <View style={[styles.container, { backgroundColor: darkMode ? "#1a1a1a" : getScreenTheme("account").pageBg }, darkMode && styles.darkContainer]}>
        <SmartLinksBrandHeader
          screen='account'
          pageTitle='Account'
          onSearchPress={() => navigation.navigate("Search")}
          onNotificationsPress={() => navigation.navigate("Connect")}
          onSettingsPress={() => navigation.navigate("Settings")}
          notificationCount={hasUnread ? unreadMessageCount || 1 : 0}
        />
        <View style={[styles.centeredContainer, { flex: 1 }]}>
          <ActivityIndicator size='large' color={getScreenTheme("account").accent} />
          <Text style={{ marginTop: 10 }}>Loading account data...</Text>
        </View>
        <BottomNavBar navigation={navigation} />
      </View>
    );
  }

  const receiptIsReturnReceipt = !receiptLoading && receiptData.length > 0 && isReturnReceipt(receiptData);
  const receiptPurchaseType = (receiptTransaction?.purchase_type || "").toLowerCase();
  const isOfferingReceipt = receiptPurchaseType === "expertise" || receiptPurchaseType === "offering";

  return (
    <View style={[styles.container, { backgroundColor: darkMode ? "#1a1a1a" : getScreenTheme("account").pageBg }, darkMode && styles.darkContainer]}>
      <SmartLinksBrandHeader
        screen='account'
        pageTitle='Account'
        onTitlePress={() => setShowFeedbackPopup(true)}
        onSearchPress={() => navigation.navigate("Search")}
        onNotificationsPress={() => navigation.navigate("Connect")}
        onSettingsPress={() => navigation.navigate("Settings")}
        notificationCount={hasUnread ? unreadMessageCount || 1 : 0}
      />

      {/* Main content */}
      <ScrollView style={styles.contentContainer} contentContainerStyle={styles.scrollContentContainer} showsVerticalScrollIndicator={true}>
        {/* MiniCard - shows personal or business depending on selection */}
        {selectedAccount === "personal"
          ? personalProfileData && (
              <TouchableOpacity activeOpacity={0.7} onPress={handleAccountMiniCardPress}>
                <View style={{ marginBottom: 16 }}>
                  <MicroCard user={personalProfileData} showRelationship={false} showSocialLinks={false} showOnline />
                </View>
              </TouchableOpacity>
            )
          : selectedBusinessFullData && (
              <TouchableOpacity activeOpacity={0.7} onPress={handleAccountMiniCardPress}>
                <View style={{ marginBottom: 16 }}>
                  <MicroCard business={selectedBusinessFullData} showRelationship={false} showSocialLinks={false} />
                </View>
              </TouchableOpacity>
            )}
        {/* Select Profile Dropdown Row */}
        <View style={styles.selectProfileRow}>
          <Text style={styles.selectProfileLabel}>Select Profile</Text>
          <TouchableOpacity style={styles.selectProfileDropdown} onPress={() => setShowAccountDropdown(!showAccountDropdown)} activeOpacity={0.7}>
            <Text style={styles.selectProfileDropdownText}>
              {selectedAccount === "personal" ? "Personal" : businesses.find((b) => resolveBusinessUid(b) === selectedAccount)?.business_name || "Business"}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Dropdown Menu */}
        {showAccountDropdown && (
          <View style={styles.selectProfileMenu}>
            <TouchableOpacity style={styles.dropdownItem} onPress={() => handleProfileSelection("personal")}>
              <Text style={[styles.dropdownItemText, selectedAccount === "personal" && styles.dropdownItemTextActive]}>Personal</Text>
            </TouchableOpacity>
            {businesses.map((business, index) => {
              const businessId = resolveBusinessUid(business);
              const businessName = business.business_name || business.profile_business_name || `Business ${index + 1}`;
              return (
                <TouchableOpacity key={businessId || index} style={styles.dropdownItem} onPress={() => handleProfileSelection(businessId)}>
                  <Text style={[styles.dropdownItemText, selectedAccount === businessId && styles.dropdownItemTextActive]}>{businessName}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {selectedAccount === "personal" ? (
          <>
            {/* Sales (profile offerings / seller activity) */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowExpertise(!showExpertise)}>
                <Text style={styles.sectionHeaderText}>SALES</Text>
                <Ionicons name={showExpertise ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showExpertise && (
                <>
                  {expertiseLoading ? (
                    <Text style={styles.loadingText}>Loading sales data...</Text>
                  ) : expertiseData.length > 0 ? (
                    <View style={styles.tableContainer}>
                      <View style={styles.transactionHeaderRow}>
                        <Text style={[styles.transactionHeaderBusiness, { flex: 1.5 }]}>Item</Text>
                        <Text style={[styles.transactionHeaderDate, { flex: 0.9 }]}>Cost</Text>
                        <Text style={[styles.transactionHeaderDate, { flex: 0.7 }]}>Unit</Text>
                        <Text style={[styles.transactionHeaderDate, { flex: 0.7 }]}>Sold</Text>
                        <Text style={[styles.transactionHeaderDate, { flex: 0.7 }]}>Left</Text>
                        <Text style={[styles.transactionHeaderAmount, { flex: 1, textAlign: "right" }]}>Bounty</Text>
                      </View>
                      {expertiseData.map((item, idx) => {
                        const soldAttention = resolveOfferingSoldQtyAttentionLevel(item.expertiseUid, sellerTxData);
                        return (
                          <View key={item.expertiseUid || idx} style={styles.tableRow}>
                            <TouchableOpacity style={{ flex: 1.5 }} onPress={() => openOfferingListing(item)} activeOpacity={0.7}>
                              <Text style={[styles.tableCell, styles.receiptLink]} numberOfLines={2}>
                                {item.name}
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.salesTableDataPressable} onPress={() => openOfferingSalesHistory(item)} activeOpacity={0.7}>
                              <Text style={[styles.tableCell, { flex: 0.9, color: "#777", marginLeft: 30 }]}>${item.cost}</Text>
                              <Text style={[styles.tableCell, { flex: 0.7, color: "#777", marginLeft: 12 }]}>{item.unit}</Text>
                              <Text
                                style={[
                                  styles.tableCell,
                                  {
                                    flex: 0.7,
                                    marginLeft: 12,
                                    color: soldAttention === "red" ? "#B71C1C" : soldAttention === "orange" ? "#E65100" : soldAttention === "purple" ? "#7B1FA2" : "#777",
                                    fontWeight: soldAttention ? "600" : "400",
                                  },
                                ]}
                              >
                                {item.soldQty}
                              </Text>
                              <Text style={[styles.tableCell, { flex: 0.7, color: item.remainingLabel === "NA" ? "#B71C1C" : item.remaining === 0 ? "#c00" : "#777", marginLeft: 12 }]}>
                                {item.remainingLabel ?? (item.remaining === null ? "NA" : item.remaining)}
                              </Text>
                              <Text style={[styles.tableCell, { flex: 1, color: "#777", textAlign: "right", marginRight: 15 }]}>${item.bounty}</Text>
                            </TouchableOpacity>
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No sales data available.</Text>
                  )}
                </>
              )}
            </View>

            {/* My Gift Cards */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity
                style={styles.sectionHeader}
                onPress={() => {
                  const next = !showMyGiftCards;
                  setShowMyGiftCards(next);
                  if (next && !myGiftCardsLoading) {
                    (async () => {
                      try {
                        setMyGiftCardsLoading(true);
                        setMyGiftCardsError(null);
                        const profileId = userUID || (await AsyncStorage.getItem("profile_uid"));
                        const cards = await fetchGiftCardsForProfile(profileId, { activeOnly: false });
                        setMyGiftCards(cards);
                      } catch (e) {
                        console.warn("My Gift Cards load failed:", e);
                        setMyGiftCardsError(e?.message || "Failed to load gift cards");
                        setMyGiftCards([]);
                      } finally {
                        setMyGiftCardsLoading(false);
                      }
                    })();
                  }
                }}
              >
                <Text style={styles.sectionHeaderText}>MY GIFT CARDS</Text>
                <Ionicons name={showMyGiftCards ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showMyGiftCards ? (
                myGiftCardsLoading ? (
                  <Text style={styles.loadingText}>Loading gift cards...</Text>
                ) : myGiftCardsError ? (
                  <Text style={styles.noDataText}>{myGiftCardsError}</Text>
                ) : myGiftCards.length > 0 ? (
                  <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
                    {myGiftCards.map((card) => {
                      const code = String(card.ti_gift_card_code || "").trim();
                      const remaining = Number(card.remaining_balance) || 0;
                      const initial = Number(card.initial_balance);
                      const eligibility = resolveGiftCardCheckoutEligibility(card);
                      return (
                        <View
                          key={card.ti_uid || code}
                          style={{
                            borderWidth: 1,
                            borderColor: darkMode ? "#444" : "#e0e0e0",
                            borderRadius: 10,
                            padding: 12,
                            marginBottom: 8,
                            backgroundColor: darkMode ? "#222" : "#fff",
                            opacity: eligibility.verified ? 1 : 0.7,
                          }}
                        >
                          <Text style={{ fontSize: 14, fontWeight: "700", color: darkMode ? "#81C784" : "#2E7D32" }} selectable>
                            {code || "—"}
                          </Text>
                          <Text style={{ fontSize: 13, color: darkMode ? "#ddd" : "#333", marginTop: 4 }}>
                            {card.item_name || "Gift Card"}
                            {card.business_name ? ` · ${card.business_name}` : ""}
                          </Text>
                          <Text style={{ fontSize: 12, color: darkMode ? "#bbb" : "#555", marginTop: 4 }}>
                            Remaining ${remaining.toFixed(2)}
                            {Number.isFinite(initial) ? ` · Original $${initial.toFixed(2)}` : ""}
                            {card.status ? ` · ${String(card.status)}` : ""}
                          </Text>
                          <Text style={{ fontSize: 12, fontWeight: "600", color: darkMode ? "#aaa" : "#666", marginTop: 4 }}>
                            {eligibility.shippedLabel} · {eligibility.verifiedLabel}
                            {!eligibility.verified ? " — verify receipt before use" : ""}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <Text style={styles.noDataText}>No gift cards yet.</Text>
                )
              ) : null}
            </View>

            {/* Purchases */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowTransactionHistory(!showTransactionHistory)}>
                <Text style={styles.sectionHeaderText}>PURCHASES</Text>
                <Ionicons name={showTransactionHistory ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showTransactionHistory && (
                <>
                  {transactionLoading ? (
                    <Text style={styles.loadingText}>Loading transaction data...</Text>
                  ) : personalPurchasesDisplayList.length > 0 ? (
                    <View style={styles.transactionsContainer}>
                      {/* Table header — web only; native uses stacked cards below */}
                      {!usePurchasesCardLayout ? (
                        <View style={styles.transactionHeaderRow}>
                          <Text style={styles.transactionHeaderDate}>Date</Text>
                          {showPurchasesTxnIdColumn ? <Text style={styles.transactionHeaderId}>Transaction ID</Text> : null}
                          {showPurchasesTypeColumn ? <Text style={styles.transactionHeaderPurchaseType}>Type</Text> : null}
                          <Text style={styles.transactionHeaderBusiness}>Seller</Text>
                          {showPurchasesItemColumn ? <Text style={styles.transactionHeaderPurchasedItem}>Purchased Item</Text> : null}
                          {ACCOUNT_TRANSACTION_HISTORY_COMPACT_COLUMNS !== 1 && <Text style={styles.transactionHeaderQty}>Qty</Text>}
                          <Text style={styles.transactionHeaderDelivered}>Delivered</Text>
                          <Text style={styles.transactionHeaderReceived}>Received</Text>
                          <Text style={styles.transactionHeaderAmount}>Amount</Text>
                        </View>
                      ) : null}
                      {personalPurchasesDisplayList.map((transaction, i) => {
                        const isReturnRow = isReturnListRow(transaction);
                        const orderUid = resolveListRowOrderUid(transaction);
                        const compactTx = compactPurchasesLayout;
                        const sellerId = resolvePurchaseSellerId(transaction);
                        const rowDisplay = transaction.display && typeof transaction.display === "object" ? transaction.display : null;
                        const v3Money = resolveAccountScreenRowMoney(transaction);
                        const displayAmount = rowDisplay?.amount_label || (v3Money.totalKnown ? formatSignedOrderMoney(v3Money.total) : ACCOUNT_SCREEN_DISPLAY_NA);
                        const rowIdentity = resolveTrrUid(transaction) || transaction.transaction_uid || transaction.ti_uid || "purchase";
                        const rowKey = `${rowIdentity}-${isReturnRow ? "return" : "sale"}-${i}`;
                        const sellerName = transaction.business_name || transaction.transaction_business_name || "N/A";
                        const itemLabel = formatPurchasedItemDisplay(transaction.purchased_item) || (isReturnRow ? "View return" : "View receipt");
                        const purchaseGiftCardCodeLabel = isReturnRow ? null : formatGiftCardCodeLabel(transaction);
                        const purchaseGiftCardBalanceLabel = isReturnRow ? null : formatGiftCardBalanceLabel(transaction, giftCardsByCode);
                        const qtyLabel = resolveAccountScreenDisplayField(transaction, "qty_label");
                        const typeLabel = resolveAccountScreenDisplayField(transaction, "type_label");
                        const openPurchaseRowDetail = () => {
                          if (orderUid === "—") return;
                          if (isReturnRow) {
                            openReturnDetails({
                              orderUid,
                              listTransactionUid: String(transaction.original_transaction_uid || orderUid).trim(),
                              trrUid: resolveTrrUid(transaction) || undefined,
                              trrUids: normalizeTrrUidList(transaction),
                              bountyPaid: transaction.bounty?.bounty_to_reclaim ?? transaction.bounty_paid ?? 0,
                              rawRow: transaction,
                            });
                            return;
                          }
                          openOrderDetail({ orderUid, rawRow: transaction }, { isSellerView: false });
                        };

                        const deliveredLabel = resolveAccountScreenDisplayField(transaction, "delivered_label");
                        const receivedLabel = resolveAccountScreenDisplayField(transaction, "received_label");
                        const deliveredBadge = getProductSaleStatusBadgeStyle("delivered", deliveredLabel);
                        const canVerifyReceipt = buyerPurchaseNeedsReceiptVerification(transaction, receivedLabel, deliveredLabel);
                        const receivedDisplayLabel = canVerifyReceipt ? "Verify" : receivedLabel;
                        const receivedBadge = getProductSaleStatusBadgeStyle("received", canVerifyReceipt ? "verify" : receivedLabel);
                        const openVerifyReceipt = () => openDeliveryVerification(transaction);

                        const renderBadge = (label, badgeStyle) => (
                          <View style={[styles.purchaseStatusBadge, badgeStyle.badge]}>
                            <Text style={[styles.purchaseStatusBadgeText, badgeStyle.text]} numberOfLines={1}>
                              {label}
                            </Text>
                          </View>
                        );

                        const deliveredNode = isReturnRow ? (
                          <TouchableOpacity onPress={openPurchaseRowDetail} activeOpacity={0.7}>
                            {renderBadge(deliveredLabel, deliveredBadge)}
                          </TouchableOpacity>
                        ) : canVerifyReceipt ? (
                          <TouchableOpacity onPress={openVerifyReceipt} activeOpacity={0.7}>
                            {renderBadge(deliveredLabel, deliveredBadge)}
                          </TouchableOpacity>
                        ) : (
                          renderBadge(deliveredLabel, deliveredBadge)
                        );

                        const receivedNode = canVerifyReceipt ? (
                          <TouchableOpacity onPress={openVerifyReceipt} activeOpacity={0.7}>
                            {renderBadge(receivedDisplayLabel, receivedBadge)}
                          </TouchableOpacity>
                        ) : isReturnRow ? (
                          <TouchableOpacity onPress={openPurchaseRowDetail} activeOpacity={0.7}>
                            {renderBadge(receivedLabel, receivedBadge)}
                          </TouchableOpacity>
                        ) : (
                          renderBadge(receivedLabel, receivedBadge)
                        );

                        const itemNode = isReturnRow ? (
                          <TouchableOpacity onPress={openPurchaseRowDetail} activeOpacity={0.7}>
                            <Text style={[usePurchasesCardLayout ? styles.purchaseMobileItem : styles.transactionPurchasedItem, styles.receiptLink]} numberOfLines={usePurchasesCardLayout ? 3 : 4}>
                              {itemLabel}
                            </Text>
                          </TouchableOpacity>
                        ) : (
                          <TouchableOpacity onPress={() => fetchReceipt(transaction)} activeOpacity={0.7}>
                            <View>
                              <Text style={[usePurchasesCardLayout ? styles.purchaseMobileItem : styles.transactionPurchasedItem, styles.receiptLink]} numberOfLines={usePurchasesCardLayout ? 3 : 4}>
                                {itemLabel}
                              </Text>
                              {purchaseGiftCardCodeLabel ? (
                                <Text
                                  style={{
                                    fontSize: usePurchasesCardLayout ? 11 : 10,
                                    color: darkMode ? "#81C784" : "#2E7D32",
                                    fontWeight: "600",
                                    marginTop: 2,
                                    lineHeight: 14,
                                  }}
                                  numberOfLines={2}
                                >
                                  {purchaseGiftCardCodeLabel}
                                </Text>
                              ) : null}
                              {purchaseGiftCardBalanceLabel ? (
                                <Text
                                  style={{
                                    fontSize: usePurchasesCardLayout ? 11 : 10,
                                    color: darkMode ? "#81C784" : "#2E7D32",
                                    fontWeight: "600",
                                    marginTop: 2,
                                    lineHeight: 14,
                                  }}
                                  numberOfLines={2}
                                >
                                  {purchaseGiftCardBalanceLabel}
                                </Text>
                              ) : null}
                            </View>
                          </TouchableOpacity>
                        );

                        if (usePurchasesCardLayout) {
                          return (
                            <View key={rowKey} style={styles.purchaseMobileCard}>
                              <View style={styles.purchaseMobileCardTop}>
                                <Text style={styles.purchaseMobileMeta} numberOfLines={1}>
                                  {formatTransactionDate(transaction)}
                                  {!compactTx && qtyLabel ? ` · Qty ${qtyLabel}` : ""}
                                  {showPurchasesTypeColumn && typeLabel ? ` · ${typeLabel}` : ""}
                                </Text>
                                <TouchableOpacity onPress={openPurchaseRowDetail} activeOpacity={0.7} disabled={orderUid === "—"}>
                                  <Text style={[styles.purchaseMobileAmount, isReturnRow && { color: "#B71C1C" }, orderUid !== "—" && styles.receiptLink]}>{displayAmount}</Text>
                                </TouchableOpacity>
                              </View>
                              {showPurchasesItemColumn ? <View style={styles.purchaseMobileItemWrap}>{itemNode}</View> : null}
                              <TouchableOpacity onPress={() => navigateToPurchaseSeller(navigation, transaction)} activeOpacity={0.7} disabled={!sellerId} style={styles.purchaseMobileSellerWrap}>
                                <Text style={styles.purchaseMobileSellerLabel}>Seller</Text>
                                <Text style={[styles.purchaseMobileSeller, sellerId ? styles.receiptLink : null]} numberOfLines={2}>
                                  {sellerName}
                                </Text>
                              </TouchableOpacity>
                              {showPurchasesTxnIdColumn ? (
                                <TouchableOpacity onPress={openPurchaseRowDetail} activeOpacity={0.7} disabled={orderUid === "—"} style={styles.purchaseMobileIdWrap}>
                                  <Text style={styles.purchaseMobileSellerLabel}>Order</Text>
                                  <Text style={[styles.purchaseMobileSeller, orderUid !== "—" && styles.receiptLink]} numberOfLines={1}>
                                    {orderUid !== "—" ? orderUid : transaction.transaction_uid || "N/A"}
                                  </Text>
                                </TouchableOpacity>
                              ) : null}
                              <View style={styles.purchaseMobileStatusRow}>
                                <View style={styles.purchaseMobileStatusGroup}>
                                  <Text style={styles.purchaseMobileStatusLabel}>Delivered</Text>
                                  {deliveredNode}
                                </View>
                                <View style={styles.purchaseMobileStatusGroup}>
                                  <Text style={styles.purchaseMobileStatusLabel}>Received</Text>
                                  {receivedNode}
                                </View>
                              </View>
                            </View>
                          );
                        }

                        return (
                          <View key={rowKey} style={styles.transactionRow}>
                            <Text style={styles.transactionDate}>{formatTransactionDate(transaction)}</Text>
                            {showPurchasesTxnIdColumn ? (
                              <TouchableOpacity onPress={openPurchaseRowDetail} activeOpacity={0.7} disabled={orderUid === "—"}>
                                {/* Always show parent sale 500-… — pending Cancel/Return rows put trr_uid (540-…) in transaction_uid */}
                                <Text style={[styles.transactionId, orderUid !== "—" && styles.receiptLink]}>{orderUid !== "—" ? orderUid : transaction.transaction_uid || "N/A"}</Text>
                              </TouchableOpacity>
                            ) : null}
                            {showPurchasesTypeColumn ? <Text style={styles.transactionPurchaseType}>{typeLabel}</Text> : null}
                            <View style={{ flex: 1, paddingHorizontal: 4, justifyContent: "center", minWidth: 0 }}>
                              <TouchableOpacity onPress={() => navigateToPurchaseSeller(navigation, transaction)} activeOpacity={0.7} disabled={!sellerId}>
                                <Text style={[styles.transactionBusiness, sellerId ? styles.receiptLink : null]} numberOfLines={4}>
                                  {sellerName}
                                </Text>
                              </TouchableOpacity>
                            </View>
                            {showPurchasesItemColumn ? <View style={styles.transactionPurchasedItemCell}>{itemNode}</View> : null}
                            {!compactTx && <Text style={[styles.transactionQty, isReturnRow && { color: "#B71C1C" }]}>{qtyLabel}</Text>}
                            <View style={styles.transactionDeliveredCell}>{deliveredNode}</View>
                            <View style={styles.transactionReceivedCell}>{receivedNode}</View>
                            <TouchableOpacity onPress={openPurchaseRowDetail} activeOpacity={0.7} disabled={orderUid === "—"}>
                              <Text style={[styles.transactionAmount, isReturnRow && { color: "#B71C1C" }, orderUid !== "—" && styles.receiptLink]}>{displayAmount}</Text>
                            </TouchableOpacity>
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <View>
                      <Text style={styles.noDataText}>No transaction data available.</Text>
                      <Text style={styles.noDataText}>Transaction data length: {transactionData.length}</Text>
                      <Text style={styles.noDataText}>Transaction loading: {transactionLoading.toString()}</Text>
                    </View>
                  )}
                </>
              )}
            </View>

            {/* Bounties (earnings chart) */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowNetEarning(!showNetEarning)}>
                <Text style={styles.sectionHeaderText}>EARNINGS</Text>
                <Ionicons name={showNetEarning ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showNetEarning && (
                <>
                  {bountyLoading ? (
                    <Text style={styles.loadingText}>Loading earnings...</Text>
                  ) : bountyData?.error ? (
                    <Text style={styles.errorText}>Unable to load earnings.</Text>
                  ) : (
                    <View style={styles.balanceSectionBody}>
                      <View style={styles.balanceContainer}>
                        <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Total bounties earned</Text>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#fff" : "#000" }]}>
                          {personalEarnings?.bounty_total_earned != null ? `$${Number(personalEarnings.bounty_total_earned).toFixed(2)}` : ACCOUNT_SCREEN_DISPLAY_NA}
                        </Text>
                      </View>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Useable</Text>
                          <Text style={[styles.walletBalanceHint, darkMode && { color: "#aaa" }]}>Ready to use on purchases</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#81c784" : "#2e7d32" }]}>
                          {personalUseableBountyTotal != null ? `$${personalUseableBountyTotal.toFixed(2)}` : ACCOUNT_SCREEN_DISPLAY_NA}
                        </Text>
                      </View>
                      {personalPendingBountyTotal != null && personalPendingBountyTotal > 0 ? (
                        <View style={styles.walletBalanceRow}>
                          <View style={styles.walletBalanceLabelCol}>
                            <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Pending</Text>
                            <Text style={[styles.walletBalanceHint, darkMode && { color: "#aaa" }]}>Earned but not yet available — waiting for delivery confirmation or return window</Text>
                          </View>
                          <Text style={[styles.balanceAmount, { color: darkMode ? "#ffb74d" : "#e65100" }]}>${personalPendingBountyTotal.toFixed(2)}</Text>
                        </View>
                      ) : personalPendingBountyTotal == null ? (
                        <View style={styles.walletBalanceRow}>
                          <View style={styles.walletBalanceLabelCol}>
                            <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Pending</Text>
                            <Text style={[styles.walletBalanceHint, darkMode && { color: "#aaa" }]}>Earned but not yet available — waiting for delivery confirmation or return window</Text>
                          </View>
                          <Text style={[styles.balanceAmount, { color: darkMode ? "#ffb74d" : "#e65100" }]}>{ACCOUNT_SCREEN_DISPLAY_NA}</Text>
                        </View>
                      ) : null}
                    </View>
                  )}
                  <NetEarningChart />
                </>
              )}
            </View>

            {/* Wallet */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowWallet(!showWallet)}>
                <Text style={styles.sectionHeaderText}>WALLET</Text>
                <Ionicons name={showWallet ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showWallet && (
                <>
                  {bountyLoading ? (
                    <Text style={styles.loadingText}>Loading wallet...</Text>
                  ) : bountyData?.error ? (
                    <Text style={styles.errorText}>Unable to load wallet.</Text>
                  ) : personalWallet ? (
                    <View style={styles.balanceSectionBody}>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Available to spend</Text>
                          <Text style={[styles.walletBalanceHint, darkMode && { color: "#aaa" }]}>Ready to use on purchases</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#81c784" : "#2e7d32" }]}>{formatWalletUsd(personalWallet.wallet_useable_balance)}</Text>
                      </View>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Pending</Text>
                          <Text style={[styles.walletBalanceHint, darkMode && { color: "#aaa" }]}>Earned but not yet available — waiting for delivery confirmation or return window</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#ffb74d" : "#e65100" }]}>{formatWalletUsd(personalWallet.wallet_pending)}</Text>
                      </View>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Total on hand</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#fff" : "#000" }]}>{formatWalletUsd(personalWallet.wallet_actual_balance)}</Text>
                      </View>
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No wallet data available.</Text>
                  )}
                </>
              )}
            </View>

            {/* Bounty Results */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowBountyResults(!showBountyResults)}>
                <Text style={styles.sectionHeaderText}>BOUNTY RESULTS</Text>
                <Ionicons name={showBountyResults ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showBountyResults && (
                <>
                  {bountyLoading ? (
                    <Text style={styles.loadingText}>Loading bounty data...</Text>
                  ) : bountyData?.error ? (
                    <Text style={styles.errorText}>Error: {bountyData.error}</Text>
                  ) : bountyData?.data ? (
                    <View>
                      {/* Totals */}
                      <View style={styles.bountyTotals}>
                        <Text style={styles.bountyTotalText} numberOfLines={2}>
                          Total Transactions: {bountyData.total_bounties}
                        </Text>
                        <Text style={[styles.bountyTotalText, styles.bountyTotalEarned]} numberOfLines={2}>
                          Total Earned: ${bountyData.total_bounty_earned?.toFixed(2)}
                        </Text>
                      </View>
                      {/* Table — same layout as Transaction History (full-width rows); cards on native */}
                      <View style={styles.transactionsContainer}>
                        {!usePurchasesCardLayout ? (
                          <View style={styles.transactionHeaderRow}>
                            {showPurchasesTxnIdColumn ? <Text style={styles.transactionHeaderId}>ID</Text> : null}
                            <Text style={styles.transactionHeaderDate}>Date</Text>
                            <Text style={styles.transactionHeaderBusiness}>Purchaser</Text>
                            <Text style={styles.transactionHeaderPurchasedItem}>Business</Text>
                            <Text style={styles.transactionHeaderPaid}>Status</Text>
                            <Text style={styles.transactionHeaderTotalBounty}>Total</Text>
                            <Text style={styles.transactionHeaderSharePct}>%</Text>
                            <Text style={styles.transactionHeaderAmount}>Bounty</Text>
                          </View>
                        ) : null}
                        {bountyData.data.map((item, index) => {
                          const itemDisplay = item.display && typeof item.display === "object" ? item.display : null;
                          const proceedsStatus = item.proceeds_status || null;
                          const statusLabel = itemDisplay?.status_label || (proceedsStatus ? bountyProceedsStatusLabel(proceedsStatus) : ACCOUNT_SCREEN_DISPLAY_NA);
                          const bountyDisplay = resolveBountyResultsRowDisplay(item);
                          const totalLabel =
                            bountyDisplay?.lineBounty != null && bountyDisplay.lineBounty > 0 ? `$${bountyDisplay.lineBounty.toFixed(2)}` : itemDisplay?.pool_label || ACCOUNT_SCREEN_DISPLAY_NA;
                          const percentLabel = itemDisplay?.percent_label || formatBountySharePercentLabel(bountyDisplay?.percentage) || ACCOUNT_SCREEN_DISPLAY_NA;
                          const earnedAmount =
                            itemDisplay?.earned_label ||
                            (bountyDisplay?.earned != null && !Number.isNaN(Number(bountyDisplay.earned)) ? `$${Number(bountyDisplay.earned).toFixed(2)}` : ACCOUNT_SCREEN_DISPLAY_NA);
                          const rowKey = item.bounty_line_uid || item.tb_uid || item.ti_transaction_id || index;
                          const dateLabel = itemDisplay?.date_label || formatTransactionDate(item);
                          const businessLabel = item.display_name || item.transaction_business_id || "N/A";
                          const purchaserLabel = item.purchaser_name || item.transaction_profile_id || "N/A";

                          if (usePurchasesCardLayout) {
                            return (
                              <View key={rowKey} style={styles.purchaseMobileCard}>
                                <View style={styles.purchaseMobileCardTop}>
                                  <Text style={styles.purchaseMobileMeta} numberOfLines={1}>
                                    {dateLabel}
                                  </Text>
                                  <Text style={styles.purchaseMobileAmount}>{earnedAmount}</Text>
                                </View>
                                <View style={styles.purchaseMobileItemWrap}>
                                  <Text style={styles.purchaseMobileItem} numberOfLines={3}>
                                    {businessLabel}
                                  </Text>
                                </View>
                                <View style={styles.purchaseMobileSellerWrap}>
                                  <Text style={styles.purchaseMobileSellerLabel}>Purchaser</Text>
                                  <Text style={styles.purchaseMobileSeller} numberOfLines={2}>
                                    {purchaserLabel}
                                  </Text>
                                </View>
                                {showPurchasesTxnIdColumn ? (
                                  <View style={styles.purchaseMobileIdWrap}>
                                    <Text style={styles.purchaseMobileSellerLabel}>ID</Text>
                                    <Text style={styles.purchaseMobileSeller} numberOfLines={1}>
                                      {item.ti_transaction_id || item.ti_uid || "N/A"}
                                    </Text>
                                  </View>
                                ) : null}
                                <View style={styles.purchaseMobileStatusRow}>
                                  <View style={styles.purchaseMobileStatusGroup}>
                                    <Text style={styles.purchaseMobileStatusLabel}>Status</Text>
                                    <Text style={styles.purchaseMobileSeller}>{statusLabel}</Text>
                                  </View>
                                  <View style={styles.purchaseMobileStatusGroup}>
                                    <Text style={styles.purchaseMobileStatusLabel}>Total</Text>
                                    <Text style={styles.purchaseMobileSeller}>{totalLabel}</Text>
                                  </View>
                                  <View style={styles.purchaseMobileStatusGroup}>
                                    <Text style={styles.purchaseMobileStatusLabel}>%</Text>
                                    <Text style={styles.purchaseMobileSeller}>{percentLabel}</Text>
                                  </View>
                                </View>
                              </View>
                            );
                          }

                          return (
                            <View key={rowKey} style={styles.transactionRow}>
                              {showPurchasesTxnIdColumn ? <Text style={styles.transactionId}>{item.ti_transaction_id || item.ti_uid || "N/A"}</Text> : null}
                              <Text style={styles.transactionDate}>{dateLabel}</Text>
                              <Text style={styles.transactionBusiness} numberOfLines={4}>
                                {purchaserLabel}
                              </Text>
                              <Text style={styles.transactionPurchasedItem} numberOfLines={4}>
                                {businessLabel}
                              </Text>
                              <View style={styles.transactionPaidCell}>
                                <Text style={styles.transactionPaidText}>{statusLabel}</Text>
                              </View>
                              <Text style={styles.transactionTotalBounty}>{totalLabel}</Text>
                              <Text style={styles.transactionSharePct}>{percentLabel}</Text>
                              <Text style={styles.transactionAmount}>{earnedAmount}</Text>
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No bounty data available.</Text>
                  )}
                </>
              )}
            </View>

            {/* Wallet Ledger */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowWalletLedger(!showWalletLedger)}>
                <Text style={styles.sectionHeaderText}>WALLET LEDGER</Text>
                <Ionicons name={showWalletLedger ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showWalletLedger && (
                <>
                  {walletLedgerLoading ? (
                    <Text style={styles.loadingText}>Loading wallet ledger...</Text>
                  ) : walletLedgerError ? (
                    <Text style={styles.errorText}>{walletLedgerError}</Text>
                  ) : walletLedgerRows.length > 0 ? (
                    <View>
                      {walletLedgerTotalEntries > walletLedgerRows.length ? (
                        <Text style={styles.bountyTotalText}>
                          Showing {walletLedgerRows.length} of {walletLedgerTotalEntries} entries
                        </Text>
                      ) : null}
                      <View style={styles.transactionsContainer}>
                        <View style={styles.transactionHeaderRow}>
                          <Text style={styles.transactionHeaderDate}>Date</Text>
                          <Text style={styles.transactionHeaderId}>Original ID</Text>
                          <Text style={[styles.transactionHeaderBusiness, { flex: 1 }]}>Type</Text>
                          <Text style={[styles.transactionHeaderPurchasedItem, { flex: 1.2 }]}>Description</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.75 }]}>Pending</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.75 }]}>Useable</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.85 }]}>Total Balance</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.95 }]}>Spendable Balance</Text>
                        </View>
                        {walletLedgerRows.map((entry, index) => {
                          const pendingLabel = resolveWalletLedgerDisplayLabel(entry, "pending_amount_label");
                          const useableLabel = resolveWalletLedgerDisplayLabel(entry, "useable_amount_label");
                          const pendingColor = ledgerDisplayLabelColor(pendingLabel, darkMode);
                          const useableColor = ledgerDisplayLabelColor(useableLabel, darkMode);
                          const ledgerOrderUid = resolveWalletLedgerOrderUid(entry, transactionData, bountyData?.data, sellerTxData, businessSellerTransactionList);
                          const openLedgerEntry = () => {
                            if (!ledgerOrderUid) return;
                            const isSellerLedgerEntry = isWalletLedgerSaleProceedsEntry(entry);
                            const scopedLedgerEntries = isSellerLedgerEntry ? filterWalletLedgerEntriesForOrder(walletLedgerRows, ledgerOrderUid) : [];
                            openOrderDetail(
                              { orderUid: ledgerOrderUid },
                              {
                                isSellerView: isSellerLedgerEntry,
                                walletLedgerEntries: scopedLedgerEntries.length ? scopedLedgerEntries : isSellerLedgerEntry ? [entry] : [],
                                highlightLedgerEntryId: isSellerLedgerEntry ? entry.entry_id || null : null,
                                ledgerEntry: entry,
                              },
                            );
                          };
                          const LedgerRowWrapper = ledgerOrderUid ? TouchableOpacity : View;
                          const ledgerRowProps = ledgerOrderUid ? { onPress: openLedgerEntry, activeOpacity: 0.7 } : {};
                          return (
                            <LedgerRowWrapper key={entry.ledger_entry_uid || entry.entry_id || `ledger-${index}`} style={styles.transactionRow} {...ledgerRowProps}>
                              <Text style={styles.transactionDate}>{entry.display?.date_label || formatLedgerEntryDate(entry)}</Text>
                              <Text style={[styles.transactionId, ledgerOrderUid && styles.receiptLink]} numberOfLines={1}>
                                {resolveWalletLedgerDisplayTxnId(entry)}
                              </Text>
                              <Text style={[styles.transactionBusiness, { flex: 1 }]} numberOfLines={2}>
                                {entry.entry_type_label || entry.entry_type || "—"}
                              </Text>
                              <Text style={[styles.transactionPurchasedItem, { flex: 1.2 }, ledgerOrderUid && styles.receiptLink]} numberOfLines={3}>
                                {entry.description || entry.counterparty_name || "—"}
                              </Text>
                              <Text style={[styles.transactionAmount, { flex: 0.75 }, pendingColor ? { color: pendingColor } : null]}>{pendingLabel}</Text>
                              <Text style={[styles.transactionAmount, { flex: 0.75 }, useableColor ? { color: useableColor } : null]}>{useableLabel}</Text>
                              <Text style={[styles.transactionAmount, { flex: 0.85 }]}>{formatWalletUsd(entry.balance_after)}</Text>
                              <Text style={[styles.transactionAmount, { flex: 0.95 }]}>{formatWalletUsd(entry.useable_balance_after)}</Text>
                            </LedgerRowWrapper>
                          );
                        })}
                      </View>
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No wallet ledger entries.</Text>
                  )}
                </>
              )}
            </View>

            {/* Taxes Owed */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowTaxOwed(!showTaxOwed)}>
                <Text style={styles.sectionHeaderText}>TAXES OWED</Text>
                <Ionicons name={showTaxOwed ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showTaxOwed && (
                <>
                  {taxLedgerLoading && !personalTaxOwed ? (
                    <Text style={styles.loadingText}>Loading taxes owed...</Text>
                  ) : personalTaxOwed ? (
                    <View style={styles.balanceSectionBody}>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Taxes owed</Text>
                          <Text style={[styles.walletBalanceHint, darkMode && { color: "#aaa" }]}>Sales tax collected and still outstanding for remittance</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#ffb74d" : "#e65100" }]}>{formatWalletUsd(personalTaxOwed.balance)}</Text>
                      </View>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Lifetime collected</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#fff" : "#000" }]}>{formatWalletUsd(personalTaxOwed.lifetimeCollected)}</Text>
                      </View>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Lifetime reversed</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#fff" : "#000" }]}>{formatWalletUsd(personalTaxOwed.lifetimeReversed)}</Text>
                      </View>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Already paid</Text>
                          <Text style={[styles.walletBalanceHint, darkMode && { color: "#aaa" }]}>Sales tax you recorded as remitted</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#81c784" : "#2e7d32" }]}>{formatWalletUsd(personalTaxOwed.lifetimeRemitted)}</Text>
                      </View>
                      <TouchableOpacity
                        style={[styles.taxRemitButton, (Number(personalTaxOwed.balance) || 0) <= 0 && styles.taxRemitButtonDisabled]}
                        disabled={(Number(personalTaxOwed.balance) || 0) <= 0}
                        onPress={openTaxRemitModal}
                      >
                        <Text style={styles.taxRemitButtonText}>Record tax paid</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No tax owed data available.</Text>
                  )}
                </>
              )}
            </View>

            {/* Tax Ledger */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowTaxLedger(!showTaxLedger)}>
                <Text style={styles.sectionHeaderText}>TAX LEDGER</Text>
                <Ionicons name={showTaxLedger ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showTaxLedger && (
                <>
                  {taxLedgerLoading ? (
                    <Text style={styles.loadingText}>Loading tax ledger...</Text>
                  ) : taxLedgerError ? (
                    <Text style={styles.errorText}>{taxLedgerError}</Text>
                  ) : taxLedgerRows.length > 0 ? (
                    <View>
                      {taxLedgerTotalEntries > taxLedgerRows.length ? (
                        <Text style={styles.bountyTotalText}>
                          Showing {taxLedgerRows.length} of {taxLedgerTotalEntries} entries
                        </Text>
                      ) : null}
                      <View style={styles.transactionsContainer}>
                        <View style={styles.transactionHeaderRow}>
                          <Text style={styles.transactionHeaderDate}>Date</Text>
                          <Text style={styles.transactionHeaderId}>Order</Text>
                          <Text style={[styles.transactionHeaderBusiness, { flex: 1 }]}>Type</Text>
                          <Text style={[styles.transactionHeaderPurchasedItem, { flex: 1.4 }]}>Description</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.85 }]}>Amount</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.95 }]}>Balance</Text>
                        </View>
                        {taxLedgerRows.map((entry, index) => {
                          const amountLabel = entry.display?.amount_label || formatWalletUsd(entry.amount);
                          const amountColor = ledgerDisplayLabelColor(amountLabel, darkMode);
                          const ledgerOrderUid = entry.order_uid || entry.transaction_uid || null;
                          const openTaxEntry = () => {
                            if (!ledgerOrderUid) return;
                            openOrderDetail({ orderUid: ledgerOrderUid }, { isSellerView: true, ledgerEntry: entry });
                          };
                          const TaxRowWrapper = ledgerOrderUid ? TouchableOpacity : View;
                          const taxRowProps = ledgerOrderUid ? { onPress: openTaxEntry, activeOpacity: 0.7 } : {};
                          return (
                            <TaxRowWrapper key={entry.ledger_entry_uid || entry.entry_id || `tax-ledger-${index}`} style={styles.transactionRow} {...taxRowProps}>
                              <Text style={styles.transactionDate}>{entry.display?.date_label || formatLedgerEntryDate(entry)}</Text>
                              <Text style={[styles.transactionId, ledgerOrderUid && styles.receiptLink]} numberOfLines={1}>
                                {ledgerOrderUid || "—"}
                              </Text>
                              <Text style={[styles.transactionBusiness, { flex: 1 }]} numberOfLines={2}>
                                {entry.entry_type_label || entry.entry_type || "—"}
                              </Text>
                              <Text style={[styles.transactionPurchasedItem, { flex: 1.4 }, ledgerOrderUid && styles.receiptLink]} numberOfLines={3}>
                                {entry.description || entry.counterparty_name || "—"}
                              </Text>
                              <Text style={[styles.transactionAmount, { flex: 0.85 }, amountColor ? { color: amountColor } : null]}>{amountLabel}</Text>
                              <Text style={[styles.transactionAmount, { flex: 0.95 }]}>{formatWalletUsd(entry.balance_after)}</Text>
                            </TaxRowWrapper>
                          );
                        })}
                      </View>
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No tax ledger entries.</Text>
                  )}
                </>
              )}
            </View>
          </>
        ) : (
          <>
            {/* Product Sales formerly Product Results / Business Bounty Results */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowProductResults(!showProductResults)}>
                <Text style={styles.sectionHeaderText}>PRODUCT SALES</Text>
                <Ionicons name={showProductResults ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showProductResults && (
                <>
                  {businessBountyLoading ? (
                    <Text style={styles.loadingText}>Loading product sales...</Text>
                  ) : businessBountyData?.error ? (
                    <Text style={styles.errorText}>Error: {businessBountyData.error}</Text>
                  ) : businessSalesProducts.length > 0 ? (
                    <View>
                      <View style={styles.productSalesTableHeader}>
                        <Text style={[styles.productSalesHeaderCell, styles.productSalesHeaderCellProduct]}>Product</Text>
                        <Text style={styles.productSalesHeaderCell}>UID</Text>
                        <Text style={styles.productSalesHeaderCell}>Units sold</Text>
                        <Text style={styles.productSalesHeaderCell}>Available</Text>
                        <Text style={styles.productSalesHeaderCell}>Revenue</Text>
                        <Text style={styles.productSalesHeaderCell}>Bounty paid</Text>
                      </View>
                      {businessSalesProducts.map((product) => {
                        const nameCell = formatProductSalesCell(product.productName, product.productNameKnown);
                        const uidCell = formatProductSalesCell(product.productUid, product.productUidKnown);
                        const soldCell = formatProductSalesCell(product.unitsSold, product.unitsSoldKnown);
                        const availCell = formatProductSalesCell(product.unitsAvailable, product.unitsAvailableKnown);
                        const revenueCell = formatProductSalesCell(product.revenue, product.revenueKnown, { money: true });
                        const bountyCell = formatProductSalesCell(product.bountyPaid, product.bountyPaidKnown, { money: true });
                        const naStyle = { color: ACCOUNT_SCREEN_MISSING_MONEY_COLOR };
                        return (
                          <TouchableOpacity key={product.productUid} style={styles.productSalesTableRow} onPress={() => openProductSalesModal(product)} activeOpacity={0.7}>
                            <Text style={[styles.productSalesCell, styles.productSalesCellProduct, styles.productSalesCellLink, nameCell.missing && naStyle]} numberOfLines={2}>
                              {nameCell.text}
                            </Text>
                            <Text style={[styles.productSalesCell, uidCell.missing && naStyle]}>{uidCell.text}</Text>
                            <Text style={[styles.productSalesCell, soldCell.missing && naStyle]}>{soldCell.text}</Text>
                            <Text style={[styles.productSalesCell, availCell.missing && naStyle, !availCell.missing && product.unitsAvailable === "0" && { color: "#c00", fontWeight: "600" }]}>
                              {availCell.text}
                            </Text>
                            <Text style={[styles.productSalesCell, revenueCell.missing && naStyle]}>{revenueCell.text}</Text>
                            <Text style={[styles.productSalesCell, bountyCell.missing && naStyle]}>{bountyCell.text}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No product sales available.</Text>
                  )}
                </>
              )}
            </View>

            {/* Wallet (business sale proceeds) */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowWallet(!showWallet)}>
                <Text style={styles.sectionHeaderText}>WALLET</Text>
                <Ionicons name={showWallet ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showWallet && (
                <>
                  {businessBountyLoading || businessWalletLedgerLoading ? (
                    <Text style={styles.loadingText}>Loading wallet...</Text>
                  ) : businessBountyData?.error ? (
                    <Text style={styles.errorText}>Unable to load wallet.</Text>
                  ) : businessWallet ? (
                    <View style={styles.balanceSectionBody}>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Available to spend</Text>
                          <Text style={[styles.walletBalanceHint, darkMode && { color: "#aaa" }]}>Ready to use on business purchases</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#81c784" : "#2e7d32" }]}>{formatWalletUsd(businessWallet.wallet_useable_balance)}</Text>
                      </View>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Pending</Text>
                          <Text style={[styles.walletBalanceHint, darkMode && { color: "#aaa" }]}>Sale proceeds not yet released — pending shipment, buyer verification, or return window</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#ffb74d" : "#e65100" }]}>{formatWalletUsd(businessWallet.wallet_pending)}</Text>
                      </View>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Total on hand</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#fff" : "#000" }]}>{formatWalletUsd(businessWallet.wallet_actual_balance)}</Text>
                      </View>
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No wallet data available.</Text>
                  )}
                </>
              )}
            </View>

            {/* Wallet Ledger (business sale proceeds, returns, cancellations) */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowWalletLedger(!showWalletLedger)}>
                <Text style={styles.sectionHeaderText}>WALLET LEDGER</Text>
                <Ionicons name={showWalletLedger ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showWalletLedger && (
                <>
                  {businessWalletLedgerLoading ? (
                    <Text style={styles.loadingText}>Loading wallet ledger...</Text>
                  ) : businessWalletLedgerError ? (
                    <Text style={styles.errorText}>{businessWalletLedgerError}</Text>
                  ) : businessWalletLedgerRows.length > 0 ? (
                    <View>
                      {businessWalletLedgerTotalEntries > businessWalletLedgerRows.length ? (
                        <Text style={styles.bountyTotalText}>
                          Showing {businessWalletLedgerRows.length} of {businessWalletLedgerTotalEntries} entries
                        </Text>
                      ) : null}
                      <View style={styles.transactionsContainer}>
                        <View style={styles.transactionHeaderRow}>
                          <Text style={styles.transactionHeaderDate}>Date</Text>
                          <Text style={styles.transactionHeaderId}>Original ID</Text>
                          <Text style={[styles.transactionHeaderBusiness, { flex: 1 }]}>Type</Text>
                          <Text style={[styles.transactionHeaderPurchasedItem, { flex: 1.2 }]}>Description</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.75 }]}>Pending</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.75 }]}>Useable</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.85 }]}>Total Balance</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.95 }]}>Spendable Balance</Text>
                        </View>
                        {businessWalletLedgerRows.map((entry, index) => {
                          const pendingLabel = resolveWalletLedgerDisplayLabel(entry, "pending_amount_label");
                          const useableLabel = resolveWalletLedgerDisplayLabel(entry, "useable_amount_label");
                          const pendingColor = ledgerDisplayLabelColor(pendingLabel, darkMode);
                          const useableColor = ledgerDisplayLabelColor(useableLabel, darkMode);
                          const ledgerOrderUid = resolveWalletLedgerOrderUid(entry, businessSellerTransactionList, businessBountyData?.data);
                          const openLedgerEntry = () => {
                            if (!ledgerOrderUid) return;
                            const isSellerLedgerEntry = isWalletLedgerSaleProceedsEntry(entry);
                            const scopedLedgerEntries = isSellerLedgerEntry ? filterWalletLedgerEntriesForOrder(businessWalletLedgerRows, ledgerOrderUid) : [];
                            openOrderDetail(
                              { orderUid: ledgerOrderUid },
                              {
                                isSellerView: isSellerLedgerEntry,
                                walletLedgerEntries: scopedLedgerEntries.length ? scopedLedgerEntries : isSellerLedgerEntry ? [entry] : [],
                                highlightLedgerEntryId: isSellerLedgerEntry ? entry.entry_id || null : null,
                                ledgerEntry: entry,
                              },
                            );
                          };
                          const LedgerRowWrapper = ledgerOrderUid ? TouchableOpacity : View;
                          const ledgerRowProps = ledgerOrderUid ? { onPress: openLedgerEntry, activeOpacity: 0.7 } : {};
                          return (
                            <LedgerRowWrapper key={entry.ledger_entry_uid || entry.entry_id || `biz-ledger-${index}`} style={styles.transactionRow} {...ledgerRowProps}>
                              <Text style={styles.transactionDate}>{entry.display?.date_label || formatLedgerEntryDate(entry)}</Text>
                              <Text style={[styles.transactionId, ledgerOrderUid && styles.receiptLink]} numberOfLines={1}>
                                {resolveWalletLedgerDisplayTxnId(entry)}
                              </Text>
                              <Text style={[styles.transactionBusiness, { flex: 1 }]} numberOfLines={2}>
                                {entry.entry_type_label || entry.entry_type || "—"}
                              </Text>
                              <Text style={[styles.transactionPurchasedItem, { flex: 1.2 }, ledgerOrderUid && styles.receiptLink]} numberOfLines={3}>
                                {entry.description || entry.counterparty_name || entry.purchaser_name || "—"}
                              </Text>
                              <Text style={[styles.transactionAmount, { flex: 0.75 }, pendingColor ? { color: pendingColor } : null]}>{pendingLabel}</Text>
                              <Text style={[styles.transactionAmount, { flex: 0.75 }, useableColor ? { color: useableColor } : null]}>{useableLabel}</Text>
                              <Text style={[styles.transactionAmount, { flex: 0.85 }]}>{formatWalletUsd(entry.balance_after)}</Text>
                              <Text style={[styles.transactionAmount, { flex: 0.95 }]}>{formatWalletUsd(entry.useable_balance_after)}</Text>
                            </LedgerRowWrapper>
                          );
                        })}
                      </View>
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No wallet ledger entries.</Text>
                  )}
                </>
              )}
            </View>

            {/* Taxes Owed (business) */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowTaxOwed(!showTaxOwed)}>
                <Text style={styles.sectionHeaderText}>TAXES OWED</Text>
                <Ionicons name={showTaxOwed ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showTaxOwed && (
                <>
                  {businessTaxLedgerLoading && !businessTaxOwed ? (
                    <Text style={styles.loadingText}>Loading taxes owed...</Text>
                  ) : businessTaxOwed ? (
                    <View style={styles.balanceSectionBody}>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Taxes owed</Text>
                          <Text style={[styles.walletBalanceHint, darkMode && { color: "#aaa" }]}>Sales tax collected on business sales and still outstanding for remittance</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#ffb74d" : "#e65100" }]}>{formatWalletUsd(businessTaxOwed.balance)}</Text>
                      </View>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Lifetime collected</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#fff" : "#000" }]}>{formatWalletUsd(businessTaxOwed.lifetimeCollected)}</Text>
                      </View>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Lifetime reversed</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#fff" : "#000" }]}>{formatWalletUsd(businessTaxOwed.lifetimeReversed)}</Text>
                      </View>
                      <View style={styles.walletBalanceRow}>
                        <View style={styles.walletBalanceLabelCol}>
                          <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Already paid</Text>
                          <Text style={[styles.walletBalanceHint, darkMode && { color: "#aaa" }]}>Sales tax you recorded as remitted</Text>
                        </View>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#81c784" : "#2e7d32" }]}>{formatWalletUsd(businessTaxOwed.lifetimeRemitted)}</Text>
                      </View>
                      <TouchableOpacity
                        style={[styles.taxRemitButton, (Number(businessTaxOwed.balance) || 0) <= 0 && styles.taxRemitButtonDisabled]}
                        disabled={(Number(businessTaxOwed.balance) || 0) <= 0}
                        onPress={openTaxRemitModal}
                      >
                        <Text style={styles.taxRemitButtonText}>Record tax paid</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No tax owed data available.</Text>
                  )}
                </>
              )}
            </View>

            {/* Tax Ledger (business) */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowTaxLedger(!showTaxLedger)}>
                <Text style={styles.sectionHeaderText}>TAX LEDGER</Text>
                <Ionicons name={showTaxLedger ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showTaxLedger && (
                <>
                  {businessTaxLedgerLoading ? (
                    <Text style={styles.loadingText}>Loading tax ledger...</Text>
                  ) : businessTaxLedgerError ? (
                    <Text style={styles.errorText}>{businessTaxLedgerError}</Text>
                  ) : businessTaxLedgerRows.length > 0 ? (
                    <View>
                      {businessTaxLedgerTotalEntries > businessTaxLedgerRows.length ? (
                        <Text style={styles.bountyTotalText}>
                          Showing {businessTaxLedgerRows.length} of {businessTaxLedgerTotalEntries} entries
                        </Text>
                      ) : null}
                      <View style={styles.transactionsContainer}>
                        <View style={styles.transactionHeaderRow}>
                          <Text style={styles.transactionHeaderDate}>Date</Text>
                          <Text style={styles.transactionHeaderId}>Order</Text>
                          <Text style={[styles.transactionHeaderBusiness, { flex: 1 }]}>Type</Text>
                          <Text style={[styles.transactionHeaderPurchasedItem, { flex: 1.4 }]}>Description</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.85 }]}>Amount</Text>
                          <Text style={[styles.transactionHeaderAmount, { flex: 0.95 }]}>Balance</Text>
                        </View>
                        {businessTaxLedgerRows.map((entry, index) => {
                          const amountLabel = entry.display?.amount_label || formatWalletUsd(entry.amount);
                          const amountColor = ledgerDisplayLabelColor(amountLabel, darkMode);
                          const ledgerOrderUid = entry.order_uid || entry.transaction_uid || null;
                          const openTaxEntry = () => {
                            if (!ledgerOrderUid) return;
                            openOrderDetail({ orderUid: ledgerOrderUid }, { isSellerView: true, ledgerEntry: entry });
                          };
                          const TaxRowWrapper = ledgerOrderUid ? TouchableOpacity : View;
                          const taxRowProps = ledgerOrderUid ? { onPress: openTaxEntry, activeOpacity: 0.7 } : {};
                          return (
                            <TaxRowWrapper key={entry.ledger_entry_uid || entry.entry_id || `biz-tax-ledger-${index}`} style={styles.transactionRow} {...taxRowProps}>
                              <Text style={styles.transactionDate}>{entry.display?.date_label || formatLedgerEntryDate(entry)}</Text>
                              <Text style={[styles.transactionId, ledgerOrderUid && styles.receiptLink]} numberOfLines={1}>
                                {ledgerOrderUid || "—"}
                              </Text>
                              <Text style={[styles.transactionBusiness, { flex: 1 }]} numberOfLines={2}>
                                {entry.entry_type_label || entry.entry_type || "—"}
                              </Text>
                              <Text style={[styles.transactionPurchasedItem, { flex: 1.4 }, ledgerOrderUid && styles.receiptLink]} numberOfLines={3}>
                                {entry.description || entry.counterparty_name || entry.purchaser_name || "—"}
                              </Text>
                              <Text style={[styles.transactionAmount, { flex: 0.85 }, amountColor ? { color: amountColor } : null]}>{amountLabel}</Text>
                              <Text style={[styles.transactionAmount, { flex: 0.95 }]}>{formatWalletUsd(entry.balance_after)}</Text>
                            </TaxRowWrapper>
                          );
                        })}
                      </View>
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No tax ledger entries.</Text>
                  )}
                </>
              )}
            </View>

            {/* Orders */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowBusinessOrders(!showBusinessOrders)}>
                <Text style={styles.sectionHeaderText}>ORDERS</Text>
                <Ionicons name={showBusinessOrders ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showBusinessOrders && (
                <>
                  {businessBountyLoading ? (
                    <Text style={styles.loadingText}>Loading orders...</Text>
                  ) : businessBountyData?.error ? (
                    <Text style={styles.errorText}>Error: {businessBountyData.error}</Text>
                  ) : businessOrdersSummary.length > 0 ? (
                    <BusinessOrdersTable
                      rows={businessOrdersSummary}
                      darkMode={darkMode}
                      maxBodyHeight={360}
                      onOrderPress={(row) => openOrderDetail(row, { isSellerView: true })}
                      onReturnPress={openReturnDetails}
                    />
                  ) : (
                    <Text style={styles.noDataText}>No orders available.</Text>
                  )}
                </>
              )}
            </View>

            {/* Bounties (business net earnings chart) */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowBusinessNetEarning(!showBusinessNetEarning)}>
                <Text style={styles.sectionHeaderText}>BOUNTIES</Text>
                <Ionicons name={showBusinessNetEarning ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showBusinessNetEarning && (
                <>
                  {businessTransactionLoading ? (
                    <Text style={styles.loadingText}>Loading earnings...</Text>
                  ) : (
                    <View style={styles.balanceSectionBody}>
                      <View style={styles.balanceContainer}>
                        <Text style={[styles.sectionLabel, { color: darkMode ? "#e0e0e0" : "#333" }]}>Total net earnings</Text>
                        <Text style={[styles.balanceAmount, { color: darkMode ? "#fff" : "#000" }]}>${businessNetEarningsTotal.toFixed(2)}</Text>
                      </View>
                    </View>
                  )}
                  <BusinessNetEarningChart />
                </>
              )}
            </View>

            {/* Business purchases */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowBusinessTransactionHistory(!showBusinessTransactionHistory)}>
                <Text style={styles.sectionHeaderText}>BUSINESS PURCHASES</Text>
                <Ionicons name={showBusinessTransactionHistory ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showBusinessTransactionHistory && (
                <>
                  {businessTransactionLoading ? (
                    <Text style={styles.loadingText}>Loading business transaction data...</Text>
                  ) : businessTransactionData.length > 0 ? (
                    <View style={styles.transactionsContainer}>
                      {/* Table Header — must match businessTransactionCell columns below */}
                      <View style={styles.businessTransactionHeaderRow}>
                        <Text style={styles.businessTransactionHeaderCell}>Date</Text>
                        <Text style={styles.businessTransactionHeaderCell}>Transaction ID</Text>
                        <Text style={styles.businessTransactionHeaderCell}>Buyer</Text>
                        <Text style={styles.businessTransactionHeaderCell}>Total</Text>
                        <Text style={styles.businessTransactionHeaderCell}>Bounty</Text>
                        <Text style={styles.businessTransactionHeaderCell}>Tax</Text>
                        <Text style={styles.businessTransactionHeaderCell}>Net Earning</Text>
                      </View>
                      {/* Table Rows */}
                      {businessTransactionData.map((transaction, i) => {
                        const isExpanded = expandedTransactionId === transaction.transaction_uid;

                        // Get services for this transaction from businessBountyData
                        //const transactionServices = businessBountyData?.data?.filter((item) => item.transaction_uid === transaction.transaction_uid) || [];

                        const transactionServices =
                          businessReceiptCache[transaction.transaction_uid] || businessBountyData?.data?.filter((item) => item.transaction_uid === transaction.transaction_uid) || [];
                        // Seller Business Purchases: only trust API return fields (or cache when API
                        // already says a return exists). Do not invent a return from:
                        // - buyer-local returnRequests leftovers
                        // - unrelated display_status / lifecycle strings on the sale row
                        // - stale return_status_* AsyncStorage alone
                        const apiReturnRequested = Number(transaction.transaction_return_requested) === 1;
                        const rowReturnLogistics = resolveReturnLogisticsLabels(transaction);
                        const returnLogistics =
                          apiReturnRequested || rowReturnLogistics ? rowReturnLogistics || (apiReturnRequested ? resolveReturnLogisticsLabels(transaction, { returnRequested: 1 }) : null) : null;
                        const hasCustomerReturnRequest = apiReturnRequested || !!returnLogistics;
                        const awaitingReturnAction = returnLogistics?.return_status === "returning" && returnLogistics?.refund_status === "pending";
                        const returnRefunded = returnLogistics?.refund_status === "refunded";
                        const showReturnCompletedRow = returnRefunded || returnLogistics?.return_status === "returned";

                        return (
                          <View key={`${transaction.transaction_uid || "biz-tx"}-${i}`}>
                            {/* Main Transaction Row */}
                            <TouchableOpacity
                              style={[
                                styles.businessTransactionRow,
                                awaitingReturnAction && {
                                  backgroundColor: "#FDECEA",
                                  borderLeftWidth: 4,
                                  borderLeftColor: "#b35454",
                                },
                              ]}
                              onPress={async () => {
                                if (isExpanded) {
                                  setExpandedTransactionId(null);
                                  return;
                                }
                                await prefetchBusinessReceiptForTransaction(transaction);
                                setExpandedTransactionId(transaction.transaction_uid);
                              }}
                              activeOpacity={0.7}
                            >
                              <Text style={styles.businessTransactionCell}>{formatTransactionDate(transaction)}</Text>
                              <Text style={styles.businessTransactionCell} numberOfLines={1}>
                                {transaction.transaction_uid || "N/A"} {isExpanded ? "▲" : "▼"}
                              </Text>
                              <Text style={styles.businessTransactionCell} numberOfLines={1}>
                                {transaction.transaction_profile_id?.substring(0, 10) || "N/A"}
                              </Text>
                              <Text style={styles.businessTransactionCell}>${transaction.transaction_total.toFixed(2)}</Text>
                              <Text style={styles.businessTransactionCell}>${transaction.bounty_paid.toFixed(2)}</Text>
                              <Text
                                style={[
                                  styles.businessTransactionCell,
                                  {
                                    color: showReturnCompletedRow ? "#B71C1C" : "#333",
                                  },
                                ]}
                              >
                                {showReturnCompletedRow ? `-$${transaction.transaction_taxes.toFixed(2)}` : `$${transaction.transaction_taxes.toFixed(2)}`}
                              </Text>
                              <Text style={styles.businessTransactionCell}>
                                {transaction.proceeds_status && transaction.proceeds_status !== "useable"
                                  ? bountyProceedsStatusLabel(transaction.proceeds_status)
                                  : `$${transaction.net_earning.toFixed(2)}`}
                              </Text>
                            </TouchableOpacity>

                            {/* Expanded Services Details */}
                            {isExpanded && (
                              <View style={styles.expandedServicesContainer}>
                                {transactionServices.length > 0 ? (
                                  <>
                                    {/* Services Header */}
                                    <View style={styles.servicesHeaderRow}>
                                      <Text style={styles.servicesHeaderCell}>Product UID</Text>
                                      <Text style={styles.servicesHeaderCell}>Product Name</Text>
                                      <Text style={styles.servicesHeaderCell}>Cost</Text>
                                      <Text style={styles.servicesHeaderCell}>Qty</Text>
                                    </View>
                                    {/* Services Rows */}
                                    {transactionServices.map((service, idx) => (
                                      <View key={idx} style={styles.servicesRow}>
                                        <Text style={styles.servicesCell}>{service.ti_bs_id || service.bs_uid || "N/A"}</Text>
                                        <Text style={styles.servicesCell}>{service.bs_service_name || "N/A"}</Text>
                                        <Text style={styles.servicesCell}>${parseFloat(service.ti_bs_cost || service.bs_cost || 0).toFixed(2)}</Text>
                                        <Text style={styles.servicesCell}>{service.ti_bs_qty || 0}</Text>
                                      </View>
                                    ))}
                                  </>
                                ) : (
                                  <Text style={styles.noServicesText}>No services data available</Text>
                                )}
                                {/* Return request indicator */}
                                {hasCustomerReturnRequest && (
                                  <TouchableOpacity
                                    style={{
                                      marginTop: 8,
                                      padding: 8,
                                      backgroundColor: "#FDECEA",
                                      borderRadius: 6,
                                      borderWidth: 1,
                                      borderColor: "#B71C1C",
                                      flexDirection: "row",
                                      alignItems: "center",
                                    }}
                                    onPress={() =>
                                      openReturnDetails({
                                        orderUid: transaction.transaction_uid,
                                        listTransactionUid: transaction.transaction_uid,
                                        bountyPaid: transaction.bounty_paid,
                                        rawRow: transaction,
                                      })
                                    }
                                  >
                                    <Ionicons name='return-down-back-outline' size={14} color='#B71C1C' style={{ marginRight: 6 }} />
                                    <Text style={{ color: "#B71C1C", fontSize: 12, fontWeight: "600" }}>Return Requested by Customer — Tap for Return Details</Text>
                                  </TouchableOpacity>
                                )}
                                {showReturnCompletedRow && (
                                  <View
                                    style={{
                                      flexDirection: "row",
                                      paddingVertical: 8,
                                      paddingHorizontal: 4,
                                      backgroundColor: "#FDECEA",
                                      borderLeftWidth: 4,
                                      borderLeftColor: "#B71C1C",
                                      marginTop: 4,
                                      borderRadius: 4,
                                    }}
                                  >
                                    <Text style={{ flex: 1, fontSize: 11, color: "#B71C1C", textAlign: "center" }}>RETURN</Text>
                                    <Text style={{ flex: 1, fontSize: 11, color: "#B71C1C", textAlign: "center" }}>{formatTransactionDate(transaction)}</Text>
                                    <Text style={{ flex: 1, fontSize: 11, color: "#B71C1C", textAlign: "center" }}>Refund</Text>
                                    <Text style={{ flex: 1, fontSize: 11, color: "#B71C1C", textAlign: "center" }}>—</Text>
                                    <Text style={{ flex: 1, fontSize: 11, color: "#B71C1C", textAlign: "center" }}>—</Text>
                                    <Text style={{ flex: 1, fontSize: 11, color: "#B71C1C", textAlign: "center" }}>-${transaction.transaction_taxes.toFixed(2)}</Text>
                                    <Text style={{ flex: 1, fontSize: 11, color: "#B71C1C", textAlign: "center" }}>—</Text>
                                  </View>
                                )}
                              </View>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <View>
                      <Text style={styles.noDataText}>No business transaction data available.</Text>
                    </View>
                  )}
                </>
              )}
            </View>

            {/* Product Inventory — catalog of products the business offers */}
            <View style={styles.sectionContainer}>
              <TouchableOpacity style={styles.sectionHeader} onPress={() => setShowProductInventory(!showProductInventory)}>
                <Text style={styles.sectionHeaderText}>PRODUCT INVENTORY</Text>
                <Ionicons name={showProductInventory ? "chevron-up" : "chevron-down"} size={20} color='#000' />
              </TouchableOpacity>
              {showProductInventory && (
                <>
                  {businessBountyLoading ? (
                    <Text style={styles.loadingText}>Loading product inventory...</Text>
                  ) : productInventorySummary.length > 0 ? (
                    <View>
                      <View style={styles.productSalesTableHeader}>
                        <Text style={[styles.productSalesHeaderCell, styles.productSalesHeaderCellProduct]}>Product</Text>
                        <Text style={styles.productSalesHeaderCell}>UID</Text>
                        <Text style={styles.productSalesHeaderCell}>SKU</Text>
                        <Text style={styles.productSalesHeaderCell}>Cost</Text>
                        <Text style={styles.productSalesHeaderCell}>Bounty</Text>
                        <Text style={styles.productSalesHeaderCell}>Available</Text>
                      </View>
                      {productInventorySummary.map((product) => (
                        <View key={product.key} style={styles.productSalesTableRow}>
                          <Text style={[styles.productSalesCell, styles.productSalesCellProduct]} numberOfLines={2}>
                            {product.productName}
                          </Text>
                          <Text style={styles.productSalesCell}>{product.productUid}</Text>
                          <Text style={styles.productSalesCell}>{product.sku}</Text>
                          <Text style={styles.productSalesCell}>{product.costLabel}</Text>
                          <Text style={styles.productSalesCell}>{product.bountyLabel}</Text>
                          <Text style={[styles.productSalesCell, product.unitsAvailable === "0" && { color: "#c00", fontWeight: "600" }]}>{product.unitsAvailable}</Text>
                        </View>
                      ))}
                    </View>
                  ) : (
                    <Text style={styles.noDataText}>No products in inventory.</Text>
                  )}
                </>
              )}
            </View>
          </>
        )}
      </ScrollView>

      <BottomNavBar navigation={navigation} />

      {/* Receipt Modal */}
      <Modal animationType='fade' transparent={true} visible={showReceiptModal} onRequestClose={() => setShowReceiptModal(false)}>
        <View style={[styles.receiveItemModalOverlay, darkMode && styles.darkModalOverlay]}>
          <View style={[styles.receiptModalContent, darkMode && styles.darkModalContent]}>
            <Text style={[styles.receiveItemModalHeader, darkMode && styles.darkTitle, { textAlign: "center" }]}>Transaction Receipt</Text>

            {receiptLoading ? (
              <ActivityIndicator size='large' color='#18884A' style={{ marginVertical: 24 }} />
            ) : receiptData.length > 0 ? (
              <>
                <ScrollView style={styles.receiptScrollView} contentContainerStyle={styles.receiptScrollViewContent}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View style={styles.receiptTableWrap}>
                      <View style={styles.receiptTableHeader}>
                        <Text style={[styles.receiptHeaderCell, styles.receiptHeaderCellItem]}>Item</Text>
                        <Text style={[styles.receiptHeaderCell, styles.receiptHeaderCellQty]}>Qty</Text>
                        <Text style={[styles.receiptHeaderCell, styles.receiptHeaderCellBounty]}>Bounty</Text>
                        <Text style={[styles.receiptHeaderCell, styles.receiptHeaderCellShare]}>Your Share</Text>
                        <Text style={[styles.receiptHeaderCell, styles.receiptHeaderCellCost]}>Unit</Text>
                        <Text style={[styles.receiptHeaderCell, styles.receiptHeaderCellCost]}>Total</Text>
                        <Text style={[styles.receiptHeaderCell, styles.receiptHeaderCellShipping]}>Shipping</Text>
                      </View>

                      {receiptData.map((item, index) => {
                        const baseCost = parseFloat(item.ti_bs_cost || 0);
                        const qty = parseInt(item.ti_bs_qty || 1, 10);
                        const tiUid = item.ti_uid != null ? String(item.ti_uid).trim() : "";
                        const bountyRow = findBountyResultForReceiptLine(bountyData?.data, item, receiptTransaction?.transaction_uid);
                        const bountyDisplay = resolveReceiptLineBountyDisplay(item, bountyRow);
                        const bountyCell = bountyDisplay?.lineBounty != null && bountyDisplay.lineBounty > 0 ? `$${bountyDisplay.lineBounty.toFixed(2)}` : "—";
                        const shareCell = bountyDisplay?.earned != null ? `$${bountyDisplay.earned.toFixed(2)}` : "—";
                        const sharePct =
                          bountyDisplay?.percentage != null && Number.isFinite(bountyDisplay.percentage)
                            ? bountyDisplay.percentage > 0 && bountyDisplay.percentage <= 1
                              ? `${Math.round(bountyDisplay.percentage * 1000) / 10}%`
                              : `${Math.round(bountyDisplay.percentage * 10) / 10}%`
                            : shareCell !== "—"
                              ? ACCOUNT_SCREEN_DISPLAY_NA
                              : null;
                        const moneyCellColor = darkMode ? "#ddd" : "#333";
                        const moneyMetaColor = darkMode ? "#aaa" : "#666";
                        const shippingCell = formatOrderShippingCell(getOrderLineShippingAmount(item, qty), false);

                        if (isOfferingReceipt) {
                          const offeringName = String(item.bs_service_name || item.bs_service_desc || "N/A").trim() || "N/A";
                          const lineMerch = resolveSaleLineMerchandiseFromApi(item);
                          const lineTotalLabel = lineMerch != null ? `$${lineMerch.toFixed(2)}` : ACCOUNT_SCREEN_DISPLAY_NA;
                          return (
                            <View key={item.ti_uid || item.ti_bs_id || index} style={styles.receiptTableRow}>
                              <View style={styles.receiptTableCellItem}>
                                <Text style={{ fontSize: 12, color: darkMode ? "#eee" : "#333", lineHeight: 17 }} numberOfLines={3}>
                                  {offeringName}
                                </Text>
                              </View>
                              <Text style={[styles.receiptTableCell, styles.receiptTableCellQty, styles.receiptMoneyText, { color: moneyCellColor }]} numberOfLines={1}>
                                {qty}
                              </Text>
                              <Text style={[styles.receiptTableCell, styles.receiptTableCellBounty, styles.receiptMoneyText, { color: moneyCellColor }]} numberOfLines={1}>
                                {bountyCell}
                              </Text>
                              <View style={styles.receiptTableCellShare}>
                                <Text style={[styles.receiptTableCell, styles.receiptMoneyText, { color: moneyCellColor, width: "100%", textAlign: "right", paddingHorizontal: 0 }]} numberOfLines={1}>
                                  {shareCell}
                                </Text>
                                {sharePct && shareCell !== "—" ? <Text style={{ fontSize: 9, color: moneyMetaColor, textAlign: "right", lineHeight: 12 }}>{sharePct}</Text> : null}
                              </View>
                              <Text style={[styles.receiptTableCell, styles.receiptTableCellCost, styles.receiptMoneyText, { color: moneyCellColor }]} numberOfLines={1}>
                                ${baseCost.toFixed(2)}
                              </Text>
                              <Text style={[styles.receiptTableCell, styles.receiptTableCellCost, styles.receiptMoneyText, { fontWeight: "600", color: moneyCellColor }]} numberOfLines={1}>
                                {lineTotalLabel}
                              </Text>
                              <Text style={[styles.receiptTableCell, styles.receiptTableCellShipping, styles.receiptMoneyText, { color: moneyCellColor }]} numberOfLines={1}>
                                {shippingCell}
                              </Text>
                            </View>
                          );
                        }

                        const unitPrice = getReceiptLineUnitPrice(item);
                        const lineMerch = resolveSaleLineMerchandiseFromApi(item);
                        const lineTotalLabel = lineMerch != null ? `$${lineMerch.toFixed(2)}` : ACCOUNT_SCREEN_DISPLAY_NA;
                        const summaryDescription = String(item.bs_service_desc || item.bs_service_name || "N/A").trim() || "N/A";

                        return (
                          <View key={item.ti_uid || item.ti_bs_id || index} style={styles.receiptTableRow}>
                            <View style={styles.receiptTableCellItem}>
                              <ProductOrderSummaryLines
                                description={summaryDescription}
                                baseCost={baseCost}
                                choiceSource={item}
                                specialInstructions={receiptLineSpecialInstructions(item)}
                                giftCardCodeLabel={formatGiftCardCodeLabel(item)}
                                giftCardBalanceLabel={formatGiftCardBalanceLabel(item)}
                                baseTextStyle={{ fontSize: 12, color: darkMode ? "#eee" : "#333", lineHeight: 17, marginBottom: 2 }}
                                choiceTextStyle={{ fontSize: 10, color: darkMode ? "#ccc" : "#555", lineHeight: 14 }}
                                noteTextStyle={{
                                  fontSize: 10,
                                  color: darkMode ? "#aaa" : "#888",
                                  fontStyle: "italic",
                                  lineHeight: 14,
                                  marginTop: 2,
                                }}
                                giftCardTextStyle={{
                                  fontSize: 10,
                                  color: darkMode ? "#81C784" : "#2E7D32",
                                  fontWeight: "600",
                                  lineHeight: 14,
                                  marginTop: 2,
                                }}
                              />
                            </View>
                            <Text style={[styles.receiptTableCell, styles.receiptTableCellQty, styles.receiptMoneyText, { color: moneyCellColor }]} numberOfLines={1}>
                              {qty}
                            </Text>
                            <Text style={[styles.receiptTableCell, styles.receiptTableCellBounty, styles.receiptMoneyText, { color: moneyCellColor }]} numberOfLines={1}>
                              {bountyCell}
                            </Text>
                            <View style={styles.receiptTableCellShare}>
                              <Text style={[styles.receiptTableCell, styles.receiptMoneyText, { color: moneyCellColor, width: "100%", textAlign: "right", paddingHorizontal: 0 }]} numberOfLines={1}>
                                {shareCell}
                              </Text>
                              {sharePct && shareCell !== "—" ? <Text style={{ fontSize: 9, color: moneyMetaColor, textAlign: "right", lineHeight: 12 }}>{sharePct}</Text> : null}
                            </View>
                            <Text style={[styles.receiptTableCell, styles.receiptTableCellCost, styles.receiptMoneyText, { color: moneyCellColor }]} numberOfLines={1}>
                              ${unitPrice.toFixed(2)}
                            </Text>
                            <Text style={[styles.receiptTableCell, styles.receiptTableCellCost, styles.receiptMoneyText, { fontWeight: "600", color: moneyCellColor }]} numberOfLines={1}>
                              {lineTotalLabel}
                            </Text>
                            <Text style={[styles.receiptTableCell, styles.receiptTableCellShipping, styles.receiptMoneyText, { color: moneyCellColor }]} numberOfLines={1}>
                              {shippingCell}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  </ScrollView>
                </ScrollView>
                <ReceiptTransactionTotalsFooter
                  receiptRows={receiptData}
                  transactionFallback={{
                    ...(receiptOrderDetail?.sale && typeof receiptOrderDetail.sale === "object" ? receiptOrderDetail.sale : {}),
                    ...(receiptTransaction && typeof receiptTransaction === "object" ? receiptTransaction : {}),
                  }}
                  darkMode={darkMode}
                  bountyRows={bountyData?.data || []}
                />
              </>
            ) : (
              <Text style={[styles.noDataText, { marginVertical: 24 }]}>No receipt data available.</Text>
            )}

            {/* Concurrent returns are allowed — this is informational, not a lock. */}
            {Number(receiptTransaction?.transaction_return_requested) === 1 && (
              <Text style={{ color: "#B71C1C", textAlign: "center", marginTop: 12, fontWeight: "600", fontSize: 14 }}>
                A return is already in progress. You can request another for remaining units.
              </Text>
            )}

            {!receiptIsReturnReceipt &&
              (() => {
                const bookings = getSkedulBookableLines(receiptTransaction);
                return bookings.map(({ tiUid, name }) => {
                  const status = skedulBookingStatus[tiUid];
                  const usedUp = status?.remaining === 0;
                  const usedCount = status?.used ?? status?.allowed ?? 0;
                  return (
                    <View key={tiUid} style={{ marginTop: 12 }}>
                      {usedUp ? (
                        <Text style={{ color: "#B71C1C", textAlign: "center", fontWeight: "600", fontSize: 14 }}>
                          You have used {usedCount} booking{usedCount === 1 ? "" : "s"}
                          {bookings.length > 1 && name ? ` for ${name}` : ""}.
                        </Text>
                      ) : null}
                      <TouchableOpacity
                        style={[styles.receiptCloseButton, { borderColor: "#4A90E2", marginTop: usedUp ? 6 : 0 }, usedUp && { opacity: 0.4 }]}
                        disabled={usedUp}
                        onPress={() => openSkedulBooking(tiUid)}
                      >
                        <Text style={[styles.receiptCloseButtonText, { color: "#4A90E2" }]} numberOfLines={1}>
                          {bookings.length > 1 && name ? `Book a Time: ${name}` : "Book a Time"}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  );
                });
              })()}

            {!receiptIsReturnReceipt &&
              (() => {
                const orderUid = resolveListRowOrderUid(receiptTransaction);
                const returnModalLines = resolveReturnModalOrderLines(receiptOrderDetail, receiptData);
                const returnModalSaleRow = findSaleRowInPurchaseList(transactionData, orderUid) || receiptOrderDetail?.sale || null;
                const existingReturnRows = getExistingReturnRowsForOrder(transactionData, orderUid, [receiptOrderDetail?.sale, receiptOrderDetail]);
                const selectableLines = buildReturnModalSelectableLines(returnModalLines, receiptData, existingReturnRows, returnModalSaleRow, receiptOrderDetail);
                const allItemsReturned = selectableLines.length > 0 && selectableLines.every((line) => line.remainingQty <= 0);
                // Eligible if any line still has returnable/cancellable units — pending returns on this
                // or other orders must not block Request Return for remaining units.
                const hasEligibleReturnItem = selectableLines.some((line) => {
                  if (!line.returnEligible) return false;
                  const caps = getReturnModalLineFulfillmentCaps(line, line.saleRow);
                  return caps.remainingQty > 0;
                });
                const returnButtonDisabled = allItemsReturned || !hasEligibleReturnItem;

                return (
                  <TouchableOpacity
                    style={[styles.receiptCloseButton, { borderColor: "#B71C1C", marginTop: 12 }, returnButtonDisabled && { opacity: 0.4 }]}
                    disabled={returnButtonDisabled}
                    onPress={() => {
                      if (!returnButtonDisabled) openReturnNoteModalFromReceipt();
                    }}
                  >
                    <Text style={[styles.receiptCloseButtonText, { color: "#B71C1C" }]}>
                      {allItemsReturned ? "All Items Returned" : !hasEligibleReturnItem ? "No Items Eligible for Return" : "Request Return"}
                    </Text>
                  </TouchableOpacity>
                );
              })()}

            <TouchableOpacity style={[styles.receiptCloseButton, darkMode && styles.darkCancelButton]} onPress={() => setShowReceiptModal(false)}>
              <Text style={[styles.receiptCloseButtonText, darkMode && styles.darkCancelButtonText]}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Return Note Input Modal */}
      <Modal
        animationType='fade'
        transparent={true}
        visible={showReturnNoteModal}
        onRequestClose={() => {
          if (returnSubmitLoading) return;
          setShowReturnNoteModal(false);
          setReturnNote("");
          setSelectedReturnItems([]);
          setReturnItemQuantities({});
          setReturnItemSplitQty({});
          setReturnSubmitLoading(false);
        }}
      >
        <View style={[styles.receiveItemModalOverlay, darkMode && styles.darkModalOverlay]}>
          <View style={[styles.receiveItemModalContent, darkMode && styles.darkModalContent, { maxHeight: "80%" }]}>
            <Text style={[styles.receiveItemModalHeader, { color: "#B71C1C" }, darkMode && styles.darkTitle]}>Request Return</Text>

            {returnModalLoading || returnSubmitLoading ? (
              <View style={{ alignItems: "center", marginVertical: 24 }}>
                <ActivityIndicator size='large' color='#B71C1C' />
                {returnSubmitLoading ? <Text style={{ fontSize: 14, color: darkMode ? "#ccc" : "#555", marginTop: 12, textAlign: "center" }}>Submitting return request...</Text> : null}
              </View>
            ) : (
              <>
                {/* Item selection */}
                <Text style={{ fontSize: 14, color: darkMode ? "#ccc" : "#555", marginBottom: 8 }}>Select item(s) to return:</Text>
                <ScrollView style={{ maxHeight: 320, marginBottom: 12 }}>
                  {buildReturnModalSelectableLines(
                    returnModalOrderLines,
                    returnModalReceiptData,
                    getExistingReturnRowsForOrder(transactionData, resolveListRowOrderUid(receiptTransaction), [receiptOrderDetail?.sale, receiptOrderDetail]),
                    findSaleRowInPurchaseList(transactionData, resolveListRowOrderUid(receiptTransaction)) || receiptOrderDetail?.sale || null,
                    receiptOrderDetail,
                  ).map((row) => {
                    const itemId = row.itemId;
                    const isSelected = selectedReturnItems.includes(itemId);
                    const purchasedQty = row.purchasedQty;
                    const remainingQty = row.remainingQty;
                    const alreadyReturned = remainingQty <= 0;
                    const returnIneligible = !row.returnEligible;
                    const selectionDisabled = alreadyReturned || returnIneligible;
                    const caps = getReturnModalLineFulfillmentCaps(row, row.saleRow);
                    const qtyLabels = getReturnModalQtyLabels(row.line);
                    const split = returnItemSplitQty[itemId] || initialReturnItemSplitQty(row);
                    const needsMixedQtyPicker = isSelected && caps.hasMixedFulfillment;
                    const simplePickerMax = caps.allUnshipped ? caps.maxCancelUnshippedQty : caps.maxReturnShippedQty;
                    // Labeled qty stepper for single-pool lines (including "up to 1") so the unit box is clear.
                    const needsSimpleQtyPicker = isSelected && !caps.hasMixedFulfillment && simplePickerMax >= 1;
                    const fulfillmentSubtitle = !alreadyReturned && !returnIneligible ? buildReturnModalFulfillmentSubtitle(row, caps) : null;
                    const actionableLeft = Math.max(0, caps.remainingQty);
                    const unverifiedShipped = Math.max(0, (caps.shippedOnLine || 0) - (caps.verifiedQty != null ? caps.verifiedQty : 0));
                    const showVerifyReceivedCta = !alreadyReturned && !returnIneligible && (caps.needsVerificationBeforeReturn || unverifiedShipped > 0);

                    return (
                      <View
                        key={itemId}
                        style={{
                          paddingVertical: 8,
                          paddingHorizontal: 4,
                          borderBottomWidth: 1,
                          borderBottomColor: darkMode ? "#444" : "#eee",
                          opacity: selectionDisabled ? 0.4 : 1,
                        }}
                      >
                        <TouchableOpacity
                          disabled={selectionDisabled}
                          style={{ flexDirection: "row", alignItems: "flex-start" }}
                          onPress={() => {
                            if (selectionDisabled) return;
                            if (isSelected) {
                              setSelectedReturnItems((prev) => prev.filter((id) => id !== itemId));
                              setReturnItemQuantities((prev) => {
                                const next = { ...prev };
                                delete next[itemId];
                                return next;
                              });
                              setReturnItemSplitQty((prev) => {
                                const next = { ...prev };
                                delete next[itemId];
                                return next;
                              });
                            } else {
                              setSelectedReturnItems((prev) => [...prev, itemId]);
                              setReturnItemSplitQty((prev) => ({
                                ...prev,
                                [itemId]: initialReturnItemSplitQty(row),
                              }));
                            }
                          }}
                          activeOpacity={0.7}
                        >
                          <Ionicons
                            name={isSelected ? "checkbox" : "square-outline"}
                            size={18}
                            color={selectionDisabled ? "#999" : isSelected ? "#B71C1C" : "#555"}
                            style={{ marginRight: 8, marginTop: 1 }}
                          />
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={{ fontSize: 13, color: selectionDisabled ? (darkMode ? "#888" : "#777") : darkMode ? "#fff" : "#333" }}>
                              {row.itemName} — ${parseFloat(row.unitCost || 0).toFixed(2)} x {purchasedQty}
                            </Text>
                            {fulfillmentSubtitle ? <Text style={{ fontSize: 11, color: darkMode ? "#aaa" : "#666", marginTop: 2 }}>{fulfillmentSubtitle}</Text> : null}
                          </View>
                          {alreadyReturned ? (
                            <Text style={{ fontSize: 11, color: "#B71C1C", marginLeft: 4 }}>Already returned</Text>
                          ) : returnIneligible ? (
                            <Text style={{ fontSize: 11, color: darkMode ? "#aaa" : "#666", marginLeft: 4 }}>{row.returnIneligibleReason || "Not eligible for return"}</Text>
                          ) : purchasedQty > actionableLeft ? (
                            <Text style={{ fontSize: 11, color: "#888", marginLeft: 4 }}>{actionableLeft} left</Text>
                          ) : null}
                        </TouchableOpacity>

                        {showVerifyReceivedCta ? (
                          <View style={{ marginTop: 8, marginLeft: 26, marginBottom: needsMixedQtyPicker || needsSimpleQtyPicker ? 4 : 0 }}>
                            <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#666", marginBottom: 6 }}>
                              {unverifiedShipped > 0
                                ? `${unverifiedShipped} shipped unit${unverifiedShipped === 1 ? " still needs" : "s still need"} to be marked received before ${unverifiedShipped === 1 ? "it can" : "they can"} be returned.`
                                : "Shipped units must be marked received before they can be returned."}
                            </Text>
                            <TouchableOpacity
                              style={{
                                alignSelf: "flex-start",
                                paddingVertical: 8,
                                paddingHorizontal: 12,
                                borderRadius: 8,
                                borderWidth: 1,
                                borderColor: "#9C45F7",
                                backgroundColor: darkMode ? "#2a2a2a" : "#f7f2ff",
                              }}
                              onPress={() => {
                                const txn = receiptTransaction;
                                setShowReturnNoteModal(false);
                                setReturnNote("");
                                setSelectedReturnItems([]);
                                setReturnItemQuantities({});
                                setReturnItemSplitQty({});
                                setReturnModalOrderLines([]);
                                setReturnSubmitLoading(false);
                                if (txn) openDeliveryVerification(txn);
                              }}
                              activeOpacity={0.7}
                            >
                              <Text style={{ fontSize: 13, fontWeight: "600", color: "#9C45F7" }}>Verify received items</Text>
                            </TouchableOpacity>
                          </View>
                        ) : null}

                        {needsMixedQtyPicker ? (
                          <View style={{ marginTop: 8, marginLeft: 26 }}>
                            <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 6 }}>{qtyLabels.mixedIntro}</Text>
                            <ReturnModalQtyStepper
                              label={qtyLabels.leftShort}
                              value={split.shipped}
                              max={Math.min(caps.maxReturnShippedQty, Math.max(0, caps.remainingQty - split.unshipped))}
                              suffix={`up to ${caps.maxReturnShippedQty}`}
                              darkMode={darkMode}
                              onChange={(shipped) =>
                                setReturnItemSplitQty((prev) => ({
                                  ...prev,
                                  [itemId]: normalizeReturnItemSplitQty({ ...split, shipped }, caps),
                                }))
                              }
                            />
                            <ReturnModalQtyStepper
                              label={qtyLabels.notLeftShort}
                              value={split.unshipped}
                              max={Math.min(caps.maxCancelUnshippedQty, Math.max(0, caps.remainingQty - split.shipped))}
                              suffix={`up to ${caps.maxCancelUnshippedQty}`}
                              darkMode={darkMode}
                              onChange={(unshipped) =>
                                setReturnItemSplitQty((prev) => ({
                                  ...prev,
                                  [itemId]: normalizeReturnItemSplitQty({ ...split, unshipped }, caps),
                                }))
                              }
                            />
                          </View>
                        ) : null}

                        {needsSimpleQtyPicker ? (
                          <View style={{ marginTop: 8, marginLeft: 26 }}>
                            <ReturnModalQtyStepper
                              label={caps.allUnshipped ? qtyLabels.notLeftSimple : qtyLabels.leftSimple}
                              value={caps.allUnshipped ? split.unshipped : split.shipped}
                              max={simplePickerMax}
                              suffix={`of ${simplePickerMax}`}
                              darkMode={darkMode}
                              onChange={(qty) =>
                                setReturnItemSplitQty((prev) => ({
                                  ...prev,
                                  [itemId]: caps.allUnshipped ? { shipped: 0, unshipped: qty } : { shipped: qty, unshipped: 0 },
                                }))
                              }
                            />
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                </ScrollView>

                {/* Note input */}
                <Text style={{ fontSize: 14, color: darkMode ? "#ccc" : "#555", marginBottom: 8 }}>Reason for return:</Text>
                <TextInput
                  style={{
                    borderWidth: 1,
                    borderColor: "#ddd",
                    borderRadius: 8,
                    padding: 12,
                    fontSize: 14,
                    minHeight: 80,
                    textAlignVertical: "top",
                    backgroundColor: darkMode ? "#3a3a3a" : "#f9f9f9",
                    color: darkMode ? "#fff" : "#333",
                    marginBottom: 16,
                  }}
                  placeholder='Enter return reason...'
                  placeholderTextColor={darkMode ? "#888" : "#aaa"}
                  multiline
                  value={returnNote}
                  onChangeText={setReturnNote}
                />

                {selectedReturnItems.length === 0 && <Text style={{ color: "#B71C1C", fontSize: 12, marginBottom: 8, textAlign: "center" }}>Please select at least one item to return.</Text>}

                {(() => {
                  const orderUid = resolveListRowOrderUid(receiptTransaction);
                  const returnModalSaleRow = findSaleRowInPurchaseList(transactionData, orderUid) || receiptOrderDetail?.sale || null;
                  const selectableLines = buildReturnModalSelectableLines(
                    returnModalOrderLines,
                    returnModalReceiptData,
                    getExistingReturnRowsForOrder(transactionData, orderUid, [receiptOrderDetail?.sale, receiptOrderDetail]),
                    returnModalSaleRow,
                    receiptOrderDetail,
                  );
                  const lineById = Object.fromEntries(selectableLines.map((line) => [line.itemId, line]));
                  const hasInvalidQty = selectedReturnItems.some((id) => {
                    const row = lineById[id];
                    if (!row || !row.returnEligible || row.remainingQty <= 0) return true;
                    const split = returnItemSplitQty[id] || initialReturnItemSplitQty(row);
                    return !isReturnItemSplitValid(row, split);
                  });
                  const canSubmitReturn = selectedReturnItems.length > 0 && !hasInvalidQty && !returnModalLoading && !returnSubmitLoading;

                  return (
                    <View style={{ flexDirection: "row", gap: 12 }}>
                      <TouchableOpacity
                        style={[styles.receiveItemModalButton, styles.receiveItemNoButton, darkMode && styles.darkCancelButton]}
                        disabled={returnSubmitLoading}
                        onPress={() => {
                          if (returnSubmitLoading) return;
                          setShowReturnNoteModal(false);
                          setReturnNote("");
                          setSelectedReturnItems([]);
                          setReturnItemQuantities({});
                          setReturnItemSplitQty({});
                          setReturnModalOrderLines([]);
                          setReturnSubmitLoading(false);
                        }}
                      >
                        <Text style={[styles.receiveItemModalButtonText, styles.receiveItemNoButtonText, darkMode && styles.darkCancelButtonText]}>Cancel</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.receiveItemModalButton, { backgroundColor: canSubmitReturn ? "#B71C1C" : "#ccc" }]}
                        disabled={!canSubmitReturn}
                        onPress={async () => {
                          const transactionReturnItems = [];
                          for (const id of selectedReturnItems) {
                            const row = lineById[id];
                            if (!row || !row.returnEligible || row.remainingQty <= 0) {
                              Alert.alert("Item not eligible", row?.returnIneligibleReason || "This item cannot be returned.");
                              return;
                            }
                            if (!row.transactionItemUid) {
                              Alert.alert("Error", "Order line is missing ti_uid. Cannot submit return.");
                              return;
                            }
                            const split = returnItemSplitQty[id] || initialReturnItemSplitQty(row);
                            if (!isReturnItemSplitValid(row, split)) {
                              Alert.alert("Invalid quantities", "Please enter valid quantities for each group.");
                              return;
                            }
                            transactionReturnItems.push(buildTransactionReturnItemPayload(row, split));
                          }
                          if (transactionReturnItems.length === 0) {
                            Alert.alert("Error", "Could not build return items.");
                            return;
                          }
                          const { cancelOnly } = resolveReturnRequestCancelFlags(transactionReturnItems);
                          setReturnSubmitLoading(true);
                          try {
                            const ok = await handleReturnRequest(receiptTransaction, returnNote, transactionReturnItems, {
                              cancel_unshipped: cancelOnly,
                              cancel_only: cancelOnly,
                            });
                            if (!ok) return;
                            setShowReturnNoteModal(false);
                            setReturnNote("");
                            setSelectedReturnItems([]);
                            setReturnItemQuantities({});
                            setReturnItemSplitQty({});
                            setReturnModalOrderLines([]);
                          } finally {
                            setReturnSubmitLoading(false);
                          }
                        }}
                      >
                        <Text style={styles.receiveItemModalButtonText}>Submit</Text>
                      </TouchableOpacity>
                    </View>
                  );
                })()}
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* Confirm Receipt Note Modal — note stored on sale; ECTEST/PMTEST selects test Stripe account */}
      <Modal
        animationType='fade'
        transparent={true}
        visible={showConfirmReceiptNoteModal}
        onRequestClose={() => {
          if (returnDetailAccepting) return;
          setShowConfirmReceiptNoteModal(false);
          setConfirmReceiptNote("");
          setPendingConfirmReceipt(null);
        }}
      >
        <View style={[styles.receiveItemModalOverlay, darkMode && styles.darkModalOverlay]}>
          <View style={[styles.receiveItemModalContent, darkMode && styles.darkModalContent]}>
            <Text style={[styles.receiveItemModalHeader, { color: "#18884A" }, darkMode && styles.darkTitle]}>Confirm Receipt</Text>
            <Text style={{ fontSize: 14, color: darkMode ? "#ccc" : "#555", marginBottom: 8 }}>
              Add a note for this return (optional). Enter ECTEST or PMTEST to refund on a test Stripe account; otherwise EC (live) is used.
            </Text>
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: "#ddd",
                borderRadius: 8,
                padding: 12,
                fontSize: 14,
                minHeight: 80,
                textAlignVertical: "top",
                backgroundColor: darkMode ? "#3a3a3a" : "#f9f9f9",
                color: darkMode ? "#fff" : "#333",
                marginBottom: 16,
              }}
              placeholder='e.g. Item received in good condition — or ECTEST'
              placeholderTextColor={darkMode ? "#888" : "#aaa"}
              multiline
              value={confirmReceiptNote}
              onChangeText={setConfirmReceiptNote}
            />
            <View style={{ flexDirection: "row", gap: 12 }}>
              <TouchableOpacity
                style={[styles.receiveItemModalButton, styles.receiveItemNoButton, darkMode && styles.darkCancelButton]}
                disabled={returnDetailAccepting}
                onPress={() => {
                  setShowConfirmReceiptNoteModal(false);
                  setConfirmReceiptNote("");
                  setPendingConfirmReceipt(null);
                }}
              >
                <Text style={[styles.receiveItemModalButtonText, styles.receiveItemNoButtonText, darkMode && styles.darkCancelButtonText]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.receiveItemModalButton, { backgroundColor: "#18884A" }, returnDetailAccepting && { opacity: 0.6 }]}
                disabled={returnDetailAccepting}
                onPress={submitConfirmReceiptWithNote}
              >
                {returnDetailAccepting ? <ActivityIndicator size='small' color='#fff' /> : <Text style={[styles.receiveItemModalButtonText, { color: "#fff" }]}>Confirm & refund</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Blocking overlay while confirm + inventory/sales refresh completes */}
      <Modal animationType='fade' transparent visible={returnDetailAccepting} onRequestClose={() => {}}>
        <View style={[styles.receiveItemModalOverlay, darkMode && styles.darkModalOverlay]}>
          <View style={[styles.receiveItemModalContent, darkMode && styles.darkModalContent, { alignItems: "center", maxWidth: 340 }]}>
            <ActivityIndicator size='large' color='#18884A' />
            <Text style={[styles.receiveItemModalHeader, { color: "#18884A", marginTop: 16, marginBottom: 8, textAlign: "center" }, darkMode && styles.darkTitle]}>Confirming return…</Text>
            <Text style={{ fontSize: 14, color: darkMode ? "#ccc" : "#555", textAlign: "center", lineHeight: 20 }}>Updating inventory and sales totals. Please wait a moment.</Text>
          </View>
        </View>
      </Modal>

      {/* Record tax paid (remittance) modal */}
      <Modal animationType='fade' transparent={true} visible={showTaxRemitModal} onRequestClose={() => !taxRemitSubmitting && setShowTaxRemitModal(false)}>
        <View style={[styles.receiveItemModalOverlay, darkMode && styles.darkModalOverlay]}>
          <View style={[styles.receiveItemModalContent, darkMode && styles.darkModalContent]}>
            <Text style={[styles.receiveItemModalHeader, darkMode && styles.darkTitle]}>Record tax paid</Text>
            <Text style={{ fontSize: 14, color: darkMode ? "#ccc" : "#555", marginBottom: 8 }}>
              Enter how much sales tax you already remitted. This reduces taxes owed (does not charge your wallet).
            </Text>
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: "#ddd",
                borderRadius: 8,
                padding: 12,
                fontSize: 16,
                backgroundColor: darkMode ? "#3a3a3a" : "#f9f9f9",
                color: darkMode ? "#fff" : "#333",
                marginBottom: 16,
              }}
              placeholder='0.00'
              placeholderTextColor={darkMode ? "#888" : "#aaa"}
              keyboardType='decimal-pad'
              value={taxRemitAmount}
              onChangeText={setTaxRemitAmount}
              editable={!taxRemitSubmitting}
            />
            <View style={{ flexDirection: "row", gap: 12 }}>
              <TouchableOpacity
                style={[styles.receiveItemModalButton, styles.receiveItemNoButton, darkMode && styles.darkCancelButton]}
                disabled={taxRemitSubmitting}
                onPress={() => {
                  setShowTaxRemitModal(false);
                  setTaxRemitAmount("");
                }}
              >
                <Text style={[styles.receiveItemModalButtonText, styles.receiveItemNoButtonText, darkMode && styles.darkCancelButtonText]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.receiveItemModalButton, styles.taxRemitConfirmButton, taxRemitSubmitting && styles.taxRemitButtonDisabled]}
                disabled={taxRemitSubmitting}
                onPress={submitTaxRemit}
              >
                {taxRemitSubmitting ? <ActivityIndicator color='#fff' /> : <Text style={styles.taxRemitButtonText}>Confirm</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal animationType='fade' transparent={true} visible={showDeclineNoteModal} onRequestClose={() => setShowDeclineNoteModal(false)}>
        <View style={[styles.receiveItemModalOverlay, darkMode && styles.darkModalOverlay]}>
          <View style={[styles.receiveItemModalContent, darkMode && styles.darkModalContent]}>
            <Text style={[styles.receiveItemModalHeader, { color: "#B71C1C" }, darkMode && styles.darkTitle]}>Decline Reason</Text>
            <Text style={{ fontSize: 14, color: darkMode ? "#ccc" : "#555", marginBottom: 8 }}>Provide a reason for declining this return (optional):</Text>
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: "#ddd",
                borderRadius: 8,
                padding: 12,
                fontSize: 14,
                minHeight: 80,
                textAlignVertical: "top",
                backgroundColor: darkMode ? "#3a3a3a" : "#f9f9f9",
                color: darkMode ? "#fff" : "#333",
                marginBottom: 16,
              }}
              placeholder='Enter decline reason...'
              placeholderTextColor={darkMode ? "#888" : "#aaa"}
              multiline
              value={declineNote}
              onChangeText={setDeclineNote}
            />
            <View style={{ flexDirection: "row", gap: 12 }}>
              <TouchableOpacity
                style={[styles.receiveItemModalButton, styles.receiveItemNoButton, darkMode && styles.darkCancelButton]}
                onPress={() => {
                  setShowDeclineNoteModal(false);
                  setDeclineNote("");
                  setPendingDeclineIdx(null);
                }}
              >
                <Text style={[styles.receiveItemModalButtonText, styles.receiveItemNoButtonText, darkMode && styles.darkCancelButtonText]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.receiveItemModalButton, { backgroundColor: "#B71C1C" }]}
                onPress={async () => {
                  const idx = pendingDeclineIdx;
                  const orderUid = returnDetailModal.orderUid || returnDetailModal.transactionUid;
                  const saleUid = String(orderUid || "").trim();
                  const trrUid = String(returnDetailModal.trrUid || "").trim();
                  const trrUids = normalizeTrrUidList(returnDetailModal.trrUids, trrUid, returnDetailModal.sourceReturnRow);
                  setReturnDetailDeclining(true);
                  try {
                    const outcome = await handleReturnDecline(saleUid, declineNote, saleUid, trrUid || null, trrUids);
                    if (outcome?.ok) {
                      setReturnConfirmResult(outcome.result || outcome);
                      try {
                        const sellerId = String(returnDetailModal.sellerId || "").trim();
                        const ctx = sellerId
                          ? buildSellerOrderDetailFetchContext(sellerId, selectedAccount)
                          : selectedAccount !== "personal"
                            ? buildSellerOrderDetailFetchContext(selectedAccount || primaryBusinessUid, selectedAccount)
                            : {};
                        if (saleUid) {
                          const refreshed = await fetchOrderDetailApi(saleUid, ctx);
                          setReturnDetailModal((prev) => (prev.visible ? { ...prev, orderDetail: refreshed } : prev));
                        }
                      } catch (_) {
                        /* rely on account-screen refresh */
                      }
                      if (selectedAccountRef.current && selectedAccountRef.current !== "personal") {
                        try {
                          await refreshAccountScreenBusiness();
                        } catch (_) {}
                      } else {
                        try {
                          markAccountScreenPersonalDirty();
                          await refreshAccountScreenPersonal();
                        } catch (_) {}
                      }
                      setShowDeclineNoteModal(false);
                      setDeclineNote("");
                      setPendingDeclineIdx(null);
                    }
                  } finally {
                    setReturnDetailDeclining(false);
                  }
                }}
              >
                <Text style={styles.receiveItemModalButtonText}>Confirm Decline</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Receive Item Confirmation Modal - for Seeking/Business + Pending transactions */}
      <Modal animationType='fade' transparent={true} visible={showReceiveItemModal} onRequestClose={resetDeliveryVerificationModal}>
        <View style={[styles.receiveItemModalOverlay, darkMode && styles.darkModalOverlay]}>
          <View style={[styles.receiveItemModalContent, darkMode && styles.darkModalContent, { maxHeight: "80%" }]}>
            <Text style={[styles.receiveItemModalHeader, darkMode && styles.darkTitle]}>Delivery Verification</Text>
            <Text style={[styles.receiveItemModalTitle, darkMode && styles.darkTitle]}>Select shipped item(s) you have received:</Text>

            {deliveryVerificationLoading ? (
              <ActivityIndicator size='small' color='#9C45F7' style={{ marginVertical: 24 }} />
            ) : (
              <ScrollView style={{ maxHeight: 260, marginBottom: 16 }}>
                {(() => {
                  const verifyOrderUid = resolveListRowOrderUid(pendingTransactionForConfirm);
                  const returnRowsForVerify = getExistingReturnRowsForOrder(transactionData, verifyOrderUid);
                  return deliveryVerificationReceiptData.map((item, index) => {
                    const itemId = String(index);
                    const isSelected = selectedReceivedItems.includes(itemId);
                    const lineUnits = resolveEffectiveUnits({
                      line: item,
                      orderUnits: deliveryVerificationOrderUnits,
                      listSaleRow: pendingTransactionForConfirm,
                      sale: pendingTransactionForConfirm,
                    });
                    const purchasedQty = parseNonNegativeInt(lineUnits?.purchased_qty) ?? getReceiptLineQty(item);
                    const alreadyReceivedQty = lineUnits ? (parseNonNegativeInt(lineUnits.verified_qty) ?? 0) : getPreviouslyReceivedQty(item);
                    const cancelledQty = lineUnits
                      ? (parseNonNegativeInt(lineUnits.cancelled_pre_ship_qty) ?? 0) + (parseNonNegativeInt(lineUnits.returned_unshipped_completed_qty) ?? 0)
                      : getLineCancelledFromShipQty(item);
                    const remainingQty = lineUnits ? Math.max(0, (parseNonNegativeInt(lineUnits.purchased_qty) ?? purchasedQty) - alreadyReceivedQty - cancelledQty) : getRemainingQtyToReceive(item);
                    const verifiableQty = getVerifiableReceiveRemaining(item, pendingTransactionForConfirm, returnRowsForVerify, deliveryVerificationOrderUnits);
                    const fullyReceived = remainingQty <= 0;
                    const awaitingShipment = !fullyReceived && verifiableQty <= 0;
                    const canSelect = canSelectReceiptLineForVerification(item, pendingTransactionForConfirm, returnRowsForVerify, deliveryVerificationOrderUnits);
                    const receivedQty = receivedItemQuantities[itemId] ?? verifiableQty;
                    const needsQtyPicker = isSelected && verifiableQty > 1;
                    const unitsContext = {
                      orderUnits: deliveryVerificationOrderUnits,
                      listSaleRow: pendingTransactionForConfirm,
                      sale: pendingTransactionForConfirm,
                    };
                    const shipDisplay = formatLineFulfillmentDisplay(item, unitsContext);
                    const shippedQty = lineUnits ? (parseNonNegativeInt(lineUnits.shipped_qty) ?? 0) : getLineShippedQty(item);
                    const cancelNote = shipDisplay.cancelNote || (cancelledQty > 0 ? `${cancelledQty}/${purchasedQty} cancelled` : "");
                    const showShipMeta =
                      orderNeedsShipping(item) ||
                      orderNeedsShipping(pendingTransactionForConfirm) ||
                      lineUnits != null ||
                      listRowHasExplicitShippingProgress(item) ||
                      shippedQty > 0 ||
                      cancelledQty > 0 ||
                      awaitingShipment ||
                      (shipDisplay.statusLabel && shipDisplay.statusLabel !== "—");

                    const shipStatusText = formatDeliveryVerificationLineStatus(item, pendingTransactionForConfirm, verifiableQty, deliveryVerificationOrderUnits);
                    const trackingLines =
                      !awaitingShipment && shipDisplay.trackingPairs?.length
                        ? shipDisplay.trackingPairs
                        : !awaitingShipment && shipDisplay.trackingLabel && shipDisplay.trackingLabel !== "—"
                          ? shipDisplay.trackingLabel
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean)
                          : [];
                    const shipMetaSubtextStyle = { fontSize: 11, color: darkMode ? "#aaa" : "#666", marginTop: 2 };

                    return (
                      <View
                        key={itemId}
                        style={{
                          paddingVertical: 8,
                          paddingHorizontal: 4,
                          borderBottomWidth: 1,
                          borderBottomColor: darkMode ? "#444" : "#eee",
                          opacity: fullyReceived || awaitingShipment ? 0.45 : 1,
                        }}
                      >
                        <TouchableOpacity
                          disabled={!canSelect}
                          style={{ flexDirection: "row", alignItems: "center" }}
                          onPress={() => {
                            if (!canSelect) return;
                            if (isSelected) {
                              setSelectedReceivedItems((prev) => prev.filter((id) => id !== itemId));
                              setReceivedItemQuantities((prev) => {
                                const next = { ...prev };
                                delete next[itemId];
                                return next;
                              });
                            } else {
                              setSelectedReceivedItems((prev) => [...prev, itemId]);
                              setReceivedItemQuantities((prev) => ({ ...prev, [itemId]: verifiableQty }));
                            }
                          }}
                          activeOpacity={0.7}
                        >
                          <Ionicons
                            name={fullyReceived ? "checkbox" : isSelected ? "checkbox" : "square-outline"}
                            size={18}
                            color={fullyReceived || isSelected ? "#9C45F7" : awaitingShipment ? "#aaa" : "#555"}
                            style={{ marginRight: 8 }}
                          />
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 13, color: darkMode ? "#fff" : "#333" }}>
                              {item.bs_service_name || "Item"} — ${parseFloat(item.ti_bs_cost || 0).toFixed(2)} x {purchasedQty}
                            </Text>
                            {showShipMeta ? (
                              <View style={{ marginTop: 2 }}>
                                <Text style={shipMetaSubtextStyle}>
                                  {shipStatusText}
                                  {cancelNote ? ` · ${cancelNote}` : ""}
                                </Text>
                                {trackingLines.map((line, trackingIdx) => (
                                  <Text key={`${itemId}-tracking-${trackingIdx}`} style={shipMetaSubtextStyle}>
                                    {line}
                                  </Text>
                                ))}
                              </View>
                            ) : null}
                          </View>
                          {fullyReceived ? (
                            <Text style={{ fontSize: 11, color: "#9C45F7", marginLeft: 4 }}>{alreadyReceivedQty > 0 ? "Received" : cancelledQty >= purchasedQty ? "Cancelled" : "Shipped"}</Text>
                          ) : awaitingShipment ? (
                            <Text style={{ fontSize: 11, color: "#E65100", marginLeft: 4 }}>Awaiting ship</Text>
                          ) : alreadyReceivedQty > 0 || (shippedQty > 0 && shippedQty < purchasedQty) ? (
                            <Text style={{ fontSize: 11, color: "#888", marginLeft: 4 }}>{verifiableQty} to verify</Text>
                          ) : null}
                        </TouchableOpacity>

                        {needsQtyPicker && (
                          <View style={{ marginTop: 8, marginLeft: 26 }}>
                            <Text style={{ fontSize: 12, color: darkMode ? "#ccc" : "#555", marginBottom: 6 }}>How many did you receive?</Text>
                            <View style={{ flexDirection: "row", alignItems: "center" }}>
                              <TouchableOpacity
                                style={{
                                  width: 36,
                                  height: 36,
                                  borderRadius: 8,
                                  borderWidth: 1,
                                  borderColor: darkMode ? "#555" : "#ccc",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  backgroundColor: darkMode ? "#3a3a3a" : "#f5f5f5",
                                }}
                                onPress={() =>
                                  setReceivedItemQuantities((prev) => ({
                                    ...prev,
                                    [itemId]: Math.max(1, (prev[itemId] ?? verifiableQty) - 1),
                                  }))
                                }
                              >
                                <Text style={{ fontSize: 18, color: darkMode ? "#fff" : "#333" }}>−</Text>
                              </TouchableOpacity>
                              <TextInput
                                style={{
                                  width: 48,
                                  marginHorizontal: 10,
                                  borderWidth: 1,
                                  borderColor: darkMode ? "#555" : "#ccc",
                                  borderRadius: 8,
                                  paddingVertical: 6,
                                  textAlign: "center",
                                  fontSize: 14,
                                  color: darkMode ? "#fff" : "#333",
                                  backgroundColor: darkMode ? "#3a3a3a" : "#fff",
                                }}
                                value={String(receivedQty)}
                                onChangeText={(t) => {
                                  const digits = t.replace(/[^0-9]/g, "");
                                  const n = digits === "" ? "" : parseInt(digits, 10);
                                  setReceivedItemQuantities((prev) => ({
                                    ...prev,
                                    [itemId]: n === "" ? "" : Math.min(verifiableQty, Math.max(1, n)),
                                  }));
                                }}
                                keyboardType='number-pad'
                                maxLength={4}
                              />
                              <TouchableOpacity
                                style={{
                                  width: 36,
                                  height: 36,
                                  borderRadius: 8,
                                  borderWidth: 1,
                                  borderColor: darkMode ? "#555" : "#ccc",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  backgroundColor: darkMode ? "#3a3a3a" : "#f5f5f5",
                                }}
                                onPress={() =>
                                  setReceivedItemQuantities((prev) => ({
                                    ...prev,
                                    [itemId]: Math.min(verifiableQty, (prev[itemId] ?? verifiableQty) + 1),
                                  }))
                                }
                              >
                                <Text style={{ fontSize: 18, color: darkMode ? "#fff" : "#333" }}>+</Text>
                              </TouchableOpacity>
                              <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#666", marginLeft: 8 }}>of {verifiableQty} shipped</Text>
                            </View>
                          </View>
                        )}
                      </View>
                    );
                  });
                })()}
              </ScrollView>
            )}

            {selectedReceivedItems.length === 0 && !deliveryVerificationLoading ? (
              <Text style={{ color: "#9C45F7", fontSize: 12, marginBottom: 12, textAlign: "center" }}>
                {deliveryVerificationReceiptData.some((line) =>
                  canSelectReceiptLineForVerification(
                    line,
                    pendingTransactionForConfirm,
                    getExistingReturnRowsForOrder(transactionData, resolveListRowOrderUid(pendingTransactionForConfirm)),
                    deliveryVerificationOrderUnits,
                  ),
                )
                  ? "Please select at least one shipped item you received."
                  : deliveryVerificationReceiptData.length > 0 && deliveryVerificationReceiptData.every((line) => getRemainingQtyToReceive(line) <= 0)
                    ? "All receivable items on this order have been verified."
                    : "No shipped items available to verify yet."}
              </Text>
            ) : null}

            {(() => {
              const verifyOrderUid = resolveListRowOrderUid(pendingTransactionForConfirm);
              const returnRowsForVerify = getExistingReturnRowsForOrder(transactionData, verifyOrderUid);
              const hasInvalidQty = selectedReceivedItems.some((id) => {
                const index = parseInt(id, 10);
                const item = deliveryVerificationReceiptData[index];
                if (!item) return true;
                const verifiableQty = getVerifiableReceiveRemaining(item, pendingTransactionForConfirm, returnRowsForVerify, deliveryVerificationOrderUnits);
                if (verifiableQty <= 0) return true;
                const raw = receivedItemQuantities[id];
                const n = typeof raw === "number" ? raw : parseInt(String(raw), 10);
                if (verifiableQty > 1) {
                  return !Number.isFinite(n) || n < 1 || n > verifiableQty;
                }
                return false;
              });
              const canConfirmReceived = selectedReceivedItems.length > 0 && !hasInvalidQty && !deliveryVerificationLoading;

              return (
                <View style={styles.receiveItemModalButtons}>
                  <TouchableOpacity
                    style={[styles.receiveItemModalButton, styles.receiveItemNoButton, darkMode && styles.darkCancelButton]}
                    onPress={resetDeliveryVerificationModal}
                    disabled={confirmingDelivery}
                  >
                    <Text style={[styles.receiveItemModalButtonText, styles.receiveItemNoButtonText, darkMode && styles.darkCancelButtonText]}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.receiveItemModalButton, styles.receiveItemYesButton, !canConfirmReceived && { opacity: 0.5 }]}
                    disabled={!canConfirmReceived || confirmingDelivery}
                    onPress={() => {
                      const transactionUid = pendingTransactionForConfirm?.transaction_uid;
                      if (!transactionUid) return;

                      const deliveryVerificationItems = [];
                      for (const id of selectedReceivedItems) {
                        const index = parseInt(id, 10);
                        const item = deliveryVerificationReceiptData[index];
                        if (!item) continue;
                        const transaction_item_uid = getReceiptLineTransactionItemUid(item);
                        if (!transaction_item_uid) {
                          Alert.alert("Error", "Receipt line is missing a transaction item id (ti_uid or ti_bs_id). Cannot confirm delivery.");
                          return;
                        }
                        const verifiableQty = getVerifiableReceiveRemaining(item, pendingTransactionForConfirm, returnRowsForVerify, deliveryVerificationOrderUnits);
                        if (verifiableQty <= 0) {
                          Alert.alert("Not shipped yet", "You can only verify items after the seller has marked them shipped.");
                          return;
                        }
                        const raw = receivedItemQuantities[id];
                        const received_quantity = verifiableQty > 1 ? (typeof raw === "number" ? raw : parseInt(String(raw), 10) || 1) : Math.min(1, verifiableQty);
                        if (received_quantity < 1 || received_quantity > verifiableQty) continue;
                        deliveryVerificationItems.push({ transaction_item_uid, received_quantity });
                      }

                      if (deliveryVerificationItems.length === 0) {
                        Alert.alert("Error", "Could not build delivery verification items.");
                        return;
                      }

                      const allItemsFullyReceived = areAllReceiptLinesFullyReceived(deliveryVerificationReceiptData, selectedReceivedItems, receivedItemQuantities);
                      confirmDeliveryVerification(transactionUid, deliveryVerificationItems, allItemsFullyReceived);
                    }}
                  >
                    {confirmingDelivery ? <ActivityIndicator size='small' color='#fff' /> : <Text style={styles.receiveItemModalButtonText}>Confirm</Text>}
                  </TouchableOpacity>
                </View>
              );
            })()}
          </View>
        </View>
      </Modal>

      {/* Product Sales Detail Modal */}
      <Modal animationType='fade' transparent={true} visible={productSalesModal.visible} onRequestClose={closeProductSalesModal}>
        <View style={[styles.productSalesModalOverlay, darkMode && styles.darkModalOverlay]}>
          <View style={[styles.productSalesModalContent, darkMode && styles.darkModalContent]}>
            <Text style={[styles.productSalesModalTitle, darkMode && styles.darkTitle]}>Product Summary</Text>
            <Text style={[styles.productSalesModalSubtitle, darkMode && { color: "#aaa" }]}>
              {productSalesModal.product?.productName || "Product"} · {productSalesModal.product?.productUid || "—"}
            </Text>

            {(() => {
              if (productSalesModal.loading || (selectedAccount !== "personal" && businessTransactionLoading)) {
                return <ActivityIndicator size='large' color='#18884A' style={{ marginVertical: 24 }} />;
              }
              // Product Sales summary uses sales.products (no embedded sales[]). Order rows come from
              // businessSellerTransactionList filtered by productUid — same source as ORDERS after ship refresh.
              const productSummaryRows = buildProductSalesOrderRows(productSalesModal.product, businessSellerTransactionList, sellerOrderBountyRows);
              if (!productSummaryRows.length) {
                return <Text style={[styles.noDataText, darkMode && { color: "#aaa" }]}>No orders recorded for this product yet.</Text>;
              }
              return (
                <ProductSummaryOrdersTable
                  rows={productSummaryRows}
                  darkMode={darkMode}
                  onOrderPress={(row) => openOrderDetail(row, { isSellerView: true })}
                  onReturnPress={(row) => openReturnDetails(row, { isSellerView: true })}
                />
              );
            })()}

            <TouchableOpacity onPress={closeProductSalesModal} style={styles.productSalesModalCloseButton}>
              <Text style={styles.productSalesModalCloseButtonText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <OrderDetailModal
        visible={orderDetailModal.visible}
        onClose={closeOrderDetailModal}
        orderUid={orderDetailModal.orderUid}
        orderDetail={orderDetailModal.orderDetail}
        loading={orderDetailModal.loading}
        error={orderDetailModal.error}
        isSellerView={orderDetailModal.isSellerView}
        darkMode={darkMode}
        onSaveFulfillment={saveOrderFulfillmentUpdates}
        bountyPaidFallback={orderDetailModal.bountyPaidFallback}
        walletLedgerEntries={orderDetailModal.walletLedgerEntries}
        highlightLedgerEntryId={orderDetailModal.highlightLedgerEntryId}
        bountyRows={resolveOrderDetailBountyRows(
          orderDetailModal.isSellerView,
          selectedAccount,
          bountyData,
          businessBountyData,
          sellerTxData,
          businessSellerTransactionList,
          orderDetailModal.orderDetail?.sale?.transaction_uid,
        )}
        sellerTransactionRows={sellerTxData}
        purchaseListRow={orderDetailModal.purchaseListRow}
      />

      <ReturnDetailsModal
        visible={returnDetailModal.visible}
        onClose={closeReturnDetailModal}
        orderUid={returnDetailModal.orderUid}
        orderDetail={returnDetailModal.orderDetail}
        loading={returnDetailModal.loading}
        error={returnDetailModal.error}
        darkMode={darkMode}
        isSellerView={returnDetailModal.isSellerView}
        trrUid={returnDetailModal.trrUid || null}
        trrUids={returnDetailModal.trrUids || []}
        returnTxnUid={returnDetailModal.returnTxnUid || null}
        sourceReturnRow={returnDetailModal.sourceReturnRow || null}
        lineScope={returnDetailModal.lineScope || null}
        statusOverride={{}}
        bountyRows={returnDetailBountyRows}
        bountyPaidFallback={returnDetailModal.bountyPaidFallback}
        refundTotalFallback={returnDetailModal.refundTotalFallback}
        receivedItemKeys={returnReceivedItemKeys}
        onToggleReceivedItem={(itemKey) => {
          setReturnReceivedItemKeys((prev) => (prev.includes(itemKey) ? prev.filter((key) => key !== itemKey) : [...prev, itemKey]));
        }}
        restockCandidates={returnDetailRestockCandidates}
        restockQtyByKey={returnRestockQtyByKey}
        onRestockQtyChange={(itemKey, qty) => {
          setReturnRestockQtyByKey((prev) => ({ ...prev, [itemKey]: qty }));
        }}
        onRestockFillAll={() => {
          setReturnRestockQtyByKey((prev) => {
            const next = { ...prev };
            for (const candidate of returnDetailRestockCandidates) {
              next[candidate.key] = candidate.maxQty;
            }
            return next;
          });
        }}
        onRestockClearAll={() => {
          setReturnRestockQtyByKey((prev) => {
            const next = { ...prev };
            for (const candidate of returnDetailRestockCandidates) {
              next[candidate.key] = 0;
            }
            return next;
          });
        }}
        confirming={returnDetailAccepting}
        declining={returnDetailDeclining}
        confirmResult={returnConfirmResult}
        onConfirmReceipt={async () => {
          const saleUid = returnDetailModal.orderUid || returnDetailModal.transactionUid;
          const returnScope = {
            trrUid: returnDetailModal.trrUid || null,
            trrUids: returnDetailModal.trrUids || [],
            returnTxnUid: returnDetailModal.returnTxnUid || null,
            sourceReturnRow: returnDetailModal.sourceReturnRow || null,
            lineScope: resolveReturnListRowProductScope(returnDetailModal.sourceReturnRow || null),
          };
          const returnItems = buildReturnDetailDisplayItems(returnDetailModal.orderDetail, returnDetailBountyRows, returnScope, null, {
            isSellerView: returnDetailModal.isSellerView,
          });
          const splitInfo = analyzeReturnDetailSplit(returnItems);
          const returnReceiptItems = returnItems.filter((item) => item.returnKind === "return");
          const allReturnUnitsReceived = returnReceiptItems.length === 0 || returnReceiptItems.every((item) => returnReceivedItemKeys.includes(item.key));
          if (!saleUid) return;
          if (!splitInfo.cancelOnly && !allReturnUnitsReceived) return;
          const restockItems = buildRestockItemsPayload(returnDetailRestockCandidates, returnRestockQtyByKey);
          const receivedSplit = buildReturnReceivedSplitSummary(returnItems, returnReceivedItemKeys);
          openConfirmReceiptNoteModal({
            transactionUid: saleUid,
            orderUid: returnDetailModal.orderUid || saleUid,
            trrUid: returnDetailModal.trrUid || null,
            trrUids: returnDetailModal.trrUids || [],
            orderDetail: returnDetailModal.orderDetail,
            restockItems,
            receivedSplit,
          });
        }}
        onDecline={() => {
          setPendingDeclineIdx(null);
          setDeclineNote("");
          setShowDeclineNoteModal(true);
        }}
      />

      {/* Sales Detail Modal */}
      <Modal
        animationType='fade'
        transparent={true}
        visible={salesModal.visible}
        onRequestClose={() => setSalesModal({ visible: false, item: null, transactions: [], sellerLines: null, loading: false })}
      >
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", alignItems: "center" }}>
          <View style={{ backgroundColor: "#fff", borderRadius: 12, padding: 20, width: "90%", maxHeight: "80%" }}>
            <Text style={{ fontSize: 18, fontWeight: "700", marginBottom: 4, color: "#222" }}>{salesModal.item?.name}</Text>
            <Text style={{ fontSize: 13, color: "#888", marginBottom: 16 }}>
              {(() => {
                const saleCount = (salesModal.transactions || []).filter((row) => isSellerSaleListRow(row)).length;
                return saleCount ? `${saleCount} purchase${saleCount !== 1 ? "s" : ""}` : "No purchases yet";
              })()}
            </Text>

            {salesModal.loading ? (
              <ActivityIndicator size='large' color='#18884A' style={{ marginVertical: 24 }} />
            ) : salesModal.transactions?.length === 0 ? (
              <Text style={{ color: "#888", fontStyle: "italic" }}>No one has purchased this offering yet.</Text>
            ) : (
              <ProductSummaryOrdersTable
                rows={buildProductSalesOrderRows({ sales: salesModal.transactions || [] }, salesModal.sellerLines || sellerTxData, bountyData?.data || [])}
                darkMode={false}
                maxBodyHeight={360}
                onOrderPress={(row) => {
                  setSalesModal({ visible: false, item: null, transactions: [] });
                  openOrderDetail(row, { isSellerView: true });
                }}
                onReturnPress={(row) => {
                  setSalesModal({ visible: false, item: null, transactions: [] });
                  openReturnDetails(row, { isSellerView: true });
                }}
              />
            )}

            <TouchableOpacity
              onPress={() => setSalesModal({ visible: false, item: null, transactions: [], loading: false })}
              style={{ marginTop: 16, alignSelf: "center", paddingHorizontal: 32, paddingVertical: 10, backgroundColor: "#222", borderRadius: 8 }}
            >
              <Text style={{ color: "#fff", fontWeight: "600" }}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <FeedbackPopup visible={showFeedbackPopup} onClose={() => setShowFeedbackPopup(false)} pageName='Account' instructions={accountFeedbackInstructions} questions={accountFeedbackQuestions} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  darkContainer: {
    backgroundColor: "#1a1a1a",
  },
  contentContainer: { flex: 1, padding: 15 },
  scrollContentContainer: {
    paddingBottom: 120, // Extra padding to ensure content is visible above BottomNavBar
  },
  balanceContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 20,
  },
  walletBalanceRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 20,
  },
  walletBalanceLabelCol: {
    flex: 1,
    paddingRight: 12,
  },
  sectionLabel: { fontSize: 16, fontWeight: "600" },
  balanceAmount: { fontSize: 16, fontWeight: "600" },
  walletBalanceHint: { fontSize: 12, color: "#666", marginTop: 4, lineHeight: 16, flexShrink: 1 },
  balanceSectionBody: {
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  taxRemitButton: {
    marginTop: 8,
    backgroundColor: "#18884A",
    borderRadius: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  taxRemitConfirmButton: {
    flex: 1,
    backgroundColor: "#18884A",
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  taxRemitButtonDisabled: {
    opacity: 0.45,
  },
  taxRemitButtonText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 14,
  },
  // Collapsed header gap ≈ Connect Messages → Who Viewed (sectionHeader 8 + container 12 = 20).
  sectionContainer: { marginBottom: 12 },
  sectionTitle: { fontSize: 16, fontWeight: "600", marginBottom: 8 },
  sectionTitleRow: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  questionCircle: {
    width: 12,
    height: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#000",
    justifyContent: "center",
    alignItems: "center",
    marginLeft: 5,
  },
  questionMark: { fontSize: 8, fontWeight: "bold" },
  tableContainer: { backgroundColor: "transparent", paddingVertical: 6 },
  tableHeader: { flexDirection: "row", paddingVertical: 6 },
  tableHeaderText: { fontSize: 12, color: "#000" },
  tableRow: { flexDirection: "row", alignItems: "center", paddingVertical: 6 },
  salesTableDataPressable: { flex: 5.8, flexDirection: "row", alignItems: "center" },
  tableCell: { fontSize: 12 },
  transactionsContainer: { backgroundColor: "transparent", paddingVertical: 6, alignSelf: "stretch", width: "100%" },
  transactionHeaderRow: {
    flexDirection: "row",
    backgroundColor: "#18884A",
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 8,
    marginBottom: 2,
  },
  transactionRow: { flexDirection: "row", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#eee" },
  transactionDate: { width: 60, fontSize: 11, color: "#333" },
  transactionId: { width: 95, fontSize: 11, color: "#333" },
  transactionPurchaseType: { width: 90, fontSize: 11, color: "#333", paddingHorizontal: 2 },
  transactionBusiness: { flex: 1, fontSize: 11, color: "#333", paddingHorizontal: 4 },
  transactionPurchasedItem: { flex: 1, fontSize: 11, color: "#333", paddingHorizontal: 4 },
  transactionAmount: { width: 70, fontSize: 11, color: "#333", textAlign: "right" },
  transactionTotalBounty: { width: 62, fontSize: 11, color: "#333", textAlign: "right", paddingHorizontal: 2 },
  transactionSharePct: { width: 44, fontSize: 11, color: "#333", textAlign: "center", paddingHorizontal: 2 },
  transactionPaid: { width: 60, fontSize: 11, color: "#333", textAlign: "center" },
  transactionPaidCell: { width: 60, justifyContent: "center", alignItems: "center" },
  transactionDeliveredCell: { width: 96, justifyContent: "center", alignItems: "center", paddingHorizontal: 2 },
  transactionReceivedCell: { width: 72, justifyContent: "center", alignItems: "center", paddingHorizontal: 2 },
  transactionPaidText: { fontSize: 11, color: "#333", textAlign: "center" },
  pendingLink: { fontSize: 11, color: "#007AFF", textDecorationLine: "underline", textAlign: "center", marginTop: 2 },
  buyerStatusStack: { alignItems: "center", justifyContent: "center", gap: 2 },
  buyerStatusTracking: { fontSize: 10, color: "#666", textAlign: "center", maxWidth: 90 },
  purchaseStatusBadge: {
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 3,
    minWidth: 52,
    alignItems: "center",
  },
  purchaseStatusBadgeText: {
    fontSize: 10,
    fontWeight: "600",
    textAlign: "center",
  },
  // Header styles
  transactionHeaderDate: { width: 50, fontSize: 13, color: "#fff", fontWeight: "bold" },
  transactionHeaderId: { width: 100, fontSize: 13, color: "#fff", fontWeight: "bold" },
  transactionHeaderPurchaseType: { width: 90, fontSize: 13, color: "#fff", fontWeight: "bold", paddingHorizontal: 2 },
  transactionHeaderBusiness: { flex: 1, fontSize: 13, color: "#fff", fontWeight: "bold", paddingHorizontal: 4 },
  transactionHeaderPurchasedItem: { flex: 1, fontSize: 13, color: "#fff", fontWeight: "bold", paddingHorizontal: 4 },
  transactionHeaderAmount: { width: 70, fontSize: 13, color: "#fff", fontWeight: "bold", textAlign: "right" },
  transactionHeaderTotalBounty: { width: 62, fontSize: 13, color: "#fff", fontWeight: "bold", textAlign: "right", paddingHorizontal: 2 },
  transactionHeaderSharePct: { width: 44, fontSize: 13, color: "#fff", fontWeight: "bold", textAlign: "center", paddingHorizontal: 2 },
  transactionHeaderPaid: { width: 60, fontSize: 13, color: "#fff", fontWeight: "bold", textAlign: "center" },
  transactionHeaderDelivered: { width: 96, fontSize: 12, color: "#fff", fontWeight: "bold", textAlign: "center" },
  transactionHeaderReceived: { width: 72, fontSize: 12, color: "#fff", fontWeight: "bold", textAlign: "center" },
  centeredContainer: { flex: 1, justifyContent: "center", alignItems: "center" },

  bountyTotals: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 4,
    marginBottom: 8,
    backgroundColor: "#f5f5f5",
    borderRadius: 4,
  },
  bountyTotalText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#333",
    flexShrink: 1,
    minWidth: 0,
  },
  bountyTotalEarned: {
    textAlign: "right",
    marginLeft: "auto",
  },
  loadingText: {
    color: "#888",
  },
  errorText: {
    color: "red",
  },
  noDataText: {
    color: "#6f6e6e",
  },
  // Dropdown styles
  dropdownButton: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  dropdownArrow: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "bold",
  },
  dropdownMenu: {
    position: "absolute",
    top: 42,
    right: 0,
    backgroundColor: "#fff",
    borderRadius: 8,
    paddingVertical: 4,
    minWidth: 140,
    boxShadow: "0px 2px 4px rgba(0, 0, 0, 0.25)",
    ...(Platform.OS !== "web" && { elevation: 5 }),
    zIndex: 10000,
    pointerEvents: "auto",
  },
  dropdownItem: {
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  dropdownItemText: {
    fontSize: 15,
    color: "#333",
  },
  dropdownItemTextActive: {
    color: "#18884A",
    fontWeight: "600",
  },
  dropdownDivider: {
    height: 1,
    backgroundColor: "#e0e0e0",
    marginHorizontal: 8,
  },
  transactionHeaderQty: {
    width: 50,
    fontSize: 13,
    color: "#fff",
    fontWeight: "bold",
    textAlign: "center",
  },
  transactionQty: {
    width: 50,
    fontSize: 11,
    color: "#333",
    textAlign: "center",
  },
  purchaseMobileCard: {
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
    gap: 8,
  },
  purchaseMobileCardTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  purchaseMobileMeta: {
    flex: 1,
    fontSize: 12,
    color: "#666",
  },
  purchaseMobileAmount: {
    fontSize: 15,
    fontWeight: "600",
    color: "#333",
    textAlign: "right",
  },
  purchaseMobileItemWrap: {
    minWidth: 0,
  },
  purchaseMobileItem: {
    fontSize: 15,
    fontWeight: "600",
    color: "#333",
  },
  purchaseMobileSellerWrap: {
    minWidth: 0,
  },
  purchaseMobileIdWrap: {
    minWidth: 0,
  },
  purchaseMobileSellerLabel: {
    fontSize: 11,
    color: "#888",
    marginBottom: 2,
  },
  purchaseMobileSeller: {
    fontSize: 13,
    color: "#333",
  },
  purchaseMobileStatusRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 16,
    marginTop: 2,
  },
  purchaseMobileStatusGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
  },
  purchaseMobileStatusLabel: {
    fontSize: 11,
    color: "#888",
  },
  businessBountyTableHeader: {
    flexDirection: "row",
    backgroundColor: "#18884A",
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 8,
    marginBottom: 2,
    minWidth: 700, //ensures table stretches
    width: "100%",
    flex: 1,
  },
  businessBountyHeaderCell: {
    //width: 100, // Keep fixed width for horizontal scroll
    flex: 1,
    fontSize: 12,
    color: "#fff",
    fontWeight: "bold",
    paddingHorizontal: 2,
    textAlign: "center",
  },
  businessBountyTableRow: {
    flexDirection: "row",
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
    width: "100%",
    flex: 1,
  },
  businessBountyCell: {
    flex: 1,
    fontSize: 10,
    color: "#333",
    paddingHorizontal: 2,
    textAlign: "center",
  },
  productSalesTableHeader: {
    flexDirection: "row",
    backgroundColor: "#18884A",
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 8,
    marginBottom: 2,
    width: "100%",
  },
  productSalesHeaderCell: {
    flex: 1,
    fontSize: 12,
    color: "#fff",
    fontWeight: "bold",
    paddingHorizontal: 2,
    textAlign: "center",
  },
  productSalesHeaderCellProduct: {
    flex: 1.6,
    textAlign: "left",
    paddingLeft: 6,
  },
  productSalesTableRow: {
    flexDirection: "row",
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
    width: "100%",
    alignItems: "center",
  },
  productSalesCell: {
    flex: 1,
    fontSize: 11,
    color: "#333",
    paddingHorizontal: 2,
    textAlign: "center",
  },
  productSalesCellProduct: {
    flex: 1.6,
    textAlign: "left",
    paddingLeft: 6,
  },
  productSalesCellLink: {
    color: "#1a73e8",
    textDecorationLine: "underline",
  },
  productSalesModalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  productSalesModalContent: {
    backgroundColor: "#fff",
    borderRadius: 12,
    padding: 20,
    width: "96%",
    maxWidth: 960,
    maxHeight: "88%",
  },
  productSalesModalTitle: {
    fontSize: 22,
    fontWeight: "700",
    color: "#222",
    marginBottom: 4,
  },
  productSalesModalSubtitle: {
    fontSize: 13,
    color: "#888",
    marginBottom: 20,
  },
  productSalesDetailTableScroll: {
    flexGrow: 0,
  },
  productSalesDetailTable: {
    minWidth: 804,
  },
  productSalesDetailHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
    marginBottom: 4,
  },
  productSalesDetailHeaderRowDark: {
    borderBottomColor: "#444",
  },
  productSalesDetailHeaderCell: {
    fontSize: 12,
    fontWeight: "600",
    color: "#888",
    paddingHorizontal: 6,
  },
  productSalesDetailBodyScroll: {
    maxHeight: 320,
  },
  productSalesDetailDataRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 2,
  },
  productSalesDetailDataRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: "#f0f0f0",
  },
  productSalesDetailDataRowDark: {
    borderBottomColor: "#333",
  },
  productSalesDetailCell: {
    fontSize: 13,
    color: "#333",
    paddingHorizontal: 6,
  },
  productSalesDetailColOrder: {
    width: 118,
  },
  productSalesDetailColType: {
    width: 64,
  },
  productSalesDetailColPlacedBy: {
    width: 108,
  },
  productSalesDetailColDate: {
    width: 64,
  },
  productSalesDetailColQty: {
    width: 44,
    textAlign: "right",
  },
  productSalesDetailColTotal: {
    width: 96,
    textAlign: "right",
  },
  productSalesDetailColMoney: {
    width: 72,
    textAlign: "right",
  },
  productSalesDetailColStatus: {
    width: 104,
  },
  productSalesDetailColDaysOpen: {
    width: 76,
    textAlign: "right",
  },
  productSalesDetailTxnLink: {
    color: "#1a73e8",
    fontWeight: "500",
  },
  productSalesDetailOrderText: {
    fontWeight: "700",
    color: "#222",
  },
  productSalesDetailStatusCell: {
    alignItems: "center",
    justifyContent: "center",
  },
  productSalesDetailStatusBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    minWidth: 72,
    alignItems: "center",
  },
  productSalesDetailStatusBadgeText: {
    fontSize: 12,
    fontWeight: "600",
  },
  productSalesDetailTotalRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingTop: 14,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: "#eee",
  },
  productSalesDetailTotalRowDark: {
    borderTopColor: "#444",
  },
  productSalesDetailTotalLabel: {
    fontSize: 14,
    fontWeight: "700",
    color: "#222",
    paddingHorizontal: 6,
  },
  productSalesDetailTotalValue: {
    fontSize: 14,
    fontWeight: "700",
    color: "#222",
    paddingHorizontal: 6,
    textAlign: "right",
  },
  productSummaryOrderGroup: {
    borderWidth: 1,
    borderColor: "#eee",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingTop: 10,
    paddingBottom: 4,
    marginBottom: 4,
  },
  productSummaryOrderGroupDark: {
    borderColor: "#444",
  },
  productSummaryOrderGroupSpacing: {
    marginTop: 12,
  },
  productSummaryOrderHeader: {
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  productSummaryOrderHeaderLine: {
    fontSize: 14,
    lineHeight: 20,
  },
  productSummaryOrderHeaderUid: {
    fontSize: 14,
    fontWeight: "700",
    color: "#222",
  },
  productSummaryOrderHeaderMeta: {
    fontSize: 14,
    fontWeight: "400",
  },
  productSummaryLineHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
    marginBottom: 2,
  },
  productSummaryTableRow: {
    minWidth: 600,
  },
  productSummaryLineRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#f5f5f5",
  },
  productSummaryGrandTotalRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    marginTop: 8,
    borderTopWidth: 2,
    borderTopColor: "#ddd",
  },
  productSummaryColType: {
    width: 76,
    flexShrink: 0,
  },
  productSummaryColQty: {
    width: 40,
    flexShrink: 0,
    textAlign: "right",
  },
  productSummaryColCancelled: {
    width: 88,
    flexShrink: 0,
    textAlign: "right",
  },
  productSummaryColTotal: {
    width: 88,
    flexShrink: 0,
    textAlign: "right",
  },
  productSummaryColStatus: {
    width: 96,
    flexShrink: 0,
  },
  productSummaryColDaysOpen: {
    width: 92,
    flexShrink: 0,
    textAlign: "right",
  },
  productSummaryColReturnWindow: {
    width: 108,
    flexShrink: 0,
    textAlign: "right",
  },
  productSalesModalCloseButton: {
    marginTop: 16,
    alignSelf: "center",
    paddingHorizontal: 32,
    paddingVertical: 10,
    backgroundColor: "#222",
    borderRadius: 8,
  },
  productSalesModalCloseButtonText: {
    color: "#fff",
    fontWeight: "600",
  },
  businessOrderDetailModalContent: {
    maxWidth: 720,
  },
  businessOrderDetailScroll: {
    maxHeight: 460,
  },
  businessOrderDetailTable: {
    minWidth: 520,
    marginBottom: 8,
  },
  businessOrderDetailTableWithBounty: {
    minWidth: 868,
  },
  businessOrderDetailTableWithBuyerShare: {
    minWidth: 1068,
  },
  businessOrderDetailHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
    marginBottom: 4,
  },
  businessOrderDetailHeaderCell: {
    fontSize: 12,
    fontWeight: "600",
    color: "#888",
    paddingHorizontal: 6,
    flexShrink: 0,
  },
  businessOrderDetailDataRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingVertical: 10,
    paddingHorizontal: 2,
  },
  businessOrderDetailColSelect: {
    width: 28,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  businessOrderDetailCell: {
    fontSize: 13,
    color: "#333",
    paddingHorizontal: 6,
    flexShrink: 0,
  },
  businessOrderDetailColProductId: {
    width: 104,
  },
  businessOrderDetailColDescription: {
    width: 200,
  },
  businessOrderDetailProductId: {
    fontWeight: "600",
  },
  businessOrderDetailProductName: {
    fontSize: 11,
    color: "#777",
    marginTop: 2,
  },
  orderDetailLineTableFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingTop: 12,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: "#eee",
  },
  orderDetailLineTableFooterLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: "#222",
    paddingHorizontal: 6,
  },
  orderDetailLineTableFooterValue: {
    fontSize: 13,
    fontWeight: "700",
    color: "#222",
    paddingHorizontal: 6,
    textAlign: "right",
  },
  orderDetailReturnBlock: {
    marginBottom: 14,
    paddingBottom: 4,
  },
  orderDetailReturnSubtitle: {
    marginBottom: 12,
    marginTop: -4,
  },
  businessOrderDetailColUnitCost: {
    width: 86,
    textAlign: "right",
  },
  businessOrderDetailColQty: {
    width: 72,
    textAlign: "right",
  },
  businessOrderDetailColBounty: {
    width: 72,
    textAlign: "right",
  },
  businessOrderDetailColBountyPct: {
    width: 78,
    textAlign: "right",
  },
  businessOrderDetailColShare: {
    width: 92,
    textAlign: "right",
  },
  businessOrderDetailColMoney: {
    width: 90,
    textAlign: "right",
  },
  businessOrderDetailColTax: {
    width: 88,
    textAlign: "right",
  },
  businessOrderDetailColShipping: {
    width: 86,
    textAlign: "right",
  },
  businessOrderDetailTableWithFulfillment: {
    minWidth: 1448,
  },
  businessOrderDetailColShipped: {
    width: 112,
  },
  /** Carrier label + space + up to 40-digit tracking number at 12px. */
  businessOrderDetailColTracking: {
    width: 380,
  },
  businessOrderDetailTrackingText: {
    fontSize: 12,
    lineHeight: 16,
    color: "#333",
  },
  businessOrderDetailTrackingTextSpaced: {
    marginTop: 4,
  },
  businessOrderDetailTrackingExpandHint: {
    fontSize: 11,
    color: "#9C45F7",
    marginTop: 2,
  },
  businessOrderDetailColReturns: {
    width: 110,
    textAlign: "left",
  },
  businessOrderDetailReturnActive: {
    color: "#E65100",
    fontWeight: "600",
  },
  businessOrderDetailReturnRefunded: {
    color: "#B71C1C",
    fontWeight: "600",
  },
  businessOrderDetailReturnBanner: {
    marginTop: 12,
    padding: 10,
    borderRadius: 8,
    backgroundColor: "#FFF3E0",
    color: "#E65100",
    fontSize: 13,
    fontWeight: "600",
    textAlign: "center",
  },
  businessOrderDetailReturnBannerAccepted: {
    backgroundColor: "#FDECEA",
    color: "#B71C1C",
  },
  orderDetailSectionCard: {
    marginTop: 8,
    marginBottom: 8,
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#eee",
    backgroundColor: "#fafafa",
  },
  orderDetailSectionCardDark: {
    borderColor: "#444",
    backgroundColor: "#2a2a2a",
  },
  orderDetailSectionTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#222",
    marginBottom: 6,
  },
  orderDetailSectionText: {
    fontSize: 13,
    color: "#444",
    marginBottom: 4,
  },
  orderDetailSectionNote: {
    fontSize: 12,
    color: "#666",
    marginTop: 4,
    fontStyle: "italic",
  },
  orderDetailReturnLine: {
    fontSize: 12,
    color: "#555",
    marginTop: 4,
  },
  orderDetailReturnTotal: {
    fontSize: 14,
    fontWeight: "600",
    color: "#B71C1C",
    marginTop: 8,
    textAlign: "right",
  },
  orderDetailSummaryCard: {
    marginTop: 16,
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#ddd",
    backgroundColor: "#f9f9f9",
  },
  orderDetailSummaryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  orderDetailSummaryRowTotal: {
    marginTop: 4,
    marginBottom: 0,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#ddd",
  },
  orderDetailSummaryValue: {
    fontSize: 14,
    fontWeight: "600",
    color: "#222",
  },
  orderDetailSummaryNet: {
    fontSize: 16,
    fontWeight: "700",
    color: "#18884A",
  },
  orderDetailSummarySectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#888",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginTop: 10,
    marginBottom: 6,
  },
  orderDetailShipRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
  },
  orderDetailShipRowBlock: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#e5e5e5",
  },
  orderDetailShipQtyPicker: {
    marginLeft: 30,
    marginBottom: 10,
  },
  orderDetailShipQtyLabel: {
    fontSize: 12,
    color: "#555",
    marginBottom: 6,
  },
  orderDetailShipQtyControls: {
    flexDirection: "row",
    alignItems: "center",
  },
  orderDetailShipQtyButton: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#ccc",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f5f5f5",
  },
  orderDetailShipQtyButtonDark: {
    borderColor: "#555",
    backgroundColor: "#3a3a3a",
  },
  orderDetailShipQtyButtonText: {
    fontSize: 18,
    color: "#333",
  },
  orderDetailShipQtyInput: {
    width: 48,
    marginHorizontal: 10,
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 8,
    textAlign: "center",
    paddingVertical: 8,
    fontSize: 14,
    color: "#222",
    backgroundColor: "#fff",
  },
  orderDetailShipQtyHint: {
    marginLeft: 8,
    fontSize: 12,
    color: "#777",
  },
  orderDetailShipTrackingMeta: {
    fontSize: 12,
    color: "#777",
    marginTop: 2,
  },
  orderDetailShipFieldLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#333",
    marginTop: 14,
    marginBottom: 8,
  },
  orderDetailCarrierRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  orderDetailCarrierChip: {
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: "#fff",
  },
  orderDetailCarrierChipDark: {
    borderColor: "#555",
    backgroundColor: "#2a2a2a",
  },
  orderDetailCarrierChipSelected: {
    borderColor: "#9C45F7",
    backgroundColor: "#9C45F7",
  },
  orderDetailCarrierChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#444",
  },
  orderDetailCarrierChipTextSelected: {
    color: "#fff",
  },
  orderDetailTrackingInput: {
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#222",
    backgroundColor: "#fff",
    marginBottom: 4,
  },
  orderDetailTrackingInputDark: {
    borderColor: "#555",
    backgroundColor: "#2a2a2a",
    color: "#eee",
  },
  orderDetailShipActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginTop: 14,
  },
  orderDetailShipSecondaryButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#9C45F7",
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: "center",
  },
  orderDetailShipSecondaryButtonText: {
    color: "#9C45F7",
    fontWeight: "600",
    fontSize: 14,
  },
  orderDetailShipSaveButton: {
    flex: 1,
    backgroundColor: "#9C45F7",
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 42,
  },
  orderDetailShipSaveButtonDisabled: {
    backgroundColor: "#B8B8B8",
  },
  orderDetailShipSaveButtonText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 14,
  },
  businessTransactionHeaderRow: {
    flexDirection: "row",
    backgroundColor: "#18884A",
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 8,
    marginBottom: 2,
    width: "100%",
    alignSelf: "stretch",
  },
  businessTransactionHeaderCell: {
    flex: 1,
    fontSize: 12,
    color: "#fff",
    fontWeight: "bold",
    paddingHorizontal: 4,
    textAlign: "center",
  },
  businessTransactionRow: {
    flexDirection: "row",
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
    width: "100%",
    alignSelf: "stretch",
  },
  businessTransactionCell: {
    flex: 1,
    fontSize: 11,
    color: "#333",
    paddingHorizontal: 4,
    textAlign: "center",
  },
  servicesHeaderRow: {
    flexDirection: "row",
    backgroundColor: "#2a5a3a",
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 4,
    marginBottom: 2,
    width: "100%",
    flex: 1,
  },
  servicesHeaderCell: {
    //width: 100,
    flex: 1,
    fontSize: 11,
    color: "#fff",
    fontWeight: "bold",
    paddingHorizontal: 4,
    textAlign: "center",
  },
  servicesRow: {
    flexDirection: "row",
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#ddd",
    width: "100%",
    flex: 1,
  },
  servicesCell: {
    //width: 100,
    flex: 1,
    fontSize: 10,
    color: "#333",
    paddingHorizontal: 4,
    textAlign: "center",
  },
  expandedServicesContainer: {
    backgroundColor: "#f5f5f5",
    paddingVertical: 8,
    paddingHorizontal: 4,
    marginBottom: 4,
  },

  noServicesText: {
    fontSize: 12,
    color: "#888",
    textAlign: "center",
    paddingVertical: 10,
  },
  businessCardContainer: {
    marginBottom: 10,
    borderRadius: 10,
    overflow: "visible",
  },
  darkBusinessCardContainer: {
    backgroundColor: "transparent",
  },
  selectProfileRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 16,
    gap: 16,
  },
  selectProfileLabel: {
    fontSize: 15,
    fontWeight: "500",
    color: "#333",
    minWidth: 90,
  },
  selectProfileDropdown: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 25,
    paddingVertical: 10,
    paddingHorizontal: 20,
    backgroundColor: "#f5f5f5",
    alignItems: "center",
  },
  selectProfileDropdownText: {
    fontSize: 15,
    color: "#333",
  },
  selectProfileMenu: {
    backgroundColor: "#fff",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#ddd",
    marginBottom: 16,
    boxShadow: "0px 2px 4px rgba(0, 0, 0, 0.15)",
    ...(Platform.OS !== "web" && { elevation: 4 }),
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: "rgba(24, 136, 74, 0.3)", // 30% opacity of #18884A (account header green)
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
  },
  sectionHeaderText: {
    fontSize: 14,
    fontWeight: "bold",
    color: "#000",
    letterSpacing: 1,
  },
  // Receive Item Modal
  receiveItemModalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
    justifyContent: "center",
    alignItems: "center",
    ...(Platform.OS === "web" && {
      position: "fixed",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 9998,
    }),
  },
  darkModalOverlay: {
    backgroundColor: "rgba(0, 0, 0, 0.7)",
  },
  receiveItemModalContent: {
    backgroundColor: "#fff",
    borderRadius: 20,
    padding: 24,
    width: "90%",
    maxWidth: 400,
    ...(Platform.OS === "web" && {
      position: "relative",
      zIndex: 9999,
    }),
  },
  darkModalContent: {
    backgroundColor: "#2d2d2d",
  },
  receiveItemModalHeader: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#333",
    marginBottom: 16,
    textAlign: "center",
  },
  receiveItemModalTitle: {
    fontSize: 16,
    fontWeight: "500",
    color: "#333",
    marginBottom: 24,
    textAlign: "center",
  },
  darkTitle: {
    color: "#fff",
  },
  receiveItemModalButtons: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
  },
  receiveItemModalButton: {
    flex: 1,
    padding: 15,
    borderRadius: 10,
    alignItems: "center",
  },
  receiveItemNoButton: {
    backgroundColor: "#F5F5F5",
    borderWidth: 2,
    borderColor: "#9C45F7",
  },
  darkCancelButton: {
    backgroundColor: "#404040",
    borderColor: "#7B35C7",
  },
  receiveItemYesButton: {
    backgroundColor: "#9C45F7",
  },
  receiveItemModalButtonText: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#fff",
  },
  receiveItemNoButtonText: {
    color: "#9C45F7",
  },
  darkCancelButtonText: {
    color: "#7B35C7",
  },
  transactionPurchasedItemCell: {
    flex: 1,
    paddingHorizontal: 4,
    justifyContent: "center",
  },
  receiptLink: {
    fontSize: 11,
    color: "#007AFF",
    textDecorationLine: "underline",
    paddingVertical: 2,
  },
  receiptModalContent: {
    backgroundColor: "#fff",
    borderRadius: 20,
    padding: 20,
    width: "92%",
    maxWidth: 500,
    maxHeight: "85%",
    ...(Platform.OS === "web" && {
      position: "relative",
      zIndex: 9999,
    }),
  },
  receiptScrollView: {
    maxHeight: 200,
    marginTop: 12,
    marginBottom: 4,
    width: "100%",
    alignSelf: "stretch",
  },
  receiptScrollViewContent: {
    width: "100%",
    flexGrow: 1,
  },
  receiptTableWrap: {
    minWidth: 620,
  },
  receiptTableHeader: {
    flexDirection: "row",
    backgroundColor: "#18884A",
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 8,
    marginBottom: 2,
    width: "100%",
    alignItems: "center",
  },
  receiptHeaderCell: {
    fontSize: 11,
    color: "#fff",
    fontWeight: "bold",
    paddingHorizontal: 4,
  },
  receiptHeaderCellItem: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  receiptHeaderCellQty: {
    width: 28,
    minWidth: 28,
    flexShrink: 0,
    textAlign: "center",
  },
  receiptHeaderCellBounty: {
    width: 54,
    minWidth: 54,
    flexShrink: 0,
    textAlign: "right",
    fontSize: 10,
  },
  receiptHeaderCellShare: {
    width: 58,
    minWidth: 58,
    flexShrink: 0,
    textAlign: "right",
    fontSize: 10,
  },
  receiptHeaderCellCost: {
    width: 64,
    minWidth: 64,
    flexShrink: 0,
    textAlign: "right",
  },
  receiptHeaderCellShipping: {
    width: 64,
    minWidth: 64,
    flexShrink: 0,
    textAlign: "right",
    fontSize: 10,
  },
  receiptTableRow: {
    flexDirection: "row",
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#eee",
    width: "100%",
    alignItems: "flex-start",
  },
  receiptTableCell: {
    fontSize: 11,
    color: "#333",
    paddingHorizontal: 4,
  },
  receiptTableCellItem: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    paddingRight: 4,
  },
  receiptTableCellQty: {
    width: 28,
    minWidth: 28,
    flexShrink: 0,
    textAlign: "center",
  },
  receiptTableCellBounty: {
    width: 54,
    minWidth: 54,
    flexShrink: 0,
    textAlign: "right",
  },
  receiptTableCellShare: {
    width: 58,
    minWidth: 58,
    flexShrink: 0,
    paddingHorizontal: 4,
    alignItems: "flex-end",
  },
  receiptTableCellCost: {
    width: 64,
    minWidth: 64,
    flexShrink: 0,
    textAlign: "right",
  },
  receiptTableCellShipping: {
    width: 64,
    minWidth: 64,
    flexShrink: 0,
    textAlign: "right",
  },
  receiptMoneyText: {
    ...(Platform.OS === "web" ? { whiteSpace: "nowrap" } : {}),
  },
  receiptCloseButton: {
    backgroundColor: "#F5F5F5",
    borderWidth: 2,
    borderColor: "#18884A",
    padding: 15,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 16,
  },
  receiptCloseButtonText: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#18884A",
  },
});
