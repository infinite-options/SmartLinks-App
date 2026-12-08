#!/usr/bin/env node
/**
 * Netlify build entrypoint (local CLI + Netlify CI).
 *
 * Why a wrapper (not `node netlify-env.js && npm run build`):
 *   Netlify CLI injects site EXPO_PUBLIC_* into the environment. Private/secret
 *   values can appear as **** placeholders. react-native-dotenv merges
 *   process.env OVER the `.env` file, so those **** values win at babel time
 *   even when local `.env` has real keys — and `netlify-env.js` exiting before
 *   `npm run build` cannot fix the child process env.
 *
 * This script loads local `.env` with override (or materializes on CI), sets
 * API stage from CONTEXT, then spawns the npm build in-process with that env.
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const dotenv = require("dotenv");

const context = String(process.env.CONTEXT || "").trim();
const stage = context === "production" ? "production" : "dev";
const envPath = path.resolve(__dirname, "..", ".env");
const npmScript = stage === "production" ? "build:prod" : "build";

function looksMasked(value) {
  const s = String(value ?? "");
  return s.length > 0 && /^\*+[A-Za-z0-9_-]*$/.test(s);
}

function stripMaskedExpoPublic(env) {
  for (const key of Object.keys(env)) {
    if (!key.startsWith("EXPO_PUBLIC_")) continue;
    // Drop Netlify private/**** placeholders and any empty values so .env can refill them.
    if (!env[key] || looksMasked(env[key])) {
      delete env[key];
    }
  }
}

/** Build env for the child: start from process.env, prefer local .env, drop ****. */
function buildChildEnv() {
  const env = { ...process.env };
  stripMaskedExpoPublic(env);

  if (fs.existsSync(envPath)) {
    const parsed = dotenv.parse(fs.readFileSync(envPath));
    for (const [key, value] of Object.entries(parsed)) {
      if (!key) continue;
      if (looksMasked(value)) {
        console.warn(`[netlify-build] Skipping masked value in .env: ${key}`);
        continue;
      }
      env[key] = value;
    }
    console.log(`[netlify-build] Loaded local ${envPath} into build env (overrides Netlify site env)`);
  } else {
    // Netlify CI — keep site EXPO_PUBLIC_* (already in env), write .env for @env.
    const lines = Object.entries(env)
      .filter(([key]) => key.startsWith("EXPO_PUBLIC_") && key !== "EXPO_PUBLIC_API_STAGE")
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`);
    lines.push(`EXPO_PUBLIC_API_STAGE=${stage}`);

    const masked = lines.filter((line) => {
      const i = line.indexOf("=");
      return i >= 0 && looksMasked(line.slice(i + 1));
    });
    if (masked.length) {
      console.error(
        `[netlify-build] Netlify site env has masked EXPO_PUBLIC_* values; cannot build.`,
      );
      console.error(
        `[netlify-build] Use a machine with a real local .env: npm run deploy:prod`,
      );
      process.exit(1);
    }

    fs.writeFileSync(envPath, `${lines.join("\n")}\n`, "utf8");
    console.log(`[netlify-build] Wrote ${envPath} for Netlify CI (${lines.length} keys)`);
  }

  env.EXPO_PUBLIC_API_STAGE = stage;

  const mapsKey = env.EXPO_PUBLIC_GOOGLE_API_KEY || "";
  console.log(
    `[netlify-build] CONTEXT=${context || "(none)"} script=${npmScript} EXPO_PUBLIC_API_STAGE=${stage}`,
  );
  console.log(
    `[netlify-build] EXPO_PUBLIC_GOOGLE_API_KEY ends with ${mapsKey ? mapsKey.slice(-6) : "(empty)"} masked=${looksMasked(mapsKey)}`,
  );
  if (!mapsKey || looksMasked(mapsKey) || !mapsKey.startsWith("AIza")) {
    console.error(
      `[netlify-build] Refusing to build: EXPO_PUBLIC_GOOGLE_API_KEY is missing or not a real Google key.`,
    );
    process.exit(1);
  }

  return env;
}

const env = buildChildEnv();
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const result = spawnSync(npm, ["run", npmScript], {
  env,
  stdio: "inherit",
  cwd: path.resolve(__dirname, ".."),
  shell: process.platform === "win32",
});

process.exit(result.status == null ? 1 : result.status);
