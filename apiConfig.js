// API Configuration - Centralized location for all API endpoints
//
// SmartLinks360 API stage (endpoints built from API_BASE_URL):
//   npx expo start / npm start / npm run web → .env EXPO_PUBLIC_API_STAGE (auto | local | dev | production)
//   npm run build                            → forces "dev"
//   npm run build:auto / deploy:auto / deploy:prod → "auto" (EC2, then production Gateway)
//   npm run deploy:demo                      → forces "dev", publishes smartlinks360-demo
//   npm run build:prod                       → forces "production"
//   netlify deploy --build                   → "dev"  ([build] in netlify.toml)
//   netlify deploy --build --prod            → "production" ([context.production])
// Restart Metro after changing .env (expo start -c). Shell EXPO_PUBLIC_API_STAGE wins over .env.

import { Platform } from "react-native";
import { EXPO_PUBLIC_API_STAGE, EXPO_PUBLIC_LOCAL_API_URL } from "@env";

// Stages:
//   auto        → ec2 first, production if ec2 is down (see utils/apiFetch.js). Default.
//   local       → every API_BASE_URL request goes to localhost, no fallback.
//   dev / production → pinned to that single stage, no fallback.
// Local URL: web uses localhost, Android emulator needs 10.0.2.2. For a physical device
// set EXPO_PUBLIC_LOCAL_API_URL (e.g. http://192.168.1.20:4090).
const LOCAL_PORT = 4090;

const API_STAGE_URLS = {
  dev: "https://o7t5ikn907.execute-api.us-west-1.amazonaws.com/dev",
  production: "https://ml7xmrvue6.execute-api.us-west-1.amazonaws.com/production",
  ec2: "https://ioec2vrecsearch.infiniteoptions.com/api",
};

function firstNonEmpty(...values) {
  for (const value of values) {
    const trimmed = String(value ?? "").trim();
    if (trimmed) return trimmed;
  }
  return "";
}

function resolveLocalApiUrl() {
  const override = firstNonEmpty(process.env.EXPO_PUBLIC_LOCAL_API_URL, EXPO_PUBLIC_LOCAL_API_URL);
  if (override) return override.replace(/\/+$/, "");
  const host = Platform.OS === "android" ? "10.0.2.2" : "localhost";
  return `http://${host}:${LOCAL_PORT}`;
}

function resolveApiStage() {
  // Prefer process.env: Expo inlines EXPO_PUBLIC_* from the build environment (Netlify/CI).
  // @env only reads a local .env file (gitignored), so it is often undefined/empty on Netlify
  // and must not win over an empty string via `??`.
  const raw = firstNonEmpty(process.env.EXPO_PUBLIC_API_STAGE, EXPO_PUBLIC_API_STAGE).toLowerCase() || "auto";
  if (raw === "production" || raw === "prod") return "production";
  if (raw === "dev") return "dev";
  if (raw === "local") return "local";
  return "auto";
}

/** Active SmartLinks360 API stage from EXPO_PUBLIC_API_STAGE (`auto` | `local` | `dev` | `production`). */
export const API_STAGE = resolveApiStage();

/**
 * Ordered bases tried for requests under API_BASE_URL. Only `auto` has more than one;
 * the first entry is always API_BASE_URL.
 */
export const API_BASE_URL_CHAIN =
  API_STAGE === "auto"
    ? [API_STAGE_URLS.ec2, API_STAGE_URLS.production]
    : API_STAGE === "local"
      ? [resolveLocalApiUrl()]
      : [API_STAGE_URLS[API_STAGE]];

/** SmartLinks360 Flask/API Gateway base — all `${API_BASE_URL}/…` endpoints follow this. */
export const API_BASE_URL = API_BASE_URL_CHAIN[0];

