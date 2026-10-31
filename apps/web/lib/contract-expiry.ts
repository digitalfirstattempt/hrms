/**
 * "Contract ends in 6 days" (T-773, D-113): the words for a contract ending `days` India days from
 * today. The API sends the number only while the alert applies (0 to 7 days, a client that is not
 * closed or archived), so the chip and the dashboard alert show exactly when it is set.
 */
export function contractEndsLabel(days: number) {
  if (days === 0) return "Contract ends today";
  return days === 1 ? "Contract ends tomorrow" : `Contract ends in ${days} days`;
}
