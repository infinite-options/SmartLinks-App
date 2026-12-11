// LoginScreen.js

import React, { useRef, useState } from "react";
import { StyleSheet, Text, View, TextInput, TouchableOpacity, Alert, ActivityIndicator, Modal, ScrollView, Platform, KeyboardAvoidingView } from "react-native";
import { useKeyboardAwareScroll } from "../hooks/useKeyboardAwareScroll";

import AppleSignIn from "../AppleSignIn";
import GoogleBrandedSignInButton from "../components/GoogleBrandedSignInButton";
import * as Crypto from "expo-crypto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { Ionicons } from "@expo/vector-icons";
import { ACCOUNT_SALT_ENDPOINT, LOGIN_ENDPOINT, AUTH_FORGOT_PASSWORD_ENDPOINT } from "../apiConfig";
import { clearUserProfileCacheStorage } from "../utils/sessionProfile";
import { clearSessionAsyncStorage, clearSessionAsyncStorageOnLogin } from "../utils/clearAppAsyncStorage";
import { circleAuthFailureMessage, fetchCircleAuthLogin, isCircleAuthOk } from "../utils/authSession";
import { ensureSessionProfileUid } from "../utils/ensureSessionProfileUid";
import { goToNetworkForScanConnect } from "../utils/goToNetworkForScanConnect";
import { finishSignupAfterReferral } from "../utils/finishSignupAfterReferral";
import { flushPendingScanConnectionAfterAuth, captureEphemeralSignupKeys, restoreEphemeralSignupKeys } from "../utils/pendingScanConnection";
import { isAccountDeletedAuthMessage, isPendingDeletionAuthResponse, reactivateNavParamsFromAuthPayload } from "../utils/deletedProfile";
import { clearTempPasswordGracePeriod, clearUserPasswordTempFlag } from "../utils/tempPasswordGrace";
import AuthScreenShell from "../components/AuthScreenShell";
import { SL } from "../config/smartLinksTheme";
import { isValidEmail } from "../utils/emailValidation";
// import SignUpScreen from "./screens/SignUpScreen";

