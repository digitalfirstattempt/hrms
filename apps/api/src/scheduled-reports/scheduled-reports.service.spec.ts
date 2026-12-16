import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { peopleScope } from '../common/data-scope.js';
import { builderRecipientRoles } from '../reports/builder-recipients.js';
import type { CreateScheduledReportDto } from './dto/create-scheduled-report.dto.js';
import { MAIL_NOT_SET_UP, MAIL_SEND_FAILED } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  MAX_SCHEDULES_PER_OWNER,
  ScheduledReportsService,
} from './scheduled-reports.service.js';

vi.mock('../reports/builder-recipients.js', () => ({
  builderRecipientRoles: vi.fn(),
}));

const NOW = new Date('2026-11-25T06:00:00Z');
const owner = {
  id: 'u1',
  role: 'BOSS' as const,
  reportsToId: null,
  agencyId: 'agency-1',
};

const row = (
  id: string,
  run: { status: string; error: string | null } | null,
) => ({
  id,
  kind: 'RECRUITER',
  builderReport: null,
  statusFilter: null,
  frequency: 'WEEKLY',
  weekday: 1,
  dayOfMonth: null,
  sendMinute: 540,
  paused: false,
  createdAt: NOW,
  owner: { id: 'u1', name: 'Deepa' },
  recipients: [],
  runs: run
    ? [
        {
          dueAt: new Date('2026-11-23T03:30:00Z'),
          rowCount: null,
          recipientCount: null,
          ...run,
        },
      ]
    : [],
});

function setup(rows: unknown[]) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const count = vi.fn().mockResolvedValue(rows.length);
  const prisma = {
    scheduledReport: { findMany, count },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  } as unknown as PrismaService;
  return { service: new ScheduledReportsService(prisma), findMany };
}

describe('ScheduledReportsService.list last run error (T-2398a, D-22398aa)', () => {
  it('masks an old raw relay reason, keeps known sentences, null and no run', async () => {
    const { service, findMany } = setup([
      row('s1', {
        status: 'FAILED',
        error: 'connect ECONNREFUSED smtp.example.com:587',
      }),
      row('s2', { status: 'FAILED', error: MAIL_NOT_SET_UP }),
      row('s3', { status: 'SENT', error: null }),
      row('s4', null),
    ]);
    const page = await service.list(owner, { page: 1, pageSize: 20 }, NOW);
    expect(
      page.items.map((i) => (i.lastRun ? i.lastRun.error : 'no run')),
    ).toEqual([MAIL_SEND_FAILED, MAIL_NOT_SET_UP, null, 'no run']);
    expect(page.items[2]?.lastRun).toMatchObject({
      status: 'SENT',
      error: null,
    });
    expect(page.items[3]?.lastRun).toBeNull();
    expect(JSON.stringify(page)).not.toMatch(
      /smtp\.example\.com|587|ECONNREFUSED/,
    );
    // The Owner's list stays bound to the agency and hides archived schedules.
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { AND: [{ agencyId: 'agency-1' }, { archivedAt: null }] },
    });
  });
});

const manager = {
  id: 'm1',
  role: 'MANAGER' as const,
  reportsToId: 'u1',
  agencyId: 'agency-1',
};
const tl = {
  id: 't1',
  role: 'TL' as const,
  reportsToId: 'm1',
  agencyId: 'agency-1',
};
const REC_A = '11111111-1111-4111-8111-111111111111';
const REC_B = '22222222-2222-4222-8222-222222222222';
const SAVED = '33333333-3333-4333-8333-333333333333';
const DENIED = 'You do not have permission to do this.';
const PEOPLE_MESSAGE =
  'Choose people you can send this report to. Archived people, people outside your team and, for a revenue report, people whose role cannot open it cannot get it.';

