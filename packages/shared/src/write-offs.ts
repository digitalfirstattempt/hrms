import { INVOICE_WRITE_ROLES } from "./invoices.js";
import type { Role } from "./roles.js";

/**
 * A write-off is a request to forgive part or all of what an issued invoice still owes (T-862, F-129,
 * D-204). It waits PENDING until a person decides: APPROVED settles the amount on the invoice, REJECTED
 * leaves it as it is; the requester can CANCEL it while it waits. The API's Prisma enum `WriteOffStatus`
 * uses this list.
 */
export const WRITE_OFF_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type WriteOffStatus = (typeof WRITE_OFF_STATUSES)[number];

export const WRITE_OFF_STATUS_LABEL: Record<WriteOffStatus, string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

/** Longest reason on a request and longest note on a decision. The API and the forms read this one number. */
export const WRITE_OFF_NOTE_MAX = 1000;

/** Roles that read write-offs: the ones that read invoices (Owner, Manager's own clients, Accounts). */
export const WRITE_OFF_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

/** Roles that ask for a write-off: the Owner and Accounts, who keep the books (D-204). */
export const WRITE_OFF_REQUEST_ROLES = INVOICE_WRITE_ROLES;

/** Roles that decide one: the Owner and the Manager of the client. Nobody but the Owner decides their own request. */
export const WRITE_OFF_DECIDE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canRequestWriteOff(role: Role): boolean {
  return WRITE_OFF_REQUEST_ROLES.some((r) => r === role);
}

export function canDecideWriteOff(role: Role): boolean {
  return WRITE_OFF_DECIDE_ROLES.some((r) => r === role);
}
