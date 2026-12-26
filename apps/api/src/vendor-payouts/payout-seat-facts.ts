import {
  earlierLinksOf,
  owedSeatLine,
  maybeCreditedLineIds,
  seatLinksOf,
  type SeatJoining,
} from '../common/seat-invoice-line.js';
import type { Prisma } from '../generated/prisma/client.js';
import { creditedLineIds } from '../invoices/replacement-billing.js';
import { clientOwesNothingWhere } from './commission-engine.js';

/** The database reads of `seatFacts`. */
export type SeatFactsDb = Pick<
  Prisma.TransactionClient,
  'vendorPayout' | 'invoiceLine'
>;

/** What a payout row cannot say of its seat by itself (T-2545, D-22545). */
export type SeatFacts = {
  /** Client lines a replacement credit note covers (`creditedLineIds`): `seatLine` passes over them. */
  credited: ReadonlySet<string>;
  /** Payouts whose client owes nothing for the seat, so they do not wait for the client. */
  waived: ReadonlySet<string>;
};

type OwedLine = {
  id: string;
  invoice: { totalPaise: number; offsetPaise: number };
};

/**
 * The client lines of these seats that a replacement credit note covers (`creditedLineIds`, T-2545), on an
 * invoice paid in full too. One read, which only invoices with such a note answer; none while nobody is billed.
 */
export async function creditedSeatLines(
  db: Pick<SeatFactsDb, 'invoiceLine'>,
  joinings: readonly SeatJoining<OwedLine>[],
): Promise<Set<string>> {
  const ids = [...new Set(joinings.flatMap(maybeCreditedLineIds))];
  return new Set(
    ids.length > 0 ? await creditedLineIds(db, { id: { in: ids } }) : [],
  );
}

/** A payout row as `seatFacts` reads it; `joining` has the whole seat's client lines (`seatLines`), with their ids. */
export type SeatFactsRow = {
  id: string;
  status: string;
  liabilities: readonly { status: string }[];
  /** `KEPT_WHOLE_EVENTS`: the drop rule took nothing off, which settles the drop as an approved liability does (T-2546). */
  events: readonly { id: string }[];
  joining: SeatJoining<OwedLine>;
};

/**
 * The seat facts of payouts already read in the caller's scope, by one page or batch (T-2545): the one source for the
 * lists, approve, pay, the figures and the vendor's portal, the row side of `eligibilityWhere`. It reads the credit
 * notes of the billed seats once, and asks for owed fees only when a row's drop is settled (an
 * approved liability, or a rule that took nothing off, T-2546) on a seat with no owed client line. A payout whose terms do not
 * wait for the client is asked about too: a credited invoice must not cap it.
 */
export async function seatFacts(
  db: SeatFactsDb,
  rows: readonly SeatFactsRow[],
): Promise<SeatFacts> {
  const credited = await creditedSeatLines(
    db,
    rows.map((row) => row.joining),
  );
  const settled = rows.filter(
    (row) =>
      row.status === 'DUE' &&
      (row.liabilities.some((l) => l.status === 'APPROVED') ||
        row.events.length > 0) &&
      !owedSeatLine(row.joining, credited),
  );
  if (settled.length === 0) return { credited, waived: new Set() };
  const waived = await db.vendorPayout.findMany({
    where: {
      AND: [
        { id: { in: settled.map((row) => row.id) } },
        clientOwesNothingWhere(
          Math.max(...settled.map((row) => seatLinksOf(row.joining))),
          Math.max(...settled.map((row) => earlierLinksOf(row.joining))),
        ),
      ],
    },
    select: { id: true },
    take: settled.length,
  });
  return { credited, waived: new Set(waived.map((row) => row.id)) };
}