function rig() {
  const scheduledReport = {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    create: vi.fn().mockResolvedValue(row('s1', null)),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    findFirst: vi.fn().mockResolvedValue(row('s1', null)),
  };
  const user = {
    count: vi.fn().mockResolvedValue(1),
    findMany: vi.fn().mockResolvedValue([]),
  };
  const savedBuilderReport = {
    findFirst: vi
      .fn()
      .mockResolvedValue({ dataset: 'CANDIDATES', columns: ['name'] }),
  };
  const prisma = {
    scheduledReport,
    user,
    savedBuilderReport,
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: unknown) => Promise<unknown>)(prismaTx)
        : Promise.all(arg as Promise<unknown>[]),
  } as unknown as PrismaService;
  const prismaTx = prisma;
  return {
    service: new ScheduledReportsService(prisma),
    prisma,
    scheduledReport,
    user,
    savedBuilderReport,
  };
}

const kindDto = (
  over: Partial<CreateScheduledReportDto> = {},
): CreateScheduledReportDto => ({
  kind: 'RECRUITER',
  frequency: 'WEEKLY',
  weekday: 1,
  time: '09:00',
  recipientIds: [REC_A],
  ...over,
});
const builderDto = (
  over: Partial<CreateScheduledReportDto> = {},
): CreateScheduledReportDto => ({
  builderReportId: SAVED,
  frequency: 'WEEKLY',
  weekday: 1,
  time: '09:00',
  recipientIds: [REC_A],
  ...over,
});

beforeEach(() => {
  vi.mocked(builderRecipientRoles).mockReset();
  vi.mocked(builderRecipientRoles).mockResolvedValue(['BOSS', 'MANAGER']);
});

describe('ScheduledReportsService.list', () => {
  it('lists live schedules in a Manager’s own scope, newest first, and echoes the page', async () => {
    const r = rig();
    r.scheduledReport.findMany.mockResolvedValue([row('s1', null)]);
    r.scheduledReport.count.mockResolvedValue(41);
    const page = await r.service.list(manager, { page: 3, pageSize: 10 }, NOW);
    const where = { AND: [{ ownerId: 'm1' }, { archivedAt: null }] };
    expect(r.scheduledReport.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 20,
        take: 10,
      }),
    );
    expect(r.scheduledReport.count).toHaveBeenCalledWith({ where });
    expect(page).toMatchObject({ total: 41, page: 3, pageSize: 10 });
  });

  it('gives a TL nothing: the scope matches no row', async () => {
    const r = rig();
    await r.service.list(tl, { page: 1, pageSize: 20 }, NOW);
    const where = r.scheduledReport.count.mock.calls[0]?.[0].where;
    expect(where.AND[0]).not.toEqual({ agencyId: 'agency-1' });
    expect(where.AND[1]).toEqual({ archivedAt: null });
  });

  it('shows the next due time for a live schedule and none for a paused one', async () => {
    const r = rig();
    r.scheduledReport.findMany.mockResolvedValue([
      row('s1', null),
      { ...row('s2', null), paused: true },
    ]);
    const page = await r.service.list(owner, { page: 1, pageSize: 20 }, NOW);
    // Monday 09:00 India after Wednesday 25 November is Monday 30 November, 03:30 UTC.
    expect(page.items[0]?.nextDueAt).toBe('2026-11-30T03:30:00.000Z');
    expect(page.items[1]?.nextDueAt).toBeNull();
    expect(page.items[0]).toMatchObject({ time: '09:00', paused: false });
  });

  it('carries the saved report’s name and dataset, and null when the schedule has none', async () => {
    const r = rig();
    r.scheduledReport.findMany.mockResolvedValue([
      row('s1', null),
      {
        ...row('s2', null),
        kind: null,
        builderReport: { id: SAVED, name: 'Pipeline', dataset: 'CANDIDATES' },
      },
    ]);
    const page = await r.service.list(owner, { page: 1, pageSize: 20 }, NOW);
    expect(page.items[0]?.builderReport).toBeNull();
    expect(page.items[1]?.builderReport).toEqual({
      id: SAVED,
      name: 'Pipeline',
      dataset: 'CANDIDATES',
    });
  });
});

