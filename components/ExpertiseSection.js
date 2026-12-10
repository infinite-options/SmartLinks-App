import React, { useEffect, useRef, useState } from "react";
import ReorderArrows from "./ReorderArrows";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Image, Platform, Alert, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Dropdown } from "react-native-element-dropdown";
import * as ImagePicker from "expo-image-picker";
import { formatCostValue, parsePrice } from "../utils/priceUtils";
import { isTruthyTaxableFlag, isValidTaxRate, validateTaxableRate, TAX_RATE_VALIDATION_MESSAGE, taxRateForTaxableSelection } from "../utils/taxValidation";
import { resolveProfileItemImageUri, isRemoteHttpUrl } from "../utils/resolveProfileItemImageUri";
import { getAddressSuggestions, getPlaceAddressDetails, applyPlaceDetailsToAddressFields } from "../utils/googlePlaces";
import ProfileItemImageColumn from "./ProfileItemImageColumn";
import ConnectionVisibilityPicker from "./ConnectionVisibilityPicker";
import {
  formatDateCompactForDisplay,
  formatTimeForDisplay,
  formatDateTimeForDisplay,
  parseDateTime,
  combineDateTime,
  isStartDateValid,
  isEndDateValid,
} from "../utils/profileDateTime";
import { parseExpertiseModeFlags, serializeExpertiseMode, countExpertiseModes } from "../utils/expertiseMode";
import { rejectNativeImageAsset, rejectWebImageFile } from "../utils/imageUploadLimits";
import WebScheduleDateTimeInputs from "./WebScheduleDateTimeInputs";
import OfferingModerationBanner from "./OfferingModerationBanner";
import ProfileOfferingListCard from "./ProfileOfferingListCard";
import BountyInfoTooltip from "./BountyInfoTooltip";
import { isOfferingVisibilityBlocked } from "../utils/offeringModeration";
import { normalizeOfferingLinkUrl, openOfferingLink, parseOfferingLinks, OFFERING_LINK_LABEL_MAX_LENGTH } from "../utils/offeringLinks";
import { seekingProfileItemCardFormStyles as formStyles, SEEKING_FORM_ACCENT, SEEKING_FORM_ACCENT_DARK } from "../utils/profileItemCardFormStyles";
import { SL } from "../config/smartLinksTheme";
import {
  PROFILE_COST_UNIT_OPTIONS,
  PROFILE_TAX_OPTIONS,
  PROFILE_BOUNTY_TYPE_OPTIONS,
  PROFILE_CONDITION_OPTIONS,
  PROFILE_QUANTITY_OPTIONS,
  PROFILE_RETURNABLE_OPTIONS,
  getOfferingShippingDropdownValue,
  applyOfferingShippingDropdownValue,
  getOfferingReturnableDropdownValue,
} from "../utils/profileItemFormOptions";
import {
  isBuyerPaysOfferingShipping,
  isFixedOfferingShipping,
  isOfferingQtyUnlimited,
  offeringShippingAmountDisplay,
  offeringDeliveredModeSelected,
  validateOfferingDeliveredShipping,
  getOfferingShippingDropdownOptions,
  OFFERING_DELIVERY_CHARGE_LABEL,
  FIXED_DELIVERY_CHARGE_AMOUNT_LABEL,
} from "../utils/profileOfferingShipping";
import { BS_SHIPPING_BUYER_FIXED, parseBsShippingAmount } from "../utils/businessServiceShipping";
import SkedulEventPicker from "./SkedulEventPicker";
import {
  editProfilePlaceholderProps,
  EDIT_PROFILE_SECTION_TITLE,
  EDIT_PROFILE_TITLE_ROW,
  EDIT_PROFILE_ADD_BUTTON,
  EDIT_PROFILE_ADD_TEXT,
} from "../utils/editProfileFormChrome";

const CONDITION_DETAIL_MAX_CHARS = 250;
const QUANTITY_MAX_DIGITS = 10;
const RETURN_WINDOW_MIN_DAYS = 5;
const RETURN_WINDOW_MAX_DAYS = 30;
const RETURN_WINDOW_DEFAULT_DAYS = String(RETURN_WINDOW_MAX_DAYS);
const RETURN_WINDOW_MAX_DIGITS = 2;

const sanitizeReturnWindowInput = (text) => {
  const digits = String(text ?? "").replace(/\D/g, "").slice(0, RETURN_WINDOW_MAX_DIGITS);
  if (digits === "") return "";
  const n = parseInt(digits, 10);
  if (Number.isFinite(n) && n > RETURN_WINDOW_MAX_DAYS) return String(RETURN_WINDOW_MAX_DAYS);
  return digits;
};

const clampReturnWindowDays = (value) => {
  const n = parseInt(String(value ?? "").trim(), 10);
  if (!Number.isFinite(n) || n < RETURN_WINDOW_MIN_DAYS) return String(RETURN_WINDOW_MIN_DAYS);
  if (n > RETURN_WINDOW_MAX_DAYS) return String(RETURN_WINDOW_MAX_DAYS);
  return String(n);
};

export const RETURN_WINDOW_VALIDATION_MESSAGE = `Return window must be between ${RETURN_WINDOW_MIN_DAYS} and ${RETURN_WINDOW_MAX_DAYS} days.`;

const isOfferingCostFree = (cost) => String(cost || "").trim().toLowerCase() === "free";

const getOfferingCostUnit = (cost) => {
  if (!cost) return null;
  // "Free" is a complete pricing value — no Unit dropdown needed.
  if (isOfferingCostFree(cost)) return "free";
  return String(cost).match(/\/(hr|day|week|2 weeks|month|quarter|year|each)$|(\btotal\b)/i);
};

/** True when a per-item or single bounty is chosen but has no dollar amount yet. */
const offeringBountyAmountMissing = (item) =>
  (item.profile_expertise_bounty_type || "none") !== "none" && !(parsePrice(item.bounty) > 0);

/** True when a single offering has all fields required to finish editing (Done). */
export const isOfferingItemReadyToFinish = (item) => {
  if (!item) return false;
  const hasTitle = !!String(item.name || "").trim();
  const hasDescription = !!String(item.description || "").trim();
  const hasUnit = !!getOfferingCostUnit(item.cost);
  const hasMode = countExpertiseModes(item.profile_expertise_mode) > 0;
  if (!hasTitle || !hasDescription || !hasUnit || !hasMode) return false;
  if (offeringBountyAmountMissing(item)) return false;
  if (!validateOfferingDeliveredShipping(item)) return false;
  if (!validateTaxableRate(item.profile_expertise_is_taxable, item.profile_expertise_tax_rate)) return false;
  if (item.profile_expertise_is_returnable === 1 || item.profile_expertise_is_returnable === "1") {
    const n = parseInt(String(item.profile_expertise_return_window_days ?? "").trim(), 10);
    if (!Number.isFinite(n) || n < RETURN_WINDOW_MIN_DAYS || n > RETURN_WINDOW_MAX_DAYS) return false;
  }
  return true;
};

/** Human-readable list of what's still missing before Done/Submit will accept this Offering entry. */
export const getOfferingMissingRequirements = (item) => {
  if (!item) return [];
  const missing = [];
  if (!String(item.name || "").trim()) missing.push("Title");
  if (!String(item.description || "").trim()) missing.push("Description");
  if (!getOfferingCostUnit(item.cost)) missing.push("Pricing unit");
  if (offeringBountyAmountMissing(item)) missing.push("Bounty amount");
  if (countExpertiseModes(item.profile_expertise_mode) === 0) missing.push("Mode");
  if (offeringDeliveredModeSelected(item) && !validateOfferingDeliveredShipping(item)) missing.push("Delivery charge");
  if (!validateTaxableRate(item.profile_expertise_is_taxable, item.profile_expertise_tax_rate)) missing.push("Tax rate");
  if (item.profile_expertise_is_returnable === 1 || item.profile_expertise_is_returnable === "1") {
    const n = parseInt(String(item.profile_expertise_return_window_days ?? "").trim(), 10);
    if (!Number.isFinite(n) || n < RETURN_WINDOW_MIN_DAYS || n > RETURN_WINDOW_MAX_DAYS) missing.push("Return window days");
  }
  return missing;
};

/** Numeric cost amount from an offering cost string (ignores unit suffix). */
export const getOfferingCostAmount = (cost) => {
  if (!cost || String(cost).trim().toLowerCase() === "free") return 0;
  const cleaned = String(cost).replace(/\$/g, "").trim();
  if (cleaned.toLowerCase().endsWith("total")) {
    return parsePrice(cleaned.replace(/total$/i, "").trim());
  }
  const slashIdx = cleaned.indexOf("/");
  const amountStr = slashIdx >= 0 ? cleaned.slice(0, slashIdx).trim() : cleaned;
  return parsePrice(amountStr);
};

/** True when a per-item or single bounty exceeds the offering's item cost. */
export const offeringBountyExceedsCost = (item) => {
  if (!item || item.profile_expertise_bounty_type === "none") return false;
  const bountyAmount = parsePrice(item.bounty);
  const costAmount = getOfferingCostAmount(item.cost);
  if (bountyAmount <= 0 || costAmount <= 0) return false;
  return bountyAmount > costAmount;
};

let DateTimePicker = null;
if (Platform.OS !== "web") {
  try {
    DateTimePicker = require("@react-native-community/datetimepicker").default;
  } catch (e) {
    console.warn("DateTimePicker not available:", e.message);
  }
}

