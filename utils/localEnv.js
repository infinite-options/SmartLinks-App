import { EXPO_PUBLIC_ENCRYPTION_KEY, EXPO_PUBLIC_POSTMAN_SECRET } from "@env";

function firstNonEmpty(...values) {
  for (const value of values) {
    const trimmed = String(value ?? "").trim();
    if (trimmed) return trimmed;
  }
  return "";
}

/** Prefer the local `.env` value (`@env`), then a shell or CI variable. */
function fromLocalEnv(fileValue, name) {
  const fromProcess = typeof process !== "undefined" ? process.env[name] : "";
  return firstNonEmpty(fileValue, fromProcess);
}

export function resolveEncryptionKey() {
  return fromLocalEnv(EXPO_PUBLIC_ENCRYPTION_KEY, "EXPO_PUBLIC_ENCRYPTION_KEY");
}

export function resolvePostmanSecret() {
  return fromLocalEnv(EXPO_PUBLIC_POSTMAN_SECRET, "EXPO_PUBLIC_POSTMAN_SECRET");
}
