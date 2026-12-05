import { MANAGEMENT_ROLES, type Role } from "./roles.js";

/**
 * Who may hand a candidate to another recruiter (T-2446, CH-09, D-22446): the Owner (any candidate in the agency) and
 * Managers (candidates in their scope or owned by their line). The API refuses everyone else; the web hides the
 * control from them.
 */
export const CANDIDATE_REASSIGN_ROLES = MANAGEMENT_ROLES;

export function canReassignCandidate(role: Role): boolean {
  return CANDIDATE_REASSIGN_ROLES.some((r) => r === role);
}

/** The roles a candidate may be handed to. The Owner picks from all three; a Manager from their line or themselves. */
export const CANDIDATE_REASSIGN_TARGET_ROLES = [
  "MANAGER",
  "TL",
  "RECRUITER",
] as const satisfies readonly Role[];

/** Error codes the reassign endpoint answers with, so the web can tell the cases apart. */
export const CANDIDATE_REASSIGN_ERRORS = {
  /** The target is not an active Manager, TL or Recruiter the caller may hand candidates to. */
  targetInvalid: "REASSIGN_TARGET_INVALID",
  /** The target already owns the candidate. */
  sameOwner: "REASSIGN_SAME_OWNER",
  /** Someone else reassigned the candidate between the read and the write. */
  ownerMoved: "REASSIGN_OWNER_MOVED",
} as const;
export type CandidateReassignError =
  (typeof CANDIDATE_REASSIGN_ERRORS)[keyof typeof CANDIDATE_REASSIGN_ERRORS];
