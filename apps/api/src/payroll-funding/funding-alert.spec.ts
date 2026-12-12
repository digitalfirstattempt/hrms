import type { Caller } from '../cost-sheet/cost-sheet-sql.js';
import type { Prisma } from '../generated/prisma/client.js';
import { alertMonths, fundingShortages } from './funding-alert.js';

describe('alertMonths', () => {
  it('takes the work month whose payout day is inside the window', () => {
    expect(
      alertMonths({ today: '2026-10-03', payoutDay: 7, alertDays: 5 }),
    ).toEqual(['2026-09']);
  });

  it('is empty before the window opens and after the payout day has passed', () => {
    expect(
      alertMonths({ today: '2026-10-01', payoutDay: 7, alertDays: 5 }),
    ).toEqual([]);
    expect(
      alertMonths({ today: '2026-10-08', payoutDay: 7, alertDays: 5 }),
    ).toEqual([]);
  });

  it('includes the payout day itself', () => {
    expect(
      alertMonths({ today: '2026-10-07', payoutDay: 7, alertDays: 1 }),
    ).toEqual(['2026-09']);
  });

  it('crosses a year end', () => {
    expect(
      alertMonths({ today: '2027-01-04', payoutDay: 7, alertDays: 5 }),
    ).toEqual(['2026-12']);
  });

  it('can hold two months with a long window', () => {
    expect(
      alertMonths({ today: '2026-10-05', payoutDay: 7, alertDays: 33 }),
    ).toEqual(['2026-09', '2026-10']);
  });
});

const BOSS: Caller = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'b',
  role: 'BOSS',
  reportsToId: null,
};

function dbWith(...results: object[][]) {
  const queryRaw = vi.fn();
  for (const rows of results) queryRaw.mockResolvedValueOnce(rows);
  return {
    db: { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient,
    queryRaw,
  };
}
const sqlOf = (call: unknown[]) => call[0] as Prisma.Sql;

describe('fundingShortages', () => {
  const ctx = { today: '2026-10-05', payoutDay: 7, alertDays: 33 };

  it('runs no query and returns nothing when no month is inside the window', async () => {
    const { db, queryRaw } = dbWith();
    const out = await fundingShortages(
      db,
      BOSS,
      { today: '2026-10-01', payoutDay: 7, alertDays: 5 },
      3,
    );
    expect(out).toEqual({ total: 0, items: [] });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('returns zero and no items when the month has no shortage', async () => {
    const { db, queryRaw } = dbWith([]);
    const out = await fundingShortages(
      db,
      BOSS,
      { today: '2026-10-03', payoutDay: 7, alertDays: 5 },
    );
    expect(out).toEqual({ total: 0, items: [] });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('queries the report CTEs for uncovered shortages, biggest first, limited', async () => {
    const { db, queryRaw } = dbWith([
      { clientId: 'c1', clientName: 'Deepa Ltd', total: 1 },
    ]);
    await fundingShortages(
      db,
      BOSS,
      { today: '2026-10-03', payoutDay: 7, alertDays: 5 },
      3,
    );
    const sql = sqlOf(queryRaw.mock.calls[0]);
    expect(sql.sql).toContain('grouped AS');
    expect(sql.sql).toContain('COUNT(*) OVER ()');
    expect(sql.sql).toContain('WHERE "uncoveredPaise" > 0');
    expect(sql.sql).toContain(
      'ORDER BY "uncoveredPaise" DESC, "clientName", "clientId"',
    );
    expect(sql.values).toContain(BOSS.agencyId);
    expect(sql.values.at(-1)).toBe(3);
  });

  it('clamps the limit to at least 1 in the query', async () => {
    const { db, queryRaw } = dbWith([]);
    await fundingShortages(
      db,
      BOSS,
      { today: '2026-10-03', payoutDay: 7, alertDays: 5 },
      0,
    );
    expect(sqlOf(queryRaw.mock.calls[0]).values.at(-1)).toBe(1);
  });

  it('adds the totals of every month and fills the items soonest month first up to the limit', async () => {
    const { db, queryRaw } = dbWith(
      [
        { clientId: 'c1', clientName: 'A', total: 3 },
        { clientId: 'c2', clientName: 'B', total: 3 },
        { clientId: 'c3', clientName: 'C', total: 3 },
      ],
      [
        { clientId: 'c4', clientName: 'D', total: 2 },
        { clientId: 'c5', clientName: 'E', total: 2 },
      ],
    );
    const out = await fundingShortages(db, BOSS, ctx, 4);
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(out.total).toBe(5);
    expect(out.items).toEqual([
      { clientId: 'c1', clientName: 'A', month: '2026-09', payoutOn: '2026-10-07' },
      { clientId: 'c2', clientName: 'B', month: '2026-09', payoutOn: '2026-10-07' },
      { clientId: 'c3', clientName: 'C', month: '2026-09', payoutOn: '2026-10-07' },
      { clientId: 'c4', clientName: 'D', month: '2026-10', payoutOn: '2026-11-07' },
    ]);
    expect(out.items[0]).not.toHaveProperty('total');
  });

  it('still counts a later month when the first one has no shortage', async () => {
    const { db } = dbWith([], [{ clientId: 'c4', clientName: 'D', total: 1 }]);
    const out = await fundingShortages(db, BOSS, ctx, 5);
    expect(out.total).toBe(1);
    expect(out.items.map((i) => i.month)).toEqual(['2026-10']);
  });

  it('keeps counting the total after the limit is reached', async () => {
    const { db } = dbWith(
      [{ clientId: 'c1', clientName: 'A', total: 9 }],
      [{ clientId: 'c2', clientName: 'B', total: 4 }],
    );
    const out = await fundingShortages(db, BOSS, ctx, 1);
    expect(out.total).toBe(13);
    expect(out.items).toHaveLength(1);
  });
});
