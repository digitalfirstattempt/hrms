import { fromDbDate } from '../common/date-only.js';
import {
  owedSeatLine,
  seatLine,
  seatLines,
} from '../common/seat-invoice-line.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  KEPT_WHOLE_EVENTS,
  linePaid,
  SEAT_DECIDES_WHERE,
} from './commission-engine.js';
import {
  payoutStanding,
  type PayoutForEarnings,
  type PayoutStanding,
} from './payout-earnings.js';
import {
  seatFacts,
  type SeatFacts,
  type SeatFactsDb,
} from './payout-seat-facts.js';

/** Payouts read per batch while their standings are worked out. */
export const PAYABLE_BATCH = 500;

/** The placement's live client invoice with its receipts, for the release (T-1711). */
export const EARNINGS_LINE = {
  where: { archivedAt: null },
  select: {
    id: true,
    invoice: {
      select: {
        status: true,
        totalPaise: true,
        settledPaise: true,
        offsetPaise: true,
        payments: {
          where: { archivedAt: null },
          select: { receivedOn: true, amountPaise: true, tdsPaise: true },
          // Far more receipts than one invoice is paid in.
          take: 500,
        },
      },
    },
  },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/**
 * What the earnings buckets read of one payout (T-2155): the Payouts page's tiles and a submission's "Payout
 * eligible" step (T-2396) read the same columns, so they cannot disagree.
 */
export const EARNINGS_SELECT = {
  id: true,
  status: true,
  heldAt: true,
  kind: true,
  basisPoints: true,
  amountPaise: true,
  adjustmentPaise: true,
  paidPaise: true,
  dueOn: true,
  seatEligibleOn: true,
  replacementEndsOn: true,
  needsClientPaid: true,
  // The one live liability: a proposed one keeps the payout Expected (T-2508); an approved one's claw-back still to recover
  // counts in `adjustedPaise` (T-2304), and it may release the payout without client payment (`seatFacts`, T-2545).
  liabilities: {
    where: { status: { not: 'REJECTED' } },
    take: 1,
    select: { status: true, clawbackPaise: true, recoveredAt: true },
  },
  events: KEPT_WHOLE_EVENTS,
  joining: {
    select: {
      invoiceLines: EARNINGS_LINE,
      submission: { select: { invoiceLines: EARNINGS_LINE } },
      ...seatLines(EARNINGS_LINE),
    },
  },
} satisfies Prisma.VendorPayoutSelect;

export type EarningsRow = Prisma.VendorPayoutGetPayload<{
  select: typeof EARNINGS_SELECT;
}>;

/**
 * One `EARNINGS_SELECT` row as `addPayout` and `payoutStanding` read it: days as `YYYY-MM-DD`, the seat's one invoice
 * (`seatLine`). A payout whose client owes nothing for the seat (`facts.waived`) waits for no client payment and has none
 * to share.
 */
export function earningsPayout(
  row: EarningsRow,
  facts: SeatFacts,
): PayoutForEarnings {
  const waived = facts.waived.has(row.id);
  const line = waived ? undefined : seatLine(row.joining, facts.credited);
  const liability = row.liabilities[0];
  return {
    ...row,
    needsClientPaid: row.needsClientPaid && !waived,
    openClawbackPaise:
      liability?.status === 'APPROVED' && !liability.recoveredAt
        ? (liability.clawbackPaise ?? 0)
        : 0,
    liabilityOpen: liability?.status === 'PROPOSED',
    dueOn: fromDbDate(row.dueOn),
    seatEligibleOn: row.seatEligibleOn ? fromDbDate(row.seatEligibleOn) : null,
    replacementEndsOn: row.replacementEndsOn
      ? fromDbDate(row.replacementEndsOn)
      : null,
    invoice: line
      ? {
          totalPaise: line.invoice.totalPaise,
          offsetPaise: line.invoice.offsetPaise,
          receipts: line.invoice.payments.map((p) => ({
            receivedOn: fromDbDate(p.receivedOn),
            paise: p.amountPaise + p.tdsPaise,
          })),
        }
      : null,
  };
}

/** `earningsPayout` of each row, in order, with the seat facts of all of them read once (T-2545). */
export async function earningsPayouts(
  db: SeatFactsDb,
  rows: readonly EarningsRow[],
): Promise<PayoutForEarnings[]> {
  const facts = await seatFacts(db, rows);
  return rows.map((row) => earningsPayout(row, facts));
}

/** The seat's owed client line is on an invoice paid in full. */
function seatLinePaid(row: EarningsRow, facts: SeatFacts): boolean {
  const owed = owedSeatLine(row.joining, facts.credited);
  return owed !== undefined && linePaid(owed);
}

/**
 * The payouts under `scope` that only their seat can release (`SEAT_DECIDES_WHERE`) and that it does (T-2545, D-22545): its
 * owed line is paid, or the client owes nothing for it. For `eligibilityWhere` and the tiles, by the rule of the row.
 */
export async function seatPaidPayoutIds(
  db: SeatFactsDb,
  scope: Prisma.VendorPayoutWhereInput,
): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const rows = await db.vendorPayout.findMany({
      where: { AND: [scope, SEAT_DECIDES_WHERE] },
      select: EARNINGS_SELECT,
      orderBy: { id: 'asc' },
      take: PAYABLE_BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const facts = await seatFacts(db, rows);
    for (const row of rows) {
      if (facts.waived.has(row.id) || seatLinePaid(row, facts))
        ids.push(row.id);
    }
    if (rows.length < PAYABLE_BATCH) return ids;
    cursor = rows[rows.length - 1].id;
  }
}

/** What the seat of a payout says of it, whoever asks (T-2545): the row side of `eligibilityWhere`, and its release. */
export type PayoutSeat = {
  standing: PayoutStanding;
  /** Whether the payout waits for the client: its terms, unless the client owes nothing for the seat (`seatFacts`). */
  clientPaidRequired: boolean;
  /** The seat's owed client line is on an invoice paid in full. */
  clientPaid: boolean;
  /** The client owes nothing for the seat, so no client invoice caps or shows on the payout. */
  waived: boolean;
  /** Client lines of the page a replacement credit note covers, for `seatLine` over the caller's own invoice view. */
  credited: ReadonlySet<string>;
};

/**
 * The seat (`PayoutSeat`) of each payout in `ids` that `where` allows, by payout id. `ids` is one page, so the read is
 * bounded. The client invoice is read whoever asks: release is a fact of the payout, and only the bucket and day leave the
 * API.
 */
export async function readPayoutSeats(
  db: SeatFactsDb,
  where: Prisma.VendorPayoutWhereInput,
  ids: readonly string[],
  today: string,
): Promise<Map<string, PayoutSeat>> {
  if (ids.length === 0) return new Map();
  const rows = await db.vendorPayout.findMany({
    where: { AND: [where, { id: { in: [...ids] } }] },
    select: EARNINGS_SELECT,
  });
  const facts = await seatFacts(db, rows);
  return new Map(
    rows.map((row) => {
      const payout = earningsPayout(row, facts);
      return [
        row.id,
        {
          standing: payoutStanding(payout, today),
          clientPaidRequired: payout.needsClientPaid,
          clientPaid: seatLinePaid(row, facts),
          waived: facts.waived.has(row.id),
          credited: facts.credited,
        },
      ];
    }),
  );
}

/** The standing (`payoutStanding`) of each payout in `ids` that `where` allows (T-2412, T-2507), by payout id. */
export async function readPayoutStandings(
  db: SeatFactsDb,
  where: Prisma.VendorPayoutWhereInput,
  ids: readonly string[],
  today: string,
): Promise<Map<string, PayoutStanding>> {
  const seats = await readPayoutSeats(db, where, ids, today);
  return new Map([...seats].map(([id, seat]) => [id, seat.standing]));
}
