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
 * A submission whose placement a REPLACEMENT credit note could be for: it dropped, or it has a replacement case in any status. An open or
 * cancelled case counts too: a client who got no replacement is owed a credit.
 */
const COULD_BE_CREDITED = {
  OR: [{ stage: 'DROPPED' }, { joining: { replacementCases: { some: {} } } }],
} satisfies Prisma.SubmissionWhereInput;

/**
 * An invoice line a REPLACEMENT credit note could be for, billed per joining or per selection. A new note picks its line
 * from these (`InvoiceNotesService`, T-2524), so the note and `credited` cannot disagree.
 */
export const CREDITABLE_LINE = {
  archivedAt: null,
  OR: [
    { joining: { submission: COULD_BE_CREDITED } },
    { submission: COULD_BE_CREDITED },
  ],
} satisfies Prisma.InvoiceLineWhereInput;

const BILLED_LINE_SELECT = {
  where: IN_FORCE_INVOICE_LINE,
  take: 1,
  select: {
    id: true,
    candidateName: true,
    feePaise: true,
    invoice: {
      select: {
        number: true,
        creditDebitNotes: {
          where: { kind: 'CREDIT', reason: 'REPLACEMENT' },
          select: { subtotalPaise: true, invoiceLineId: true },
        },
        // At most MAX_INVOICE_LINES: every line this invoice's replacement credit notes could be for.
        lines: { where: CREDITABLE_LINE, select: { id: true, feePaise: true } },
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

/** What `credited` reads of a line: its fee, its invoice's credit notes and the lines they could be for. */
type CreditedLine = {
  id: string;
  feePaise: number;
  invoice: {
    creditDebitNotes: { subtotalPaise: number; invoiceLineId: string | null }[];
    lines: { id: string; feePaise: number }[];
  };
};

/**
 * Whether the invoice's REPLACEMENT credit notes cover this placement's fee (taxable value). A note that names a line
 * (T-2524) counts for that line only, however large. The notes that name none (raised before T-2524) prove a placement
 * credited only when they reach what the named notes left uncredited of every line they could be for (`CREDITABLE_LINE`);
 * anything less leaves the warning on, and the raiser confirms. The incentive receipts of a filled seat ask the same
 * (`incentives/seat-earner.ts`, T-2544).
 */
export function credited(line: CreditedLine): boolean {
  const { creditDebitNotes: notes, lines } = line.invoice;
  const notedFor = (lineId: string | null) =>
    notes
      .filter((note) => note.invoiceLineId === lineId)
      .reduce((sum, note) => sum + note.subtotalPaise, 0);
  const left = ({ id, feePaise }: { id: string; feePaise: number }) =>
    Math.max(feePaise - notedFor(id), 0);
  if (left(line) === 0) return true;
  const unnamed = notedFor(null);
  return (
    unnamed > 0 && unnamed >= lines.reduce((sum, each) => sum + left(each), 0)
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
