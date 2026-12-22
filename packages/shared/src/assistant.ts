import { RECRUITING_ROLES, SCHEDULING_ROLES, type Role } from "./roles.js";

/**
 * AI assistant (T-603, D-094): questions over the caller's own data and candidate matching. The API runs every
 * lookup with the caller's data scope; the web app only shows what it returns.
 */

/** Who opens the assistant: Owner, Manager and TL (the `ai` NavItem). */
export const ASSISTANT_ROLES = SCHEDULING_ROLES;

export function canUseAssistant(role: Role): boolean {
  return ASSISTANT_ROLES.some((r) => r === role);
}

/** Longest question, and longest earlier message sent back with it, in characters. */
export const MAX_ASSISTANT_MESSAGE = 500;

/** Most messages (questions and answers together) one request carries. */
export const MAX_ASSISTANT_MESSAGES = 10;

/**
 * Job description writer (T-801): "Write with AI" on the requirement form drafts the job text from
 * what the person typed. Owner, Manager, Team Lead and Recruiter may ask for a draft; the draft is
 * never saved by the API.
 */
export const JOB_DESCRIPTION_ROLES = RECRUITING_ROLES;

export function canDraftJobDescription(role: Role): boolean {
  return JOB_DESCRIPTION_ROLES.some((r) => r === role);
}

/** Longest value of each field the writer takes, in characters. */
export const JOB_DESCRIPTION_INPUT_MAX = { title: 160, skills: 500, experience: 100, notes: 1000 } as const;

/** Longest job description a requirement holds (`description` on the requirement DTOs). A draft never goes past it. */
export const MAX_JOB_DESCRIPTION = 5000;

/**
 * AI daily suggestions and team reports (T-810, D-152, D-153): for the roles of the assistant (`ASSISTANT_ROLES`).
 * The model gets counts and codes from the caller's own data scope, never a name, phone or email.
 */
/** Most "focus on today" items one day's suggestions hold. */
export const MAX_SUGGESTIONS = 5;

/** The windows a team report covers, both ending today (India time): this week from Monday, this month from the 1st. */
export const TEAM_REPORT_PERIODS = ["WEEK", "MONTH"] as const;
export type TeamReportPeriod = (typeof TEAM_REPORT_PERIODS)[number];

export const TEAM_REPORT_PERIOD_LABEL: Record<TeamReportPeriod, string> = {
  WEEK: "This week",
  MONTH: "This month",
};

/**
 * AI is off for every agency until its Owner turns on `assistant.aiEnabled` (T-1910, D-1910). With it off, or with no API key on the
 * server, the job description, the daily "Focus today" card and the team report are written by fixed rules from the same counts:
 * `source` on each response says which wrote it.
 */
export const WRITER_SOURCES = ["AI", "RULES"] as const;
export type WriterSource = (typeof WRITER_SOURCES)[number];

/**
 * Why no AI answers or writes, said the same way on every screen and in the API's messages (T-2508, D-22508f). The
 * agency's switch comes first: it is the one the Owner can change, and with it off a missing key makes no difference.
 */
export const AI_OFF_REASON = {
  title: "AI is off for your agency",
  hint: "The Owner can turn it on in Settings.",
} as const;
export const AI_NOT_SET_UP_REASON = {
  title: "AI is not set up on the server yet",
  hint: "Ask the Owner to add an AI key to the server settings.",
} as const;

/** The reason for a status from the API; null when the AI answers. */
export function aiOffReason(status: {
  enabled: boolean;
  aiOff: boolean;
}): typeof AI_OFF_REASON | typeof AI_NOT_SET_UP_REASON | null {
  if (status.enabled) return null;
  return status.aiOff ? AI_OFF_REASON : AI_NOT_SET_UP_REASON;
}
