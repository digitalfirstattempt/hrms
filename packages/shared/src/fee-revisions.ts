import { CLIENT_COMMERCIAL_READ_ROLES } from "./clients.js";
import type { Role } from "./roles.js";

/**
 * A fee revision is a dated change of a client's commercial terms (T-895, F-162, D-336). It waits
 * PENDING until a person decides: APPROVED makes it the fee in force from its effective date, REJECTED
 * leaves the terms as they are; the requester can CANCEL it while it waits. The API's Prisma enum
 * `FeeRevisionStatus` uses this list.
 */
export const FEE_REVISION_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type FeeRevisionStatus = (typeof FEE_REVISION_STATUSES)[number];

export const FEE_REVISION_STATUS_LABEL: Record<FeeRevisionStatus, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

/** Longest reason on a request and longest note on a decision. The API and the forms read this one number. */
export const FEE_REVISION_NOTE_MAX = 1000;

/** Roles that read revisions and the fee in force: management and finance, not a TL (T-1805, D-2170, Excel FLOW-016). */
export const FEE_REVISION_READ_ROLES = CLIENT_COMMERCIAL_READ_ROLES;

/** Roles that ask for a revision: the Owner and the client's Manager. */
export const FEE_REVISION_REQUEST_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

/** Roles that decide one: the Owner and the client's Manager. Nobody but the Owner decides their own request (D-336). */
export const FEE_REVISION_DECIDE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canRequestFeeRevision(role: Role): boolean {
  return FEE_REVISION_REQUEST_ROLES.some((r) => r === role);
}

export function canDecideFeeRevision(role: Role): boolean {
  return FEE_REVISION_DECIDE_ROLES.some((r) => r === role);
}

/** The `feeRevision` filter of `GET /clients` and the Clients page (T-1380, D-550): clients with a revision waiting for a decision. */
export const CLIENT_FEE_REVISION_FILTERS = ["PENDING"] as const satisfies readonly FeeRevisionStatus[];
export type ClientFeeRevisionFilter = (typeof CLIENT_FEE_REVISION_FILTERS)[number];
