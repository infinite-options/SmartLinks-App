/**
 * Twilio A2P 10DLC SMS consent copy and helpers.
 * Registered brand: Infinite Options LLC. Product trade name: SmartLinks360.
 */

export const SMS_PRODUCT_NAME = "SmartLinks360";
export const SMS_LEGAL_ENTITY = "Infinite Options LLC";

export const SMS_OPERATED_BY_HEADING = `${SMS_PRODUCT_NAME} is operated by ${SMS_LEGAL_ENTITY}.`;

/** Full consent statement (plain text, for reviewer pages). */
export const SMS_CONSENT_STATEMENT =
  `I agree to receive text messages from ${SMS_LEGAL_ENTITY} at the mobile number entered above, about messages, account activity, and informational notices related to my ${SMS_PRODUCT_NAME} use. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is not a condition of any purchase. See our Privacy Policy and Terms & Conditions.`;

/** Confirmation text sent after opt-in (No→Yes, START / YES / UNSTOP). */
export const SMS_OPT_IN_CONFIRMATION =
  `${SMS_PRODUCT_NAME} (${SMS_LEGAL_ENTITY}): You're subscribed to ${SMS_PRODUCT_NAME} service and account notice texts. Message frequency varies. Message and data rates may apply. Reply HELP for help, STOP to opt out.`;

/** Confirmation text after opt-out (Yes→No, STOP / STOPALL / UNSUBSCRIBE / END / QUIT). */
export const SMS_OPT_OUT_CONFIRMATION =
  `${SMS_PRODUCT_NAME} (${SMS_LEGAL_ENTITY}): You have successfully unsubscribed from SMS/Text Messaging.`;

export const SMS_HELP_REPLY =
  `${SMS_PRODUCT_NAME} (${SMS_LEGAL_ENTITY}): For help with ${SMS_PRODUCT_NAME} service texts, contact support@smartlinks360.com. Message frequency varies. Message and data rates may apply. Reply STOP to opt out.`;

export function isValidMobilePhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length === 10 || (digits.length === 11 && digits.startsWith("1"));
}

/** Parse profile_personal_sms_opt_in to boolean. */
export function parseSmsOptIn(value) {
  return value === true || value === 1 || value === "1" || value === "true" || value === "yes";
}

/** Profile-personal field that stores Twilio A2P SMS consent. */
export const SMS_OPT_IN_FIELD = "profile_personal_sms_opt_in";
