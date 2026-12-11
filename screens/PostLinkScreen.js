/**
 * Opens a shared Feed post: smartlinks360.com/post/<offering|seeking>/<uid>?ref=<referrer profile uid>
 *
 * Logged in: goes straight to the post's detail screen (with the Feed underneath for Back).
 * Not logged in: shows the post with Join / Log in, and remembers the referrer as "referral_uid"
 * (the same key the QR scan flow uses), so a new account is connected through the person who
 * shared it. That's what puts them on the connection path for the Offering's bounty.
 * It also remembers the post (utils/pendingPostLink), and App.js opens it after Log in / Join.
 * Data: GET /api/v1/feed/post/<kind>/<uid> (public, only posts visible to everyone).
 */
import React, { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import SmartLinksBrandHeader from "../components/SmartLinksBrandHeader";
import { useDarkMode } from "../contexts/DarkModeContext";
import { fetchMiddleware as fetch } from "../utils/httpMiddleware";
import { FEED_POST_ENDPOINT, offeringDetailParams, wishDetailParams } from "../utils/feedPost";
import { descriptionSnippet, formatAgo, formatPrice } from "../utils/feedFormat";
import { rememberPostLink } from "../utils/pendingPostLink";

const PURPLE = "#9C45F7";

export default function PostLinkScreen({ route, navigation }) {
  const { darkMode } = useDarkMode();
  const kind = String(route.params?.kind || "").toLowerCase();
  const uid = String(route.params?.uid || "").trim();
  const ref = String(route.params?.ref || "").trim();
  const [post, setPost] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!["offering", "seeking"].includes(kind) || !uid) throw new Error("This link isn't complete.");
        const res = await fetch(`${FEED_POST_ENDPOINT}/${kind}/${encodeURIComponent(uid)}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.item) throw new Error(data?.message || "This post isn't available.");
        if (cancelled) return;

        // Signed in? Right after logging in the profile id can arrive a moment after the account id,
        // so give it a few seconds before treating the visitor as signed out.
        let me = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
        const account = ((await AsyncStorage.getItem("user_uid")) || "").trim();
        for (let i = 0; !me && account && i < 20; i++) {
          await new Promise((r) => setTimeout(r, 250));
          me = ((await AsyncStorage.getItem("profile_uid")) || "").trim();
        }
        if (cancelled) return;
        if (me) {
          const detail = kind === "offering" ? ["OfferingDetail", offeringDetailParams(data.item)] : ["WishDetail", wishDetailParams(data.item)];
          navigation.reset({ index: 1, routes: [{ name: "Feed" }, { name: detail[0], params: detail[1] }] });
          return;
        }
        if (ref && ref !== data.item.profile_uid) await AsyncStorage.setItem("referral_uid", ref);
        rememberPostLink(kind, uid, ref); // after Log in / Join, App.js opens this post

        setPost(data.item);
      } catch (e) {
        if (!cancelled) setError(e instanceof TypeError ? "Couldn't reach SmartLinks360. Please try again." : e.message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kind, uid, ref, navigation]);

  const name = post ? [post.first_name, post.last_name].filter(Boolean).join(" ") || "A SmartLinks360 member" : "";
  const snippet = post ? descriptionSnippet(post.title, post.description) : "";
  const price = post ? formatPrice(post.cost) : "";
  const authParams = ref ? { referralProfileUid: ref } : {};

  return (
    <View style={[styles.container, darkMode && styles.containerDark]}>
      <SmartLinksBrandHeader screen='feed' pageTitle='Post Link' />
      <View style={styles.body}>
        {!post && !error && <ActivityIndicator color={PURPLE} style={{ marginTop: 40 }} />}

        {!!error && (
          <View style={styles.center}>
            <Ionicons name='alert-circle-outline' size={40} color='#bbb' />
            <Text style={[styles.message, darkMode && styles.textDark]}>{error}</Text>
            <TouchableOpacity style={styles.primary} onPress={() => navigation.reset({ index: 0, routes: [{ name: "Home" }] })}>
              <Text style={styles.primaryText}>Go to SmartLinks360</Text>
            </TouchableOpacity>
          </View>
        )}

        {!!post && (
          <>
            <View style={[styles.card, darkMode && styles.cardDark]}>
              <Text style={styles.kind}>{post.kind === "offering" ? "OFFERING" : "SEEKING"}</Text>
              <Text style={[styles.title, darkMode && styles.textDark]}>{post.title || "Untitled"}</Text>
              {!!snippet && <Text style={[styles.description, darkMode && styles.descriptionDark]}>{snippet}</Text>}
              {!!price && <Text style={[styles.price, darkMode && styles.textDark]}>{post.kind === "seeking" ? `Budget ${price}` : price}</Text>}
              <Text style={styles.meta}>
                {name}
                {post.city ? ` · ${[post.city, post.state].filter(Boolean).join(", ")}` : ""}
                {formatAgo(post.age_seconds) ? ` · ${formatAgo(post.age_seconds)}` : ""}
              </Text>
            </View>
            <Text style={[styles.message, darkMode && styles.textDark]}>
              {post.kind === "offering" ? "Join SmartLinks360 to ask about it or buy it." : "Join SmartLinks360 to respond or refer someone."}
            </Text>
            <TouchableOpacity style={styles.primary} onPress={() => navigation.navigate("SignUp", authParams)}>
              <Text style={styles.primaryText}>Join SmartLinks360</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondary} onPress={() => navigation.navigate("Login", authParams)}>
              <Text style={styles.secondaryText}>I already have an account</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f5f5f7" },
  containerDark: { backgroundColor: "#121212" },
  body: { width: "100%", maxWidth: 560, alignSelf: "center", padding: 16 },
  center: { alignItems: "center", marginTop: 40, gap: 12 },
  card: { backgroundColor: "#fff", borderRadius: 12, padding: 16, borderWidth: 1, borderColor: "#eee", gap: 6 },
  cardDark: { backgroundColor: "#1e1e1e", borderColor: "#333" },
  kind: { fontSize: 11, fontWeight: "700", color: PURPLE, letterSpacing: 0.5 },
  title: { fontSize: 20, fontWeight: "700", color: "#111" },
  description: { fontSize: 14, color: "#555", lineHeight: 20 },
  descriptionDark: { color: "#bbb" },
  price: { fontSize: 15, fontWeight: "700", color: "#222" },
  meta: { fontSize: 12, color: "#777" },
  message: { textAlign: "center", color: "#444", marginVertical: 16 },
  textDark: { color: "#fff" },
  primary: { backgroundColor: PURPLE, borderRadius: 24, paddingVertical: 12, paddingHorizontal: 24, alignItems: "center" },
  primaryText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  secondary: { paddingVertical: 12, alignItems: "center" },
  secondaryText: { color: PURPLE, fontWeight: "600" },
});
