import type { Prisma } from '../generated/prisma/client.js';
import { MAX_SEAT_LINKS } from './seat-chain.js';

/** The case that put a replacement in a dropped joining's seat; a joining has at most one that is not cancelled. */
export const FILLED_SEAT = {
  status: 'FULFILLED',
} as const satisfies Prisma.ReplacementCaseWhereInput;

/** The replacement of a joining, read with `select`: one link of the seat. */
function filledBy<S extends Prisma.JoiningSelect>(select: S) {
  return {
    where: FILLED_SEAT,
    select: { replacementJoining: { select } },
    take: 1,
  } as const;
}

/**
 * The client invoice lines of everybody who took the seat after a dropped joining (T-2533, D-22533; the whole chain,
 * T-2545, D-22545): the seat's payout and incentive stay on the first joining (D-1796), while the client may be billed on
 * any later one. `line` is the select of the joining's own `invoiceLines`; read both with `seatLine`. It nests
 * `MAX_SEAT_LINKS` replacements, written out so Prisma can type them.
 */
export function replacementLines<L extends Prisma.Joining$invoiceLinesArgs>(
  line: L,
) {
  const own = {
    invoiceLines: line,
    submission: { select: { invoiceLines: line } },
  };
  const fifth = filledBy(own);
  const fourth = filledBy({ ...own, replacementCases: fifth });
  const third = filledBy({ ...own, replacementCases: fourth });
  const second = filledBy({ ...own, replacementCases: third });
  return filledBy({ ...own, replacementCases: second });
}

/** A joining read with its own lines and, through `replacementLines`, those of the joinings that followed it. */
export type SeatJoining<T> = {
  invoiceLines: T[];
  submission: { invoiceLines: T[] };
  replacementCases?: { replacementJoining: SeatJoining<T> | null }[];
};

type SeatLineRow = {
  id?: string;
  invoice: { totalPaise: number; offsetPaise: number };
};

/** The one line of each billed joining of the seat (a joining line, else a selection line), the latest joining last. */
function linesOfSeat<T>(joining: SeatJoining<T>): T[] {
  const lines: T[] = [];
  let at: SeatJoining<T> | null | undefined = joining;
  while (at) {
    const line = at.invoiceLines[0] ?? at.submission.invoiceLines[0];
    if (line) lines.push(line);
    at = at.replacementCases?.[0]?.replacementJoining;
  }
  return lines;
}

/** How many took the seat after `joining`, as far as `replacementLines` reads: the depth a `where` over it needs. */
export function seatLinksOf(joining: SeatJoining<unknown>): number {
  const next = joining.replacementCases?.[0]?.replacementJoining;
  return next ? 1 + seatLinksOf(next) : 0;
}

const creditedInFull = ({ invoice }: SeatLineRow) =>
  invoice.offsetPaise >= invoice.totalPaise;

const NONE: ReadonlySet<string> = new Set();

/**
 * The line the client still owes for the seat (T-2545): the latest billed joining's, passing over one whose invoice was
 * credited or written off in full and one a replacement credit note covers (`creditedLineIds`, its ids in `credited`).
 * Undefined when nobody of the seat is billed now.
 */
export function owedSeatLine<T extends SeatLineRow>(
  joining: SeatJoining<T>,
  credited: ReadonlySet<string> = NONE,
): T | undefined {
  return linesOfSeat(joining).findLast(
    (line) =>
      !creditedInFull(line) &&
      !(line.id !== undefined && credited.has(line.id)),
  );
}

/**
 * The one client invoice line a seat's payout follows (T-2533, T-2545): the line still owed (`owedSeatLine`), else the
 * latest one whose invoice was cleared in full, on which no more money comes in. A line credited by name on a shared
 * invoice is never the answer: that invoice's payments are for its other candidates.
 */
export function seatLine<T extends SeatLineRow>(
  joining: SeatJoining<T>,
  credited: ReadonlySet<string> = NONE,
): T | undefined {
  return (
    owedSeatLine(joining, credited) ??
    linesOfSeat(joining).findLast(creditedInFull)
  );
}

/**
 * The lines of the seat a replacement credit note may cover while their invoice still owes something: only these need
 * `creditedLineIds`, so a seat with no credit note costs no read.
 */
export function partlyCreditedLineIds(
  joining: SeatJoining<SeatLineRow>,
): string[] {
  return linesOfSeat(joining).flatMap((line) =>
    line.id !== undefined &&
    line.invoice.offsetPaise > 0 &&
    !creditedInFull(line)
      ? [line.id]
      : [],
  );
}

/** A joining whose seat has a joining matching `match`: itself, or anyone who took the seat after it. */
export function anyOfSeatWhere(
  match: Prisma.JoiningWhereInput,
  links: number = MAX_SEAT_LINKS,
): Prisma.JoiningWhereInput {
  if (links === 0) return match;
  return {
    OR: [
      match,
      {
        replacementCases: {
          some: {
            ...FILLED_SEAT,
            replacementJoining: anyOfSeatWhere(match, links - 1),
          },
        },
      },
    ],
  };
}

/** A joining billed on a line matching `line`: its own, or the selection line of its submission. */
export function lineOfJoiningWhere(
  line: Prisma.InvoiceLineWhereInput,
): Prisma.JoiningWhereInput {
  return {
    OR: [
      { invoiceLines: { some: line } },
      { submission: { invoiceLines: { some: line } } },
    ],
  };
}
