import type { Role } from "./roles.js";

/**
 * SaaS support desk (T-828, F-095, D-700). An agency's Owner, Manager or Accounts person raises a request
 * to the platform; the platform's support staff take it, assign it and end it, and every step is kept as
 * history. The API's Prisma enums `SupportRequestCategory` and `SupportRequestStatus` use these lists.
 */
export const SUPPORT_REQUEST_CATEGORIES = ["ACCOUNT", "BILLING", "TECHNICAL", "QUESTION", "OTHER"] as const;
export type SupportRequestCategory = (typeof SUPPORT_REQUEST_CATEGORIES)[number];

export const SUPPORT_REQUEST_CATEGORY_LABEL: Record<SupportRequestCategory, string> = {
  ACCOUNT: "Account and access",
  BILLING: "Billing and plan",
  TECHNICAL: "Something is broken",
  QUESTION: "How do I",
  OTHER: "Other",
};

/** OPEN, then optionally IN_PROGRESS, then a final RESOLVED or CLOSED (declined, or withdrawn by the agency). */
export const SUPPORT_REQUEST_STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"] as const;
export type SupportRequestStatus = (typeof SUPPORT_REQUEST_STATUSES)[number];

export const SUPPORT_REQUEST_STATUS_LABEL: Record<SupportRequestStatus, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
};

/** The two ways the platform ends a request. */
export const SUPPORT_REQUEST_OUTCOMES = ["RESOLVED", "CLOSED"] as const;
export type SupportRequestOutcome = (typeof SUPPORT_REQUEST_OUTCOMES)[number];

export function isSupportRequestLive(status: SupportRequestStatus): boolean {
  return status === "OPEN" || status === "IN_PROGRESS";
}

/** Files on one request (T-1542, D-846); each is at most `EMPLOYEE_DOCUMENT_MAX_BYTES`, PDF, JPG or PNG. */
export const SUPPORT_REQUEST_EVIDENCE_MAX = 5;
export const SUPPORT_REQUEST_SUBJECT_MAX = 120;
export const SUPPORT_REQUEST_DESCRIPTION_MAX = 2000;
/** Longest note on a step and on the decision. The agency reads these notes. */
export const SUPPORT_REQUEST_NOTE_MAX = 1000;

/**
 * Agency people who raise and read requests: the Owner reads every request of the agency, a Manager or
 * Accounts person only their own. A Team Lead and a Recruiter have no access.
 */
export const SUPPORT_REQUEST_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

export function canRaiseSupportRequest(role: Role): boolean {
  return SUPPORT_REQUEST_ROLES.some((r) => r === role);
}
