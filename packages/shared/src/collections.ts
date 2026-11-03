import { INVOICE_WRITE_ROLES } from "./invoices.js";
import type { Role } from "./roles.js";

/**
 * Collections follow-up (T-861, F-128, D-177) on overdue invoices. A payment commitment is a promise
 * from the client to pay an amount by a day; it is OPEN until someone closes it as KEPT, BROKEN or
 * CANCELLED. The API's Prisma enum `PaymentCommitmentStatus` uses this list.
 */
export const COMMITMENT_STATUSES = ["OPEN", "KEPT", "BROKEN", "CANCELLED"] as const;
export type CommitmentStatus = (typeof COMMITMENT_STATUSES)[number];

export const COMMITMENT_STATUS_LABEL: Record<CommitmentStatus, string> = {
  OPEN: "Open",
  KEPT: "Kept",
  BROKEN: "Broken",
  CANCELLED: "Cancelled",
};

/** The ways an open commitment is closed: every status except OPEN. */
export const COMMITMENT_OUTCOMES = ["KEPT", "BROKEN", "CANCELLED"] as const;
export type CommitmentOutcome = (typeof COMMITMENT_OUTCOMES)[number];

/** A collection escalation is raised OPEN and ends RESOLVED; never reopened. The Prisma enum `CollectionEscalationStatus` uses this list. */
export const COLLECTION_ESCALATION_STATUSES = ["OPEN", "RESOLVED"] as const;
export type CollectionEscalationStatus = (typeof COLLECTION_ESCALATION_STATUSES)[number];

export const COLLECTION_ESCALATION_STATUS_LABEL: Record<CollectionEscalationStatus, string> = {
  OPEN: "Open",
  RESOLVED: "Resolved",
};

/**
 * Where an overdue invoice stands on the follow-up list, worked out by the API (not stored):
 * `NO_COMMITMENT` (no open promise), `COMMITTED` (an open promise not yet due), `MISSED` (an open
 * promise whose day has passed), `ESCALATED` (an open escalation, whatever the promise).
 */
export const COLLECTION_FOCUSES = ["NO_COMMITMENT", "COMMITTED", "MISSED", "ESCALATED"] as const;
export type CollectionFocus = (typeof COLLECTION_FOCUSES)[number];

export const COLLECTION_FOCUS_LABEL: Record<CollectionFocus, string> = {
  NO_COMMITMENT: "No commitment",
  COMMITTED: "Committed",
  MISSED: "Missed",
  ESCALATED: "Escalated",
};

/** How far ahead a promised day may be: today plus this many days (D-177). */
export const COMMITMENT_MAX_DAYS_AHEAD = 365;

/** Longest note on a commitment, an escalation and the close of either. The API and the forms read this one number. */
export const COLLECTION_NOTE_MAX = 1000;

/** Roles that read the follow-up list: the ones that read invoices (Owner, Manager's own clients, Accounts). */
export const COLLECTION_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

/** Roles that record and close commitments and raise escalations: the Owner and Accounts, who chase the money (D-177). */
export const COLLECTION_WRITE_ROLES = INVOICE_WRITE_ROLES;

/** Roles that resolve an escalation: the Owner and the Manager of the client, who own the relationship (D-178). */
export const COLLECTION_RESOLVE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

export function canWriteCollections(role: Role): boolean {
  return COLLECTION_WRITE_ROLES.some((r) => r === role);
}

export function canResolveCollectionEscalation(role: Role): boolean {
  return COLLECTION_RESOLVE_ROLES.some((r) => r === role);
}
