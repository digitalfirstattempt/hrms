import type { Role } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { invoiceClientScope } from '../common/data-scope.js';
import { toDbDate } from '../common/date-only.js';
import { issuedBetween } from '../invoices/invoice-totals.js';
import {
  clientProfitability,
  contains,
  marginBasisPoints,
  payoutsInWindow,
  profitFigures,
} from './profitability-report.js';
import { percentText } from './report-csv.js';
import type { PageArgs, ReportFilters } from './report-defs.js';
import type { Caller, Db } from './report-metrics.js';

describe('marginBasisPoints', () => {
  it('rounds half up in basis points', () => {
    expect(marginBasisPoints(1_400_000, 900_000)).toBe(6429);
    expect(marginBasisPoints(3, 1)).toBe(3333);
    expect(marginBasisPoints(8, 1)).toBe(1250);
    expect(marginBasisPoints(16, 1)).toBe(625);
  });
  it('is negative for a loss, rounded away from zero, and null with no revenue', () => {
    expect(marginBasisPoints(100, -60)).toBe(-6000);
    expect(marginBasisPoints(3, -1)).toBe(-3333);
    expect(marginBasisPoints(0, -100)).toBeNull();
  });
});

describe('percentText', () => {
  it('writes basis points as a two-decimal percent', () => {
    expect(percentText(6429)).toBe('64.29');
    expect(percentText(5)).toBe('0.05');
    expect(percentText(-5)).toBe('-0.05');
    expect(percentText(0)).toBe('0.00');
  });
});

describe('marginBasisPoints edges', () => {
  it('rounds the exact half up, away from zero for a loss', () => {
    expect(marginBasisPoints(20000, 1)).toBe(1);
    expect(marginBasisPoints(20000, -1)).toBe(-1);
  });
  it('is zero for no profit and can pass 100 percent', () => {
    expect(marginBasisPoints(1, 0)).toBe(0);
    expect(marginBasisPoints(100, 100)).toBe(10000);
    expect(marginBasisPoints(100, 150)).toBe(15000);
  });
  it('is null for zero or negative revenue', () => {
    expect(marginBasisPoints(0, 50)).toBeNull();
    expect(marginBasisPoints(-100, 50)).toBeNull();
  });
});

describe('profitFigures', () => {
  it('returns the seven cells in order, revenue after write-offs and credit notes', () => {
    expect(profitFigures(100000, 10000, 5000, 40000)).toEqual([
      100000, 10000, 5000, 85000, 40000, 45000, 5294,
    ]);
  });
  it('gives a loss and a null margin when revenue is gone', () => {
    expect(profitFigures(10000, 10000, 0, 2500)).toEqual([
      10000,
      10000,
      0,
      0,
      2500,
      -2500,
      null,
    ]);
  });
  it('gives zeros and a null margin for nothing', () => {
    expect(profitFigures(0, 0, 0, 0)).toEqual([0, 0, 0, 0, 0, 0, null]);
  });
});

describe('payoutsInWindow', () => {
  it('excludes cancelled payouts and is inclusive on both due dates', () => {
    expect(payoutsInWindow({ from: '2026-11-01', to: '2026-11-30' })).toEqual({
      status: { not: 'CANCELLED' },
      dueOn: { gte: toDbDate('2026-11-01'), lte: toDbDate('2026-11-30') },
    });
  });
});

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = (role: Role, id = 'u1'): Caller => ({
  agencyId: AGENCY,
  id,
  role,
  reportsToId: null,
});
const F: ReportFilters = { from: '2026-11-01', to: '2026-11-30' };
const PAGE = { skip: 0, take: 20 };
const runReport = (db: Db, user: Caller, f: ReportFilters, page: PageArgs) =>
  clientProfitability.run(db, user, f, page, '2026-11-30');
type Sql = { sql: string; values: unknown[] };

