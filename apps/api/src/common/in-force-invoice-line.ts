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

/**
 * The fee a billed placement was invoiced at (T-2522, D-22522): the line behind the Billed badge, so a row that reads
 * Billed shows the amount on its invoice whatever the client's terms or the CTC became since.
 */
export const BILLED_FEE_LINE = {
  where: IN_FORCE_INVOICE_LINE,
  select: { feePaise: true },
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/**
 * A placement that is billed (T-2480, T-2508): an invoice line in force on the submission (a client billed per selection)
 * or on its joining (per joining). Lineups and Joinings read this one rule for the Billed badge, its filter and the
 * billing-days lock, as the raise does. Neither holds a scope builder, so `OR` is safe here.
 */
export const BILLED_SUBMISSION: Prisma.SubmissionWhereInput = {
  OR: [
    { invoiceLines: { some: IN_FORCE_INVOICE_LINE } },
    { joining: { invoiceLines: { some: IN_FORCE_INVOICE_LINE } } },
  ],
};

/** `BILLED_SUBMISSION` for a joining. */
export const BILLED_JOINING: Prisma.JoiningWhereInput = {
  submission: BILLED_SUBMISSION,
};
