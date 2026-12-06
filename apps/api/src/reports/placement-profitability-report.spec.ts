import type { Role } from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { invoiceClientScope } from '../common/data-scope.js';
import { toDbDate } from '../common/date-only.js';
import { issuedBetween } from '../invoices/invoice-totals.js';
import { placementProfitability } from './placement-profitability-report.js';
import type { PageArgs, ReportFilters } from './report-defs.js';
import type { Caller, Db } from './report-metrics.js';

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
  placementProfitability.run(db, user, f, page, '2026-11-30');

type Sql = { sql: string; values: unknown[] };
type RawRow = {
  sid: string | null;
  invoiced: bigint;
  written_off: bigint;
  credited: bigint;
};

const lineInWindow = {
  archivedAt: null,
  invoice: issuedBetween(F.from, F.to),
};
const payouts = {
  status: { not: 'CANCELLED' },
  dueOn: { gte: toDbDate(F.from), lte: toDbDate(F.to) },
};

function setup(
  data: {
    placements?: unknown[];
    total?: number;
    perPlacement?: RawRow[];
    overall?: RawRow[];
    grouped?: {
      joiningId: string;
      _sum: { amountPaise: number | null; adjustmentPaise: number | null };
    }[];
    totalPayout?: {
      amountPaise: number | null;
      adjustmentPaise: number | null;
    };
  } = {},
) {
  const db = {
    submission: {
      findMany: vi.fn().mockResolvedValue(data.placements ?? []),
      count: vi.fn().mockResolvedValue(data.total ?? 0),
    },
    vendorPayout: {
      groupBy: vi.fn().mockResolvedValue(data.grouped ?? []),
      aggregate: vi.fn().mockResolvedValue({
        _sum: data.totalPayout ?? { amountPaise: null, adjustmentPaise: null },
      }),
    },
    $queryRaw: vi.fn((sql: Sql) =>
      Promise.resolve(
        sql.sql.includes('GROUP BY ln.sid')
          ? (data.perPlacement ?? [])
          : (data.overall ?? []),
      ),
    ),
  };
  return db;
}
const asDb = (db: ReturnType<typeof setup>) => db as unknown as Db;
const sqlCalls = (db: ReturnType<typeof setup>): Sql[] =>
  db.$queryRaw.mock.calls.map((c) => c[0] as unknown as Sql);

const placement = (id: string, joiningId: string | null) => ({
  id,
  candidate: { name: `Deepa ${id}` },
  requirement: { title: `Job ${id}`, client: { name: 'Acme' } },
  joining: joiningId ? { id: joiningId } : null,
});

const expectedWhere = (scopedPart: object, extra: object = {}): object => ({
  AND: [
    { ...scopedPart, ...extra },
    {
      OR: [
        { invoiceLines: { some: lineInWindow } },
        { joining: { invoiceLines: { some: lineInWindow } } },
        { joining: { vendorPayouts: { some: payouts } } },
      ],
    },
  ],
});

describe('placementProfitability rows filter', () => {
  it('keeps submissions with an invoice line, a joining line or a counted payout in the window', async () => {
    const db = setup();
    await placementProfitability.count(asDb(db), caller('BOSS'), F);
    expect(db.submission.count).toHaveBeenCalledWith({
      where: expectedWhere({
        requirement: { client: { agencyId: AGENCY } },
      }),
    });
  });

  it('adds the search on candidate, job or client only when q is set', async () => {
    const db = setup();
    await placementProfitability.count(asDb(db), caller('BOSS'), {
      ...F,
      q: 'Deepa',
    });
    const like = { contains: 'Deepa', mode: 'insensitive' };
    expect(db.submission.count).toHaveBeenCalledWith({
      where: expectedWhere(
        { requirement: { client: { agencyId: AGENCY } } },
        {
          OR: [
            { candidate: { name: like } },
            { requirement: { title: like } },
            { requirement: { client: { name: like } } },
          ],
        },
      ),
    });
    const plain = setup();
    await placementProfitability.count(asDb(plain), caller('BOSS'), F);
    expect(
      plain.submission.count.mock.calls[0][0].where.AND[0],
    ).not.toHaveProperty('OR');
  });

  it.each<Role>(['BOSS', 'ACCOUNTS', 'MANAGER', 'TL', 'RECRUITER'])(
    'scopes the %s through the client scope',
    async (role) => {
      const user = caller(role, 'm1');
      const db = setup();
      await placementProfitability.count(asDb(db), user, F);
      expect(db.submission.count.mock.calls[0][0].where.AND[0]).toEqual({
        requirement: { client: invoiceClientScope(user) },
      });
    },
  );

  it('gives a Manager only their own clients and a TL or Recruiter none', () => {
    expect(invoiceClientScope(caller('MANAGER', 'm1'))).toEqual({
      managerId: 'm1',
    });
    expect(invoiceClientScope(caller('TL'))).toEqual({ id: { in: [] } });
    expect(invoiceClientScope(caller('RECRUITER'))).toEqual({
      id: { in: [] },
    });
  });
});

