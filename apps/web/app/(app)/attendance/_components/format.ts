import type { AttendanceStatus, LeaveStatus } from "@fa/shared";
import type { Tone } from "@/components/patterns/status-badge";

/** Human code, "LV-0001". */
export function leaveCode(code: number) {
  return `LV-${String(code).padStart(4, "0")}`;
}

/** Minutes as "8h 30m", "45m" or "0m". */
export function formatMinutes(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** The late mark: "On time", "Late 45m", or null when no shift applied. */
export function lateLabel(lateMinutes: number | null) {
  if (lateMinutes === null) return null;
  return lateMinutes === 0 ? "On time" : `Late ${formatMinutes(lateMinutes)}`;
}

/** A shift as "09:30–18:30", or "No shift". */
export function shiftLabel(start: string | null, end: string | null) {
  return start && end ? `${start}–${end}` : "No shift";
}

export const ATTENDANCE_TONE: Record<AttendanceStatus, Tone> = {
  NOT_CHECKED_IN: "neutral",
  CHECKED_IN: "success",
  CHECKED_OUT: "info",
  ON_LEAVE: "warning",
};

export const LEAVE_TONE: Record<LeaveStatus, Tone> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  CANCELLED: "neutral",
};

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_LABEL = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

/** True for a `YYYY-MM` month, the shape of `?month=` and of the API's `month` query. */
export function isMonth(value: string) {
  return MONTH.test(value);
}

/** A `YYYY-MM` month as "October 2026". */
export function monthLabel(month: string) {
  return MONTH_LABEL.format(new Date(`${month}-01T00:00:00Z`));
}

/** `month` moved by `delta` months (negative goes back), as `YYYY-MM`. */
export function shiftMonth(month: string, delta: number) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}

/** How many blank cells precede the 1st in a Monday-first week: Monday 0 to Sunday 6. */
export function mondayOffset(month: string) {
  const weekday = new Date(`${month}-01T00:00:00Z`).getUTCDay();
  return (weekday + 6) % 7;
}

/**
 * A calendar day's status in words. A day with no check-in is "No check-in", not "absent": there is no
 * weekly-off or holiday model yet (T-419, D-035). Days after today are "Upcoming".
 */
export function dayStatusLabel(day: { status: AttendanceStatus; future: boolean }) {
  if (day.status === "NOT_CHECKED_IN") return day.future ? "Upcoming" : "No check-in";
  if (day.status === "CHECKED_OUT") return "Present";
  return day.status === "CHECKED_IN" ? "Checked in" : "On leave";
}
