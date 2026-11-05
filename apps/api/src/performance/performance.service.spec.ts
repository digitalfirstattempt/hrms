import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  LeaderboardQuery,
  MyPerformanceQuery,
} from './dto/performance.query.js';
import type { SetTargetDto } from './dto/set-target.dto.js';
import {
  LEADERBOARD_MAX_PEOPLE,
  PerformanceService,
  currentMonth,
} from './performance.service.js';

const ME = '00000000-0000-4000-8000-000000000001';
const TL = '00000000-0000-4000-8000-000000000002';
const ANN = '00000000-0000-4000-8000-000000000003';
const BEA = '00000000-0000-4000-8000-000000000004';
const NOW = new Date('2026-10-09T04:30:00Z');

const manager = {
  id: ME,
  role: 'MANAGER' as const,
  reportsToId: null as string | null,
};

describe('currentMonth', () => {
  it('is the India month, not the UTC one', () => {
    // 19:00 UTC on 31 Oct is 00:30 on 1 Nov in India.
    expect(currentMonth(new Date('2026-10-31T19:00:00Z'))).toBe('2026-11');
    expect(currentMonth(new Date('2026-10-31T18:00:00Z'))).toBe('2026-10');
  });
});

function leaderboardQuery(over: Partial<LeaderboardQuery> = {}) {
  return Object.assign({ page: 1, pageSize: 10 }, over) as LeaderboardQuery;
}

function setup(teamLeadsRanked = false) {
  const db = {
    user: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue({ id: ANN }),
    },
    submission: { groupBy: vi.fn().mockResolvedValue([]) },
    performanceTarget: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn(),
    },
  };
  const prisma = {
    ...db,
    $transaction: vi.fn((fn: (c: typeof db) => Promise<unknown>) => fn(db)),
  };
  const settings = { get: vi.fn().mockResolvedValue(teamLeadsRanked) };
  return {
    db,
    prisma,
    settings,
    service: new PerformanceService(
      prisma as unknown as PrismaService,
      settings as unknown as AppSettingsService,
    ),
  };
}