describe('ScheduledReportsService.recipientOptions', () => {
  it('lets the Owner pick anyone in the agency, live people only, a page by name', async () => {
    const r = rig();
    r.user.count.mockResolvedValue(7);
    const page = await r.service.recipientOptions(owner, {
      page: 2,
      pageSize: 5,
    });
    const where = { AND: [{ agencyId: 'agency-1' }, { archivedAt: null }] };
    expect(r.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 5,
        take: 5,
      }),
    );
    expect(r.user.count).toHaveBeenCalledWith({ where });
    expect(page).toEqual({ items: [], total: 7, page: 2, pageSize: 5 });
  });

  it('limits a Manager to their people scope', async () => {
    const r = rig();
    await r.service.recipientOptions(manager, { page: 1, pageSize: 20 });
    expect(r.user.count.mock.calls[0]?.[0].where.AND).toEqual([
      peopleScope(manager),
      { archivedAt: null },
    ]);
  });

  it('searches the name case-insensitively', async () => {
    const r = rig();
    await r.service.recipientOptions(owner, {
      page: 1,
      pageSize: 20,
      q: 'dee',
    });
    expect(r.user.count.mock.calls[0]?.[0].where.AND).toContainEqual({
      name: { contains: 'dee', mode: 'insensitive' },
    });
  });

  it('adds the revenue role filter for a client revenue report and none for another report', async () => {
    const r = rig();
    await r.service.recipientOptions(owner, {
      page: 1,
      pageSize: 20,
      kind: 'CLIENT_PROFITABILITY',
    });
    expect(r.user.count.mock.calls[0]?.[0].where.AND).toContainEqual({
      role: { in: ['BOSS', 'MANAGER', 'ACCOUNTS'] },
    });
    await r.service.recipientOptions(owner, {
      page: 1,
      pageSize: 20,
      kind: 'RECRUITER',
    });
    expect(r.user.count.mock.calls[1]?.[0].where.AND).toContainEqual({});
  });

  it('limits a saved report’s picker to the roles offered every column, and to nobody when none is', async () => {
    const r = rig();
    vi.mocked(builderRecipientRoles).mockResolvedValue(['MANAGER']);
    await r.service.recipientOptions(owner, {
      page: 1,
      pageSize: 20,
      builderReportId: SAVED,
    });
    expect(r.user.count.mock.calls[0]?.[0].where.AND).toContainEqual({
      role: { in: ['MANAGER'] },
    });
    vi.mocked(builderRecipientRoles).mockResolvedValue([]);
    await r.service.recipientOptions(owner, {
      page: 1,
      pageSize: 20,
      builderReportId: SAVED,
    });
    expect(r.user.count.mock.calls[1]?.[0].where.AND).toContainEqual({
      role: { in: [] },
    });
  });

  it('is 404 for a saved report that is not the caller’s', async () => {
    const r = rig();
    r.savedBuilderReport.findFirst.mockResolvedValue(null);
    await expect(
      r.service.recipientOptions(owner, {
        page: 1,
        pageSize: 20,
        builderReportId: SAVED,
      }),
    ).rejects.toThrow(
      new NotFoundException('This saved report was not found.'),
    );
    expect(r.user.findMany).not.toHaveBeenCalled();
  });
});

