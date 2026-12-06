import {
  applicationSourceLabel,
  REPORT_EXPORT_MAX_ROWS,
  type Role,
} from '@fa/shared';
import { describe, expect, it, vi } from 'vitest';
import { requirementScope } from '../common/data-scope.js';
import { indiaDayStart } from '../common/date-only.js';
import {
  applicationSources,
  monthsBetween,
} from './application-sources-report.js';
import type { PageArgs, ReportFilters } from './report-defs.js';
import { instants, type Caller, type Db } from './report-metrics.js';

describe('monthsBetween (T-1801)', () => {
  it('lists every India month from the first to the last, across a year end', () => {
    expect(
      monthsBetween(
        new Date('2026-11-30T19:00:00Z'), // 1 Dec 00:30 India
        new Date('2027-02-01T00:00:00Z'),
      ),
    ).toEqual(['2026-12', '2027-01', '2027-02']);
  });

  it('gives one month when both fall in it', () => {
    expect(
      monthsBetween(
        new Date('2026-11-01T00:00:00Z'),
        new Date('2026-11-20T00:00:00Z'),
      ),
    ).toEqual(['2026-11']);
  });
});

describe('monthsBetween edges', () => {
  it('cuts the month at India midnight', () => {
    // 18:29:59 UTC is 23:59:59 on 30 Nov in India, 18:30:00 UTC is 1 Dec
    expect(
      monthsBetween(
        new Date('2026-11-30T18:29:59Z'),
        new Date('2026-11-30T18:29:59Z'),
      ),
    ).toEqual(['2026-11']);
    expect(
      monthsBetween(
        new Date('2026-11-30T18:30:00Z'),
        new Date('2026-11-30T18:30:00Z'),
      ),
    ).toEqual(['2026-12']);
  });

  it('gives one month when the first is after the last (callers pass ordered dates)', () => {
    expect(
      monthsBetween(
        new Date('2026-12-15T00:00:00Z'),
        new Date('2026-10-15T00:00:00Z'),
      ),
    ).toEqual(['2026-12']);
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
  applicationSources.run(db, user, f, page, '2026-11-30');

type Where = { AND: Record<string, unknown>[] };
type Grp = {
  source: string;
  requirementId: string;
  _count: { _all: number };
};
const grp = (source: string, requirementId: string, n: number): Grp => ({
  source,
  requirementId,
  _count: { _all: n },
});

/**
 * `all` and `converted` are answered per call by the month the where asks for: the month's first
 * India midnight picks the entry of `byMonth`.
 */
function setup(
  data: {
    min?: Date | null;
    max?: Date | null;
    total?: number;
    converted?: number;
    byMonth?: Record<string, { all: Grp[]; converted?: Grp[] }>;
    jobs?: { id: string; code: number; title: string }[];
  } = {},
) {
  const db = {
    jobApplication: {
      aggregate: vi.fn().mockResolvedValue({
        _min: { createdAt: data.min ?? null },
        _max: { createdAt: data.max ?? null },
      }),
      count: vi.fn((args: { where: { AND?: unknown[] } }) =>
        Promise.resolve(
          JSON.stringify(args.where).includes('candidateId')
            ? (data.converted ?? 0)
            : (data.total ?? 0),
        ),
      ),
      groupBy: vi.fn((args: { by: string[]; where: Where }) => {
        const text = JSON.stringify(args.where);
        const isConverted = text.includes('candidateId');
        // A converted read wraps the month's where in one more AND.
        const inMonth = isConverted ? (args.where.AND[0] as Where) : args.where;
        const { gte } = (inMonth.AND[1] as { createdAt: { gte: Date } })
          .createdAt;
        const month = Object.keys(data.byMonth ?? {}).find(
          (m) => indiaDayStart(`${m}-01`).getTime() === gte.getTime(),
        );
        const entry = month ? data.byMonth?.[month] : undefined;
        return Promise.resolve(
          (isConverted ? entry?.converted : entry?.all) ?? [],
        );
      }),
    },
    requirement: { findMany: vi.fn().mockResolvedValue(data.jobs ?? []) },
  };
  return db;
}
const asDb = (db: ReturnType<typeof setup>) => db as unknown as Db;

describe('applicationSources', () => {
  it('returns an empty report with zero totals when no application is in the window', async () => {
    const db = setup({ total: 0, converted: 0 });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.rows).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.totals).toEqual(['Total', null, null, null, 0, 0]);
    expect(body.totals).toHaveLength(applicationSources.columns.length);
    expect(db.jobApplication.groupBy).not.toHaveBeenCalled();
    expect(await applicationSources.count(asDb(db), caller('BOSS'), F)).toBe(0);
  });

  it('groups per month, source and job and counts converted by the same key', async () => {
    const db = setup({
      min: new Date('2026-11-05T05:00:00Z'),
      max: new Date('2026-11-20T05:00:00Z'),
      total: 7,
      converted: 3,
      byMonth: {
        '2026-11': {
          all: [grp('linkedin', 'R1', 5), grp('direct', 'R1', 2)],
          converted: [grp('linkedin', 'R1', 3)],
        },
      },
      jobs: [{ id: 'R1', code: 42, title: 'Backend' }],
    });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.rows).toEqual([
      {
        id: '2026-11:linkedin:R1',
        cells: [
          'November 2026',
          applicationSourceLabel('linkedin'),
          'Backend',
          'REQ-0042',
          5,
          3,
        ],
      },
      {
        id: '2026-11:direct:R1',
        cells: [
          'November 2026',
          applicationSourceLabel('direct'),
          'Backend',
          'REQ-0042',
          2,
          0,
        ],
      },
    ]);
    expect(body.total).toBe(2);
    // The totals row is the whole window, not the groups' sums.
    expect(body.totals).toEqual(['Total', null, null, null, 7, 3]);
  });

  it('sorts newest month first, then most applications, then source, then job id', async () => {
    const db = setup({
      min: new Date('2026-10-05T05:00:00Z'),
      max: new Date('2026-11-20T05:00:00Z'),
      total: 20,
      byMonth: {
        '2026-10': { all: [grp('direct', 'R1', 9)] },
        '2026-11': {
          all: [
            grp('referral', 'R2', 5),
            grp('direct', 'R2', 5),
            grp('direct', 'R1', 5),
            grp('linkedin', 'R1', 9),
          ],
        },
      },
      jobs: [],
    });
    const body = await runReport(
      asDb(db),
      caller('BOSS'),
      { from: '2026-10-01', to: '2026-11-30' },
      PAGE,
    );
    expect(body.rows.map((r) => r.id)).toEqual([
      '2026-11:linkedin:R1',
      '2026-11:direct:R1',
      '2026-11:direct:R2',
      '2026-11:referral:R2',
      '2026-10:direct:R1',
    ]);
  });

  it('cuts each month at India midnight in the where of both group reads', async () => {
    const db = setup({
      min: new Date('2026-11-05T05:00:00Z'),
      max: new Date('2026-12-02T05:00:00Z'),
      byMonth: { '2026-11': { all: [] }, '2026-12': { all: [] } },
    });
    await runReport(
      asDb(db),
      caller('BOSS'),
      { from: '2026-11-01', to: '2026-12-31' },
      PAGE,
    );
    expect(db.jobApplication.groupBy).toHaveBeenCalledTimes(4);
    const allCalls = db.jobApplication.groupBy.mock.calls
      .map((c) => c[0].where)
      .filter((w) => !JSON.stringify(w).includes('candidateId'));
    expect(allCalls.map((w) => w.AND[1].createdAt)).toEqual([
      {
        gte: new Date('2026-10-31T18:30:00Z'),
        lt: new Date('2026-11-30T18:30:00Z'),
      },
      {
        gte: new Date('2026-11-30T18:30:00Z'),
        lt: new Date('2026-12-31T18:30:00Z'),
      },
    ]);
    for (const call of db.jobApplication.groupBy.mock.calls) {
      expect(call[0].by).toEqual(['source', 'requirementId']);
    }
  });

  it('pages the groups in memory and reports the group total', async () => {
    const db = setup({
      min: new Date('2026-11-05T05:00:00Z'),
      max: new Date('2026-11-20T05:00:00Z'),
      total: 9,
      byMonth: {
        '2026-11': {
          all: [grp('a', 'R1', 5), grp('b', 'R1', 3), grp('c', 'R1', 1)],
        },
      },
    });
    const last = await runReport(asDb(db), caller('BOSS'), F, {
      skip: 2,
      take: 2,
    });
    expect(last.rows.map((r) => r.id)).toEqual(['2026-11:c:R1']);
    expect(last.total).toBe(3);
    expect(last.totals?.[4]).toBe(9);
    const past = await runReport(asDb(db), caller('BOSS'), F, {
      skip: 5,
      take: 2,
    });
    expect(past.rows).toEqual([]);
    expect(past.total).toBe(3);
  });

  it('counts groups, not applications', async () => {
    const db = setup({
      min: new Date('2026-11-05T05:00:00Z'),
      max: new Date('2026-11-20T05:00:00Z'),
      total: 50,
      byMonth: { '2026-11': { all: [grp('a', 'R1', 30), grp('b', 'R1', 20)] } },
    });
    expect(await applicationSources.count(asDb(db), caller('BOSS'), F)).toBe(2);
  });

  it('gives a null title and code for a job missing from the lookup', async () => {
    const db = setup({
      min: new Date('2026-11-05T05:00:00Z'),
      max: new Date('2026-11-20T05:00:00Z'),
      total: 4,
      byMonth: { '2026-11': { all: [grp('direct', 'R2', 4)] } },
      jobs: [],
    });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.rows[0].cells.slice(2, 4)).toEqual([null, null]);
    expect(db.requirement.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['R2'] } },
      select: { id: true, code: true, title: true },
    });
  });

  it('looks up each job of the page once', async () => {
    const db = setup({
      min: new Date('2026-11-05T05:00:00Z'),
      max: new Date('2026-11-20T05:00:00Z'),
      byMonth: {
        '2026-11': {
          all: [grp('a', 'R1', 3), grp('b', 'R1', 2), grp('a', 'R2', 1)],
        },
      },
    });
    await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(db.requirement.findMany.mock.calls[0][0].where.id.in).toEqual([
      'R1',
      'R2',
    ]);
  });

  it('runs at the export cap and returns every group up to it', async () => {
    const db = setup({
      min: new Date('2026-11-05T05:00:00Z'),
      max: new Date('2026-11-20T05:00:00Z'),
      byMonth: {
        '2026-11': {
          all: [grp('a', 'R1', 3), grp('b', 'R1', 2), grp('c', 'R1', 1)],
        },
      },
    });
    const body = await runReport(asDb(db), caller('BOSS'), F, {
      skip: 0,
      take: REPORT_EXPORT_MAX_ROWS,
    });
    expect(body.rows).toHaveLength(3);
  });

  it('shows an unknown source tag as it is', async () => {
    const db = setup({
      min: new Date('2026-11-05T05:00:00Z'),
      max: new Date('2026-11-20T05:00:00Z'),
      byMonth: { '2026-11': { all: [grp('campus-fair', 'R1', 1)] } },
    });
    const body = await runReport(asDb(db), caller('BOSS'), F, PAGE);
    expect(body.rows[0].cells[1]).toBe('campus-fair');
  });

  describe('where', () => {
    it('is scoped to the application’s job and the India window, with no search by default', async () => {
      const db = setup();
      const user = caller('MANAGER', 'm1');
      await applicationSources.count(asDb(db), user, F);
      const where = db.jobApplication.aggregate.mock.calls[0][0].where;
      expect(where).toEqual({
        AND: [
          { requirement: requirementScope(user) },
          { createdAt: instants(F) },
        ],
      });
      expect(db.jobApplication.count.mock.calls[0][0].where).toEqual(where);
      expect(db.jobApplication.count.mock.calls[1][0].where).toEqual({
        AND: [where, { candidateId: { not: null } }],
      });
    });

    it('searches the source tag or the job title, insensitive, when q is set', async () => {
      const db = setup();
      await applicationSources.count(asDb(db), caller('BOSS'), {
        ...F,
        q: 'linkedin',
      });
      expect(db.jobApplication.aggregate.mock.calls[0][0].where.AND[2]).toEqual(
        {
          OR: [
            { source: { contains: 'linkedin', mode: 'insensitive' } },
            {
              requirement: {
                title: { contains: 'linkedin', mode: 'insensitive' },
              },
            },
          ],
        },
      );
    });

    it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
      'uses the job scope of the %s',
      async (role) => {
        const db = setup();
        const user = caller(role, 'x1');
        await applicationSources.count(asDb(db), user, F);
        expect(
          db.jobApplication.aggregate.mock.calls[0][0].where.AND[0],
        ).toEqual({ requirement: requirementScope(user) });
      },
    );
  });
});
