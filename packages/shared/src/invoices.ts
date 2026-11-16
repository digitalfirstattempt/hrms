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

/**
 * Where a placement stands on the billing due list (T-802, D-137): `UPCOMING` until its maturity date
 * (joining date + billing days), `DUE` from that day while it is on no live invoice. Worked out by the
 * API, not stored.
 */
export const MATURITY_STATUSES = ["DUE", "UPCOMING"] as const;
export type MaturityStatus = (typeof MATURITY_STATUSES)[number];

export const MATURITY_STATUS_LABEL: Record<MaturityStatus, string> = {
  DUE: "Due",
  UPCOMING: "Upcoming",
};

/**
 * The receivables aging buckets (T-860, D-158): an invoice's age is the days from its invoice date to
 * today (India), counted while it is issued and not settled in full. `to` null = no upper limit. The
 * API groups by these and the web prints them; nothing else lists the bounds.
 */
export const AGING_BUCKETS = [
  { key: "D0_30", label: "0–30 days", from: 0, to: 30 },
  { key: "D31_60", label: "31–60 days", from: 31, to: 60 },
  { key: "D61_90", label: "61–90 days", from: 61, to: 90 },
  { key: "D90_PLUS", label: "90+ days", from: 91, to: null },
] as const;
export type AgingBucketKey = (typeof AGING_BUCKETS)[number]["key"];

/**
 * The statutory number's prefix (T-857, D-202): the Owner's setting `invoices.numberPrefix`, 1 to 4 capital
 * letters or digits. GST Rule 46 allows 16 characters in all: the prefix, `/26-27/` and a serial of up to 5 digits.
 */
export const INVOICE_PREFIX_PATTERN = /^[A-Z0-9]{1,4}$/;

/**
 * What an invoice bills (T-901, F-168, D-348): `PLACEMENT` is the recruitment fee for joinings or selections (every invoice
 * before T-901); `STAFFING` is one month of a payroll staffing client, built from the cost sheet and the fee in force. Both
 * share the gapless number series. The API's Prisma enum `InvoiceKind` uses this list.
 */
export const INVOICE_KINDS = ["PLACEMENT", "STAFFING"] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

/** The service an invoice kind bills (T-1913): placement invoices are recruitment, staffing invoices payroll staffing. */
export const INVOICE_KIND_SERVICE_TYPE: Record<InvoiceKind, "RECRUITMENT" | "PAYROLL_STAFFING"> = {
  PLACEMENT: "RECRUITMENT",
  STAFFING: "PAYROLL_STAFFING",
};

export const INVOICE_KIND_LABEL: Record<InvoiceKind, string> = {
  PLACEMENT: "Placement",
  STAFFING: "Staffing",
};

/**
 * The kinds of line on a staffing invoice (T-901, D-348): the payroll cost passed through (COST_PLUS only), the service fee,
 * and a signed adjustment the person raising it types in. Null on a placement line. Prisma enum `InvoiceLineKind`.
 */
export const INVOICE_LINE_KINDS = ["STAFFING_COST", "STAFFING_FEE", "STAFFING_MINIMUM", "STAFFING_EXTRA", "ADJUSTMENT"] as const;
export type InvoiceLineKind = (typeof INVOICE_LINE_KINDS)[number];

export const INVOICE_LINE_KIND_LABEL: Record<InvoiceLineKind, string> = {
  STAFFING_COST: "Payroll cost",
  STAFFING_FEE: "Service fee",
  STAFFING_MINIMUM: "Minimum billing",
  STAFFING_EXTRA: "Overtime, incentive or reimbursement",
  ADJUSTMENT: "Adjustment",
};

/** Most adjustment lines on one staffing invoice, and the longest description of one. */
export const MAX_STAFFING_ADJUSTMENTS = 20;
export const STAFFING_ADJUSTMENT_TEXT_MAX = 120;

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

/** Roles whose dashboard shows the outstanding and overdue invoice amounts: the Owner and Accounts (T-515, D-053). A Manager reads invoices but sees no company-wide money tile. */
export const INVOICE_TILE_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

export function canSeeInvoiceTiles(role: Role): boolean {
  return INVOICE_TILE_ROLES.some((r) => r === role);
}

/**
 * Roles whose dashboard shows this month's revenue tiles, invoices raised and money collected (T-808): the Owner, a Manager
 * (their own clients' only) and Accounts. The API sends the tiles to these roles and leaves them out for the others.
 */
export const REVENUE_TILE_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

export function canSeeRevenueTiles(role: Role): boolean {
  return REVENUE_TILE_ROLES.some((r) => r === role);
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
