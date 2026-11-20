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

export const LEAVE_TONE: Record<LeaveStatus, Tone> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  CANCELLED: "neutral",
};

/** How many blank cells precede the 1st in a Monday-first week: Monday 0 to Sunday 6. */
export function mondayOffset(month: string) {
  const weekday = new Date(`${month}-01T00:00:00Z`).getUTCDay();
  return (weekday + 6) % 7;
}

/**
 * A calendar day's status in words. A day with no check-in is "No check-in", not "absent": there is no
 * weekly-off or holiday model yet (T-419, D-035). Days after today are "Upcoming".
 */
export function dayStatusLabel(day: { status: AttendanceStatus; future: boolean; leaveHalf?: boolean }) {
  if (day.status === "NOT_CHECKED_IN") return day.future ? "Upcoming" : "No check-in";
  if (day.status === "CHECKED_OUT") return "Present";
  if (day.status === "CHECKED_IN") return "Checked in";
  return day.leaveHalf ? "Half-day leave" : "On leave";
}

/**
 * The note on a day that counts as a half day (T-2190, D-22190): approved short hours (T-1726) or worked time under the
 * half-day threshold; null for a full day.
 */
export function halfDayLabel(day: { shortfallHalfDay: boolean; shortDayHalfDay: boolean }) {
  if (day.shortfallHalfDay) return "Half day: short hours approved";
  return day.shortDayHalfDay ? "Half day: under the half-day threshold" : null;
}

/** The comp-off a holiday's work earned (T-2190): "Comp-off earned: 1 day"; null when none. */
export function compOffLabel(days: number) {
  return days > 0 ? `Comp-off earned: ${formatLeaveDays(days)}` : null;
}

/** Leave days with their unit: "1 day", "0.5 day", "2.5 days" (half days are exact, T-760, D-078). */
export function formatLeaveDays(days: number) {
  return `${days} ${days > 1 ? "days" : "day"}`;
}

/** Which end of a leave is only a half day, for the line after its day count; "" for whole days. */
export function halfNote(leave: { startDate: string; endDate: string; startHalf: boolean; endHalf: boolean }) {
  if (leave.startHalf && leave.endHalf) return " (first and last day half)";
  if (leave.startHalf) return leave.startDate === leave.endDate ? " (half day)" : " (first day half)";
  return leave.endHalf ? " (last day half)" : "";
}

/** What is left of a leave type for the year, in the leave form: "6 of 10 days left in 2026", or that it has no limit. */
export function balanceLabel(balance: { year: number; allowanceDays: number | null; remainingDays: number | null; carriedDays?: number; leaveType: { paid: boolean } }) {
  if (balance.allowanceDays === null || balance.remainingDays === null) {
    return balance.leaveType.paid ? "No yearly limit." : "Unpaid leave, no yearly limit.";
  }
  const carried = balance.carriedDays ? ` (${formatLeaveDays(balance.carriedDays)} carried over from ${balance.year - 1})` : "";
  return `${balance.remainingDays} of ${formatLeaveDays(balance.allowanceDays)} left in ${balance.year}${carried}.`;
}

/** Under the check-out time of a day that signing out closed (T-2043, T-2092, D-2272), on every attendance screen. */
export const SIGN_OUT_CLOSE_NOTE = "Closed by sign-out";
