import type { VendorPayoutBucket } from '@fa/shared';
import { lineOfJoiningWhere } from '../common/seat-invoice-line.js';
import type { Prisma } from '../generated/prisma/client.js';
import { SEAT_DECIDES_WHERE } from './commission-engine.js';
import {
  EARNINGS_SELECT,
  earningsPayouts,
  PAYABLE_BATCH,
} from './payout-earnings-read.js';
import { payoutStanding } from './payout-earnings.js';
import type { SeatFactsDb } from './payout-seat-facts.js';

/** A live client invoice line that has a receipt: only then can a payout that waits for the client be released. */
const RECEIVED_LINE = {
  archivedAt: null,
  invoice: { payments: { some: { archivedAt: null } } },
} as const satisfies Prisma.InvoiceLineWhereInput;

/**
 * Every payout that can be payable: unpaid, not held, and with a client receipt, no need to wait for one, or a seat that
 * decides it (T-2545). Only a first cut: `payoutStanding` decides. The due notices read it too.
 */
export const MAY_BE_PAYABLE: Prisma.VendorPayoutWhereInput = {
  status: 'DUE',
  heldAt: null,
  OR: [
    { needsClientPaid: false },
    { joining: lineOfJoiningWhere(RECEIVED_LINE) },
    SEAT_DECIDES_WHERE,
  ],
};

/**
 * The payouts under `scope` that are Due and Overdue on `today` (`YYYY-MM-DD`), by `payoutStanding`: the status each row
 * and the vendor's portal show (T-2507c). A payout still waiting for the client or its replacement period is in neither. Read in id batches, so the
 * answer never depends on a page.
 */
export async function payablePayoutIds(
  db: SeatFactsDb,
  scope: Prisma.VendorPayoutWhereInput,
  today: string,
): Promise<{ DUE: string[]; OVERDUE: string[] }> {
  const ids: { DUE: string[]; OVERDUE: string[] } = { DUE: [], OVERDUE: [] };
  let cursor: string | undefined;
  for (;;) {
    const rows = await db.vendorPayout.findMany({
      where: { AND: [scope, MAY_BE_PAYABLE] },
      select: EARNINGS_SELECT,
      orderBy: { id: 'asc' },
      take: PAYABLE_BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const payouts = await earningsPayouts(db, rows);
    for (const [i, payout] of payouts.entries()) {
      const { bucket } = payoutStanding(payout, today);
      if (bucket === 'DUE' || bucket === 'OVERDUE')
        ids[bucket].push(rows[i].id);
    }
    if (rows.length < PAYABLE_BATCH) return ids;
    cursor = rows[rows.length - 1].id;
  }
}

/** Pending approval: unpaid, not approved, not held (the approval states `PENDING` and `ELIGIBLE`). */
export const PENDING_APPROVAL_WHERE = {
  status: 'DUE',
  approvedAt: null,
  heldAt: null,
} as const satisfies Prisma.VendorPayoutWhereInput;

/** On hold: unpaid and held. */
export const HELD_WHERE = {
  status: 'DUE',
  heldAt: { not: null },
} as const satisfies Prisma.VendorPayoutWhereInput;

/**
 * Expected (T-2508): every other unpaid payout, so Expected, Due, Overdue and On hold add up to Unpaid. `payable` is
 * `payablePayoutIds` of the same scope and day.
 */
export function expectedWhere(payable: {
  DUE: string[];
  OVERDUE: string[];
}): Prisma.VendorPayoutWhereInput {
  return {
    status: 'DUE',
    heldAt: null,
    id: { notIn: [...payable.DUE, ...payable.OVERDUE] },
  };
}

export const RELEASED_WHERE = {
  status: 'PAID',
} as const satisfies Prisma.VendorPayoutWhereInput;

/**
 * The `where` of one of the dashboard card's payout counts (T-2311, FLOW-050; `VENDOR_PAYOUT_BUCKETS`) for the
 * `bucket` filter of `GET /vendor-payouts`: the same definitions as the overview counts, so a count opens exactly its rows.
 */
export async function payoutBucketWhere(
  db: SeatFactsDb,
  scope: Prisma.VendorPayoutWhereInput,
  bucket: VendorPayoutBucket,
  today: string,
): Promise<Prisma.VendorPayoutWhereInput> {
  switch (bucket) {
    case 'PENDING_APPROVAL':
      return PENDING_APPROVAL_WHERE;
    case 'DUE':
    case 'OVERDUE':
      return { id: { in: (await payablePayoutIds(db, scope, today))[bucket] } };
    case 'EXPECTED':
      return expectedWhere(await payablePayoutIds(db, scope, today));
    case 'HELD':
      return HELD_WHERE;
    case 'RELEASED':
      return RELEASED_WHERE;
  }
}
