import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { APP_SETTINGS, type AppSettingKey } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { peopleScope } from '../common/data-scope.js';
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
  agencyId: '00000000-0000-4000-8000-000000000001',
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
    $queryRaw: vi.fn().mockResolvedValue([]),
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
    dailyCount: { groupBy: vi.fn().mockResolvedValue([]) },
  };
  const prisma = {
    ...db,
    $transaction: vi.fn((fn: (c: typeof db) => Promise<unknown>) => fn(db)),
  };
  // The team lead switch as given, every other setting at its registry default (the point values).
  const settings = {
    get: vi.fn((key: AppSettingKey) =>
      Promise.resolve(
        key === 'performance.teamLeadTargets'
          ? teamLeadsRanked
          : APP_SETTINGS[key].default,
      ),
    ),
  };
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
      .mockResolvedValueOnce([{ ownerId: ANN, _count: { _all: 1 } }])
      .mockResolvedValueOnce([{ ownerId: ANN, _count: { _all: 1 } }]);
    db.$queryRaw.mockResolvedValue([{ ownerId: ANN, n: 2 }]);
    db.performanceTarget.findMany.mockResolvedValue([
      { userId: ANN, submissionsTarget: 10, joiningsTarget: 2 },
    ]);
    db.dailyCount.groupBy.mockResolvedValue([
      {
        userId: ANN,
        _sum: { calls: 40, lineups: 6, interviews: 2, selections: 1 },
      },
    ]);
    const res = await service.leaderboard(manager, leaderboardQuery(), NOW);
    expect(res).toMatchObject({
      total: 2,
      page: 1,
      pageSize: 10,
      month: '2026-10',
      teamLeadsRanked: false,
      sort: 'joinings',
      points: { submission: 1, interview: 2, selection: 5, joining: 10 },
    });
    expect(res.items).toEqual([
      {
        rank: 1,
        userId: ANN,
        name: 'Deepa A',
        reportsTo: { id: TL, name: 'Lead' },
        submissions: 3,
        joinings: 1,
        interviews: 2,
        selections: 1,
        // 3 x 1 + 2 x 2 + 1 x 5 + 1 x 10, the Owner's default points.
        score: 22,
        badges: ['FIRST_JOINING', 'TOP_OF_MONTH'],
        submissionsTarget: 10,
        joiningsTarget: 2,
        todaySubmissions: 0,
        todayJoinings: 0,
        dailySubmissionsTarget: 0,
        dailyJoiningsTarget: 0,
        activity: { calls: 40, lineups: 6, interviews: 2, selections: 1 },
      },
      {
        rank: 2,
        userId: BEA,
        name: 'Deepa B',
        reportsTo: null,
        submissions: 5,
        joinings: 0,
        interviews: 0,
        selections: 0,
        score: 5,
        badges: [],
        submissionsTarget: 0,
        joiningsTarget: 0,
        todaySubmissions: 0,
        todayJoinings: 0,
        dailySubmissionsTarget: 0,
        dailyJoiningsTarget: 0,
        activity: { calls: 0, lineups: 0, interviews: 0, selections: 0 },
      },
    ]);
    const where = db.user.findMany.mock.calls[0]?.[0] as {
      where: { AND: unknown[] };
    };
    expect(where.where.AND).toEqual(
      expect.arrayContaining([{ role: 'RECRUITER' }, { archivedAt: null }]),
    );
  });

  it('ranks by score when asked, and a changed point setting changes the score', async () => {
    const { db, settings, service } = setup();
    db.user.findMany.mockResolvedValue(people);
    // ANN: 1 submission and 1 joining. BEA: 6 submissions.
    const counts = () => {
      db.submission.groupBy
        .mockResolvedValueOnce([
          { ownerId: ANN, _count: { _all: 1 } },
          { ownerId: BEA, _count: { _all: 6 } },
        ])
        .mockResolvedValueOnce([{ ownerId: ANN, _count: { _all: 1 } }]);
    };
    counts();
    const byScore = await service.leaderboard(
      manager,
      leaderboardQuery({ sort: 'score' }),
      NOW,
    );
    expect(byScore.sort).toBe('score');
    // ANN 1 + 10 = 11 beats BEA 6.
    expect(byScore.items.map((r) => [r.userId, r.score, r.rank])).toEqual([
      [ANN, 11, 1],
      [BEA, 6, 2],
    ]);

    // The Owner makes a joining worth 0: the same data now scores ANN 1, BEA 6.
    settings.get.mockImplementation((key) =>
      Promise.resolve(
        key === 'performance.pointsPerJoining'
          ? 0
          : key === 'performance.teamLeadTargets'
            ? false
            : APP_SETTINGS[key].default,
      ),
    );
    counts();
    const changed = await service.leaderboard(
      manager,
      leaderboardQuery({ sort: 'score' }),
      NOW,
    );
    expect(changed.points.joining).toBe(0);
    expect(changed.items.map((r) => [r.userId, r.score, r.rank])).toEqual([
      [BEA, 6, 1],
      [ANN, 1, 2],
    ]);
    // Top of the month follows the score, not the joinings.
    expect(changed.items[0]?.badges).toEqual(['TOP_OF_MONTH']);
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
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: TL,
          role: 'TL',
          reportsToId: ME,
        },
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
    agencyId: '00000000-0000-4000-8000-000000000001',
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
      interviews: 0,
      selections: 0,
      score: 2,
      badges: [],
      points: { submission: 1, interview: 2, selection: 5, joining: 10 },
      submissionsTarget: 8,
      joiningsTarget: 1,
      todaySubmissions: 0,
      todayJoinings: 0,
      dailySubmissionsTarget: 0,
      dailyJoiningsTarget: 0,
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
      agencyId: recruiter.agencyId,
    });
  });

  it('adds today’s counted progress and the daily goals saved on this month’s row', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue([{ id: ANN, name: 'Deepa A' }]);
    db.performanceTarget.findMany.mockResolvedValue([
      { userId: ANN, dailySubmissionsTarget: 5, dailyJoiningsTarget: 1 },
    ]);
    // Only the day's two counts have a day in their filter: 2 created, 1 joined (the joining date is a Date).
    db.submission.groupBy.mockImplementation((args: { where: object }) => {
      const where = JSON.stringify(args.where);
      if (where.includes('2026-10-08T18:30:00.000Z'))
        return Promise.resolve([{ ownerId: ANN, _count: { _all: 2 } }]);
      if (where.includes('"joiningDate":"2026-10-09T00:00:00.000Z"'))
        return Promise.resolve([{ ownerId: ANN, _count: { _all: 1 } }]);
      return Promise.resolve([]);
    });
    const res = await service.mine(recruiter, query('2026-09'), NOW);
    expect(res).toMatchObject({
      month: '2026-09',
      todaySubmissions: 2,
      todayJoinings: 1,
      dailySubmissionsTarget: 5,
      dailyJoiningsTarget: 1,
    });
    // The goal is read from the month today falls in, not the month on the page.
    const where = db.performanceTarget.findMany.mock.calls[0]?.[0] as {
      where: { month: Date };
    };
    expect(where.where.month).toEqual(new Date('2026-10-01T00:00:00.000Z'));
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
      service.mine(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: TL,
          role: 'TL',
          reportsToId: ME,
        },
        query(),
        NOW,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('ranks a TL among the manager’s team leads when the setting is on', async () => {
    const { db, service } = setup(true);
    db.user.findMany.mockResolvedValue([{ id: TL, name: 'Deepa Lead' }]);
    const res = await service.mine(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: TL,
        role: 'TL',
        reportsToId: ME,
      },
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
    expect(settings.get).not.toHaveBeenCalledWith(
      'performance.teamLeadTargets',
    );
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
    await service.setTarget(
      {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: TL,
        role: 'TL',
        reportsToId: ME,
      },
      dto,
      NOW,
    );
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

describe('PerformanceService edge cases (R2-15)', () => {
  const people = [
    { id: ANN, name: 'Deepa A', reportsTo: null },
    { id: BEA, name: 'Deepa B', reportsTo: null },
  ];

  describe('leaderboard', () => {
    it('reads recruiters in the caller’s scope, active only, ordered by name then id, one past the limit', async () => {
      const { db, service } = setup();
      await service.leaderboard(manager, leaderboardQuery(), NOW);
      expect(db.user.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            peopleScope(manager),
            { role: 'RECRUITER' },
            { archivedAt: null },
          ],
        },
        select: {
          id: true,
          name: true,
          reportsTo: { select: { id: true, name: true } },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: LEADERBOARD_MAX_PEOPLE + 1,
      });
    });

    it('reads the team lead setting for the caller’s own agency', async () => {
      const { settings, service } = setup(true);
      await service.leaderboard(manager, leaderboardQuery({ role: 'TL' }), NOW);
      expect(settings.get).toHaveBeenCalledWith(
        'performance.teamLeadTargets',
        manager.agencyId,
      );
    });

    it('ranks exactly the limit of people without refusing', async () => {
      const { db, service } = setup();
      db.user.findMany.mockResolvedValue(
        Array.from({ length: LEADERBOARD_MAX_PEOPLE }, (_, i) => ({
          id: `u${i}`,
          name: `Deepa ${String(i).padStart(4, '0')}`,
          reportsTo: null,
        })),
      );
      const res = await service.leaderboard(manager, leaderboardQuery(), NOW);
      expect(res.total).toBe(LEADERBOARD_MAX_PEOPLE);
      expect(db.submission.groupBy).toHaveBeenCalled();
    });

    it('gives an empty group an empty page, not an error', async () => {
      const { service } = setup();
      const res = await service.leaderboard(manager, leaderboardQuery(), NOW);
      expect(res).toMatchObject({ items: [], total: 0, month: '2026-10' });
    });

    it('answers a page past the end with no rows and the group total', async () => {
      const { db, service } = setup();
      db.user.findMany.mockResolvedValue(people);
      const res = await service.leaderboard(
        manager,
        leaderboardQuery({ page: 9999 }),
        NOW,
      );
      expect(res.items).toEqual([]);
      expect(res.total).toBe(2);
    });

    it('reads this month’s goals for today’s India day, whatever month the page shows', async () => {
      const { db, service } = setup();
      db.user.findMany.mockResolvedValue(people);
      // 19:00 UTC on 31 Oct is 1 Nov in India.
      const late = new Date('2026-10-31T19:00:00Z');
      await service.leaderboard(
        manager,
        leaderboardQuery({ month: '2026-10' }),
        late,
      );
      const [monthTargets, dayTargets] =
        db.performanceTarget.findMany.mock.calls.map(
          (c) => (c[0] as { where: { month: Date } }).where.month,
        );
      expect(monthTargets).toEqual(new Date('2026-10-01T00:00:00.000Z'));
      expect(dayTargets).toEqual(new Date('2026-11-01T00:00:00.000Z'));
    });

    it('defaults the month to the India month', async () => {
      const { service } = setup();
      const res = await service.leaderboard(
        manager,
        leaderboardQuery(),
        new Date('2026-10-31T19:00:00Z'),
      );
      expect(res.month).toBe('2026-11');
    });

    it('lets the Owner rank team leads with the setting on, searching only that role', async () => {
      const { db, service } = setup(true);
      const owner = { ...manager, role: 'BOSS' as const };
      await service.leaderboard(owner, leaderboardQuery({ role: 'TL' }), NOW);
      expect(db.user.findMany.mock.calls[0]?.[0].where).toEqual({
        AND: [peopleScope(owner), { role: 'TL' }, { archivedAt: null }],
      });
    });
  });

  describe('mine', () => {
    const recruiter = {
      agencyId: manager.agencyId,
      id: ANN,
      role: 'RECRUITER' as const,
      reportsToId: TL as string | null,
    };
    const query = (month?: string) => ({ month }) as MyPerformanceQuery;

    it('gives zeros, no badges and rank 1 of 1 when nobody is in the group', async () => {
      const { db, service } = setup();
      db.user.findMany.mockResolvedValue([]);
      const res = await service.mine(recruiter, query(), NOW);
      expect(res).toMatchObject({
        submissions: 0,
        joinings: 0,
        interviews: 0,
        selections: 0,
        score: 0,
        badges: [],
        rank: 1,
        outOf: 1,
      });
    });

    it('limits the group read to the same team lead’s active people of the same role, bounded', async () => {
      const { db, service } = setup();
      db.user.findMany.mockResolvedValue([{ id: ANN, name: 'Deepa A' }]);
      await service.mine(recruiter, query(), NOW);
      expect(db.user.findMany).toHaveBeenCalledWith({
        where: {
          role: 'RECRUITER',
          archivedAt: null,
          reportsToId: TL,
          agencyId: recruiter.agencyId,
        },
        select: { id: true, name: true },
        orderBy: { id: 'asc' },
        take: LEADERBOARD_MAX_PEOPLE + 1,
      });
    });

    it('accepts a group of exactly the cap', async () => {
      const { db, service } = setup();
      db.user.findMany.mockResolvedValue(
        Array.from({ length: LEADERBOARD_MAX_PEOPLE }, (_, i) => ({
          id: `p-${i}`,
          name: 'Deepa',
        })),
      );
      const res = await service.mine(recruiter, query(), NOW);
      expect(res.outOf).toBe(LEADERBOARD_MAX_PEOPLE);
    });

    it('refuses a group above the cap with a 400 instead of ranking a partial group', async () => {
      const { db, service } = setup();
      db.user.findMany.mockResolvedValue(
        Array.from({ length: LEADERBOARD_MAX_PEOPLE + 1 }, (_, i) => ({
          id: `p-${i}`,
          name: 'Deepa',
        })),
      );
      await expect(
        service.mine(recruiter, query(), NOW),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('reads the caller’s own target row for the month, by the session id', async () => {
      const { db, service } = setup();
      await service.mine(
        { ...recruiter, reportsToId: null },
        query('2026-09'),
        NOW,
      );
      expect(db.performanceTarget.findUnique).toHaveBeenCalledWith({
        where: {
          userId_month: {
            userId: ANN,
            month: new Date('2026-09-01T00:00:00.000Z'),
          },
        },
        select: { submissionsTarget: true, joiningsTarget: true },
      });
    });

    it('with no team lead counts only the caller and reads the saved target', async () => {
      const { db, service } = setup();
      db.submission.groupBy
        .mockResolvedValueOnce([{ ownerId: ANN, _count: { _all: 7 } }])
        .mockResolvedValueOnce([{ ownerId: ANN, _count: { _all: 2 } }]);
      db.performanceTarget.findUnique.mockResolvedValue({
        submissionsTarget: 30,
        joiningsTarget: 4,
      });
      const res = await service.mine(
        { ...recruiter, reportsToId: null },
        query(),
        NOW,
      );
      expect(db.user.findMany).not.toHaveBeenCalled();
      expect(res).toMatchObject({
        submissions: 7,
        joinings: 2,
        submissionsTarget: 30,
        joiningsTarget: 4,
        rank: 1,
        outOf: 1,
      });
      expect(db.submission.groupBy.mock.calls[0]?.[0].where.AND[0]).toEqual({
        ownerId: { in: [ANN] },
      });
    });

    it('asks the team lead setting for the caller’s own agency', async () => {
      const { db, settings, service } = setup(true);
      db.user.findMany.mockResolvedValue([{ id: TL, name: 'Deepa Lead' }]);
      await service.mine(
        { ...recruiter, id: TL, role: 'TL', reportsToId: ME },
        query(),
        NOW,
      );
      expect(settings.get).toHaveBeenCalledWith(
        'performance.teamLeadTargets',
        recruiter.agencyId,
      );
    });

    it('zero fallbacks for today: no counts and no daily goal row', async () => {
      const { service } = setup();
      const res = await service.mine(
        { ...recruiter, reportsToId: null },
        query(),
        NOW,
      );
      expect(res).toMatchObject({
        todaySubmissions: 0,
        todayJoinings: 0,
        dailySubmissionsTarget: 0,
        dailyJoiningsTarget: 0,
      });
    });
  });

  describe('setTarget', () => {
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
      dailySubmissionsTarget: 0,
      dailyJoiningsTarget: 0,
      setBy: { id: ME, name: 'Deepa' },
      updatedAt: new Date('2026-10-09T04:30:00Z'),
    };

    function ready(teamLeadsRanked = false) {
      const ctx = setup(teamLeadsRanked);
      ctx.db.performanceTarget.upsert.mockResolvedValue(saved);
      return ctx;
    }

    it('finds the person in scope, active, with the recruiter role only when the setting is off', async () => {
      const { db, service } = ready();
      await service.setTarget(manager, dto, NOW);
      expect(db.user.findFirst).toHaveBeenCalledWith({
        where: {
          AND: [
            { id: ANN },
            peopleScope(manager),
            { role: { in: ['RECRUITER'] } },
            { archivedAt: null },
          ],
        },
        select: { id: true },
      });
    });

    it('reads the team lead setting for the caller’s agency, for a Manager', async () => {
      const { settings, service } = ready(true);
      await service.setTarget(manager, dto, NOW);
      expect(settings.get).toHaveBeenCalledWith(
        'performance.teamLeadTargets',
        manager.agencyId,
      );
    });

    it('keeps the saved daily goals when they are left out, and writes them when sent', async () => {
      const { db, service } = ready();
      await service.setTarget(manager, dto, NOW);
      const left = db.performanceTarget.upsert.mock.calls[0]?.[0];
      expect(left.update.dailySubmissionsTarget).toBeUndefined();
      expect(left.update.dailyJoiningsTarget).toBeUndefined();
      expect(left.create.dailySubmissionsTarget).toBeUndefined();

      await service.setTarget(
        manager,
        { ...dto, dailySubmissionsTarget: 5, dailyJoiningsTarget: 0 },
        NOW,
      );
      const sent = db.performanceTarget.upsert.mock.calls[1]?.[0];
      // A zero daily goal is a real value, not "left out".
      expect(sent.update).toEqual({
        submissionsTarget: 40,
        joiningsTarget: 3,
        setById: ME,
        dailySubmissionsTarget: 5,
        dailyJoiningsTarget: 0,
      });
      expect(sent.create).toMatchObject({
        userId: ANN,
        dailySubmissionsTarget: 5,
        dailyJoiningsTarget: 0,
      });
    });

    it('writes a zero monthly target as 0', async () => {
      const { db, service } = ready();
      await service.setTarget(
        manager,
        { ...dto, submissionsTarget: 0, joiningsTarget: 0 },
        NOW,
      );
      expect(
        db.performanceTarget.upsert.mock.calls[0]?.[0].update,
      ).toMatchObject({ submissionsTarget: 0, joiningsTarget: 0 });
    });

    it('judges the month by the India day: 19:00 UTC on 31 Oct is already November', async () => {
      const { db, service } = ready();
      const late = new Date('2026-10-31T19:00:00Z');
      await expect(
        service.setTarget(manager, { ...dto, month: '2026-10' }, late),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.user.findFirst).not.toHaveBeenCalled();
      await expect(
        service.setTarget(manager, { ...dto, month: '2026-11' }, late),
      ).resolves.toMatchObject({ month: '2026-11' });
    });

    it('uses the setting-free recruiter filter, and never reads the setting, for a TL', async () => {
      const { settings, service } = ready(true);
      await service.setTarget(
        { ...manager, role: 'TL', reportsToId: ME },
        dto,
        NOW,
      );
      expect(settings.get).not.toHaveBeenCalled();
    });
  });
});

describe('PerformanceService gaps (r2-15)', () => {
  const people = [
    { id: ANN, name: 'Deepa A', reportsTo: { id: TL, name: 'Lead' } },
    { id: BEA, name: 'Deepa B', reportsTo: null },
  ];

  it('treats an empty q as no search: every ranked person stays, with reportsTo null kept as null', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue(people);
    const res = await service.leaderboard(
      manager,
      leaderboardQuery({ q: '' }),
      NOW,
    );
    expect(res.total).toBe(2);
    expect(res.items.map((i) => i.userId)).toEqual([ANN, BEA]);
    expect(res.items[0]?.reportsTo).toEqual({ id: TL, name: 'Lead' });
    expect(res.items[1]?.reportsTo).toBeNull();
  });

  it('matches a search on a name whatever its case', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue(people);
    const res = await service.leaderboard(
      manager,
      leaderboardQuery({ q: 'dEEpa A' }),
      NOW,
    );
    expect(res.items.map((i) => i.userId)).toEqual([ANN]);
    expect(res.total).toBe(1);
  });

  it('gives a person with no target row zero targets and no activity row zero activity', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue(people);
    const res = await service.leaderboard(manager, leaderboardQuery(), NOW);
    for (const item of res.items) {
      expect(item).toMatchObject({
        submissionsTarget: 0,
        joiningsTarget: 0,
        activity: { calls: 0, lineups: 0, interviews: 0, selections: 0 },
      });
    }
  });

  it('mine: a group of two ranks the caller against the other and reports the group size', async () => {
    const { db, service } = setup();
    const recruiter = {
      agencyId: manager.agencyId,
      id: ANN,
      role: 'RECRUITER' as const,
      reportsToId: TL as string | null,
    };
    db.user.findMany.mockResolvedValue([
      { id: ANN, name: 'Deepa A' },
      { id: BEA, name: 'Deepa B' },
    ]);
    const res = await service.mine(recruiter, {} as MyPerformanceQuery, NOW);
    // No activity for either: equal keys share rank 1, group of 2.
    expect(res).toMatchObject({ rank: 1, outOf: 2 });
  });
});
