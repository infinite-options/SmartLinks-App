// Installs a global fetch wrapper that gives requests to API_BASE_URL an ec2 → production
// fallback (stage "auto"). Requests to any other host pass through untouched.
//
// A base is treated as "down" only when:
//   - the connection fails (fetch throws: refused, DNS, offline), or
//   - the server answers 502/503/504, or
//   - the request times out (GET/HEAD only — a timed-out write may have been applied).
// Any other response (including 4xx and 500) is returned as-is and never retried.

import { API_BASE_URL, API_BASE_URL_CHAIN } from "../apiConfig";

const TIMEOUT_MS = 8000;
const DOWN_STATUSES = new Set([502, 503, 504]);
const PREFERRED_TTL_MS = 60000;

const nativeFetch = global.fetch.bind(global);

let preferredIndex = 0;
let preferredUntil = 0;

function requestUrl(input) {
  if (typeof input === "string") return input;
  if (input && typeof input.url === "string") return input.url;
  return String(input?.href ?? "");
}

function requestMethod(input, init) {
  return String(init?.method || input?.method || "GET").toUpperCase();
}

function withTimeout(input, init) {
  if (init?.signal || input?.signal) return { input, init, cancel: () => {}, timedOut: () => false };
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  return { input, init: { ...init, signal: controller.signal }, cancel: () => clearTimeout(timer), timedOut: () => timedOut };
}

async function apiFetch(input, init) {
  const url = requestUrl(input);
  if (API_BASE_URL_CHAIN.length < 2 || !url.startsWith(API_BASE_URL)) return nativeFetch(input, init);

  const path = url.slice(API_BASE_URL.length);
  const safeToRetryTimeout = ["GET", "HEAD"].includes(requestMethod(input, init));
  const start = Date.now() < preferredUntil ? preferredIndex : 0;
  const order = [...API_BASE_URL_CHAIN.keys()].sort((a, b) => ((a - start + 99) % 99) - ((b - start + 99) % 99));

  let lastError;
  for (let n = 0; n < order.length; n++) {
    const i = order[n];
    const isLast = n === order.length - 1;
    const attempt = withTimeout(input, init);
    try {
      const response = await nativeFetch(`${API_BASE_URL_CHAIN[i]}${path}`, attempt.init);
      attempt.cancel();
      if (DOWN_STATUSES.has(response.status) && !isLast) {
        lastError = new Error(`${API_BASE_URL_CHAIN[i]} returned ${response.status}`);
        continue;
      }
      if (i !== 0) {
        preferredIndex = i;
        preferredUntil = Date.now() + PREFERRED_TTL_MS;
      } else {
        preferredUntil = 0;
      }
      return response;
    } catch (err) {
      attempt.cancel();
      if (err?.name === "AbortError" && !attempt.timedOut()) throw err; // caller aborted
      if (attempt.timedOut() && !safeToRetryTimeout) throw err;
      lastError = err;
    }
  }
  const error = new Error("Unable to reach SmartLinks 360 servers. Please try again later.");
  error.cause = lastError;
  throw error;
}

if (!global.__ecApiFetchInstalled) {
  global.fetch = apiFetch;
  global.__ecApiFetchInstalled = true;
}

export default apiFetch;
