import type { Prisma } from '../generated/prisma/client.js';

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

/** The dropped joining this one replaced, read with `select`: one link back. Only a FULFILLED case names a replacement. */
function replacedBefore<S extends Prisma.JoiningSelect>(select: S) {
  return { select: { originalJoining: { select } } } as const;
}

/**
 * The client invoice lines of everybody who held the seat before a replacement (T-2545, D-22545): the client may have
 * been billed on the dropped joining and never again. The mirror of `replacementLines`, as deep.
 */
function replacedLines<L extends Prisma.Joining$invoiceLinesArgs>(line: L) {
  const own = {
    invoiceLines: line,
    submission: { select: { invoiceLines: line } },
  };
  const fifth = replacedBefore(own);
  const fourth = replacedBefore({ ...own, replacementFor: fifth });
  const third = replacedBefore({ ...own, replacementFor: fourth });
  const second = replacedBefore({ ...own, replacementFor: third });
  return replacedBefore({ ...own, replacementFor: second });
}

/**
 * The client invoice lines of the other joinings of a seat, before and after this one: spread it in a payout's `joining`
 * select, next to the joining's own lines. A payout may stand on any joining of the seat (T-2545).
 */
export function seatLines<L extends Prisma.Joining$invoiceLinesArgs>(line: L) {
  return {
    replacementCases: replacementLines(line),
    replacementFor: replacedLines(line),
  };
}

type OwnLines<T> = {
  invoiceLines: T[];
  submission: { invoiceLines: T[] };
};

type EarlierJoining<T> = OwnLines<T> & {
  replacementFor?: { originalJoining: EarlierJoining<T> } | null;
};

/** A joining read with its own lines and, through `seatLines` (or `replacementLines`), those of the rest of its seat. */
export type SeatJoining<T> = EarlierJoining<T> & {
  replacementCases?: { replacementJoining: SeatJoining<T> | null }[];
};

type SeatLineRow = {
  id?: string;
  invoice: { totalPaise: number; offsetPaise: number };
};

/** A joining's one line: a joining line, else a selection line. */
const ownLine = <T>(joining: OwnLines<T>): T[] =>
  [...joining.invoiceLines, ...joining.submission.invoiceLines].slice(0, 1);

/** The line of each billed joining from this one on, the latest joining last. */
function linesFrom<T>(joining: SeatJoining<T>): T[] {
  const next = joining.replacementCases?.[0]?.replacementJoining;
  return [...ownLine(joining), ...(next ? linesFrom(next) : [])];
}

/** The line of each billed joining before this one, the earliest first. */
function linesBefore<T>(joining: EarlierJoining<T>): T[] {
  const before = joining.replacementFor?.originalJoining;
  return before ? [...linesBefore(before), ...ownLine(before)] : [];
}

/** The line of each billed joining of the whole seat, the latest joining last. */
const linesOfSeat = <T>(joining: SeatJoining<T>): T[] => [
  ...linesBefore(joining),
  ...linesFrom(joining),
];

/** How many held the seat before `joining`, as far as `seatLines` reads. */
export function earlierLinksOf(joining: EarlierJoining<unknown>): number {
  const before = joining.replacementFor?.originalJoining;
  return before ? 1 + earlierLinksOf(before) : 0;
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
 * latest one from this joining on whose invoice was cleared in full, on which no more money comes in: an earlier joining's
 * cleared invoice says nothing of a replacement not billed yet. A line credited by name on a shared
 * invoice is never the answer: that invoice's payments are for its other candidates.
 */
export function seatLine<T extends SeatLineRow>(
  joining: SeatJoining<T>,
  credited: ReadonlySet<string> = NONE,
): T | undefined {
  return (
    owedSeatLine(joining, credited) ??
    linesFrom(joining).findLast(creditedInFull)
  );
}

/**
 * The lines of the seat a replacement credit note may cover, for `creditedLineIds`: every one whose invoice is not cleared
 * in full. `offsetPaise` cannot narrow it: a credit on an invoice already paid is held or refunded, so its offset stays 0
 * while the client's money went back (T-2545).
 */
export function maybeCreditedLineIds(
  joining: SeatJoining<SeatLineRow>,
): string[] {
  return linesOfSeat(joining).flatMap((line) =>
    line.id !== undefined && !creditedInFull(line) ? [line.id] : [],
  );
}

/**
 * A joining whose seat has a joining matching `match`: itself, anyone up to `links` after it, or up to `earlier` before.
 */
export function anyOfSeatWhere(
  match: Prisma.JoiningWhereInput,
  links: number,
  earlier = 0,
): Prisma.JoiningWhereInput {
  if (earlier > 0) {
    return {
      OR: [
        anyOfSeatWhere(match, links),
        {
          replacementFor: {
            originalJoining: anyOfSeatWhere(match, 0, earlier - 1),
          },
        },
      ],
    };
  }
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
