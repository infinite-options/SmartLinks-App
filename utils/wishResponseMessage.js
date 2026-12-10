/**
 * Display text for a seeking/wish response note.
 * Returns the real message the helper wrote, or "" when empty / auto-stub
 * (callers should show "No message" for empty).
 *
 * Older Message / I can help → Chat flows stored stubs like
 * "I can help with: Title" instead of a written note.
 */
export function wishResponseDisplayMessage(note) {
  const text = String(note || "").trim();
  if (!text) return "";

  // Auto stubs from earlier Chat-first response recording — not a real message.
  if (/^(I can help with:|Message about:)\s+\S/i.test(text)) return "";
  if (/^Hi!\s+I can help with\s+"/i.test(text) && text.length < 160) return "";
  if (/^Hi!\s+About\s+"/i.test(text) && text.length < 160) return "";
  if (/^I can do this for you!?$/i.test(text)) return "";

  return text;
}
