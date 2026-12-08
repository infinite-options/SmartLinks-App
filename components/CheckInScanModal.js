/**
 * Guest: scan the check-in QR the host put up at the venue. Reads the QR, then checks you in
 * (POST /api/v1/events/<uid>/here with the code). Phone cameras open the same link, which lands on the
 * Event page and checks you in there.
 */
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { checkInHere, parseCheckInQr } from "../utils/feedEvents";

let CameraView = null;
let Camera = null;
try {
  ({ CameraView, Camera } = require("expo-camera"));
} catch {
  CameraView = null;
}

const GREEN = "#2E7D32";
const RED = "#C62828";

export default function CheckInScanModal({ visible, event, onClose, onCheckedIn }) {
  const [permission, setPermission] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { ok, text }
  const last = useRef({ data: "", at: 0 });

  useEffect(() => {
    if (!visible || !Camera) return;
    setResult(null);
    let cancelled = false;
    (async () => {
      try {
        const { status } = await Camera.requestCameraPermissionsAsync();
        if (!cancelled) setPermission(status === "granted");
      } catch {
        if (!cancelled) setPermission(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible]);

  const onScanned = async ({ data }) => {
    const now = Date.now();
    if (busy || result?.ok || (data === last.current.data && now - last.current.at < 2500)) return;
    last.current = { data, at: now };
    const parsed = parseCheckInQr(data);
    if (!parsed) {
      setResult({ ok: false, text: "That isn't a SmartLinks360 check-in QR. Look for the host's QR at the entrance." });
      return;
    }
    if (parsed.event_uid !== event.event_uid) {
      setResult({ ok: false, text: "This QR is for a different event." });
      return;
    }
    setBusy(true);
    const res = await checkInHere(event.event_uid, { code: parsed.code });
    setBusy(false);
    setResult({ ok: res.ok, text: res.message });
    if (res.ok) {
      onCheckedIn?.(res.summary);
      setTimeout(onClose, 1500);
    }
  };

  return (
    <Modal visible={visible} animationType='slide' onRequestClose={onClose} presentationStyle='fullScreen'>
      <SafeAreaView style={styles.screen} edges={["top", "bottom", "left", "right"]}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }} accessibilityLabel='Close'>
            <Ionicons name='close' size={26} color='#fff' />
          </TouchableOpacity>
          <Text style={styles.title}>Scan the check-in QR</Text>
        </View>
        <View style={styles.body}>
          {!CameraView ? (
            <Text style={styles.note}>The camera isn't available here.</Text>
          ) : permission === null ? (
            <ActivityIndicator color='#fff' />
          ) : permission === false ? (
            <Text style={styles.note}>{Platform.OS === "web" ? "Allow camera access for this site in your browser." : "Allow camera access for SmartLinks360 in Settings."}</Text>
          ) : (
            <View style={styles.cameraBox}>
              <CameraView style={StyleSheet.absoluteFillObject} facing='back' barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={onScanned} />
              <View style={styles.frame} pointerEvents='none' />
              {busy && <ActivityIndicator color='#fff' size='large' style={styles.busy} />}
            </View>
          )}
          {result ? (
            <View style={[styles.result, { backgroundColor: result.ok ? GREEN : RED }]}>
              <Ionicons name={result.ok ? "checkmark-circle" : "close-circle"} size={24} color='#fff' />
              <Text style={styles.resultText}>{result.text}</Text>
            </View>
          ) : (
            <Text style={styles.note}>Point your camera at the QR code the host put up at the venue.</Text>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#111" },
  header: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16 },
  title: { color: "#fff", fontSize: 18, fontWeight: "800" },
  body: { flex: 1, alignItems: "center", paddingHorizontal: 16, gap: 16 },
  cameraBox: { width: "100%", maxWidth: 520, aspectRatio: 1, borderRadius: 16, overflow: "hidden", backgroundColor: "#000", alignItems: "center", justifyContent: "center" },
  frame: { width: "62%", aspectRatio: 1, borderWidth: 3, borderColor: "#fff", borderRadius: 18 },
  busy: { position: "absolute" },
  note: { color: "#ccc", textAlign: "center", fontSize: 14 },
  result: { flexDirection: "row", alignItems: "center", gap: 10, padding: 14, borderRadius: 12, width: "100%", maxWidth: 520 },
  resultText: { color: "#fff", fontWeight: "700", fontSize: 15, flex: 1 },
});
