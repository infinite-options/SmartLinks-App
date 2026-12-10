/**
 * Saved events, kept on this device per profile. The Feed saves API (feed.py) only stores Offering and
 * Seeking posts, so events are saved here until the server supports them.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

const keyFor = (profileUid) => `saved_events_${profileUid || "guest"}`;

async function currentProfileUid() {
  return ((await AsyncStorage.getItem("profile_uid")) || "").trim();
}

export async function getSavedEventUids() {
  try {
    const raw = await AsyncStorage.getItem(keyFor(await currentProfileUid()));
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
}

export async function isEventSaved(eventUid) {
  if (!eventUid) return false;
  return (await getSavedEventUids()).includes(String(eventUid));
}

export async function setEventSaved(eventUid, saved) {
  const uid = String(eventUid || "").trim();
  if (!uid) return false;
  const list = await getSavedEventUids();
  const next = saved ? Array.from(new Set([uid, ...list])) : list.filter((u) => u !== uid);
  await AsyncStorage.setItem(keyFor(await currentProfileUid()), JSON.stringify(next));
  return saved;
}
