import { describe, expect, it, vi } from 'vitest';
import { STAGES } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { VendorPerformanceQuery } from './dto/vendor-performance.query.js';
import {
  PLACED_STAGE,
  SELECTED_STAGES,
  SHORTLISTED_STAGES,
} from '../common/conversion-stages.js';
import {
  averageDays,
  successPercent,
  vendorCohorts,
  VendorPerformanceService,
} from './vendor-performance.service.js';

describe('successPercent', () => {
  it('is placed over supplied with one decimal, and null when nothing was supplied', () => {
    expect(successPercent(1, 7)).toBe(14.3);
    expect(successPercent(3, 3)).toBe(100);
    expect(successPercent(0, 5)).toBe(0);
    expect(successPercent(0, 0)).toBeNull();
  });
});

describe('averageDays', () => {
  it('turns seconds into days with one decimal and keeps null', () => {
    expect(averageDays(3.5 * 86_400)).toBe(3.5);
    expect(averageDays(0)).toBe(0);
    expect(averageDays(null)).toBeNull();
  });
});

describe('stage definitions', () => {
  it('shortlisted is Interview scheduled and later, placed is Joined, both in the pipeline', () => {
    expect(SHORTLISTED_STAGES).toEqual([
      'INTERVIEW_SCHEDULED',
      'INTERVIEW_COMPLETED',
      'SELECTED',
      'JOINED',
    ]);
    expect(SHORTLISTED_STAGES).toContain(PLACED_STAGE);
    for (const stage of SHORTLISTED_STAGES) expect(STAGES).toContain(stage);
  });

  it('selected is Selected and Joined, inside shortlisted and including placed (T-2047)', () => {
    expect(SELECTED_STAGES).toEqual(['SELECTED', 'JOINED']);
    for (const stage of SELECTED_STAGES) {
      expect(SHORTLISTED_STAGES).toContain(stage);
    }
    expect(SELECTED_STAGES).toContain(PLACED_STAGE);
  });
});

