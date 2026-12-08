import React, { useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  SafeAreaView,
  ActivityIndicator,
  ScrollView,
  Modal,
  Platform,
} from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import { useNavigation, useRoute } from "@react-navigation/native";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import { AUTH_RESET_PASSWORD_ENDPOINT } from "../apiConfig";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";

export default function ResetPasswordScreen() {
  const navigation = useNavigation();
  const route = useRoute();
  const token = useMemo(() => String(route.params?.token || "").trim(), [route.params?.token]);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [showErrorModal, setShowErrorModal] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const isFormValid = () => newPassword.length >= 6 && newPassword === confirmPassword && confirmPassword.length > 0;

  const showError = (message) => {
    setErrorMessage(message);
    setShowErrorModal(true);
  };

  const validateInputs = () => {
    if (!token) {
      showError("This reset link is missing or invalid. Request a new one from the login screen.");
      return false;
    }
    if (!newPassword || !confirmPassword) {
      showError("All fields are required");
      return false;
    }
    if (newPassword !== confirmPassword) {
      showError("New password and confirm password do not match");
      return false;
    }
    if (newPassword.length < 6) {
      showError("Password should be at least 6 characters long");
      return false;
    }
    return true;
  };

  const handleResetPassword = async () => {
    if (!validateInputs()) return;

    setIsLoading(true);
    try {
      const response = await fetch(AUTH_RESET_PASSWORD_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password: newPassword }),
      });
      const data = await response.json().catch(() => ({}));
      const ok =
        response.ok &&
        (data.code === 200 ||
          (typeof data.message === "string" && data.message.toLowerCase().includes("updated successfully")));

      if (ok) {
        setShowSuccessModal(true);
        return;
      }

      showError(data.message || "Failed to reset password. Please request a new link and try again.");
    } catch (error) {
      console.error("Reset password error:", error);
      showError("Something went wrong. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <SmartLinksBrandHeader screen='profile' pageTitle='Reset Password' onBackPress={() => navigation.navigate("Login")} />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.formContainer}>
          {!token ? (
            <Text style={styles.subtitle}>This reset link is missing or invalid. Go back to Login and request a new password reset email.</Text>
          ) : (
            <Text style={styles.subtitle}>Choose a new password for your account</Text>
          )}

          <View style={styles.inputContainer}>
            <MaterialIcons name='lock' size={20} color='#666' style={styles.inputIcon} />
            <TextInput
              style={styles.input}
              placeholder='New Password'
              placeholderTextColor='#999'
              secureTextEntry={!showNewPassword}
              value={newPassword}
              onChangeText={setNewPassword}
              editable={!!token && !isLoading}
            />
            <TouchableOpacity onPress={() => setShowNewPassword(!showNewPassword)} style={styles.eyeIcon}>
              <MaterialIcons name={showNewPassword ? "visibility-off" : "visibility"} size={20} color='#666' />
            </TouchableOpacity>
          </View>

          <View style={styles.inputContainer}>
            <MaterialIcons name='lock' size={20} color='#666' style={styles.inputIcon} />
            <TextInput
              style={styles.input}
              placeholder='Confirm New Password'
              placeholderTextColor='#999'
              secureTextEntry={!showConfirmPassword}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              editable={!!token && !isLoading}
            />
            <TouchableOpacity onPress={() => setShowConfirmPassword(!showConfirmPassword)} style={styles.eyeIcon}>
              <MaterialIcons name={showConfirmPassword ? "visibility-off" : "visibility"} size={20} color='#666' />
            </TouchableOpacity>
          </View>

          <View style={styles.requirementsContainer}>
            <Text style={styles.requirementsTitle}>Password Requirements:</Text>
            <View style={styles.requirementItem}>
              <MaterialIcons name={newPassword.length >= 6 ? "check-circle" : "cancel"} size={16} color={newPassword.length >= 6 ? "#4CAF50" : "#ccc"} />
              <Text style={styles.requirementText}>At least 6 characters</Text>
            </View>
            <View style={styles.requirementItem}>
              <MaterialIcons
                name={newPassword === confirmPassword && newPassword.length > 0 ? "check-circle" : "cancel"}
                size={16}
                color={newPassword === confirmPassword && newPassword.length > 0 ? "#4CAF50" : "#ccc"}
              />
              <Text style={styles.requirementText}>Passwords match</Text>
            </View>
          </View>

          <TouchableOpacity
            style={[styles.submitButton, (!token || !isFormValid() || isLoading) && styles.submitButtonDisabled]}
            onPress={handleResetPassword}
            disabled={!token || !isFormValid() || isLoading}
          >
            {isLoading ? <ActivityIndicator size='small' color='#fff' /> : <Text style={styles.submitButtonText}>Reset Password</Text>}
          </TouchableOpacity>
        </View>
      </ScrollView>

      <Modal visible={showSuccessModal} transparent animationType='fade'>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Password Reset</Text>
            <Text style={styles.modalSubtitle}>Your password was updated. You can log in with your new password.</Text>
            <TouchableOpacity
              style={[styles.modalButton, styles.modalButtonSubmit]}
              onPress={() => {
                setShowSuccessModal(false);
                navigation.navigate("Login");
              }}
            >
              <Text style={styles.modalButtonSubmitText}>Go to Login</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={showErrorModal} transparent animationType='fade'>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Error</Text>
            <Text style={styles.modalSubtitle}>{errorMessage}</Text>
            <TouchableOpacity
              style={[styles.modalButton, styles.modalButtonSubmit]}
              onPress={() => {
                setShowErrorModal(false);
                setErrorMessage("");
              }}
            >
              <Text style={styles.modalButtonSubmitText}>OK</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8f8f8" },
  scrollContent: { flexGrow: 1, padding: 20 },
  formContainer: {
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 20,
    boxShadow: "0px 2px 3px 0px rgba(0, 0, 0, 0.1)",
    ...(Platform.OS !== "web" && { elevation: 3 }),
  },
  subtitle: {
    fontSize: 16,
    color: "#666",
    marginBottom: 25,
    textAlign: "center",
  },
  inputContainer: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#ddd",
    borderRadius: 8,
    marginBottom: 15,
    paddingHorizontal: 10,
    backgroundColor: "#f9f9f9",
  },
  inputIcon: { marginRight: 10 },
  input: { flex: 1, height: 50, color: "#333" },
  eyeIcon: { padding: 10 },
  requirementsContainer: {
    marginVertical: 15,
    padding: 15,
    backgroundColor: "#f5f5f5",
    borderRadius: 8,
  },
  requirementsTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#333",
    marginBottom: 10,
  },
  requirementItem: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 5,
  },
  requirementText: {
    marginLeft: 8,
    fontSize: 14,
    color: "#666",
  },
  submitButton: {
    backgroundColor: "#AF52DE",
    paddingVertical: 15,
    borderRadius: 8,
    alignItems: "center",
    marginTop: 10,
  },
  submitButtonDisabled: {
    backgroundColor: "#ccc",
  },
  submitButtonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalContent: {
    backgroundColor: "#fff",
    borderRadius: 12,
    padding: 24,
    width: "100%",
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#333",
    marginBottom: 8,
    textAlign: "center",
  },
  modalSubtitle: {
    fontSize: 15,
    color: "#666",
    marginBottom: 20,
    textAlign: "center",
  },
  modalButton: {
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center",
  },
  modalButtonSubmit: {
    backgroundColor: "#AF52DE",
  },
  modalButtonSubmitText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
  },
});
