import type { Role } from "./roles.js";

/**
 * Scheduled email reports (T-811, D-144, tracker F-075): a saved schedule emails one standard report (`REPORT_KINDS`)
 * as a CSV on a weekday or a day of the month. The API picks the dates, builds the file with the owner's data scope and
 * sends it; the web app only saves the schedule and prints what the API returns.
 */

/** Who saves, pauses and deletes schedules, and sees the Schedules tab: the Owner (everyone's) and Managers (their own). */
export const SCHEDULE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canManageSchedules(role: Role): boolean {
  return SCHEDULE_ROLES.some((r) => r === role);
}

/** The name of the Schedules tab on the Reports page, which sits after the report tabs for `SCHEDULE_ROLES`. */
export const SCHEDULES_TAB_LABEL = "Schedules";

export const SCHEDULE_FREQUENCIES = ["WEEKLY", "MONTHLY"] as const;
export type ScheduleFrequency = (typeof SCHEDULE_FREQUENCIES)[number];

export const SCHEDULE_FREQUENCY_LABEL: Record<ScheduleFrequency, string> = {
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
};

/** Weekdays as ISO numbers: 1 is Monday, 7 is Sunday. */
export const SCHEDULE_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

export const SCHEDULE_WEEKDAY_LABEL: Record<number, string> = {
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
  7: "Sunday",
};

/** The last day of the month a monthly schedule may use, so every month has it. */
export const SCHEDULE_MONTH_DAY_MAX = 28;

/** The most people one schedule mails. */
export const SCHEDULE_MAX_RECIPIENTS = 10;

/** What a run sends: a weekly one the seven days before the day it is sent, a monthly one the whole month before. */
export const SCHEDULE_WINDOW_LABEL: Record<ScheduleFrequency, string> = {
  WEEKLY: "the 7 days before it is sent",
  MONTHLY: "the month before it is sent",
};

/** `PENDING` = claimed and being sent (or the server stopped before it finished); `SENT` = the mail server accepted it. */
export const SCHEDULE_RUN_STATUSES = ["PENDING", "SENT", "FAILED"] as const;
export type ScheduleRunStatus = (typeof SCHEDULE_RUN_STATUSES)[number];

export const SCHEDULE_RUN_STATUS_LABEL: Record<ScheduleRunStatus, string> = {
  PENDING: "Sending",
  SENT: "Sent",
  FAILED: "Failed",
};
