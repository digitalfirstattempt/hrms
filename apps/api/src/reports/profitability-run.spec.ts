import { vi } from 'vitest';
import { invoiceClientScope } from '../common/data-scope.js';
import { issuedBetween } from '../invoices/invoice-totals.js';
import {
  clientProfitability,
  payoutsInWindow,
  profitFigures,
} from './profitability-report.js';
import { placementProfitability } from './placement-profitability-report.js';
import type { Db } from './report-metrics.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const accounts = {
  agencyId: AGENCY,
  id: 'acc1',
  role: 'ACCOUNTS' as const,
  reportsToId: null,
};
const f = { from: '2026-10-01', to: '2026-10-31' };
const page = { skip: 0, take: 20 };

describe('profitFigures', () => {
  it('takes written-off and credit notes off the invoiced amount, then the cost off revenue, and gives the margin in basis points', () => {
    expect(profitFigures(100_000, 10_000, 5_000, 40_000)).toEqual([
      100_000, 10_000, 5_000, 85_000, 40_000, 45_000, 5294,
    ]);
  });

  it('shows a loss as negative profit and no margin without revenue', () => {
    expect(profitFigures(0, 0, 0, 5_000)).toEqual([0, 0, 0, 0, 5_000, -5_000, null]);
  });
});

describe('payoutsInWindow', () => {
  it('counts payouts due inside the window, both days included, not cancelled', () => {
    expect(payoutsInWindow(f)).toEqual({
      status: { not: 'CANCELLED' },
      dueOn: {
        gte: new Date('2026-10-01T00:00:00Z'),
        lte: new Date('2026-10-31T00:00:00Z'),
      },
    });
  });
});

describe('clientProfitability.run', () => {
  function build() {
    return {
      client: {
        count: vi.fn().mockResolvedValue(1),
        findMany: vi.fn().mockResolvedValue([{ id: 'c1', code: 7, name: 'Acme' }]),
      },
      invoice: {
        aggregate: vi.fn().mockResolvedValue({ _sum: { subtotalPaise: 200_000 } }),
      },
      vendorPayout: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amountPaise: 50_000, adjustmentPaise: -5_000 },
        }),
      },
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ paise: BigInt(10_000) }])
        .mockResolvedValueOnce([{ paise: BigInt(4_000) }])
        .mockResolvedValue([{ paise: null }]),
    };
  }

  it('shows a client row and a total row over every matching client', async () => {
    const db = build();
    const body = await clientProfitability.run(db as unknown as Db, accounts, f, page, '2026-11-13');
    expect(body.total).toBe(1);
    expect(body.rows[0]).toEqual({
      id: 'c1',
      cells: ['Acme', 'CLI-0007', 200_000, 10_000, 4_000, 186_000, 45_000, 141_000, 7581],
    });
    // the totals row uses the whole filtered client set, not the page
    expect(body.totals?.slice(0, 2)).toEqual(['Total', null]);
    expect(db.invoice.aggregate).toHaveBeenCalledTimes(2);
    const totalsArgs = db.invoice.aggregate.mock.calls[1]![0] as { where: { AND: unknown[] } };
    expect(totalsArgs.where.AND[0]).toEqual(issuedBetween(f.from, f.to));
    expect(totalsArgs.where.AND[1]).toHaveProperty('client');
  });

  it('treats null sums as zero for a client with nothing in the window', async () => {
    const db = build();
    db.$queryRaw.mockReset();
    db.$queryRaw.mockResolvedValue([]);
    db.invoice.aggregate.mockResolvedValue({ _sum: { subtotalPaise: null } });
    db.vendorPayout.aggregate.mockResolvedValue({
      _sum: { amountPaise: null, adjustmentPaise: null },
    });
    const body = await clientProfitability.run(db as unknown as Db, accounts, f, page, '2026-11-13');
    expect(body.rows[0]?.cells.slice(2)).toEqual([0, 0, 0, 0, 0, 0, null]);
  });

  it('narrows clients by the name search and the client scope, and counts with the same filter', async () => {
    const db = build();
    await clientProfitability.run(db as unknown as Db, accounts, { ...f, q: 'acm' }, page, '2026-11-13');
    const where = (db.client.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }).where;
    expect(where.AND[0]).toEqual(invoiceClientScope(accounts));
    expect(where.AND[2]).toEqual({ name: { contains: 'acm', mode: 'insensitive' } });
    await clientProfitability.count(db as unknown as Db, accounts, { ...f });
    const counted = (db.client.count.mock.calls.at(-1)![0] as { where: { AND: unknown[] } }).where;
    expect(counted.AND[2]).toEqual({});
  });

  it('adds the search to the raw write-off and credit queries too', async () => {
    const db = build();
    await clientProfitability.run(db as unknown as Db, accounts, { ...f, q: '50%_off' }, page, '2026-11-13');
    const sql = JSON.stringify(
      db.$queryRaw.mock.calls.map((c) => (c[0] as { values: unknown[] }).values),
    );
    expect(sql).toContain('%50\\\\%\\\\_off%');
  });
});

