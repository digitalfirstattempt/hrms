import { RECRUITING_ROLES, type Role } from "./roles.js";

/**
 * Who may add and read candidate notes (T-793, F-030; widened in T-809, D-TBD): everyone who can see a
 * candidate, on candidates in their data scope. Accounts never sees a candidate. The API refuses
 * everyone else; the web hides the controls from them.
 */
export const CANDIDATE_NOTE_ROLES = RECRUITING_ROLES;

export function canNoteCandidate(role: Role): boolean {
  return CANDIDATE_NOTE_ROLES.some((r) => r === role);
}

/** Who gets the WhatsApp quick action (T-793, D-127): Team Leads and Recruiters, who call candidates. */
export const CANDIDATE_WHATSAPP_ROLES = ["TL", "RECRUITER"] as const satisfies readonly Role[];

export function canWhatsAppCandidate(role: Role): boolean {
  return CANDIDATE_WHATSAPP_ROLES.some((r) => r === role);
}

/** Longest note. The API and the form read this one number. */
export const CANDIDATE_NOTE_MAX = 1000;
