import type { Prisma } from '../generated/prisma/client.js';

/**
 * An invoice line in force (T-2464, D-22464a): not archived, on an invoice that is not void. A placement with one is
 * billed: the Billed badge and filter read it, its billing days can no longer change (`ALREADY_BILLED`), and billing its
 * replacement in full needs a confirmation (T-2506, D-22506).
 */
export const IN_FORCE_INVOICE_LINE = {
  archivedAt: null,
  invoice: { status: { not: 'VOID' } },
} satisfies Prisma.InvoiceLineWhereInput;