describe('ScheduledReportsService.create (standard report)', () => {
  it.each([
    ['both', { builderReportId: SAVED }],
    ['neither', { kind: undefined }],
  ])('refuses %s of a report and a saved report', async (_name, over) => {
    const r = rig();
    await expect(r.service.create(owner, kindDto(over), NOW)).rejects.toThrow(
      new BadRequestException('Choose a report or one of your saved reports.'),
    );
    expect(r.scheduledReport.create).not.toHaveBeenCalled();
    expect(r.user.count).not.toHaveBeenCalled();
  });

  it('is 403 for a role that cannot open the report, before any recipient check', async () => {
    const r = rig();
    await expect(
      r.service.create(tl, kindDto({ kind: 'CLIENT_PROFITABILITY' }), NOW),
    ).rejects.toThrow(new ForbiddenException(DENIED));
    expect(r.user.count).not.toHaveBeenCalled();
    expect(r.scheduledReport.create).not.toHaveBeenCalled();
  });

  it('is 400 for a status filter on a report that has none', async () => {
    const r = rig();
    await expect(
      r.service.create(owner, kindDto({ statusFilter: 'ACTIVE' }), NOW),
    ).rejects.toThrow(
      new BadRequestException('This report has no status filter.'),
    );
  });

  it('is 400 for an unknown status, naming the filter noun', async () => {
    const r = rig();
    await expect(
      r.service.create(
        owner,
        kindDto({ kind: 'CLIENT', statusFilter: 'NOPE' }),
        NOW,
      ),
    ).rejects.toThrow(new BadRequestException('Choose a valid status.'));
    await expect(
      r.service.create(
        owner,
        kindDto({ kind: 'EXPENSES', statusFilter: 'NOPE' }),
        NOW,
      ),
    ).rejects.toThrow(new BadRequestException('Choose a valid category.'));
  });

  it('stores a weekly schedule with its weekday, no day of month, the minute and the owner', async () => {
    const r = rig();
    r.user.count.mockResolvedValue(2);
    await r.service.create(
      owner,
      kindDto({ weekday: 1, dayOfMonth: 9, recipientIds: [REC_A, REC_B] }),
      NOW,
    );
    expect(r.scheduledReport.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          agencyId: 'agency-1',
          ownerId: 'u1',
          kind: 'RECRUITER',
          statusFilter: null,
          frequency: 'WEEKLY',
          weekday: 1,
          dayOfMonth: null,
          sendMinute: 540,
          activeFrom: NOW,
          recipients: {
            create: [{ userId: REC_A }, { userId: REC_B }],
          },
        },
      }),
    );
  });

  it('stores a monthly schedule with its day of month and no weekday', async () => {
    const r = rig();
    await r.service.create(
      owner,
      kindDto({
        frequency: 'MONTHLY',
        dayOfMonth: 28,
        weekday: 3,
        time: '23:59',
        kind: 'CLIENT',
        statusFilter: 'ACTIVE',
      }),
      NOW,
    );
    expect(r.scheduledReport.create.mock.calls[0]?.[0].data).toMatchObject({
      frequency: 'MONTHLY',
      weekday: null,
      dayOfMonth: 28,
      sendMinute: 23 * 60 + 59,
      statusFilter: 'ACTIVE',
    });
  });

  it('checks recipients as live people in the Owner’s agency', async () => {
    const r = rig();
    await r.service.create(owner, kindDto(), NOW);
    expect(r.user.count).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: { in: [REC_A] } },
          { archivedAt: null },
          {},
          { agencyId: 'agency-1' },
        ],
      },
    });
  });

  it('checks a Manager’s recipients against the people scope, not the whole agency', async () => {
    const r = rig();
    await r.service.create(manager, kindDto(), NOW);
    expect(r.user.count.mock.calls[0]?.[0].where.AND[3]).toEqual(
      peopleScope(manager),
    );
  });

  it('adds the role filter of a client revenue report to the recipient check', async () => {
    const r = rig();
    await r.service.create(owner, kindDto({ kind: 'CLIENT_BILLING' }), NOW);
    expect(r.user.count.mock.calls[0]?.[0].where.AND[2]).toEqual({
      role: { in: ['BOSS', 'MANAGER', 'ACCOUNTS'] },
    });
  });

  it('is 400 when a recipient is archived or outside reach (the count is short)', async () => {
    const r = rig();
    r.user.count.mockResolvedValue(1);
    await expect(
      r.service.create(owner, kindDto({ recipientIds: [REC_A, REC_B] }), NOW),
    ).rejects.toThrow(new BadRequestException(PEOPLE_MESSAGE));
    expect(r.scheduledReport.create).not.toHaveBeenCalled();
  });
});

