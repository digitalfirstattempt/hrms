import { MY_PERFORMANCE_ROLES } from "./performance.js";

/**
 * Calls and activity (T-796, F-081, D-130): each Manager, Team Lead and Recruiter types in their own four counts for a
 * working day. The API sums them per month for My performance and the Performance page; nothing is derived.
 */

/** The four counts of a day, in the order the form and the tables show them. */
export const DAILY_COUNT_KINDS = ["calls", "lineups", "interviews", "selections"] as const;
export type DailyCountKind = (typeof DAILY_COUNT_KINDS)[number];

export const DAILY_COUNT_LABEL: Record<DailyCountKind, string> = {
  calls: "Calls",
  lineups: "Lineups",
  interviews: "Interviews",
  selections: "Selections",
};

/** What each count means, for the form's hint. */
export const DAILY_COUNT_HINT: Record<DailyCountKind, string> = {
  calls: "Calls you made.",
  lineups: "Candidates you lined up for an interview.",
  interviews: "Interviews your candidates attended.",
  selections: "Candidates who were selected.",
};

/** One count of one day cannot pass this; it catches a slipped key, not a real day. */
export const MAX_DAILY_COUNT = 1000;

/** Longest reason an Owner correction carries. */
export const MAX_DAILY_COUNT_REASON = 300;

/**
 * A month's days stay editable by the person until this many days after the month ends (India time). After that the
 * month is locked and only the Owner corrects a day, with a reason.
 */
export const DAILY_COUNT_GRACE_DAYS = 3;

/** Who types in their own day: everyone who works the pipeline themselves. */
export const DAILY_COUNT_ROLES = MY_PERFORMANCE_ROLES;
