import { ConflictException, NotFoundException } from '@nestjs/common';
import { SAVED_BUILDER_REPORTS_MAX, periodRange, type Role } from '@fa/shared';
import { savedBuilderReportScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ReportBuilderService } from '../reports/report-builder.service.js';
import {
  NO_SAVED_BUILDER_REPORT,
  SAVED_BUILDER_REPORT_EXISTS,
  SAVED_BUILDER_REPORT_FULL,
  SavedBuilderReportsService,
} from './saved-builder-reports.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const REPORT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const as = (role: Role) => ({
  id: ME,
  role,
  agencyId: AGENCY,
  reportsToId: null,
});
const owner = as('BOSS');
const scope = savedBuilderReportScope(owner);

const savedRow = (over: Record<string, unknown> = {}) => ({
  id: REPORT,
  dataset: 'SUBMISSIONS',
  name: 'Weekly sales',
  columns: ['candidate', 'stage'],
  q: null,
  filter: null,
  period: null,
  createdAt: new Date('2026-12-01T05:30:00.000Z'),
  ...over,
});

function setup() {
  const reads = {
    count: vi.fn().mockResolvedValue(0),
    findFirst: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue(savedRow()),
  };
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    savedBuilderReport: {
      ...reads,
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    scheduledReport: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
  };
  const prisma = {
    savedBuilderReport: {
      findMany: vi.fn().mockResolvedValue([]),
      ...reads,
    },
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  const builder = {
    columns: vi.fn().mockResolvedValue([]),
    preview: vi.fn().mockResolvedValue({ rows: [] }),
  };
  const service = new SavedBuilderReportsService(
    prisma as unknown as PrismaService,
    builder as unknown as ReportBuilderService,
  );
  return { service, prisma, tx, builder };
}

const base = { page: 1, pageSize: 20 };

describe('SavedBuilderReportsService.list', () => {
  it('binds the where to the caller, the archive filter and no extra term', async () => {
    const { service, prisma } = setup();
    await service.list(owner, base);
    const where = prisma.savedBuilderReport.findMany.mock.calls[0]![0].where;
    expect(where).toEqual({ AND: [scope, { archivedAt: null }] });
    expect(scope).toEqual({ ownerId: ME, agencyId: AGENCY });
  });

  it('adds the dataset term only when a dataset is asked', async () => {
    const { service, prisma } = setup();
    await service.list(owner, { ...base, dataset: 'VENDORS' });
    expect(prisma.savedBuilderReport.findMany.mock.calls[0]![0].where).toEqual({
      AND: [scope, { archivedAt: null }, { dataset: 'VENDORS' }],
    });
  });

  it('searches the name case-insensitively, and an empty q adds nothing', async () => {
    const { service, prisma } = setup();
    await service.list(owner, { ...base, q: 'weekly' });
    expect(prisma.savedBuilderReport.findMany.mock.calls[0]![0].where).toEqual({
      AND: [
        scope,
        { archivedAt: null },
        { name: { contains: 'weekly', mode: 'insensitive' } },
      ],
    });
    await service.list(owner, { ...base, q: '' });
    expect(prisma.savedBuilderReport.findMany.mock.calls[1]![0].where).toEqual({
      AND: [scope, { archivedAt: null }],
    });
  });

  it('orders by name then id and counts with the same where', async () => {
    const { service, prisma } = setup();
    prisma.savedBuilderReport.findMany.mockResolvedValue([savedRow()]);
    prisma.savedBuilderReport.count.mockResolvedValue(21);
    const res = await service.list(owner, { page: 2, pageSize: 10 });
    const call = prisma.savedBuilderReport.findMany.mock.calls[0]![0];
    expect(call.orderBy).toEqual([{ name: 'asc' }, { id: 'asc' }]);
    expect(call.skip).toBe(10);
    expect(call.take).toBe(10);
    expect(prisma.savedBuilderReport.count).toHaveBeenCalledWith({
      where: call.where,
    });
    expect(res).toMatchObject({ total: 21, page: 2, pageSize: 10 });
    expect(res.items[0]).toMatchObject({
      dataset: 'SUBMISSIONS',
      createdAt: '2026-12-01T05:30:00.000Z',
    });
  });

  it('keeps reports private even for the Owner and for other roles', async () => {
    const { service, prisma } = setup();
    await service.list(as('MANAGER'), base);
    expect(
      prisma.savedBuilderReport.findMany.mock.calls[0]![0].where.AND[0],
    ).toEqual({
      ownerId: ME,
      agencyId: AGENCY,
    });
  });

  it('returns no items for a page past the end', async () => {
    const { service, prisma } = setup();
    prisma.savedBuilderReport.count.mockResolvedValue(3);
    const res = await service.list(owner, { page: 5, pageSize: 20 });
    expect(res.items).toEqual([]);
    expect(res.total).toBe(3);
  });
});

describe('SavedBuilderReportsService.create', () => {
  const dto = {
    dataset: 'SUBMISSIONS' as const,
    name: 'Weekly sales',
    columns: ['candidate', 'stage'],
  };

  it('stops on a column the builder refuses before any lookup or write', async () => {
    const { service, prisma, builder } = setup();
    const refusal = new Error('bad column');
    builder.columns.mockRejectedValue(refusal);
    await expect(service.create(owner, dto)).rejects.toBe(refusal);
    expect(builder.columns).toHaveBeenCalledWith(
      owner,
      'SUBMISSIONS',
      dto.columns,
    );
    expect(prisma.savedBuilderReport.findFirst).not.toHaveBeenCalled();
    expect(prisma.savedBuilderReport.count).not.toHaveBeenCalled();
    expect(prisma.savedBuilderReport.create).not.toHaveBeenCalled();
  });

  it('refuses a filter the dataset does not have', async () => {
    const { service, prisma } = setup();
    await expect(
      service.create(owner, { ...dto, dataset: 'CLIENTS', filter: 'X' }),
    ).rejects.toThrow('This dataset has no filter.');
    expect(prisma.savedBuilderReport.create).not.toHaveBeenCalled();
  });

  it('stores nulls for an omitted q, filter and period, and takes owner and agency from the caller', async () => {
    const { service, prisma } = setup();
    await service.create(owner, dto);
    expect(prisma.savedBuilderReport.create.mock.calls[0]![0].data).toEqual({
      agencyId: AGENCY,
      ownerId: ME,
      dataset: 'SUBMISSIONS',
      name: 'Weekly sales',
      columns: ['candidate', 'stage'],
      q: null,
      filter: null,
      period: null,
    });
  });

  it('stores a null filter given as null, and the filter, q and period when given', async () => {
    const { service, prisma } = setup();
    await service.create(owner, { ...dto, filter: null });
    expect(
      prisma.savedBuilderReport.create.mock.calls[0]![0].data.filter,
    ).toBeNull();
    await service.create(owner, {
      ...dto,
      q: 'deepa',
      filter: 'JOINED',
      period: 'LAST_7_DAYS',
    });
    expect(
      prisma.savedBuilderReport.create.mock.calls[1]![0].data,
    ).toMatchObject({
      q: 'deepa',
      filter: 'JOINED',
      period: 'LAST_7_DAYS',
    });
  });

  it('looks for a live duplicate name case-insensitively among the caller reports', async () => {
    const { service, prisma } = setup();
    await service.create(owner, dto);
    const mine = { AND: [scope, { archivedAt: null }] };
    expect(prisma.savedBuilderReport.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [mine, { name: { equals: 'Weekly sales', mode: 'insensitive' } }],
      },
      select: { id: true },
    });
    expect(prisma.savedBuilderReport.count).toHaveBeenCalledWith({
      where: mine,
    });
  });

  it('takes a per-owner advisory lock inside one transaction before the checks and the write', async () => {
    const { service, prisma, tx } = setup();
    const order: string[] = [];
    tx.$executeRaw.mockImplementation(() => {
      order.push('lock');
      return Promise.resolve(1);
    });
    tx.savedBuilderReport.findFirst.mockImplementation(() => {
      order.push('check');
      return Promise.resolve(null);
    });
    tx.savedBuilderReport.create.mockImplementation(() => {
      order.push('write');
      return Promise.resolve(savedRow());
    });
    await service.create(owner, dto);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['lock', 'check', 'write']);
    const call = tx.$executeRaw.mock.calls[0] as unknown[];
    expect(call[1]).toBe(`saved-builder-report:${AGENCY}:${ME}`);
  });

  it('refuses a duplicate name with a 409 and creates nothing', async () => {
    const { service, prisma } = setup();
    prisma.savedBuilderReport.findFirst.mockResolvedValue({ id: 'x' });
    const err = await service
      .create(owner, { ...dto, name: 'weekly SALES' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as Error).message).toBe(SAVED_BUILDER_REPORT_EXISTS);
    expect(prisma.savedBuilderReport.create).not.toHaveBeenCalled();
  });

  it('refuses a report past the cap, and allows one below it', async () => {
    const { service, prisma } = setup();
    prisma.savedBuilderReport.count.mockResolvedValue(
      SAVED_BUILDER_REPORTS_MAX,
    );
    const err = await service.create(owner, dto).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as Error).message).toBe(SAVED_BUILDER_REPORT_FULL);
    expect(prisma.savedBuilderReport.create).not.toHaveBeenCalled();

    prisma.savedBuilderReport.count.mockResolvedValue(
      SAVED_BUILDER_REPORTS_MAX - 1,
    );
    await service.create(owner, dto);
    expect(prisma.savedBuilderReport.create).toHaveBeenCalledTimes(1);
  });
});