describe('VendorPerformanceService.list', () => {
  const boss = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'boss-1',
    role: 'BOSS' as const,
    reportsToId: null,
  };
  const manager = {
    agencyId: '00000000-0000-4000-8000-000000000001',
    id: 'mgr-1',
    role: 'MANAGER' as const,
    reportsToId: null,
  };

  const db = {
    $queryRaw: vi.fn(async (..._sql: unknown[]): Promise<unknown[]> => []),
    vendor: { findMany: vi.fn() },
    vendorRequirement: { groupBy: vi.fn(async () => []) },
  };

  const prisma = {
    $transaction: vi.fn(async (cb: (tx: typeof db) => unknown) => cb(db)),
  } as unknown as PrismaService;

  let service: VendorPerformanceService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new VendorPerformanceService(prisma);
  });

  const makeQuery = (
    overrides: Partial<VendorPerformanceQuery> = {},
  ): VendorPerformanceQuery =>
    ({
      page: 1,
      pageSize: 20,
      sort: 'name',
      ...overrides,
    }) as VendorPerformanceQuery;

  it('calculates fallback rate as null when supplied is zero (division by zero protection)', async () => {
    db.$queryRaw
      .mockResolvedValueOnce([
        {
          id: 'v-zero',
          supplied: 0,
          submitted: 0,
          shortlisted: 0,
          placed: 0,
          seconds: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          vendors: 1,
          supplied: 0,
          submitted: 0,
          shortlisted: 0,
          placed: 0,
          seconds: null,
        },
      ]);

    db.vendor.findMany.mockResolvedValueOnce([
      {
        id: 'v-zero',
        code: 101,
        name: 'Zero Submissions Vendor',
        status: 'ACTIVE',
        owner: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: manager.id,
          name: 'Deepa',
          role: 'MANAGER',
        },
      },
    ]);

    const result = await service.list(boss, makeQuery());

    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: 'v-zero',
      code: 101,
      name: 'Zero Submissions Vendor',
      supplied: 0,
      submitted: 0,
      shortlisted: 0,
      placed: 0,
      successPercent: null,
      averageDaysToSubmit: null,
    });
    expect(result.totals).toEqual({
      jobsShared: 0,
      jobsAccepted: 0,
      supplied: 0,
      submitted: 0,
      shortlisted: 0,
      placed: 0,
      successPercent: null,
      averageDaysToSubmit: null,
    });
  });

  it('aggregates performance for Quarter-to-Date (QTD) date range', async () => {
    db.$queryRaw
      .mockResolvedValueOnce([
        {
          id: 'v-1',
          supplied: 15,
          submitted: 12,
          shortlisted: 6,
          placed: 3,
          seconds: 2 * 86_400,
        },
      ])
      .mockResolvedValueOnce([
        {
          vendors: 1,
          supplied: 15,
          submitted: 12,
          shortlisted: 6,
          placed: 3,
          seconds: 2 * 86_400,
        },
      ]);

    db.vendor.findMany.mockResolvedValueOnce([
      {
        id: 'v-1',
        code: 1,
        name: 'QTD Performer',
        status: 'ACTIVE',
        owner: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: manager.id,
          name: 'Deepa',
          role: 'MANAGER',
        },
      },
    ]);

    const query = makeQuery({
      from: '2026-10-01',
      to: '2026-12-31',
      sort: '-successPercent',
    });

    const result = await service.list(boss, query);

    expect(result.items[0]).toMatchObject({
      supplied: 15,
      submitted: 12,
      shortlisted: 6,
      placed: 3,
      successPercent: 20,
      averageDaysToSubmit: 2,
    });
    expect(result.totals).toEqual({
      jobsShared: 0,
      jobsAccepted: 0,
      supplied: 15,
      submitted: 12,
      shortlisted: 6,
      placed: 3,
      successPercent: 20,
      averageDaysToSubmit: 2,
    });

    const rawQuerySql = db.$queryRaw.mock.calls[0][0];
    expect(JSON.stringify(rawQuerySql)).toContain('createdAt');
  });

  it('aggregates performance for Year-to-Date (YTD) date range', async () => {
    db.$queryRaw
      .mockResolvedValueOnce([
        {
          id: 'v-2',
          supplied: 50,
          submitted: 40,
          shortlisted: 20,
          placed: 10,
          seconds: 1.5 * 86_400,
        },
      ])
      .mockResolvedValueOnce([
        {
          vendors: 5,
          supplied: 100,
          submitted: 80,
          shortlisted: 40,
          placed: 20,
          seconds: 2.1 * 86_400,
        },
      ]);

    db.vendor.findMany.mockResolvedValueOnce([
      {
        id: 'v-2',
        code: 2,
        name: 'YTD Annual Performer',
        status: 'ACTIVE',
        owner: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: manager.id,
          name: 'Deepa',
          role: 'MANAGER',
        },
      },
    ]);

    const query = makeQuery({
      from: '2026-01-01',
      to: '2026-12-31',
      sort: 'placed',
    });

    const result = await service.list(manager, query);

    expect(result.total).toBe(5);
    expect(result.items[0]).toMatchObject({
      name: 'YTD Annual Performer',
      supplied: 50,
      submitted: 40,
      shortlisted: 20,
      placed: 10,
      successPercent: 20,
      averageDaysToSubmit: 1.5,
    });
    expect(result.totals).toEqual({
      jobsShared: 0,
      jobsAccepted: 0,
      supplied: 100,
      submitted: 80,
      shortlisted: 40,
      placed: 20,
      successPercent: 20,
      averageDaysToSubmit: 2.1,
    });
  });

  it('supports open date bounds: from-only and to-only', async () => {
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        vendors: 0,
        supplied: 0,
        submitted: 0,
        shortlisted: 0,
        placed: 0,
        seconds: null,
      },
    ]);
    db.vendor.findMany.mockResolvedValueOnce([]);

    await service.list(boss, makeQuery({ from: '2026-06-01' }));
    expect(db.$queryRaw).toHaveBeenCalled();

    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        vendors: 0,
        supplied: 0,
        submitted: 0,
        shortlisted: 0,
        placed: 0,
        seconds: null,
      },
    ]);
    db.vendor.findMany.mockResolvedValueOnce([]);

    await service.list(boss, makeQuery({ to: '2026-10-31' }));
    expect(db.$queryRaw).toHaveBeenCalled();
  });

  it('handles inactive and suspended (on hold) vendor score branches', async () => {
    db.$queryRaw
      .mockResolvedValueOnce([
        {
          id: 'v-inactive',
          supplied: 8,
          submitted: 6,
          shortlisted: 2,
          placed: 1,
          seconds: 3 * 86_400,
        },
        {
          id: 'v-on-hold',
          supplied: 4,
          submitted: 2,
          shortlisted: 0,
          placed: 0,
          seconds: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          vendors: 2,
          supplied: 12,
          submitted: 8,
          shortlisted: 2,
          placed: 1,
          seconds: 3 * 86_400,
        },
      ]);

    db.vendor.findMany.mockResolvedValueOnce([
      {
        id: 'v-inactive',
        code: 3,
        name: 'Inactive Vendor Services',
        status: 'INACTIVE',
        owner: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: manager.id,
          name: 'Deepa',
          role: 'MANAGER',
        },
      },
      {
        id: 'v-on-hold',
        code: 4,
        name: 'Suspended On-Hold Agency',
        status: 'ON_HOLD',
        owner: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: manager.id,
          name: 'Deepa',
          role: 'MANAGER',
        },
      },
    ]);

    const result = await service.list(
      boss,
      makeQuery({ status: 'INACTIVE', sort: '-supplied' }),
    );

    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      id: 'v-inactive',
      status: 'INACTIVE',
      supplied: 8,
      placed: 1,
      successPercent: 12.5,
      averageDaysToSubmit: 3,
    });
    expect(result.items[1]).toMatchObject({
      id: 'v-on-hold',
      status: 'ON_HOLD',
      supplied: 4,
      placed: 0,
      successPercent: 0,
      averageDaysToSubmit: null,
    });
  });

  it('sums the jobs totals over keyset pages of vendor ids, never one unbounded id read', async () => {
    const page1 = Array.from({ length: 200 }, (_, i) => ({
      id: `v-${String(i).padStart(3, '0')}`,
    }));
    const page2 = [{ id: 'v-999' }];
    db.$queryRaw
      .mockResolvedValueOnce([]) // page rows
      .mockResolvedValueOnce([
        {
          vendors: 201,
          supplied: 0,
          submitted: 0,
          shortlisted: 0,
          placed: 0,
          seconds: null,
        },
      ])
      .mockResolvedValueOnce(page1)
      .mockResolvedValueOnce(page2);
    db.vendorRequirement.groupBy
      .mockResolvedValueOnce([
        { vendorId: 'v-000', _count: { _all: 3 } },
      ] as never)
      .mockResolvedValueOnce([
        { vendorId: 'v-000', _count: { _all: 1 } },
      ] as never)
      .mockResolvedValueOnce([
        { vendorId: 'v-999', _count: { _all: 2 } },
      ] as never)
      .mockResolvedValueOnce([] as never);
    db.vendor.findMany.mockResolvedValueOnce([]);

    const result = await service.list(boss, makeQuery());

    expect(result.totals).toMatchObject({ jobsShared: 5, jobsAccepted: 1 });
    // rows, totals, then exactly two id pages (the second is short, so no third read).
    expect(db.$queryRaw).toHaveBeenCalledTimes(4);
    const text = (call: unknown[]) =>
      JSON.stringify(
        call.map((part) => (part as { strings?: string[] }).strings ?? part),
      );
    const values = (call: unknown[]) =>
      JSON.stringify(
        call
          .slice(1)
          .flatMap((part) => (part as { values?: unknown[] }).values ?? [part]),
      );
    expect(text(db.$queryRaw.mock.calls[2])).toContain('LIMIT');
    expect(values(db.$queryRaw.mock.calls[2])).not.toContain('v-');
    expect(values(db.$queryRaw.mock.calls[3])).toContain('v-199');
  });

  it('safely omits vendors that no longer exist during transaction read', async () => {
    db.$queryRaw
      .mockResolvedValueOnce([
        {
          id: 'v-exists',
          supplied: 5,
          submitted: 4,
          shortlisted: 2,
          placed: 1,
          seconds: 86_400,
        },
        {
          id: 'v-missing',
          supplied: 2,
          submitted: 1,
          shortlisted: 0,
          placed: 0,
          seconds: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          vendors: 2,
          supplied: 7,
          submitted: 5,
          shortlisted: 2,
          placed: 1,
          seconds: 86_400,
        },
      ]);

    // Only 'v-exists' is returned by vendor.findMany
    db.vendor.findMany.mockResolvedValueOnce([
      {
        id: 'v-exists',
        code: 10,
        name: 'Still Present',
        status: 'ACTIVE',
        owner: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: manager.id,
          name: 'Deepa',
          role: 'MANAGER',
        },
      },
    ]);

    const result = await service.list(boss, makeQuery());

    expect(result.items).toHaveLength(1);
    expect(result.items[0].id).toBe('v-exists');
  });

  it.each([
    'name',
    '-name',
    'code',
    '-code',
    'createdAt',
    '-createdAt',
    'supplied',
    '-supplied',
    'placed',
    '-placed',
    'successPercent',
    '-successPercent',
  ] as const)('applies order by for sort option "%s"', async (sort) => {
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        vendors: 0,
        supplied: 0,
        submitted: 0,
        shortlisted: 0,
        placed: 0,
        seconds: null,
      },
    ]);
    db.vendor.findMany.mockResolvedValueOnce([]);

    const result = await service.list(boss, makeQuery({ sort }));
    expect(result.items).toEqual([]);
    expect(db.$queryRaw).toHaveBeenCalled();
  });
});

