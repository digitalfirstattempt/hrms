import {
  BadRequestException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { MY_PERFORMANCE_RULE } from '@fa/shared';
import { vi } from 'vitest';
import { peopleScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { MyOverviewService } from './my-overview.service.js';
import { monthInstants } from './performance-counts.js';
import { TeamTargetsService } from './team-targets.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const, reportsToId: 'owner1' };
const owner = { agencyId: AGENCY, id: 'owner1', role: 'BOSS' as const, reportsToId: null };
/** 13 Nov 2026 India. */
const NOW = new Date('2026-11-13T06:00:00Z');
const d = (day: string) => new Date(`${day}T00:00:00Z`);

describe('TeamTargetsService.list', () => {
  function build() {
    const db = {
      user: {
        count: vi.fn().mockResolvedValue(2),
        findMany: vi.fn().mockResolvedValue([
          { id: 'tl1', name: 'Asha' },
          { id: 'tl2', name: 'Ravi' },
        ]),
      },
      performanceTeamTarget: {
        findMany: vi.fn().mockResolvedValue([
          { teamLeadId: 'tl1', submissionsTarget: 40, joiningsTarget: 6 },
        ]),
        upsert: vi.fn(),
      },
      submission: { count: vi.fn().mockResolvedValue(3) },
    };
    db.user.count.mockResolvedValueOnce(2).mockResolvedValue(4);
    const prisma = {
      ...db,
      $transaction: vi.fn((fn: (t: typeof db) => unknown) => fn(db)),
      user: db.user,
    };
    return { svc: new TeamTargetsService(prisma as unknown as PrismaService), db, prisma };
  }
  const q = { page: 1, pageSize: 20 };

  it('lists active Team Leads in the caller people scope, by name, for the current India month', async () => {
    const { svc, db } = build();
    await svc.list(manager, q, NOW);
    const where = (db.user.findMany.mock.calls[0]![0] as { where: { AND: object[] } }).where;
    expect(where.AND).toEqual([peopleScope(manager), { role: 'TL', archivedAt: null }, {}]);
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: 0, take: 20 }),
    );
    expect(db.performanceTeamTarget.findMany).toHaveBeenCalledWith({
      where: { teamLeadId: { in: ['tl1', 'tl2'] }, month: d('2026-11-01') },
      select: { teamLeadId: true, submissionsTarget: true, joiningsTarget: true },
    });
  });

  it('narrows by name and by a chosen month', async () => {
    const { svc, db } = build();
    const page = await svc.list(owner, { ...q, q: 'as', month: '2026-09' }, NOW);
    const where = (db.user.findMany.mock.calls[0]![0] as { where: { AND: object[] } }).where;
    expect(where.AND[2]).toEqual({ name: { contains: 'as', mode: 'insensitive' } });
    expect(page.month).toBe('2026-09');
  });

  it('shows each team with its members, counted progress and the target, zero when none is set', async () => {
    const { svc } = build();
    const page = await svc.list(manager, q, NOW);
    expect(page.total).toBe(2);
    expect(page.items[0]).toMatchObject({
      teamLead: { id: 'tl1', name: 'Asha' },
      members: 4,
      submissions: 3,
      joinings: 3,
      submissionsTarget: 40,
      joiningsTarget: 6,
    });
    expect(page.items[1]).toMatchObject({
      teamLead: { id: 'tl2' },
      submissionsTarget: 0,
      joiningsTarget: 0,
    });
  });
});

describe('TeamTargetsService.set', () => {
  function build(lead: object | null = { id: 'tl1' }) {
    const prisma = {
      user: { findFirst: vi.fn().mockResolvedValue(lead) },
      performanceTeamTarget: {
        upsert: vi.fn().mockResolvedValue({
          teamLeadId: 'tl1',
          submissionsTarget: 40,
          joiningsTarget: 6,
          setBy: { id: 'mgr1', name: 'Meera' },
          updatedAt: new Date('2026-11-13T06:00:00Z'),
        }),
      },
    };
    return { svc: new TeamTargetsService(prisma as unknown as PrismaService), prisma };
  }
  const dto = { teamLeadId: 'tl1', month: '2026-11', submissionsTarget: 40, joiningsTarget: 6 };

  it('refuses a month before this one with 400 and reads nothing', async () => {
    const { svc, prisma } = build();
    await expect(svc.set(manager, { ...dto, month: '2026-10' }, NOW)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('accepts this month by the India date, even when UTC is still the month before', async () => {
    const { svc } = build();
    await expect(
      svc.set(manager, { ...dto, month: '2026-12' }, new Date('2026-11-30T20:00:00Z')),
    ).resolves.toBeDefined();
  });

  it('answers 404 for a Team Lead outside the caller scope, archived or not a Team Lead', async () => {
    const { svc, prisma } = build(null);
    await expect(svc.set(manager, dto, NOW)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'tl1' }, peopleScope(manager), { role: 'TL', archivedAt: null }] },
      select: { id: true },
    });
  });

  it('upserts by team lead and month, replacing both numbers and recording who set them', async () => {
    const { svc, prisma } = build();
    const out = await svc.set(manager, dto, NOW);
    expect(prisma.performanceTeamTarget.upsert).toHaveBeenCalledWith({
      where: { teamLeadId_month: { teamLeadId: 'tl1', month: d('2026-11-01') } },
      create: {
        teamLeadId: 'tl1',
        month: d('2026-11-01'),
        submissionsTarget: 40,
        joiningsTarget: 6,
        setById: 'mgr1',
      },
      update: { submissionsTarget: 40, joiningsTarget: 6, setById: 'mgr1' },
      select: expect.anything(),
    });
    expect(out).toMatchObject({ month: '2026-11', updatedAt: '2026-11-13T06:00:00.000Z' });
  });
});

