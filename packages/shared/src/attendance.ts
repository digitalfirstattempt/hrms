import type { Role } from "./roles.js";

/**
 * Roles that lead people (T-402, D-033): they see the team attendance board and approve leave for the people who
 * report to them (the Owner for anyone). Everyone checks in and asks for leave; these roles also look after others.
 */
/** Who loads attendance from a CSV file (T-1911, D-1911), for the people their attendance scope covers. */
export const ATTENDANCE_IMPORT_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

/** Most rows one attendance import takes. */
export const ATTENDANCE_IMPORT_MAX_ROWS = 500;

/** Who downloads the daily and monthly attendance CSV (T-2043, D-2162), for the people their attendance scope covers. */
export const ATTENDANCE_EXPORT_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

/** Most people one attendance export holds; more is a 400 asking to narrow it (T-2043). */
export const ATTENDANCE_EXPORT_MAX_PEOPLE = 1000;

/** `attendance-2026-11-18.csv` or `attendance-2026-11.csv`: the export's file name for a day or a month. */
export function attendanceExportFileName(period: string): string {
  return `attendance-${period}.csv`;
}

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

/**
 * Where someone is right now (T-798, F-054, D-132). Not stored: the API derives it from today's open check-in, an open
 * break and the last signed-in activity. OFFLINE = no open check-in (not in yet, out for the day, on leave).
 */
export const PRESENCE_STATUSES = ["ONLINE", "IDLE", "ON_BREAK", "OFFLINE"] as const;
export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];

export const PRESENCE_STATUS_LABEL: Record<PresenceStatus, string> = {
  ONLINE: "Online",
  IDLE: "Idle",
  ON_BREAK: "On break",
  OFFLINE: "Offline",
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

/** Who defines leave types, holidays and the weekly offs (T-419, D-078): the Owner only. */
export const LEAVE_POLICY_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManageLeavePolicy(role: Role): boolean {
  return LEAVE_POLICY_ROLES.some((r) => r === role);
}

/** Days of the week as stored for the weekly offs: 0 = Sunday to 6 = Saturday (`Date#getUTCDay`). */
export const WEEKDAY_LABEL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** The weekly off until the Owner sets one (T-419, D-078): Sunday. */
export const DEFAULT_WEEKLY_OFF_DAYS: readonly number[] = [0];

/** Live scoped weekly offs (department, employee group or employee) an agency may hold, so the read of them stays bounded (T-2331a, D-22331a). */
export const WEEKLY_OFF_OVERRIDES_MAX = 2000;

/** What a leave policy change is about (T-419, T-762). The API's Prisma enum `LeavePolicySubject` uses this list. */
export const LEAVE_POLICY_SUBJECTS = ["LEAVE_TYPE", "HOLIDAY", "WEEKLY_OFF"] as const;
export type LeavePolicySubject = (typeof LEAVE_POLICY_SUBJECTS)[number];

export const LEAVE_POLICY_SUBJECT_LABEL: Record<LeavePolicySubject, string> = {
  LEAVE_TYPE: "Leave types",
  HOLIDAY: "Holidays",
  WEEKLY_OFF: "Weekly offs",
};

/** What a leave policy change did (T-762, D-087): derived from the audit row, not stored (no old value = added, no new value = removed). */
export const LEAVE_POLICY_ACTIONS = ["CREATED", "UPDATED", "DELETED"] as const;
export type LeavePolicyAction = (typeof LEAVE_POLICY_ACTIONS)[number];

export const LEAVE_POLICY_ACTION_LABEL: Record<LeavePolicyAction, string> = {
  CREATED: "Added",
  UPDATED: "Changed",
  DELETED: "Removed",
};

/** Longest leave type name and holiday name, in characters. */
export const MAX_LEAVE_NAME_LENGTH = 60;

/** What a break is called (T-1634). Automatic (idle) breaks are always BREAK. The API's Prisma enum `BreakCategory` uses this list. */
export const BREAK_CATEGORIES = ["BREAK", "LUNCH", "TEA"] as const;
export type BreakCategory = (typeof BREAK_CATEGORIES)[number];

export const BREAK_CATEGORY_LABEL: Record<BreakCategory, string> = {
  BREAK: "Break",
  LUNCH: "Lunch",
  TEA: "Tea",
};

/** Where a day's active-hours shortfall is (T-1634): approved = the day counts as a half day (D-1726), rejected and waiting = a full day. The Prisma enum `ShortfallStatus` uses this list. */
export const SHORTFALL_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type ShortfallStatus = (typeof SHORTFALL_STATUSES)[number];

export const SHORTFALL_STATUS_LABEL: Record<ShortfallStatus, string> = {
  PENDING: "Waiting",
  APPROVED: "Half day",
  REJECTED: "Full day",
};