describe('ScheduledReportsService.create (saved builder report)', () => {
  it('is 403 for a role without the builder, before any saved-report lookup', async () => {
    const r = rig();
    await expect(r.service.create(tl, builderDto(), NOW)).rejects.toThrow(
      new ForbiddenException(DENIED),
    );
    expect(r.savedBuilderReport.findFirst).not.toHaveBeenCalled();
  });

  it('is 400 for a status filter', async () => {
    const r = rig();
    await expect(
      r.service.create(owner, builderDto({ statusFilter: 'ACTIVE' }), NOW),
    ).rejects.toThrow(
      new BadRequestException('A saved report has its own filter.'),
    );
    expect(r.savedBuilderReport.findFirst).not.toHaveBeenCalled();
  });

  it('is 404 for a saved report that is not the caller’s, archived or missing', async () => {
    const r = rig();
    r.savedBuilderReport.findFirst.mockResolvedValue(null);
    await expect(r.service.create(owner, builderDto(), NOW)).rejects.toThrow(
      new NotFoundException('This saved report was not found.'),
    );
    expect(r.savedBuilderReport.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: SAVED },
          { ownerId: 'u1', agencyId: 'agency-1' },
          { archivedAt: null },
        ],
      },
      select: { dataset: true, columns: true },
    });
    expect(r.scheduledReport.create).not.toHaveBeenCalled();
  });

  it('limits recipients to the roles offered every column and stores the saved report with no kind', async () => {
    const r = rig();
    vi.mocked(builderRecipientRoles).mockResolvedValue(['RECRUITER']);
    r.user.count.mockResolvedValue(0);
    await expect(r.service.create(owner, builderDto(), NOW)).rejects.toThrow(
      new BadRequestException(PEOPLE_MESSAGE),
    );
    expect(builderRecipientRoles).toHaveBeenCalledWith(
      expect.anything(),
      'agency-1',
      'CANDIDATES',
      ['name'],
    );
    expect(r.user.count.mock.calls[0]?.[0].where.AND[2]).toEqual({
      role: { in: ['RECRUITER'] },
    });

    r.user.count.mockResolvedValue(1);
    await r.service.create(owner, builderDto(), NOW);
    const data = r.scheduledReport.create.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({
      builderReportId: SAVED,
      agencyId: 'agency-1',
      ownerId: 'u1',
      sendMinute: 540,
      weekday: 1,
      dayOfMonth: null,
      activeFrom: NOW,
    });
    expect(data.kind).toBeUndefined();
  });

  it('stores a monthly saved-report schedule with its day of month', async () => {
    const r = rig();
    await r.service.create(
      owner,
      builderDto({ frequency: 'MONTHLY', dayOfMonth: 5, weekday: 2 }),
      NOW,
    );
    expect(r.scheduledReport.create.mock.calls[0]?.[0].data).toMatchObject({
      frequency: 'MONTHLY',
      weekday: null,
      dayOfMonth: 5,
    });
  });
});