describe('MyOverviewService', () => {
  const me = { agencyId: AGENCY, id: 'rec1', role: 'RECRUITER' as const, reportsToId: 'tl1' };

  function build(peers: object[] = [], moves: object[] = []) {
    const db = {
      user: { findMany: vi.fn().mockResolvedValue(peers) },
      submission: {
        groupBy: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      submissionStageChange: { findMany: vi.fn().mockResolvedValue(moves) },
    };
    const prisma = { $transaction: vi.fn((fn: (t: typeof db) => unknown) => fn(db)) };
    return { svc: new MyOverviewService(prisma as unknown as PrismaService), db };
  }
  const q = {};

  it('has no team when the caller has no line manager and reads no peers', async () => {
    const { svc, db } = build();
    const out = await svc.overview({ ...me, reportsToId: null }, q, NOW);
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(out.teamSize).toBe(0);
    expect(out.month).toBe('2026-11');
  });

  it('reads active colleagues with the same role and line manager, never the caller', async () => {
    const { svc, db } = build();
    await svc.overview(me, { month: '2026-10' }, NOW);
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: { role: 'RECRUITER', reportsToId: 'tl1', archivedAt: null, id: { not: 'rec1' } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 1000,
    });
  });

  it('shows a team figure only with enough colleagues, and never counts fewer', async () => {
    const few = build(Array.from({ length: MY_PERFORMANCE_RULE.MIN_PEERS - 1 }, (_, i) => ({ id: `p${i}` })));
    expect((await few.svc.overview(me, q, NOW)).teamSize).toBe(0);
    const enough = build(Array.from({ length: MY_PERFORMANCE_RULE.MIN_PEERS }, (_, i) => ({ id: `p${i}` })));
    expect((await enough.svc.overview(me, q, NOW)).teamSize).toBe(MY_PERFORMANCE_RULE.MIN_PEERS);
  });

  it("returns the caller's own month: submissions, joinings and funnel", async () => {
    const { svc, db } = build();
    db.submission.groupBy
      .mockResolvedValueOnce([{ ownerId: 'rec1', _count: { _all: 12 } }])
      .mockResolvedValueOnce([{ ownerId: 'rec1', _count: { _all: 3 } }]);
    db.submission.count.mockResolvedValue(5);
    const out = await svc.overview(me, q, NOW);
    expect(out).toMatchObject({ submissions: 12, joinings: 3, dropped: 5 });
    expect(out.funnel[0]).toEqual({ stage: 'INTERESTED', reached: 5 });
    expect(Array.isArray(out.conversions)).toBe(true);
  });

  it('counts the caller own stage moves of the month for the activity heatmap, in the live submissions only', async () => {
    const { svc, db } = build([], [
      { createdAt: new Date('2026-11-03T05:00:00Z') },
      { createdAt: new Date('2026-11-03T08:00:00Z') },
    ]);
    const out = await svc.overview(me, q, NOW);
    expect(db.submissionStageChange.findMany).toHaveBeenCalledWith({
      where: {
        changedById: 'rec1',
        createdAt: monthInstants('2026-11'),
        submission: expect.anything(),
      },
      select: { createdAt: true },
      take: 10_001,
    });
    expect(out.activity).toBeDefined();
  });

  it('refuses a month with more moves than the page can show with 422', async () => {
    const { svc } = build(
      [],
      Array.from({ length: 10_001 }, () => ({ createdAt: new Date('2026-11-03T05:00:00Z') })),
    );
    await expect(svc.overview(me, q, NOW)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });
});
