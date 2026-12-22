import type { Prisma } from '../generated/prisma/client.js';

/**
 * A debit note the client still owes on its own (D-972): not marked paid and not carried onto a later live invoice,
 * which collects it instead (D-1160). `receivables-aging.ts` says the same in SQL.
 */
export const UNPAID_DEBIT_NOTE = {
  kind: 'DEBIT',
  paidAt: null,
  carriedLines: { none: { archivedAt: null } },
} satisfies Prisma.InvoiceNoteWhereInput;
