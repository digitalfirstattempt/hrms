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