describe('placementProfitability', () => {
  function build() {
    return {
      submission: {
        count: vi.fn().mockResolvedValue(2),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 's1',
            candidate: { name: 'Deepa' },
            requirement: { title: 'Java Dev', client: { name: 'Acme' } },
            joining: { id: 'j1' },
          },
          {
            id: 's2',
            candidate: { name: 'Meera' },
            requirement: { title: 'QA', client: { name: 'Acme' } },
            joining: null,
          },
        ]),
      },
      vendorPayout: {
        groupBy: vi.fn().mockResolvedValue([
          { joiningId: 'j1', _sum: { amountPaise: 30_000, adjustmentPaise: -2_000 } },
        ]),
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amountPaise: 30_000, adjustmentPaise: null },
        }),
      },
      $queryRaw: vi
        .fn()
        // per-page money by placement, then the all-placements total
        .mockResolvedValueOnce([
          { sid: 's1', invoiced: BigInt(100_000), written_off: BigInt(5_000), credited: BigInt(0) },
        ])
        .mockResolvedValueOnce([
          { sid: null, invoiced: BigInt(150_000), written_off: BigInt(5_000), credited: BigInt(1_000) },
        ]),
    };
  }

  it('prices each placement from its lines and its joining payouts, and a placement with neither shows zeros', async () => {
    const db = build();
    const body = await placementProfitability.run(db as unknown as Db, accounts, f, page, '2026-11-13');
    expect(body.total).toBe(2);
    expect(body.rows[0]).toEqual({
      id: 's1',
      cells: ['Deepa', 'Acme', 'Java Dev', 100_000, 5_000, 0, 95_000, 28_000, 67_000, 7053],
    });
    expect(body.rows[1]?.cells.slice(3)).toEqual([0, 0, 0, 0, 0, 0, null]);
    expect(body.totals).toEqual([
      'Total',
      null,
      null,
      150_000,
      5_000,
      1_000,
      144_000,
      30_000,
      114_000,
      7917,
    ]);
  });

  it('asks the page payouts only for joinings of the page, and orders by client, candidate, id', async () => {
    const db = build();
    await placementProfitability.run(db as unknown as Db, accounts, f, page, '2026-11-13');
    expect(db.vendorPayout.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ['joiningId'],
        where: { AND: [payoutsInWindow(f), { joiningId: { in: ['j1'] } }] },
      }),
    );
    expect(db.submission.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [
          { requirement: { client: { name: 'asc' } } },
          { candidate: { name: 'asc' } },
          { id: 'asc' },
        ],
        skip: 0,
        take: 20,
      }),
    );
  });

  it('shows empty totals as zeros when no money moved', async () => {
    const db = build();
    db.$queryRaw.mockReset();
    db.$queryRaw.mockResolvedValue([]);
    db.vendorPayout.groupBy.mockResolvedValue([
      { joiningId: 'j1', _sum: { amountPaise: null, adjustmentPaise: null } },
    ]);
    db.vendorPayout.aggregate.mockResolvedValue({
      _sum: { amountPaise: null, adjustmentPaise: null },
    });
    const body = await placementProfitability.run(db as unknown as Db, accounts, f, page, '2026-11-13');
    expect(body.rows[0]?.cells.slice(3)).toEqual([0, 0, 0, 0, 0, 0, null]);
    expect(body.totals?.slice(3)).toEqual([0, 0, 0, 0, 0, 0, null]);
  });

  it('searches candidate, job and client, and puts the search into the raw money query', async () => {
    const db = build();
    await placementProfitability.run(db as unknown as Db, accounts, { ...f, q: 'java' }, page, '2026-11-13');
    const where = (db.submission.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }).where;
    const contains = { contains: 'java', mode: 'insensitive' };
    expect(where.AND[0]).toEqual({
      requirement: { client: invoiceClientScope(accounts) },
      OR: [
        { candidate: { name: contains } },
        { requirement: { title: contains } },
        { requirement: { client: { name: contains } } },
      ],
    });
    expect(JSON.stringify((db.$queryRaw.mock.calls[0]![0] as { values: unknown[] }).values)).toContain('%java%');
  });

  it('with no placements on the page reads no ids and counts the placements with the same where', async () => {
    const db = build();
    db.submission.findMany.mockResolvedValue([]);
    db.$queryRaw.mockReset();
    db.$queryRaw.mockResolvedValue([]);
    await placementProfitability.run(db as unknown as Db, accounts, f, page, '2026-11-13');
    expect(db.vendorPayout.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [payoutsInWindow(f), { joiningId: { in: [] } }] },
      }),
    );
    await placementProfitability.count(db as unknown as Db, accounts, f);
    expect(db.submission.count).toHaveBeenCalledTimes(2);
  });
});
