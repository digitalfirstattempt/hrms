/**
 * The vendor statement (T-853, F-120, D-237 to D-239): one read-only ledger per vendor over a date
 * range, built from the vendor's submissions, joinings, payouts and tickets. The API's line kinds
 * and the web's labels follow this list.
 *
 * - `SUBMISSION`, `JOINING`, `TICKET`: facts with no amount.
 * - `EARNING`: the commission raised for a placement (the payout amount), dated at the joining.
 * - `ADJUSTMENT`: a signed correction to a payout (T-852, D-255), dated when it was made; an addition counts
 *   with the earnings, a deduction with the deductions.
 * - `CANCELLATION`: a cancelled payout taken back off, dated when it was cancelled.
 * - `TDS`: tax withheld from a paid payout, dated at the payment.
 * - `LIABILITY`: the claw-back part of an approved replacement liability (T-851, D-351): money the vendor owes back
 *   because a placed candidate left inside the replacement period after the payout was paid, dated when it was approved.
 *   The part that could still be held back is an `ADJUSTMENT` line. `RECOVERY`: a claw-back received, dated at the recovery.
 * - `PAYMENT`: one payment against a payout (part or whole), net of TDS, dated at the payment. A reversed
 *   payment is not a line.
 *
 * The running balance is what is owed to the vendor: earnings less cancellations, TDS and payments.
 */
export const VENDOR_STATEMENT_LINE_KINDS = [
  "SUBMISSION",
  "JOINING",
  "EARNING",
  "ADJUSTMENT",
  "CANCELLATION",
  "TDS",
  "PAYMENT",
  "LIABILITY",
  "RECOVERY",
  "TICKET",
] as const;

export type VendorStatementLineKind = (typeof VENDOR_STATEMENT_LINE_KINDS)[number];

export const VENDOR_STATEMENT_LINE_KIND_LABEL: Record<VendorStatementLineKind, string> = {
  SUBMISSION: "Submitted",
  JOINING: "Joined",
  EARNING: "Earning",
  ADJUSTMENT: "Adjustment",
  CANCELLATION: "Cancelled payout",
  TDS: "TDS withheld",
  PAYMENT: "Payment",
  LIABILITY: "Replacement liability",
  RECOVERY: "Claw-back recovered",
  TICKET: "Ticket",
};

/** The most lines one CSV export holds (D-239); a longer range asks for a shorter one. */
export const VENDOR_STATEMENT_EXPORT_MAX_ROWS = 5000;
