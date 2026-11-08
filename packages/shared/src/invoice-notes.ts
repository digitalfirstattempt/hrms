import { INVOICE_WRITE_ROLES } from "./invoices.js";
import type { Role } from "./roles.js";

/**
 * Credit and debit notes (T-858, F-125, D-285 to D-287) are the statutory papers that correct an issued
 * invoice. A credit note lowers what the invoice owes; a debit note records extra tax or value. The API's
 * Prisma enums `InvoiceNoteKind` and `InvoiceNoteReason` use these lists.
 */
export const INVOICE_NOTE_KINDS = ["CREDIT", "DEBIT"] as const;
export type InvoiceNoteKind = (typeof INVOICE_NOTE_KINDS)[number];

export const INVOICE_NOTE_KIND_LABEL: Record<InvoiceNoteKind, string> = {
  CREDIT: "Credit note",
  DEBIT: "Debit note",
};

/** The number's prefix: `CN/26-27/0001`, `DN/26-27/0001`. Fixed, not a setting (D-285). */
export const INVOICE_NOTE_PREFIX: Record<InvoiceNoteKind, string> = {
  CREDIT: "CN",
  DEBIT: "DN",
};

/** Why a note is raised: a correction of an amount, a replacement (the invoice is raised again), or a cancellation of what is owed. */
export const INVOICE_NOTE_REASONS = ["CORRECTION", "REPLACEMENT", "CANCELLATION"] as const;
export type InvoiceNoteReason = (typeof INVOICE_NOTE_REASONS)[number];

export const INVOICE_NOTE_REASON_LABEL: Record<InvoiceNoteReason, string> = {
  CORRECTION: "Correction",
  REPLACEMENT: "Replacement",
  CANCELLATION: "Cancellation",
};

/** A debit note can only correct; replacing or cancelling lowers what is owed (D-285). */
export function reasonsForKind(kind: InvoiceNoteKind): readonly InvoiceNoteReason[] {
  return kind === "DEBIT" ? ["CORRECTION"] : INVOICE_NOTE_REASONS;
}

/** What happens to the part of a credit that is more than the invoice still owes (T-9860, D-981): kept as the client's credit or paid back. */
export const INVOICE_NOTE_EXCESS_MODES = ["HELD", "REFUNDED"] as const;
export type InvoiceNoteExcessMode = (typeof INVOICE_NOTE_EXCESS_MODES)[number];

export const INVOICE_NOTE_EXCESS_MODE_LABEL: Record<InvoiceNoteExcessMode, string> = {
  HELD: "Held as client credit",
  REFUNDED: "Refunded to client",
};

/** Longest description on a note. The API and the form read this one number. */
export const INVOICE_NOTE_TEXT_MAX = 1000;

/** Roles that read notes: the ones that read invoices (Owner, Manager's own clients, Accounts). */
export const INVOICE_NOTE_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

/** Roles that raise one: the Owner and Accounts, who keep the books (D-285). */
export const INVOICE_NOTE_WRITE_ROLES = INVOICE_WRITE_ROLES;

export function canWriteInvoiceNote(role: Role): boolean {
  return INVOICE_NOTE_WRITE_ROLES.some((r) => r === role);
}
