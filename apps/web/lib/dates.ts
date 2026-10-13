/** Date display helpers. Times are shown in Asia/Kolkata; business dates (`YYYY-MM-DD`) have no time zone. */

const TIME_ZONE = "Asia/Kolkata";

const BUSINESS_DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const DAY = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: TIME_ZONE });
const TIME = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE });
const DAY_KEY = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: TIME_ZONE });
const DAY_AND_TIME = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE });

/** `YYYY-MM-DD` business date as "9 Oct 2026". It has no time, so it is read as UTC. */
export function formatBusinessDate(value: string | null) {
  return value ? BUSINESS_DATE.format(new Date(`${value}T00:00:00Z`)) : "—";
}

/** Today's business date in Asia/Kolkata, `YYYY-MM-DD`. */
export function todayInKolkata() {
  return DAY_KEY.format(new Date());
}

/** The Asia/Kolkata day of an instant, `YYYY-MM-DD`, for grouping. */
export function kolkataDay(iso: string) {
  return DAY_KEY.format(new Date(iso));
}

/** An instant's day as "Fri, 9 Oct 2026". */
export function formatDay(iso: string) {
  return DAY.format(new Date(iso));
}

/** An instant's time as "10:00 am". */
export function formatTime(iso: string) {
  return TIME.format(new Date(iso));
}

/** An instant as "9 Oct, 10:00 am". */
export function formatDayAndTime(iso: string) {
  return DAY_AND_TIME.format(new Date(iso));
}

/** A `datetime-local` input value (Asia/Kolkata wall time) as an ISO instant with the +05:30 offset. */
export function kolkataLocalToIso(local: string) {
  return new Date(`${local}:00+05:30`).toISOString();
}

/** An ISO instant as a `datetime-local` input value in Asia/Kolkata wall time (`YYYY-MM-DDTHH:mm`). */
export function isoToKolkataLocal(iso: string) {
  const shifted = new Date(new Date(iso).getTime() + 330 * 60 * 1000);
  return shifted.toISOString().slice(0, 16);
}

/** `YYYY-MM` as its first and last day, for a list's `from` / `to`; anything else is `null`. */
export function monthRange(month: string): { from: string; to: string } | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) return null;
  const lastDay = new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, "0")}` };
}
