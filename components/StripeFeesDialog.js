// StripeFeesDialog.js - Dialog to show Stripe processing fees
import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, Modal, Platform } from "react-native";
import { useDarkMode } from "../contexts/DarkModeContext";
import { CREDIT_CARD_FEE_DISPLAY_LABEL } from "../utils/cartCreditCardFee";

const StripeFeesDialog = ({
  show,
  setShow,
  onContinue,
  onCancel,
  subtitle,
  /** Business or seller name for this payment (e.g. cart checkout step). */
  payeeBusinessName,
  /** Legacy: single “subtotal” and total including a simple fee line. */
  subtotal,
  totalWithFee,
  /** Shopping cart: per-line tax + optional buyer-paid card fee. */
  merchandiseSubtotal,
  salesTaxTotal,
  shippingSubtotal,
  shippingLabel,
  hasActualShipping,
  cardProcessingFee,
  buyerPaysCardFee,
  walletApplied,
  giftCardApplied,
  cardCharge,
}) => {
  const { darkMode } = useDarkMode();

  const hasCartBreakdown =
    typeof merchandiseSubtotal === "number" &&
    typeof salesTaxTotal === "number" &&
    typeof cardProcessingFee === "number" &&
    typeof totalWithFee === "number";

  const hasLegacyBreakdown =
    !hasCartBreakdown && subtotal != null && totalWithFee != null && Number.isFinite(Number(subtotal)) && Number.isFinite(Number(totalWithFee));

  const legacyFee = hasLegacyBreakdown ? (Number(totalWithFee) - Number(subtotal)).toFixed(2) : null;
  const shippingLineLabel =
    typeof shippingLabel === "string" && shippingLabel.trim() !== "" ? shippingLabel.trim() : "Delivery charge";
  const actualShippingNote =
    shippingLineLabel === "Delivery charge"
      ? "Actual delivery charge is $0.00 at checkout — the seller will contact you directly."
      : "Actual shipping is $0.00 at checkout — the seller will contact you directly.";
  const showShipping = hasCartBreakdown && typeof shippingSubtotal === "number" && (shippingSubtotal > 0 || hasActualShipping);
  const walletAmt = typeof walletApplied === "number" ? Math.max(0, walletApplied) : null;
  const giftCardAmt = typeof giftCardApplied === "number" ? Math.max(0, giftCardApplied) : null;
  const cardAmt = typeof cardCharge === "number" ? cardCharge : null;
  const hasNonCardTender = (walletAmt != null && walletAmt > 0) || (giftCardAmt != null && giftCardAmt > 0);

  const payeeTrimmed =
    typeof payeeBusinessName === "string" && payeeBusinessName.trim() !== "" ? payeeBusinessName.trim() : null;

  return (
    <Modal animationType='fade' transparent={true} visible={show} onRequestClose={onCancel}>
      <View style={[styles.modalOverlay, darkMode && styles.darkModalOverlay]}>
        <View style={[styles.modalContent, darkMode && styles.darkModalContent]}>
          <Text style={[styles.title, darkMode && styles.darkTitle]}>Payment Processing Fees</Text>
          {payeeTrimmed ? (
            <Text style={[styles.payeeBusinessName, darkMode && styles.darkPayeeBusinessName]} numberOfLines={2}>
              Paying: {payeeTrimmed}
            </Text>
          ) : null}
          {subtitle ? (
            <Text style={[styles.subtitle, darkMode && styles.darkSubtitle]}>{subtitle}</Text>
          ) : null}
          {hasCartBreakdown ? (
            <>
              <View style={[styles.breakdownSection, darkMode && styles.darkBreakdownSection]}>
                <View style={styles.breakdownRow}>
                  <Text style={[styles.breakdownLabel, darkMode && styles.darkBreakdownLabel]}>Merchandise subtotal:</Text>
                  <Text style={[styles.breakdownValue, darkMode && styles.darkBreakdownValue]}>${merchandiseSubtotal.toFixed(2)}</Text>
                </View>
                {giftCardAmt != null && giftCardAmt > 0 ? (
                  <View style={styles.breakdownRow}>
                    <Text style={[styles.breakdownLabel, darkMode && styles.darkBreakdownLabel]}>Gift card (pre-tax):</Text>
                    <Text style={[styles.breakdownValue, darkMode && styles.darkBreakdownValue]}>-${giftCardAmt.toFixed(2)}</Text>
                  </View>
                ) : null}
                <View style={styles.breakdownRow}>
                  <Text style={[styles.breakdownLabel, darkMode && styles.darkBreakdownLabel]}>Sales tax:</Text>
                  <Text style={[styles.breakdownValue, darkMode && styles.darkBreakdownValue]}>${salesTaxTotal.toFixed(2)}</Text>
                </View>
                {showShipping ? (
                  <>
                    {shippingSubtotal > 0 || !hasActualShipping ? (
                      <View style={styles.breakdownRow}>
                        <Text style={[styles.breakdownLabel, darkMode && styles.darkBreakdownLabel]}>{shippingLineLabel}:</Text>
                        <Text style={[styles.breakdownValue, darkMode && styles.darkBreakdownValue]}>${Number(shippingSubtotal || 0).toFixed(2)}</Text>
                      </View>
                    ) : null}
                    {hasActualShipping ? (
                      <Text style={[styles.waivedNote, darkMode && styles.darkWaivedNote]}>{actualShippingNote}</Text>
                    ) : null}
                  </>
                ) : null}
                <View style={styles.breakdownRow}>
                  <Text style={[styles.breakdownLabel, darkMode && styles.darkBreakdownLabel]}>{CREDIT_CARD_FEE_DISPLAY_LABEL}:</Text>
                  <Text style={[styles.breakdownValue, darkMode && styles.darkBreakdownValue]}>${cardProcessingFee.toFixed(2)}</Text>
                </View>
                {!buyerPaysCardFee ? (
                  <Text style={[styles.waivedNote, darkMode && styles.darkWaivedNote]}>The business pays Stripe fees; the processing line is $0.00.</Text>
                ) : null}
                {walletAmt != null && walletAmt > 0 ? (
                  <View style={styles.breakdownRow}>
                    <Text style={[styles.breakdownLabel, darkMode && styles.darkBreakdownLabel]}>Wallet balance applied:</Text>
                    <Text style={[styles.breakdownValue, darkMode && styles.darkBreakdownValue]}>-${walletAmt.toFixed(2)}</Text>
                  </View>
                ) : null}
                <View style={[styles.breakdownRow, styles.totalRow, darkMode && styles.darkTotalRow]}>
                  <Text style={[styles.breakdownLabel, styles.totalLabel, darkMode && styles.darkBreakdownLabel]}>
                    {hasNonCardTender ? "Order total:" : "Charged total:"}
                  </Text>
                  <Text style={[styles.breakdownValue, styles.totalValue, darkMode && styles.darkBreakdownValue]}>${Number(totalWithFee).toFixed(2)}</Text>
                </View>
                {hasNonCardTender && cardAmt != null ? (
                  <View style={styles.breakdownRow}>
                    <Text style={[styles.breakdownLabel, darkMode && styles.darkBreakdownLabel]}>Charged to card:</Text>
                    <Text style={[styles.breakdownValue, darkMode && styles.darkBreakdownValue]}>${Number(cardAmt).toFixed(2)}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.message, darkMode && styles.darkMessage]}>
                {hasNonCardTender && cardAmt != null && cardAmt < 0.01
                  ? "This order is fully covered by gift card and/or wallet. Click Continue to place the order."
                  : hasNonCardTender
                    ? "Gift card and/or wallet covers part of this payment; the card charge is the remainder plus any processing fee. Click Continue to proceed."
                    : "This matches the amount for this payment step. Click Continue to proceed."}
              </Text>
            </>
          ) : hasLegacyBreakdown ? (
            <>
              <View style={[styles.breakdownSection, darkMode && styles.darkBreakdownSection]}>
                <View style={styles.breakdownRow}>
                  <Text style={[styles.breakdownLabel, darkMode && styles.darkBreakdownLabel]}>Subtotal:</Text>
                  <Text style={[styles.breakdownValue, darkMode && styles.darkBreakdownValue]}>${Number(subtotal).toFixed(2)}</Text>
                </View>
                <View style={styles.breakdownRow}>
                  <Text style={[styles.breakdownLabel, darkMode && styles.darkBreakdownLabel]}>{CREDIT_CARD_FEE_DISPLAY_LABEL}:</Text>
                  <Text style={[styles.breakdownValue, darkMode && styles.darkBreakdownValue]}>${legacyFee}</Text>
                </View>
                <View style={[styles.breakdownRow, styles.totalRow, darkMode && styles.darkTotalRow]}>
                  <Text style={[styles.breakdownLabel, styles.totalLabel, darkMode && styles.darkBreakdownLabel]}>Total:</Text>
                  <Text style={[styles.breakdownValue, styles.totalValue, darkMode && styles.darkBreakdownValue]}>${Number(totalWithFee).toFixed(2)}</Text>
                </View>
              </View>
              <Text style={[styles.message, darkMode && styles.darkMessage]}>This matches the total shown on the previous page. Click Continue to proceed with payment.</Text>
            </>
          ) : (
            <Text style={[styles.message, darkMode && styles.darkMessage]}>An additional credit card processing fee (3%, $0.30 minimum) may be charged when the buyer pays card fees.</Text>
          )}

          <View style={styles.buttonContainer}>
            <TouchableOpacity style={[styles.button, styles.cancelButton, darkMode && styles.darkCancelButton]} onPress={onCancel}>
              <Text style={[styles.buttonText, styles.cancelButtonText, darkMode && styles.darkCancelButtonText]}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.button, styles.continueButton, darkMode && styles.darkContinueButton]} onPress={onContinue}>
              <Text style={styles.buttonText}>Continue</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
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
  modalContent: {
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
  title: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#333",
    marginBottom: 16,
    textAlign: "center",
  },
  darkTitle: {
    color: "#fff",
  },
  payeeBusinessName: {
    fontSize: 16,
    fontWeight: "600",
    color: "#9C45F7",
    marginBottom: 12,
    textAlign: "center",
    lineHeight: 22,
  },
  darkPayeeBusinessName: {
    color: "#c9a8f5",
  },
  subtitle: {
    fontSize: 14,
    color: "#555",
    marginBottom: 12,
    textAlign: "center",
    lineHeight: 20,
  },
  darkSubtitle: {
    color: "#bbb",
  },
  waivedNote: {
    fontSize: 13,
    color: "#666",
    fontStyle: "italic",
    marginBottom: 8,
    lineHeight: 18,
  },
  darkWaivedNote: {
    color: "#aaa",
  },
  message: {
    fontSize: 16,
    color: "#666",
    marginBottom: 24,
    textAlign: "center",
  },
  darkMessage: {
    color: "#ccc",
  },
  breakdownSection: {
    backgroundColor: "#F8F8F8",
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  darkBreakdownSection: {
    backgroundColor: "#1a1a1a",
  },
  breakdownRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  breakdownLabel: {
    fontSize: 14,
    color: "#666",
  },
  darkBreakdownLabel: {
    color: "#ccc",
  },
  breakdownValue: {
    fontSize: 14,
    fontWeight: "600",
    color: "#333",
  },
  darkBreakdownValue: {
    color: "#fff",
  },
  totalRow: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#E0E0E0",
  },
  darkTotalRow: {
    borderTopColor: "#444",
  },
  totalLabel: {
    fontWeight: "bold",
    fontSize: 16,
  },
  totalValue: {
    fontWeight: "bold",
    fontSize: 16,
    color: "#9C45F7",
  },
  buttonContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
  },
  button: {
    flex: 1,
    padding: 15,
    borderRadius: 10,
    alignItems: "center",
  },
  cancelButton: {
    backgroundColor: "#F5F5F5",
    borderWidth: 2,
    borderColor: "#9C45F7",
  },
  darkCancelButton: {
    backgroundColor: "#404040",
    borderColor: "#7B35C7",
  },
  continueButton: {
    backgroundColor: "#9C45F7",
  },
  darkContinueButton: {
    backgroundColor: "#7B35C7",
  },
  buttonText: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#fff",
  },
  cancelButtonText: {
    color: "#9C45F7",
  },
  darkCancelButtonText: {
    color: "#7B35C7",
  },
});

export default StripeFeesDialog;
