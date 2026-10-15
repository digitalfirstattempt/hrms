/**
 * The one date module. Instants are stored in UTC and shown in India time (root `CLAUDE.md` → Time).
 * Business dates (`YYYY-MM-DD`) have no time zone. Which style to use where: `docs/design-system.md` → Dates and money.
 */

const ZONE = "Asia/Kolkata";

const DATE_TIME = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: ZONE });
const DATE_TIME_YEAR = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: ZONE });
const BUSINESS_DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const BUSINESS_DAY = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const DAY = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: ZONE });
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_LABEL = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: ZONE });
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
 * `YYYY-MM-DD` business date as "9 Oct 2026", or "—" for no date. It has no time, so it is read as
 * UTC. With the weekday ("Fri, 9 Oct, 2026") it is `formatBusinessDay`; see `docs/design-system.md` → Dates and money.
 */
export function formatBusinessDate(value: string | null) {
  return value ? BUSINESS_DATE.format(new Date(`${value}T00:00:00Z`)) : "—";
}

/**
 * A `YYYY-MM-DD` business date with its weekday, "Fri, 9 Oct, 2026" (ICU's en-IN pattern has a comma
 * before the year). It has no time, so it is read as UTC. The short form without the weekday is
 * `formatBusinessDate`; see `docs/design-system.md` → Dates and money.
 */
export function formatBusinessDay(value: string) {
  return BUSINESS_DAY.format(new Date(`${value}T00:00:00Z`));
}

/** An instant's India day with its weekday, "Fri, 9 Oct, 2026" (ICU's en-IN pattern has a comma before the year). */
export function formatDay(iso: string) {
  return DAY.format(new Date(iso));
}

/** An instant's time as "10:00 am" in India time. */
export function formatTime(iso: string) {
  return TIME.format(new Date(iso));
}

/** Today in India as `YYYY-MM-DD`, the same day the API stamps on new daily records. */
export function todayInIndia() {
  return ISO_DAY.format(new Date());
}

/** The current month in India, `YYYY-MM`. */
export function currentMonthInIndia() {
  return todayInIndia().slice(0, 7);
}

/** True for a `YYYY-MM` month, the shape of `?month=` and of the API's `month` query. */
export function isMonth(value: string) {
  return MONTH.test(value);
}

/** A `YYYY-MM` month as "October 2026". */
export function formatMonth(month: string) {
  return MONTH_LABEL.format(new Date(`${month}-01T00:00:00Z`));
}

/** `month` moved by `delta` months (negative goes back), as `YYYY-MM`. */
export function shiftMonth(month: string, delta: number) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}

/** The India day of an instant, `YYYY-MM-DD`, for grouping. */
export function kolkataDay(iso: string) {
  return ISO_DAY.format(new Date(iso));
}

/** A `datetime-local` input value (India wall time) as an ISO instant with the +05:30 offset. */
export function kolkataLocalToIso(local: string) {
  return new Date(`${local}:00+05:30`).toISOString();
}

/** An ISO instant as a `datetime-local` input value in India wall time (`YYYY-MM-DDTHH:mm`). */
export function isoToKolkataLocal(iso: string) {
  const shifted = new Date(new Date(iso).getTime() + 330 * 60 * 1000);
  return shifted.toISOString().slice(0, 16);
}

/** Whole days since an instant, counted in India days (0 = today). `today` is a `YYYY-MM-DD` to count to. */
export function ageInDays(createdAt: string, today = todayInIndia()) {
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${kolkataDay(createdAt)}T00:00:00Z`)) / 86_400_000;
  return Math.max(0, Math.round(days));
}

/** "Today", "1 day", "12 days". */
export function formatAge(days: number) {
  if (days === 0) return "Today";
  return days === 1 ? "1 day" : `${days} days`;
}

/** `YYYY-MM` as its first and last day, for a list's `from` / `to`; anything else is `null`. */
export function monthRange(month: string): { from: string; to: string } | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) return null;
  const lastDay = new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, "0")}` };
}
