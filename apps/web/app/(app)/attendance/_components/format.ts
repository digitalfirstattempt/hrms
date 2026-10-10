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
