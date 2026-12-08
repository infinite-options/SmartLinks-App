// ShoppingCartScreen.js
import React, { useEffect, useState, useRef, useCallback } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, Platform, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import MiniCard from "../components/MiniCard";
import BountyInfoTooltip from "../components/BountyInfoTooltip";
import CartLineDetails from "../components/CartLineDetails";
import BottomNavBar from "../components/BottomNavBar";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "@react-navigation/native";

// Only import Stripe on native platforms (not web)
let useStripe = null;
const isWeb = typeof window !== "undefined" && typeof document !== "undefined";
if (!isWeb) {
  try {
    useStripe = require("@stripe/stripe-react-native").useStripe;
  } catch (e) {
    console.warn("Stripe not available:", e.message);
  }
}

import {
  TRANSACTIONS_ENDPOINT,
  USER_PROFILE_INFO_ENDPOINT,
  CREATE_PAYMENT_INTENT_ENDPOINT,
  BOUNTY_RESULTS_ENDPOINT,
  BUSINESS_INFO_ENDPOINT,
  ACCOUNT_SCREEN_PERSONAL_ENDPOINT,
  WALLET_RECONCILE_ENDPOINT,
} from "../apiConfig";
import {
  fetchActiveGiftCardsForBusiness,
  buildGiftCardApplicationsBySeller,
  getMaxApplicableWalletAmountAfterGiftCards,
  applyTendersToCheckoutGroups,
  emptyGiftCardSelection,
  getGiftCardEligiblePreTaxAmount,
  sellerGroupContainsGiftCardProduct,
} from "../utils/giftCardCheckout";
import { normalizeGiftCardCodeRaw, resolveGiftCardCheckoutEligibility } from "../utils/giftCard";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { resolveCheckoutBusinessCode, fetchStripePublishableKey, normalizeTransactionBuyerNote, TRANSACTION_BUYER_NOTE_MAX_LENGTH } from "../utils/stripePublishableKey";
import StripeNativeProvider from "../components/StripeNativeProvider";

// Web Stripe imports (only load on web)
let loadStripe = null;
if (isWeb) {
  try {
    loadStripe = require("@stripe/stripe-js").loadStripe;
  } catch (e) {
    console.warn("Stripe web library not available:", e.message);
  }
}

// Web Stripe components
import StripePayment from "../components/StripePaymentWeb";
import StripeFeesDialog from "../components/StripeFeesDialog";
import PaymentFailure from "../components/PaymentFailure";
import { parsePrice } from "../utils/priceUtils";
import { getItemizedChoiceLines, normalizeSelectedChoiceItemsForApi } from "../utils/selectedChoiceItems";
import { invalidateCachedSearchResults } from "../utils/clearAppAsyncStorage";
import { roundCartMoney, cartLineMerchandiseAndTax } from "../utils/cartLineTax";
import {
  getOfferingBountyLineTotal,
  getOfferingBountyTypeForCheckout,
  getOfferingLinePretax,
  getCartLineRemainingAddQuantity,
  getCartLineStockMax,
  formatCartLineStockBadge,
  getCartLineStockBadgeStyle,
  hasOfferingBounty,
  formatOfferingUnitPriceLabel,
  parseOfferingBountyAmount,
} from "../utils/offeringCartUtils";
import {
  buildCartLineProcessingFeeMap,
  cartLineProcessingFeeKey,
  computeCreditCardChargeTotal,
  computeCreditCardProcessingFee,
  CREDIT_CARD_FEE_DISPLAY_LABEL,
  getCreditCardFeeBase,
} from "../utils/cartCreditCardFee";
import {
  buildCheckoutApiLineFields,
  cartItemRequiresShippingAddress,
  getCartItemBuyerShippingCharge,
  getCartItemDeliveryChargeDisplay,
  isCartItemBuyerPaysShipping,
  normalizeCartItemFulfillment,
  normalizeCartItemsFulfillment,
  sumBuyerShippingCharges,
} from "../utils/cartFulfillmentMethod";
import { getCartLineBountyAvailabilityNote } from "../utils/cartLineDisplay";
import { cartLineDeliveryChargeLabel, sellerGroupDeliveryChargeLabel } from "../utils/profileOfferingShipping";
import { businessCcFeePayerFromSource, cartItemBuyerPaysCardFee, groupBuyerPaysCardFee } from "../utils/businessCcFeePayer";

const GENERIC_CART_TITLES = ["All Items", "My Cart", "Cart"];

/** Seller id for checkout grouping (business_uid or expertise profile_uid). */
function getCheckoutSellerId(item) {
  if (!item || typeof item !== "object") return null;
  if (item.itemType === "expertise") {
    const p = item.profile_uid != null && String(item.profile_uid).trim() !== "" ? String(item.profile_uid).trim() : null;
    const b = item.business_uid != null && String(item.business_uid).trim() !== "" ? String(item.business_uid).trim() : null;
    return p || b || null;
  }
  const b = item.business_uid != null && String(item.business_uid).trim() !== "" ? String(item.business_uid).trim() : null;
  return b || null;
}

/**
 * Index into cartItems for a line that may be a normalized clone (e.g. from
 * buildSellerCheckoutGroups). indexOf fails on those copies; match by stable key.
 */
function findCartItemIndex(cartItems, item) {
  if (!Array.isArray(cartItems) || !item) return -1;
  const key = cartLineProcessingFeeKey(item);
  if (!key) return -1;
  return cartItems.findIndex((row) => cartLineProcessingFeeKey(row) === key);
}

function roundMoney(n) {
  return roundCartMoney(n);
}

/** Pretax + tax + fixed buyer shipping — the base for the 3% card fee. */
function getCartItemCreditCardFeeBase(item) {
  const { pretax, tax } = lineMerchandiseAndTax(item);
  const shipCharge = getCartItemBuyerShippingCharge(item);
  const shipping = shipCharge?.type === "fixed" ? roundMoney(shipCharge.amount) : 0;
  return getCreditCardFeeBase({ merchandise: pretax, tax, shipping });
}

function CartStockBadge({ item }) {
  const label = formatCartLineStockBadge(item);
  const colors = getCartLineStockBadgeStyle(item);
  if (!label || !colors) return null;
  return (
    <View
      style={{
        alignSelf: "flex-start",
        backgroundColor: colors.backgroundColor,
        borderRadius: 10,
        paddingHorizontal: 8,
        paddingVertical: 2,
        marginBottom: 6,
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: "600", color: colors.color }}>{label}</Text>
    </View>
  );
}

/** Bounty amount string for cart copy (matches Price row currency rules). */
function formatCartBountyAmountStr(item, amountNum) {
  const n = Number(amountNum);
  const fixed = Number.isFinite(n) ? n.toFixed(2) : "0.00";
  if (item.itemType === "expertise") return `$${fixed}`;
  const cur = item.bs_cost_currency;
  if (cur === "USD" || !cur) return `$${fixed}`;
  return `${cur} ${fixed}`;
}

/** e.g. "Bounty ($3.50 total paid by Seller)" vs "… per item …" */
function formatCartBountyPaidBySellerLine(item) {
  if (item.itemType === "expertise") {
    if (!hasOfferingBounty(item)) return null;
    const amt = parseOfferingBountyAmount(item);
    const amountStr = formatCartBountyAmountStr(item, amt);
    const isTotal = getOfferingBountyTypeForCheckout(item) === "total";
    return `Bounty (${amountStr} ${isTotal ? "total" : "per item"} paid by Seller)`;
  }
  const amt = parsePrice(item.bs_bounty);
  const amountStr = formatCartBountyAmountStr(item, amt);
  const isTotal = item.bs_bounty_type === "total";
  return `Bounty (${amountStr} ${isTotal ? "total" : "per item"} paid by Seller)`;
}

/** Total bounty $ for this cart line (matches checkout / old right column). */
function formatCartBountyLineTotalValueStr(item) {
  const qty = item.quantity || 1;
  let num;
  if (item.itemType === "expertise") {
    num = getOfferingBountyLineTotal(item, qty);
  } else if (item.bs_bounty_type === "total") {
    num = parsePrice(item.bs_bounty);
  } else {
    num = parsePrice(item.bs_bounty) * qty;
  }
  return formatCartBountyAmountStr(item, num);
}

function formatCartMoney(item, amountNum) {
  const n = Number(amountNum);
  const fixed = Number.isFinite(n) ? n.toFixed(2) : "0.00";
  if (item.itemType === "expertise") return `$${fixed}`;
  const cur = item.bs_cost_currency;
  if (cur === "USD" || !cur) return `$${fixed}`;
  return `${cur} ${fixed}`;
}

/** Per-line charge breakdown shown on each cart card (matches checkout grouping math). */
function getCartLineChargeBreakdown(item, processingFeeOverride, ccFeePayerByBusinessUid = null) {
  const qty = parseInt(item.quantity, 10) || 1;
  const { pretax, tax, taxable, ratePercentUsed } = lineMerchandiseAndTax(item);
  const unitPrice = qty > 0 ? roundMoney(pretax / qty) : pretax;
  const deliveryDisplay = getCartItemDeliveryChargeDisplay(item);
  const shippingAmount = deliveryDisplay.showRow ? roundMoney(deliveryDisplay.amount) : 0;
  const shippingIsActual = deliveryDisplay.isActual;
  const shippingApplicable = deliveryDisplay.showRow;
  const buyerPaysCardFee = cartItemBuyerPaysCardFee(item, ccFeePayerByBusinessUid);
  const feeBase = getCreditCardFeeBase({ merchandise: pretax, tax, shipping: shippingAmount });
  const fullProcessingFee = computeCreditCardProcessingFee(feeBase, buyerPaysCardFee);
  const chargedProcessingFee = buyerPaysCardFee && processingFeeOverride != null ? roundMoney(processingFeeOverride) : fullProcessingFee;
  const totalCharge = roundMoney(feeBase + (buyerPaysCardFee ? chargedProcessingFee : 0));
  return {
    qty,
    unitPrice,
    itemSubtotal: pretax,
    shippingAmount,
    shippingIsActual,
    shippingApplicable,
    processingFee: buyerPaysCardFee ? fullProcessingFee : 0,
    buyerPaysCardFee,
    tax,
    taxable,
    taxRateLabel: ratePercentUsed != null ? `${ratePercentUsed}%` : null,
    totalCharge,
  };
}

function getCartLineBountyTotal(item) {
  const qty = item.quantity || 1;
  if (item.itemType === "expertise") {
    return hasOfferingBounty(item) ? getOfferingBountyLineTotal(item, qty) : 0;
  }
  if (parsePrice(item.bs_bounty) <= 0) return 0;
  return item.bs_bounty_type === "total" ? parsePrice(item.bs_bounty) : parsePrice(item.bs_bounty) * qty;
}

function CartBreakdownRow({ label, value, valueStyle }) {
  return (
    <View style={styles.cartBreakdownRow}>
      <Text style={styles.cartBreakdownLabel}>{label}</Text>
      <Text style={[styles.cartBreakdownValue, valueStyle]}>{value}</Text>
    </View>
  );
}

function CartItemCustomizationText({ item }) {
  if (item.itemType === "expertise") {
    const desc = String(item.description || "").trim();
    if (!desc) return null;
    return <Text style={styles.cartItemCustomization}>{desc}</Text>;
  }
  const choiceLines = getItemizedChoiceLines(item);
  const note = String(item.specialInstructions || "").trim();
  if (!choiceLines.length && !note) return null;
  return (
    <Text style={styles.cartItemCustomization}>
      {choiceLines.map((line, idx) => {
        const extra = parseFloat(line.extra_cost) || 0;
        const label = String(line.label || line.groupTitle || "").trim();
        const segment = extra > 0 ? `${label} +$${extra.toFixed(2)}` : label;
        return (
          <Text key={`${label}-${idx}`}>
            {idx > 0 ? " · " : ""}
            {segment}
          </Text>
        );
      })}
      {note ? (
        <Text>
          {choiceLines.length ? " · " : ""}
          <Text style={styles.cartItemCustomizationNote}>&ldquo;{note}&rdquo;</Text>
        </Text>
      ) : null}
    </Text>
  );
}

/**
 * `navigate("ShoppingCart", { cartItems })` is not always an array: params may be missing, or callers
 * occasionally pass the AsyncStorage shape `{ items: [...] }`. Coerce once when syncing into state so
 * the rest of the screen can assume `cartItems` is always `[]` or a row array.
 */
function cartItemsFromRouteParams(raw) {
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "object" && Array.isArray(raw.items)) return raw.items;
  return [];
}

/** True when shipping is off, or all required shipping fields are non-empty (line 2 optional). */
function isShippingAddressComplete({ enabled, firstName, lastName, streetLine1, city, state, zip }) {
  if (!enabled) return true;
  return [firstName, lastName, streetLine1, city, state, zip].every((value) => String(value || "").trim() !== "");
}

