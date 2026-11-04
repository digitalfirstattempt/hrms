import { INVOICE_WRITE_ROLES } from "./invoices.js";
import type { Role } from "./roles.js";

/**
 * An invoice draft is the invoice before it exists (T-856, F-123, D-252): DRAFT while Accounts or the Owner
 * prepare it, PENDING once submitted, APPROVED or REJECTED by the Owner or the client's Manager, ISSUED when the
 * invoice was raised from it (the statutory number is taken then, never earlier) and CANCELLED when it is
 * dropped. The API's Prisma enum `InvoiceDraftStatus` uses this list.
 */
export const INVOICE_DRAFT_STATUSES = ["DRAFT", "PENDING", "APPROVED", "REJECTED", "ISSUED", "CANCELLED"] as const;
export type InvoiceDraftStatus = (typeof INVOICE_DRAFT_STATUSES)[number];

export const INVOICE_DRAFT_STATUS_LABEL: Record<InvoiceDraftStatus, string> = {
  DRAFT: "Draft",
  PENDING: "Pending approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  ISSUED: "Issued",
  CANCELLED: "Cancelled",
};

/** Statuses a draft can still be edited in. */
export const INVOICE_DRAFT_EDITABLE = ["DRAFT", "REJECTED"] as const satisfies readonly InvoiceDraftStatus[];

/** Longest note on a rejection. */
export const INVOICE_DRAFT_NOTE_MAX = 1000;

/** Roles that read drafts: the ones that read invoices (Owner, Manager's own clients, Accounts). */
export const INVOICE_DRAFT_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

/** Roles that prepare, submit, issue and cancel a draft: the ones that raise invoices (Owner, Accounts). */
export const INVOICE_DRAFT_WRITE_ROLES = INVOICE_WRITE_ROLES;

/** Roles that approve or reject: the Owner and the client's Manager. Accounts, who drafts, never decides; only the Owner can do both (D-253). */
export const INVOICE_DRAFT_DECIDE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canWriteInvoiceDraft(role: Role): boolean {
  return INVOICE_DRAFT_WRITE_ROLES.some((r) => r === role);
}

export function canDecideInvoiceDraft(role: Role): boolean {
  return INVOICE_DRAFT_DECIDE_ROLES.some((r) => r === role);
}