describe('SavedBuilderReportsService.find', () => {
  it('looks the report up by id, caller scope and archivedAt', async () => {
    const { service, prisma } = setup();
    prisma.savedBuilderReport.findFirst.mockResolvedValue(savedRow());
    const res = await service.find(owner, REPORT);
    expect(prisma.savedBuilderReport.findFirst.mock.calls[0]![0].where).toEqual(
      {
        AND: [{ id: REPORT }, scope, { archivedAt: null }],
      },
    );
    expect(res.id).toBe(REPORT);
  });

  it('is a 404 for another person’s, another agency’s or an archived report', async () => {
    const { service } = setup();
    const err = await service.find(owner, REPORT).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as Error).message).toBe(NO_SAVED_BUILDER_REPORT);
  });
});

describe('SavedBuilderReportsService.run', () => {
  const NOW = new Date('2026-12-05T20:00:00.000Z'); // 01:30 on 6 Dec in India

  it('resolves the period on the India day, not the UTC day', async () => {
    const { service, prisma, builder } = setup();
    prisma.savedBuilderReport.findFirst.mockResolvedValue(
      savedRow({ period: 'LAST_7_DAYS' }),
    );
    await service.run(owner, REPORT, base, NOW);
    const expected = periodRange('LAST_7_DAYS', '2026-12-06');
    expect(expected.to).toBe('2026-12-06');
    const run = builder.preview.mock.calls[0]![2];
    expect(run.from).toBe(expected.from);
    expect(run.to).toBe('2026-12-06');
  });

  it('passes undefined dates, q and filter when the saved report has none', async () => {
    const { service, prisma, builder } = setup();
    prisma.savedBuilderReport.findFirst.mockResolvedValue(savedRow());
    await service.run(owner, REPORT, { page: 3, pageSize: 50 }, NOW);
    expect(builder.preview).toHaveBeenCalledWith(
      owner,
      'SUBMISSIONS',
      {
        columns: ['candidate', 'stage'],
        from: undefined,
        to: undefined,
        q: undefined,
        filter: undefined,
        page: 3,
        pageSize: 50,
      },
      NOW,
    );
  });

  it('passes the saved q and filter', async () => {
    const { service, prisma, builder } = setup();
    prisma.savedBuilderReport.findFirst.mockResolvedValue(
      savedRow({ q: 'deepa', filter: 'JOINED' }),
    );
    await service.run(owner, REPORT, base, NOW);
    expect(builder.preview.mock.calls[0]![2]).toMatchObject({
      q: 'deepa',
      filter: 'JOINED',
    });
  });

  it('is a 404 and never runs the builder when the report is not the caller’s', async () => {
    const { service, builder } = setup();
    await expect(service.run(owner, REPORT, base, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(builder.preview).not.toHaveBeenCalled();
  });
});

describe('SavedBuilderReportsService.remove', () => {
  const NOW = new Date('2026-12-06T10:00:00.000Z');

  it('archives the report and its live schedules in one transaction', async () => {
    const { service, tx, prisma } = setup();
    await service.remove(owner, REPORT, NOW);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.savedBuilderReport.updateMany).toHaveBeenCalledWith({
      where: { AND: [{ id: REPORT }, scope, { archivedAt: null }] },
      data: { archivedAt: NOW },
    });
    expect(tx.scheduledReport.updateMany).toHaveBeenCalledWith({
      where: { builderReportId: REPORT, archivedAt: null },
      data: { archivedAt: NOW },
    });
  });

  it('is a 404 and leaves the schedules alone when no live row matched', async () => {
    const { service, tx } = setup();
    tx.savedBuilderReport.updateMany.mockResolvedValue({ count: 0 });
    const err = await service
      .remove(owner, REPORT, NOW)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as Error).message).toBe(NO_SAVED_BUILDER_REPORT);
    expect(tx.scheduledReport.updateMany).not.toHaveBeenCalled();
  });

  it('answers 404 on a second remove', async () => {
    const { service, tx } = setup();
    await service.remove(owner, REPORT, NOW);
    tx.savedBuilderReport.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.remove(owner, REPORT, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