/** Shipping address payload for transaction POST when the Shipping checkbox is checked. */
function buildShippingAddressPayload({ enabled, firstName, lastName, streetLine1, streetLine2, city, state, zip }) {
  if (!enabled) return null;
  const payload = {
    first_name: String(firstName || "").trim(),
    last_name: String(lastName || "").trim(),
    address_line_1: String(streetLine1 || "").trim(),
    city: String(city || "").trim(),
    state: String(state || "").trim(),
    zip: String(zip || "").trim(),
  };
  const line2 = String(streetLine2 || "").trim();
  if (line2) payload.address_line_2 = line2;
  return payload;
}

/**
 * Pretax line total, sales tax, and metadata for cart display / checkout.
 * Services: pretax = bs_cost × qty; tax when taxable and rate > 0.
 */
function lineMerchandiseAndTax(item) {
  return cartLineMerchandiseAndTax(item);
}

function calculateSubtotalForCartItems(items) {
  return items.reduce((sum, item) => sum + lineMerchandiseAndTax(item).pretax, 0);
}

/**
 * One entry per seller: merchandise, sales tax, buyer shipping, optional 3% card fee, Stripe total.
 */
function buildSellerCheckoutGroups(cartItems, resolveBusinessName, ccFeePayerByBusinessUid = null) {
  if (!Array.isArray(cartItems)) return [];
  const normalizedItems = normalizeCartItemsFulfillment(cartItems);
  const map = new Map();
  for (const item of normalizedItems) {
    const sid = getCheckoutSellerId(item);
    if (!sid) continue;
    if (!map.has(sid)) map.set(sid, []);
    map.get(sid).push(item);
  }
  return Array.from(map.entries()).map(([sellerId, items]) => {
    let merchandiseSubtotal = 0;
    let salesTaxTotal = 0;
    for (const item of items) {
      const { pretax, tax } = lineMerchandiseAndTax(item);
      merchandiseSubtotal += pretax;
      salesTaxTotal += tax;
    }
    merchandiseSubtotal = roundMoney(merchandiseSubtotal);
    salesTaxTotal = roundMoney(salesTaxTotal);
    const shippingInfo = sumBuyerShippingCharges(items);
    const shippingSubtotal = roundMoney(shippingInfo.shippingSubtotal);
    const subtotalAfterTax = roundMoney(merchandiseSubtotal + salesTaxTotal);
    const subtotalWithShipping = roundMoney(subtotalAfterTax + shippingSubtotal);
    const buyerPaysCardFee = groupBuyerPaysCardFee(items, ccFeePayerByBusinessUid);
    const processingFee = computeCreditCardProcessingFee(subtotalWithShipping, buyerPaysCardFee);
    const total = computeCreditCardChargeTotal(subtotalWithShipping, buyerPaysCardFee);
    const first = items[0];
    const displayName =
      (typeof resolveBusinessName === "function" && resolveBusinessName(first)) ||
      (first?.business_name && String(first.business_name).trim()) ||
      (first?.itemType === "expertise" && first?.title && String(first.title).trim()) ||
      "Purchase";
    return {
      sellerId,
      items,
      merchandiseSubtotal,
      salesTaxTotal,
      shippingSubtotal,
      hasFixedShipping: shippingInfo.hasFixedShipping,
      hasActualShipping: shippingInfo.hasActualShipping,
      hasWaivedDeliveryCharge: shippingInfo.hasWaivedDeliveryCharge,
      hasBuyerPaysShipping: items.some((it) => isCartItemBuyerPaysShipping(it)),
      subtotalAfterTax,
      subtotalWithShipping,
      buyerPaysCardFee,
      processingFee,
      total,
      walletApplied: 0,
      cardCharge: total,
      displayName,
    };
  });
}

function formatWalletAmountInput(amount) {
  return roundMoney(Math.max(0, Number(amount) || 0)).toFixed(2);
}

