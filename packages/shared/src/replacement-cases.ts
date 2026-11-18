import type { Role } from "./roles.js";

/**
 * Replacement cases (T-1650, FLOW-041 to FLOW-044, D-1181): a replacement owed to a client after a placed candidate
 * dropped. OPEN until a replacement joining is linked (FULFILLED) or the case is called off with a reason (CANCELLED).
 */
export const REPLACEMENT_CASE_STATUSES = ["OPEN", "FULFILLED", "CANCELLED"] as const;
export type ReplacementCaseStatus = (typeof REPLACEMENT_CASE_STATUSES)[number];

export const REPLACEMENT_CASE_STATUS_LABEL: Record<ReplacementCaseStatus, string> = {
  OPEN: "Replacement pending",
  FULFILLED: "Replaced",
  CANCELLED: "Cancelled",
};

/** Who opens, links and cancels a case: the people who can schedule a joining. Owner, Manager and Team Lead. */
export const REPLACEMENT_CASE_WRITE_ROLES = ["BOSS", "MANAGER", "TL"] as const satisfies readonly Role[];
/** Who reads cases: the writers and the Recruiter who placed the candidate (own records only). */
export const REPLACEMENT_CASE_READ_ROLES = [...REPLACEMENT_CASE_WRITE_ROLES, "RECRUITER"] as const satisfies readonly Role[];

/** Days before the deadline at which a reminder is raised: 3 days, 1 day and the due day. */
export const REPLACEMENT_ALERT_DAYS = [3, 1, 0] as const;
export type ReplacementAlertLevel = (typeof REPLACEMENT_ALERT_DAYS)[number];

/** Most days a client's replacement deadline can be. */
export const REPLACEMENT_DEADLINE_MAX_DAYS = 365;

/**
 * The tightest reminder level reached with `daysLeft` days to the deadline: 3 from three days out, 1 from one day out,
 * 0 on the due day and after. Null while more than three days remain.
 */
export function replacementAlertLevel(daysLeft: number): ReplacementAlertLevel | null {
  if (daysLeft <= 0) return 0;
  if (daysLeft <= 1) return 1;
  if (daysLeft <= 3) return 3;
  return null;
}

/** Whether the role reads replacement cases and may email their reminder (T-1745); the API checks again. */
export function canReadReplacementCases(role: Role): boolean {
  return REPLACEMENT_CASE_READ_ROLES.some((r) => r === role);
}

/** Whether the role opens, links and cancels replacement cases (T-1699); the API checks again. */
export function canWriteReplacementCases(role: Role): boolean {
  return REPLACEMENT_CASE_WRITE_ROLES.some((r) => r === role);
}
