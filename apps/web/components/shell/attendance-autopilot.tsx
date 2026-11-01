"use client";

import { useAutoAttendance } from "@/lib/attendance";

/** Runs automatic attendance (idle breaks, a check-in for a session that outlives the day) for the open app. Renders nothing. */
export function AttendanceAutopilot() {
  useAutoAttendance();
  return null;
}
