/**
 * The vendor statement (T-853, F-120, D-237 to D-239): one read-only ledger per vendor over a date
 * range, built from the vendor's submissions, joinings, payouts and tickets. The API's line kinds
 * and the web's labels follow this list.
 *
 * - `SUBMISSION`, `JOINING`, `TICKET`: facts with no amount.
 * - `EARNING`: the commission raised for a placement (the payout amount), dated at the joining.
 * - `CANCELLATION`: a cancelled payout taken back off, dated when it was cancelled.
 * - `TDS`: tax withheld from a paid payout, dated at the payment.
 * - `PAYMENT`: the payout paid, net of TDS, dated at the payment.
 *
 * The running balance is what is owed to the vendor: earnings less cancellations, TDS and payments.
 */
export const VENDOR_STATEMENT_LINE_KINDS = [
  "SUBMISSION",
  "JOINING",
  "EARNING",
  "CANCELLATION",
  "TDS",
  "PAYMENT",
  "TICKET",
] as const;

export type VendorStatementLineKind = (typeof VENDOR_STATEMENT_LINE_KINDS)[number];

export const VENDOR_STATEMENT_LINE_KIND_LABEL: Record<VendorStatementLineKind, string> = {
  SUBMISSION: "Submitted",
  JOINING: "Joined",
  EARNING: "Earning",
  CANCELLATION: "Cancelled payout",
  TDS: "TDS withheld",
  PAYMENT: "Payment",
  TICKET: "Ticket",
};

/** The most lines one CSV export holds (D-239); a longer range asks for a shorter one. */
export const VENDOR_STATEMENT_EXPORT_MAX_ROWS = 5000;