// Accept navigation from props
export default function LoginScreen({ navigation, route, onGoogleSignIn, onAppleSignIn, onError, googleSignInReady = true }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isValid, setIsValid] = useState(false);
  const [showSpinner, setShowSpinner] = useState(false);
  const [authBusy, setAuthBusy] = useState(null); // 'google' | 'apple' | 'email' | null
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [showForgotPasswordModal, setShowForgotPasswordModal] = useState(false);
  const [forgotPasswordEmail, setForgotPasswordEmail] = useState("");
  const [forgotPasswordError, setForgotPasswordError] = useState("");
  const [showPassModal, setShowPassModal] = useState(false);
  const [showForgotPasswordSpinner, setShowForgotPasswordSpinner] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [emailError, setEmailError] = useState("");
  const { scrollRef, keyboardInset, onScroll, onInputFocus } = useKeyboardAwareScroll();
  const emailInputRef = useRef(null);
  const passwordInputRef = useRef(null);

  const goToReactivate = (payload) => {
    navigation.navigate("Reactivate", reactivateNavParamsFromAuthPayload(payload, { email, password }));
  };
  const validateInputs = (email, password) => {
    const isEmailValid = email.trim() !== "" && isValidEmail(email);
    const isPasswordValid = password.length >= 6;
    setIsValid(isEmailValid && isPasswordValid);
  };

  const handleEmailChange = (text) => {
    setEmail(text);
    setEmailError("");
    validateInputs(text, password);
  };

  const handlePasswordChange = (text) => {
    // console.log("handlePasswordChange", text);
    setPassword(text);
    // Clear password error when user starts typing
    if (passwordError) {
      setPasswordError("");
    }
    validateInputs(email, text);
  };

  const handleContinue = async () => {
    if (authBusy) return;
    console.log("LoginScreen - Continue Button Pressed");
    if (!isValidEmail(email)) {
      setEmailError("Email is not valid. Please sign up first.");
      return;
    }
    try {
      // console.log("LoginScreen - handleContinue - try block");
      setShowSpinner(true);
      // console.log("LoginScreen - handleContinue", email, password);

      // 1. Get salt
      console.log("LoginScreen - ACCOUNT_SALT_ENDPOINT", ACCOUNT_SALT_ENDPOINT);
      const saltResponse = await fetch(ACCOUNT_SALT_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const saltObject = await saltResponse.json();
      // console.log("saltObject", saltObject);

      if (saltObject.code !== 200) {
        setShowSpinner(false);
        setPasswordError("");
        if (isPendingDeletionAuthResponse(saltObject, saltResponse.status)) {
          goToReactivate(saltObject);
          return;
        }
        if (isAccountDeletedAuthMessage(saltObject, saltResponse.status)) {
          setEmailError("This account has been deleted.");
        } else {
          setEmailError("Email is not valid");
        }
        return;
      }

      // 2. Hash password
      console.log("LoginScreen - saltObject", saltObject);
      const salt = saltObject.result[0].password_salt;
      // const hashedPassword = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, password + salt);
      const value = password + salt;

      // Convert the value to UTF-8 bytes (similar to Python's str(value).encode())
      const hashedPassword = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value, {
        encoding: Crypto.CryptoEncoding.HEX, // Ensures hex encoding like Python's hexdigest()
      });
      // console.log("LoginScreen - hashedPassword", hashedPassword);

      // 3. Login
      console.log("LoginScreen - LOGIN_ENDPOINT", LOGIN_ENDPOINT);
      const loginResponse = await fetch(LOGIN_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: hashedPassword }),
      });
      const loginObject = await loginResponse.json();
      console.log("LoginScreen - loginObject returned", loginObject);

      if (isPendingDeletionAuthResponse(loginObject, loginResponse.status)) {
        setShowSpinner(false);
        goToReactivate(loginObject);
        return;
      }

      // Check if login failed (wrong password, deleted account, or other error)
      if (loginObject.code !== 200 || !loginObject.result || !loginObject.result.user_uid) {
        setShowSpinner(false);
        if (isAccountDeletedAuthMessage(loginObject, loginResponse.status)) {
          setPasswordError("");
          setEmailError("This account has been deleted.");
        } else {
          setPasswordError("Incorrect password. Please try again.");
        }
        return;
      }

      const user_uid = loginObject.result.user_uid;
      const user_email = loginObject.result.user_email_id;
      const previousUserUid = String((await AsyncStorage.getItem("user_uid")) || "").trim();

      // Store user_uid and user_email_id in AsyncStorage
      await AsyncStorage.setItem("user_uid", user_uid);
      await AsyncStorage.setItem("user_email_id", user_email);

      console.log("LoginScreen - user_uid", user_uid);

      // Handle case where no use_uid is returned
      if (!user_uid) {
        console.log("LoginScreen - No user data returned, redirecting to sign up");

        // Clear all user-related data from AsyncStorage
        await clearSessionAsyncStorage();
        await clearUserProfileCacheStorage();
        console.log("LoginScreen - Cleared AsyncStorage for no user_uid case");

        Alert.alert("Account Not Found", "This email is not registered. Please sign up to create an account.", [
          {
            text: "Cancel",
            style: "cancel",
            onPress: () => {
              setShowSpinner(false);
            },
          },
          {
            text: "Sign Up",
            onPress: () => {
              setShowSpinner(false);
              navigation.navigate("SignUp", {
                ...(route.params?.profile_uid ? { profile_uid: route.params.profile_uid } : {}),
                ...(route.params?.referralProfileUid ? { referralProfileUid: route.params.referralProfileUid } : {}),
                ...(route.params?.returnToScanLanding ? { returnToScanLanding: true } : {}),
                ...(route.params?.returnToNewConnection ? { returnToNewConnection: true } : {}),
              });
            },
          },
        ]);
        return;
      }

      // Profile and Ably business channels load in ProfileScreen (single GET /userprofileinfo by user_uid).
      // Clear stale profile keys from any previous session so we never fetch the wrong profile_uid.
      // Preserve QR pending connection draft + referral across the purge (same as OAuth paths).
      const ephemeral = await captureEphemeralSignupKeys();
      await clearSessionAsyncStorageOnLogin({
        userUid: user_uid,
        previousUserUid,
        preserveKeys: ["user_uid", "user_email_id"],
      });

      // Login purge drops referral_uid — restore QR/scan referrer for incomplete-profile signup.
      const knownReferralUid = String(route.params?.referralProfileUid || ephemeral.referralUid || "").trim();
      await restoreEphemeralSignupKeys(ephemeral, knownReferralUid || null);
      if (knownReferralUid) {
        await AsyncStorage.setItem("referral_uid", knownReferralUid);
      }

      const circleAuth = await fetchCircleAuthLogin(email, hashedPassword, fetch);
      if (circleAuth?.pendingDeletion) {
        await clearSessionAsyncStorage();
        await clearUserProfileCacheStorage();
        setShowSpinner(false);
        goToReactivate(circleAuth.data || {});
        return;
      }
      if (!isCircleAuthOk(circleAuth)) {
        setShowSpinner(false);
        Alert.alert("Error", circleAuthFailureMessage(circleAuth?.data));
        return;
      }

      // They entered a password (temp or permanent) — clear the one-time force-logout flag.
      await clearUserPasswordTempFlag(user_uid);
      await clearTempPasswordGracePeriod();

      const scanProfileUid = route?.params?.returnToScanLanding ? route?.params?.profile_uid : null;
      if (scanProfileUid) {
        const sessionProfileUid = await ensureSessionProfileUid(user_uid);
        if (sessionProfileUid) {
          const flushResult = await flushPendingScanConnectionAfterAuth({
            scannerIsNewSignup: false,
            relatedProfileUid: scanProfileUid,
          });
          if (flushResult.flushed) {
            navigation.navigate("Profile", {
              profile_uid: flushResult.relatedProfileUid || scanProfileUid,
              connectionSaved: true,
              ...(flushResult.circleUid ? { circleUid: flushResult.circleUid } : {}),
            });
          } else {
            // No draft yet — open Connect With Me and notify the QR owner.
            await goToNetworkForScanConnect(navigation, scanProfileUid);
          }
        } else {
          await finishSignupAfterReferral(navigation, {
            referralUid: scanProfileUid,
            routeParams: route?.params || {},
            userUid: user_uid,
            email: user_email,
          });
        }
        return;
      }

      // Guest public profile (/sl/:slug) → Login → return to that profile after auth.
      if (route.params?.returnToPublicProfile) {
        const publicUid = String(route.params?.profile_uid || "").trim();
        const publicSlug = String(route.params?.profile_personal_url || "").trim().toLowerCase();
        if (publicUid || publicSlug) {
          await ensureSessionProfileUid(user_uid);
          navigation.navigate("Profile", {
            ...(publicUid ? { profile_uid: publicUid } : {}),
            ...(publicSlug ? { profile_personal_url: publicSlug } : {}),
          });
          return;
        }
      }

      navigation.navigate("Profile");
    } catch (error) {
      console.error("Login error:", error);
      Alert.alert("Error", "Something went wrong. Please try again.");
    } finally {
      setShowSpinner(false);
    }
  };

  const onReset = async () => {
    const resetEmail = String(forgotPasswordEmail || "").trim();
    setForgotPasswordError("");
    if (!resetEmail) {
      setForgotPasswordError("Please enter an email");
      return;
    }
    setShowForgotPasswordSpinner(true);
    try {
      const response = await fetch(AUTH_FORGOT_PASSWORD_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: resetEmail }),
      });
      const data = await response.json().catch(() => ({}));
      if (data.third_party_auth || data.code === 403 || response.status === 403) {
        setForgotPasswordError(
          data.message ||
            "This account uses Google or Apple sign-in. Please sign in with Google or Apple instead.",
        );
        return;
      }
      if (response.ok && (data.code === 200 || data.code == null)) {
        setShowPassModal(true);
        return;
      }
      if (data.code === 429 || response.status === 429) {
        setForgotPasswordError(data.message || "Please wait before requesting another reset link.");
        return;
      }
      setForgotPasswordError(data.message || "Something went wrong. Please try again.");
    } catch (error) {
      console.error("Forgot password error:", error);
      setForgotPasswordError("Something went wrong. Please try again.");
    } finally {
      setShowForgotPasswordSpinner(false);
    }
  };

  return (
    <AuthScreenShell
      title='Log in'
      subtitle='Choose a login option to continue.'
      onLogoPress={() => navigation.navigate("Home")}
      scrollRef={scrollRef}
      onScroll={onScroll}
      keyboardInset={keyboardInset}
    >
      <View style={styles.socialContainer}>
        <GoogleBrandedSignInButton
          label='Sign in with Google'
          disabled={!!authBusy || showSpinner || !googleSignInReady}
          signingIn={authBusy === "google"}
          onPress={async () => {
            if (authBusy || showSpinner || !googleSignInReady) return;
            setAuthBusy("google");
            try {
              await onGoogleSignIn();
            } finally {
              setAuthBusy(null);
            }
          }}
        />
        <AppleSignIn
          mode='signIn'
          onSignIn={async (...args) => {
            if (authBusy || showSpinner) return;
            setAuthBusy("apple");
            try {
              await onAppleSignIn(...args);
            } finally {
              setAuthBusy(null);
            }
          }}
          onError={onError}
          disabled={!!authBusy || showSpinner}
          loading={authBusy === "apple"}
          webOAuthContext={route?.params || {}}
        />
      </View>

      <View style={styles.dividerContainer}>
        <View style={styles.divider} />
        <Text style={styles.dividerText}>OR</Text>
        <View style={styles.divider} />
      </View>

      <View style={styles.inputContainer}>
        <View style={styles.fieldContainer}>
          <Text style={styles.label}>Email</Text>
          <TextInput
            ref={emailInputRef}
            style={styles.input}
            placeholder='Email'
            placeholderTextColor={SL.textMuted}
            value={email}
            onChangeText={handleEmailChange}
            onFocus={(event) => onInputFocus(emailInputRef, event)}
            keyboardType='email-address'
            autoCapitalize='none'
            accessibilitylabel='Email'
          />
          {!!emailError && <Text style={styles.emailErrorText}>{emailError}</Text>}
        </View>
        <View style={styles.fieldContainer}>
          <Text style={styles.label}>Password</Text>
          <View style={styles.passwordInputContainer}>
            <TextInput
              ref={passwordInputRef}
              style={styles.input}
              placeholder='Password'
              placeholderTextColor={SL.textMuted}
              value={password}
              onChangeText={handlePasswordChange}
              onFocus={(event) => onInputFocus(passwordInputRef, event)}
              secureTextEntry={!isPasswordVisible}
              autoCapitalize='none'
              accessibilitylabel='Password'
            />
            <TouchableOpacity style={styles.passwordVisibilityToggle} onPress={() => setIsPasswordVisible(!isPasswordVisible)}>
              <Ionicons name={isPasswordVisible ? "eye-off" : "eye"} size={22} color={SL.textSecondary} />
            </TouchableOpacity>
          </View>
        </View>
        {!!passwordError && <Text style={styles.passwordErrorText}>{passwordError}</Text>}
        <TouchableOpacity
          onPress={() => {
            setForgotPasswordEmail(email);
            setForgotPasswordError("");
            setShowForgotPasswordModal(true);
          }}
          style={styles.forgotPasswordLink}
        >
          <Text style={styles.forgotPasswordText}>Forgot Password?</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity style={[styles.continueButton, isValid ? styles.continueButtonActive : styles.continueButtonDisabled]} onPress={handleContinue} disabled={showSpinner || !!authBusy}>
        {showSpinner ? (
          <ActivityIndicator color='#fff' />
        ) : (
          <Text style={[styles.continueButtonText, isValid ? styles.continueButtonTextActive : styles.continueButtonTextDisabled]}>Continue</Text>
        )}
      </TouchableOpacity>

      <View style={styles.footer}>
        <Text style={styles.footerText}>
          Don't have an account?{" "}
          <Text
            style={styles.signUpText}
            onPress={() =>
              navigation.navigate("SignUp", {
                ...(route.params?.profile_uid ? { profile_uid: route.params.profile_uid } : {}),
                ...(route.params?.referralProfileUid ? { referralProfileUid: route.params.referralProfileUid } : {}),
                ...(route.params?.returnToScanLanding ? { returnToScanLanding: true } : {}),
                ...(route.params?.returnToNewConnection ? { returnToNewConnection: true } : {}),
              })
            }
          >
            Sign Up
          </Text>
        </Text>
      </View>

      <Modal visible={showForgotPasswordModal} transparent animationType='fade'>
        <KeyboardAvoidingView behavior={Platform.OS === "web" ? undefined : "padding"} style={styles.modalAvoider}>
          <ScrollView keyboardShouldPersistTaps='handled' bounces={false} style={styles.modalScroll} contentContainerStyle={styles.modalScrollContent}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Forgot Password</Text>
              <Text style={styles.modalSubtitle}>Enter your email address and we'll send you a link to reset your password.</Text>
              <TextInput
                style={styles.modalInput}
                placeholder='Email'
                placeholderTextColor={SL.textMuted}
                value={forgotPasswordEmail}
                onChangeText={(text) => {
                  setForgotPasswordEmail(text);
                  if (forgotPasswordError) setForgotPasswordError("");
                }}
                keyboardType='email-address'
                autoCapitalize='none'
                editable={!showForgotPasswordSpinner}
                onFocus={(event) => {
                  if (Platform.OS === "web") event?.target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
                }}
              />
              {!!forgotPasswordError && <Text style={styles.forgotPasswordErrorText}>{forgotPasswordError}</Text>}
              <View style={styles.modalButtonContainer}>
                <TouchableOpacity
                  style={[styles.modalButton, styles.modalButtonCancel]}
                  onPress={() => {
                    setShowForgotPasswordModal(false);
                    setForgotPasswordEmail("");
                    setForgotPasswordError("");
                  }}
                  disabled={showForgotPasswordSpinner}
                >
                  <Text style={styles.modalButtonCancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.modalButton, styles.modalButtonSubmit]} onPress={onReset} disabled={showForgotPasswordSpinner}>
                  {showForgotPasswordSpinner ? <ActivityIndicator color='#fff' /> : <Text style={styles.modalButtonSubmitText}>Send</Text>}
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={showPassModal} transparent animationType='fade'>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Password Reset</Text>
            <Text style={styles.modalSubtitle}>If an account exists for that email, a reset link has been sent. Check your inbox and follow the link to choose a new password.</Text>
            <TouchableOpacity
              style={[styles.modalButton, styles.modalButtonSubmit]}
              onPress={() => {
                setShowPassModal(false);
                setShowForgotPasswordModal(false);
                setForgotPasswordEmail("");
                setForgotPasswordError("");
              }}
            >
              <Text style={styles.modalButtonSubmitText}>OK</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </AuthScreenShell>
  );
}