const ExpertiseSection = ({
  expertise,
  setExpertise,
  visibilityLevel,
  onVisibilityChange,
  handleDelete,
  onInputFocus,
  profileUid = "",
  profileDefaultAddress = null,
  darkMode = false,
  singleItemMode = false,
  disableDelete = false,
  hideItemVisibilityToggle = false,
  /** Hide Cancel/Done in the form footer (parent page provides Cancel/Save). */
  hideFormFooterButtons = false,
  /** When set (e.g. from Profile Edit), open that offering in the inline editor. */
  focusExpertiseUid = "",
}) => {
  // Stores each rendered card's ref by index so parent can scroll to the new one.
  const cardRefs = useRef({});
  const sectionHeaderRef = useRef(null);
  // Tracks which index was just added via "+".
  const pendingNewIndexRef = useRef(null);
  const editSnapshotRef = useRef(null);
  const [showForm, setShowForm] = useState(false);
  const [editingIndex, setEditingIndex] = useState(null);
  const costInputRefs = useRef({});
  const [activePicker, setActivePicker] = useState(null); // { index, field: 'start'|'end', mode: 'date'|'time' }
  const [addressSuggestionsByIndex, setAddressSuggestionsByIndex] = useState({});
  const [addressLoadingIndex, setAddressLoadingIndex] = useState(null);
  const addressDebounceRefs = useRef({});
  // Description box: ~2-line min; grows with content up to a cap, then scrolls.
  const [descriptionHeight, setDescriptionHeight] = useState(54);
  const DESC_MIN_HEIGHT = 54;
  const DESC_MAX_HEIGHT = 160;
  const DESC_LINE_HEIGHT = 20;
  const DESC_VERTICAL_PAD = 14;

  const isOfferingEmpty = (item) =>
    !String(item?.name || "").trim() && !String(item?.description || "").trim() && !String(item?.cost || "").trim();

  const closeOfferingForm = () => {
    editSnapshotRef.current = null;
    setShowForm(false);
    setEditingIndex(null);
  };

  const scrollToCard = (index) => {
    setTimeout(() => {
      const ref = cardRefs.current[index];
      if (ref) onInputFocus?.(ref);
    }, 100);
  };

  const scrollToSectionHeader = () => {
    setTimeout(() => {
      if (sectionHeaderRef.current) onInputFocus?.(sectionHeaderRef.current, { block: "start" });
    }, 150);
  };

  const estimateDescriptionHeight = (text) => {
    const value = String(text || "");
    if (!value) return DESC_MIN_HEIGHT;
    const newlineLines = value.split("\n").length;
    // Rough wrap estimate so web gets a sensible size before/without contentSize.
    const wrappedLines = value.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 42)), 0);
    const lines = Math.max(2, newlineLines, wrappedLines);
    return Math.min(DESC_MAX_HEIGHT, Math.max(DESC_MIN_HEIGHT, lines * DESC_LINE_HEIGHT + DESC_VERTICAL_PAD));
  };

  const startEditOffering = (index) => {
    editSnapshotRef.current = JSON.parse(JSON.stringify(expertise[index] || {}));
    setDescriptionHeight(estimateDescriptionHeight(expertise[index]?.description));
    setEditingIndex(index);
    setShowForm(true);
    scrollToCard(index);
  };

  const focusExpertiseUidTrimmed = String(focusExpertiseUid || "").trim();
  const appliedFocusExpertiseUidRef = useRef("");
  useEffect(() => {
    if (!Array.isArray(expertise) || expertise.length === 0) return;
    if (singleItemMode && !showForm) {
      const index = focusExpertiseUidTrimmed
        ? expertise.findIndex((item) => String(item?.profile_expertise_uid || "").trim() === focusExpertiseUidTrimmed)
        : 0;
      if (index < 0) return;
      if (focusExpertiseUidTrimmed) appliedFocusExpertiseUidRef.current = focusExpertiseUidTrimmed;
      startEditOffering(index);
      return;
    }
    if (!focusExpertiseUidTrimmed) return;
    if (appliedFocusExpertiseUidRef.current === focusExpertiseUidTrimmed) return;
    const index = expertise.findIndex((item) => String(item?.profile_expertise_uid || "").trim() === focusExpertiseUidTrimmed);
    if (index < 0) return;
    appliedFocusExpertiseUidRef.current = focusExpertiseUidTrimmed;
    startEditOffering(index);
  }, [focusExpertiseUidTrimmed, expertise, singleItemMode, showForm]);

  const doneEditOffering = () => {
    if (editingIndex === null) {
      closeOfferingForm();
      scrollToSectionHeader();
      return;
    }
    const item = expertise[editingIndex];
    if (!isOfferingItemReadyToFinish(item)) {
      const hasTitle = !!String(item?.name || "").trim();
      const hasDescription = !!String(item?.description || "").trim();
      const hasUnit = !!getOfferingCostUnit(item?.cost);
      if (!hasTitle || !hasDescription || !hasUnit) {
        Alert.alert("Required Field", "Please fill in title, description, and unit before finishing this Offering.");
        return;
      }
      if (countExpertiseModes(item?.profile_expertise_mode) === 0) {
        Alert.alert("Required Field", "Please select at least one Mode (Virtual, Delivered, or In-Person) before finishing this Offering.");
        return;
      }
      if (!validateOfferingDeliveredShipping(item)) {
        Alert.alert(
          "Required Field",
          "Offerings with Delivered mode must have Delivery charge set (Free delivery charge, Buyer pays fixed, or Buyer pays actual). Fixed delivery charge also requires an amount.",
        );
        return;
      }
      if (!validateTaxableRate(item?.profile_expertise_is_taxable, item?.profile_expertise_tax_rate)) {
        Alert.alert("Required Field", TAX_RATE_VALIDATION_MESSAGE);
        return;
      }
      if (item?.profile_expertise_is_returnable === 1 || item?.profile_expertise_is_returnable === "1") {
        Alert.alert("Validation", RETURN_WINDOW_VALIDATION_MESSAGE);
        return;
      }
      Alert.alert("Required Field", "Please complete all required fields before finishing this Offering.");
      return;
    }
    closeOfferingForm();
    scrollToSectionHeader();
  };

  const cancelEditOffering = () => {
    if (editingIndex !== null) {
      if (editSnapshotRef.current) {
        const updated = [...expertise];
        updated[editingIndex] = editSnapshotRef.current;
        setExpertise(updated);
      } else if (isOfferingEmpty(expertise[editingIndex])) {
        handleDelete(editingIndex);
      }
    }
    closeOfferingForm();
    scrollToSectionHeader();
  };

  const addExpertise = () => {
    // Mark the next card index before state update, then notify parent after render.
    const newIndex = expertise.length;
    pendingNewIndexRef.current = newIndex;
    editSnapshotRef.current = null;
    const newEntry = {
      name: "",
      description: "",
      links: [],
      quantity: "",
      cost: "",
      bounty: "",
      profile_expertise_image: "",
      profile_expertise_image_is_public: 1,
      profile_expertise_start: "",
      profile_expertise_end: "",
      profile_expertise_location: "",
      profile_expertise_latitude: null,
      profile_expertise_longitude: null,
      profile_expertise_city: "",
      profile_expertise_state: "",
      profile_expertise_zip: "",
      profile_expertise_mode: "",
      profile_expertise_is_taxable: 0,
      profile_expertise_tax_rate: "",
      profile_expertise_condition_type: "na",
      profile_expertise_condition_detail: "",
      profile_expertise_bounty_type: "total",
      profile_expertise_new_customers_only: 0,
      profile_expertise_is_returnable: 0,
      profile_expertise_return_window_days: "",
      profile_expertise_shipping: null,
      profile_expertise_shipping_amount: "",
      profile_expertise_shipping_refundable: 0,
      profile_expertise_free_shipping: 0,
      profile_expertise_buyer_pays_shipping: 0,
      profile_expertise_shipping_cost_type: "",
      profile_expertise_qty_unlimited: 1,
      profile_expertise_refund_policy: "",
      isPublic: true,
      visibility: "everyone",
      _expNewImageUri: "",
      _expWebImageFile: null,
      _expOriginalImage: "",
      _expDeleteImageUrl: "",
      _expImageError: false,
    };
    setExpertise([...expertise, newEntry]);
    setDescriptionHeight(DESC_MIN_HEIGHT);
    setEditingIndex(newIndex);
    setShowForm(true);
  };

  useEffect(() => {
    // After add + render, pass the new card ref up so parent can auto-scroll.
    const index = pendingNewIndexRef.current;
    if (index === null || index === undefined) return;

    const attemptScroll = (retriesLeft) => {
      const newCardRef = cardRefs.current[index];
      if (newCardRef) {
        onInputFocus?.(newCardRef);
        pendingNewIndexRef.current = null;
        return;
      }
      if (retriesLeft > 0) {
        setTimeout(() => attemptScroll(retriesLeft - 1), 50);
      } else {
        pendingNewIndexRef.current = null;
      }
    };

    setTimeout(() => attemptScroll(8), 50);
  }, [expertise.length, onInputFocus]);

  const deleteExpertise = (index) => {
    if (showForm) {
      if (editingIndex === index) {
        closeOfferingForm();
      } else if (editingIndex !== null && editingIndex > index) {
        setEditingIndex(editingIndex - 1);
      }
    }
    handleDelete(index);
  };

  const moveExpertise = (from, to) => {
    if (to < 0 || to >= expertise.length) return;
    const updated = [...expertise];
    const [moved] = updated.splice(from, 1);
    updated.splice(to, 0, moved);
    setExpertise(updated);
  };

  const handleInputChange = (index, field, value) => {
    const updated = [...expertise];
    updated[index][field] = value;
    setExpertise(updated);
  };

  const handleOfferingTaxableSelect = (index) => {
    const updated = [...expertise];
    const item = updated[index];
    updated[index] = {
      ...item,
      profile_expertise_is_taxable: 1,
      profile_expertise_tax_rate: taxRateForTaxableSelection(item.profile_expertise_tax_rate),
    };
    setExpertise(updated);
  };

  const handleOfferingTaxRateBlur = (index) => {
    const item = expertise[index];
    if (!isTruthyTaxableFlag(item?.profile_expertise_is_taxable)) return;
    const raw = String(item.profile_expertise_tax_rate ?? "").trim();
    if (!raw) return;
    if (!isValidTaxRate(raw)) {
      Alert.alert("Validation", TAX_RATE_VALIDATION_MESSAGE);
      handleInputChange(index, "profile_expertise_tax_rate", "");
    }
  };

  const handleOfferingTaxDropdownChange = (index, selected) => {
    if (selected.value === "taxable") {
      handleOfferingTaxableSelect(index);
    } else {
      handleInputChange(index, "profile_expertise_is_taxable", 0);
      handleInputChange(index, "profile_expertise_tax_rate", "");
    }
  };

  const handleOfferingBountyTypeChange = (index, selected) => {
    if (selected.value === "none") {
      const updated = [...expertise];
      updated[index] = {
        ...updated[index],
        profile_expertise_bounty_type: "none",
        bounty: "",
        profile_expertise_new_customers_only: 0,
      };
      setExpertise(updated);
    } else {
      handleInputChange(index, "profile_expertise_bounty_type", selected.value);
    }
  };

  const handleOfferingConditionChange = (index, selected) => {
    const updated = [...expertise];
    updated[index] = {
      ...updated[index],
      profile_expertise_condition_type: selected.value,
      profile_expertise_condition_detail: selected.value === "used" ? updated[index].profile_expertise_condition_detail : "",
    };
    setExpertise(updated);
  };

  const handleOfferingShippingChange = (index, selected) => {
    const updated = [...expertise];
    updated[index] = { ...updated[index], ...applyOfferingShippingDropdownValue(selected.value) };
    setExpertise(updated);
  };

  const handleOfferingReturnableChange = (index, selected) => {
    const updated = [...expertise];
    if (selected.value === "no") {
      updated[index] = {
        ...updated[index],
        profile_expertise_is_returnable: 0,
        profile_expertise_return_window_days: "",
        profile_expertise_shipping_refundable: 0,
      };
    } else {
      const existingDays = String(updated[index].profile_expertise_return_window_days ?? "").trim();
      updated[index] = {
        ...updated[index],
        profile_expertise_is_returnable: 1,
        profile_expertise_return_window_days: existingDays && existingDays !== "0" ? clampReturnWindowDays(existingDays) : RETURN_WINDOW_DEFAULT_DAYS,
      };
    }
    setExpertise(updated);
  };

  const handleReturnWindowBlur = (index) => {
    const item = expertise[index];
    if (getOfferingReturnableDropdownValue(item) !== "yes") return;
    handleInputChange(index, "profile_expertise_return_window_days", clampReturnWindowDays(item.profile_expertise_return_window_days));
  };

  const handleOfferingQtyLimitChange = (index, selected) => {
    const updated = [...expertise];
    if (selected.value === "unlimited") {
      updated[index] = {
        ...updated[index],
        profile_expertise_qty_unlimited: 1,
        quantity: "",
      };
    } else {
      updated[index] = {
        ...updated[index],
        profile_expertise_qty_unlimited: 0,
      };
    }
    setExpertise(updated);
  };

  const onOfferingAddressChange = (index, text) => {
    const updated = expertise.map((e, i) => {
      if (i !== index) return e;
      return {
        ...e,
        profile_expertise_location: text,
        ...(text.trim() ? {} : { profile_expertise_latitude: null, profile_expertise_longitude: null, profile_expertise_city: "", profile_expertise_state: "", profile_expertise_zip: "" }),
      };
    });
    if (!text.trim()) setAddressSuggestionsByIndex((prev) => ({ ...prev, [index]: [] }));
    setExpertise(updated);

    if (addressDebounceRefs.current[index]) clearTimeout(addressDebounceRefs.current[index]);
    if (!text.trim()) return;

    addressDebounceRefs.current[index] = setTimeout(async () => {
      try {
        const results = await getAddressSuggestions(text);
        setAddressSuggestionsByIndex((prev) => ({ ...prev, [index]: results }));
      } catch (err) {
        console.error("ExpertiseSection address suggestions error:", err);
      }
    }, 350);
  };

  const onOfferingAddressBlur = async (index) => {
    const item = expertise[index];
    if (!item?.profile_expertise_location?.trim()) return;
    if (item.profile_expertise_latitude != null && item.profile_expertise_longitude != null) return;
    try {
      const suggs = await getAddressSuggestions(item.profile_expertise_location.trim());
      if (!suggs.length) return;
      const pd = await getPlaceAddressDetails(suggs[0].place_id);
      if (pd.lat == null || pd.lng == null) return;
      setExpertise(
        expertise.map((e, i) => {
          if (i !== index) return e;
          const fields = applyPlaceDetailsToAddressFields(pd);
          return {
            ...e,
            profile_expertise_location: fields.streetLine,
            profile_expertise_latitude: fields.lat,
            profile_expertise_longitude: fields.lng,
            profile_expertise_city: fields.city || e.profile_expertise_city,
            profile_expertise_state: fields.state || e.profile_expertise_state,
            profile_expertise_zip: fields.zip || e.profile_expertise_zip,
          };
        })
      );
    } catch (e) {
      console.warn("[Expertise] blur geocode failed:", e);
    }
  };

  const handleOfferingAddressSelect = async (index, place) => {
    setAddressSuggestionsByIndex((prev) => ({ ...prev, [index]: [] }));
    setAddressLoadingIndex(index);
    try {
      const pd = await getPlaceAddressDetails(place.place_id);
      if (pd.lat == null || pd.lng == null) {
        Alert.alert("Error", "Could not determine coordinates for this address.");
        return;
      }
      const fields = applyPlaceDetailsToAddressFields(pd, place.description);
      const updated = [...expertise];
      updated[index].profile_expertise_location = fields.streetLine;
      updated[index].profile_expertise_latitude = fields.lat;
      updated[index].profile_expertise_longitude = fields.lng;
      updated[index].profile_expertise_city = fields.city;
      updated[index].profile_expertise_state = fields.state;
      updated[index].profile_expertise_zip = fields.zip;
      setExpertise(updated);
    } catch (err) {
      console.error("ExpertiseSection address select error:", err);
      Alert.alert("Error", "Could not load address details. Please try again.");
    } finally {
      setAddressLoadingIndex(null);
    }
  };

  const renderOfferingAddressField = (index, item) => {
    const hasRecordedLocation = item.profile_expertise_latitude != null && item.profile_expertise_longitude != null;
    const addressPlaceholder = hasRecordedLocation
      ? "Location recorded. Enter a new address to change it."
      : "Start typing the offering address";
    const suggestions = addressSuggestionsByIndex[index] || [];

    return (
      <View style={formStyles.addressContainer}>
        <TextInput
          style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
          placeholder={addressPlaceholder}
          {...editProfilePlaceholderProps(darkMode)}
          value={item.profile_expertise_location || ""}
          onChangeText={(text) => onOfferingAddressChange(index, text)}
          onBlur={() => onOfferingAddressBlur(index)}
          autoCapitalize='words'
          autoCorrect={false}
        />
        {addressLoadingIndex === index ? <ActivityIndicator size='small' color={SEEKING_FORM_ACCENT} style={{ marginTop: 8 }} /> : null}
        {suggestions.length > 0 ? (
          <View style={[formStyles.placesSuggestionsList, darkMode && formStyles.darkPlacesSuggestionsList]}>
            {suggestions.map((suggestion) => (
              <TouchableOpacity
                key={suggestion.place_id}
                style={[formStyles.placesSuggestionRow, darkMode && formStyles.darkPlacesSuggestionRow]}
                onPress={() => handleOfferingAddressSelect(index, suggestion)}
                activeOpacity={0.7}
              >
                <Text style={[formStyles.placesSuggestionMain, darkMode && formStyles.darkPlacesSuggestionMain]}>
                  {suggestion.structured_formatting?.main_text || suggestion.description}
                </Text>
                {suggestion.structured_formatting?.secondary_text ? (
                  <Text style={[formStyles.placesSuggestionSub, darkMode && formStyles.darkPlacesSuggestionSub]}>{suggestion.structured_formatting.secondary_text}</Text>
                ) : null}
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
      </View>
    );
  };

  const toggleExpertiseMode = (index, key) => {
    const updated = [...expertise];
    const item = updated[index];
    const prev = parseExpertiseModeFlags(item?.profile_expertise_mode);
    const flags = { virtual: !!prev.virtual, delivered: !!prev.delivered, inPerson: !!prev.inPerson };
    flags[key] = !flags[key];
    updated[index] = { ...item, profile_expertise_mode: serializeExpertiseMode(flags) };
    if (!flags.inPerson && !flags.delivered) {
      // Virtual only: no place, so drop any saved address (its field is hidden now).
      Object.assign(updated[index], { profile_expertise_location: "", profile_expertise_latitude: null, profile_expertise_longitude: null, profile_expertise_city: "", profile_expertise_state: "", profile_expertise_zip: "" });
    }
    if (key === "inPerson" && flags.inPerson && profileDefaultAddress) {
      if (!String(updated[index].profile_expertise_location || "").trim() && profileDefaultAddress.homeAddress) {
        updated[index].profile_expertise_location = profileDefaultAddress.homeAddress;
      }
      if (!String(updated[index].profile_expertise_city || "").trim() && profileDefaultAddress.city) {
        updated[index].profile_expertise_city = profileDefaultAddress.city;
      }
      if (!String(updated[index].profile_expertise_state || "").trim() && profileDefaultAddress.state) {
        updated[index].profile_expertise_state = profileDefaultAddress.state;
      }
      if (!String(updated[index].profile_expertise_zip || "").trim() && profileDefaultAddress.zip) {
        updated[index].profile_expertise_zip = profileDefaultAddress.zip;
      }
    }
    setExpertise(updated);
  };

  const getExpertiseDisplayUri = (item) => {
    const pending = item._expNewImageUri;
    if (pending != null && String(pending).trim() !== "") return String(pending).trim();
    return resolveProfileItemImageUri(item.profile_expertise_image, profileUid);
  };

  const pickExpertiseImage = async (index) => {
    if (Platform.OS === "web") return;
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== "granted") {
        Alert.alert("Permission required", "Permission to access media library is required!");
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: "images",
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      });
      if (!result.canceled && result.assets?.[0]) {
        const asset = result.assets[0];
        if (await rejectNativeImageAsset(asset)) return;
        const updated = [...expertise];
        const prev = updated[index];
        const orig = prev._expOriginalImage || resolveProfileItemImageUri(prev.profile_expertise_image, profileUid);
        updated[index]._expDeleteImageUrl = isRemoteHttpUrl(orig) ? orig : "";
        updated[index]._expNewImageUri = asset.uri;
        updated[index]._expWebImageFile = null;
        updated[index]._expImageError = false;
        setExpertise(updated);
      }
    } catch (error) {
      console.error("Expertise image pick error:", error);
      Alert.alert("Error", "Failed to pick image.");
    }
  };

  const handleExpertiseWebImagePick = (index, event) => {
    const file = event.target?.files?.[0];
    if (event?.target) event.target.value = "";
    if (!file) return;
    if (rejectWebImageFile(file)) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      const imageUri = reader.result;
      const updated = [...expertise];
      const prev = updated[index];
      const orig = prev._expOriginalImage || resolveProfileItemImageUri(prev.profile_expertise_image, profileUid);
      updated[index]._expDeleteImageUrl = isRemoteHttpUrl(orig) ? orig : "";
      updated[index]._expNewImageUri = imageUri;
      updated[index]._expWebImageFile = file;
      updated[index]._expImageError = false;
      setExpertise(updated);
    };
    reader.readAsDataURL(file);
  };

  const removeExpertiseImage = (index) => {
    const updated = [...expertise];
    const prev = updated[index];
    const orig = prev._expOriginalImage || resolveProfileItemImageUri(prev.profile_expertise_image, profileUid);
    updated[index]._expDeleteImageUrl = isRemoteHttpUrl(orig) ? orig : "";
    updated[index]._expNewImageUri = "";
    updated[index]._expWebImageFile = null;
    updated[index].profile_expertise_image = "";
    updated[index]._expOriginalImage = "";
    updated[index]._expImageError = false;
    setExpertise(updated);
  };

  // Parse cost into amount and unit
  const parseCost = (cost) => {
    if (!cost || cost.trim() === "") {
      return { amount: "", unit: "" };
    }
    if (cost.toLowerCase() === "free") {
      return { amount: "Free", unit: "" };
    }
    // Remove $ if present
    const cleaned = cost.replace(/\$/g, "").trim();

    // Check if it ends with "total" (no leading /)
    if (cleaned.toLowerCase().endsWith("total")) {
      const amount = cleaned.replace(/total$/i, "").trim();
      // A blank amount here is just "not entered yet" — never silently treat it as "Free".
      return { amount, unit: "total" };
    }

    // Try to split by / to get unit
    const parts = cleaned.split("/");
    if (parts.length >= 2) {
      const amount = parts[0].trim();
      const unit = parts.slice(1).join("/").trim();
      return { amount, unit };
    }
    return { amount: cleaned, unit: "" };
  };

  // Parse bounty (simpler than cost - no units)
  const parseBounty = (bounty) => {
    if (!bounty || bounty.trim() === "") {
      return { amount: "", unit: "" };
    }
    if (bounty.toLowerCase() === "free") {
      return { amount: "Free", unit: "" };
    }
    // Remove $ if present
    const cleaned = bounty.replace(/\$/g, "").trim();
    return { amount: cleaned, unit: "" };
  };

  // Handle cost amount change
  const handleCostAmountChange = (index, value) => {
    const updated = [...expertise];
    const currentCost = updated[index].cost || "";
    const parsed = parseCost(currentCost);
    const newAmount = value.replace(/\$/g, "");

    // If amount is "Free", set cost to "Free"
    if (newAmount.toLowerCase() === "free") {
      updated[index].cost = "Free";
    } else {
      if (parsed.unit === "total") {
        updated[index].cost = newAmount ? `${newAmount} total` : "total";
      } else if (parsed.unit) {
        updated[index].cost = `${newAmount}/${parsed.unit}`;
      } else {
        updated[index].cost = newAmount;
      }
    }
    setExpertise(updated);
  };

  // Apply final formatting when the cost amount input loses focus.
  // This keeps typing fluid while only normalizing the value after edit.
  const handleCostAmountBlur = (index) => {
    const updated = [...expertise];
    const currentCost = updated[index].cost || "";
    const parsed = parseCost(currentCost);
    if (parsed.amount.toLowerCase() === "free") {
      return;
    }
    const formattedAmount = formatCostValue(parsed.amount);
    if (parsed.unit === "total") {
      updated[index].cost = formattedAmount ? `${formattedAmount} total` : "total";
    } else if (parsed.unit) {
      updated[index].cost = `${formattedAmount}/${parsed.unit}`;
    } else {
      updated[index].cost = formattedAmount;
    }
    setExpertise(updated);
  };

  const handleBountyAmountChange = (index, value) => {
    const updated = [...expertise];
    const cleanedValue = value.replace(/\$/g, "");
    updated[index].bounty = cleanedValue;
    setExpertise(updated);
  };

  // Apply final formatting when the bounty input loses focus.
  // This preserves intermediate typing like "0." and only formats after edit.
  const handleBountyAmountBlur = (index) => {
    const updated = [...expertise];
    const currentBounty = updated[index].bounty || "";
    const formattedBounty = formatCostValue(currentBounty);
    updated[index].bounty = formattedBounty;
    setExpertise(updated);
  };

  // Handle cost unit change (from dropdown)
  const handleCostUnitChange = (index, selectedItem) => {
    const updated = [...expertise];
    const currentCost = updated[index].cost || "";
    const parsed = parseCost(currentCost);

    // If current amount is "Free", don't update
    if (parsed.amount.toLowerCase() === "free") {
      return;
    }

    // Combine amount and unit
    if (!selectedItem || !selectedItem.value) {
      updated[index].cost = parsed.amount;
    } else if (selectedItem.value === "total") {
      // For "total", don't add a leading /
      updated[index].cost = parsed.amount ? `${parsed.amount} total` : "total";
    } else {
      // For other units, add leading /
      updated[index].cost = `${parsed.amount}/${selectedItem.value}`;
    }
    setExpertise(updated);
  };

  const handleEntryVisibilityChange = (index, level) => {
    const item = expertise[index];
    const makingVisible = level !== "only_me";
    if (makingVisible && !item.isPublic && isOfferingVisibilityBlocked(item)) {
      Alert.alert(
        "Unavailable",
        "This offering is under moderation and cannot be made public until an admin approves it."
      );
      return;
    }
    const updated = [...expertise];
    updated[index] = { ...updated[index], visibility: level, isPublic: makingVisible };
    setExpertise(updated);
  };

  const handleDateTimeInputChange = (index, field, value) => {
    const startKey = "profile_expertise_start";
    const endKey = "profile_expertise_end";
    if (!value || value.trim() === "") {
      handleInputChange(index, field === "start" ? startKey : endKey, value);
      return;
    }
    const { date, time } = parseDateTime(value);
    if (!date || !time) {
      handleInputChange(index, field === "start" ? startKey : endKey, value);
      return;
    }
    const combinedDateTime = new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes());
    const startValue = expertise[index]?.profile_expertise_start || "";
    if (field === "start") {
      if (!isStartDateValid(combinedDateTime)) {
        Alert.alert("Invalid Date", "Start date must be today or a future date/time.");
        return;
      }
    } else {
      if (!isEndDateValid(combinedDateTime, startValue)) {
        Alert.alert("Invalid Date", "End date must be after the start date.");
        return;
      }
    }
    handleInputChange(index, field === "start" ? startKey : endKey, value);
  };

  const handleDateTimeChange = (index, field, mode, selectedDate) => {
    if (!selectedDate) {
      setActivePicker(null);
      return;
    }
    const updated = [...expertise];
    const startKey = "profile_expertise_start";
    const endKey = "profile_expertise_end";
    const currentValue = updated[index][field === "start" ? startKey : endKey] || "";
    const startValue = updated[index][startKey] || "";
    const { date: currentDate, time: currentTime } = parseDateTime(currentValue);
    const defaultDate = new Date();
    const defaultTime = new Date(2000, 0, 1, 9, 0);

    if (mode === "date") {
      if (field === "start") {
        if (!isStartDateValid(selectedDate)) {
          Alert.alert("Invalid Date", "Start date must be today or a future date.");
          setActivePicker(null);
          return;
        }
      } else {
        if (!isEndDateValid(selectedDate, startValue)) {
          Alert.alert("Invalid Date", "End date must be after the start date.");
          setActivePicker(null);
          return;
        }
      }
      const newTime = currentTime || defaultTime;
      const combined = combineDateTime(selectedDate, newTime);
      updated[index][field === "start" ? startKey : endKey] = combined;
      setExpertise(updated);
      setActivePicker({ index, field, mode: "time" });
    } else {
      const newDate = currentDate || defaultDate;
      const combinedDateTime = new Date(newDate.getFullYear(), newDate.getMonth(), newDate.getDate(), selectedDate.getHours(), selectedDate.getMinutes());
      if (field === "start") {
        if (!isStartDateValid(combinedDateTime)) {
          Alert.alert("Invalid Date", "Start date and time must be today or a future date/time.");
          setActivePicker(null);
          return;
        }
      } else {
        if (!isEndDateValid(combinedDateTime, startValue)) {
          Alert.alert("Invalid Date", "End date and time must be after the start date and time.");
          setActivePicker(null);
          return;
        }
      }
      const combined = combineDateTime(newDate, selectedDate);
      updated[index][field === "start" ? startKey : endKey] = combined;
      setExpertise(updated);
      setActivePicker(null);
    }
  };

  const getPickerValue = (index, field) => {
    const startKey = "profile_expertise_start";
    const endKey = "profile_expertise_end";
    const value = expertise[index]?.[field === "start" ? startKey : endKey] || "";
    const { date, time } = parseDateTime(value);
    const defaultDate = new Date();
    const defaultTime = new Date(2000, 0, 1, 9, 0);
    if (activePicker?.mode === "date") return date || defaultDate;
    const d = date || defaultDate;
    const t = time || defaultTime;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), t.getHours(), t.getMinutes());
  };

  return (
    <View style={styles.sectionContainer}>
      {!singleItemMode ? (
        <View ref={sectionHeaderRef} collapsable={false} style={styles.headerRow}>
          <View style={styles.labelRow}>
            <Text style={[styles.label, darkMode && styles.labelDark]}>Offering</Text>
            {!showForm ? (
              <TouchableOpacity onPress={addExpertise} style={styles.addButton} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Text style={[styles.addText, darkMode && styles.addTextDark]}>+</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <View style={styles.toggleContainer}>
            <ConnectionVisibilityPicker value={visibilityLevel} onChange={onVisibilityChange} darkMode={darkMode} simple />
          </View>
        </View>
      ) : null}

      {!singleItemMode && expertise.length === 0 && !showForm ? (
        <Text style={[styles.emptyText, darkMode && styles.emptyTextDark]}>No offerings added yet.</Text>
      ) : null}

      {expertise.map((item, index) => {
        const isEditing = showForm && editingIndex === index;
        const canFinishOffering = isEditing && isOfferingItemReadyToFinish(item);
        const missingRequirements = getOfferingMissingRequirements(item);
        const isIncomplete = !isEditing && !isOfferingEmpty(item) && missingRequirements.length > 0;
        return (
        <View
          key={item.profile_expertise_uid || `offering-${index}`}
          ref={(ref) => {
            if (ref) cardRefs.current[index] = ref;
          }}
          style={[styles.listItemWrapper, index > 0 && styles.listItemSpacing]}
        >
          {!isEditing ? (
            <>
              {!singleItemMode && !showForm && expertise.length > 1 ? (
                <ReorderArrows index={index} count={expertise.length} onMove={moveExpertise} darkMode={darkMode} />
              ) : null}
              <ProfileOfferingListCard
                item={item}
                profileUid={profileUid}
                darkMode={darkMode}
                onVisibilityChange={hideItemVisibilityToggle ? undefined : (level) => handleEntryVisibilityChange(index, level)}
              />
              {isIncomplete ? (
                <TouchableOpacity style={[styles.incompleteBanner, darkMode && styles.incompleteBannerDark]} onPress={() => startEditOffering(index)}>
                  <Ionicons name='alert-circle' size={16} color='#c0392b' />
                  <Text style={styles.incompleteBannerText}>Missing: {missingRequirements.join(", ")} — tap to fill in</Text>
                </TouchableOpacity>
              ) : null}
            </>
          ) : null}

          {isEditing ? (
          <View style={styles.livePreviewBlock}>
          <View style={styles.previewSection}>
            <Text style={[styles.previewLabel, darkMode && styles.previewLabelDark]}>Customer preview</Text>
            <ProfileOfferingListCard
              item={item}
              profileUid={profileUid}
              darkMode={darkMode}
              showActions={false}
              showModerationBanner={false}
              profileMatch={singleItemMode}
            />
          </View>

          <View
            style={[
              formStyles.container,
              formStyles.containerAfterPreview,
              darkMode && formStyles.darkContainer,
              singleItemMode && styles.singleItemFormContainer,
              singleItemMode && darkMode && styles.singleItemFormContainerDark,
            ]}
          >
          {!hideItemVisibilityToggle || !disableDelete ? (
            <View
              style={[
                formStyles.titleBar,
                darkMode && formStyles.darkTitleBar,
                singleItemMode && styles.singleItemTitleBar,
                singleItemMode && darkMode && styles.singleItemTitleBarDark,
              ]}
            >
              <Text style={[formStyles.titleText, darkMode && formStyles.darkTitleText]}>
                {String(item.profile_expertise_uid || "").trim() ? `Edit Offering #${index + 1}` : "Add New Offering"}
              </Text>
              <View style={styles.titleBarActions}>
                {!hideItemVisibilityToggle ? (
                  <View style={styles.toggleContainer}>
                    <ConnectionVisibilityPicker
                      value={item.visibility}
                      onChange={(level) => handleEntryVisibilityChange(index, level)}
                      darkMode={darkMode}
                      allowCircleLevel
                      allowMultiDegree
                    />
                  </View>
                ) : null}
              </View>
            </View>
          ) : null}

          {!singleItemMode ? <OfferingModerationBanner item={item} darkMode={darkMode} compact /> : null}

          <View style={formStyles.topRow}>
            <ProfileItemImageColumn
              darkMode={darkMode}
              defaultSection='offering'
              accentColor={SEEKING_FORM_ACCENT}
              displayUri={getExpertiseDisplayUri(item)}
              imageError={!!item._expImageError}
              onImageError={() => handleInputChange(index, "_expImageError", true)}
              toolsVisible={item.profile_expertise_image_is_public === 1 || item.profile_expertise_image_is_public === "1" || item.profile_expertise_image_is_public === true}
              onShowTools={() => handleInputChange(index, "profile_expertise_image_is_public", 1)}
              onHideTools={() => handleInputChange(index, "profile_expertise_image_is_public", 0)}
              onUploadNative={() => pickExpertiseImage(index)}
              onWebFileChange={(e) => handleExpertiseWebImagePick(index, e)}
              onRemoveImage={() => removeExpertiseImage(index)}
              showRemove={!!getExpertiseDisplayUri(item)}
            />
            <View style={formStyles.detailsColumn}>
              <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Name</Text>
              <TextInput
                style={[
                  formStyles.fieldInput,
                  darkMode && formStyles.darkFieldInput,
                  !String(item.name || "").trim() && formStyles.fieldInputError,
                ]}
                placeholder='Expertise Name *'
                {...editProfilePlaceholderProps(darkMode)}
                value={item.name}
                onChangeText={(text) => handleInputChange(index, "name", text)}
              />
              <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel, { marginTop: 10 }]}>Description</Text>
              {(() => {
                const hasDescriptionText = String(item.description || "").length > 0;
                const descBoxHeight = hasDescriptionText
                  ? Math.min(DESC_MAX_HEIGHT, Math.max(DESC_MIN_HEIGHT, descriptionHeight))
                  : DESC_MIN_HEIGHT;
                return (
                  <TextInput
                    style={[
                      formStyles.fieldInput,
                      {
                        minHeight: DESC_MIN_HEIGHT,
                        maxHeight: DESC_MAX_HEIGHT,
                        lineHeight: DESC_LINE_HEIGHT,
                        textAlignVertical: "top",
                        height: descBoxHeight,
                      },
                      darkMode && formStyles.darkFieldInput,
                      !String(item.description || "").trim() && formStyles.fieldInputError,
                    ]}
                    placeholder='Description *'
                    {...editProfilePlaceholderProps(darkMode)}
                    value={item.description}
                    onChangeText={(text) => {
                      handleInputChange(index, "description", text);
                      setDescriptionHeight(estimateDescriptionHeight(text));
                    }}
                    multiline
                    textAlignVertical='top'
                    scrollEnabled={descBoxHeight >= DESC_MAX_HEIGHT}
                    onContentSizeChange={(event) => {
                      // Native: refine from measured content. Skip web — contentSize mirrors
                      // the styled height and caused the box to inflate to maxHeight.
                      if (Platform.OS === "web") return;
                      if (!String(item.description || "").length) return;
                      const next = Math.ceil(event.nativeEvent.contentSize.height);
                      setDescriptionHeight((prev) => {
                        if (Math.abs(next - prev) < 2) return prev;
                        return Math.min(DESC_MAX_HEIGHT, Math.max(DESC_MIN_HEIGHT, next));
                      });
                    }}
                  />
                );
              })()}
            </View>
          </View>

          <View style={[formStyles.sectionDivider, darkMode && formStyles.darkSectionDivider]} />

          <View style={formStyles.section}>
            <Text style={[formStyles.sectionTitle, darkMode && formStyles.darkSectionTitle]}>Links</Text>
            {parseOfferingLinks(item.links).map((link, linkIdx) => {
              const canOpen = !!normalizeOfferingLinkUrl(link.url);
              const updateLink = (field, text) => {
                const next = parseOfferingLinks(item.links);
                next[linkIdx] = { ...next[linkIdx], [field]: text };
                handleInputChange(index, "links", next);
              };
              return (
                <View key={linkIdx} style={offeringLinkStyles.row}>
                  <Ionicons name='link-outline' size={18} color={darkMode ? "#aaa" : "#555"} style={offeringLinkStyles.icon} />
                  <View style={offeringLinkStyles.inputs}>
                    <TextInput
                      style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput, offeringLinkStyles.input]}
                      placeholder='Short description (e.g. Sample of Work)'
                      {...editProfilePlaceholderProps(darkMode)}
                      value={link.label}
                      onChangeText={(text) => updateLink("label", text)}
                      maxLength={OFFERING_LINK_LABEL_MAX_LENGTH}
                    />
                    <TextInput
                      style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput, offeringLinkStyles.input]}
                      placeholder='https://'
                      {...editProfilePlaceholderProps(darkMode)}
                      value={link.url}
                      onChangeText={(text) => updateLink("url", text)}
                      autoCapitalize='none'
                      autoCorrect={false}
                      keyboardType='url'
                    />
                    {canOpen && link.label.trim() ? (
                      <TouchableOpacity onPress={() => openOfferingLink(link.url)} activeOpacity={0.7}>
                        <Text style={[offeringLinkStyles.previewText, { color: SEEKING_FORM_ACCENT }]} numberOfLines={1}>
                          {link.label.trim()}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                  <TouchableOpacity
                    onPress={() => openOfferingLink(link.url)}
                    disabled={!canOpen}
                    style={[offeringLinkStyles.iconButton, !canOpen && offeringLinkStyles.iconButtonDisabled]}
                    accessibilityLabel='Open link'
                  >
                    <Ionicons name='open-outline' size={18} color={SEEKING_FORM_ACCENT} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleInputChange(index, "links", parseOfferingLinks(item.links).filter((_, i) => i !== linkIdx))}
                    style={offeringLinkStyles.iconButton}
                    accessibilityLabel='Remove link'
                  >
                    <Ionicons name='close-circle' size={20} color={darkMode ? "#888" : "#999"} />
                  </TouchableOpacity>
                </View>
              );
            })}
            <TouchableOpacity onPress={() => handleInputChange(index, "links", [...parseOfferingLinks(item.links), { label: "", url: "" }])} style={offeringLinkStyles.addButton} activeOpacity={0.7}>
              <Ionicons name='add-circle-outline' size={20} color={SEEKING_FORM_ACCENT} style={offeringLinkStyles.icon} />
              <Text style={[offeringLinkStyles.addText, { color: SEEKING_FORM_ACCENT }]}>Add Link</Text>
            </TouchableOpacity>
          </View>

          <View style={[formStyles.sectionDivider, darkMode && formStyles.darkSectionDivider]} />

          <View style={formStyles.section}>
            <Text style={[formStyles.sectionTitle, darkMode && formStyles.darkSectionTitle]}>Schedule & Location</Text>
            <View style={[formStyles.fieldRow, formStyles.scheduleFieldRow]}>
              <View style={[formStyles.fieldHalf, formStyles.scheduleFieldHalf]}>
                <Text style={[formStyles.fieldLabel, formStyles.scheduleFieldLabel, darkMode && formStyles.darkFieldLabel]}>Start Date/Time</Text>
                <View style={formStyles.inlineControls}>
                  {DateTimePicker ? (
                    <>
                      <TouchableOpacity style={[formStyles.dateTimeButton, darkMode && formStyles.darkDateTimeButton]} onPress={() => setActivePicker({ index, field: "start", mode: "date" })}>
                        <Text style={[formStyles.dateTimeButtonText, darkMode && formStyles.darkDateTimeButtonText]}>
                          {(() => {
                            const { date } = parseDateTime(item.profile_expertise_start || "");
                            return date ? formatDateCompactForDisplay(date) : "Date";
                          })()}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[formStyles.dateTimeButton, darkMode && formStyles.darkDateTimeButton]}
                        onPress={() => {
                          const { date, time } = parseDateTime(item.profile_expertise_start || "");
                          if (!date) setActivePicker({ index, field: "start", mode: "date" });
                          else setActivePicker({ index, field: "start", mode: "time" });
                        }}
                      >
                        <Text style={[formStyles.dateTimeButtonText, darkMode && formStyles.darkDateTimeButtonText]}>
                          {(() => {
                            const { time } = parseDateTime(item.profile_expertise_start || "");
                            return time ? formatTimeForDisplay(time) : "Time";
                          })()}
                        </Text>
                      </TouchableOpacity>
                    </>
                  ) : Platform.OS === "web" ? (
                    <WebScheduleDateTimeInputs
                      value={item.profile_expertise_start || ""}
                      formStyles={formStyles}
                      darkMode={darkMode}
                      onChange={(stored) => handleDateTimeInputChange(index, "start", stored)}
                    />
                  ) : (
                    <TextInput
                      style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput, { flex: 1 }]}
                      placeholder='mm-dd-yyyy hh:mm'
                      {...editProfilePlaceholderProps(darkMode)}
                      value={item.profile_expertise_start ? formatDateTimeForDisplay(item.profile_expertise_start) : ""}
                      onChangeText={(text) => handleInputChange(index, "profile_expertise_start", text)}
                    />
                  )}
                </View>
              </View>
              <View style={[formStyles.fieldHalf, formStyles.scheduleFieldHalf]}>
                <Text style={[formStyles.fieldLabel, formStyles.scheduleFieldLabel, darkMode && formStyles.darkFieldLabel]}>End Date/Time</Text>
                <View style={formStyles.inlineControls}>
                  {DateTimePicker ? (
                    <>
                      <TouchableOpacity style={[formStyles.dateTimeButton, darkMode && formStyles.darkDateTimeButton]} onPress={() => setActivePicker({ index, field: "end", mode: "date" })}>
                        <Text style={[formStyles.dateTimeButtonText, darkMode && formStyles.darkDateTimeButtonText]}>
                          {(() => {
                            const { date } = parseDateTime(item.profile_expertise_end || "");
                            return date ? formatDateCompactForDisplay(date) : "Date";
                          })()}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[formStyles.dateTimeButton, darkMode && formStyles.darkDateTimeButton]}
                        onPress={() => {
                          const { date, time } = parseDateTime(item.profile_expertise_end || "");
                          if (!date) setActivePicker({ index, field: "end", mode: "date" });
                          else setActivePicker({ index, field: "end", mode: "time" });
                        }}
                      >
                        <Text style={[formStyles.dateTimeButtonText, darkMode && formStyles.darkDateTimeButtonText]}>
                          {(() => {
                            const { time } = parseDateTime(item.profile_expertise_end || "");
                            return time ? formatTimeForDisplay(time) : "Time";
                          })()}
                        </Text>
                      </TouchableOpacity>
                    </>
                  ) : Platform.OS === "web" ? (
                    <WebScheduleDateTimeInputs
                      value={item.profile_expertise_end || ""}
                      formStyles={formStyles}
                      darkMode={darkMode}
                      onChange={(stored) => handleDateTimeInputChange(index, "end", stored)}
                    />
                  ) : (
                    <TextInput
                      style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput, { flex: 1 }]}
                      placeholder='mm-dd-yyyy hh:mm'
                      {...editProfilePlaceholderProps(darkMode)}
                      value={item.profile_expertise_end ? formatDateTimeForDisplay(item.profile_expertise_end) : ""}
                      onChangeText={(text) => handleInputChange(index, "profile_expertise_end", text)}
                    />
                  )}
                </View>
              </View>
            </View>
            <View style={formStyles.fieldStack}>
              <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Mode *</Text>
              <View style={[formStyles.modeRow, countExpertiseModes(item.profile_expertise_mode) === 0 && formStyles.modeRowError]}>
                {(() => {
                  const { virtual, delivered, inPerson } = parseExpertiseModeFlags(item.profile_expertise_mode);
                  return (
                    <>
                      <TouchableOpacity
                        style={[
                          formStyles.choiceBtn,
                          formStyles.modeBtn,
                          darkMode && formStyles.darkChoiceBtn,
                          virtual && formStyles.choiceBtnActive,
                          darkMode && virtual && formStyles.darkChoiceBtnActive,
                        ]}
                        onPress={() => toggleExpertiseMode(index, "virtual")}
                      >
                        <Text
                          style={[
                            formStyles.choiceBtnText,
                            darkMode && formStyles.darkChoiceBtnText,
                            virtual && formStyles.choiceBtnTextActive,
                            darkMode && virtual && formStyles.darkChoiceBtnTextActive,
                          ]}
                        >
                          Virtual
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          formStyles.choiceBtn,
                          formStyles.modeBtn,
                          darkMode && formStyles.darkChoiceBtn,
                          delivered && formStyles.choiceBtnActive,
                          darkMode && delivered && formStyles.darkChoiceBtnActive,
                        ]}
                        onPress={() => toggleExpertiseMode(index, "delivered")}
                      >
                        <Text
                          style={[
                            formStyles.choiceBtnText,
                            darkMode && formStyles.darkChoiceBtnText,
                            delivered && formStyles.choiceBtnTextActive,
                            darkMode && delivered && formStyles.darkChoiceBtnTextActive,
                          ]}
                        >
                          Delivered
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          formStyles.choiceBtn,
                          formStyles.modeBtn,
                          darkMode && formStyles.darkChoiceBtn,
                          inPerson && formStyles.choiceBtnActive,
                          darkMode && inPerson && formStyles.darkChoiceBtnActive,
                        ]}
                        onPress={() => toggleExpertiseMode(index, "inPerson")}
                      >
                        <Text
                          style={[
                            formStyles.choiceBtnText,
                            darkMode && formStyles.darkChoiceBtnText,
                            inPerson && formStyles.choiceBtnTextActive,
                            darkMode && inPerson && formStyles.darkChoiceBtnTextActive,
                          ]}
                        >
                          In-Person
                        </Text>
                      </TouchableOpacity>
                    </>
                  );
                })()}
              </View>
            </View>
            {parseExpertiseModeFlags(item.profile_expertise_mode).inPerson ? (
              <>
                <View style={formStyles.fieldStack}>
                  <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Pickup address</Text>
                  {renderOfferingAddressField(index, item)}
                </View>
                <View style={formStyles.fieldRow}>
                  <View style={formStyles.fieldHalf}>
                    <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>City</Text>
                    <TextInput
                      style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
                      placeholder='City'
                      {...editProfilePlaceholderProps(darkMode)}
                      value={item.profile_expertise_city || ""}
                      onChangeText={(text) => handleInputChange(index, "profile_expertise_city", text)}
                      autoCapitalize='words'
                    />
                  </View>
                  <View style={formStyles.fieldHalf}>
                    <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>State</Text>
                    <TextInput
                      style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
                      placeholder='State'
                      {...editProfilePlaceholderProps(darkMode)}
                      value={item.profile_expertise_state || ""}
                      onChangeText={(text) => handleInputChange(index, "profile_expertise_state", text)}
                      autoCapitalize='characters'
                    />
                  </View>
                </View>
                <View style={formStyles.fieldRow}>
                  <View style={formStyles.fieldHalf}>
                    <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Zip</Text>
                    <TextInput
                      style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
                      placeholder='Zip'
                      {...editProfilePlaceholderProps(darkMode)}
                      value={item.profile_expertise_zip || ""}
                      onChangeText={(text) => handleInputChange(index, "profile_expertise_zip", text)}
                      keyboardType='number-pad'
                      autoCorrect={false}
                    />
                  </View>
                </View>
              </>
            ) : null}
            {DateTimePicker && activePicker && activePicker.index === index && (
              <DateTimePicker
                value={getPickerValue(activePicker.index, activePicker.field)}
                mode={activePicker.mode}
                display={Platform.OS === "ios" ? "spinner" : "default"}
                onChange={(_, selectedDate) => {
                  if (selectedDate) {
                    handleDateTimeChange(activePicker.index, activePicker.field, activePicker.mode, selectedDate);
                  } else {
                    setActivePicker(null);
                  }
                }}
              />
            )}
          </View>

          <View style={[formStyles.sectionDivider, darkMode && formStyles.darkSectionDivider]} />

          <View style={formStyles.section}>
            <Text style={[formStyles.sectionTitle, darkMode && formStyles.darkSectionTitle]}>Pricing</Text>
            <View style={formStyles.pricingGrid}>
              <View style={formStyles.pricingCol}>
                <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Cost</Text>
                <View style={formStyles.inlineControls}>
                  <TextInput
                    ref={(ref) => {
                      if (ref) costInputRefs.current[index] = ref;
                    }}
                    style={[formStyles.fieldInput, formStyles.inlineAmountInput, darkMode && formStyles.darkFieldInput]}
                    keyboardType={(() => {
                      const parsed = parseCost(item.cost);
                      const amount = parsed.amount;
                      return amount && (amount.toLowerCase() === "free" || !/^\d/.test(amount.trim())) ? "default" : "decimal-pad";
                    })()}
                    value={(() => {
                      const parsed = parseCost(item.cost);
                      const amount = parsed.amount;
                      if (!amount) return "";
                      if (amount.toLowerCase() === "free") return "Free";
                      return `$${amount}`;
                    })()}
                    onChangeText={(text) => {
                      const cleanedText = text.replace(/\$/g, "");
                      handleCostAmountChange(index, cleanedText);
                    }}
                    onBlur={() => handleCostAmountBlur(index)}
                    placeholder='0.00'
                    {...editProfilePlaceholderProps(darkMode)}
                  />
                  <Dropdown
                    style={[
                      formStyles.dropdown,
                      formStyles.costUnitDropdown,
                      darkMode && formStyles.darkDropdown,
                      !isOfferingCostFree(item.cost) && !parseCost(item.cost).unit && formStyles.fieldInputError,
                    ]}
                    data={PROFILE_COST_UNIT_OPTIONS}
                    labelField='label'
                    valueField='value'
                    placeholder='Unit *'
                    {...editProfilePlaceholderProps(darkMode)}
                    placeholderStyle={{ color: !parseCost(item.cost).unit ? "#FF3B30" : darkMode ? "#999" : "#666" }}
                    value={parseCost(item.cost).unit || null}
                    onChange={(selected) => handleCostUnitChange(index, selected)}
                    containerStyle={[formStyles.dropdownContainer, darkMode && formStyles.darkDropdownContainer]}
                    itemTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                    selectedTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                    activeColor={darkMode ? "#404040" : "#f0f0f0"}
                    maxHeight={220}
                    flatListProps={{ nestedScrollEnabled: true }}
                  />
                </View>
              </View>

              <View style={formStyles.pricingCol}>
                <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Sales tax</Text>
                <View style={formStyles.inlineControls}>
                  <Dropdown
                    style={[formStyles.dropdown, formStyles.taxDropdown, darkMode && formStyles.darkDropdown]}
                    data={PROFILE_TAX_OPTIONS}
                    labelField='label'
                    valueField='value'
                    value={isTruthyTaxableFlag(item.profile_expertise_is_taxable) ? "taxable" : "no_tax"}
                    onChange={(selected) => handleOfferingTaxDropdownChange(index, selected)}
                    containerStyle={[formStyles.dropdownContainer, darkMode && formStyles.darkDropdownContainer]}
                    itemTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                    selectedTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                    activeColor={darkMode ? "#404040" : "#f0f0f0"}
                    maxHeight={120}
                    flatListProps={{ nestedScrollEnabled: true }}
                  />
                  {isTruthyTaxableFlag(item.profile_expertise_is_taxable) ? (
                    <View style={formStyles.taxRateInputWithSuffix}>
                      <TextInput
                        style={[
                          formStyles.fieldInput,
                          formStyles.taxRateInput,
                          darkMode && formStyles.darkFieldInput,
                          (!item.profile_expertise_tax_rate || !isValidTaxRate(item.profile_expertise_tax_rate)) && formStyles.fieldInputError,
                        ]}
                        value={String(item.profile_expertise_tax_rate ?? "")}
                        onChangeText={(t) => handleInputChange(index, "profile_expertise_tax_rate", t.replace(/[^0-9.]/g, ""))}
                        onBlur={() => handleOfferingTaxRateBlur(index)}
                        placeholder='9.00'
                        {...editProfilePlaceholderProps(darkMode)}
                        keyboardType='decimal-pad'
                      />
                      <Text style={[formStyles.inputSuffix, darkMode && formStyles.darkInputSuffix]}>%</Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <View style={formStyles.pricingCol}>
                <View style={styles.fieldLabelRow}>
                  <Text style={[formStyles.fieldLabel, styles.fieldLabelInRow, darkMode && formStyles.darkFieldLabel]}>Bounty</Text>
                  <BountyInfoTooltip perspective='seller' darkMode={darkMode} />
                </View>
                <View style={formStyles.inlineControls}>
                  <Dropdown
                    style={[formStyles.dropdown, formStyles.bountyTypeDropdown, darkMode && formStyles.darkDropdown]}
                    data={PROFILE_BOUNTY_TYPE_OPTIONS}
                    labelField='label'
                    valueField='value'
                    value={item.profile_expertise_bounty_type || "none"}
                    onChange={(selected) => handleOfferingBountyTypeChange(index, selected)}
                    containerStyle={[formStyles.dropdownContainer, darkMode && formStyles.darkDropdownContainer]}
                    itemTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                    selectedTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                    activeColor={darkMode ? "#404040" : "#f0f0f0"}
                    maxHeight={160}
                    flatListProps={{ nestedScrollEnabled: true }}
                  />
                  {item.profile_expertise_bounty_type !== "none" ? (
                    <TextInput
                      style={[
                        formStyles.fieldInput,
                        formStyles.inlineAmountInput,
                        darkMode && formStyles.darkFieldInput,
                        offeringBountyAmountMissing(item) && formStyles.fieldInputError,
                      ]}
                      value={(() => {
                        const parsed = parseBounty(item.bounty);
                        const amount = parsed.amount;
                        if (!amount) return "";
                        return `$${amount}`;
                      })()}
                      onChangeText={(text) => handleBountyAmountChange(index, text.replace(/\$/g, ""))}
                      onBlur={() => handleBountyAmountBlur(index)}
                      placeholder='$0.00'
                      {...editProfilePlaceholderProps(darkMode)}
                      keyboardType='decimal-pad'
                    />
                  ) : null}
                </View>
              </View>
            </View>
            {offeringBountyExceedsCost(item) ? (
              <Text style={[formStyles.warningText, darkMode && formStyles.darkWarningText]}>
                Warning: Bounty is greater than the item cost. You may pay referrers more than you charge per item.
              </Text>
            ) : null}
            {item.profile_expertise_bounty_type !== "none" ? (
              <TouchableOpacity
                style={formStyles.checkboxRow}
                onPress={() => {
                  const checked =
                    item.profile_expertise_new_customers_only === 1 || item.profile_expertise_new_customers_only === "1";
                  handleInputChange(index, "profile_expertise_new_customers_only", checked ? 0 : 1);
                }}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={
                    item.profile_expertise_new_customers_only === 1 || item.profile_expertise_new_customers_only === "1"
                      ? "checkbox"
                      : "square-outline"
                  }
                  size={20}
                  color={
                    item.profile_expertise_new_customers_only === 1 || item.profile_expertise_new_customers_only === "1"
                      ? "#111"
                      : darkMode
                        ? "#aaa"
                        : "#666"
                  }
                />
                <Text style={[formStyles.checkboxLabel, darkMode && formStyles.darkCheckboxLabel]}>
                  Bounty only available to New Customers
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>

          <View style={[formStyles.sectionDivider, darkMode && formStyles.darkSectionDivider]} />

          <View style={formStyles.section}>
            <Text style={[formStyles.sectionTitle, darkMode && formStyles.darkSectionTitle]}>Fulfillment</Text>
            <View style={formStyles.fulfillmentGrid}>
              <View style={formStyles.fulfillmentCol}>
                <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Condition</Text>
                <Dropdown
                  style={[formStyles.dropdown, formStyles.fulfillmentDropdown, darkMode && formStyles.darkDropdown]}
                  data={PROFILE_CONDITION_OPTIONS}
                  labelField='label'
                  valueField='value'
                  value={item.profile_expertise_condition_type || "na"}
                  onChange={(selected) => handleOfferingConditionChange(index, selected)}
                  containerStyle={[formStyles.dropdownContainer, darkMode && formStyles.darkDropdownContainer]}
                  itemTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                  selectedTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                  activeColor={darkMode ? "#404040" : "#f0f0f0"}
                  maxHeight={160}
                  flatListProps={{ nestedScrollEnabled: true }}
                />
                {item.profile_expertise_condition_type === "used" ? (
                  <View style={formStyles.fulfillmentExtra}>
                    <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Condition details</Text>
                    <TextInput
                      style={[formStyles.fieldInput, formStyles.descriptionInput, darkMode && formStyles.darkFieldInput]}
                      value={item.profile_expertise_condition_detail || ""}
                      onChangeText={(t) => handleInputChange(index, "profile_expertise_condition_detail", t.slice(0, CONDITION_DETAIL_MAX_CHARS))}
                      placeholder='Description (250 characters max)'
                      {...editProfilePlaceholderProps(darkMode)}
                      maxLength={CONDITION_DETAIL_MAX_CHARS}
                      multiline
                      textAlignVertical='top'
                    />
                  </View>
                ) : null}
              </View>

              <View style={formStyles.fulfillmentCol}>
                <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>
                  {OFFERING_DELIVERY_CHARGE_LABEL}
                  {offeringDeliveredModeSelected(item) ? " *" : ""}
                </Text>
                {(() => {
                  const deliveredShippingInvalid =
                    offeringDeliveredModeSelected(item) && !validateOfferingDeliveredShipping(item);
                  const accentRequiredBorder = {
                    borderColor: darkMode ? SEEKING_FORM_ACCENT_DARK : SEEKING_FORM_ACCENT,
                    borderWidth: 2,
                  };
                  const highlightShippingDropdown =
                    deliveredShippingInvalid && getOfferingShippingDropdownValue(item) === "na";
                  const highlightFixedAmount =
                    deliveredShippingInvalid && isFixedOfferingShipping(item);
                  return (
                    <>
                      <Dropdown
                        style={[
                          formStyles.dropdown,
                          formStyles.fulfillmentDropdown,
                          darkMode && formStyles.darkDropdown,
                          highlightShippingDropdown && accentRequiredBorder,
                        ]}
                        data={getOfferingShippingDropdownOptions(item)}
                        labelField='label'
                        valueField='value'
                        value={getOfferingShippingDropdownValue(item)}
                        onChange={(selected) => handleOfferingShippingChange(index, selected)}
                        containerStyle={[formStyles.dropdownContainer, darkMode && formStyles.darkDropdownContainer]}
                        itemTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                        selectedTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                        activeColor={darkMode ? "#404040" : "#f0f0f0"}
                        maxHeight={220}
                        flatListProps={{ nestedScrollEnabled: true }}
                      />
                      {isFixedOfferingShipping(item) ? (
                        <View style={formStyles.fulfillmentExtra}>
                          <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>
                            {FIXED_DELIVERY_CHARGE_AMOUNT_LABEL}
                          </Text>
                          <View
                            style={[
                              formStyles.fixedShippingRow,
                              darkMode && formStyles.darkFixedShippingRow,
                              highlightFixedAmount && accentRequiredBorder,
                            ]}
                          >
                            <Text style={[formStyles.fixedShippingPrefix, darkMode && formStyles.darkFixedShippingPrefix]}>
                              $
                            </Text>
                            <TextInput
                              style={[formStyles.fixedShippingInput, darkMode && formStyles.darkFixedShippingInput]}
                              value={offeringShippingAmountDisplay(item)}
                              onChangeText={(text) => {
                                const cleaned = String(text).replace(/[^0-9.]/g, "");
                                const parts = cleaned.split(".");
                                const normalized =
                                  parts.length > 2 ? `${parts[0]}.${parts.slice(1).join("")}` : cleaned;
                                const updated = [...expertise];
                                updated[index] = {
                                  ...updated[index],
                                  profile_expertise_shipping: BS_SHIPPING_BUYER_FIXED,
                                  profile_expertise_shipping_amount: normalized === "" ? "" : normalized,
                                  profile_expertise_free_shipping: 0,
                                  profile_expertise_buyer_pays_shipping: 1,
                                  profile_expertise_shipping_cost_type: "fixed",
                                };
                                setExpertise(updated);
                              }}
                              onBlur={() => {
                                if (!isFixedOfferingShipping(item)) return;
                                const raw = String(item.profile_expertise_shipping_amount ?? "").trim();
                                if (!raw || raw === ".") {
                                  handleInputChange(index, "profile_expertise_shipping_amount", "");
                                  return;
                                }
                                const amount = parseBsShippingAmount(raw);
                                if (
                                  amount == null &&
                                  !(raw === "0" || raw === "0." || raw === "0.0" || raw === "0.00")
                                ) {
                                  return;
                                }
                                handleInputChange(
                                  index,
                                  "profile_expertise_shipping_amount",
                                  amount == null ? "0" : String(amount)
                                );
                              }}
                              placeholder='Fixed delivery charge'
                              {...editProfilePlaceholderProps(darkMode)}
                              keyboardType='decimal-pad'
                            />
                          </View>
                        </View>
                      ) : null}
                    </>
                  );
                })()}
              </View>

              <View style={formStyles.fulfillmentCol}>
                <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Returnable</Text>
                <Dropdown
                  style={[formStyles.dropdown, formStyles.fulfillmentDropdown, darkMode && formStyles.darkDropdown]}
                  data={PROFILE_RETURNABLE_OPTIONS}
                  labelField='label'
                  valueField='value'
                  value={getOfferingReturnableDropdownValue(item)}
                  onChange={(selected) => handleOfferingReturnableChange(index, selected)}
                  containerStyle={[formStyles.dropdownContainer, darkMode && formStyles.darkDropdownContainer]}
                  itemTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                  selectedTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                  activeColor={darkMode ? "#404040" : "#f0f0f0"}
                  maxHeight={120}
                  flatListProps={{ nestedScrollEnabled: true }}
                />
                {getOfferingReturnableDropdownValue(item) === "yes" ? (
                  <View style={formStyles.fulfillmentExtra}>
                    <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Return window ({RETURN_WINDOW_MIN_DAYS}–{RETURN_WINDOW_MAX_DAYS} days)</Text>
                    <View style={formStyles.fulfillmentInlineRow}>
                      <TextInput
                        style={[formStyles.fieldInput, formStyles.quantityInput, darkMode && formStyles.darkFieldInput]}
                        value={String(item.profile_expertise_return_window_days ?? RETURN_WINDOW_DEFAULT_DAYS)}
                        onChangeText={(t) => handleInputChange(index, "profile_expertise_return_window_days", sanitizeReturnWindowInput(t))}
                        onBlur={() => handleReturnWindowBlur(index)}
                        placeholder={RETURN_WINDOW_DEFAULT_DAYS}
                        {...editProfilePlaceholderProps(darkMode)}
                        keyboardType='number-pad'
                        maxLength={RETURN_WINDOW_MAX_DIGITS}
                      />
                      <Text style={[formStyles.checkboxLabelCompact, darkMode && formStyles.darkCheckboxLabelCompact]}>days</Text>
                      {isBuyerPaysOfferingShipping(item) ? (
                        <TouchableOpacity
                          style={formStyles.checkboxRowInline}
                          onPress={() => {
                            const checked = item.profile_expertise_shipping_refundable === 1 || item.profile_expertise_shipping_refundable === "1";
                            handleInputChange(index, "profile_expertise_shipping_refundable", checked ? 0 : 1);
                          }}
                          activeOpacity={0.8}
                        >
                          <Ionicons
                            name={item.profile_expertise_shipping_refundable === 1 || item.profile_expertise_shipping_refundable === "1" ? "checkbox" : "square-outline"}
                            size={18}
                            color={item.profile_expertise_shipping_refundable === 1 || item.profile_expertise_shipping_refundable === "1" ? "#111" : darkMode ? "#aaa" : "#666"}
                          />
                          <Text style={[formStyles.checkboxLabelCompact, darkMode && formStyles.darkCheckboxLabelCompact]}>{OFFERING_DELIVERY_CHARGE_LABEL} is refundable</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                ) : null}
              </View>

              <View style={formStyles.fulfillmentCol}>
                <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Quantity</Text>
                <Dropdown
                  style={[formStyles.dropdown, formStyles.fulfillmentDropdown, darkMode && formStyles.darkDropdown]}
                  data={PROFILE_QUANTITY_OPTIONS}
                  labelField='label'
                  valueField='value'
                  value={isOfferingQtyUnlimited(item) ? "unlimited" : "limited"}
                  onChange={(selected) => handleOfferingQtyLimitChange(index, selected)}
                  containerStyle={[formStyles.dropdownContainer, darkMode && formStyles.darkDropdownContainer]}
                  itemTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                  selectedTextStyle={{ color: darkMode ? "#ffffff" : "#000000", fontSize: 13 }}
                  activeColor={darkMode ? "#404040" : "#f0f0f0"}
                  maxHeight={120}
                  flatListProps={{ nestedScrollEnabled: true }}
                />
                {!isOfferingQtyUnlimited(item) ? (
                  <View style={formStyles.fulfillmentExtra}>
                    <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Available quantity</Text>
                    <TextInput
                      style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
                      placeholder='Count'
                      {...editProfilePlaceholderProps(darkMode)}
                      keyboardType='number-pad'
                      maxLength={QUANTITY_MAX_DIGITS}
                      value={item.quantity || ""}
                      onChangeText={(text) => handleInputChange(index, "quantity", text.replace(/\D/g, "").slice(0, QUANTITY_MAX_DIGITS))}
                    />
                  </View>
                ) : null}
              </View>
            </View>
            <View style={formStyles.fulfillmentExtra}>
              <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Refund Policy</Text>
              <TextInput
                style={[formStyles.fieldInput, darkMode && formStyles.darkFieldInput]}
                value={item.profile_expertise_refund_policy || ""}
                onChangeText={(t) => handleInputChange(index, "profile_expertise_refund_policy", t.slice(0, 45))}
                placeholder='Describe your refund policy (max 45 characters)'
                {...editProfilePlaceholderProps(darkMode)}
                maxLength={45}
              />
            </View>
            <View style={formStyles.fulfillmentExtra}>
              <Text style={[formStyles.fieldLabel, darkMode && formStyles.darkFieldLabel]}>Book a Time (Skedul)</Text>
              <SkedulEventPicker
                value={item.profile_expertise_skedul_url || ""}
                viewName={item.profile_expertise_skedul_view_name}
                eventName={item.profile_expertise_skedul_event_name}
                onChange={(url, viewName, eventName) => {
                  const updated = [...expertise];
                  updated[index] = {
                    ...updated[index],
                    profile_expertise_skedul_url: url,
                    profile_expertise_skedul_view_name: viewName,
                    profile_expertise_skedul_event_name: eventName,
                  };
                  setExpertise(updated);
                }}
                darkMode={darkMode}
              />
            </View>
          </View>

          {isEditing && missingRequirements.length > 0 ? (
            <View style={[styles.missingChecklist, darkMode && styles.missingChecklistDark]}>
              <Text style={[styles.missingChecklistText, darkMode && styles.missingChecklistTextDark]}>
                Still needed before {hideFormFooterButtons ? "Save" : "Done"}: {missingRequirements.join(", ")}
              </Text>
            </View>
          ) : null}

          {!hideFormFooterButtons ? (
            <View style={styles.formFooterButtons}>
              <TouchableOpacity style={[styles.formCancelButton, darkMode && styles.formCancelButtonDark]} onPress={cancelEditOffering} activeOpacity={0.8}>
                <Text style={[styles.formCancelButtonText, darkMode && styles.formCancelButtonTextDark]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.formDoneButton,
                  darkMode && styles.formDoneButtonDark,
                  !canFinishOffering && styles.formDoneButtonDisabled,
                  !canFinishOffering && darkMode && styles.formDoneButtonDisabledDark,
                ]}
                onPress={doneEditOffering}
                disabled={!canFinishOffering}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.formDoneButtonText,
                    darkMode && styles.formDoneButtonTextDark,
                    !canFinishOffering && styles.formDoneButtonTextDisabled,
                  ]}
                >
                  Done
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}
          </View>
          </View>
          ) : null}
        </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  sectionContainer: { marginBottom: 20 },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  labelRow: { ...EDIT_PROFILE_TITLE_ROW },
  fieldLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginBottom: 6,
    zIndex: 2,
  },
  fieldLabelInRow: {
    marginBottom: 0,
  },
  label: { ...EDIT_PROFILE_SECTION_TITLE },
  labelDark: { color: "#fff" },
  addButton: { ...EDIT_PROFILE_ADD_BUTTON },
  addText: { ...EDIT_PROFILE_ADD_TEXT, color: "#000" },
  addTextDark: { color: "#fff" },
  emptyText: { fontSize: 14, color: "#666", marginBottom: 8 },
  emptyTextDark: { color: "#aaa" },
  listItemWrapper: { marginBottom: 0 },
  listItemSpacing: { marginTop: 10 },
  incompleteBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#c0392b",
    backgroundColor: "#fdecea",
  },
  incompleteBannerDark: {
    backgroundColor: "#4a2a28",
  },
  incompleteBannerText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#c0392b",
  },
  missingChecklist: {
    marginTop: 8,
    marginBottom: 4,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#c0392b",
    backgroundColor: "#fdecea",
  },
  missingChecklistDark: {
    backgroundColor: "#4a2a28",
  },
  missingChecklistText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#c0392b",
  },
  missingChecklistTextDark: {
    color: "#ff8a80",
  },
  livePreviewBlock: { marginBottom: 10 },
  previewSection: { marginBottom: 12 },
  previewLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#6b7280",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    marginBottom: 8,
  },
  previewLabelDark: { color: "#9ca3af" },
  /** Match Profile Overview cards (e.g. My Interests) — white content on page bg. */
  singleItemFormContainer: {
    backgroundColor: SL.cardBg,
    borderColor: SL.cardBorder,
    borderWidth: 1,
    borderRadius: 18,
  },
  singleItemFormContainerDark: {
    backgroundColor: "#2d2d2d",
    borderColor: "#404040",
  },
  singleItemTitleBar: {
    backgroundColor: SL.blueSoft,
  },
  singleItemTitleBarDark: {
    backgroundColor: "#1f2a38",
  },
  formFooterButtons: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#e5e7eb",
  },
  formCancelButton: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d1d5db",
    backgroundColor: "#fff",
  },
  formCancelButtonDark: {
    borderColor: "#555",
    backgroundColor: "#3a3a3a",
  },
  formCancelButtonText: { fontSize: 14, fontWeight: "600", color: "#374151" },
  formCancelButtonTextDark: { color: "#e5e7eb" },
  formDoneButton: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: SEEKING_FORM_ACCENT,
  },
  formDoneButtonDark: {
    backgroundColor: SEEKING_FORM_ACCENT_DARK,
  },
  formDoneButtonDisabled: {
    backgroundColor: "#e5e7eb",
    opacity: 0.7,
  },
  formDoneButtonDisabledDark: {
    backgroundColor: "#4b5563",
    opacity: 0.7,
  },
  formDoneButtonText: { fontSize: 14, fontWeight: "600", color: "#111827" },
  formDoneButtonTextDark: { color: "#fff" },
  formDoneButtonTextDisabled: { color: "#9ca3af" },
  titleBarActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  toggleContainer: { flexDirection: "row", gap: 4 },
});

