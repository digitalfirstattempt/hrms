import type { Role } from "./roles.js";

/**
 * Vendor support and payout dispute desk (T-884, F-151, D-219). A vendor raises a ticket from its
 * portal about one of its candidates (`SUBMISSION`) or one of its payouts (`PAYOUT`); staff take it
 * into review and resolve or reject it. The API's Prisma enums `VendorTicketKind` and
 * `VendorTicketStatus` use these lists.
 */
export const VENDOR_TICKET_KINDS = ["SUBMISSION", "PAYOUT"] as const;
export type VendorTicketKind = (typeof VENDOR_TICKET_KINDS)[number];

export const VENDOR_TICKET_KIND_LABEL: Record<VendorTicketKind, string> = {
  SUBMISSION: "Submission",
  PAYOUT: "Payout",
};

/** OPEN, then optionally IN_REVIEW, then a final RESOLVED or REJECTED. A final ticket is never reopened. */
export const VENDOR_TICKET_STATUSES = ["OPEN", "IN_REVIEW", "RESOLVED", "REJECTED"] as const;
export type VendorTicketStatus = (typeof VENDOR_TICKET_STATUSES)[number];

export const VENDOR_TICKET_STATUS_LABEL: Record<VendorTicketStatus, string> = {
  OPEN: "Open",
  IN_REVIEW: "In review",
  RESOLVED: "Resolved",
  REJECTED: "Rejected",
};

/** The two ways staff end a ticket. */
export const VENDOR_TICKET_OUTCOMES = ["RESOLVED", "REJECTED"] as const;
export type VendorTicketOutcome = (typeof VENDOR_TICKET_OUTCOMES)[number];

/** True while the ticket still takes evidence and a decision. */
export function isVendorTicketLive(status: VendorTicketStatus): boolean {
  return status === "OPEN" || status === "IN_REVIEW";
}

export const VENDOR_TICKET_SUBJECT_MAX = 120;
export const VENDOR_TICKET_DESCRIPTION_MAX = 2000;
/** Longest note on a review step and on the decision. The vendor sees these notes. */
export const VENDOR_TICKET_NOTE_MAX = 1000;
/** Most evidence files one ticket holds, whoever added them. */
export const VENDOR_TICKET_EVIDENCE_MAX = 5;

/**
 * Roles that read and decide tickets: the Owner, a Manager for the vendors they manage and Accounts
 * for payout tickets only (D-219). The API's `vendorTicketScope` narrows each role; a Team Lead and a
 * Recruiter have no access.
 */
export const VENDOR_TICKET_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

export function canWorkVendorTickets(role: Role): boolean {
  return VENDOR_TICKET_ROLES.some((r) => r === role);
}
