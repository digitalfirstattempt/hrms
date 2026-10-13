/** Date display helpers. Times are stored in UTC and shown in India time (root `CLAUDE.md` → Time). */

const ZONE = "Asia/Kolkata";

const DATE_TIME = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: ZONE });
const BUSINESS_DAY = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const DATE_TIME_YEAR = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: ZONE });
/** `en-CA` formats a date as `YYYY-MM-DD`. */
const ISO_DAY = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: ZONE });

/** An ISO instant as "9 Oct, 5:30 pm" in India time. */
export function formatDateTime(value: string) {
  return DATE_TIME.format(new Date(value));
}

/** An ISO instant as "9 Oct 2026, 12:30 pm" in India time: the same as `formatDateTime`, with the year. */
export function formatDateTimeWithYear(value: string) {
  return DATE_TIME_YEAR.format(new Date(value));
}

/**
 * A `YYYY-MM-DD` business date with its weekday, "Fri, 9 Oct, 2026" (ICU's en-IN pattern has a comma
 * before the year). It has no time, so it is read as UTC. The short form without the weekday is
 * `formatBusinessDate`; see `docs/design-system.md` → Dates.
 */
export function formatBusinessDay(value: string) {
  return BUSINESS_DAY.format(new Date(`${value}T00:00:00Z`));
}

/** Today in India as `YYYY-MM-DD`, the same day the API stamps on new daily records. */
export function todayInIndia() {
  return ISO_DAY.format(new Date());
}
