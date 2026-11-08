import { isOwner, type Role } from "./roles.js";

/**
 * Salary disbursement reconciliation (T-902, F-169, D-339 to D-341): the bank payments, failures and reversals recorded
 * against each payslip's net pay, and what is still owed. A payslip in force is the approved amount.
 */

/** Who records a bank payment and reads the reconciliation: the Owner and Accounts (the `payroll` page's roles, D-341). */
export const DISBURSEMENT_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

export const canDisburse = (role: Role) => (DISBURSEMENT_ROLES as readonly Role[]).includes(role);

/** What happened to one bank payment. PAID may become REVERSED; FAILED is final. */
export const DISBURSEMENT_STATUSES = ["PAID", "FAILED", "REVERSED"] as const;
export type DisbursementStatus = (typeof DISBURSEMENT_STATUSES)[number];

/**
 * May this person approve a payslip for payment (D-339)? A second pair of eyes: whoever ran the payroll cannot approve
 * their own run, except the Owner, who may approve anything unless the agency requires a second approver (T-1022, D-1121). Accounts approves what the Owner ran, or another Accounts person ran.
 */
export function canApprovePayslip(approver: { id: string; role: Role }, generatedById: string, requireSecondApprover = false): boolean {
  return (isOwner(approver.role) && !requireSecondApprover) || approver.id !== generatedById;
}

/** What may be recorded: the bank paid it, or refused it (with a reason). A reversal is a separate step on a PAID one. */
export const DISBURSEMENT_OUTCOMES = ["PAID", "FAILED"] as const satisfies readonly DisbursementStatus[];
export type DisbursementOutcome = (typeof DISBURSEMENT_OUTCOMES)[number];

/** What one bank statement line is (T-1220, D-1113): a payment, a refused payment, or a paid one the bank took back. */
export const STATEMENT_KINDS = ["PAID", "FAILED", "RETURNED"] as const;
export type StatementKind = (typeof STATEMENT_KINDS)[number];
/** The kinds by name, for code that branches on one. */
export const STATEMENT_KIND = { PAID: "PAID", FAILED: "FAILED", RETURNED: "RETURNED" } as const satisfies Record<StatementKind, StatementKind>;

/** How much of a payslip's net the bank has paid. */
export const DISBURSEMENT_STATES = ["PENDING", "PART_PAID", "PAID"] as const;
export type DisbursementState = (typeof DISBURSEMENT_STATES)[number];

/** A payslip that needs a person to look at it: the bank refused or took back a payment, or paid only part. */
export const DISBURSEMENT_EXCEPTIONS = ["FAILED", "REVERSED", "PART_PAID"] as const;
export type DisbursementException = (typeof DISBURSEMENT_EXCEPTIONS)[number];

/** Most payslips one batch payment may name. */
export const MAX_DISBURSEMENT_BATCH = 100;
export const MAX_DISBURSEMENT_REFERENCE = 64;
export const MAX_DISBURSEMENT_REASON = 500;

export const DISBURSEMENT_STATUS_LABEL: Record<DisbursementStatus, string> = {
  PAID: "Paid",
  FAILED: "Failed",
  REVERSED: "Reversed",
};

export const DISBURSEMENT_STATE_LABEL: Record<DisbursementState, string> = {
  PENDING: "Not paid",
  PART_PAID: "Part paid",
  PAID: "Paid",
};

export const DISBURSEMENT_EXCEPTION_LABEL: Record<DisbursementException, string> = {
  FAILED: "Payment failed",
  REVERSED: "Payment reversed",
  PART_PAID: "Part paid",
};

/** What the bank owes the person: gross and earnings, less unpaid leave and deductions. The one definition of net pay. */
export function netPayPaise(parts: {
  grossPaise: number;
  earningsPaise: number;
  unpaidLeavePaise: number;
  deductionsPaise: number;
}): number {
  return parts.grossPaise + parts.earningsPaise - parts.unpaidLeavePaise - parts.deductionsPaise;
}

/** The state of a payslip from what was paid against its net. A payslip with no net pay owes nothing, so it is PAID. */
export function disbursementStateOf(netPaise: number, disbursedPaise: number): DisbursementState {
  if (netPaise <= 0) return "PAID";
  if (disbursedPaise <= 0) return "PENDING";
  return disbursedPaise >= netPaise ? "PAID" : "PART_PAID";
}

/**
 * Why a payslip needs attention, or null. A fully paid payslip never does; a reversal outranks a failure, and both
 * outrank a part payment. A payslip nobody has tried to pay yet is not an exception, only unpaid.
 */
export function disbursementExceptionOf(parts: {
  state: DisbursementState;
  failedCount: number;
  reversedCount: number;
}): DisbursementException | null {
  if (parts.state === "PAID") return null;
  if (parts.reversedCount > 0) return "REVERSED";
  if (parts.failedCount > 0) return "FAILED";
  return parts.state === "PART_PAID" ? "PART_PAID" : null;
}

/** The layouts the bank bulk-transfer file can be written in (T-1221, D-1122). GENERIC is the all-purpose CSV with a totals row. */
export const BANK_FILE_LAYOUTS = ["GENERIC", "HDFC", "ICICI", "SBI"] as const;
export type BankFileLayout = (typeof BANK_FILE_LAYOUTS)[number];
export const BANK_FILE_LAYOUT_LABEL: Record<BankFileLayout, string> = {
  GENERIC: "Generic CSV (any bank)",
  HDFC: "HDFC Bank NEFT/RTGS upload",
  ICICI: "ICICI Bank bulk payment",
  SBI: "SBI bulk payment",
};
