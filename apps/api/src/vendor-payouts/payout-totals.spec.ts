import type { Prisma } from '../generated/prisma/client.js';
import { eligibilityWhere } from './commission-engine.js';
import { approvalTotals, commissionTotals } from './payout-totals.js';

const fields = {} as Prisma.InvoiceFieldRefs;

type Db = Parameters<typeof approvalTotals>[0];

/** A db whose `aggregate` answers each call with the next of `sums` (count and the three money sums). */
function dbWith(sums: Array<[number, number, number, number]>) {
  const aggregate = vi.fn();
  for (const [count, amount, adjustment, paid] of sums) {
    aggregate.mockResolvedValueOnce({
      _count: { _all: count },
      _sum: {
        amountPaise: amount,
        adjustmentPaise: adjustment,
        paidPaise: paid,
      },
    });
  }
  return { db: { vendorPayout: { aggregate } } as unknown as Db, aggregate };
}

describe('approvalTotals', () => {
  it('counts and sums what is still owed for each open approval state, in order', async () => {
    const { db, aggregate } = dbWith([
      [1, 5_000_000, 0, 0],
      [2, 10_000_000, -500_000, 1_000_000],
      [3, 15_000_000, 0, 0],
      [4, 20_000_000, 100_000, 0],
    ]);
    const totals = await approvalTotals(db, {}, '2026-11-05', fields, []);
    expect(totals).toEqual({
      pendingCount: 1,
      pendingPaise: 5_000_000,
      eligibleCount: 2,
      eligiblePaise: 8_500_000,
      approvedCount: 3,
      approvedPaise: 15_000_000,
      heldCount: 4,
      heldPaise: 20_100_000,
    });
    expect(aggregate).toHaveBeenCalledTimes(4);
    const [first] = aggregate.mock.calls[0] as [
      { where: { AND: Array<Record<string, unknown>> } },
    ];
    expect(first.where.AND[1]).toMatchObject({ status: 'DUE', heldAt: null });
  });

  it('reads a group with no rows as zero', async () => {
    const empty = { _count: { _all: 0 }, _sum: {} };
    const aggregate = vi.fn().mockResolvedValue(empty);
    const db = { vendorPayout: { aggregate } } as unknown as Db;
    expect(await approvalTotals(db, {}, '2026-11-05', fields, [])).toEqual({
      pendingCount: 0,
      pendingPaise: 0,
      eligibleCount: 0,
      eligiblePaise: 0,
      approvedCount: 0,
      approvedPaise: 0,
      heldCount: 0,
      heldPaise: 0,
    });
  });
});

describe('commissionTotals', () => {
  it('splits the due payouts into eligible, upcoming and blocked, in order', async () => {
    const { db, aggregate } = dbWith([
      [2, 10_000_000, 0, 0],
      [1, 5_000_000, 0, 2_000_000],
      [3, 9_000_000, -1_000_000, 0],
    ]);
    expect(await commissionTotals(db, {}, '2026-11-05', fields, [])).toEqual({
      eligibleCount: 2,
      eligiblePaise: 10_000_000,
      upcomingCount: 1,
      upcomingPaise: 3_000_000,
      blockedCount: 3,
      blockedPaise: 8_000_000,
    });
    expect(aggregate).toHaveBeenCalledTimes(3);
  });

  it('passes the payouts their seat releases to the same where as the list filter (T-2545)', async () => {
    const { db, aggregate } = dbWith([
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    await commissionTotals(db, {}, '2026-11-05', fields, ['p-1']);
    expect(aggregate.mock.calls[0][0].where.AND[1]).toEqual(
      eligibilityWhere('ELIGIBLE', '2026-11-05', fields, ['p-1']),
    );
  });
});
