/**
 * The one date module. Instants are stored in UTC and shown in India time (root `CLAUDE.md` → Time).
 * Business dates (`YYYY-MM-DD`) have no time zone. Which style to use where: `docs/design-system.md` → Dates and money.
 */

import { isMonth, type VendorEarningsBucket } from "@fa/shared";

const ZONE = "Asia/Kolkata";

const DATE_TIME = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: ZONE });
const DATE_TIME_YEAR = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: ZONE });
const BUSINESS_DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const BUSINESS_DAY = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const DAY = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: ZONE });
const SHORT_MONTH = new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" });
const MONTH_LABEL = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: ZONE });
const HOUR = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: ZONE });
/** `en-CA` formats a date as `YYYY-MM-DD`. */
const ISO_DAY = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: ZONE });

/**
 * An ISO instant as "9 Oct, 5:30 pm" in India time, with the year when it is not the India year of today ("9 Oct 2025,
 * 5:30 pm"), so an old or far date is never read as this year's (T-2508).
 */
export function formatDateTime(value: string) {
  if (kolkataDay(value).slice(0, 4) !== todayInIndia().slice(0, 4)) return formatDateTimeWithYear(value);
  return DATE_TIME.format(new Date(value));
}

/** An ISO instant as "9 Oct 2026, 12:30 pm" in India time: always with the year, for a record or a log. */
export function formatDateTimeWithYear(value: string) {
  return DATE_TIME_YEAR.format(new Date(value));
}

/**
 * A payout's due day in words from the API's days left (T-2496, negative once past): "Due in 10 days", "Due today",
 * "Overdue by 3 days"; null when there is no due day, so the caller shows a dash or nothing.
 */
export function dueText(days: number | null | undefined): string | null {
  if (days === null || days === undefined) return null;
  const n = Math.abs(days);
  const unit = n === 1 ? "day" : "days";
  if (days < 0) return `Overdue by ${n} ${unit}`;
  if (days === 0) return "Due today";
  return `Due in ${n} ${unit}`;
}

/**
 * Why a Lineups row's payout has no due day (T-2507, T-2508), from where it stands: it waits for the client, or it is on
 * hold; null for one that is due, paid or not there. The one wording on the staff and the vendor Lineups.
 */
export function notDueText(bucket: VendorEarningsBucket | null): string | null {
  if (bucket === "EXPECTED") return "Once the client pays";
  return bucket === "HELD" ? "On hold" : null;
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

/** `formatTime` for an instant of today in India, "9 Oct, 10:00 am" for any other day: a bare time always means today. */
export function formatTimeOrDate(iso: string) {
  return kolkataDay(iso) === todayInIndia() ? formatTime(iso) : formatDateTime(iso);
}

/** Today in India as `YYYY-MM-DD`, the same day the API stamps on new daily records. */
export function todayInIndia() {
  return ISO_DAY.format(new Date());
}

/** The hour of the day in India now, 0 to 23. */
export function hourInIndia() {
  return Number(HOUR.format(new Date()));
}

/** The current month in India, `YYYY-MM`. */
export function currentMonthInIndia() {
  return todayInIndia().slice(0, 7);
}

/** A `YYYY-MM` month as "Oct", for a chart's label. */
export function shortMonth(month: string): string {
  return SHORT_MONTH.format(new Date(`${month}-01T00:00:00Z`));
}

/** A `YYYY-MM` month as "October 2026". */
export function formatMonth(month: string) {
  return MONTH_LABEL.format(new Date(`${month}-01T00:00:00Z`));
}

/** The Monday on or before `day` (`YYYY-MM-DD`), the start of its week (T-506). */
export function mondayOf(day: string) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

/** `day` (`YYYY-MM-DD`) moved by `delta` days (negative goes back), as `YYYY-MM-DD`. */
export function shiftDay(day: string, delta: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

/** How many days `from` to `to` (`YYYY-MM-DD`, both included) cover: 1 for one day, 7 for a week; at least 1. */
export function daysInRange(from: string, to: string) {
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return Math.max(1, days);
}

/** Whether `value` is a real `YYYY-MM-DD` day: `2026-02-31` and `2026-13-01` are not. */
export function isDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && shiftDay(value, 0) === value;
}

/** Whether `day` (`YYYY-MM-DD`) is a Monday. */
export function isMonday(day: string) {
  return new Date(`${day}T00:00:00Z`).getUTCDay() === 1;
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

/**
 * An interview time for the API from a date input and an optional time input (T-2157, FLOW-031): the day alone
 * (`YYYY-MM-DD`) when no time is given, else the India wall time as an ISO instant.
 */
export function interviewTimeValue(day: string, time: string) {
  return time ? kolkataLocalToIso(`${day}T${time}`) : day;
}

/**
 * When an interview is, in India time: "9 Oct, 5:30 pm", or "Fri, 9 Oct, 2026 (time not set)" when only the day is known
 * (T-2157). Every page prints an interview's time with it; `withYear` for a list that reaches into other years.
 */
export function formatInterviewWhen(iso: string, timeSet: boolean, withYear = false) {
  if (timeSet) return withYear ? formatDateTimeWithYear(iso) : formatDateTime(iso);
  return `${formatDay(iso)} (time not set)`;
}

/**
 * The day of a day-only interview an SLA clock runs on ("Sat, 10 Oct, 2026 (time not set)"), or null when the clock has
 * a real start time to print (T-2241). Such a clock's `startedAt` is the end of that day, so it is never shown as a time.
 */
export function dayOnlyInterview(clock: { interviewAt: string | null; timeSet: boolean }) {
  return clock.interviewAt && !clock.timeSet ? formatInterviewWhen(clock.interviewAt, false) : null;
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
  if (!isMonth(month)) return null;
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, "0")}` };
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** From this many days on, a relative time shows the India date and time instead of "n days ago". */
const RELATIVE_DAYS = 7;

function ago(count: number, unit: string) {
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

/**
 * How long ago an instant was, for the notifications menu (PT-14, T-2387): "just now" under a minute (and for a
 * time ahead of this clock), then "4 minutes ago", "2 hours ago", "3 days ago" (whole units, rounded down); from a
 * week on, the India date and time as `formatDateTime` ("9 Oct, 5:30 pm").
 */
export function formatRelativeTime(iso: string, now: Date = new Date()) {
  const elapsed = now.getTime() - new Date(iso).getTime();
  if (elapsed < MINUTE_MS) return "just now";
  if (elapsed < HOUR_MS) return ago(Math.floor(elapsed / MINUTE_MS), "minute");
  if (elapsed < DAY_MS) return ago(Math.floor(elapsed / HOUR_MS), "hour");
  if (elapsed < RELATIVE_DAYS * DAY_MS) return ago(Math.floor(elapsed / DAY_MS), "day");
  return formatDateTime(iso);
}