// export const API_BASE_URL = "http://localhost:4090";
// export const SEARCH_BASE_URL = "http://54.183.12.163:5001";
// export const SEARCH_BASE_URL = "http://13.52.244.236:5001";
// export const SEARCH_BASE_URL = "http://13.52.82.86:5001";
export const SEARCH_BASE_URL = "https://ioec2vrecsearch.infiniteoptions.com";
// export const SEARCH_BASE_URL = "http://127.0.0.1:5001";

// Legacy API Base URL (infiniteoptions domain)
// export const API_BASE_URL = "https://ioec2ecaspm.infiniteoptions.com";

// Local Development (commented out by default)
// export const API_BASE_URL = "http://localhost:4090";
// export const API_BASE_URL = "http://127.0.0.1:4090";

export const FEED_ENDPOINT = `${API_BASE_URL}/api/v1/feed`;

// Google and Apple Authentication Endpoints
/** Google Sign in + Sign up (App.js `completeGoogleSocialAuth`, SignUpScreen) — one endpoint for both. */
export const GOOGLE_SOCIAL_AUTH_ENDPOINT = "https://mrle52rri4.execute-api.us-west-1.amazonaws.com/dev/api/v2/UserSocialAuth/EVERY-CIRCLE";
// export const GOOGLE_SIGNUP_ENDPOINT = "https://mrle52rri4.execute-api.us-west-1.amazonaws.com/dev/api/v2/UserSocialSignUp/EVERY-CIRCLE";
/** Same URL as `GOOGLE_SIGNUP_ENDPOINT`: POST with token for unified Google sign-in or sign-up (backend upserts). */
// export const GOOGLE_SOCIAL_AUTH_ENDPOINT = GOOGLE_SIGNUP_ENDPOINT;
// export const GOOGLE_SIGNIN_ENDPOINT = "https://mrle52rri4.execute-api.us-west-1.amazonaws.com/dev/api/v2/UserSocialLogin/EVERY-CIRCLE";

/** Apple Sign in + Sign up — POST JSON `code`, `id_token`, `sub`, `email`, `first_name`, `last_name` */
export const APPLE_AUTH_ENDPOINT = "https://mrle52rri4.execute-api.us-west-1.amazonaws.com/dev/api/v2/AppleAuth/EVERY-CIRCLE";
// export const APPLE_SIGNIN_ENDPOINT = "https://mrle52rri4.execute-api.us-west-1.amazonaws.com/dev/api/v2/AppleLogin/EVERY-CIRCLE";

// Account Management Endpoints
export const ACCOUNT_SALT_ENDPOINT = "https://mrle52rri4.execute-api.us-west-1.amazonaws.com/dev/api/v2/AccountSalt/EVERY-CIRCLE";
export const CREATE_ACCOUNT_ENDPOINT = "https://mrle52rri4.execute-api.us-west-1.amazonaws.com/dev/api/v2/CreateAccount/EVERY-CIRCLE";
/**
 * Email-only signup: BE generates an 8-char alphanumeric temp password, stores it, emails it,
 * and returns user_uid + session tokens when possible. See FE signup flow in SignUpScreen.
 */
export const CREATE_ACCOUNT_TEMP_PASSWORD_ENDPOINT = "https://mrle52rri4.execute-api.us-west-1.amazonaws.com/dev/api/v2/CreateAccountTempPassword/EVERY-CIRCLE";
export const LOGIN_ENDPOINT = "https://mrle52rri4.execute-api.us-west-1.amazonaws.com/dev/api/v2/Login/EVERY-CIRCLE";
export const UPDATE_EMAIL_PASSWORD_ENDPOINT = "https://mrle52rri4.execute-api.us-west-1.amazonaws.com/dev/api/v2/UpdateEmailPassword/EVERY-CIRCLE";
export const SET_TEMP_PASSWORD_ENDPOINT = "https://mrle52rri4.execute-api.us-west-1.amazonaws.com/dev/api/v2/SetTempPassword/EVERY-CIRCLE";

