/** What an invoice mail was for (T-511, D-099). T-517 sends the `REMINDER`; the Prisma enum `InvoiceEmailKind` uses this list. */
export const INVOICE_EMAIL_KINDS = ["INVOICE", "REMINDER"] as const;
export type InvoiceEmailKind = (typeof INVOICE_EMAIL_KINDS)[number];

export const INVOICE_EMAIL_KIND_LABEL: Record<InvoiceEmailKind, string> = {
  INVOICE: "Invoice",
  REMINDER: "Reminder",
};

/**
 * `SENT` means the mail relay accepted the message, not that the client received it (D-099). The
 * Prisma enum `InvoiceEmailStatus` uses this list.
 */
export const INVOICE_EMAIL_STATUSES = ["SENT", "FAILED"] as const;
export type InvoiceEmailStatus = (typeof INVOICE_EMAIL_STATUSES)[number];

export const INVOICE_EMAIL_STATUS_LABEL: Record<InvoiceEmailStatus, string> = {
  SENT: "Sent",
  FAILED: "Failed",
};
