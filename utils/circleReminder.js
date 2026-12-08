/**
 * Circle connection "Remind me to follow up" payload for `circle_reminder` (JSON).
 *
 * Shape stored / sent:
 * {
 *   enabled: boolean,
 *   updated_at: ISO-8601 string
 * }
 */

export function buildCircleReminder(remindFollowUp) {
  return {
    enabled: Boolean(remindFollowUp),
    updated_at: new Date().toISOString(),
  };
}

/** Normalize API / DB value (object or JSON string) → enabled boolean. */
export function parseCircleReminderEnabled(circleReminder) {
  if (circleReminder == null || circleReminder === "") return false;
  let value = circleReminder;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch (_) {
      return value === "true" || value === "1";
    }
  }
  if (typeof value !== "object") return Boolean(value);
  return Boolean(value.enabled ?? value.remind ?? value.remind_follow_up);
}
