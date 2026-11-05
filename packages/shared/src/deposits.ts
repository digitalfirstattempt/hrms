import { INVOICE_WRITE_ROLES } from "./invoices.js";
import type { Role } from "./roles.js";

/**
 * Security deposits and advances (T-907, F-174, D-312 to D-314): money a client hands over that is held for
 * them. A deposit is refundable when the contract ends; an advance is paid ahead and used up against invoices.
 * The API's Prisma enums `ClientDepositKind`, `ClientDepositStatus` and `ClientDepositEntryKind` use these lists.
 */
export const DEPOSIT_KINDS = ["SECURITY_DEPOSIT", "ADVANCE"] as const;
export type DepositKind = (typeof DEPOSIT_KINDS)[number];

export const DEPOSIT_KIND_LABEL: Record<DepositKind, string> = {
  SECURITY_DEPOSIT: "Security deposit",
  ADVANCE: "Advance",
};

export const DEPOSIT_STATUSES = ["OPEN", "CLOSED"] as const;
export type DepositStatus = (typeof DEPOSIT_STATUSES)[number];

export const DEPOSIT_STATUS_LABEL: Record<DepositStatus, string> = {
  OPEN: "Open",
  CLOSED: "Closed",
};

/**
 * What one ledger row does to the balance. RECEIVED adds; OFFSET (against an invoice), REFUND (back to the
 * client) and FORFEIT (kept by the agency) take away; REVERSAL undoes one earlier row with the opposite sign.
 */
export const DEPOSIT_ENTRY_KINDS = ["RECEIVED", "OFFSET", "REFUND", "FORFEIT", "REVERSAL"] as const;
export type DepositEntryKind = (typeof DEPOSIT_ENTRY_KINDS)[number];

export const DEPOSIT_ENTRY_KIND_LABEL: Record<DepositEntryKind, string> = {
  RECEIVED: "Received",
  OFFSET: "Offset against invoice",
  REFUND: "Refunded",
  FORFEIT: "Forfeited",
  REVERSAL: "Reversal",
};

/** The kinds a person records; a REVERSAL has its own route. */
export const DEPOSIT_RECORDABLE_KINDS = ["RECEIVED", "OFFSET", "REFUND", "FORFEIT"] as const satisfies readonly DepositEntryKind[];
export type DepositRecordableKind = (typeof DEPOSIT_RECORDABLE_KINDS)[number];

/** What is left to settle when a deposit is closed with a balance. */
export const DEPOSIT_REMAINING_ACTIONS = ["REFUND", "FORFEIT"] as const;
export type DepositRemainingAction = (typeof DEPOSIT_REMAINING_ACTIONS)[number];

export const DEPOSIT_TITLE_MAX = 120;
export const DEPOSIT_NOTE_MAX = 1000;
export const DEPOSIT_REFERENCE_MAX = 100;

/** Read: the Owner, the client's Manager and Accounts. Same scope as Invoices (`invoiceClientScope`). */
export const DEPOSIT_READ_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

/** Write (open, record, reverse, close): the Owner and Accounts, as for invoices and payments. */
export const DEPOSIT_WRITE_ROLES = INVOICE_WRITE_ROLES;

export function canWriteDeposits(role: Role): boolean {
  return DEPOSIT_WRITE_ROLES.some((r) => r === role);
}