function setup(
  data: {
    clients?: { id: string; code: number; name: string }[];
    total?: number;
    invoiced?: number | null;
    amount?: number | null;
    adjustment?: number | null;
    writtenOff?: bigint | null;
    credited?: bigint | null;
  } = {},
) {
  const db = {
    client: {
      findMany: vi.fn().mockResolvedValue(data.clients ?? []),
      count: vi.fn().mockResolvedValue(data.total ?? 0),
    },
    invoice: {
      aggregate: vi.fn().mockResolvedValue({
        _sum: { subtotalPaise: data.invoiced ?? null },
      }),
    },
    vendorPayout: {
      aggregate: vi.fn().mockResolvedValue({
        _sum: {
          amountPaise: data.amount ?? null,
          adjustmentPaise: data.adjustment ?? null,
        },
      }),
    },
    $queryRaw: vi.fn((sql: Sql) =>
      Promise.resolve([
        {
          paise: sql.sql.includes('invoice_write_offs')
            ? (data.writtenOff ?? null)
            : (data.credited ?? null),
        },
      ]),
    ),
  };
  return db;
}
const asDb = (db: ReturnType<typeof setup>) => db as unknown as Db;
const sqlOf = (db: ReturnType<typeof setup>, includes: string): Sql[] =>
  db.$queryRaw.mock.calls
    .map((c) => c[0] as unknown as Sql)
    .filter((s) => s.sql.includes(includes));

describe('contains', () => {
  it('is an insensitive substring filter', () => {
    expect(contains('Deepa')).toEqual({
      contains: 'Deepa',
      mode: 'insensitive',
    });
  });
});

