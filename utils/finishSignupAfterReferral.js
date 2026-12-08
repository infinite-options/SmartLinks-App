import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system";
import { USER_PROFILE_INFO_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "./httpMiddleware";
import { profileUidFromUserProfileResponse, resolveScannerProfileUid } from "./ensureSessionProfileUid";
import { refreshCircleTokens } from "./authSession";
import { getUserEmail } from "./emailStorage";
import { goToNetworkForScanConnect } from "./goToNetworkForScanConnect";
import { flushPendingScanConnectionAfterAuth, wasScanConnectDeclinedFor, clearScanConnectDeclined, loadPendingScanConnection } from "./pendingScanConnection";
import { publishNewConnectionOpened } from "./publishNewConnectionOpened";
import { refreshSessionProfileFromNetwork, saveSessionProfilePayload } from "./sessionProfile";
import { setOauthPendingProfileIdentity, setOauthProfileSetupStatus, withOauthIdentityOnPayload, mergePendingOauthPhotoIntoPayload } from "./oauthPendingProfileImage";
import { EVERYONE_AUDIENCE, audienceJsonForForm, isPersonalAudienceFieldVisible, PERSONAL_AUDIENCE_KEYS } from "./profileAudience";
import {
  appendNewUserMessagesPrivacyFields,
  appendNewUserProfileVisibilityDefaults,
  applyNewUserPrivacyDefaults,
} from "./applyNewUserPrivacyDefaults";
import { requestLiveLocationCoords } from "./liveLocationSharing";

/**
 * Hydrate session profile cache so Connect MiniCard shows OAuth names/photo immediately
 * (without waiting for the user to open Profile).
 */
async function hydrateSessionAfterSignup(profileUid, apiPayload, { profilePicture = "", firstName = "", lastName = "" } = {}) {
  const uid = String(profileUid || "").trim();
  if (!uid) return;
  try {
    if (apiPayload?.personal_info) {
      const withIdentity = withOauthIdentityOnPayload(apiPayload, { firstName, lastName, profilePicture });
      const saved = await saveSessionProfilePayload(withIdentity);
      if (saved) {
        console.log("[GooglePhoto] session hydrated", {
          firstName: saved?.personalInfo?.profile_personal_first_name || withIdentity?.personal_info?.profile_personal_first_name,
          lastName: saved?.personalInfo?.profile_personal_last_name || withIdentity?.personal_info?.profile_personal_last_name,
          image: saved?.personalInfo?.profile_personal_image || withIdentity?.personal_info?.profile_personal_image,
          imageIsPublic: isPersonalAudienceFieldVisible(saved?.personalInfo || withIdentity, PERSONAL_AUDIENCE_KEYS.image),
        });
        return;
      }
    }
  } catch (_) {
    /* fall through to network refresh */
  }
  try {
    const session = await refreshSessionProfileFromNetwork(uid);
    const raw = session?.rawProfile;
    if (raw) {
      const merged = withOauthIdentityOnPayload(raw, { firstName, lastName, profilePicture });
      await saveSessionProfilePayload(merged);
      console.log("[GooglePhoto] session after network hydrate image =", (await mergePendingOauthPhotoIntoPayload(merged))?.personal_info?.profile_personal_image);
    }
  } catch (e) {
    console.warn("createMinimalSignupProfile: session hydrate failed", e?.message || e);
  }
}

/**
 * Fetch remote image bytes for multipart upload.
 * Direct Google CDN fetch often fails CORS on web; fall back to images.weserv.nl proxy.
 */
async function fetchRemoteImageBlob(photoUrl) {
  const url = String(photoUrl || "").trim();
  if (!url) return null;

  const tryFetch = async (fetchUrl, label) => {
    const res = await globalThis.fetch(fetchUrl);
    if (!res.ok) throw new Error(`${label} HTTP ${res.status}`);
    const blob = await res.blob();
    if (!blob || blob.size < 32) throw new Error(`${label} empty blob`);
    return blob;
  };

  try {
    return await tryFetch(url, "direct");
  } catch (directErr) {
    console.warn("[GooglePhoto] direct image fetch failed:", directErr?.message || directErr);
  }

  try {
    // weserv expects host/path without protocol in `url`
    const stripped = url.replace(/^https?:\/\//i, "");
    const proxyUrl = `https://images.weserv.nl/?url=${encodeURIComponent(stripped)}&output=jpg`;
    const blob = await tryFetch(proxyUrl, "proxy");
    console.log("[GooglePhoto] web: got image bytes via proxy, size=", blob.size);
    return blob;
  } catch (proxyErr) {
    console.warn("[GooglePhoto] proxy image fetch failed:", proxyErr?.message || proxyErr);
    return null;
  }
}

/**
 * Attach OAuth photo for profile PUT/POST.
 * Prefers multipart `profile_image` file (same as EditProfile → S3).
 * Always also sends `profile_personal_image` URL so scanners can show it if BE stores the URL.
 */
async function appendOAuthProfileImage(formData, photoUrl) {
  const url = String(photoUrl || "").trim();
  console.log("[GooglePhoto] appendOAuthProfileImage photoUrl =", url);
  if (!url || !/^https?:\/\//i.test(url)) {
    console.log("[GooglePhoto] appendOAuthProfileImage skipped — empty or non-http URL");
    return false;
  }

  try {
    if (Platform.OS === "web") {
      const blob = await fetchRemoteImageBlob(url);
      if (blob) {
        const type = blob.type && String(blob.type).startsWith("image/") ? blob.type : "image/jpeg";
        const ext = (type.split("/")[1] || "jpg").replace("jpeg", "jpg");
        formData.append("profile_image", new File([blob], `profile.${ext}`, { type }));
        console.log("[GooglePhoto] web: appended profile_image file, bytes≈", blob.size);
      } else {
        console.warn("[GooglePhoto] web: no blob — sending URL only");
      }
      // Always send URL so BE can persist even if file upload is ignored.
      formData.append("profile_personal_image", url);
      return true;
    }

    const baseDir = FileSystem.cacheDirectory || FileSystem.documentDirectory;
    if (!baseDir) {
      formData.append("profile_personal_image", url);
      return true;
    }
    const tempUri = `${baseDir}oauth_profile_${Date.now()}.jpg`;
    const downloaded = await FileSystem.downloadAsync(url, tempUri);
    if (downloaded.status !== 200) throw new Error(`Download ${downloaded.status}`);
    formData.append("profile_image", {
      uri: downloaded.uri,
      name: "profile.jpg",
      type: "image/jpeg",
    });
    formData.append("profile_personal_image", url);
    console.log("[GooglePhoto] native: appended profile_image file");
    return true;
  } catch (e) {
    console.warn("[GooglePhoto] appendOAuthProfileImage failed, falling back to URL:", e?.message || e);
    try {
      formData.append("profile_personal_image", url);
      return true;
    } catch (_) {
      return false;
    }
  }
}

async function attachOAuthPhotoFields(formData, profilePicture) {
  const attached = await appendOAuthProfileImage(formData, profilePicture);
  if (attached) {
    // Send both forms — some BE paths expect string, others number.
    formData.append("profile_personal_image_audience", audienceJsonForForm(EVERYONE_AUDIENCE));
  }
  return attached;
}

function existingProfileHasImage(existing) {
  const img = existing?.personal_info?.profile_personal_image;
  return Boolean(img && String(img).trim());
}

/**
 * Best-effort: upload OAuth photo (+ names when provided) onto an existing profile_uid. Never throws.
 */
async function uploadOAuthPhotoIfPresent(profileUid, userUid, profilePicture, { firstName = "", lastName = "" } = {}) {
  const uid = String(profileUid || "").trim();
  const photo = String(profilePicture || "").trim();
  const first = String(firstName || "").trim();
  const last = String(lastName || "").trim();
  if (!uid || (!photo && !first && !last)) return null;

  try {
    const putData = new FormData();
    putData.append("profile_uid", uid);
    if (userUid) putData.append("user_uid", String(userUid));
    if (first) putData.append("profile_personal_first_name", first);
    if (last) putData.append("profile_personal_last_name", last);
    let attached = false;
    if (photo) {
      attached = await attachOAuthPhotoFields(putData, photo);
    }
    if (!attached && !first && !last) return null;
    console.log("[GooglePhoto] PUT userprofileinfo with OAuth identity for", uid, { photo: !!photo, first, last });
    const putRes = await fetch(USER_PROFILE_INFO_ENDPOINT, { method: "PUT", body: putData });
    const putBody = await putRes.json().catch(() => null);
    if (!putRes.ok) {
      console.warn("[GooglePhoto] uploadOAuthPhotoIfPresent: PUT failed", putRes.status, putBody);
      return null;
    }
    console.log("[GooglePhoto] PUT response image =", putBody?.personal_info?.profile_personal_image || putBody?.profile_personal_image || "(none in body)");
    return putBody;
  } catch (e) {
    console.warn("[GooglePhoto] uploadOAuthPhotoIfPresent failed:", e?.message || e);
    return null;
  }
}

/** Best-effort: set email audience to Everyone when unset (email signup). Never throws. */
async function ensureEmailAudienceEveryone(profileUid, userUid) {
  const uid = String(profileUid || "").trim();
  if (!uid) return false;
  try {
    const putData = new FormData();
    putData.append("profile_uid", uid);
    if (userUid) putData.append("user_uid", String(userUid));
    putData.append("profile_personal_email_audience", audienceJsonForForm(EVERYONE_AUDIENCE));
    const putRes = await fetch(USER_PROFILE_INFO_ENDPOINT, { method: "PUT", body: putData });
    if (!putRes.ok) {
      console.warn("ensureEmailAudienceEveryone: PUT failed", putRes.status);
      return false;
    }
    return true;
  } catch (e) {
    console.warn("ensureEmailAudienceEveryone failed:", e?.message || e);
    return false;
  }
}

/** "I was not referred" / SmartLinks360 zero node — default when signup has no referrer. */
export const ZERO_NODE_REFERRAL_UID = "110-000001";
/** Legacy placeholder some older FE paths still wrote; treat as "missing referrer". */
const LEGACY_DEFAULT_REFERRAL_UID = "100-000001";

function normalizeSignupReferredBy(referralUid, userUid) {
  let referredBy = String(referralUid || "").trim() || ZERO_NODE_REFERRAL_UID;
  if (referredBy === String(userUid || "").trim() || referredBy === LEGACY_DEFAULT_REFERRAL_UID) {
    referredBy = ZERO_NODE_REFERRAL_UID;
  }
  return referredBy;
}

function existingReferredByLooksUnset(value) {
  const v = String(value || "").trim();
  return !v || v === LEGACY_DEFAULT_REFERRAL_UID;
}

/**
 * If an existing profile has no real referrer, PUT one (QR referral or zero node).
 * Never throws — signup must continue.
 */
async function ensureReferredByOnExistingProfile(profileUid, userUid, intendedReferredBy, existingPersonalInfo = {}) {
  const uid = String(profileUid || "").trim();
  if (!uid) return false;

  const current = String(existingPersonalInfo.profile_personal_referred_by || "").trim();
  const intended = normalizeSignupReferredBy(intendedReferredBy, userUid);

  if (!existingReferredByLooksUnset(current)) {
    console.log("[Referral] existing profile already has referred_by", {
      profileUid: uid,
      current,
      intendedSkipped: intended,
    });
    return false;
  }

  console.warn("[Referral] existing profile missing referred_by — writing default", {
    profileUid: uid,
    userUid: String(userUid || "").trim() || null,
    previous: current || "(empty)",
    writing: intended,
    reason: intended === ZERO_NODE_REFERRAL_UID ? "no_referrer_use_zero_node" : "apply_signup_referral",
  });

  try {
    const putData = new FormData();
    putData.append("profile_uid", uid);
    if (userUid) putData.append("user_uid", String(userUid));
    putData.append("profile_personal_referred_by", intended);
    const putRes = await fetch(USER_PROFILE_INFO_ENDPOINT, { method: "PUT", body: putData });
    if (!putRes.ok) {
      console.warn("[Referral] ensureReferredByOnExistingProfile PUT failed", putRes.status);
      return false;
    }
    console.log("[Referral] ensureReferredByOnExistingProfile OK", { profileUid: uid, referred_by: intended });
    return true;
  } catch (e) {
    console.warn("[Referral] ensureReferredByOnExistingProfile failed:", e?.message || e);
    return false;
  }
}

/**
 * Create a stub personal profile (skips UserInfo name/phone screen) and persist profile_uid.
 * When profilePicture (e.g. Google photo URL) is present, store it for MiniCard immediately
 * and best-effort persist to profile_personal_image.
 * Always sets profile_personal_email_audience to Everyone (user can change later in Profile).
 */
export async function createMinimalSignupProfile({ userUid, referralUid, firstName = "", lastName = "", phoneNumber = "", profilePicture = "" } = {}) {
  console.log("[GooglePhoto] createMinimalSignupProfile profilePicture =", profilePicture, "name =", firstName, lastName);
  const uid = String(userUid || "").trim();
  if (!uid) throw new Error("User UID not found");

  const photo = String(profilePicture || "").trim();
  const first = String(firstName || "").trim();
  const last = String(lastName || "").trim();
  const identityOpts = { profilePicture: photo, firstName: first, lastName: last };

  await setOauthPendingProfileIdentity(identityOpts);
  if (photo || first || last) {
    await setOauthProfileSetupStatus("pending");
  } else {
    await setOauthProfileSetupStatus("done");
  }

  const referredBy = normalizeSignupReferredBy(referralUid, uid);
  if (!String(referralUid || "").trim()) {
    console.warn("[Referral] createMinimalSignupProfile: no referralUid — using zero node", {
      userUid: uid,
      referredBy,
    });
  }

  try {
    const existingRes = await fetch(`${USER_PROFILE_INFO_ENDPOINT}/${uid}`);
    if (existingRes.ok) {
      const existing = await existingRes.json();
      const existingUid = profileUidFromUserProfileResponse(existing);
      if (existingUid) {
        await AsyncStorage.setItem("profile_uid", existingUid);

        console.warn("[Referral] createMinimalSignupProfile: profile already exists — early return path", {
          userUid: uid,
          profileUid: existingUid,
          existingReferredBy: existing?.personal_info?.profile_personal_referred_by || "(empty)",
          intendedReferredBy: referredBy,
        });

        // Show Google name/photo on MiniCard immediately (before PUT).
        await hydrateSessionAfterSignup(existingUid, existing, identityOpts);

        let payload = existing;
        const existingPi = existing?.personal_info || {};
        await ensureReferredByOnExistingProfile(existingUid, uid, referredBy, existingPi);

        const needsName = (first && !String(existingPi.profile_personal_first_name || "").trim()) || (last && !String(existingPi.profile_personal_last_name || "").trim());
        if ((photo && !existingProfileHasImage(existing)) || needsName) {
          const updated = await uploadOAuthPhotoIfPresent(existingUid, uid, photo, { firstName: first, lastName: last });
          if (updated) payload = null; // force GET so session prefers BE/S3 URL when present
          await hydrateSessionAfterSignup(existingUid, payload, identityOpts);
          await setOauthProfileSetupStatus(updated ? "done" : "failed");
        } else {
          await setOauthProfileSetupStatus("done");
        }

        if (existingPi.profile_personal_email_audience == null) {
          await ensureEmailAudienceEveryone(existingUid, uid);
        }

        return existingUid;
      }
    }
  } catch (_) {
    /* create below */
  }

  console.log("[Referral] createMinimalSignupProfile: POST new profile", {
    userUid: uid,
    referredBy,
  });

  const formData = new FormData();
  formData.append("profile_personal_first_name", first);
  formData.append("profile_personal_last_name", last);
  formData.append("profile_personal_phone_number", phoneNumber || "");
  formData.append("profile_personal_referred_by", referredBy);
  formData.append("user_uid", uid);
  formData.append("profile_personal_email_audience", audienceJsonForForm(EVERYONE_AUDIENCE));
  // Phone, Tagline, Bio, Offering, Seeking → Visible:Everyone unless the user turns them off.
  appendNewUserProfileVisibilityDefaults(formData);
  // Signup defaults: Message Privacy → Everyone (user can change later in Settings).
  appendNewUserMessagesPrivacyFields(formData);
  // Persist Google URL on create so profile_personal_image is set without a client blob fetch.
  if (photo) {
    formData.append("profile_personal_image", photo);
    formData.append("profile_personal_image_audience", audienceJsonForForm(EVERYONE_AUDIENCE));
    console.log("[GooglePhoto] POST create includes profile_personal_image URL");
  }

  const response = await fetch(USER_PROFILE_INFO_ENDPOINT, {
    method: "POST",
    body: formData,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (photo) await setOauthProfileSetupStatus("failed");
    const msg = body.message || body.error || `Profile create failed (${response.status})`;
    throw new Error(msg);
  }

  const profileUid = profileUidFromUserProfileResponse(body);
  if (profileUid) {
    await AsyncStorage.setItem("profile_uid", profileUid);
  }
  try {
    await refreshCircleTokens();
  } catch (_) {
    /* optional */
  }

  // Immediate MiniCard display from Google name/photo (do not wait on PUT).
  await hydrateSessionAfterSignup(profileUid, withOauthIdentityOnPayload(body, identityOpts), identityOpts);

  // Best-effort PUT (native file / web URL) so DB has the image even if POST ignored the URL field.
  let hydratePayload = withOauthIdentityOnPayload(body, identityOpts);
  if (profileUid && (photo || first || last) && (!existingProfileHasImage(body) || first || last)) {
    const updated = await uploadOAuthPhotoIfPresent(profileUid, uid, photo, { firstName: first, lastName: last });
    if (updated) hydratePayload = null;
    await hydrateSessionAfterSignup(profileUid, hydratePayload, identityOpts);
    await setOauthProfileSetupStatus(updated ? "done" : "failed");
  } else {
    await setOauthProfileSetupStatus("done");
  }

  return profileUid;
}

/**
 * After account + referrer are known: stub profile, then open Connect with the referrer
 * (relationship → their Profile). "I was not referred" goes to AccountType.
 *
 * QR guest path (returnToScanLanding / pending notes / declined connect): navigate to the
 * scanned user's Profile first, then create profile_personal + flush circles in the background.
 */
function navigateAfterSignup(navigation, name, params, { replace = false, merge = false } = {}) {
  if (replace && typeof navigation.replace === "function") {
    navigation.replace(name, params);
    return;
  }
  if (merge) {
    navigation.navigate({ name, params, merge: true });
    return;
  }
  navigation.navigate(name, params);
}

/**
 * @param {{ replace?: boolean }} [options] - when true, use replace for primary navigations (QR OAuth shortcut — avoids bouncing back to Sign Up).
 */
export async function finishSignupAfterReferral(
  navigation,
  { referralUid, routeParams = {}, userUid, email, firstName = "", lastName = "", profilePicture = "", replace = false } = {},
) {
  console.log("[GooglePhoto] finishSignupAfterReferral profilePicture =", profilePicture);
  const uid = String(userUid || (await AsyncStorage.getItem("user_uid")) || "").trim();
  const mail = String(email || (await getUserEmail()) || "").trim();
  if (!uid) throw new Error("User UID not found");

  const ref = String(referralUid || "").trim();
  if (ref) {
    await AsyncStorage.setItem("referral_uid", ref);
  }

  /** Placeholder used when the user taps "I was not referred" — not a real profile to connect with. */
  const NOT_REFERRED_UID = ZERO_NODE_REFERRAL_UID;
  // Connect-with-Me target = QR/scan owner from route only.
  // Do NOT use referralUid (Who referred you?) here — that is only for profile_personal_referred_by.
  // Home signup with a referrer should continue to AccountType, not Connect with Me.
  const fromRoute = String(routeParams.profile_uid || routeParams.referralProfileUid || "").trim();
  const connectTargetUid = fromRoute && fromRoute !== NOT_REFERRED_UID ? fromRoute : "";

  if (routeParams.returnToNewConnection && connectTargetUid) {
    // NewConnection still needs a personal profile first.
    let signupCoords = null;
    try {
      signupCoords = await requestLiveLocationCoords();
    } catch (_) {
      /* permission denied / unavailable */
    }
    try {
      await createMinimalSignupProfile({
        userUid: uid,
        referralUid: ref,
        firstName,
        lastName,
        profilePicture,
      });
    } catch (err) {
      await setOauthProfileSetupStatus("failed");
      throw err;
    }
    try {
      await applyNewUserPrivacyDefaults(undefined, { coords: signupCoords });
    } catch (e) {
      console.warn("finishSignupAfterReferral: privacy defaults failed", e?.message || e);
    }
    navigation.navigate("NewConnection", { profile_uid: connectTargetUid });
    return {
      ok: true,
      nextScreen: "NewConnection",
      detail: `Navigated to NewConnection for ${connectTargetUid}.`,
      connectTargetUid,
    };
  }

  const pendingDraft = connectTargetUid ? await loadPendingScanConnection() : null;
  const hasPendingForTarget = Boolean(
    connectTargetUid && pendingDraft?.relatedProfileUid && String(pendingDraft.relatedProfileUid) === connectTargetUid,
  );
  const declinedConnect = Boolean(connectTargetUid && (await wasScanConnectDeclinedFor(connectTargetUid)));
  const isQrGuestPath = Boolean(connectTargetUid) && (routeParams.returnToScanLanding || hasPendingForTarget || declinedConnect);

  if (isQrGuestPath) {
    // Show the scanned user's profile immediately; User is already created by auth.
    // profile_personal + circles (and privacy defaults) continue in the background.
    navigateAfterSignup(
      navigation,
      "Profile",
      {
        profile_uid: connectTargetUid,
        ...(hasPendingForTarget
          ? {
              connectionSaved: true,
              ...(pendingDraft?.relationship ? { relationship: pendingDraft.relationship } : {}),
            }
          : {}),
      },
      { replace },
    );

    void (async () => {
      let signupCoords = null;
      try {
        signupCoords = await requestLiveLocationCoords();
      } catch (_) {
        /* permission denied / unavailable — applyNewUserPrivacyDefaults will retry quietly */
      }

      try {
        await createMinimalSignupProfile({
          userUid: uid,
          referralUid: ref || connectTargetUid,
          firstName,
          lastName,
          profilePicture,
        });
      } catch (err) {
        await setOauthProfileSetupStatus("failed");
        console.error("finishSignupAfterReferral: background profile create failed", err?.message || err);
        return;
      }

      try {
        await applyNewUserPrivacyDefaults(undefined, { coords: signupCoords });
      } catch (e) {
        console.warn("finishSignupAfterReferral: privacy defaults failed", e?.message || e);
      }

      if (declinedConnect) {
        await clearScanConnectDeclined();
        const scannerProfileUid = await resolveScannerProfileUid();
        if (scannerProfileUid) {
          void publishNewConnectionOpened(connectTargetUid, {
            message: "New Connection",
            scannerProfileUid,
            scannerIsNewSignup: true,
          }).catch(() => {});
        }
        return;
      }

      const flushResult = await flushPendingScanConnectionAfterAuth({
        scannerIsNewSignup: true,
        relatedProfileUid: connectTargetUid,
      });
      if (flushResult.flushed) {
        navigateAfterSignup(
          navigation,
          "Profile",
          {
            profile_uid: flushResult.relatedProfileUid || connectTargetUid,
            connectionSaved: true,
            ...(flushResult.circleUid ? { circleUid: flushResult.circleUid } : {}),
            ...(pendingDraft?.relationship ? { relationship: pendingDraft.relationship } : {}),
          },
          { replace, merge: !replace },
        );
        return;
      }

      if (flushResult.error) {
        console.warn("finishSignupAfterReferral: background circles flush failed", flushResult.error);
      }
    })();

    return {
      ok: true,
      nextScreen: "Profile",
      detail: `QR guest path — opened Profile for ${connectTargetUid}; profile create continues in background.`,
      connectTargetUid,
    };
  }

  // Capture GPS early while the referral Continue tap may still count as a user gesture (web).
  let signupCoords = null;
  try {
    signupCoords = await requestLiveLocationCoords();
  } catch (_) {
    /* permission denied / unavailable — applyNewUserPrivacyDefaults will retry quietly */
  }

  try {
    await createMinimalSignupProfile({
      userUid: uid,
      referralUid: ref,
      firstName,
      lastName,
      profilePicture,
    });
  } catch (err) {
    await setOauthProfileSetupStatus("failed");
    throw err;
  }

  // Message Privacy / Location Privacy / Receive Notifications → Everyone; live share for 1 hour.
  try {
    await applyNewUserPrivacyDefaults(undefined, { coords: signupCoords });
  } catch (e) {
    console.warn("finishSignupAfterReferral: privacy defaults failed", e?.message || e);
  }

  // QR guest notes-first: draft was saved on Add to Network — flush circles + notify owner.
  const flushResult = await flushPendingScanConnectionAfterAuth({
    scannerIsNewSignup: true,
    relatedProfileUid: connectTargetUid || undefined,
  });
  if (flushResult.flushed) {
    navigation.navigate("Profile", { profile_uid: flushResult.relatedProfileUid });
    return {
      ok: true,
      nextScreen: "Profile",
      detail: `Flushed pending scan connection — opened Profile for ${flushResult.relatedProfileUid}.`,
      connectTargetUid: flushResult.relatedProfileUid || connectTargetUid,
    };
  }

  // Guest declined Circles form: users + profile_personal already created above with referred_by.
  // Do not reopen Connect With Me / POST circles; still notify QR owner so they can add the scanner.
  if (connectTargetUid && (await wasScanConnectDeclinedFor(connectTargetUid))) {
    await clearScanConnectDeclined();
    const scannerProfileUid = await resolveScannerProfileUid();
    if (scannerProfileUid) {
      void publishNewConnectionOpened(connectTargetUid, {
        message: "New Connection",
        scannerProfileUid,
        scannerIsNewSignup: true,
      }).catch(() => {});
    }
    navigation.navigate("Profile", { profile_uid: connectTargetUid });
    return {
      ok: true,
      nextScreen: "Profile",
      detail: `Scan connect declined — opened Profile for ${connectTargetUid}.`,
      connectTargetUid,
    };
  }

  // QR scan (route has profile_uid / referralProfileUid): open Connect with Me for the scanned owner.
  // Home signup "Who referred you?" does not set connectTargetUid — fall through to AccountType.
  if (connectTargetUid) {
    const navResult = await goToNetworkForScanConnect(navigation, connectTargetUid, { scannerIsNewSignup: true });
    return {
      ok: true,
      nextScreen: "ConnectWithMe",
      detail: `Opened Connect with Me for scan target ${connectTargetUid} (nav=${navResult?.ok ? "ok" : navResult?.reason || "unknown"}).`,
      connectTargetUid,
      navResult,
    };
  }

  navigation.navigate("AccountType", {
    user_uid: uid,
    email: mail,
    awaitingProfileSetup: Boolean(String(profilePicture || "").trim()),
  });
  return {
    ok: true,
    nextScreen: "AccountType",
    detail: ref
      ? `Home signup with referrer ${ref} — opened AccountType (What do you want to do next).`
      : "No connect target — opened AccountType.",
    connectTargetUid: "",
  };
}