describe('placementProfitability.run', () => {
  it('shapes a placement with a joining and one without, with integer money', async () => {
    const db = setup({
      placements: [placement('S1', 'J1'), placement('S2', null)],
      total: 2,
      perPlacement: [
        { sid: 'S1', invoiced: 100000n, written_off: 10000n, credited: 0n },
      ],
      overall: [
        { sid: null, invoiced: 100000n, written_off: 10000n, credited: 0n },
      ],
      grouped: [
        {
          joiningId: 'J1',
          _sum: { amountPaise: 50000, adjustmentPaise: 1000 },
        },
      ],
      totalPayout: { amountPaise: 50000, adjustmentPaise: 1000 },
    });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.total).toBe(2);
    expect(body.rows).toEqual([
      {
        id: 'S1',
        cells: [
          'Deepa S1',
          'Acme',
          'Job S1',
          100000,
          10000,
          0,
          90000,
          51000,
          39000,
          4333,
        ],
      },
      {
        id: 'S2',
        cells: ['Deepa S2', 'Acme', 'Job S2', 0, 0, 0, 0, 0, 0, null],
      },
    ]);
    // The totals row covers every match, not only the page.
    expect(body.totals).toEqual([
      'Total',
      null,
      null,
      100000,
      10000,
      0,
      90000,
      51000,
      39000,
      4333,
    ]);
  });

  it('reduces cost by a negative vendor adjustment', async () => {
    const db = setup({
      placements: [placement('S1', 'J1')],
      total: 1,
      perPlacement: [
        { sid: 'S1', invoiced: 90000n, written_off: 0n, credited: 0n },
      ],
      grouped: [
        {
          joiningId: 'J1',
          _sum: { amountPaise: 50000, adjustmentPaise: -5000 },
        },
      ],
    });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.rows[0].cells.slice(3)).toEqual([
      90000, 0, 0, 90000, 45000, 45000, 5000,
    ]);
  });

  it('treats a null payout sum as zero', async () => {
    const db = setup({
      placements: [placement('S1', 'J1')],
      total: 1,
      grouped: [
        { joiningId: 'J1', _sum: { amountPaise: null, adjustmentPaise: null } },
      ],
    });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.rows[0].cells.slice(3)).toEqual([0, 0, 0, 0, 0, 0, null]);
  });

  it('shows a payout-only placement with cost, a loss and no margin', async () => {
    const db = setup({
      placements: [placement('S1', 'J1')],
      total: 1,
      grouped: [
        { joiningId: 'J1', _sum: { amountPaise: 30000, adjustmentPaise: 0 } },
      ],
    });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.rows[0].cells.slice(3)).toEqual([
      0,
      0,
      0,
      0,
      30000,
      -30000,
      null,
    ]);
  });

  it('returns an empty page with a totals row and does not query with an empty IN', async () => {
    const db = setup({
      overall: [{ sid: null, invoiced: 500n, written_off: 0n, credited: 0n }],
      totalPayout: { amountPaise: 100, adjustmentPaise: null },
    });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.rows).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.totals).toEqual([
      'Total',
      null,
      null,
      500,
      0,
      0,
      500,
      100,
      400,
      8000,
    ]);
    expect(db.vendorPayout.groupBy).toHaveBeenCalledWith({
      by: ['joiningId'],
      where: { AND: [payouts, { joiningId: { in: [] } }] },
      _sum: { amountPaise: true, adjustmentPaise: true },
    });
    const [perPlacement] = sqlCalls(db).filter((s) =>
      s.sql.includes('GROUP BY ln.sid'),
    );
    expect(perPlacement.sql).toContain('FALSE');
    expect(perPlacement.sql).not.toContain('IN (');
  });

  it('gives zero totals and a null margin when nothing matches', async () => {
    const db = setup();
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.totals).toEqual(['Total', null, null, 0, 0, 0, 0, 0, 0, null]);
  });

  it('pages and sorts the placements and counts with the same where', async () => {
    const db = setup();
    await runReport(asDb(db), caller('MANAGER', 'm1'), F, {
      skip: 40,
      take: 20,
    });
    const find = db.submission.findMany.mock.calls[0][0];
    expect(find.skip).toBe(40);
    expect(find.take).toBe(20);
    expect(find.orderBy).toEqual([
      { requirement: { client: { name: 'asc' } } },
      { candidate: { name: 'asc' } },
      { id: 'asc' },
    ]);
    expect(find.where).toEqual(db.submission.count.mock.calls[0][0].where);
    expect(find.where.AND[0]).toEqual({
      requirement: { client: { managerId: 'm1' } },
    });
  });

  it('limits the placements of the payout total to the same scope and search', async () => {
    const db = setup();
    await runReport(
      asDb(db),
      caller('MANAGER', 'm1'),
      {
        ...F,
        q: 'Deepa',
      },
      PAGE,
    );
    const where = db.vendorPayout.aggregate.mock.calls[0][0].where;
    expect(where.AND[0]).toEqual(payouts);
    expect(where.AND[1].joining.submission.requirement).toEqual({
      client: { managerId: 'm1' },
    });
    expect(where.AND[1].joining.submission.OR).toHaveLength(3);
  });

  it('groups the page by placement and the totals as one row, both inside the scope', async () => {
    const db = setup({ placements: [placement('S1', null)], total: 1 });
    await runReport(asDb(db), caller('MANAGER', 'm9'), F, PAGE);
    const [page, all] = sqlCalls(db);
    expect(page.sql).toContain('GROUP BY ln.sid');
    expect(page.sql).toContain('ln.sid IN (');
    expect(page.values).toContain('S1');
    expect(all.sql).not.toContain('GROUP BY ln.sid');
    expect(all.sql).toContain('NULL::text');
    for (const sql of [page, all]) {
      expect(sql.sql).toContain('c."managerId" =');
      expect(sql.values).toContain('m9');
      expect(sql.sql).toContain('invoice_write_offs');
      expect(sql.sql).toContain(`"status" = 'ISSUED'`);
    }
  });

  it('closes the SQL for a Team Lead, who has no client scope', async () => {
    const db = setup({ placements: [placement('S1', null)], total: 1 });
    await runReport(asDb(db), caller('TL'), F, PAGE);
    for (const sql of sqlCalls(db)) {
      expect(sql.sql).toContain('FALSE');
    }
  });

  it('binds the window as date-only values in the SQL', async () => {
    const db = setup();
    await runReport(asDb(db), caller('BOSS'), F, PAGE);
    for (const sql of sqlCalls(db)) {
      expect(sql.values).toContainEqual(toDbDate('2026-11-01'));
      expect(sql.values).toContainEqual(toDbDate('2026-11-30'));
    }
  });

  it('escapes percent, underscore and backslash in the SQL search', async () => {
    const db = setup();
    await runReport(asDb(db), caller('BOSS'), { ...F, q: '50%_\\' }, PAGE);
    for (const sql of sqlCalls(db)) {
      const likes = sql.values.filter(
        (v) => typeof v === 'string' && v.startsWith('%'),
      );
      expect(likes).toEqual([
        '%50\\%\\_\\\\%',
        '%50\\%\\_\\\\%',
        '%50\\%\\_\\\\%',
      ]);
      expect(sql.sql).toContain('ILIKE');
    }
  });

  it('adds no search condition to the SQL without q', async () => {
    const db = setup();
    await runReport(asDb(db), caller('BOSS'), F, PAGE);
    for (const sql of sqlCalls(db)) {
      expect(sql.sql).not.toContain('ILIKE');
    }
  });

  it('splits write-offs and credit notes over lines in whole paise (floor of the running total)', async () => {
    const db = setup({ placements: [placement('S1', null)], total: 1 });
    await runReport(asDb(db), caller('BOSS'), F, PAGE);
    for (const sql of sqlCalls(db)) {
      expect(sql.sql).toContain(
        'FLOOR(ln.wo * ln.cum / NULLIF(ln.subtotal, 0)) - FLOOR(ln.wo * (ln.cum - ln.fee) / NULLIF(ln.subtotal, 0))',
      );
      expect(sql.sql).toContain(
        'FLOOR(ln.cn * ln.cum / NULLIF(ln.subtotal, 0)) - FLOOR(ln.cn * (ln.cum - ln.fee) / NULLIF(ln.subtotal, 0))',
      );
    }
  });

  it('counts only credit notes and approved write-offs on issued invoices, skipping archived lines', async () => {
    const db = setup({ placements: [placement('S1', null)], total: 1 });
    await runReport(asDb(db), caller('BOSS'), F, PAGE);
    const { sql } = sqlCalls(db)[0];
    expect(sql).toContain(`w."status" = 'APPROVED'`);
    expect(sql).toContain(`n."kind" = 'CREDIT'`);
    expect(sql).toContain('l."archivedAt" IS NULL');
  });

  it('leaves a line with neither submission nor joining out of every placement (inner join on submissions)', async () => {
    const db = setup({ placements: [placement('S1', null)], total: 1 });
    await runReport(asDb(db), caller('BOSS'), F, PAGE);
    const { sql } = sqlCalls(db)[0];
    expect(sql).toContain(
      'COALESCE(l."submissionId", j."submissionId") AS sid',
    );
    expect(sql).toContain('JOIN submissions s ON s.id = ln.sid');
  });
});