// Stripe Payment Endpoints (IO-Payments-Backend — huo8rhh76i)
export const CREATE_PAYMENT_INTENT_ENDPOINT = "https://huo8rhh76i.execute-api.us-west-1.amazonaws.com/dev/api/v2/createPaymentIntent";
export const GET_STRIPE_PUBLIC_KEY_ENDPOINT = "https://huo8rhh76i.execute-api.us-west-1.amazonaws.com/dev/api/v2/stripe_key";
/**
 * POST — refund a PaymentIntent (same Stripe account as the original charge).
 * Body mirrors createPaymentIntent, plus payment_intent + refund amount:
 * {
 *   customer_uid,          // buyer profile_uid
 *   business_code,         // EC | ECTEST | PM | PMTEST (from seller confirm note)
 *   transaction_buyer_note,// optional — buyer checkout note, max 500 chars (createPaymentIntent only)
 *   payment_intent,        // transaction_stripe_pi (pi_…)
 *   payment_summary: { tax, total }  // total = refund dollars (string/number)
 * }
 */
export const CREATE_REFUND_ENDPOINT = "https://huo8rhh76i.execute-api.us-west-1.amazonaws.com/dev/api/v2/createRefund";

// SmartLinks360 JWT session. Infinite Options salt/login stay as-is; after that succeeds,
// the app exchanges credentials here for access_token + refresh_token.
export const AUTH_LOGIN_ENDPOINT = `${API_BASE_URL}/api/v1/auth/login`;
export const AUTH_REFRESH_ENDPOINT = `${API_BASE_URL}/api/v1/auth/refresh`;
export const AUTH_SOCIAL_ENDPOINT = `${API_BASE_URL}/api/v1/auth/social`;
export const AUTH_LOGOUT_ENDPOINT = `${API_BASE_URL}/api/v1/auth/logout`;
export const AUTH_ME_ENDPOINT = `${API_BASE_URL}/api/v1/auth/me`;
/** POST JSON `{ phone_number }` — SMS OTP for settings verify/change phone (Bearer access token). */
export const AUTH_PHONE_SEND_OTP_ENDPOINT = `${API_BASE_URL}/api/v1/auth/phone/send-otp`;
/** POST JSON `{ phone_number, otp }` — verify SMS OTP; returns identity with phone_verified (Bearer). */
export const AUTH_PHONE_VERIFY_OTP_ENDPOINT = `${API_BASE_URL}/api/v1/auth/phone/verify-otp`;
/** POST JSON `{ email }` — request a password-reset email with a web link (public). */
export const AUTH_FORGOT_PASSWORD_ENDPOINT = `${API_BASE_URL}/api/v1/auth/forgot-password`;
/** POST JSON `{ token, password }` — set a new password from a reset-link token (public). */
export const AUTH_RESET_PASSWORD_ENDPOINT = `${API_BASE_URL}/api/v1/auth/reset-password`;
/** DELETE JSON `{ confirm_deletion: true }` — schedules soft-delete (30-day grace); permanent purge after grace. */
export const DELETE_ACCOUNT_ENDPOINT = `${API_BASE_URL}/api/v1/account`;
/** POST JSON `{ email, password, confirm_reactivation: true }` — restore soft-deleted account during grace (no JWT). */
export const REACTIVATE_ACCOUNT_ENDPOINT = `${API_BASE_URL}/api/v1/account/reactivate`;

// User Profile Endpoints
export const USER_INFO_ENDPOINT = `${API_BASE_URL}/userinfo`;
export const USER_PROFILE_INFO_ENDPOINT = `${API_BASE_URL}/api/v1/userprofileinfo`;
export const LINKEDIN_IMPORT_ENDPOINT = `${API_BASE_URL}/api/v1/linkedin/import`;
export const RESUME_IMPORT_ENDPOINT = `${API_BASE_URL}/api/v1/resume/import`;
export const RESUME_FILE_ENDPOINT = `${API_BASE_URL}/api/v1/resume`;
export const FORM_ASSISTANT_ENDPOINT = `${API_BASE_URL}/api/v1/form-assistant`;
/**
 * Public vanity profile lookup — GET `/api/v1/userprofileinfo/ec/:profile_personal_url`
 * (same response shape as GET by profile_uid). Used by `/ec/:slug` deep links.
 */
