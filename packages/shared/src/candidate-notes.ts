import type { Role } from "./roles.js";

/**
 * Who may add and read candidate notes and use the WhatsApp quick action (T-793, F-030): Team Leads
 * and Recruiters, on candidates in their data scope. The API refuses everyone else; the web hides
 * the controls from them.
 */
export const CANDIDATE_NOTE_ROLES = ["TL", "RECRUITER"] as const satisfies readonly Role[];

export function canNoteCandidate(role: Role): boolean {
  return CANDIDATE_NOTE_ROLES.some((r) => r === role);
}

/** Longest note. The API and the form read this one number. */
export const CANDIDATE_NOTE_MAX = 1000;
