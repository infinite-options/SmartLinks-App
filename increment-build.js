#!/usr/bin/env node

/**
 * Stamp last_change in version.json before each build/compile.
 * Store version / build_number are updated manually for App Store / Play releases.
 */

const fs = require("fs");
const path = require("path");

const versionFile = path.join(__dirname, "version.json");

function formatLastChangeDate(date = new Date()) {
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const yyyy = date.getFullYear();
  return `${mm}-${dd}-${yyyy}`;
}

try {
  const versionData = JSON.parse(fs.readFileSync(versionFile, "utf8"));

  versionData.last_change = formatLastChangeDate();
  delete versionData.major;
  delete versionData.build;

  fs.writeFileSync(versionFile, JSON.stringify(versionData, null, 2) + "\n", "utf8");

  console.log(
    `version.json last_change: ${versionData.last_change} (PM ${versionData.pm_version}, version ${versionData.version}, build ${versionData.build_number})`,
  );
} catch (error) {
  console.error("Error updating version.json:", error);
  process.exit(1);
}