export const PROFILE_BY_PERSONAL_URL_ENDPOINT = `${USER_PROFILE_INFO_ENDPOINT}/ec`;
/** POST JSON `{ phone_number, profile_personal_sms_opt_in }` — Twilio opt-in/out confirmation SMS. */
export const SMS_CONSENT_NOTIFY_ENDPOINT = `${API_BASE_URL}/api/v1/sms/consent`;
/** GET /api/v1/profile_avatar/:uid — lightweight icon + name for connection path, etc. */
export const PROFILE_AVATAR_ENDPOINT = `${API_BASE_URL}/api/v1/profile_avatar`;
/** POST JSON `{ profile_uids: string[] }` → `{ avatars: [...] }` */
export const PROFILE_AVATARS_ENDPOINT = `${API_BASE_URL}/api/v1/profile_avatars`;
export const REFERRAL_API_ENDPOINT = `${API_BASE_URL}/api/v1/userprofileinfo/`;

// Business Endpoints
export const BUSINESS_INFO_ENDPOINT = `${API_BASE_URL}/api/v1/businessinfo`;
export const BUSINESSES_ENDPOINT = `${API_BASE_URL}/businesses`;
export const CATEGORY_LIST_ENDPOINT = `${API_BASE_URL}/category_list/all`;
/** POST JSON `{ uids, profile_uid }` — same `result` shape as legacy GET businessavgratings */
export const BUSINESS_DETAILS_ENDPOINT = `${API_BASE_URL}/api/v1/business_details`;
/** POST JSON `{ profile_uid, uids: profile_personal_uid[] }` → referral-network degree per profile */
export const PROFILE_CONNECTION_DEGREES_ENDPOINT = `${API_BASE_URL}/api/v1/profile_connection_degrees`;
export const PROFILE_VIEWS_ENDPOINT = `${API_BASE_URL}/api/v1/profile_views`;
export const BUSINESS_TAG_SEARCH_ENDPOINT = `${API_BASE_URL}/api/v1/businesstagsearch`;
export const BUSINESS_SERVICE_PURCHASE_ENDPOINT = `${API_BASE_URL}/business/service/purchase`;
/** POST JSON `{ bs_uid, quantity, seller_id, trr_uid?, order_uid? }` — seller_id required (JWT profile or owned business) */
export const BUSINESS_SERVICE_RESTOCK_ENDPOINT = `${API_BASE_URL}/business/service/restock`;
/** POST JSON `{ profile_expertise_uid, quantity, seller_id, trr_uid?, order_uid? }` — seller_id required (JWT profile or owned business) */
export const PROFILE_EXPERTISE_RESTOCK_ENDPOINT = `${API_BASE_URL}/api/v1/profile-expertise/restock`;
export const BUSINESS_CLAIM_ENDPOINT = `${API_BASE_URL}/api/v1/business_claim`;
/** PUT JSON `{ business_uid, target_user_id, role, user_uid? }` — FE gates: owner/partner (incl. self) and admin (non-senior targets); BE may still protect owner/partner targets */
export const BUSINESS_MEMBER_ROLE_ENDPOINT = `${API_BASE_URL}/api/v1/business_member_role`;
export const BUSINESS_MAP_ENDPOINT = `${API_BASE_URL}/api/v1/business_map`;

// Search and Network Endpoints
// export const BUSINESS_RESULTS_ENDPOINT = `${API_BASE_URL}/api/businessresults`;
export const BUSINESS_RESULTS_ENDPOINT = `${SEARCH_BASE_URL}/search_business`;
export const EXPERTISE_RESULTS_ENDPOINT = `${SEARCH_BASE_URL}/search_expertise`;
export const WISHES_RESULTS_ENDPOINT = `${SEARCH_BASE_URL}/search_wishes`;
export const SEARCH_GLOBAL_ENDPOINT = `${SEARCH_BASE_URL}/search_global`;
/** GET ?q=...&limit=8 — autocomplete suggestions (tags by default; source swappable server-side) */
export const SEARCH_SUGGEST_ENDPOINT = `${SEARCH_BASE_URL}/search_suggest`;