const styles = StyleSheet.create({
  inputContainer: { marginBottom: 18 },
  fieldContainer: { marginBottom: 14 },
  label: { fontSize: 14, fontWeight: "700", marginBottom: 6, color: SL.navyText },
  input: {
    backgroundColor: SL.cardBg,
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    color: SL.navyText,
  },
  passwordInputContainer: {
    position: "relative",
  },
  passwordVisibilityToggle: {
    position: "absolute",
    right: 14,
    top: 14,
    zIndex: 1,
  },
  continueButton: {
    backgroundColor: SL.orange,
    paddingVertical: 14,
    paddingHorizontal: 30,
    borderRadius: 14,
    minWidth: 120,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "stretch",
    marginBottom: 22,
  },
  continueButtonActive: {
    backgroundColor: SL.orange,
  },
  continueButtonDisabled: {
    backgroundColor: SL.textMuted,
  },
  continueButtonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
  },
  continueButtonTextActive: {
    color: "#fff",
  },
  continueButtonTextDisabled: {
    color: "rgba(255,255,255,0.7)",
  },
  dividerContainer: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 20,
  },
  divider: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: SL.cardBorder },
  dividerText: { marginHorizontal: 12, color: SL.textMuted, fontWeight: "600", fontSize: 12 },
  socialContainer: { alignItems: "center", marginBottom: 14, gap: 10 },
  footer: { alignItems: "center", marginBottom: 8 },
  footerText: { fontSize: 15, color: SL.textSecondary },
  signUpText: { color: SL.orange, fontWeight: "700" },
  forgotPasswordLink: {
    alignSelf: "flex-end",
    marginTop: -4,
    marginBottom: 6,
  },
  forgotPasswordText: {
    color: SL.orange,
    fontSize: 14,
    fontWeight: "600",
  },
  passwordErrorText: {
    color: SL.danger,
    fontSize: 14,
    marginTop: -6,
    marginBottom: 8,
  },
  emailErrorText: {
    color: SL.danger,
    fontSize: 14,
    marginTop: 4,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.5)",
  },
  modalAvoider: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
  },
  modalScroll: { flex: 1, width: "100%" },
  modalScrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  modalContent: {
    backgroundColor: SL.cardBg,
    padding: 24,
    borderRadius: 16,
    width: "85%",
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: "700",
    marginBottom: 8,
    color: SL.navyText,
    textAlign: "center",
  },
  modalSubtitle: {
    fontSize: 15,
    color: SL.textSecondary,
    textAlign: "center",
    marginBottom: 20,
    lineHeight: 21,
  },
  modalInput: {
    backgroundColor: SL.pageBg,
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    fontSize: 16,
    borderWidth: 1,
    borderColor: SL.cardBorder,
    color: SL.navyText,
  },
  forgotPasswordErrorText: {
    color: SL.danger,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 16,
    textAlign: "center",
  },
  modalButtonContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10,
  },
  modalButton: {
    flex: 1,
    padding: 14,
    borderRadius: 12,
    alignItems: "center",
  },
  modalButtonCancel: {
    backgroundColor: SL.blueSoft,
  },
  modalButtonCancelText: {
    color: SL.navyText,
    fontSize: 16,
    fontWeight: "700",
  },
  modalButtonSubmit: {
    backgroundColor: SL.orange,
  },
  modalButtonSubmitText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
  },
});