describe('vendorCohorts (T-2508, D-22508e)', () => {
  const run = (rows: unknown[][]) => {
    const $queryRaw = vi.fn();
    for (const r of rows) $queryRaw.mockResolvedValueOnce(r);
    return { db: { $queryRaw } as never, $queryRaw };
  };
  const caller = {
    id: 'mgr-1',
    role: 'MANAGER' as const,
    reportsToId: null,
    agencyId: 'agency-1',
  };
  const all = { submitted: 9, shortlisted: 9, seconds: null };

  it("gives each vendor's supplied, ever selected and placed, and the totals over every match", async () => {
    const { db, $queryRaw } = run([
      [{ id: 'v1', supplied: 4, selected: 3, placed: 2, ...all }],
      [{ supplied: 6, selected: 3, placed: 2, ...all }],
    ]);
    const { byVendor, totals } = await vendorCohorts(
      db,
      caller,
      { from: '2026-10-01', to: '2026-10-31', q: 'dee' },
      ['v1', 'v2'],
    );
    expect([...byVendor]).toEqual([
      ['v1', { supplied: 4, selected: 3, placed: 2 }],
    ]);
    expect(totals).toEqual({ supplied: 6, selected: 3, placed: 2 });
    // Both reads bind the caller's scope, the search and the supply window through the shared cohort.
    for (const call of $queryRaw.mock.calls) {
      const sql = Prisma.sql(
        call[0] as TemplateStringsArray,
        ...(call.slice(1) as Prisma.Sql[]),
      );
      expect(sql.values).toEqual(
        expect.arrayContaining([
          'mgr-1',
          '%dee%',
          new Date('2026-09-30T18:30:00Z'),
          new Date('2026-10-31T18:30:00Z'),
        ]),
      );
    }
  });

  it('reads only the totals when the page has no vendor', async () => {
    const { db, $queryRaw } = run([
      [{ supplied: 0, selected: 0, placed: 0, ...all }],
    ]);
    const out = await vendorCohorts(db, caller, {}, []);
    expect(out.byVendor.size).toBe(0);
    expect(out.totals).toEqual({ supplied: 0, selected: 0, placed: 0 });
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });
});
