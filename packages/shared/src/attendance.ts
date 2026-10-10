import type { Role } from "./roles.js";

/**
 * Roles that lead people (T-402, D-033): they see the team attendance board and approve leave for the people who
 * report to them (the Owner for anyone). Everyone checks in and asks for leave; these roles also look after others.
 */
export const ATTENDANCE_LEAD_ROLES = ["BOSS", "MANAGER", "TL"] as const satisfies readonly Role[];

export function isAttendanceLead(role: Role): boolean {
  return ATTENDANCE_LEAD_ROLES.some((r) => r === role);
}

/**
 * Where someone is on a given day (T-402). Not stored: the API derives it from that day's check-in row and approved
 * leave. A check-in wins over leave on the same day (they came in after all).
 */
export const ATTENDANCE_STATUSES = ["NOT_CHECKED_IN", "CHECKED_IN", "CHECKED_OUT", "ON_LEAVE"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const ATTENDANCE_STATUS_LABEL: Record<AttendanceStatus, string> = {
  NOT_CHECKED_IN: "Not checked in",
  CHECKED_IN: "Checked in",
  CHECKED_OUT: "Checked out",
  ON_LEAVE: "On leave",
};

/** Where a leave request is (T-402). The API's Prisma enum `LeaveStatus` uses this list. */
export const LEAVE_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

export const LEAVE_STATUS_LABEL: Record<LeaveStatus, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

/** Longest single leave request, in calendar days (first and last day included). Longer leave is several requests. */
export const MAX_LEAVE_DAYS = 31;
