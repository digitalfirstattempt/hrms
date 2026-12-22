import { IN_FORCE_INVOICE_LINE } from '../common/in-force-invoice-line.js';
import type { Prisma } from '../generated/prisma/client.js';

/** The billed placement a replacement stands in for (T-2506, D-22506). */
export type ReplacementBilling = {
  /** The original's name as its invoice line prints it. */
  originalCandidateName: string;
  invoiceNumber: string;
  /** The original's line in force; the confirmed replacement line stores it. */
  lineId: string;
};

/**
 * A placement a REPLACEMENT credit note could be for: it dropped, or it has a replacement case in any status. An open or
 * cancelled case counts too: a client who got no replacement is owed a credit.
 */
const COULD_BE_CREDITED = {
  OR: [{ stage: 'DROPPED' }, { joining: { replacementCases: { some: {} } } }],
} satisfies Prisma.SubmissionWhereInput;

const BILLED_LINE_SELECT = {
  where: IN_FORCE_INVOICE_LINE,
  take: 1,
  select: {
    id: true,
    candidateName: true,
    invoice: {
      select: {
        number: true,
        creditDebitNotes: {
          where: { kind: 'CREDIT', reason: 'REPLACEMENT' },
          select: { subtotalPaise: true },
        },
        // At most MAX_INVOICE_LINES: every line this invoice's replacement credit notes could be for.
        lines: {
          where: {
            archivedAt: null,
            OR: [
              { joining: { submission: COULD_BE_CREDITED } },
              { submission: COULD_BE_CREDITED },
            ],
          },
          select: { feePaise: true },
        },
      },
    },
  },
} satisfies Prisma.InvoiceLineFindManyArgs;

const CASE_SELECT = {
  replacementJoiningId: true,
  originalJoiningId: true,
  originalJoining: {
    select: {
      invoiceLines: BILLED_LINE_SELECT,
      // Billed per selection (D-052): the line hangs on the submission.
      submission: { select: { invoiceLines: BILLED_LINE_SELECT } },
    },
  },
} satisfies Prisma.ReplacementCaseSelect;

type BilledLine = Prisma.InvoiceLineGetPayload<{
  select: typeof BILLED_LINE_SELECT.select;
}>;

/**
 * Whether the invoice's REPLACEMENT credit notes cover every placement on it they could be for (`COULD_BE_CREDITED`). A
 * note belongs to the invoice and names no candidate, so only a taxable value that reaches the fees of all of them proves
 * this one is credited; anything less leaves the warning on, and the raiser confirms.
 */
function credited({ invoice }: BilledLine): boolean {
  const sum = (amounts: number[]) => amounts.reduce((a, b) => a + b, 0);
  const notes = invoice.creditDebitNotes.map((note) => note.subtotalPaise);
  return (
    notes.length > 0 &&
    sum(notes) >= sum(invoice.lines.map((line) => line.feePaise))
  );
}

/**
 * The already billed placement each joining replaces, by joining id (T-2506, D-22506): shared by the billable list's mark
 * and the raise's guard. It walks the linked replacement cases (FULFILLED) from the replacement to its original, and on
 * up a chain, to the nearest one billed on a line in force and not credited for the replacement. A joining that replaces
 * nobody, or whose originals were never billed, voided or credited, has no entry. One read per chain level for all ids;
 * the caller passes ids it read under its own scope (a replacement is always at the same client as its original).
 */
export async function findReplacementBilling(
  db: Pick<Prisma.TransactionClient, 'replacementCase'>,
  joiningIds: string[],
): Promise<Map<string, ReplacementBilling>> {
  const found = new Map<string, ReplacementBilling>();
  const visited = new Set<string>();
  /** Each asked-for joining still being walked, and the placement its walk has reached. */
  let walks = joiningIds.map((id) => ({ id, at: id }));
  while (walks.length > 0) {
    const cases = await db.replacementCase.findMany({
      where: {
        status: 'FULFILLED',
        replacementJoiningId: { in: [...new Set(walks.map((w) => w.at))] },
      },
      select: CASE_SELECT,
    });
    const caseOf = new Map(cases.map((c) => [c.replacementJoiningId, c]));
    walks = walks.flatMap(({ id, at }) => {
      const link = caseOf.get(at);
      const step = `${id}:${at}`;
      if (!link || visited.has(step)) return [];
      visited.add(step);
      const { invoiceLines, submission } = link.originalJoining;
      const line = invoiceLines[0] ?? submission.invoiceLines[0];
      if (line && !credited(line)) {
        found.set(id, {
          originalCandidateName: line.candidateName,
          invoiceNumber: line.invoice.number,
          lineId: line.id,
        });
        return [];
      }
      return [{ id, at: link.originalJoiningId }];
    });
  }
  return found;
}