function parseWalletAmountInput(text) {
  const cleaned = String(text ?? "").replace(/[^0-9.]/g, "");
  if (cleaned === "" || cleaned === ".") return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** Read useable spendable balance from a wallet object (account-screen or legacy bountyresults keys). */
function parseUseableWalletBalanceFromWallet(wallet) {
  if (!wallet || typeof wallet !== "object" || Array.isArray(wallet)) return 0;
  const raw = wallet.useable_balance ?? wallet.wallet_useable_balance;
  const useable = Number(raw);
  return Number.isFinite(useable) && useable > 0 ? roundMoney(useable) : 0;
}

function extractWalletFromPayload(data) {
  if (!data || typeof data !== "object") return null;
  return data.wallet || data.data?.wallet || data.bounty_results?.wallet || null;
}

/**
 * Prefer account-screen personal wallet (same source as Account), fall back to bountyresults.
 * Accepts both useable_balance and legacy wallet_useable_balance.
 * Reconciles the wallet row first so checkout debit matches account-screen computed useable.
 */
async function fetchUseableWalletBalance(profileUid) {
  if (!profileUid) return 0;
  try {
    try {
      await fetch(`${WALLET_RECONCILE_ENDPOINT}/${profileUid}`);
    } catch (reconcileErr) {
      console.warn("Wallet reconcile before balance fetch failed:", reconcileErr);
    }

    const accountRes = await fetch(`${ACCOUNT_SCREEN_PERSONAL_ENDPOINT}/${profileUid}`);
    if (accountRes.ok) {
      const accountData = await accountRes.json();
      const accountWallet = extractWalletFromPayload(accountData);
      if (accountWallet) {
        return parseUseableWalletBalanceFromWallet(accountWallet);
      }
    }

    const bountyRes = await fetch(`${BOUNTY_RESULTS_ENDPOINT}/${profileUid}`);
    if (!bountyRes.ok) return 0;
    const bountyData = await bountyRes.json();
    return parseUseableWalletBalanceFromWallet(extractWalletFromPayload(bountyData));
  } catch (e) {
    console.warn("Failed to fetch useable wallet balance:", e);
    return 0;
  }
}

const ShoppingCartScreenContent = ({ route, navigation, transactionBuyerNote = "", setTransactionBuyerNote = () => {}, checkoutBusinessCode = "EC" }) => {
  const { cartItems: initialCartItems, businessName, business_uid, recommender_profile_id, returnTo, searchState } = route.params || {};
  const [cartItems, setCartItems] = useState(Array.isArray(initialCartItems) ? initialCartItems : []);
  const [useableWalletBalance, setUseableWalletBalance] = useState(0);
  /** Chosen wallet dollars to apply at checkout (0 = pay fully by card). */
  const [walletAmountToApply, setWalletAmountToApply] = useState(0);
  const [walletAmountDraft, setWalletAmountDraft] = useState("0.00");
  /** Active gift cards for sellers currently in the cart. */
  const [checkoutGiftCards, setCheckoutGiftCards] = useState([]);
  /** Per-code selection: { enabled, useFull, amount }. */
  const [giftCardSelectionByCode, setGiftCardSelectionByCode] = useState({});
  const walletInitializedRef = useRef(false);
  /** business_uid → "buyer" | "seller" from live businessinfo (cart lines may lack this). */
  const [ccFeePayerByBusinessUid, setCcFeePayerByBusinessUid] = useState({});
  const ccFeeHydrateStartedRef = useRef(new Set());

  useEffect(() => {
    let cancelled = false;
    const businessUids = [
      ...new Set(
        (cartItems || [])
          .filter((it) => it && it.itemType !== "expertise")
          .map((it) => String(it.business_uid || "").trim())
          .filter(Boolean),
      ),
    ].filter((uid) => !ccFeeHydrateStartedRef.current.has(uid));
    if (!businessUids.length) return undefined;

    (async () => {
      const fetched = {};
      for (const uid of businessUids) {
        ccFeeHydrateStartedRef.current.add(uid);
        try {
          const response = await fetch(`${BUSINESS_INFO_ENDPOINT}/${uid}`);
          if (!response.ok) continue;
          const result = await response.json();
          const rawBusiness = result?.business;
          if (!rawBusiness) continue;
          fetched[uid] = businessCcFeePayerFromSource(rawBusiness);
        } catch (e) {
          console.warn("Could not load business card-fee setting for cart:", uid, e?.message || e);
        }
      }

      if (cancelled || Object.keys(fetched).length === 0) return;

      setCcFeePayerByBusinessUid((prev) => ({ ...prev, ...fetched }));
      setCartItems((prev) =>
        prev.map((item) => {
          if (item?.itemType === "expertise") return item;
          const uid = String(item.business_uid || "").trim();
          const payer = fetched[uid];
          if (!payer || item.business_cc_fee_payer === payer) return item;
          return { ...item, business_cc_fee_payer: payer };
        }),
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [cartItems]);

  const handleReturnPress = () => {
    if (returnTo === "BusinessProfile") {
      const uid = business_uid && business_uid !== "all" ? business_uid : null;
      if (uid) {
        navigation.navigate("BusinessProfile", {
          business_uid: uid,
          ...(searchState ? { returnTo: "Search", searchState } : {}),
        });
        return;
      }
    }
    if (returnTo === "Search") {
      navigation.navigate("Search", {
        restoreState: Boolean(searchState),
        ...(searchState ? { searchState } : {}),
      });
      return;
    }
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    navigation.navigate("Search");
  };

  const returnButtonLabel = returnTo === "BusinessProfile" ? "Return to Business" : returnTo === "Search" ? "Return to Search" : "Go Back";

  const resolveItemBusinessName = (item) => {
    if (item.itemType === "expertise") {
      if (item.business_name && String(item.business_name).trim()) return String(item.business_name).trim();
      const p = item.profileData;
      const n = p ? `${p.firstName || ""} ${p.lastName || ""}`.trim() : "";
      return n || null;
    }
    const fromItem = item.business_name && String(item.business_name).trim();
    if (fromItem) return fromItem;
    if (business_uid && business_uid !== "all" && item.business_uid === business_uid && businessName && !GENERIC_CART_TITLES.includes(String(businessName))) {
      return String(businessName).trim();
    }
    return null;
  };

  const showVendorHeader = Boolean(businessName && String(businessName).trim()) && business_uid && business_uid !== "all" && !GENERIC_CART_TITLES.includes(String(businessName));

  // Only use Stripe hook if available (not on web)
  let initPaymentSheet, presentPaymentSheet;
  if (useStripe && !isWeb) {
    const stripeHook = useStripe();
    initPaymentSheet = stripeHook.initPaymentSheet;
    presentPaymentSheet = stripeHook.presentPaymentSheet;
  } else {
    // Fallback functions for web
    initPaymentSheet = () => Promise.resolve({ error: null });
    presentPaymentSheet = () => Promise.resolve({ error: { message: "Stripe not available on web" } });
  }
  const [loading, setLoading] = useState(false);
  const [stripeInitialized, setStripeInitialized] = useState(false);
  const [currentClientSecret, setCurrentClientSecret] = useState(null);

  // Web Stripe state
  const [stripePromise, setStripePromise] = useState(null);
  const [showStripePayment, setShowStripePayment] = useState(false);
  const [showFeesDialog, setShowFeesDialog] = useState(false);
  const [showPaymentFailure, setShowPaymentFailure] = useState(false);
  const [paymentError, setPaymentError] = useState(null);
  const [customerUid, setCustomerUid] = useState(null);
  const [shippingFirstName, setShippingFirstName] = useState("");
  const [shippingLastName, setShippingLastName] = useState("");
  const [shippingStreetLine1, setShippingStreetLine1] = useState("");
  const [shippingStreetLine2, setShippingStreetLine2] = useState("");
  const [shippingCity, setShippingCity] = useState("");
  const [shippingState, setShippingState] = useState("");
  const [shippingZip, setShippingZip] = useState("");
  const scrollViewRef = useRef(null);
  /** Y offset of delivery address block within ScrollView content (from onLayout). */
  const shippingSectionScrollYRef = useRef(0);

  /** Web: one Stripe payment per seller; kept in ref + state so submit handler sees latest step. */
  const webCheckoutSessionRef = useRef(null);
  const [webCheckoutSession, setWebCheckoutSession] = useState(null); // { groups, index } | null

  useEffect(() => {
    webCheckoutSessionRef.current = webCheckoutSession;
  }, [webCheckoutSession]);

  /** Start at top of the list whenever this screen is opened so users review items first. */
  useFocusEffect(
    useCallback(() => {
      requestAnimationFrame(() => {
        scrollViewRef.current?.scrollTo({ y: 0, animated: false });
      });
      (async () => {
        try {
          const profileUid = await AsyncStorage.getItem("profile_uid");
          const balance = await fetchUseableWalletBalance(profileUid);
          setUseableWalletBalance(balance);
          // Default to max wallet on first load; buyer can lower to $0.
          if (!walletInitializedRef.current) {
            walletInitializedRef.current = true;
          }
        } catch (e) {
          console.warn("Could not load wallet balance for cart:", e);
          setUseableWalletBalance(0);
        }
      })();
    }, []),
  );

  const checkoutSellerIdsKey = [...new Set((cartItems || []).map((it) => getCheckoutSellerId(it)).filter(Boolean))].sort().join(",");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const sellerIds = checkoutSellerIdsKey ? checkoutSellerIdsKey.split(",") : [];
      if (!sellerIds.length) {
        setCheckoutGiftCards([]);
        return;
      }
      try {
        const profileUid = await AsyncStorage.getItem("profile_uid");
        if (!profileUid || cancelled) return;
        const perSeller = await Promise.all(
          sellerIds.map(async (sellerId) => {
            try {
              return await fetchActiveGiftCardsForBusiness(profileUid, sellerId);
            } catch (err) {
              console.warn("Gift cards fetch failed for seller", sellerId, err);
              return [];
            }
          }),
        );
        if (cancelled) return;
        const merged = [];
        const seen = new Set();
        for (const list of perSeller) {
          for (const card of list) {
            const code = normalizeGiftCardCodeRaw(card.ti_gift_card_code);
            if (!code || seen.has(code.toLowerCase())) continue;
            seen.add(code.toLowerCase());
            merged.push(card);
          }
        }
        setCheckoutGiftCards(merged);
      } catch (e) {
        if (!cancelled) {
          console.warn("Gift cards load failed:", e);
          setCheckoutGiftCards([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [checkoutSellerIdsKey]);

  // Handle fees dialog continue
  const handleFeesDialogContinue = async () => {
    try {
      setShowFeesDialog(false);
      setLoading(true);

      const groups = buildSellerCheckoutGroups(cartItems, resolveItemBusinessName, ccFeePayerByBusinessUid);
      if (!groups.length) {
        Alert.alert("Error", "No billable items in your cart (missing seller information).");
        setLoading(false);
        return;
      }

      const totalRows = cartItems.filter((it) => getCheckoutSellerId(it)).length;
      if (totalRows < cartItems.length) {
        Alert.alert("Error", "Some cart items cannot be checked out. Remove or fix items without a business or profile.");
        setLoading(false);
        return;
      }

      const buyerUid = await AsyncStorage.getItem("profile_uid");
      const useableBalance = await fetchUseableWalletBalance(buyerUid);
      setUseableWalletBalance(useableBalance);
      const giftApps = buildGiftCardApplicationsBySeller(groups, checkoutGiftCards, giftCardSelectionByCode);
      const maxApplicable = getMaxApplicableWalletAmountAfterGiftCards(groups, useableBalance, giftApps.bySellerId);
      const amountToApply = roundMoney(Math.min(Math.max(0, walletAmountToApply), maxApplicable));
      setWalletAmountToApply(amountToApply);
      setWalletAmountDraft(formatWalletAmountInput(amountToApply));
      const payableGroups = applyTendersToCheckoutGroups(groups, amountToApply, giftApps.bySellerId);

      const session = { groups: payableGroups, index: 0 };
      webCheckoutSessionRef.current = session;
      setWebCheckoutSession(session);

      // Wallet / gift-card covered first group: record without Stripe UI.
      const first = payableGroups[0];
      if (first && (first.cardCharge || 0) < 0.01) {
        await advanceWebCheckoutWithoutCard(buyerUid, session);
        return;
      }

      await loadStripePublicKey(checkoutBusinessCode);

      setShowStripePayment(true);
      setLoading(false);
    } catch (error) {
      console.error("Error loading Stripe:", error);
      Alert.alert("Error", "Failed to initialize payment. Please try again.");
      setLoading(false);
    }
  };

  const finishWebCheckoutSuccess = async () => {
    webCheckoutSessionRef.current = null;
    setWebCheckoutSession(null);

    try {
      webCheckoutSessionRef.current = null;
      setWebCheckoutSession(null);

      const keys = await AsyncStorage.getAllKeys();
      const cartKeys = keys.filter((key) => key.startsWith("cart_"));
      await Promise.all(cartKeys.map((key) => AsyncStorage.removeItem(key)));
      setCartItems([]);
      await invalidateCachedSearchResults();
      Alert.alert("Success", "Payment successful! Your order has been placed.", [{ text: "OK" }]);
    } catch (error) {
      console.error("Error clearing cart data:", error);
      Alert.alert("Error", "There was an error clearing your cart. Please try again.");
    }
    setLoading(false);
    setShowStripePayment(false);
  };

  /** Record wallet-only (or continue) web checkout steps that need no card charge. */
  const advanceWebCheckoutWithoutCard = async (buyerUid, sess) => {
    let session = sess;
    while (session && session.index < session.groups.length) {
      const group = session.groups[session.index];
      if ((group.cardCharge || 0) >= 0.01) {
        webCheckoutSessionRef.current = session;
        setWebCheckoutSession(session);
        await loadStripePublicKey(checkoutBusinessCode);
        setShowStripePayment(true);
        setLoading(false);
        return;
      }
      await recordSingleBusinessTransaction(buyerUid, null, group, group.walletApplied || 0);
      const nextIndex = session.index + 1;
      if (nextIndex >= session.groups.length) {
        await finishWebCheckoutSuccess();
        return;
      }
      session = { groups: session.groups, index: nextIndex };
      webCheckoutSessionRef.current = session;
      setWebCheckoutSession(session);
    }
  };

  // Web Stripe payment submission handler
  const handleWebPaymentSubmit = async (paymentIntent, paymentMethod) => {
    console.log("=== handleWebPaymentSubmit CALLED ===");
    try {
      setLoading(true);
      console.log("Web payment submitted - paymentIntent:", paymentIntent, "paymentMethod:", paymentMethod);

      const buyerUid = await AsyncStorage.getItem("profile_uid");
      if (!buyerUid) {
        throw new Error("User ID not found");
      }

      const sess = webCheckoutSessionRef.current;
      if (!sess || !sess.groups.length || sess.index >= sess.groups.length) {
        throw new Error("Checkout session expired. Please start again.");
      }

      const group = sess.groups[sess.index];
      console.log(`Recording web payment step ${sess.index + 1}/${sess.groups.length} for`, group.sellerId);

      await recordSingleBusinessTransaction(buyerUid, paymentIntent, group, group.walletApplied || 0);

      const nextIndex = sess.index + 1;
      if (nextIndex < sess.groups.length) {
        const nextSession = { groups: sess.groups, index: nextIndex };
        webCheckoutSessionRef.current = nextSession;
        setWebCheckoutSession(nextSession);
        await advanceWebCheckoutWithoutCard(buyerUid, nextSession);
        return;
      }

      await finishWebCheckoutSuccess();
    } catch (error) {
      console.error("Web payment submission error:", error);
      const sess = webCheckoutSessionRef.current;
      if (sess && sess.index > 0) {
        try {
          const paid = sess.groups.slice(0, sess.index).flatMap((g) => g.items);
          await removePaidItemsFromStorage(paid);
        } catch (e) {
          console.warn("Could not trim cart after failed multi-step web checkout:", e);
        }
        webCheckoutSessionRef.current = null;
        setWebCheckoutSession(null);
        setShowStripePayment(false);
      }
      setPaymentError(error);
      setShowPaymentFailure(true);
    } finally {
      setLoading(false);
    }
  };

  const handleCheckout = async () => {
    console.log("Checkout button pressed");
    console.log("Platform:", Platform.OS);

    if (!stripeInitialized) {
      Alert.alert("Error", "Payment system is not ready. Please try again.");
      return;
    }

    const needsShippingAddress = cartItems.some((it) => cartItemRequiresShippingAddress(it));
    if (
      needsShippingAddress &&
      !isShippingAddressComplete({
        enabled: true,
        firstName: shippingFirstName,
        lastName: shippingLastName,
        streetLine1: shippingStreetLine1,
        city: shippingCity,
        state: shippingState,
        zip: shippingZip,
      })
    ) {
      requestAnimationFrame(() => {
        const y = shippingSectionScrollYRef.current;
        if (y > 0) {
          scrollViewRef.current?.scrollTo({ y: Math.max(0, y - 16), animated: true });
        } else {
          scrollViewRef.current?.scrollToEnd({ animated: true });
        }
      });
      Alert.alert("Delivery address required", "Please complete First Name, Last Name, Street Address, City, State, and Zip for items being delivered.");
      return;
    }

    // Web Stripe flow
    if (isWeb) {
      try {
        setShowFeesDialog(true);
      } catch (error) {
        console.error("Error starting web checkout:", error);
        Alert.alert("Error", "An error occurred. Please try again.");
      }
      return;
    }

    const groups = buildSellerCheckoutGroups(cartItems, resolveItemBusinessName, ccFeePayerByBusinessUid);
    if (!groups.length) {
      Alert.alert("Error", "No billable items in your cart (missing seller information).");
      return;
    }
    const totalRows = cartItems.filter((it) => getCheckoutSellerId(it)).length;
    if (totalRows < cartItems.length) {
      Alert.alert("Error", "Some cart items cannot be checked out. Remove or fix items without a business or profile.");
      return;
    }

    const buyerUid = await AsyncStorage.getItem("profile_uid");
    if (!buyerUid) {
      Alert.alert("Error", "User ID not found. Please log in again.");
      return;
    }

    const completedGroups = [];
    try {
      setLoading(true);
      console.log("Starting checkout —", groups.length, "separate payment(s) for", groups.length, "seller(s)");

      const useableBalance = await fetchUseableWalletBalance(buyerUid);
      setUseableWalletBalance(useableBalance);
      const giftApps = buildGiftCardApplicationsBySeller(groups, checkoutGiftCards, giftCardSelectionByCode);
      const maxApplicable = getMaxApplicableWalletAmountAfterGiftCards(groups, useableBalance, giftApps.bySellerId);
      const amountToApply = roundMoney(Math.min(Math.max(0, walletAmountToApply), maxApplicable));
      setWalletAmountToApply(amountToApply);
      setWalletAmountDraft(formatWalletAmountInput(amountToApply));
      const payableGroups = applyTendersToCheckoutGroups(groups, amountToApply, giftApps.bySellerId);
      console.log(
        "Wallet useable balance:",
        useableBalance,
        "chosen wallet:",
        amountToApply,
        "gift cards:",
        giftApps.bySellerId,
        "payable groups:",
        payableGroups.map((g) => ({
          sellerId: g.sellerId,
          walletApplied: g.walletApplied,
          giftCardApplied: g.giftCardApplied,
          cardCharge: g.cardCharge,
          total: g.total,
        })),
      );

      for (let i = 0; i < payableGroups.length; i++) {
        const group = payableGroups[i];
        console.log(`Native checkout step ${i + 1}/${payableGroups.length}`, group.sellerId, {
          total: group.total,
          walletApplied: group.walletApplied,
          giftCardApplied: group.giftCardApplied,
          cardCharge: group.cardCharge,
        });

        let paymentIntentId = null;
        if (group.cardCharge >= 0.01) {
          const clientSecret = await createPaymentIntent(group.cardCharge, group.salesTaxTotal);
          const ok = await initializePaymentSheetForGroup(clientSecret, group.displayName);
          if (!ok) {
            throw new Error("Failed to initialize payment sheet");
          }

          const result = await presentPaymentSheet();
          if (result.error) {
            console.error("Payment error:", result.error);
            throw new Error(result.error.message || "Payment failed");
          }

          // Client secret is pi_xxx_secret_yyy — store only the PaymentIntent ID for refunds
          paymentIntentId = String(clientSecret || "").split("_secret_")[0];
          if (!paymentIntentId) {
            throw new Error("Invalid payment intent. Please try again.");
          }
        }

        await recordSingleBusinessTransaction(buyerUid, paymentIntentId, group, group.walletApplied || 0);
        completedGroups.push(group);
      }

      try {
        console.log("Clearing all cart data...");
        const keys = await AsyncStorage.getAllKeys();
        const cartKeys = keys.filter((key) => key.startsWith("cart_"));
        await Promise.all(cartKeys.map((key) => AsyncStorage.removeItem(key)));
        setCartItems([]);
        await invalidateCachedSearchResults();

        Alert.alert("Success", "Payment successful! Your order has been placed.", [{ text: "OK" }]);
      } catch (error) {
        console.error("Error clearing cart data:", error);
        Alert.alert("Error", "There was an error clearing your cart. Please try again.");
      }
    } catch (error) {
      console.error("Checkout error:", error);
      if (completedGroups.length > 0) {
        try {
          await removePaidItemsFromStorage(completedGroups.flatMap((g) => g.items));
        } catch (e) {
          console.warn("Failed to trim cart after partial checkout:", e);
        }
        const paidKeys = new Set(completedGroups.flatMap((g) => g.items.map((it) => (it.itemType === "expertise" ? `e:${it.expertise_uid}` : `s:${it.business_uid}:${it.bs_uid}`))));
        setCartItems((prev) => prev.filter((it) => !paidKeys.has(it.itemType === "expertise" ? `e:${it.expertise_uid}` : `s:${it.business_uid}:${it.bs_uid}`)));
        Alert.alert(
          "Partial checkout",
          `${completedGroups.length} of ${groups.length} payment(s) succeeded. Those items were removed from your cart. Remaining items are still in your cart. Please try again for the rest, or contact support if you were charged incorrectly.`,
        );
      } else {
        Alert.alert("Error", error.message || "An error occurred during checkout. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    console.log("ShoppingCartScreen mounted");
    console.log("Initial cart items:", initialCartItems);

    // Native: mounts only after StripeNativeProvider loads the key; web loads key at checkout.
    setStripeInitialized(true);

    // Get customer UID for web Stripe
    const getCustomerUid = async () => {
      try {
        const uid = await AsyncStorage.getItem("profile_uid");
        setCustomerUid(uid);
      } catch (error) {
        console.error("Error getting customer UID:", error);
      }
    };
    getCustomerUid();
  }, []);

  // Update local state when initialCartItems changes
  useEffect(() => {
    setCartItems(normalizeCartItemsFulfillment(Array.isArray(initialCartItems) ? initialCartItems : []));
  }, [initialCartItems]);

  const loadStripePublicKey = async (businessCode = checkoutBusinessCode) => {
    try {
      const publicKey = await fetchStripePublishableKey(businessCode);
      if (loadStripe) {
        const stripe = await loadStripe(publicKey);
        setStripePromise(stripe);
        return stripe;
      }
      throw new Error("Stripe loadStripe function not available");
    } catch (error) {
      console.error("Error loading Stripe public key:", error);
      Alert.alert("Error", "Failed to initialize payment system. Please try again.");
      throw error;
    }
  };

  const handleFulfillmentMethodChange = async (index, method) => {
    try {
      const newCartItems = [...cartItems];
      newCartItems[index] = { ...newCartItems[index], fulfillment_method: method };
      setCartItems(newCartItems);

      const item = newCartItems[index];
      if (item.itemType === "expertise") {
        const cartKey = item.cart_key || `cart_expertise_${item.expertise_uid}`;
        await AsyncStorage.setItem(cartKey, JSON.stringify(item));
      } else {
        const businessUid = item.business_uid;
        const businessItems = newCartItems.filter((row) => row.business_uid === businessUid);
        await AsyncStorage.setItem(`cart_${businessUid}`, JSON.stringify({ items: businessItems }));
      }
    } catch (error) {
      console.error("Error updating fulfillment method:", error);
      Alert.alert("Error", "Failed to update delivery option");
    }
  };

  const handleRemoveItem = async (index) => {
    try {
      const itemToRemove = cartItems[index];
      if (!itemToRemove) return;

      if (itemToRemove.itemType === "expertise") {
        await AsyncStorage.removeItem(itemToRemove.cart_key || `cart_expertise_${itemToRemove.expertise_uid}`);
      } else {
        const itemBusinessUid = itemToRemove.business_uid;
        const storedCartData = await AsyncStorage.getItem(`cart_${itemBusinessUid}`);
        let cartData = storedCartData ? JSON.parse(storedCartData) : { items: [] };
        cartData.items = cartData.items.filter((item) => item.bs_uid !== itemToRemove.bs_uid);
        if (cartData.items.length === 0) {
          await AsyncStorage.removeItem(`cart_${itemBusinessUid}`);
        } else {
          await AsyncStorage.setItem(`cart_${itemBusinessUid}`, JSON.stringify(cartData));
        }
      }

      setCartItems((prevItems) => prevItems.filter((_, i) => i !== index));
    } catch (error) {
      console.error("Error removing item from cart:", error);
      Alert.alert("Error", "Failed to remove item from cart");
    }
  };

  const handleQuantityChange = async (index, change) => {
    try {
      const newCartItems = [...cartItems];
      const item = newCartItems[index];
      const currentQuantity = item.quantity || 1;
      const newQuantity = Math.max(1, currentQuantity + change);

      const availableStock = item.itemType === "expertise" || item.bs_quantity != null ? getCartLineStockMax(item) : null;
      if (change > 0 && availableStock != null) {
        const maxQty = parseInt(availableStock, 10);
        if (!isNaN(maxQty) && newQuantity > maxQty) {
          Alert.alert("Stock limit", `Only ${maxQty} available for this item.`);
          return;
        }
      }

      if (newCartItems[index].itemType === "expertise") {
        newCartItems[index] = { ...newCartItems[index], quantity: newQuantity };
        setCartItems(newCartItems);
        const cartKey = newCartItems[index].cart_key || `cart_expertise_${newCartItems[index].expertise_uid}`;
        await AsyncStorage.setItem(cartKey, JSON.stringify(newCartItems[index]));
      } else {
        const itemUnitPrice = parsePrice(newCartItems[index].unitPrice ?? newCartItems[index].bs_cost_with_extras ?? newCartItems[index].bs_cost);
        newCartItems[index] = {
          ...newCartItems[index],
          quantity: newQuantity,
          totalPrice: (itemUnitPrice * newQuantity).toFixed(2),
        };
        setCartItems(newCartItems);
        const businessUid = newCartItems[index].business_uid;
        const businessItems = newCartItems.filter((item) => item.business_uid === businessUid);
        await AsyncStorage.setItem(`cart_${businessUid}`, JSON.stringify({ items: businessItems }));
      }
    } catch (error) {
      console.error("Error updating quantity:", error);
      Alert.alert("Error", "Failed to update quantity");
    }
  };

  const calculateTotal = () => {
    return cartItems.reduce((total, item) => {
      if (item.itemType === "expertise") {
        const cost = parsePrice(item.cost);
        const quantity = item.quantity || 1;
        return total + cost * quantity;
      }
      const cost = parsePrice(item.bs_cost);
      const quantity = item.quantity || 1;
      return total + cost * quantity;
    }, 0);
  };

  const createPaymentIntent = async (paymentTotal, salesTaxTotal = 0) => {
    try {
      console.log("Creating payment intent...");
      const profile_uid = await AsyncStorage.getItem("profile_uid");
      console.log("User profile UID:", profile_uid);

      if (!profile_uid) {
        throw new Error("User profile not found");
      }

      const total = paymentTotal !== undefined && paymentTotal !== null ? Number(paymentTotal) : calculateTotal();
      if (!Number.isFinite(total) || total <= 0) {
        throw new Error("Invalid payment amount");
      }
      console.log("Creating payment intent for amount:", total);

      const buyerNote = normalizeTransactionBuyerNote(transactionBuyerNote);
      const requestBody = {
        customer_uid: profile_uid,
        business_code: checkoutBusinessCode,
        transaction_buyer_note: buyerNote,
        payment_summary: {
          tax: parseFloat(Number(salesTaxTotal).toFixed(2)),
          total: Number(total).toFixed(2),
        },
      };

      console.log("============================================");
      console.log("ENDPOINT: CREATE_PAYMENT_INTENT");
      console.log("URL:", CREATE_PAYMENT_INTENT_ENDPOINT);
      console.log("METHOD: POST");
      console.log("REQUEST BODY:", JSON.stringify(requestBody, null, 2));
      console.log("============================================");

      const response = await fetch(CREATE_PAYMENT_INTENT_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      });

      console.log("RESPONSE STATUS:", response.status);
      console.log("RESPONSE OK:", response.ok);

      const data = await response.json();
      console.log("RESPONSE BODY:", JSON.stringify(data, null, 2));
      console.log("Payment intent created:", data);

      // The API returns the client secret directly as a string
      if (typeof data !== "string") {
        throw new Error("Invalid response format from payment intent creation");
      }

      return data; // Return the client secret directly
    } catch (error) {
      console.error("Error creating payment intent:", error);
      throw error;
    }
  };

  const initializePaymentSheetForGroup = async (clientSecret, merchantDisplayName) => {
    try {
      console.log("Initializing payment sheet with client secret", clientSecret);
      setCurrentClientSecret(clientSecret);

      const { error: initError } = await initPaymentSheet({
        merchantDisplayName: merchantDisplayName || businessName || "SmartLinks360",
        paymentIntentClientSecret: clientSecret,
        defaultBillingDetails: {
          name: "Customer Name",
        },
        appearance: {
          colors: {
            primary: "#9C45F7",
          },
        },
      });

      if (initError) {
        console.error("Payment initialization error:", initError);
        Alert.alert("Error", "Failed to initialize payment");
        return false;
      }

      console.log("Payment sheet initialized successfully");
      return true;
    } catch (error) {
      console.error("Payment initialization error:", error);
      Alert.alert("Error", "Failed to initialize payment");
      return false;
    }
  };

  /** POST one transaction row for one Stripe payment (one seller's lines only). */
  const recordSingleBusinessTransaction = async (buyerUid, paymentIntent, group, walletAmount = 0) => {
    try {
      console.log("Recording transaction for seller", group.sellerId, "items:", group.items, "wallet:", walletAmount);

      let buyerProfileId;
      if (!buyerUid.startsWith("110")) {
        buyerProfileId = await getProfileId(buyerUid);
        console.log("Buyer profile ID:", buyerProfileId);
      } else {
        buyerProfileId = buyerUid;
      }

      const merchandiseSubtotal = group.merchandiseSubtotal;
      const salesTaxTotal = group.salesTaxTotal;
      const processingFee = group.processingFee;
      const chargedTotal = group.total;
      const walletApplied = roundMoney(Math.max(0, Number(walletAmount) || 0));

      const defaultRecommender = recommender_profile_id && recommender_profile_id !== "Charity" ? recommender_profile_id : buyerProfileId;

      // In recordSingleBusinessTransaction, update the items map:
      const items = group.items.map((item) => {
        const normalizedItem = normalizeCartItemFulfillment(item);
        const qty = parseInt(normalizedItem.quantity, 10) || 1;
        const checkoutLineFields = buildCheckoutApiLineFields(normalizedItem);
        const bountyType = normalizedItem.itemType === "expertise" ? getOfferingBountyTypeForCheckout(normalizedItem) : normalizedItem.bs_bounty_type || "per_item";
        const bounty = normalizedItem.itemType === "expertise" ? parseOfferingBountyAmount(normalizedItem) : parsePrice(normalizedItem.bs_bounty);
        const sellerBusinessId = normalizedItem.business_uid || normalizedItem.profile_uid;
        const { pretax, tax } = cartLineMerchandiseAndTax(normalizedItem);
        const isExpertise = normalizedItem.itemType === "expertise";
        const expertiseUid = isExpertise ? String(normalizedItem.expertise_uid || "").trim() : "";
        const unitPrice = isExpertise ? (qty > 0 ? roundMoney(pretax / qty) : roundMoney(pretax)) : normalizedItem.unitPrice || parsePrice(normalizedItem.bs_cost);
        return {
          business_id: sellerBusinessId,
          bs_uid: isExpertise ? expertiseUid : normalizedItem.bs_uid,
          ...(isExpertise && expertiseUid ? { profile_expertise_uid: expertiseUid, expertise_uid: expertiseUid } : {}),
          item_type: isExpertise ? "expertise" : "service",
          bounty,
          bounty_type: bountyType,
          quantity: qty,
          recommender_profile_id: normalizedItem.bounty_recommender_profile_id || defaultRecommender,
          choices_extra_cost: normalizedItem.choicesExtraCost || 0,
          unit_price: unitPrice,
          ti_bs_cost: unitPrice,
          selected_choices: normalizedItem.selectedChoices || {},
          selected_choice_labels: normalizedItem.selectedChoiceLabels || {},
          selected_choice_items: normalizeSelectedChoiceItemsForApi(normalizedItem),
          special_instructions: normalizedItem.specialInstructions || "",
          ...checkoutLineFields,
        };
      });

      // total_costs = pretax merchandise only (matches "Merchandise subtotal" in fee dialog).
      // total_amount_paid = full customer obligation (wallet + card).
      // wallet_amount = portion taken from useable wallet balance.
      // total_taxes / total_fees break out the tax and fee portions of the charge.
      const salesTaxRounded = parseFloat(Number(salesTaxTotal).toFixed(2));
      const merchandiseRounded = parseFloat(Number(merchandiseSubtotal).toFixed(2));
      const shippingRounded = parseFloat(Number(group.shippingSubtotal || 0).toFixed(2));
      const needsShippingAddress = group.items.some((it) => cartItemRequiresShippingAddress(it));
      const shippingAddress = buildShippingAddressPayload({
        enabled: needsShippingAddress,
        firstName: shippingFirstName,
        lastName: shippingLastName,
        streetLine1: shippingStreetLine1,
        streetLine2: shippingStreetLine2,
        city: shippingCity,
        state: shippingState,
        zip: shippingZip,
      });
      const giftCards = Array.isArray(group.giftCards)
        ? group.giftCards
            .map((gc) => ({
              code: normalizeGiftCardCodeRaw(gc.code),
              amount: parseFloat(Number(gc.amount).toFixed(2)),
            }))
            .filter((gc) => gc.code && gc.amount >= 0.01)
        : [];
      const giftCardAmount = roundMoney(Math.max(0, Number(group.giftCardApplied) || 0));
      const transactionData = {
        profile_id: buyerProfileId,
        business_id: group.sellerId,
        stripe_payment_intent: paymentIntent || null,
        wallet_amount: walletApplied,
        gift_card_amount: parseFloat(Number(giftCardAmount).toFixed(2)),
        total_amount_paid: parseFloat(Number(chargedTotal).toFixed(2)),
        total_costs: merchandiseRounded,
        total_taxes: salesTaxRounded,
        total_shipping: shippingRounded,
        total_fees: parseFloat(Number(processingFee).toFixed(2)),
        items,
      };
      if (giftCards.length > 0) {
        transactionData.gift_cards = giftCards;
      }
      if (shippingAddress) {
        transactionData.shipping_address = shippingAddress;
      }
      if (group.hasActualShipping) {
        transactionData.shipping_actual_pending = 1;
        transactionData.shipping_note = "Seller will contact the buyer directly for actual shipping cost.";
      }
      transactionData.transaction_buyer_note = normalizeTransactionBuyerNote(transactionBuyerNote);

      console.log("[ShoppingCart] Transaction POST — each field before endpoint:");
      console.log({
        profile_id: transactionData.profile_id,
        business_id: transactionData.business_id,
        stripe_payment_intent: transactionData.stripe_payment_intent,
        wallet_amount: transactionData.wallet_amount,
        gift_card_amount: transactionData.gift_card_amount,
        gift_cards: transactionData.gift_cards || [],
        total_amount_paid: transactionData.total_amount_paid,
        total_costs: transactionData.total_costs,
        total_taxes: transactionData.total_taxes,
        total_shipping: transactionData.total_shipping,
        total_fees: transactionData.total_fees,
        items_count: Array.isArray(transactionData.items) ? transactionData.items.length : 0,
        items: transactionData.items,
      });

      console.log("Posting transaction for one seller (full JSON):", JSON.stringify(transactionData, null, 2));

      const response = await fetch(TRANSACTIONS_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(transactionData),
      });

      console.log("RESPONSE STATUS:", response.status);
      console.log("RESPONSE OK:", response.ok);

      const result = await response.json();
      console.log("RESPONSE BODY:", JSON.stringify(result, null, 2));
      console.log("Transaction recorded:", result);

      if (!response.ok) {
        throw new Error(`Failed to record transaction: ${result.message || "Unknown error"}`);
      }
    } catch (error) {
      console.error("Error recording transactions:", error);
      throw error;
    }
  };

  /** Remove specific line items from AsyncStorage (partial checkout success). */
  const removePaidItemsFromStorage = async (paidItems) => {
    const businessUidToRemoveBsUids = new Map();
    for (const item of paidItems) {
      if (item.itemType === "expertise") {
        const key = item.cart_key || `cart_expertise_${item.expertise_uid}`;
        await AsyncStorage.removeItem(key);
        continue;
      }
      const biz = item.business_uid;
      if (!biz || !item.bs_uid) continue;
      if (!businessUidToRemoveBsUids.has(biz)) businessUidToRemoveBsUids.set(biz, new Set());
      businessUidToRemoveBsUids.get(biz).add(item.bs_uid);
    }
    for (const [biz, uidSet] of businessUidToRemoveBsUids) {
      const stored = await AsyncStorage.getItem(`cart_${biz}`);
      if (!stored) continue;
      const cartData = JSON.parse(stored);
      cartData.items = (cartData.items || []).filter((row) => !uidSet.has(row.bs_uid));
      await AsyncStorage.setItem(`cart_${biz}`, JSON.stringify(cartData));
    }
  };

  const getProfileId = async (userUid) => {
    try {
      console.log("Fetching profile ID for user:", userUid);
      const endpoint = `${USER_PROFILE_INFO_ENDPOINT}/${userUid}`;

      console.log("============================================");
      console.log("ENDPOINT: GET_PROFILE_ID");
      console.log("URL:", endpoint);
      console.log("METHOD: GET");
      console.log("============================================");

      const response = await fetch(endpoint);

      console.log("RESPONSE STATUS:", response.status);
      console.log("RESPONSE OK:", response.ok);

      const data = await response.json();
      console.log("RESPONSE BODY:", JSON.stringify(data, null, 2));
      console.log("Profile data received:", data);

      if (data && data.personal_info && data.personal_info.profile_personal_uid) {
        const profileId = data.personal_info.profile_personal_uid;
        console.log("Extracted profile ID:", profileId);
        return profileId;
      }
      throw new Error("Profile ID not found");
    } catch (error) {
      console.error("Error fetching profile ID:", error);
      throw error;
    }
  };

  const checkoutSellerGroups = buildSellerCheckoutGroups(cartItems, resolveItemBusinessName, ccFeePayerByBusinessUid);
  const giftCardAppsPreview = buildGiftCardApplicationsBySeller(checkoutSellerGroups, checkoutGiftCards, giftCardSelectionByCode);
  const maxWalletApplicable = getMaxApplicableWalletAmountAfterGiftCards(checkoutSellerGroups, useableWalletBalance, giftCardAppsPreview.bySellerId);
  const clampedWalletAmount = roundMoney(Math.min(Math.max(0, walletAmountToApply), maxWalletApplicable));
  const sellerGroupsPreview = applyTendersToCheckoutGroups(checkoutSellerGroups, clampedWalletAmount, giftCardAppsPreview.bySellerId);
  const cartLineProcessingFeeMap = buildCartLineProcessingFeeMap(sellerGroupsPreview, getCartItemCreditCardFeeBase);
  const multiSellerCheckout = sellerGroupsPreview.length > 1;
  const hasExpertiseInCart = cartItems.some((it) => it.itemType === "expertise");
  const cartHasShipFulfillmentLines = cartItems.some((it) => cartItemRequiresShippingAddress(it));
  const cartRequiresBuyerPaysShipping = cartItems.some((it) => isCartItemBuyerPaysShipping(it));
  const feeDialogFirstGroup = sellerGroupsPreview[0];
  const showWalletPaymentControls = useableWalletBalance > 0;
  // Skip the gift-card section entirely when the buyer has no active cards for cart sellers.
  const showGiftCardPaymentControls = checkoutGiftCards.length > 0;
  const totalWalletAppliedPreview = roundMoney(sellerGroupsPreview.reduce((sum, g) => sum + (g.walletApplied || 0), 0));
  const totalGiftCardAppliedPreview = roundMoney(sellerGroupsPreview.reduce((sum, g) => sum + (g.giftCardApplied || 0), 0));
  const totalCardChargePreview = roundMoney(sellerGroupsPreview.reduce((sum, g) => sum + (g.cardCharge || 0), 0));

  const giftCardBlockedSellerIdsKey = checkoutSellerGroups
    .filter((g) => sellerGroupContainsGiftCardProduct(g))
    .map((g) => String(g.sellerId).trim())
    .sort()
    .join(",");

  // Clear selections that cannot apply (buying GC products, or card not yet verified).
  useEffect(() => {
    const blockedSellerIds = new Set(giftCardBlockedSellerIdsKey ? giftCardBlockedSellerIdsKey.split(",") : []);
    if (!checkoutGiftCards.length) return;
    setGiftCardSelectionByCode((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const card of checkoutGiftCards) {
        const sellerId = String(card.business_id || "").trim();
        const code = normalizeGiftCardCodeRaw(card.ti_gift_card_code);
        if (!code || !next[code]?.enabled) continue;
        const blockedSeller = blockedSellerIds.has(sellerId);
        const unverified = !resolveGiftCardCheckoutEligibility(card).redeemable;
        if (blockedSeller || unverified) {
          next[code] = emptyGiftCardSelection();
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [giftCardBlockedSellerIdsKey, checkoutGiftCards]);

  useEffect(() => {
    if (walletAmountToApply > maxWalletApplicable) {
      setWalletAmountToApply(maxWalletApplicable);
      setWalletAmountDraft(formatWalletAmountInput(maxWalletApplicable));
    }
  }, [maxWalletApplicable, walletAmountToApply]);

  const commitWalletAmountDraft = useCallback(
    (rawText) => {
      const parsed = parseWalletAmountInput(rawText);
      const next = roundMoney(Math.min(Math.max(0, parsed == null ? 0 : parsed), maxWalletApplicable));
      setWalletAmountToApply(next);
      setWalletAmountDraft(formatWalletAmountInput(next));
    },
    [maxWalletApplicable],
  );

  const setWalletAmountQuick = useCallback(
    (amount) => {
      const next = roundMoney(Math.min(Math.max(0, Number(amount) || 0), maxWalletApplicable));
      setWalletAmountToApply(next);
      setWalletAmountDraft(formatWalletAmountInput(next));
    },
    [maxWalletApplicable],
  );

  const toggleGiftCardEnabled = useCallback((code, cardRemaining, sellerDue) => {
    const key = normalizeGiftCardCodeRaw(code);
    if (!key) return;
    setGiftCardSelectionByCode((prev) => {
      const current = prev[key] || emptyGiftCardSelection();
      const enabled = !current.enabled;
      const maxApply = roundMoney(Math.min(Math.max(0, cardRemaining), Math.max(0, sellerDue)));
      return {
        ...prev,
        [key]: enabled ? { enabled: true, useFull: true, amount: maxApply } : { enabled: false, useFull: true, amount: 0 },
      };
    });
  }, []);

  const setGiftCardUseFull = useCallback((code, useFull, cardRemaining, sellerDue) => {
    const key = normalizeGiftCardCodeRaw(code);
    if (!key) return;
    const maxApply = roundMoney(Math.min(Math.max(0, cardRemaining), Math.max(0, sellerDue)));
    setGiftCardSelectionByCode((prev) => {
      const current = prev[key] || emptyGiftCardSelection();
      return {
        ...prev,
        [key]: {
          ...current,
          enabled: true,
          useFull,
          amount: useFull ? maxApply : roundMoney(Math.min(current.amount || 0, maxApply)),
        },
      };
    });
  }, []);

  const setGiftCardPartialAmount = useCallback((code, rawText, cardRemaining, sellerDue) => {
    const key = normalizeGiftCardCodeRaw(code);
    if (!key) return;
    const parsed = parseWalletAmountInput(rawText);
    const maxApply = roundMoney(Math.min(Math.max(0, cardRemaining), Math.max(0, sellerDue)));
    const amount = roundMoney(Math.min(Math.max(0, parsed == null ? 0 : parsed), maxApply));
    setGiftCardSelectionByCode((prev) => {
      const current = prev[key] || emptyGiftCardSelection();
      return {
        ...prev,
        [key]: { ...current, enabled: true, useFull: false, amount },
      };
    });
  }, []);

  const webStripeAmount =
    webCheckoutSession && webCheckoutSession.groups[webCheckoutSession.index]
      ? (webCheckoutSession.groups[webCheckoutSession.index].cardCharge ?? webCheckoutSession.groups[webCheckoutSession.index].total)
      : 0;
  const webCheckoutPayeeDisplayName =
    (webCheckoutSession?.groups?.[webCheckoutSession.index]?.displayName && String(webCheckoutSession.groups[webCheckoutSession.index].displayName).trim()) ||
    (feeDialogFirstGroup?.displayName && String(feeDialogFirstGroup.displayName).trim()) ||
    null;
  const shippingAddressComplete = isShippingAddressComplete({
    enabled: cartHasShipFulfillmentLines,
    firstName: shippingFirstName,
    lastName: shippingLastName,
    streetLine1: shippingStreetLine1,
    city: shippingCity,
    state: shippingState,
    zip: shippingZip,
  });
  const checkoutBlockedByShipping = cartHasShipFulfillmentLines && !shippingAddressComplete;
  const checkoutDisabled = loading || checkoutBlockedByShipping;
  const groupCartBySeller = checkoutSellerGroups.length > 1 || business_uid === "all";
  const cartDisplayGroups = groupCartBySeller
    ? checkoutSellerGroups.map((group) => ({
        key: group.sellerId,
        displayName: group.displayName,
        entries: group.items.map((item) => ({ item, index: findCartItemIndex(cartItems, item) })),
      }))
    : [{ key: "single", displayName: null, entries: cartItems.map((item, index) => ({ item, index })) }];

  const content = (
    <View style={styles.container}>
      {/* Header */}
      <SmartLinksBrandHeader screen='account' pageTitle='Shopping Cart' onBackPress={() => navigation.goBack()} />

      <SafeAreaView style={styles.safeArea}>
        <ScrollView ref={scrollViewRef} style={styles.scrollView} contentContainerStyle={styles.content}>
          {cartItems.length === 0 ? (
            <Text style={styles.emptyCart}>Your cart is empty</Text>
          ) : (
            <>
              {showVendorHeader ? (
                <View style={styles.cartVendorHeader}>
                  <Text style={styles.cartVendorLabel}>Business</Text>
                  <Text style={styles.businessName}>{businessName}</Text>
                </View>
              ) : null}
              {cartDisplayGroups.map((group) => (
                <View key={group.key} style={groupCartBySeller ? styles.cartSellerGroup : undefined}>
                  {groupCartBySeller && group.displayName ? (
                    <View style={styles.cartSellerGroupHeader}>
                      <Text style={styles.cartSellerGroupLabel}>Seller</Text>
                      <Text style={styles.cartSellerGroupName}>{group.displayName}</Text>
                    </View>
                  ) : null}
                  {group.entries.map(({ item, index }) => {
                    const lineBusiness = resolveItemBusinessName(item);
                    const showLineBusiness = !groupCartBySeller && Boolean(lineBusiness) && (item.itemType === "expertise" || business_uid === "all" || !showVendorHeader);
                    const productName = String(item.bs_service_name || "").trim();
                    const itemTitle = item.itemType === "expertise" ? String(item.title || "Offering").trim() : productName || "Item";
                    const lineFeeKey = cartLineProcessingFeeKey(item);
                    const allocatedProcessingFee = cartLineProcessingFeeMap.has(lineFeeKey) ? cartLineProcessingFeeMap.get(lineFeeKey) : undefined;
                    const breakdown = getCartLineChargeBreakdown(item, allocatedProcessingFee, ccFeePayerByBusinessUid);
                    const bountyTotal = getCartLineBountyTotal(item);
                    const remainingAddQty = getCartLineRemainingAddQuantity(item);
                    return (
                      <View key={`${group.key}-${index}`} style={styles.cartItemContainer}>
                        <View style={styles.cartItemCard}>
                          <View style={styles.cartItemTopRow}>
                            <View style={styles.cartItemDetails}>
                              {showLineBusiness ? <Text style={styles.cartItemSeller}>{lineBusiness}</Text> : null}
                              <Text style={styles.cartItemTitle}>{itemTitle}</Text>
                              <CartItemCustomizationText item={item} />
                              <CartStockBadge item={item} />
                              <CartLineDetails item={item} onFulfillmentSelect={(method) => handleFulfillmentMethodChange(index, method)} />
                            </View>
                            <View style={styles.cartItemActions}>
                              <TouchableOpacity style={styles.cartItemRemoveButton} onPress={() => handleRemoveItem(index)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
                                <Ionicons name='close' size={14} color='#fff' />
                              </TouchableOpacity>
                              <View style={styles.cartItemQtyPill}>
                                <TouchableOpacity style={styles.cartItemQtyButton} onPress={() => handleQuantityChange(index, -1)}>
                                  <Ionicons name='remove' size={18} color='#9C45F7' />
                                </TouchableOpacity>
                                <Text style={styles.cartItemQtyValue}>{breakdown.qty}</Text>
                                <TouchableOpacity style={styles.cartItemQtyButton} onPress={() => handleQuantityChange(index, 1)} disabled={remainingAddQty != null && remainingAddQty <= 0}>
                                  <Ionicons name='add' size={18} color='#9C45F7' />
                                </TouchableOpacity>
                              </View>
                            </View>
                          </View>

                          <View style={styles.cartItemDivider} />

                          <View style={styles.cartBreakdownSection}>
                            <CartBreakdownRow label={`Item (${breakdown.qty} × ${formatCartMoney(item, breakdown.unitPrice)})`} value={formatCartMoney(item, breakdown.itemSubtotal)} />
                            {breakdown.shippingApplicable ? <CartBreakdownRow label={cartLineDeliveryChargeLabel(item)} value={formatCartMoney(item, breakdown.shippingAmount)} /> : null}
                            {breakdown.taxable && breakdown.tax > 0 ? (
                              <CartBreakdownRow label={breakdown.taxRateLabel ? `Tax (${breakdown.taxRateLabel})` : "Tax"} value={formatCartMoney(item, breakdown.tax)} />
                            ) : null}
                            {breakdown.buyerPaysCardFee ? <CartBreakdownRow label='Card processing fee' value={formatCartMoney(item, breakdown.processingFee)} /> : null}
                            {breakdown.shippingIsActual ? (
                              <Text style={styles.cartShippingActualNote}>
                                {item.itemType === "expertise"
                                  ? "Seller will contact the buyer directly for actual delivery charge."
                                  : "Seller will contact the buyer directly for actual shipping cost."}
                              </Text>
                            ) : null}
                          </View>

                          <View style={styles.cartItemDivider} />

                          <View style={styles.cartChargeRow}>
                            <Text style={styles.cartChargeLabel}>You&apos;ll be charged</Text>
                            <Text style={styles.cartChargeValue}>{formatCartMoney(item, breakdown.totalCharge)}</Text>
                          </View>

                          {bountyTotal > 0 ? (
                            <View style={styles.cartBountyNoteBlock}>
                              <View style={styles.cartBountyNoteRow}>
                                <View style={styles.bountyNoteLabelRow}>
                                  <Text style={styles.bountyNoteLabel}>Bounty (paid by Seller)</Text>
                                  <BountyInfoTooltip perspective='referrer' darkMode={false} placement='left' />
                                </View>
                                <Text style={styles.bountyNoteValue}>{formatCartMoney(item, bountyTotal)}</Text>
                              </View>
                              <Text style={styles.cartBountyAvailabilityNote}>{getCartLineBountyAvailabilityNote(item)}</Text>
                            </View>
                          ) : null}
                        </View>
                      </View>
                    );
                  })}
                </View>
              ))}
              {cartHasShipFulfillmentLines ? (
                <View
                  collapsable={false}
                  style={styles.shippingCard}
                  onLayout={(e) => {
                    shippingSectionScrollYRef.current = e.nativeEvent.layout.y;
                  }}
                >
                  <Text style={styles.shippingSectionTitle}>Delivery address</Text>
                  {cartRequiresBuyerPaysShipping ? <Text style={styles.shippingRequiredNote}>Required for items being shipped to you.</Text> : null}
                  <View style={styles.shippingFields}>
                    <Text style={styles.shippingFieldLabel}>First Name *</Text>
                    <TextInput style={styles.shippingInput} value={shippingFirstName} onChangeText={setShippingFirstName} placeholder='First Name' autoCapitalize='words' autoCorrect={false} />
                    <Text style={styles.shippingFieldLabel}>Last Name *</Text>
                    <TextInput style={styles.shippingInput} value={shippingLastName} onChangeText={setShippingLastName} placeholder='Last Name' autoCapitalize='words' autoCorrect={false} />
                    <Text style={styles.shippingFieldLabel}>Street Address *</Text>
                    <TextInput
                      style={styles.shippingInput}
                      value={shippingStreetLine1}
                      onChangeText={setShippingStreetLine1}
                      placeholder='Street Address Line 1'
                      autoCapitalize='words'
                      autoCorrect={false}
                    />
                    <TextInput
                      style={styles.shippingInput}
                      value={shippingStreetLine2}
                      onChangeText={setShippingStreetLine2}
                      placeholder='Street Address Line 2 (optional)'
                      autoCapitalize='words'
                      autoCorrect={false}
                    />
                    <View style={styles.shippingCityStateZipRow}>
                      <View style={styles.shippingCityField}>
                        <Text style={styles.shippingFieldLabel}>City *</Text>
                        <TextInput style={styles.shippingInput} value={shippingCity} onChangeText={setShippingCity} placeholder='City' autoCapitalize='words' autoCorrect={false} />
                      </View>
                      <View style={styles.shippingStateField}>
                        <Text style={styles.shippingFieldLabel}>State *</Text>
                        <TextInput style={styles.shippingInput} value={shippingState} onChangeText={setShippingState} placeholder='State' autoCapitalize='words' autoCorrect={false} />
                      </View>
                      <View style={styles.shippingZipField}>
                        <Text style={styles.shippingFieldLabel}>Zip *</Text>
                        <TextInput
                          style={[styles.shippingInput, styles.shippingInputLast]}
                          value={shippingZip}
                          onChangeText={setShippingZip}
                          placeholder='Zip'
                          keyboardType='number-pad'
                          autoCorrect={false}
                        />
                      </View>
                    </View>
                  </View>
                </View>
              ) : null}
              <View style={styles.totalContainer}>
                {showGiftCardPaymentControls ? (
                  <View style={styles.walletPaymentSection}>
                    <Text style={styles.walletPaymentTitle}>Pay with gift card</Text>
                    <Text style={styles.walletPaymentHint}>
                      Gift cards apply to pre-tax merchandise only at the issuing business. Only verified gift cards can be used. Check a card to use its full remaining balance (capped at merchandise),
                      or enter a partial amount. Gift cards cannot be used to buy gift cards.
                    </Text>
                    {checkoutSellerGroups.map((group) => {
                      const sellerCards = checkoutGiftCards.filter((c) => String(c.business_id || "").trim() === String(group.sellerId).trim());
                      if (!sellerCards.length) return null;
                      const buyingGiftCards = sellerGroupContainsGiftCardProduct(group);
                      const sellerDue = getGiftCardEligiblePreTaxAmount(group);
                      const sectionDisabled = buyingGiftCards;
                      return (
                        <View
                          key={`gc-seller-${group.sellerId}`}
                          style={[styles.giftCardSellerBlock, sectionDisabled && styles.giftCardSellerBlockDisabled]}
                          pointerEvents={sectionDisabled ? "none" : "auto"}
                        >
                          {multiSellerCheckout || sellerCards.length ? <Text style={[styles.perBusinessTitle, { marginBottom: 6 }]}>{group.displayName}</Text> : null}
                          {sectionDisabled ? (
                            <Text style={styles.giftCardDisabledHint}>Gift cards cannot be used to purchase gift cards. This section is unavailable for this order.</Text>
                          ) : null}
                          {sellerCards.map((card) => {
                            const code = normalizeGiftCardCodeRaw(card.ti_gift_card_code);
                            const eligibility = resolveGiftCardCheckoutEligibility(card);
                            const remaining = eligibility.remaining;
                            const cardDisabled = sectionDisabled || !eligibility.redeemable;
                            const sel = cardDisabled ? emptyGiftCardSelection() : giftCardSelectionByCode[code] || emptyGiftCardSelection();
                            const maxApply = roundMoney(Math.min(remaining, sellerDue));
                            const appliedPreview = cardDisabled
                              ? 0
                              : sellerGroupsPreview.find((g) => String(g.sellerId) === String(group.sellerId))?.giftCards?.find((g) => g.code === code)?.amount || 0;
                            return (
                              <View key={code} style={[styles.giftCardRow, cardDisabled && styles.giftCardRowDisabled]}>
                                <TouchableOpacity
                                  style={styles.giftCardCheckRow}
                                  onPress={() => {
                                    if (!eligibility.verified) {
                                      Alert.alert("Gift card", "Confirm receipt for this gift card purchase before using it at checkout.");
                                      return;
                                    }
                                    toggleGiftCardEnabled(code, remaining, sellerDue);
                                  }}
                                  activeOpacity={0.7}
                                  disabled={cardDisabled}
                                >
                                  <Ionicons
                                    name={sel.enabled ? "checkbox" : "square-outline"}
                                    size={20}
                                    color={cardDisabled ? "#bbb" : sel.enabled ? "#18884A" : "#666"}
                                  />
                                  <View style={{ flex: 1, marginLeft: 8 }}>
                                    <Text style={[styles.giftCardCodeText, cardDisabled && styles.giftCardTextDisabled]}>{code}</Text>
                                    <Text style={[styles.giftCardMetaText, cardDisabled && styles.giftCardTextDisabled]}>
                                      {card.item_name || "Gift Card"} · Remaining ${remaining.toFixed(2)}
                                    </Text>
                                    <Text style={[styles.giftCardStatusText, cardDisabled && styles.giftCardTextDisabled]}>
                                      {eligibility.shippedLabel} · {eligibility.verifiedLabel}
                                      {!eligibility.verified ? " — verify receipt to use" : ""}
                                    </Text>
                                  </View>
                                </TouchableOpacity>
                                {sel.enabled && !cardDisabled ? (
                                  <View style={styles.giftCardApplyControls}>
                                    <TouchableOpacity style={styles.giftCardCheckRow} onPress={() => setGiftCardUseFull(code, true, remaining, sellerDue)} activeOpacity={0.7}>
                                      <Ionicons name={sel.useFull ? "checkbox" : "square-outline"} size={18} color={sel.useFull ? "#18884A" : "#666"} />
                                      <Text style={styles.giftCardMetaText}> Use full (up to ${maxApply.toFixed(2)})</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity style={[styles.giftCardCheckRow, { marginTop: 4 }]} onPress={() => setGiftCardUseFull(code, false, remaining, sellerDue)} activeOpacity={0.7}>
                                      <Ionicons name={!sel.useFull ? "checkbox" : "square-outline"} size={18} color={!sel.useFull ? "#18884A" : "#666"} />
                                      <Text style={styles.giftCardMetaText}> Partial amount</Text>
                                    </TouchableOpacity>
                                    {!sel.useFull ? (
                                      <View style={[styles.walletAmountRow, { marginTop: 6 }]}>
                                        <Text style={styles.walletAmountPrefix}>$</Text>
                                        <TextInput
                                          style={styles.walletAmountInput}
                                          value={String(sel.amount ?? "")}
                                          onChangeText={(text) => setGiftCardPartialAmount(code, text, remaining, sellerDue)}
                                          keyboardType='decimal-pad'
                                          placeholder='0.00'
                                          accessibilityLabel='Gift card amount to apply'
                                        />
                                      </View>
                                    ) : null}
                                    <Text style={styles.giftCardAppliedText}>Applying ${Number(appliedPreview || 0).toFixed(2)} to merchandise</Text>
                                  </View>
                                ) : null}
                              </View>
                            );
                          })}
                        </View>
                      );
                    })}
                    {totalGiftCardAppliedPreview > 0 ? (
                      <View style={styles.totalRow}>
                        <Text style={styles.totalLabel}>Gift cards applied (pre-tax)</Text>
                        <Text style={styles.totalValue}>-${totalGiftCardAppliedPreview.toFixed(2)}</Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}
                {showWalletPaymentControls ? (
                  <View style={styles.walletPaymentSection}>
                    <Text style={styles.walletPaymentTitle}>Pay with wallet</Text>
                    <Text style={styles.walletPaymentHint}>
                      Available to spend: ${useableWalletBalance.toFixed(2)}. Ready to use on purchases. Apply any amount from $0.00 up to ${maxWalletApplicable.toFixed(2)}; the rest is charged to
                      your card (card fee applies only to the card portion).
                    </Text>
                    <View style={styles.walletAmountRow}>
                      <Text style={styles.walletAmountPrefix}>$</Text>
                      <TextInput
                        style={styles.walletAmountInput}
                        value={walletAmountDraft}
                        onChangeText={(text) => {
                          const cleaned = String(text ?? "").replace(/[^0-9.]/g, "");
                          setWalletAmountDraft(cleaned);
                          const parsed = parseWalletAmountInput(cleaned);
                          if (parsed != null) {
                            setWalletAmountToApply(roundMoney(Math.min(Math.max(0, parsed), maxWalletApplicable)));
                          }
                        }}
                        onBlur={() => commitWalletAmountDraft(walletAmountDraft)}
                        onSubmitEditing={() => commitWalletAmountDraft(walletAmountDraft)}
                        keyboardType='decimal-pad'
                        placeholder='0.00'
                        returnKeyType='done'
                        accessibilityLabel='Wallet amount to apply'
                      />
                    </View>
                    <View style={styles.walletQuickRow}>
                      <TouchableOpacity style={styles.walletQuickBtn} onPress={() => setWalletAmountQuick(0)} activeOpacity={0.7}>
                        <Text style={styles.walletQuickBtnText}>Use $0</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.walletQuickBtn} onPress={() => setWalletAmountQuick(maxWalletApplicable)} activeOpacity={0.7}>
                        <Text style={styles.walletQuickBtnText}>Use max (${maxWalletApplicable.toFixed(2)})</Text>
                      </TouchableOpacity>
                    </View>
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Wallet applied</Text>
                      <Text style={styles.totalValue}>-${totalWalletAppliedPreview.toFixed(2)}</Text>
                    </View>
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Charged to card</Text>
                      <Text style={styles.totalValue}>${totalCardChargePreview.toFixed(2)}</Text>
                    </View>
                  </View>
                ) : null}
                <Text style={styles.multiSellerHint}>
                  {showWalletPaymentControls ? `You chose $${clampedWalletAmount.toFixed(2)} from your wallet; any remainder is charged to your card. ` : null}
                  {hasExpertiseInCart
                    ? "Offering and expertise purchases include a credit card processing fee (3%, $0.30 minimum) in each seller total below (same as when you added them to the cart). "
                    : null}
                  {multiSellerCheckout
                    ? `You will complete ${sellerGroupsPreview.length} separate payments (one per business). Sales tax is computed per item. For business services only, credit card processing (3%, $0.30 minimum) applies when that business has “buyer pays” card fees.`
                    : hasExpertiseInCart
                      ? "Sales tax is computed per item when applicable (including taxable offerings). For business services only, credit card processing (3%, $0.30 minimum) applies when the business has “buyer pays” card fees."
                      : "Sales tax is computed per item. Credit card processing (3%, $0.30 minimum) applies only when the business has “buyer pays” card fees."}
                </Text>
                {sellerGroupsPreview.map((g) => (
                  <View key={g.sellerId} style={styles.perBusinessBlock}>
                    {multiSellerCheckout ? <Text style={styles.perBusinessTitle}>{g.displayName}</Text> : null}
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Merchandise subtotal</Text>
                      <Text style={styles.totalValue}>${g.merchandiseSubtotal.toFixed(2)}</Text>
                    </View>
                    {(g.giftCardApplied || 0) > 0 ? (
                      <View style={styles.totalRow}>
                        <Text style={styles.totalLabel}>Gift card (pre-tax)</Text>
                        <Text style={styles.totalValue}>-${(g.giftCardApplied || 0).toFixed(2)}</Text>
                      </View>
                    ) : null}
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>Sales tax</Text>
                      <Text style={styles.totalValue}>${g.salesTaxTotal.toFixed(2)}</Text>
                    </View>
                    {g.hasFixedShipping || g.hasWaivedDeliveryCharge ? (
                      <View style={styles.totalRow}>
                        <Text style={styles.totalLabel}>{g.hasWaivedDeliveryCharge && !g.hasFixedShipping ? "Delivery charge" : "Delivery charge (buyer fixed)"}</Text>
                        <Text style={styles.totalValue}>${g.shippingSubtotal.toFixed(2)}</Text>
                      </View>
                    ) : null}
                    {g.hasActualShipping ? (
                      <View style={styles.shippingActualBlock}>
                        <View style={styles.totalRow}>
                          <Text style={styles.totalLabel}>Delivery charge (actual cost)</Text>
                          <Text style={styles.totalValue}>$0.00</Text>
                        </View>
                        <Text style={styles.shippingActualNote}>Seller will contact the buyer directly for actual delivery charge.</Text>
                      </View>
                    ) : null}
                    <View style={styles.totalRow}>
                      <Text style={styles.totalLabel}>{CREDIT_CARD_FEE_DISPLAY_LABEL}</Text>
                      <Text style={styles.totalValue}>${g.processingFee.toFixed(2)}</Text>
                    </View>
                    {!g.buyerPaysCardFee ? <Text style={styles.cardFeeWaivedNote}>Business pays card fees — the processing line above is $0.00.</Text> : null}
                    <View style={[styles.totalRow, styles.perBusinessTotalRow]}>
                      <Text style={styles.totalLabel}>Total Charge</Text>
                      <Text style={styles.totalValue}>${g.total.toFixed(2)}</Text>
                    </View>
                    {showWalletPaymentControls && (g.walletApplied || 0) > 0 ? (
                      <View style={styles.totalRow}>
                        <Text style={styles.totalLabel}>Paid from Wallet</Text>
                        <Text style={styles.totalValue}>-${(g.walletApplied || 0).toFixed(2)}</Text>
                      </View>
                    ) : null}
                    {showWalletPaymentControls || (g.giftCardApplied || 0) > 0 ? (
                      <View style={styles.totalRow}>
                        <Text style={styles.totalLabel}>Charged to card</Text>
                        <Text style={styles.totalValue}>${(g.cardCharge || 0).toFixed(2)}</Text>
                      </View>
                    ) : null}
                  </View>
                ))}
                {multiSellerCheckout ? (
                  <View style={[styles.totalRow, styles.grandTotalRow]}>
                    <Text style={styles.grandTotalLabel}>Grand total</Text>
                    <Text style={styles.grandTotalValue}>${sellerGroupsPreview.reduce((sum, g) => sum + g.total, 0).toFixed(2)}</Text>
                  </View>
                ) : null}
              </View>

              <View style={styles.buyerNoteCard}>
                <Text style={styles.buyerNoteTitle}>Transaction notes (optional)</Text>
                <Text style={styles.buyerNoteHint}>Add a note for this purchase (up to {TRANSACTION_BUYER_NOTE_MAX_LENGTH} characters).</Text>
                <TextInput
                  style={styles.buyerNoteInput}
                  placeholder='e.g. Gift for Jane'
                  placeholderTextColor='#aaa'
                  multiline
                  maxLength={TRANSACTION_BUYER_NOTE_MAX_LENGTH}
                  value={transactionBuyerNote}
                  onChangeText={setTransactionBuyerNote}
                  textAlignVertical='top'
                />
              </View>
            </>
          )}
        </ScrollView>

        {cartItems.length > 0 && (
          <View style={styles.footer}>
            <TouchableOpacity
              style={[styles.checkoutButton, checkoutDisabled && styles.checkoutButtonDisabled]}
              onPress={() => {
                console.log("Checkout button pressed - direct handler");
                handleCheckout();
              }}
              disabled={checkoutDisabled}
            >
              <Text style={[styles.checkoutButtonText, checkoutDisabled && styles.checkoutButtonTextDisabled]}>{loading ? "Processing..." : "Proceed to Checkout"}</Text>
            </TouchableOpacity>
            {checkoutBlockedByShipping ? <Text style={styles.checkoutBlockedHint}>Enter a complete delivery address to continue.</Text> : null}
            <TouchableOpacity style={styles.returnButton} onPress={handleReturnPress} disabled={loading}>
              <Text style={styles.returnButtonText}>{returnButtonLabel}</Text>
            </TouchableOpacity>
          </View>
        )}

        <BottomNavBar navigation={navigation} />
      </SafeAreaView>

      {/* Web Stripe Components */}
      {isWeb && (
        <>
          <StripeFeesDialog
            show={showFeesDialog}
            setShow={setShowFeesDialog}
            onContinue={handleFeesDialogContinue}
            onCancel={() => {
              setShowFeesDialog(false);
              setLoading(false);
              webCheckoutSessionRef.current = null;
              setWebCheckoutSession(null);
            }}
            subtitle={
              cartItems.length > 0 && multiSellerCheckout && feeDialogFirstGroup
                ? `You will complete ${sellerGroupsPreview.length} separate payments (one per business). This step is for: ${feeDialogFirstGroup.displayName}.`
                : null
            }
            merchandiseSubtotal={feeDialogFirstGroup ? feeDialogFirstGroup.merchandiseSubtotal : undefined}
            salesTaxTotal={feeDialogFirstGroup ? feeDialogFirstGroup.salesTaxTotal : undefined}
            shippingSubtotal={feeDialogFirstGroup ? feeDialogFirstGroup.shippingSubtotal : undefined}
            shippingLabel={feeDialogFirstGroup ? sellerGroupDeliveryChargeLabel(feeDialogFirstGroup) : undefined}
            hasActualShipping={feeDialogFirstGroup ? feeDialogFirstGroup.hasActualShipping : undefined}
            cardProcessingFee={feeDialogFirstGroup ? feeDialogFirstGroup.processingFee : undefined}
            buyerPaysCardFee={feeDialogFirstGroup ? feeDialogFirstGroup.buyerPaysCardFee : undefined}
            walletApplied={feeDialogFirstGroup ? feeDialogFirstGroup.walletApplied : undefined}
            giftCardApplied={feeDialogFirstGroup ? feeDialogFirstGroup.giftCardApplied : undefined}
            cardCharge={feeDialogFirstGroup ? feeDialogFirstGroup.cardCharge : undefined}
            subtotal={feeDialogFirstGroup ? (feeDialogFirstGroup.subtotalWithShipping ?? feeDialogFirstGroup.subtotalAfterTax) : null}
            totalWithFee={feeDialogFirstGroup ? feeDialogFirstGroup.total : null}
            payeeBusinessName={feeDialogFirstGroup?.displayName ?? null}
          />
          {stripePromise && customerUid && (
            <StripePayment
              key={`stripe-pay-${webCheckoutSession?.index ?? 0}-${webStripeAmount}-${checkoutBusinessCode}`}
              message={checkoutBusinessCode}
              amount={webStripeAmount || 0}
              paidBy={customerUid}
              payeeBusinessName={webCheckoutPayeeDisplayName}
              transactionBuyerNote={transactionBuyerNote}
              checkoutStepLabel={webCheckoutSession && webCheckoutSession.groups.length > 1 ? `Payment ${webCheckoutSession.index + 1} of ${webCheckoutSession.groups.length}` : null}
              show={showStripePayment}
              setShow={setShowStripePayment}
              submit={handleWebPaymentSubmit}
              stripePromise={stripePromise}
            />
          )}
          <PaymentFailure
            show={showPaymentFailure}
            setShow={setShowPaymentFailure}
            onGoToDashboard={() => {
              setShowPaymentFailure(false);
              navigation.navigate("Search");
            }}
          />
        </>
      )}
    </View>
  );

  return content;
};

export default function ShoppingCartScreen(props) {
  const [transactionBuyerNote, setTransactionBuyerNote] = useState("");
  const checkoutBusinessCode = resolveCheckoutBusinessCode(transactionBuyerNote);

  return (
    <StripeNativeProvider businessCode={checkoutBusinessCode}>
      <ShoppingCartScreenContent {...props} transactionBuyerNote={transactionBuyerNote} setTransactionBuyerNote={setTransactionBuyerNote} checkoutBusinessCode={checkoutBusinessCode} />
    </StripeNativeProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    // Match header color under the curved header so side wedges aren't grey on narrow phones.
    backgroundColor: "#9C45F7",
  },
  safeArea: {
    flex: 1,
    backgroundColor: "#F5F5F5",
  },
  scrollView: {
    flex: 1,
  },
  content: {
    padding: 20,
    paddingBottom: 250,
  },
  emptyCart: {
    fontSize: 18,
    color: "#666",
    textAlign: "center",
    marginTop: 50,
  },
  cartVendorHeader: {
    marginBottom: 16,
  },
  cartVendorLabel: {
    fontSize: 12,
    color: "#888",
    fontWeight: "600",
    letterSpacing: 0.5,
    marginBottom: 4,
    textTransform: "uppercase",
  },
  cartSellerGroup: {
    marginBottom: 8,
  },
  cartSellerGroupHeader: {
    marginBottom: 12,
    marginTop: 4,
  },
  cartSellerGroupLabel: {
    fontSize: 12,
    color: "#888",
    fontWeight: "600",
    letterSpacing: 0.5,
    marginBottom: 4,
    textTransform: "uppercase",
  },
  cartSellerGroupName: {
    fontSize: 18,
    fontWeight: "700",
    color: "#333",
  },
  businessName: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#333",
  },
  itemBusinessName: {
    fontSize: 14,
    fontWeight: "600",
    color: "#666",
    marginTop: 4,
    marginBottom: 8,
  },
  cartItemContainer: {
    marginBottom: 16,
  },
  cartItemCard: {
    backgroundColor: "#fff",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E8E8E8",
    padding: 16,
    ...(Platform.OS !== "web" && { elevation: 1 }),
  },
  cartItemTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  cartItemDetails: {
    flex: 1,
    paddingRight: 12,
  },
  cartItemSeller: {
    fontSize: 13,
    color: "#999",
    marginBottom: 4,
  },
  cartItemTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#111",
    marginBottom: 6,
  },
  cartItemCustomization: {
    fontSize: 14,
    color: "#666",
    lineHeight: 20,
    marginBottom: 6,
  },
  cartItemCustomizationNote: {
    fontStyle: "italic",
  },
  cartItemActions: {
    alignItems: "flex-end",
    gap: 10,
  },
  cartItemRemoveButton: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#FF3B30",
    alignItems: "center",
    justifyContent: "center",
  },
  cartItemQtyPill: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#E0E0E0",
    borderRadius: 999,
    backgroundColor: "#FAFAFA",
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  cartItemQtyButton: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  cartItemQtyValue: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111",
    minWidth: 24,
    textAlign: "center",
    marginHorizontal: 2,
  },
  cartItemDivider: {
    height: 1,
    backgroundColor: "#ECECEC",
    marginVertical: 14,
  },
  cartBreakdownSection: {
    gap: 8,
  },
  cartBreakdownRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  cartBreakdownLabel: {
    flex: 1,
    fontSize: 14,
    color: "#666",
    marginRight: 12,
  },
  cartBreakdownValue: {
    fontSize: 14,
    color: "#444",
    fontWeight: "500",
  },
  cartShippingActualNote: {
    fontSize: 11,
    color: "#888",
    fontStyle: "italic",
    marginTop: 2,
  },
  cartChargeRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  cartChargeLabel: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111",
  },
  cartChargeValue: {
    fontSize: 22,
    fontWeight: "700",
    color: "#9C45F7",
  },
  cartBountyNoteBlock: {
    marginTop: 10,
    zIndex: 2,
  },
  cartBountyNoteRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  cartBountyAvailabilityNote: {
    fontSize: 12,
    color: "#666",
    marginTop: 4,
    lineHeight: 16,
  },
  removeButton: {
    position: "absolute",
    top: 10,
    right: 10,
    zIndex: 1,
    backgroundColor: "rgba(255, 255, 255, 0.9)",
    borderRadius: 12,
  },
  footer: {
    backgroundColor: "#fff",
    padding: 20,
    paddingBottom: 110,
    borderTopWidth: 1,
    borderTopColor: "#E5E5E5",
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
  },
  checkoutButton: {
    backgroundColor: "#9C45F7",
    padding: 15,
    borderRadius: 10,
    alignItems: "center",
    marginBottom: 10,
  },
  checkoutButtonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "bold",
  },
  checkoutButtonDisabled: {
    backgroundColor: "#B8B8B8",
    opacity: 1,
  },
  checkoutButtonTextDisabled: {
    color: "#F5F5F5",
  },
  checkoutBlockedHint: {
    color: "#666",
    fontSize: 13,
    textAlign: "center",
    marginBottom: 10,
    marginTop: -4,
  },
  returnButton: {
    backgroundColor: "#F5F5F5",
    padding: 15,
    borderRadius: 10,
    alignItems: "center",
  },
  returnButtonText: {
    color: "#9C45F7",
    fontSize: 16,
    fontWeight: "bold",
  },
  shippingCard: {
    backgroundColor: "#fff",
    padding: 15,
    borderRadius: 10,
    marginTop: 10,
  },
  buyerNoteCard: {
    backgroundColor: "#fff",
    padding: 15,
    borderRadius: 10,
    marginTop: 10,
  },
  buyerNoteTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#333",
    marginBottom: 4,
  },
  buyerNoteHint: {
    fontSize: 13,
    color: "#666",
    marginBottom: 10,
    lineHeight: 18,
  },
  buyerNoteInput: {
    borderWidth: 1,
    borderColor: "#ddd",
    borderRadius: 8,
    padding: 12,
    fontSize: 14,
    minHeight: 80,
    backgroundColor: "#f9f9f9",
    color: "#333",
  },
  shippingSectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#333",
    marginBottom: 4,
  },
  shippingRequiredNote: {
    fontSize: 12,
    color: "#666",
    marginTop: 4,
    marginBottom: 8,
  },
  shippingActualBlock: {
    marginBottom: 2,
  },
  shippingActualNote: {
    fontSize: 11,
    color: "#666",
    fontStyle: "italic",
    marginBottom: 6,
  },
  shippingFields: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#E5E5E5",
  },
  shippingFieldLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#333",
    marginBottom: 6,
  },
  shippingInput: {
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 12,
    width: "100%",
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#ddd",
    fontSize: 16,
    color: "#333",
    ...(Platform.OS === "web" && {
      outlineStyle: "none",
    }),
  },
  shippingInputLast: {
    marginBottom: 0,
  },
  shippingCityStateZipRow: {
    flexDirection: "row",
    width: "100%",
    gap: 10,
  },
  shippingCityField: {
    flex: 2,
  },
  shippingStateField: {
    flex: 1,
  },
  shippingZipField: {
    flex: 1.2,
  },
  totalContainer: {
    backgroundColor: "#fff",
    padding: 15,
    borderRadius: 10,
    marginTop: 10,
    alignItems: "stretch",
  },
  walletPaymentSection: {
    marginBottom: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#E8E0F5",
  },
  walletPaymentTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#333",
    marginBottom: 6,
  },
  walletPaymentHint: {
    fontSize: 13,
    color: "#555",
    lineHeight: 18,
    marginBottom: 10,
  },
  walletAmountRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 10,
  },
  walletAmountPrefix: {
    fontSize: 18,
    fontWeight: "600",
    color: "#333",
    marginRight: 6,
  },
  walletAmountInput: {
    flex: 1,
    backgroundColor: "#fff",
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: "#9C45F7",
    fontSize: 16,
    color: "#333",
    ...(Platform.OS === "web" && {
      outlineStyle: "none",
    }),
  },
  walletQuickRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 10,
  },
  walletQuickBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#9C45F7",
    backgroundColor: "#F7F1FF",
  },
  walletQuickBtnText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#9C45F7",
  },
  giftCardSellerBlock: {
    marginTop: 10,
  },
  giftCardSellerBlockDisabled: {
    opacity: 0.55,
  },
  giftCardDisabledHint: {
    fontSize: 12,
    color: "#888",
    fontStyle: "italic",
    marginBottom: 8,
    lineHeight: 16,
  },
  giftCardRow: {
    borderWidth: 1,
    borderColor: "#e0e0e0",
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
    backgroundColor: "#fff",
  },
  giftCardRowDisabled: {
    backgroundColor: "#f3f3f3",
    borderColor: "#ddd",
  },
  giftCardCheckRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  giftCardCodeText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#2E7D32",
    letterSpacing: 0.3,
  },
  giftCardMetaText: {
    fontSize: 12,
    color: "#555",
    marginTop: 2,
  },
  giftCardStatusText: {
    fontSize: 11,
    color: "#666",
    marginTop: 3,
    fontWeight: "600",
  },
  giftCardTextDisabled: {
    color: "#999",
  },
  giftCardApplyControls: {
    marginTop: 8,
    paddingLeft: 4,
  },
  giftCardAppliedText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#18884A",
    marginTop: 6,
  },
  multiSellerHint: {
    fontSize: 13,
    color: "#555",
    marginBottom: 12,
    lineHeight: 18,
  },
  perBusinessBlock: {
    borderWidth: 1,
    borderColor: "#e8e0f5",
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
    backgroundColor: "#faf8fc",
  },
  perBusinessTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#9C45F7",
    marginBottom: 8,
  },
  perBusinessTotalRow: {
    marginTop: 4,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#ddd",
  },
  cardFeeWaivedNote: {
    fontSize: 13,
    color: "#666",
    fontStyle: "italic",
    marginTop: 4,
    marginBottom: 4,
  },
  grandTotalRow: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 2,
    borderTopColor: "#9C45F7",
  },
  grandTotalLabel: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#333",
  },
  grandTotalValue: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#9C45F7",
  },
  disabledButton: {
    opacity: 0.7,
  },
  cartItemContent: {
    backgroundColor: "#fff",
    borderRadius: 12,
    padding: 15,
    marginBottom: 10,
    boxShadow: "0px 2px 4px rgba(0, 0, 0, 0.1)",
    ...(Platform.OS !== "web" && { elevation: 2 }),
  },
  itemName: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#333",
    marginBottom: 5,
  },
  itemDescription: {
    fontSize: 14,
    color: "#666",
    marginBottom: 10,
  },
  orderSummaryBase: {
    fontSize: 15,
    color: "#333",
    lineHeight: 22,
    marginBottom: 4,
  },
  orderSummaryChoice: {
    fontSize: 14,
    color: "#444",
    lineHeight: 20,
  },
  orderSummaryNote: {
    fontSize: 14,
    color: "#666",
    fontStyle: "italic",
    lineHeight: 20,
    marginTop: 4,
  },
  lineTaxBlock: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#eee",
  },
  lineTaxRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  lineTaxMetaLeft: {
    flex: 1,
    flexShrink: 1,
    fontSize: 12,
    color: "#555",
    lineHeight: 17,
    marginRight: 10,
  },
  lineTaxAmount: {
    fontSize: 12,
    fontWeight: "600",
    color: "#333",
    lineHeight: 17,
  },
  lineTaxMeta: {
    fontSize: 12,
    color: "#555",
    lineHeight: 17,
    marginBottom: 4,
  },
  lineTaxMetaEm: {
    fontWeight: "700",
    color: "#444",
  },
  priceContainer: {
    borderTopWidth: 1,
    borderTopColor: "#E5E5E5",
    paddingTop: 10,
  },
  priceRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 5,
  },
  priceLabel: {
    fontSize: 14,
    color: "#666",
  },
  priceValue: {
    fontSize: 14,
    color: "#333",
    fontWeight: "500",
  },
  totalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 5,
    paddingTop: 5,
    borderTopWidth: 1,
    borderTopColor: "#E5E5E5",
  },
  totalLabel: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#333",
  },
  totalValue: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#9C45F7",
  },
  bountyNoteRow: {
    marginTop: 4,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#E0E0E0",
  },
  bountyNoteLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flex: 1,
    flexShrink: 1,
  },
  bountyNoteLabel: {
    fontSize: 12,
    lineHeight: 17,
    color: "#888",
    fontStyle: "italic",
  },
  bountyNoteValue: {
    fontSize: 12,
    lineHeight: 17,
    color: "#888",
    fontStyle: "italic",
  },
  quantityContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 5,
  },
  quantityControls: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F5F5F5",
    borderRadius: 8,
    padding: 4,
  },
  quantityButton: {
    width: 32,
    height: 32,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#fff",
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#E5E5E5",
  },
  quantityText: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#333",
    marginHorizontal: 12,
    minWidth: 24,
    textAlign: "center",
  },
});
