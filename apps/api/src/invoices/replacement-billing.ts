import { IN_FORCE_INVOICE_LINE } from '../common/in-force-invoice-line.js';
import type { InvoiceNoteReason } from '../generated/prisma/enums.js';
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

/**
 * The credit notes of an invoice that can end what a candidate's line owes, as `credited` reads them (T-2524, T-2545d): a
 * replacement credit, and a cancellation, which credits the whole invoice. The billing guard, the vendor payouts and the
 * incentive receipts all read them through this.
 */
export const LINE_CREDIT_NOTES = {
  where: { kind: 'CREDIT', reason: { in: ['REPLACEMENT', 'CANCELLATION'] } },
  select: { reason: true, subtotalPaise: true, invoiceLineId: true },
} satisfies Prisma.Invoice$creditDebitNotesArgs;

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
        creditDebitNotes: LINE_CREDIT_NOTES,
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
    creditDebitNotes: {
      reason: InvoiceNoteReason;
      subtotalPaise: number;
      invoiceLineId: string | null;
    }[];
    lines: { id: string; feePaise: number }[];
  };
};

/**
 * Whether the invoice's credit notes cover this placement's fee (taxable value). A CANCELLATION credits the whole invoice
 * (`InvoiceNotesService` takes no amount and no candidate for one), so every line on it is credited (T-2545d, D-22551), also
 * one of a candidate who stayed. Otherwise the REPLACEMENT notes decide. A note that names a line
 * (T-2524) counts for that line only, however large. The notes that name none (raised before T-2524) prove a placement
 * credited only when they reach what the named notes left uncredited of every line they could be for (`CREDITABLE_LINE`);
 * anything less leaves the warning on, and the raiser confirms. The incentive receipts of a filled seat ask the same
 * (`incentives/seat-earner.ts`, T-2544).
 */
export function credited(line: CreditedLine): boolean {
  const { creditDebitNotes: notes, lines } = line.invoice;
  if (notes.some((note) => note.reason === 'CANCELLATION')) return true;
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

/** Lines read per batch by `creditedLineIds`. */
const CREDITED_BATCH = 500;

/**
 * The ids of the lines under `where` that a credit note covers (`credited`, T-2545, D-22545): what the client
 * no longer owes on an invoice that may still bill other candidates. Prisma cannot compare a sum of notes in a `where`, so
 * the seat's reads and filters (`common/seat-invoice-line.ts`) take these ids. Only a line a note could be for counts
 * (`CREDITABLE_LINE`), so an unnamed note never clears a candidate who stayed; a cancelled invoice bills nobody. The caller bounds `where` to its agency, or
 * to the ids of lines it has read. Read in batches: few invoices have such a note.
 */
export async function creditedLineIds(
  db: Pick<Prisma.TransactionClient, 'invoiceLine'>,
  where: Prisma.InvoiceLineWhereInput,
): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const lines = await db.invoiceLine.findMany({
      where: {
        AND: [
          where,
          IN_FORCE_INVOICE_LINE,
          {
            OR: [
              {
                AND: [
                  CREDITABLE_LINE,
                  {
                    invoice: {
                      creditDebitNotes: {
                        some: { kind: 'CREDIT', reason: 'REPLACEMENT' },
                      },
                    },
                  },
                ],
              },
              {
                invoice: {
                  creditDebitNotes: {
                    some: { kind: 'CREDIT', reason: 'CANCELLATION' },
                  },
                },
              },
            ],
          },
        ],
      },
      select: BILLED_LINE_SELECT.select,
      orderBy: { id: 'asc' },
      take: CREDITED_BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    ids.push(...lines.filter(credited).map((line) => line.id));
    if (lines.length < CREDITED_BATCH) return ids;
    cursor = lines[lines.length - 1].id;
  }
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
