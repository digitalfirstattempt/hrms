import type { Role } from "./roles.js";

/**
 * A client agreement record (T-832, F-099, D-225): the master services agreement or an addendum to it.
 * The API's Prisma enum `ClientAgreementKind` uses this list.
 */
export const CLIENT_AGREEMENT_KINDS = ["MSA", "ADDENDUM"] as const;
export type ClientAgreementKind = (typeof CLIENT_AGREEMENT_KINDS)[number];

export const CLIENT_AGREEMENT_KIND_LABEL: Record<ClientAgreementKind, string> = {
  MSA: "MSA",
  ADDENDUM: "Addendum",
};

/** Where an agreement stands. Set by a person; "expired" is not a status, it follows the expiry date (D-226). The API's Prisma enum `ClientAgreementStatus` uses this list. */
export const CLIENT_AGREEMENT_STATUSES = ["DRAFT", "ACTIVE", "TERMINATED"] as const;
export type ClientAgreementStatus = (typeof CLIENT_AGREEMENT_STATUSES)[number];

export const CLIENT_AGREEMENT_STATUS_LABEL: Record<ClientAgreementStatus, string> = {
  DRAFT: "Draft",
  ACTIVE: "Active",
  TERMINATED: "Terminated",
};

/** Derived from the expiry date and the warning window, never stored (D-226). */
export const CLIENT_AGREEMENT_EXPIRY_STATES = ["NONE", "OK", "EXPIRING", "EXPIRED"] as const;
export type ClientAgreementExpiryState = (typeof CLIENT_AGREEMENT_EXPIRY_STATES)[number];

/** Longest agreement title. The API and the form read this one number. */
export const CLIENT_AGREEMENT_TITLE_MAX = 160;

/** Largest committed headcount on an agreement (T-1093, D-1112). The API, the database CHECK and the form read this number. */
export const CLIENT_AGREEMENT_HEADCOUNT_MAX = 100000;

/** Roles that add, edit, archive and upload versions: the clients' write roles (Owner, Manager within their clients). TL and Accounts read only (D-227). */
export const CLIENT_AGREEMENT_WRITE_ROLES = ["BOSS", "MANAGER"] as const satisfies readonly Role[];

/** Roles that read and download agreements: write roles plus TL (their Manager's clients) and Accounts. */
export const CLIENT_AGREEMENT_READ_ROLES = ["BOSS", "MANAGER", "TL", "ACCOUNTS"] as const satisfies readonly Role[];

export function canWriteClientAgreements(role: Role): boolean {
  return CLIENT_AGREEMENT_WRITE_ROLES.some((r) => r === role);
}

export function canReadClientAgreements(role: Role): boolean {
  return CLIENT_AGREEMENT_READ_ROLES.some((r) => r === role);
}
