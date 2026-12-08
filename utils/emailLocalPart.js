/** Identity fallback when name is missing: local-part + "@" (e.g. directorcruzz@). */
export function emailLocalPartLabel(email) {
  const raw = String(email || "").trim();
  if (!raw || !raw.includes("@")) return "";
  const local = raw.slice(0, raw.indexOf("@")).trim();
  return local ? `${local}@` : "";
}
