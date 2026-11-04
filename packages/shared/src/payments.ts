/** How a client paid an invoice (T-502, D-039). The API's Prisma enum `PaymentMethod` uses this list. */
export const PAYMENT_METHODS = ["BANK_TRANSFER", "UPI", "CHEQUE", "CASH", "OTHER"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  BANK_TRANSFER: "Bank transfer",
  UPI: "UPI",
  CHEQUE: "Cheque",
  CASH: "Cash",
  OTHER: "Other",
};

/** Most invoices one allocation request may name (T-859, D-243). */
export const MAX_RECEIPT_ALLOCATIONS = 50;
