import { INVOICE_WRITE_ROLES } from "./invoices.js";
import type { Role } from "./roles.js";

/**
 * Accounting export (T-863, F-130, D-165): what the books need as a CSV. SALES = one row per invoice
 * (a sales voucher), RECEIPTS = one row per payment that still counts (a receipt voucher).
 */
export const ACCOUNTING_EXPORT_KINDS = ["SALES", "RECEIPTS"] as const;
export type AccountingExportKind = (typeof ACCOUNTING_EXPORT_KINDS)[number];

export const ACCOUNTING_EXPORT_KIND_LABEL: Record<AccountingExportKind, string> = {
  SALES: "Sales vouchers (invoices)",
  RECEIPTS: "Receipt vouchers (payments)",
};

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
