import { PLATFORM_AGENCY_ID } from "./agency-registration.js";
import type { Role } from "./roles.js";

/**
 * SaaS subscription billing (T-825, F-092, D-740). The platform bills each agency for a subscription period with a
 * platform invoice (its own table and number series, never an agency's client invoice), records the money by hand and keeps
 * the agency's transaction history. The API's Prisma enums `PlatformInvoiceStatus` and `PlatformTransactionKind` use these
 * lists. There is no payment gateway: a payment is recorded by the platform operator.
 */

/** ISSUED or VOID. How far an issued invoice is paid is its standing (`INVOICE_STANDINGS`: open, part paid, paid, overdue, void). */
export const PLATFORM_INVOICE_STATUSES = ["ISSUED", "VOID"] as const;
export type PlatformInvoiceStatus = (typeof PLATFORM_INVOICE_STATUSES)[number];

export const PLATFORM_TRANSACTION_KINDS = ["INVOICE_ISSUED", "INVOICE_VOIDED", "PAYMENT_RECORDED", "PAYMENT_REVERSED"] as const;
export type PlatformTransactionKind = (typeof PLATFORM_TRANSACTION_KINDS)[number];

export const PLATFORM_TRANSACTION_KIND_LABEL: Record<PlatformTransactionKind, string> = {
  INVOICE_ISSUED: "Invoice issued",
  INVOICE_VOIDED: "Invoice voided",
  PAYMENT_RECORDED: "Payment recorded",
  PAYMENT_REVERSED: "Payment reversed",
};

/** Whether a transaction adds to what the agency owes (an invoice) or takes from it (a payment, or a void). */
export function platformTransactionOwes(kind: PlatformTransactionKind): "UP" | "DOWN" {
  return kind === "INVOICE_ISSUED" || kind === "PAYMENT_REVERSED" ? "UP" : "DOWN";
}

/** GST on a subscription: the plan price is the amount before tax. */
export const PLATFORM_GST_RATE_PERCENT = 18;

/** The statutory number is `SUB/26-27/0001`. */
export const PLATFORM_INVOICE_PREFIX = "SUB";

/** Days from the invoice date to the due date. */
export const PLATFORM_INVOICE_DUE_DAYS = 15;

export const PLATFORM_PAYMENT_REFERENCE_MAX = 100;
export const PLATFORM_NOTE_MAX = 500;
export const AGENCY_BILLING_NAME_MAX = 120;
export const AGENCY_BILLING_ADDRESS_MAX = 300;

/** The agency's Owner reads their own agency's platform invoices, payments and history, and edits who is billed. */
export const AGENCY_BILLING_ROLES = ["BOSS"] as const satisfies readonly Role[];

/** Only the Owner of the platform agency issues invoices and records payments (the API checks the agency too). */
export const PLATFORM_BILLING_ROLES = ["BOSS"] as const satisfies readonly Role[];

export function canManagePlatformBilling(user: { role: Role; agencyId: string }): boolean {
  return PLATFORM_BILLING_ROLES.some((r) => r === user.role) && user.agencyId === PLATFORM_AGENCY_ID;
}

/** `PINV-0001`, the reference of a platform invoice. */
export function platformInvoiceCode(code: number): string {
  return `PINV-${String(code).padStart(4, "0")}`;
}

/** `PPAY-0001`, the reference of a platform payment. */
export function platformPaymentCode(code: number): string {
  return `PPAY-${String(code).padStart(4, "0")}`;
}
