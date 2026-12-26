import type { Prisma } from '../generated/prisma/client.js';

/** The case that put a replacement in a dropped joining's seat; a joining has at most one that is not cancelled. */
const FILLED_SEAT = {
  status: 'FULFILLED',
} as const satisfies Prisma.ReplacementCaseWhereInput;

/**
 * The replacement's own client invoice lines, selected on the dropped joining it replaced (T-2533, D-22533): the seat's
 * payout and incentive stay on the dropped joining (D-1796), while the client may be billed on the replacement's. `line`
 * is the select of the joining's own `invoiceLines`; read both with `seatLine`.
 */
export function replacementLines<L extends Prisma.Joining$invoiceLinesArgs>(
  line: L,
) {
  return {
    where: FILLED_SEAT,
    select: {
      replacementJoining: {
        select: {
          invoiceLines: line,
          submission: { select: { invoiceLines: line } },
        },
      },
    },
    take: 1,
  };
}

type Lines<T> = { invoiceLines: T[]; submission: { invoiceLines: T[] } };

/**
 * The one client invoice line a seat's payout follows (T-2533): the joining's own (a joining line, else a selection line on
 * its submission), or the linked replacement's when the joining was never billed or its invoice was credited in full.
 */
export function seatLine<
  T extends { invoice: { totalPaise: number; offsetPaise: number } },
>(
  joining: Lines<T> & {
    replacementCases?: { replacementJoining: Lines<T> | null }[];
  },
): T | undefined {
  const own = joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
  if (own && own.invoice.offsetPaise < own.invoice.totalPaise) return own;
  const replacement = joining.replacementCases?.[0]?.replacementJoining;
  return (
    replacement?.invoiceLines[0] ??
    replacement?.submission.invoiceLines[0] ??
    own
  );
}

/** A joining whose seat has a client invoice line matching `line`: its own, or its linked replacement's (T-2533). */
export function seatLineWhere(
  line: Prisma.InvoiceLineWhereInput,
): Prisma.JoiningWhereInput {
  const own: Prisma.JoiningWhereInput[] = [
    { invoiceLines: { some: line } },
    { submission: { invoiceLines: { some: line } } },
  ];
  return {
    OR: [
      ...own,
      {
        replacementCases: {
          some: { ...FILLED_SEAT, replacementJoining: { OR: own } },
        },
      },
    ],
  };
}
