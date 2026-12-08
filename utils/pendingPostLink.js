/**
 * A shared post link opened before signing in: remember it, and open that post once the person
 * has signed in or finished signing up.
 *
 * Kept in memory, and on the web also in sessionStorage. Login and signup clear AsyncStorage
 * (localStorage on the web), and Google sign-in on the web reloads the page; sessionStorage
 * survives both, and it's per tab, so it never leaks into another visit.
 */
import { Platform } from "react-native";

const KEY = "ec_pending_post_link";
let memory = null;

function session() {
  try {
    return Platform.OS === "web" && typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/** PostLinkScreen, signed out: remember { kind, uid, ref }. */
export function rememberPostLink(kind, uid, ref) {
  if (!kind || !uid) return;
  memory = { kind, uid, ...(ref ? { ref } : {}) };
  console.log("PostLink: remembered for after sign-in", memory);
  try {
    session()?.setItem(KEY, JSON.stringify(memory));
  } catch {
    // private mode etc.: the in-memory copy still works within this page
  }
}

/** After sign-in: the remembered link (once), or null. */
export function takePostLink() {
  let value = memory;
  try {
    const raw = session()?.getItem(KEY);
    if (raw) value = JSON.parse(raw);
    session()?.removeItem(KEY);
  } catch {
    // ignore
  }
  memory = null;
  return value && value.kind && value.uid ? value : null;
}
