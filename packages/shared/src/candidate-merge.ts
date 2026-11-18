import { MANAGEMENT_ROLES, type Role } from "./roles.js";

/**
 * Who may merge two candidate records (T-841, F-108, D-293): the Owner and Managers, on candidates in their data
 * scope. The API refuses everyone else; the web hides the control from them.
 */
export const CANDIDATE_MERGE_ROLES = MANAGEMENT_ROLES;

export function canMergeCandidates(role: Role): boolean {
  return CANDIDATE_MERGE_ROLES.some((r) => r === role);
}

/**
 * Who may undo a merge (T-996, F-108, D-411): the Owner only. A merge is a Manager's call, but taking records back from
 * the survivor touches a record the Manager may not reach, so the person who can see both decides.
 */
export const CANDIDATE_MERGE_UNDO_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canUndoCandidateMerge(role: Role): boolean {
  return CANDIDATE_MERGE_UNDO_ROLES.some((r) => r === role);
}

/** Longest reason for a merge. The API and the form read this one number. */
export const CANDIDATE_MERGE_REASON_MAX = 500;

/** What a merge moves from the duplicate to the surviving record, in the order the screens list it. */
export const CANDIDATE_MERGE_KINDS = [
  "submissions",
  "notes",
  "contacts",
  "consentEvents",
  "privacyRequests",
  "tasks",
  "vendorTickets",
  "leads",
  "jobApplications",
] as const;
export type CandidateMergeKind = (typeof CANDIDATE_MERGE_KINDS)[number];

export const CANDIDATE_MERGE_KIND_LABEL: Record<CandidateMergeKind, string> = {
  submissions: "Submissions",
  notes: "Notes",
  contacts: "Re-engagement contacts",
  consentEvents: "Consent records",
  privacyRequests: "Privacy requests",
  tasks: "Follow-ups",
  vendorTickets: "Vendor tickets",
  leads: "Converted lead",
  jobApplications: "Job applications",
};
