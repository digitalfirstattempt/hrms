import { REPORT_EXPORT_MAX_ROWS, type Role } from '@fa/shared';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { JOINED_JOINING } from '../common/joined-joining.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { CompareRecruitersQuery } from './dto/compare.query.js';
import type { DropoutsQuery } from './dto/dropouts.query.js';
import type { ExportReportQuery, ReportQuery } from './dto/report.query.js';
import type { JobCapacityService } from './job-capacity.service.js';
import {
  comparableRecruiters,
  compareRecruiters,
} from './recruiter-comparison.js';
import { recruiterWorkload } from './recruiter-workload.js';
import { REPORTS } from './report-defs.js';
import { ReportsService } from './reports.service.js';

vi.mock('./recruiter-comparison.js', async (importActual) => ({
  ...(await importActual<typeof import('./recruiter-comparison.js')>()),
  comparableRecruiters: vi.fn(),
  compareRecruiters: vi.fn(),
}));
vi.mock('./recruiter-workload.js', () => ({ recruiterWorkload: vi.fn() }));

const NOW = new Date('2026-10-14T19:00:00Z'); // 00:30 on 15 Oct in India
const caller = (role: Role) => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'u1',
  role,
  reportsToId: null,
});

/** A database whose reads all answer zero, except the recruiter count the export cap looks at. */
function setup(recruiterRows = 0) {
  const db = {
    user: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(recruiterRows),
    },
    requirement: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({ _sum: { openings: null } }),
    },
    submission: { count: vi.fn().mockResolvedValue(0) },
    interview: { count: vi.fn().mockResolvedValue(0) },
    joining: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
    },
    client: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
  };
  const prisma = {
    $transaction: vi.fn((fn: (tx: typeof db) => unknown, _options?: unknown) =>
      fn(db),
    ),
  };
  return {
    db,
    prisma,
    service: new ReportsService(
      prisma as unknown as PrismaService,
      {
        agencyCapacity: vi.fn().mockResolvedValue(5),
      } as unknown as JobCapacityService,
    ),
  };
}

const query = (extra: Partial<ReportQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...extra }) as ReportQuery;
const exportQuery = (extra: Partial<ExportReportQuery> = {}) =>
  ({ ...extra }) as ExportReportQuery;