describe('clientProfitability clients filter', () => {
  it('scopes, requires an invoice or a payout in the window, and has no name filter without q', async () => {
    const db = setup();
    const user = caller('BOSS');
    await clientProfitability.count(asDb(db), user, F);
    expect(db.client.count).toHaveBeenCalledWith({
      where: {
        AND: [
          invoiceClientScope(user),
          {
            OR: [
              { invoices: { some: issuedBetween(F.from, F.to) } },
              {
                requirements: {
                  some: {
                    submissions: {
                      some: {
                        joining: {
                          vendorPayouts: { some: payoutsInWindow(F) },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
          {},
        ],
      },
    });
  });

  it('adds the client name search when q is set', async () => {
    const db = setup();
    await clientProfitability.count(asDb(db), caller('BOSS'), {
      ...F,
      q: 'Deepa',
    });
    expect(db.client.count.mock.calls[0][0].where.AND[2]).toEqual({
      name: { contains: 'Deepa', mode: 'insensitive' },
    });
  });

  it.each<[Role, object]>([
    ['BOSS', { agencyId: AGENCY }],
    ['ACCOUNTS', { agencyId: AGENCY }],
    ['MANAGER', { managerId: 'm1' }],
    ['TL', { id: { in: [] } }],
    ['RECRUITER', { id: { in: [] } }],
  ])('scopes the %s to %j', async (role, scope) => {
    const db = setup();
    await clientProfitability.count(asDb(db), caller(role, 'm1'), F);
    expect(db.client.count.mock.calls[0][0].where.AND[0]).toEqual(scope);
  });
});

describe('clientProfitability.run', () => {
  const clients = [{ id: 'c1', code: 7, name: 'Acme' }];

  it('builds a row per client and a totals row over every match', async () => {
    const db = setup({
      clients,
      total: 1,
      invoiced: 100000,
      amount: 40000,
      adjustment: 0,
      writtenOff: 10000n,
      credited: null,
    });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.total).toBe(1);
    expect(body.rows).toEqual([
      {
        id: 'c1',
        cells: [
          'Acme',
          'CLI-0007',
          100000,
          10000,
          0,
          90000,
          40000,
          50000,
          5556,
        ],
      },
    ]);
    expect(body.totals).toEqual([
      'Total',
      null,
      100000,
      10000,
      0,
      90000,
      40000,
      50000,
      5556,
    ]);
  });

  it('runs the totals over the clients filter, not one client, and each row over its own client', async () => {
    const db = setup({ clients, total: 1 });
    await runReport(asDb(db), caller('BOSS'), F, PAGE);
    const where = db.client.findMany.mock.calls[0][0].where;
    expect(db.invoice.aggregate.mock.calls[0][0].where.AND[1]).toEqual({
      clientId: 'c1',
    });
    expect(db.invoice.aggregate.mock.calls[1][0].where.AND[1]).toEqual({
      client: where,
    });
    expect(db.vendorPayout.aggregate.mock.calls[0][0].where.AND[1]).toEqual({
      joining: { submission: { requirement: { client: { id: 'c1' } } } },
    });
    expect(db.vendorPayout.aggregate.mock.calls[1][0].where.AND[1]).toEqual({
      joining: { submission: { requirement: { client: where } } },
    });
  });

  it('pages and sorts the clients, counting with the same where', async () => {
    const db = setup();
    await runReport(asDb(db), caller('MANAGER', 'm1'), F, {
      skip: 20,
      take: 10,
    });
    const find = db.client.findMany.mock.calls[0][0];
    expect(find).toMatchObject({
      skip: 20,
      take: 10,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, code: true, name: true },
    });
    expect(db.client.count.mock.calls[0][0].where).toEqual(find.where);
  });

  it('gives an empty page with zero totals and a null margin', async () => {
    const db = setup();
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.rows).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.totals).toEqual(['Total', null, 0, 0, 0, 0, 0, 0, null]);
  });

  it('adds a negative vendor adjustment to the cost and reads null sums as zero', async () => {
    const db = setup({
      clients,
      total: 1,
      invoiced: 100000,
      amount: 40000,
      adjustment: -2000,
    });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.rows[0].cells.slice(2)).toEqual([
      100000, 0, 0, 100000, 38000, 62000, 6200,
    ]);
    const none = setup({ clients, total: 1 });
    const empty = await runReport(asDb(none), caller('BOSS'), F, PAGE);
    expect(empty.rows[0].cells.slice(2)).toEqual([0, 0, 0, 0, 0, 0, null]);
  });

  it.each([
    [7, 'CLI-0007'],
    [1234, 'CLI-1234'],
    [10000, 'CLI-10000'],
  ])('writes client code %i as %s', async (code, text) => {
    const db = setup({ clients: [{ id: 'c1', code, name: 'Acme' }], total: 1 });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.rows[0].cells[1]).toBe(text);
  });

  it('reads written-off and credited paise with the client id, scope and escaped search in SQL', async () => {
    const db = setup({ clients, total: 1 });
    await runReport(
      asDb(db),
      caller('MANAGER', 'm1'),
      { ...F, q: '50%_' },
      PAGE,
    );
    const [rowWo, totalWo] = sqlOf(db, 'invoice_write_offs');
    const [rowCn, totalCn] = sqlOf(db, 'invoice_notes');
    const like = '%50\\%\\_%';
    expect(rowWo.values).toEqual([
      toDbDate(F.from),
      toDbDate(F.to),
      'm1',
      'c1',
      like,
    ]);
    expect(rowCn.values).toEqual(rowWo.values);
    // The totals read has no client id.
    expect(totalWo.values).toEqual([
      toDbDate(F.from),
      toDbDate(F.to),
      'm1',
      like,
    ]);
    expect(totalCn.values).toEqual(totalWo.values);
    expect(rowWo.sql).toContain(`w."status" = 'APPROVED'`);
    expect(rowWo.sql).toContain('c."managerId" =');
  });

  it('adds no client id or search parameter for the Owner without q', async () => {
    const db = setup();
    await runReport(asDb(db), caller('BOSS'), F, PAGE);
    const [totalWo] = sqlOf(db, 'invoice_write_offs');
    expect(totalWo.values).toEqual([toDbDate(F.from), toDbDate(F.to), AGENCY]);
    expect(totalWo.sql).not.toContain('ILIKE');
  });

  it('shuts the SQL for a Team Lead', async () => {
    const db = setup();
    await runReport(asDb(db), caller('TL'), F, PAGE);
    for (const sql of sqlOf(db, 'invoice_')) expect(sql.sql).toContain('FALSE');
  });

  it('credits only CREDIT notes by their taxable subtotal', async () => {
    const db = setup({ clients, total: 1, invoiced: 1000, credited: 200n });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    const [cn] = sqlOf(db, 'invoice_notes');
    expect(cn.sql).toContain(`n."kind" = 'CREDIT'`);
    expect(cn.sql).toContain('SUM(n."subtotalPaise"::bigint)');
    expect(body.rows[0].cells.slice(2, 6)).toEqual([1000, 0, 200, 800]);
  });

  it('takes the GST share out of a write-off by integer maths in SQL', async () => {
    const db = setup({ clients, total: 1 });
    await runReport(asDb(db), caller('BOSS'), F, PAGE);
    const [wo] = sqlOf(db, 'invoice_write_offs');
    expect(wo.sql).toContain(
      'SUM(w."amountPaise"::bigint * i."subtotalPaise" / NULLIF(i."totalPaise", 0))',
    );
  });
});