describe('PerformanceService.leaderboard', () => {
  const people = [
    { id: ANN, name: 'Deepa A', reportsTo: { id: TL, name: 'Lead' } },
    { id: BEA, name: 'Deepa B', reportsTo: null },
  ];

  it('ranks by joinings then submissions and shows targets, zeros for no activity', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue(people);
    db.submission.groupBy
      .mockResolvedValueOnce([
        { ownerId: ANN, _count: { _all: 3 } },
        { ownerId: BEA, _count: { _all: 5 } },
      ])
      .mockResolvedValueOnce([{ ownerId: ANN, _count: { _all: 1 } }]);
    db.performanceTarget.findMany.mockResolvedValue([
      { userId: ANN, submissionsTarget: 10, joiningsTarget: 2 },
    ]);
    const res = await service.leaderboard(manager, leaderboardQuery(), NOW);
    expect(res).toMatchObject({
      total: 2,
      page: 1,
      pageSize: 10,
      month: '2026-10',
      teamLeadsRanked: false,
    });
    expect(res.items).toEqual([
      {
        rank: 1,
        userId: ANN,
        name: 'Deepa A',
        reportsTo: { id: TL, name: 'Lead' },
        submissions: 3,
        joinings: 1,
        submissionsTarget: 10,
        joiningsTarget: 2,
      },
      {
        rank: 2,
        userId: BEA,
        name: 'Deepa B',
        reportsTo: null,
        submissions: 5,
        joinings: 0,
        submissionsTarget: 0,
        joiningsTarget: 0,
      },
    ]);
    const where = db.user.findMany.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(where.where.AND).toEqual(
      expect.arrayContaining([{ role: 'RECRUITER' }, { archivedAt: null }]),
    );
  });

  it('keeps the whole group ranks when a search and a page pick the rows', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue(people);
    db.submission.groupBy
      .mockResolvedValueOnce([{ ownerId: ANN, _count: { _all: 9 } }])
      .mockResolvedValueOnce([]);
    const res = await service.leaderboard(
      manager,
      leaderboardQuery({ q: 'DEEPA B', month: '2026-09' }),
      NOW,
    );
    expect(res.month).toBe('2026-09');
    expect(res.total).toBe(1);
    expect(res.items).toHaveLength(1);
    // B is second in the whole group, though alone in the filtered view
    expect(res.items[0]).toMatchObject({ userId: BEA, rank: 2 });
  });

  it('pages after ranking', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue(people);
    const res = await service.leaderboard(
      manager,
      leaderboardQuery({ page: 2, pageSize: 1 }),
      NOW,
    );
    expect(res.items.map((i) => i.userId)).toEqual([BEA]);
    expect(res.total).toBe(2);
  });

  it('refuses a group over the ranking limit (400)', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue(
      Array.from({ length: LEADERBOARD_MAX_PEOPLE + 1 }, (_, i) => ({
        id: `u${i}`,
        name: `Deepa ${i}`,
        reportsTo: null,
      })),
    );
    await expect(
      service.leaderboard(manager, leaderboardQuery(), NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.submission.groupBy).not.toHaveBeenCalled();
  });

  it('refuses ranking team leads while the setting is off (403)', async () => {
    const { prisma, service } = setup(false);
    await expect(
      service.leaderboard(manager, leaderboardQuery({ role: 'TL' }), NOW),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a TL ranking team leads even with the setting on (403)', async () => {
    const { service } = setup(true);
    await expect(
      service.leaderboard(
        { id: TL, role: 'TL', reportsToId: ME },
        leaderboardQuery({ role: 'TL' }),
        NOW,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('ranks team leads as a separate list when the setting is on', async () => {
    const { db, service } = setup(true);
    db.user.findMany.mockResolvedValue([people[0]]);
    const res = await service.leaderboard(
      manager,
      leaderboardQuery({ role: 'TL' }),
      NOW,
    );
    expect(res.teamLeadsRanked).toBe(true);
    const where = db.user.findMany.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(where.where.AND).toContainEqual({ role: 'TL' });
  });
});

describe('PerformanceService.mine', () => {
  const recruiter = {
    id: ANN,
    role: 'RECRUITER' as const,
    reportsToId: TL as string | null,
  };
  const query = (month?: string) => ({ month }) as MyPerformanceQuery;

  it('gives the own month, the target, the rank and the group size only', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue([
      { id: ANN, name: 'Deepa A' },
      { id: BEA, name: 'Deepa B' },
    ]);
    db.submission.groupBy
      .mockResolvedValueOnce([
        { ownerId: ANN, _count: { _all: 2 } },
        { ownerId: BEA, _count: { _all: 4 } },
      ])
      .mockResolvedValueOnce([{ ownerId: BEA, _count: { _all: 1 } }]);
    db.performanceTarget.findUnique.mockResolvedValue({
      submissionsTarget: 8,
      joiningsTarget: 1,
    });
    const res = await service.mine(recruiter, query(), NOW);
    expect(res).toEqual({
      month: '2026-10',
      submissions: 2,
      joinings: 0,
      submissionsTarget: 8,
      joiningsTarget: 1,
      rank: 2,
      outOf: 2,
    });
    const where = db.user.findMany.mock.calls[0]?.[0] as {
      where: unknown;
    };
    expect(where.where).toEqual({
      role: 'RECRUITER',
      archivedAt: null,
      reportsToId: TL,
    });
  });

  it('is rank 1 of 1 for someone who reports to no one, with no target', async () => {
    const { db, service } = setup();
    const res = await service.mine(
      { ...recruiter, reportsToId: null },
      query('2026-09'),
      NOW,
    );
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(res).toMatchObject({
      month: '2026-09',
      submissions: 0,
      joinings: 0,
      submissionsTarget: 0,
      joiningsTarget: 0,
      rank: 1,
      outOf: 1,
    });
  });

  it('refuses a TL while the setting is off (403)', async () => {
    const { prisma, service } = setup(false);
    await expect(
      service.mine({ id: TL, role: 'TL', reportsToId: ME }, query(), NOW),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('ranks a TL among the manager’s team leads when the setting is on', async () => {
    const { db, service } = setup(true);
    db.user.findMany.mockResolvedValue([{ id: TL, name: 'Deepa Lead' }]);
    const res = await service.mine(
      { id: TL, role: 'TL', reportsToId: ME },
      query(),
      NOW,
    );
    expect(res).toMatchObject({ rank: 1, outOf: 1 });
    const where = db.user.findMany.mock.calls[0]?.[0] as {
      where: { role: string };
    };
    expect(where.where.role).toBe('TL');
  });

  it('does not ask the setting for a recruiter', async () => {
    const { settings, service } = setup();
    await service.mine({ ...recruiter, reportsToId: null }, query(), NOW);
    expect(settings.get).not.toHaveBeenCalled();
  });
});

describe('PerformanceService.setTarget', () => {
  const dto = {
    userId: ANN,
    month: '2026-10',
    submissionsTarget: 40,
    joiningsTarget: 3,
  } as SetTargetDto;
  const saved = {
    userId: ANN,
    submissionsTarget: 40,
    joiningsTarget: 3,
    setBy: { id: ME, name: 'Deepa' },
    updatedAt: new Date('2026-10-09T04:30:00Z'),
  };

  function ready(teamLeadsRanked = false) {
    const ctx = setup(teamLeadsRanked);
    ctx.db.performanceTarget.upsert.mockResolvedValue(saved);
    return ctx;
  }

  function roleFilter(findFirst: ReturnType<typeof vi.fn>) {
    const args = findFirst.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    return args.where.AND;
  }

  it('upserts both numbers with the caller as the setter', async () => {
    const { db, service } = ready();
    const res = await service.setTarget(manager, dto, NOW);
    expect(res).toEqual({
      ...saved,
      month: '2026-10',
      updatedAt: '2026-10-09T04:30:00.000Z',
    });
    const values = { submissionsTarget: 40, joiningsTarget: 3, setById: ME };
    expect(db.performanceTarget.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          userId: ANN,
          month: new Date('2026-10-01T00:00:00Z'),
          ...values,
        },
        update: values,
      }),
    );
    expect(roleFilter(db.user.findFirst)).toContainEqual({
      role: { in: ['RECRUITER'] },
    });
  });

  it('lets the Owner and a Manager target team leads when the setting is on', async () => {
    const { db, service } = ready(true);
    await service.setTarget(manager, dto, NOW);
    expect(roleFilter(db.user.findFirst)).toContainEqual({
      role: { in: ['RECRUITER', 'TL'] },
    });
  });

  it('never lets a TL target team leads, whatever the setting', async () => {
    const { db, settings, service } = ready(true);
    await service.setTarget({ id: TL, role: 'TL', reportsToId: ME }, dto, NOW);
    expect(settings.get).not.toHaveBeenCalled();
    expect(roleFilter(db.user.findFirst)).toContainEqual({
      role: { in: ['RECRUITER'] },
    });
  });

  it('refuses a past month (400) before reading anyone', async () => {
    const { db, service } = ready();
    await expect(
      service.setTarget(manager, { ...dto, month: '2026-09' }, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.user.findFirst).not.toHaveBeenCalled();
  });

  it('accepts a later month', async () => {
    const { service } = ready();
    const res = await service.setTarget(
      manager,
      { ...dto, month: '2026-12' },
      NOW,
    );
    expect(res.month).toBe('2026-12');
  });

  it('is a 404 for someone outside the scope, and writes nothing', async () => {
    const { db, service } = ready();
    db.user.findFirst.mockResolvedValue(null);
    await expect(service.setTarget(manager, dto, NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.performanceTarget.upsert).not.toHaveBeenCalled();
  });
});

describe('PerformanceService: edge cases of ranking and targets', () => {
  const recruiter = {
    id: ANN,
    role: 'RECRUITER' as const,
    reportsToId: TL as string | null,
  };

  it('a recruiter with no activity at all ranks last with zeros, not missing', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue([
      { id: ANN, name: 'Deepa A', reportsTo: null },
      { id: BEA, name: 'Deepa B', reportsTo: null },
    ]);
    db.submission.groupBy
      .mockResolvedValueOnce([{ ownerId: ANN, _count: { _all: 2 } }])
      .mockResolvedValueOnce([]);
    const res = await service.leaderboard(manager, leaderboardQuery(), NOW);
    expect(res.items.map((r) => [r.name, r.submissions, r.joinings])).toEqual([
      ['Deepa A', 2, 0],
      ['Deepa B', 0, 0],
    ]);
  });

  it('a recruiter missing from their own group read gets rank 1 with no numbers', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue([{ id: BEA, name: 'Deepa B' }]);
    db.submission.groupBy.mockResolvedValue([
      { ownerId: BEA, _count: { _all: 4 } },
    ]);
    const res = await service.mine(recruiter, { month: '2026-10' }, NOW);
    expect(res).toMatchObject({
      submissions: 0,
      joinings: 0,
      rank: 1,
      outOf: 1,
    });
  });

  it('a team lead with no manager ranks alone among the group of one', async () => {
    const { db, service } = setup(true);
    db.performanceTarget.findUnique.mockResolvedValue(null);
    const res = await service.mine(
      { id: TL, role: 'TL', reportsToId: null },
      { month: '2026-10' } as MyPerformanceQuery,
      NOW,
    );
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(res).toMatchObject({ rank: 1, outOf: 1, submissionsTarget: 0 });
  });

  it('a manager sets a team lead target only when the setting is on', async () => {
    const { db, service, settings } = setup(true);
    db.user.findFirst.mockResolvedValueOnce({ id: TL });
    db.performanceTarget.upsert.mockResolvedValueOnce({
      userId: TL,
      submissionsTarget: 5,
      joiningsTarget: 1,
      setBy: { id: ME, name: 'Deepa' },
      updatedAt: new Date('2026-10-09T04:30:00Z'),
    });
    const res = await service.setTarget(
      manager,
      {
        userId: TL,
        month: '2026-10',
        submissionsTarget: 5,
        joiningsTarget: 1,
      } as SetTargetDto,
      NOW,
    );
    expect(settings.get).toHaveBeenCalledWith('performance.teamLeadTargets');
    expect(db.user.findFirst.mock.calls[0][0].where.AND[2]).toEqual({
      role: { in: ['RECRUITER', 'TL'] },
    });
    expect(res.userId).toBe(TL);
  });

  it('a manager is refused a team lead target when the setting is off (404)', async () => {
    const { db, service } = setup(false);
    db.user.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.setTarget(
        manager,
        {
          userId: TL,
          month: '2026-10',
          submissionsTarget: 5,
          joiningsTarget: 1,
        } as SetTargetDto,
        NOW,
      ),
    ).rejects.toThrow(new NotFoundException('This person was not found.'));
    expect(db.user.findFirst.mock.calls[0][0].where.AND[2]).toEqual({
      role: { in: ['RECRUITER'] },
    });
    expect(db.performanceTarget.upsert).not.toHaveBeenCalled();
  });

  it('a TL reads the setting only through the target path they are allowed, never a team lead target', async () => {
    const { db, service, settings } = setup(true);
    db.user.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.setTarget(
        { id: TL, role: 'TL', reportsToId: ME },
        {
          userId: ME,
          month: '2026-10',
          submissionsTarget: 1,
          joiningsTarget: 0,
        } as SetTargetDto,
        NOW,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(settings.get).not.toHaveBeenCalled();
  });
});

describe('PerformanceService.mine: an empty group read', () => {
  it('reports rank 1 out of 1 when the group read comes back empty', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue([]);
    const res = await service.mine(
      { id: ANN, role: 'RECRUITER', reportsToId: TL },
      { month: '2026-10' } as MyPerformanceQuery,
      NOW,
    );
    expect(res).toMatchObject({ rank: 1, outOf: 1, submissions: 0 });
  });
});