describe('ReportsService', () => {
  it('defaults the window to this whole India month', async () => {
    const { service } = setup();
    const body = await service.list(caller('BOSS'), 'RECRUITER', query(), NOW);
    expect(body.from).toBe('2026-10-01');
    expect(body.to).toBe('2026-10-31');
  });

  it('reads in one repeatable-read transaction', async () => {
    const { service, prisma } = setup();
    await service.list(caller('BOSS'), 'RECRUITER', query(), NOW);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({
      isolationLevel: 'RepeatableRead',
    });
  });

  it('answers an empty report with a totals row, not an error', async () => {
    const { service } = setup();
    const body = await service.list(caller('BOSS'), 'RECRUITER', query(), NOW);
    expect(body.items).toEqual([]);
    expect(body.total).toBe(0);
    expect(body.totals).toEqual(['Total', null, 0, 0, 0, 0, null]);
    expect(body.totals).toHaveLength(body.columns.length);
  });

  it('refuses a role that cannot open the report', async () => {
    const { service } = setup();
    await expect(
      service.list(caller('TL'), 'VENDOR', query(), NOW),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.list(caller('ACCOUNTS'), 'CLIENT', query(), NOW),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a window that ends before it starts', async () => {
    const { service } = setup();
    await expect(
      service.list(
        caller('BOSS'),
        'CLIENT',
        query({ from: '2026-10-10', to: '2026-10-01' }),
        NOW,
      ),
    ).rejects.toThrow('The from date must be on or before the to date.');
  });

  it('checks the status against the report own list', async () => {
    const { service } = setup();
    await expect(
      service.list(caller('BOSS'), 'RECRUITER', query({ status: 'OPEN' }), NOW),
    ).rejects.toThrow('This report has no status filter.');
    await expect(
      service.list(caller('BOSS'), 'JOB', query({ status: 'ACTIVE' }), NOW),
    ).rejects.toThrow('Choose a valid status.');
    await expect(
      service.list(caller('BOSS'), 'JOB', query({ status: 'CLOSED' }), NOW),
    ).resolves.toMatchObject({ kind: 'JOB' });
  });

  it('lists the reports that can by joinings, and refuses the order on the others', async () => {
    const { service, db } = setup();
    await service.list(
      caller('BOSS'),
      'CLIENT',
      query({ sort: 'joinings' }),
      NOW,
    );
    expect(db.joining.findMany).toHaveBeenCalledTimes(1);
    await expect(
      service.list(caller('BOSS'), 'JOB', query({ sort: 'joinings' }), NOW),
    ).rejects.toThrow('This report cannot be listed by joinings.');
  });

  it('refuses to export more rows than the cap instead of cutting the file short', async () => {
    const { service, db } = setup(REPORT_EXPORT_MAX_ROWS + 1);
    await expect(
      service.export(caller('BOSS'), 'RECRUITER', exportQuery(), NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
    // It stopped before counting any row's numbers.
    expect(db.submission.count).not.toHaveBeenCalled();
  });

  it('exports at the cap and names the file after the report and window', async () => {
    const { service } = setup(REPORT_EXPORT_MAX_ROWS);
    const file = await service.export(
      caller('BOSS'),
      'RECRUITER',
      exportQuery({ from: '2026-09-01', to: '2026-09-30' }),
      NOW,
    );
    expect(file.fileName).toBe(
      'recruiter-performance-2026-09-01-to-2026-09-30.csv',
    );
    expect(file.csv.startsWith('﻿Recruiter,Team lead,Submissions')).toBe(true);
  });
});

describe('ReportsService.summary (T-603)', () => {
  it("counts the caller's whole scope over this whole India month by default", async () => {
    const { service, db, prisma } = setup();
    db.submission.count.mockResolvedValue(8);
    db.joining.count.mockResolvedValue(2);
    const summary = await service.summary(caller('MANAGER'), {}, NOW);
    expect(summary).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
      submissions: 8,
      interviews: 0,
      selections: 8,
      joinings: 2,
      successPercent: 25,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({
      isolationLevel: 'RepeatableRead',
    });
  });

  it('counts joinings by joining date, the same call a report row makes', async () => {
    const { service, db } = setup();
    await service.summary(
      caller('MANAGER'),
      { from: '2026-10-05', to: '2026-10-10' },
      NOW,
    );
    const where = db.joining.count.mock.calls[0][0].where.AND;
    expect(where).toContainEqual(JOINED_JOINING);
    expect(where).toContainEqual({
      joiningDate: {
        gte: new Date('2026-10-05T00:00:00.000Z'),
        lte: new Date('2026-10-10T00:00:00.000Z'),
      },
    });
  });

  it("applies the caller's scope to every count", async () => {
    const { service, db } = setup();
    await service.summary(caller('TL'), {}, NOW);
    for (const model of [db.submission, db.interview, db.joining]) {
      expect(JSON.stringify(model.count.mock.calls[0][0])).toContain('u1');
    }
  });

  it('has no success rate when nothing was submitted', async () => {
    const { service } = setup();
    const summary = await service.summary(caller('BOSS'), {}, NOW);
    expect(summary.successPercent).toBeNull();
  });

  it('refuses a window that ends before it starts', async () => {
    const { service, prisma } = setup();
    await expect(
      service.summary(
        caller('BOSS'),
        { from: '2026-10-10', to: '2026-10-01' },
        NOW,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("uses this month's last day for a missing end and its first for a missing start", async () => {
    const { service } = setup();
    expect(
      await service.summary(caller('BOSS'), { from: '2026-09-01' }, NOW),
    ).toMatchObject({ from: '2026-09-01', to: '2026-10-31' });
    expect(
      await service.summary(caller('BOSS'), { to: '2026-10-20' }, NOW),
    ).toMatchObject({ from: '2026-10-01', to: '2026-10-20' });
  });
});

describe('ReportsService filters', () => {
  /** A report whose run and count answer nothing, so only the filters the service built are seen. */
  function stub(kind: 'CLIENT_BILLING' | 'EXPENSES') {
    const run = vi
      .spyOn(REPORTS[kind], 'run')
      .mockResolvedValue({ rows: [], total: 0, totals: [] });
    const count = vi.spyOn(REPORTS[kind], 'count').mockResolvedValue(0);
    return { run, count };
  }
  afterEach(() => vi.restoreAllMocks());

  it('passes the cost centre only to the Client billing report, and an empty one is none', async () => {
    const { service } = setup();
    const { run } = stub('CLIENT_BILLING');
    const body = await service.list(
      caller('BOSS'),
      'CLIENT_BILLING',
      query({ costCentre: 'HQ' }),
      NOW,
    );
    expect(body.kind).toBe('CLIENT_BILLING');
    expect(run.mock.calls[0][2]).toMatchObject({ costCentre: 'HQ' });
    await service.list(
      caller('BOSS'),
      'CLIENT_BILLING',
      query({ costCentre: '' }),
      NOW,
    );
    expect(run.mock.calls[1][2].costCentre).toBeUndefined();
  });

  it('refuses a cost centre on any other report with a 400', async () => {
    const { service, prisma } = setup();
    const run = service.list(
      caller('BOSS'),
      'RECRUITER',
      query({ costCentre: 'HQ' }),
      NOW,
    );
    await expect(run).rejects.toThrow(BadRequestException);
    await expect(run).rejects.toThrow('This report has no cost centre filter.');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('treats an empty status and an empty search as no filter, even on a report with no status filter', async () => {
    const { service } = setup();
    const { run } = stub('CLIENT_BILLING');
    await service.list(
      caller('BOSS'),
      'CLIENT_BILLING',
      query({ status: '', q: '' }),
      NOW,
    );
    expect(run.mock.calls[0][2]).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
      q: undefined,
      status: undefined,
      costCentre: undefined,
    });
  });

  it('keeps a search and an explicit window', async () => {
    const { service } = setup();
    const { run } = stub('EXPENSES');
    await service.list(
      caller('ACCOUNTS'),
      'EXPENSES',
      query({ q: 'taxi', from: '2026-09-01', to: '2026-09-30' }),
      NOW,
    );
    expect(run.mock.calls[0][2]).toMatchObject({
      q: 'taxi',
      from: '2026-09-01',
      to: '2026-09-30',
    });
  });

  it('names a Client billing export file in lower case with dashes', async () => {
    const { service } = setup();
    stub('CLIENT_BILLING');
    const file = await service.export(
      caller('ACCOUNTS'),
      'CLIENT_BILLING',
      exportQuery({ from: '2026-09-01', to: '2026-09-30' }),
      NOW,
    );
    expect(file.fileName).toBe('client-billing-2026-09-01-to-2026-09-30.csv');
    expect(file.rowCount).toBe(0);
  });

  it('exports a match of exactly the cap and refuses one more, naming the number', async () => {
    const { service } = setup();
    const { run, count } = stub('CLIENT_BILLING');
    count.mockResolvedValue(REPORT_EXPORT_MAX_ROWS);
    await service.export(caller('BOSS'), 'CLIENT_BILLING', exportQuery(), NOW);
    expect(run.mock.calls[0][3]).toEqual({
      skip: 0,
      take: REPORT_EXPORT_MAX_ROWS,
    });
    run.mockClear();
    count.mockResolvedValue(REPORT_EXPORT_MAX_ROWS + 1);
    await expect(
      service.export(caller('BOSS'), 'CLIENT_BILLING', exportQuery(), NOW),
    ).rejects.toThrow(`This report has ${REPORT_EXPORT_MAX_ROWS + 1} rows`);
    expect(run).not.toHaveBeenCalled();
  });

  it('checks the role before the window and the filters', async () => {
    const { service, prisma } = setup();
    await expect(
      service.list(
        caller('TL'),
        'CLIENT_BILLING',
        query({ from: '2026-10-10', to: '2026-10-01' }),
        NOW,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.export(caller('RECRUITER'), 'RECRUITER', exportQuery(), NOW),
    ).rejects.toThrow('You do not have permission to do this.');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('ReportsService recruiter views', () => {
  const comparison = vi.mocked(compareRecruiters);
  const comparable = vi.mocked(comparableRecruiters);
  const workload = vi.mocked(recruiterWorkload);
  const compareQuery = (extra: Partial<CompareRecruitersQuery> = {}) =>
    ({ userIds: ['a', 'b'], ...extra }) as CompareRecruitersQuery;
  const dropQuery = (extra: Partial<DropoutsQuery> = {}) =>
    ({ ...extra }) as DropoutsQuery;

  beforeEach(() => {
    comparison.mockReset().mockResolvedValue([]);
    comparable.mockReset().mockResolvedValue({ items: [], total: 0 });
    workload.mockReset();
  });

  describe.each<Role>(['ACCOUNTS', 'RECRUITER'])('as %s', (role) => {
    it('refuses comparable, compare, workload and dropouts with a 403 before opening a transaction', async () => {
      const { service, prisma } = setup();
      const user = caller(role);
      for (const call of [
        () => service.comparable(user, query()),
        () => service.compare(user, compareQuery(), NOW),
        () => service.workload(user, query(), NOW),
        () => service.dropouts(user, dropQuery(), NOW),
      ]) {
        const result = call();
        await expect(result).rejects.toThrow(ForbiddenException);
        await expect(result).rejects.toThrow(
          'You do not have permission to do this.',
        );
      }
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe.each<Role>(['BOSS', 'MANAGER', 'TL'])('as %s', (role) => {
    it('lets the role that opens the Recruiter report in', async () => {
      const { service } = setup();
      const user = caller(role);
      await expect(service.comparable(user, query())).resolves.toBeDefined();
      await expect(
        service.compare(user, compareQuery(), NOW),
      ).resolves.toBeDefined();
    });
  });

  describe('comparable', () => {
    it('answers the page with its number and size in one repeatable-read transaction', async () => {
      const { service, prisma } = setup();
      comparable.mockResolvedValue({
        items: [{ id: 'a', name: 'Deepa', teamLead: null }],
        total: 41,
      });
      const body = await service.comparable(
        caller('BOSS'),
        query({ page: 3, pageSize: 10 }),
      );
      expect(body).toEqual({
        items: [{ id: 'a', name: 'Deepa', teamLead: null }],
        total: 41,
        page: 3,
        pageSize: 10,
      });
      expect(comparable.mock.calls[0][3]).toEqual({ skip: 20, take: 10 });
      expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({
        isolationLevel: 'RepeatableRead',
      });
    });
  });

  describe('compare', () => {
    it('defaults the month to this India month', async () => {
      const { service } = setup();
      const body = await service.compare(caller('BOSS'), compareQuery(), NOW);
      expect(comparison.mock.calls[0][2]).toEqual(['a', 'b']);
      expect(comparison.mock.calls[0][3]).toBe('2026-10');
      expect(body).toEqual({
        month: '2026-10',
        from: '2026-10-01',
        to: '2026-10-31',
        generatedAt: NOW.toISOString(),
        items: [],
      });
    });

    it('uses an explicit month and keeps the id order', async () => {
      const { service } = setup();
      const body = await service.compare(
        caller('BOSS'),
        compareQuery({ month: '2026-02', userIds: ['z', 'y'] }),
        NOW,
      );
      expect(comparison.mock.calls[0][2]).toEqual(['z', 'y']);
      expect(body).toMatchObject({
        month: '2026-02',
        from: '2026-02-01',
        to: '2026-02-28',
      });
    });

    it('rolls over to the next month at India midnight, not UTC midnight', async () => {
      const { service } = setup();
      const lateOnThe30th = new Date('2026-11-30T18:29:59Z'); // 23:59:59 India
      const afterMidnight = new Date('2026-11-30T18:30:00Z'); // 00:00 on 1 Dec India
      expect(
        (await service.compare(caller('BOSS'), compareQuery(), lateOnThe30th))
          .month,
      ).toBe('2026-11');
      expect(
        (await service.compare(caller('BOSS'), compareQuery(), afterMidnight))
          .month,
      ).toBe('2026-12');
    });

    it('passes on a 404 from the comparison and builds no body', async () => {
      const { service } = setup();
      comparison.mockRejectedValue(
        new NotFoundException('One of these recruiters was not found.'),
      );
      await expect(
        service.compare(caller('MANAGER'), compareQuery(), NOW),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('workload', () => {
    it('reads the agency capacity once, outside the transaction, and passes it last', async () => {
      const { service, prisma } = setup();
      workload.mockResolvedValue({
        capacity: 5,
        items: [],
        total: 0,
        overCapacity: 0,
        openJobs: 0,
        activeCandidates: 0,
        unassignedJobs: null,
      });
      const user = caller('MANAGER');
      const body = await service.workload(
        user,
        query({ page: 2, pageSize: 25 }),
        NOW,
      );
      expect(workload.mock.calls[0][3]).toEqual({ skip: 25, take: 25 });
      expect(workload.mock.calls[0][4]).toBe(5);
      expect(body).toMatchObject({
        generatedAt: NOW.toISOString(),
        page: 2,
        pageSize: 25,
        capacity: 5,
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('dropouts', () => {
    function dropDb() {
      const db = {
        interview: {
          groupBy: vi.fn().mockResolvedValue([]),
          count: vi.fn().mockResolvedValue(0),
        },
        interviewChange: { findMany: vi.fn().mockResolvedValue([]) },
        submissionStageChange: { findMany: vi.fn().mockResolvedValue([]) },
      };
      const prisma = {
        $transaction: vi.fn((fn: (tx: typeof db) => unknown) => fn(db)),
      };
      const service = new ReportsService(
        prisma as unknown as PrismaService,
        { agencyCapacity: vi.fn() } as unknown as JobCapacityService,
      );
      return { db, prisma, service };
    }

    it('uses this whole India month when the window is left out', async () => {
      const { service } = dropDb();
      const body = await service.dropouts(caller('BOSS'), dropQuery(), NOW);
      expect(body).toMatchObject({
        from: '2026-10-01',
        to: '2026-10-31',
        generatedAt: NOW.toISOString(),
        dropped: 0,
        reasons: [],
        leakage: [],
      });
      expect(body.noShows.decided).toBe(0);
    });

    it('refuses a window that ends before it starts before opening a transaction', async () => {
      const { service, prisma } = dropDb();
      await expect(
        service.dropouts(
          caller('BOSS'),
          dropQuery({ from: '2026-10-10', to: '2026-10-01' }),
          NOW,
        ),
      ).rejects.toThrow('The from date must be on or before the to date.');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a window over the cap from inside the transaction, reading nothing', async () => {
      const { service, prisma, db } = dropDb();
      const run = service.dropouts(
        caller('BOSS'),
        dropQuery({ from: '2026-01-01', to: '2027-01-02' }),
        NOW,
      );
      await expect(run).rejects.toThrow(BadRequestException);
      await expect(run).rejects.toThrow('Choose a window of at most 366 days.');
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(db.interview.groupBy).not.toHaveBeenCalled();
      expect(db.submissionStageChange.findMany).not.toHaveBeenCalled();
    });

    it('accepts a window of exactly the cap', async () => {
      const { service } = dropDb();
      await expect(
        service.dropouts(
          caller('BOSS'),
          dropQuery({ from: '2026-01-01', to: '2027-01-01' }),
          NOW,
        ),
      ).resolves.toMatchObject({ from: '2026-01-01', to: '2027-01-01' });
    });
  });
});
