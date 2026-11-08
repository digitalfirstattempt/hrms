import { INVOICE_WRITE_ROLES } from "./invoices.js";
import type { Role } from "./roles.js";

/**
 * Accounting export (T-863, F-130, D-165): what the books need as a CSV. SALES = one row per invoice
 * (a sales voucher), RECEIPTS = one row per payment that still counts (a receipt voucher), DISPUTES = one row per
 * billing dispute that was not withdrawn, with the credit or debit note it raised (T-1170, D-530).
 */
export const ACCOUNTING_EXPORT_KINDS = ["SALES", "RECEIPTS", "DISPUTES", "NOTES"] as const;
export type AccountingExportKind = (typeof ACCOUNTING_EXPORT_KINDS)[number];

export const ACCOUNTING_EXPORT_KIND_LABEL: Record<AccountingExportKind, string> = {
  SALES: "Sales vouchers (invoices)",
  RECEIPTS: "Receipt vouchers (payments)",
  DISPUTES: "Billing disputes and the notes they raised",
  NOTES: "Credit and debit note vouchers",
};

/** What one row is and which date it is filed under, shown under the kind picker. */
export const ACCOUNTING_EXPORT_KIND_HINT: Record<AccountingExportKind, string> = {
  SALES: "One row per invoice, dated by invoice date. Void invoices are marked cancelled with every amount 0.00.",
  RECEIPTS: "One row per payment that still counts, with TDS. Dated by date received.",
  DISPUTES:
    "One row per billing dispute that was not withdrawn, dated by the day it was recorded, with its taxable contested, credited, debited and upheld amounts and the credit or debit note it raised.",
  NOTES: "One row per credit or debit note, dated by note date, with its CN or DN number, the invoice it is against, taxable value, GST and total.",
};

/** The file name of an export, the same in the API's download header and the web app's saved file. */
export function accountingExportFileName(kind: AccountingExportKind, target: AccountingExportTarget, from: string, to: string): string {
  const name = { SALES: "sales", RECEIPTS: "receipts", DISPUTES: "disputes", NOTES: "notes" }[kind];
  return `${name}-${target.toLowerCase()}-${from}-to-${to}.csv`;
}

/** The package the file is laid out for: its column names and date style. */
export const ACCOUNTING_EXPORT_TARGETS = ["TALLY", "ZOHO"] as const;
export type AccountingExportTarget = (typeof ACCOUNTING_EXPORT_TARGETS)[number];

export const ACCOUNTING_EXPORT_TARGET_LABEL: Record<AccountingExportTarget, string> = {
  TALLY: "Tally",
  ZOHO: "Zoho Books",
};

/** Most rows one file holds. A range with more is refused with a sentence, never cut short. */
export const ACCOUNTING_EXPORT_MAX_ROWS = 5000;

/** Longest date range of one export, in days (a financial year and a leap day). */
export const ACCOUNTING_EXPORT_MAX_DAYS = 366;

/** Roles that export for the books: the Owner and Accounts, who raise invoices and record payments (D-165). */
export const ACCOUNTING_EXPORT_ROLES = INVOICE_WRITE_ROLES;

export function canExportAccounting(role: Role): boolean {
  return ACCOUNTING_EXPORT_ROLES.some((r) => r === role);
}
