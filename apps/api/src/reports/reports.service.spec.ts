import { REPORT_EXPORT_MAX_ROWS, type Role } from '@fa/shared';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ExportReportQuery, ReportQuery } from './dto/report.query.js';
import { ReportsService } from './reports.service.js';

const NOW = new Date('2026-10-14T19:00:00Z'); // 00:30 on 15 Oct in India
const caller = (role: Role) => ({ id: 'u1', role, reportsToId: null });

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
    joining: { count: vi.fn().mockResolvedValue(0) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (tx: typeof db) => unknown, _options?: unknown) =>
      fn(db),
    ),
  };
  return {
    db,
    prisma,
    service: new ReportsService(prisma as unknown as PrismaService),
  };
}

const query = (extra: Partial<ReportQuery> = {}) =>
  ({ page: 1, pageSize: 20, ...extra }) as ReportQuery;
const exportQuery = (extra: Partial<ExportReportQuery> = {}) =>
  ({ ...extra }) as ExportReportQuery;

describe('ReportsService', () => {
  it('defaults the window to this India month so far', async () => {
    const { service } = setup();
    const body = await service.list(caller('BOSS'), 'RECRUITER', query(), NOW);
    expect(body.from).toBe('2026-10-01');
    expect(body.to).toBe('2026-10-15');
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