export const validateExpertise = (expertise) => {
  return (expertise || []).every((e) => {
    const hasTitle = !!String(e.name || "").trim();
    const hasDescription = !!String(e.description || "").trim();
    // Skip blank placeholder entries (same as Seeking — empty cards should not block Submit).
    if (!hasTitle && !hasDescription && !String(e.cost || "").trim()) return true;
    return isOfferingItemReadyToFinish(e);
  });
};

export const validateExpertiseShipping = (expertise) => {
  return (expertise || []).every((e) => validateOfferingDeliveredShipping(e));
};

export const validateExpertiseTax = (expertise) => {
  return (expertise || []).every((e) => {
    if (!String(e.name || "").trim()) return true;
    return validateTaxableRate(e.profile_expertise_is_taxable, e.profile_expertise_tax_rate);
  });
};

export const validateExpertiseReturnWindow = (expertise) => {
  return (expertise || []).every((e) => {
    if (!(e.profile_expertise_is_returnable === 1 || e.profile_expertise_is_returnable === "1")) return true;
    const n = parseInt(String(e.profile_expertise_return_window_days ?? "").trim(), 10);
    return Number.isFinite(n) && n >= RETURN_WINDOW_MIN_DAYS && n <= RETURN_WINDOW_MAX_DAYS;
  });
};
export default ExpertiseSection;

const offeringLinkStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  icon: {
    marginRight: 6,
  },
  inputs: {
    flex: 1,
    gap: 6,
  },
  input: {
    marginBottom: 0,
  },
  previewText: {
    fontSize: 14,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  iconButton: {
    marginLeft: 6,
    padding: 2,
  },
  iconButtonDisabled: {
    opacity: 0.35,
  },
  addButton: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 2,
  },
  addText: {
    fontWeight: "600",
    fontSize: 14,
  },
});
