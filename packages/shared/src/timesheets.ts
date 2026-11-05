import { DEPLOYMENT_READ_ROLES, DEPLOYMENT_WRITE_ROLES } from "./deployments.js";
import type { Role } from "./roles.js";

/**
 * Approved attendance and timesheets (T-898, F-165, D-309). One timesheet per deployment per month. It starts
 * DRAFT (staff record or import the days), staff verify it (VERIFIED), then record the client's approval with
 * evidence (CLIENT_APPROVED, final). The API's Prisma enum `TimesheetStatus` uses this list.
 */
export const TIMESHEET_STATUSES = ["DRAFT", "VERIFIED", "CLIENT_APPROVED"] as const;
export type TimesheetStatus = (typeof TIMESHEET_STATUSES)[number];

export const TIMESHEET_STATUS_LABEL: Record<TimesheetStatus, string> = {
  DRAFT: "Draft",
  VERIFIED: "Verified",
  CLIENT_APPROVED: "Client approved",
};

/** What a deployed employee did on one day. The API's Prisma enum `TimesheetDayStatus` uses this list. */
export const TIMESHEET_DAY_STATUSES = ["PRESENT", "HALF_DAY", "ABSENT", "LEAVE", "HOLIDAY", "WEEK_OFF"] as const;
export type TimesheetDayStatus = (typeof TIMESHEET_DAY_STATUSES)[number];

export const TIMESHEET_DAY_STATUS_LABEL: Record<TimesheetDayStatus, string> = {
  PRESENT: "Present",
  HALF_DAY: "Half day",
  ABSENT: "Absent",
  LEAVE: "Leave",
  HOLIDAY: "Holiday",
  WEEK_OFF: "Week off",
};

/** Day statuses that take worked hours (the rest never do). */
export const TIMESHEET_WORKED_STATUSES = ["PRESENT", "HALF_DAY"] as const satisfies readonly TimesheetDayStatus[];

/** Most worked minutes on one day. */
export const TIMESHEET_DAY_MAX_MINUTES = 24 * 60;

/** Most days one save or import carries (a month). */
export const TIMESHEET_MAX_DAYS = 31;

/** Longest note on a day, a step, or the approval. */
export const TIMESHEET_NOTE_MAX = 500;

/** Longest name of the client person who approved. */
export const TIMESHEET_APPROVER_MAX = 120;

/** Most evidence files on one timesheet. */
export const TIMESHEET_EVIDENCE_MAX_FILES = 5;

/** Roles that read timesheets: the Owner, Managers (their clients) and Accounts. The API enforces it. */
export const TIMESHEET_READ_ROLES = DEPLOYMENT_READ_ROLES;

/** Roles that record, verify and approve: the Owner and Managers. Accounts reads only. */
export const TIMESHEET_WRITE_ROLES = DEPLOYMENT_WRITE_ROLES;

export const canReadTimesheets = (role: Role) => (TIMESHEET_READ_ROLES as readonly Role[]).includes(role);
export const canWriteTimesheets = (role: Role) => (TIMESHEET_WRITE_ROLES as readonly Role[]).includes(role);
