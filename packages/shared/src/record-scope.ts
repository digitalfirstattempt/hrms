import type { Role } from "./roles.js";

/**
 * Record-level access scope (T-865, F-132, D-591): how far across the agency a Team Lead or
 * Recruiter sees the candidates and submissions other people own. Prisma enum `RecordScope`.
 * OWN: only what they own. TEAM: their own team (a TL's reports, a Recruiter's TL's team).
 * BRANCH: everyone with the same branch. AGENCY: everyone's.
 */
export const RECORD_SCOPES = ["OWN", "TEAM", "BRANCH", "AGENCY"] as const;
export type RecordScope = (typeof RECORD_SCOPES)[number];

export const RECORD_SCOPE_LABEL: Record<RecordScope, string> = {
  OWN: "Own records",
  TEAM: "Team",
  BRANCH: "Branch",
  AGENCY: "Whole agency",
};

export const RECORD_SCOPE_HINT: Record<RecordScope, string> = {
  OWN: "Only the candidates and submissions they own.",
  TEAM: "Their own and their team's.",
  BRANCH: "Their own and everyone's in the same branch.",
  AGENCY: "Every candidate and submission in the agency.",
};

/** Roles whose reach can be set per person. Owner, Manager and Accounts follow their own rules. */
export const RECORD_SCOPE_ROLES = [
  "TL",
  "RECRUITER",
] as const satisfies readonly Role[];
export type RecordScopeRole = (typeof RECORD_SCOPE_ROLES)[number];

export function hasRecordScope(role: Role): role is RecordScopeRole {
  return (RECORD_SCOPE_ROLES as readonly Role[]).includes(role);
}

/** What a person gets while no scope is set: a TL their team, a Recruiter their own. */
export function defaultRecordScope(role: RecordScopeRole): RecordScope {
  return role === "TL" ? "TEAM" : "OWN";
}

/** Only the Owner sets a person's record scope or branch. */
export const RECORD_SCOPE_WRITE_ROLES = [
  "BOSS",
] as const satisfies readonly Role[];

export function canSetRecordScope(role: Role): boolean {
  return (RECORD_SCOPE_WRITE_ROLES as readonly Role[]).includes(role);
}

/** Longest branch name (a free-text label on the person, like `department`). */
export const BRANCH_MAX = 80;
