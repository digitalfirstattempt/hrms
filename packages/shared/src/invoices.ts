import type { Role } from "./roles.js";

/** Whether an invoice is in force or void (T-501, D-038). The API's Prisma enum `InvoiceStatus` uses this list. */
export const INVOICE_STATUSES = ["ISSUED", "VOID"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  ISSUED: "Issued",
  VOID: "Void",
};

/**
 * Where an invoice stands, worked out by the API from its status, what was paid and its due date
 * (D-038). Not stored, so there is no Prisma enum. Void wins, then paid, then overdue, then part paid.
 */
export const INVOICE_STANDINGS = ["OPEN", "PART_PAID", "PAID", "OVERDUE", "VOID"] as const;
export type InvoiceStanding = (typeof INVOICE_STANDINGS)[number];

export const INVOICE_STANDING_LABEL: Record<InvoiceStanding, string> = {
  OPEN: "Open",
  PART_PAID: "Part paid",
  PAID: "Paid",
  OVERDUE: "Overdue",
  VOID: "Void",
};

/** GST charged on every invoice, in percent. Half is CGST and half SGST within a state; all of it is IGST between states. */
export const GST_RATE_PERCENT = 18;

/** Days from the invoice date to the default due date. */
export const INVOICE_DUE_DAYS = 30;

/** Most joinings one invoice can bill. */
export const MAX_INVOICE_LINES = 100;

/**
 * Largest invoice total, in paise: a Postgres `integer` (about ₹2.14 crore, D-038). Past it the
 * joinings go on two invoices.
 */
export const MAX_INVOICE_PAISE = 2_147_483_647;

/** Roles that raise and void invoices (and record payments): the Owner and Accounts (D-038). A Manager only reads their own clients'. */
export const INVOICE_WRITE_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

export function canWriteInvoices(role: Role): boolean {
  return INVOICE_WRITE_ROLES.some((r) => r === role);
}

/** Roles whose dashboard shows the outstanding and overdue invoice amounts: the Owner and Accounts (T-515, D-048). A Manager reads invoices but sees no company-wide money tile. */
export const INVOICE_TILE_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

export function canSeeInvoiceTiles(role: Role): boolean {
  return INVOICE_TILE_ROLES.some((r) => r === role);
}

/** Roles that read First Attempt's own GSTIN and state, and the one that sets them (D-038). */
export const COMPANY_SETTINGS_READ_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];
export const COMPANY_SETTINGS_WRITE_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canReadCompanySettings(role: Role): boolean {
  return COMPANY_SETTINGS_READ_ROLES.some((r) => r === role);
}

export function canEditCompanySettings(role: Role): boolean {
  return COMPANY_SETTINGS_WRITE_ROLES.some((r) => r === role);
}