/** Default max rows returned per search request when the client does not override `limit`. */
export const SEARCH_RESULT_LIMIT = 120;

export const BOUNTY_RESULTS_ENDPOINT = `${API_BASE_URL}/api/bountyresults`;
export const BUSINESS_BOUNTY_RESULTS_ENDPOINT = `${API_BASE_URL}/api/business-bountyresults`;
export const TAG_SEARCH_DISTINCT_ENDPOINT = `${API_BASE_URL}/api/tagsearchdistinct`;
export const TAG_CATEGORY_DISTINCT_ENDPOINT = `${API_BASE_URL}/api/tagcategorydistinct`;

//Search Referral Endpoint
export const SEARCH_REFERRAL_ENDPOINT = `${API_BASE_URL}/api/search_referral`;
export const CHANGE_REFERRAL_ENDPOINT = `${API_BASE_URL}/api/v1/change_referral`;

/** GET /api/v1/gift_cards/:profile_id — buyer's gift cards (optional ?business_id=&active_only=1) */
export const GIFT_CARDS_ENDPOINT = `${API_BASE_URL}/api/v1/gift_cards`;

// Transaction and Rating Endpoints
export const TRANSACTIONS_ENDPOINT = `${API_BASE_URL}/api/v1/transactions`;
/** PUT body: profile_id, transaction_uid, delivery_verification_items.
 *  PUT response (delivery verification): include purchase_row — v3 account-screen purchases.rows[] item (post-commit). */
/** POST — buyer submit return request (note + line items) */
export const TRANSACTIONS_RETURN_ENDPOINT = `${API_BASE_URL}/api/v1/transactions/return`;
/** PUT — seller confirm receipt (action=confirm) or reject return (action=decline).
 *  Also action=set_refund_status to persist return_status / refund_status after Stripe outcome
 *  (e.g. returned + stripe_fail) without re-attempting the Stripe refund.
 */
export const TRANSACTIONS_RETURN_CONFIRM_ENDPOINT = `${API_BASE_URL}/api/v1/transactions/return/confirm`;
/** GET list / PUT resolve — admin declined returns queue */
export const TRANSACTIONS_RETURNS_DECLINED_ENDPOINT = `${API_BASE_URL}/api/v1/transactions/returns/declined`;
/** Aggregated Account screen payloads — schema_version 3 (Flask: AccountScreenPersonal / AccountScreenBusiness) */
export const ACCOUNT_SCREEN_PERSONAL_ENDPOINT = `${API_BASE_URL}/api/v1/account-screen/personal`;
export const ACCOUNT_SCREEN_BUSINESS_ENDPOINT = `${API_BASE_URL}/api/v1/account-screen/business`;
/**
 * GET /:profile_id — wallet ledger entries (bounties, sale proceeds, wallet payments/refunds).
 * v3: Pending/Useable columns use entry.display.pending_amount_label / useable_amount_label only
 * (including return/cancel clawbacks — BE must populate signed labels, not "—" when balance moves).
 */
export const WALLET_LEDGER_ENDPOINT = `${API_BASE_URL}/api/v1/wallet_ledger`;
/**
 * GET /:profile_id — tax owed liability ledger (sales tax collected / reversed / remitted).
 * POST /:profile_id/remit — body `{ amount, note?, idempotency_key? }` records tax already paid
 * (reduces tax_owed balance; does not charge wallet). Requires auth (actor or admin).
 * Personal or business seller profile id (same id rules as wallet_ledger).
 * Needs a backend that includes TaxLedgerRemit (localhost:4090 or deployed branch).
 */
