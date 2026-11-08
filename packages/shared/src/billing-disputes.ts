import { INVOICE_WRITE_ROLES } from "./invoices.js";
import type { Role } from "./roles.js";

/**
 * A billing dispute records a client contesting an issued invoice, or deducting from what it pays (T-909,
 * F-176, D-378 to D-380). It is OPEN until Accounts or the Owner propose a resolution (PENDING_APPROVAL); the
 * Owner or the client's Manager approve it. Approving a CREDIT or DEBIT raises a credit or debit note through the
 * notes service (D-286) and the dispute ends RESOLVED with that note linked; NO_CHANGE ends it UPHELD (the
 * invoice stands). Declining a proposal sends it back to OPEN. The requester can WITHDRAW it while it is not
 * decided. The API's Prisma enums `BillingDisputeKind`, `BillingDisputeReason`, `BillingDisputeStatus` and
 * `BillingDisputeOutcome` use these lists.
 */
export const BILLING_DISPUTE_KINDS = ["DISPUTE", "DEDUCTION"] as const;
export type BillingDisputeKind = (typeof BILLING_DISPUTE_KINDS)[number];

export const BILLING_DISPUTE_KIND_LABEL: Record<BillingDisputeKind, string> = {
  DISPUTE: "Dispute",
  DEDUCTION: "Deduction",
};

export const BILLING_DISPUTE_REASONS = ["RATE", "DAYS", "DUPLICATE", "QUALITY", "TAX", "OTHER"] as const;
export type BillingDisputeReason = (typeof BILLING_DISPUTE_REASONS)[number];

export const BILLING_DISPUTE_REASON_LABEL: Record<BillingDisputeReason, string> = {
  RATE: "Rate or fee",
  DAYS: "Days or headcount",
  DUPLICATE: "Billed twice",
  QUALITY: "Service quality",
  TAX: "Tax",
  OTHER: "Other",
};

export const BILLING_DISPUTE_STATUSES = ["OPEN", "PENDING_APPROVAL", "RESOLVED", "UPHELD", "WITHDRAWN"] as const;
export type BillingDisputeStatus = (typeof BILLING_DISPUTE_STATUSES)[number];

export const BILLING_DISPUTE_STATUS_LABEL: Record<BillingDisputeStatus, string> = {
  OPEN: "Open",
  PENDING_APPROVAL: "Waiting for approval",
  RESOLVED: "Resolved",
  UPHELD: "Upheld",
  WITHDRAWN: "Withdrawn",
};

/** Statuses a dispute can still leave. */
export const BILLING_DISPUTE_LIVE_STATUSES = ["OPEN", "PENDING_APPROVAL"] as const satisfies readonly BillingDisputeStatus[];

/** What a proposal asks for: a credit note, a debit note, or no change to the invoice. */
export const BILLING_DISPUTE_OUTCOMES = ["CREDIT", "DEBIT", "NO_CHANGE"] as const;
export type BillingDisputeOutcome = (typeof BILLING_DISPUTE_OUTCOMES)[number];

export const BILLING_DISPUTE_OUTCOME_LABEL: Record<BillingDisputeOutcome, string> = {
  CREDIT: "Credit note",
  DEBIT: "Debit note",
  NO_CHANGE: "No change",
};

/** Longest description, proposal note and decision note. The API and the forms read this one number. */
export const BILLING_DISPUTE_TEXT_MAX = 1000;

/** Roles that read disputes: the ones that read invoices (Owner, Manager's own clients, Accounts). */
export const BILLING_DISPUTE_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

/** Roles that record, propose and withdraw: the Owner and Accounts, who keep the books (D-378). */
export const BILLING_DISPUTE_WRITE_ROLES = INVOICE_WRITE_ROLES;

/** Roles that approve or decline a proposal: the Owner and the Manager of the client. Nobody but the Owner decides their own proposal. */
export const BILLING_DISPUTE_DECIDE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canWriteBillingDispute(role: Role): boolean {
  return BILLING_DISPUTE_WRITE_ROLES.some((r) => r === role);
}

export function canDecideBillingDispute(role: Role): boolean {
  return BILLING_DISPUTE_DECIDE_ROLES.some((r) => r === role);
}

/** Most files one dispute holds: the client's email, a deduction statement and a few more (T-1172, D-951). */
export const BILLING_DISPUTE_ATTACHMENT_MAX = 5;
