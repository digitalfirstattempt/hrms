import type { Prisma } from '../generated/prisma/client.js';
import { BILLABLE_JOINING_SQL } from './billable-page.js';
import {
  BLOCKED_COUNT_CAP,
  billingDueIds,
  billingDuePage,
} from './billing-due-page.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOSS = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: id(1),
  role: 'BOSS' as const,
};

describe('billingDuePage', () => {
  let queryRaw: ReturnType<typeof vi.fn>;
  let db: Prisma.TransactionClient;

  beforeEach(() => {
    queryRaw = vi.fn();
    db = { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient;
  });

  const base = { skip: 0, take: 10, today: '2026-11-01' };

  it('lists a joining dropped outside the replacement period, as the billable list does (D-22470)', async () => {
    queryRaw.mockResolvedValueOnce([]);
    await billingDuePage(db, BOSS, base);
    const items = queryRaw.mock.calls[0][1] as Prisma.Sql;
    expect(items.sql.replace(/\s+/g, ' ')).toContain(
      BILLABLE_JOINING_SQL.sql.replace(/\s+/g, ' '),
    );
  });

  it('counts both statuses, totals them and reads the page ids in order', async () => {
    queryRaw
      .mockResolvedValueOnce([
        { status: 'DUE', n: 2 },
        { status: 'UPCOMING', n: 3 },
      ])
      .mockResolvedValueOnce([{ id: id(10) }, { id: id(11) }]);
    expect(await billingDuePage(db, BOSS, base)).toEqual({
      ids: [id(10), id(11)],
      total: 5,
      counts: { DUE: 2, UPCOMING: 3 },
    });
  });

  it('totals only the filtered status but keeps both counts', async () => {
    queryRaw
      .mockResolvedValueOnce([
        { status: 'DUE', n: 2 },
        { status: 'UPCOMING', n: 3 },
      ])
      .mockResolvedValueOnce([{ id: id(12) }]);
    const result = await billingDuePage(db, BOSS, {
      ...base,
      status: 'UPCOMING',
    });
    expect(result.total).toBe(3);
    expect(result.counts).toEqual({ DUE: 2, UPCOMING: 3 });
  });

  it('treats a missing status as zero and skips the page query when nothing matches', async () => {
    queryRaw.mockResolvedValueOnce([{ status: 'DUE', n: 1 }]);
    const result = await billingDuePage(db, BOSS, {
      ...base,
      status: 'UPCOMING',
    });
    expect(result).toEqual({
      ids: [],
      total: 0,
      counts: { DUE: 1, UPCOMING: 0 },
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('skips the page query when the page is past the end', async () => {
    queryRaw.mockResolvedValueOnce([{ status: 'DUE', n: 4 }]);
    const result = await billingDuePage(db, BOSS, { ...base, skip: 20 });
    expect(result.ids).toEqual([]);
    expect(result.total).toBe(4);
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });
});

describe('billingDueIds (T-2508)', () => {
  const run = async (n: number) => {
    const queryRaw = vi
      .fn()
      .mockResolvedValue(Array.from({ length: n }, (_, i) => ({ id: id(i) })));
    const ids = await billingDueIds(
      { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient,
      BOSS,
      { today: '2026-11-01', q: 'deepa' },
    );
    return { ids, queryRaw };
  };

  it('reads the due ids of the filters, one past the cap at most', async () => {
    const { ids, queryRaw } = await run(2);
    expect(ids).toEqual([id(0), id(1)]);
    const [strings, items, limit] = queryRaw.mock.calls[0] as [
      string[],
      Prisma.Sql,
      number,
    ];
    expect(strings.join('?')).toContain(`WHERE i."status" = 'DUE'`);
    expect(items.values).toContain('%deepa%');
    expect(limit).toBe(BLOCKED_COUNT_CAP + 1);
  });

  it('gives every id at the cap and null over it', async () => {
    expect((await run(BLOCKED_COUNT_CAP)).ids).toHaveLength(BLOCKED_COUNT_CAP);
    expect((await run(BLOCKED_COUNT_CAP + 1)).ids).toBeNull();
  });
});