export const TAX_LEDGER_ENDPOINT = `${API_BASE_URL}/api/v1/tax_ledger`;
/** GET /:profile_id — rebuild wallet row from bounty ledger + seller proceeds (actor or admin). */
export const WALLET_RECONCILE_ENDPOINT = `${API_BASE_URL}/api/v1/wallet_reconcile`;
/** GET /:orderUid?profile_id= | ?business_uid= — combined sale + returns order detail */
export const ORDERS_ENDPOINT = `${API_BASE_URL}/api/v1/orders`;
export const TRANSACTION_RECEIPT_ENDPOINT = `${API_BASE_URL}/api/transactionreceipt`;
export const RATINGS_ENDPOINT = `${API_BASE_URL}/ratings`;

// Profile Wish Info Endpoint
export const PROFILE_WISH_INFO_ENDPOINT = `${API_BASE_URL}/api/profilewishinfo`;
/** GET /:profile_uid — wish responses submitted by the logged-in user; POST { profile_wish_id, responder_id, responder_note } to record */
export const PROFILE_WISH_RESPONSE_ENDPOINT = `${API_BASE_URL}/api/profilewishresponse`;
/** GET /:profile_uid — offering message clicks by the logged-in user; POST to record */
export const PROFILE_EXPERTISE_RESPONSE_ENDPOINT = `${API_BASE_URL}/api/profileexpertiseresponse`;
/** GET /:profile_expertise_uid — message responses for an offering (owner view) */
export const PROFILE_EXPERTISE_RESPONSE_OFFERING_ENDPOINT = `${API_BASE_URL}/api/profileexpertiseresponse/offering`;

// Content moderation — flag offerings/seeking/profiles + admin review
/** POST submit flag; GET admin list (?status, ?target_uid); PUT dismiss by report_uid */
export const CONTENT_REPORTS_ENDPOINT = `${API_BASE_URL}/api/v1/reports`;
/** GET offerings where profile_expertise_moderated = 2 (pending review) */
export const MODERATION_OFFERINGS_REVIEW_QUEUE_ENDPOINT = `${API_BASE_URL}/api/v1/moderation/offerings/review-queue`;
/** GET/PUT /:profile_expertise_uid, PUT /:profile_expertise_uid/review, POST /:profile_expertise_uid/acknowledge */
export const MODERATION_OFFERINGS_ENDPOINT = `${API_BASE_URL}/api/v1/moderation/offerings`;
/** GET seeking posts where profile_wish_moderated = 2 (pending review) */
export const MODERATION_SEEKING_REVIEW_QUEUE_ENDPOINT = `${API_BASE_URL}/api/v1/moderation/seeking/review-queue`;
/** GET/PUT /:profile_wish_uid, PUT /:profile_wish_uid/review, POST /:profile_wish_uid/acknowledge */
export const MODERATION_SEEKING_ENDPOINT = `${API_BASE_URL}/api/v1/moderation/seeking`;
/** GET profiles where profile_personal_moderated = 2 (pending review) */
export const MODERATION_USERS_REVIEW_QUEUE_ENDPOINT = `${API_BASE_URL}/api/v1/moderation/users/review-queue`;
/** GET/PUT /:profile_personal_uid, PUT /:profile_personal_uid/review, POST /:profile_personal_uid/acknowledge */
export const MODERATION_USERS_ENDPOINT = `${API_BASE_URL}/api/v1/moderation/users`;
/** GET businesses where business_moderated = 2 (pending review) */
export const MODERATION_BUSINESSES_REVIEW_QUEUE_ENDPOINT = `${API_BASE_URL}/api/v1/moderation/businesses/review-queue`;
/** GET/PUT /:business_uid, PUT /:business_uid/review, POST /:business_uid/acknowledge */
export const MODERATION_BUSINESSES_ENDPOINT = `${API_BASE_URL}/api/v1/moderation/businesses`;

// Circles Endpoint
export const CIRCLES_ENDPOINT = `${API_BASE_URL}/api/v1/circles`;