describe('ScheduledReportsService pause, resume, remove', () => {
  const scope = (id: string) => [
    { id },
    { agencyId: 'agency-1' },
    { archivedAt: null },
  ];

  it('pauses only a schedule that is running and answers with it', async () => {
    const r = rig();
    const response = await r.service.pause(owner, 's1', NOW);
    expect(r.scheduledReport.updateMany).toHaveBeenCalledWith({
      where: { AND: [...scope('s1'), { paused: false }] },
      data: { paused: true },
    });
    expect(response.id).toBe('s1');
  });

  it('is 409 when it is already paused and 404 when it is not in scope', async () => {
    const r = rig();
    r.scheduledReport.updateMany.mockResolvedValue({ count: 0 });
    r.scheduledReport.count.mockResolvedValue(1);
    await expect(r.service.pause(owner, 's1', NOW)).rejects.toThrow(
      new ConflictException('This schedule is already paused.'),
    );
    expect(r.scheduledReport.count).toHaveBeenCalledWith({
      where: { AND: scope('s1') },
    });
    r.scheduledReport.count.mockResolvedValue(0);
    await expect(r.service.pause(owner, 's1', NOW)).rejects.toThrow(
      new NotFoundException('This schedule was not found.'),
    );
  });

  it('resumes a paused schedule and restarts from now, so missed times never send', async () => {
    const r = rig();
    await r.service.resume(manager, 's1', NOW);
    expect(r.scheduledReport.updateMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: 's1' },
          { ownerId: 'm1' },
          { archivedAt: null },
          { paused: true },
        ],
      },
      data: { paused: false, activeFrom: NOW },
    });
  });

  it('is 409 when it is not paused', async () => {
    const r = rig();
    r.scheduledReport.updateMany.mockResolvedValue({ count: 0 });
    r.scheduledReport.count.mockResolvedValue(1);
    await expect(r.service.resume(owner, 's1', NOW)).rejects.toThrow(
      new ConflictException('This schedule is not paused.'),
    );
  });

  it('archives a schedule in scope and reads it back even though it is archived now', async () => {
    const r = rig();
    const response = await r.service.remove(owner, 's1', NOW);
    expect(r.scheduledReport.updateMany).toHaveBeenCalledWith({
      where: { AND: scope('s1') },
      data: { archivedAt: NOW },
    });
    expect(r.scheduledReport.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: 's1' }, { agencyId: 'agency-1' }] },
      }),
    );
    expect(response.id).toBe('s1');
  });

  it('is 404 for another Manager’s or a missing schedule and reads nothing', async () => {
    const r = rig();
    r.scheduledReport.updateMany.mockResolvedValue({ count: 0 });
    await expect(r.service.remove(manager, 'other', NOW)).rejects.toThrow(
      new NotFoundException('This schedule was not found.'),
    );
    expect(
      r.scheduledReport.updateMany.mock.calls[0]?.[0].where.AND,
    ).toContainEqual({
      ownerId: 'm1',
    });
    expect(r.scheduledReport.findFirst).not.toHaveBeenCalled();
  });

  it('is 404 when the read finds nothing in scope', async () => {
    const r = rig();
    r.scheduledReport.findFirst.mockResolvedValue(null);
    await expect(r.service.pause(owner, 's1', NOW)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('ScheduledReportsService extra branches', () => {
  it('stores weekday null for a weekly standard schedule created without a weekday', async () => {
    const r = rig();
    await r.service.create(owner, kindDto({ weekday: undefined }), NOW);
    expect(r.scheduledReport.create.mock.calls[0]?.[0].data).toMatchObject({
      frequency: 'WEEKLY',
      weekday: null,
      dayOfMonth: null,
    });
  });

  it('stores day of month null for a monthly standard schedule created without one', async () => {
    const r = rig();
    await r.service.create(
      owner,
      kindDto({
        frequency: 'MONTHLY',
        weekday: undefined,
        dayOfMonth: undefined,
      }),
      NOW,
    );
    expect(r.scheduledReport.create.mock.calls[0]?.[0].data).toMatchObject({
      frequency: 'MONTHLY',
      weekday: null,
      dayOfMonth: null,
    });
  });

  it('stores null day and weekday for a builder schedule created without them', async () => {
    const r = rig();
    await r.service.create(owner, builderDto({ weekday: undefined }), NOW);
    expect(r.scheduledReport.create.mock.calls[0]?.[0].data).toMatchObject({
      weekday: null,
      dayOfMonth: null,
    });
    await r.service.create(
      owner,
      builderDto({ frequency: 'MONTHLY', weekday: undefined }),
      NOW,
    );
    expect(r.scheduledReport.create.mock.calls[1]?.[0].data).toMatchObject({
      weekday: null,
      dayOfMonth: null,
    });
  });

  it('accepts a null status filter on a standard schedule and stores null', async () => {
    const r = rig();
    await r.service.create(
      owner,
      kindDto({ kind: 'CLIENT', statusFilter: null }),
      NOW,
    );
    expect(
      r.scheduledReport.create.mock.calls[0]?.[0].data.statusFilter,
    ).toBeNull();
  });

  it('adds no name term for an empty search', async () => {
    const r = rig();
    await r.service.recipientOptions(owner, { page: 1, pageSize: 20, q: '' });
    expect(r.user.count.mock.calls[0]?.[0].where.AND).toEqual([
      { agencyId: 'agency-1' },
      { archivedAt: null },
    ]);
  });

  it('limits a Team Lead to the people scope, not the whole agency', async () => {
    const r = rig();
    await r.service.recipientOptions(tl, { page: 1, pageSize: 20 });
    expect(r.user.count.mock.calls[0]?.[0].where.AND[0]).toEqual(
      peopleScope(tl),
    );
    expect(r.user.count.mock.calls[0]?.[0].where.AND[0]).not.toEqual({
      agencyId: 'agency-1',
    });
  });

  it('is 404 on resume for another Manager’s schedule', async () => {
    const r = rig();
    r.scheduledReport.updateMany.mockResolvedValue({ count: 0 });
    r.scheduledReport.count.mockResolvedValue(0);
    await expect(r.service.resume(manager, 'other', NOW)).rejects.toThrow(
      new NotFoundException('This schedule was not found.'),
    );
    expect(r.scheduledReport.count).toHaveBeenCalledWith({
      where: {
        AND: [{ id: 'other' }, { ownerId: 'm1' }, { archivedAt: null }],
      },
    });
    expect(r.scheduledReport.findFirst).not.toHaveBeenCalled();
  });

  it('reads a schedule back after remove with no archive filter', async () => {
    const r = rig();
    await r.service.remove(owner, 's1', NOW);
    const where = r.scheduledReport.findFirst.mock.calls[0]?.[0].where;
    expect(JSON.stringify(where)).not.toContain('archivedAt');
  });

  it('is 400 for a builder schedule whose recipients are short of the count', async () => {
    const r = rig();
    r.user.count.mockResolvedValue(0);
    await expect(r.service.create(owner, builderDto(), NOW)).rejects.toThrow(
      new BadRequestException(PEOPLE_MESSAGE),
    );
    expect(r.scheduledReport.create).not.toHaveBeenCalled();
  });
});

describe('ScheduledReportsService.create schedule cap', () => {
  const lockSql = (r: ReturnType<typeof rig>) =>
    (
      (r.prisma as unknown as { $executeRaw: { mock: { calls: unknown[][] } } })
        .$executeRaw.mock.calls[0] as [string[]]
    )[0].join('?');

  it.each([
    ['standard', () => kindDto()],
    ['builder', () => builderDto()],
  ])(
    'is 409 for a %s schedule at the cap and writes nothing',
    async (_n, dto) => {
      const r = rig();
      r.scheduledReport.count.mockResolvedValue(MAX_SCHEDULES_PER_OWNER);
      await expect(r.service.create(owner, dto(), NOW)).rejects.toThrow(
        new ConflictException(
          `You already have ${MAX_SCHEDULES_PER_OWNER} schedules. Delete one first.`,
        ),
      );
      expect(r.scheduledReport.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['standard', () => kindDto()],
    ['builder', () => builderDto()],
  ])('allows a %s schedule one below the cap', async (_n, dto) => {
    const r = rig();
    r.scheduledReport.count.mockResolvedValue(MAX_SCHEDULES_PER_OWNER - 1);
    await r.service.create(owner, dto(), NOW);
    expect(r.scheduledReport.create).toHaveBeenCalledTimes(1);
  });

  it("counts only the caller's live schedules in their agency, after taking a per-owner lock", async () => {
    const r = rig();
    await r.service.create(owner, kindDto(), NOW);
    expect(lockSql(r)).toContain('pg_advisory_xact_lock(hashtext(?))');
    expect(r.scheduledReport.count).toHaveBeenCalledWith({
      where: { agencyId: 'agency-1', ownerId: 'u1', archivedAt: null },
    });
    const raw = (
      r.prisma as unknown as {
        $executeRaw: { mock: { invocationCallOrder: number[] } };
      }
    ).$executeRaw.mock.invocationCallOrder[0];
    expect(raw).toBeLessThan(
      r.scheduledReport.count.mock.invocationCallOrder[0],
    );
    expect(raw).toBeLessThan(
      r.scheduledReport.create.mock.invocationCallOrder[0],
    );
  });
});