// Nearby Network Endpoints
export const NEARBY_LOCATION_ENDPOINT = `${API_BASE_URL}/api/v1/nearby/location`;
export const NEARBY_USERS_ENDPOINT = `${API_BASE_URL}/api/v1/nearby`;

// Chat Endpoints
export const CHAT_CONVERSATIONS_ENDPOINT = `${API_BASE_URL}/api/v1/chat/conversations`;
export const CHAT_MESSAGES_ENDPOINT = `${API_BASE_URL}/api/v1/chat/messages`;
export const ABLY_TOKEN_ENDPOINT = `${API_BASE_URL}/api/v1/ably/token`;

/** GET (Bearer) → `{ result: { url } }` — skedul.online link that signs the current user into Skedul */
export const SKEDUL_LAUNCH_ENDPOINT = `${API_BASE_URL}/api/v1/skedul/launch`;
/** GET (Bearer) → `{ result: { has_account, events: [{ event_unique_id, event_name, duration, location, url }] } }` */
export const SKEDUL_EVENTS_ENDPOINT = `${API_BASE_URL}/api/v1/skedul/events`;
/** GET ?ti_uid= (Bearer) → `{ result: { url, allowed, used, remaining } }` — booking link for a purchased offering line */
export const SKEDUL_BOOKING_ENDPOINT = `${API_BASE_URL}/api/v1/skedul/booking`;

/** POST { expo_push_token, platform, device_id? } (Bearer) — register/reassign device token to the JWT user.
 *  DELETE { expo_push_token } (Bearer) — remove it (logout). */
export const PUSH_TOKEN_ENDPOINT = `${API_BASE_URL}/api/v1/push-token`;

/** Events — all Bearer-authenticated; host is taken from the JWT.
 *  GET ?scope=upcoming|mine|all → list; GET /:event_uid → one event;
 *  POST { event_title, event_description, event_location, event_start, event_end, event_visibility, event_image_source? } → create;
 *  PUT /:event_uid → update (host only); DELETE /:event_uid → delete (host only);
 *  POST|DELETE /:event_uid/register → register / unregister the caller; GET /:event_uid/attendees → who registered. */
export const EVENTS_ENDPOINT = `${API_BASE_URL}/api/v1/events`;
/** POST (Bearer) { luma_url } → { title, description, location, start, end (ISO UTC, "" if none), image_source } to prefill the create form.
 *  Event times are ISO-8601 UTC on every events endpoint ("2026-11-21T02:30:00Z").
 *  Meetup: POST /api/v1/events/import/meetup { meetup_url }
 *  Google: POST /api/v1/events/import/google { google_url } (calendar.app.google short links OK)
 *  Eventbrite: POST /api/v1/events/import/eventbrite { eventbrite_url } */
export const EVENTS_LUMA_IMPORT_ENDPOINT = `${API_BASE_URL}/api/v1/events/import`;

/** GET /:blocker_uid — list of blocked users; POST/DELETE body: { blocked_uid } (blocker from JWT) */
export const BLOCKED_USERS_ENDPOINT = `${API_BASE_URL}/api/v1/blocked-users`;

console.log("API Configuration loaded", { stage: API_STAGE, chain: API_BASE_URL_CHAIN });
// console.log("Legacy Base URL:", API_BASE_URL);
// console.log("Legacy Base URL:", API_BASE_URL);
// console.log("Google social auth:", GOOGLE_SOCIAL_AUTH_ENDPOINT);
// console.log("Google Signup:", GOOGLE_SIGNUP_ENDPOINT);
// console.log("Google Signin:", GOOGLE_SIGNIN_ENDPOINT);
// console.log("Apple Auth:", APPLE_AUTH_ENDPOINT);
// console.log("Apple Signin:", APPLE_SIGNIN_ENDPOINT);
// console.log("Payment Intent:", CREATE_PAYMENT_INTENT_ENDPOINT);
