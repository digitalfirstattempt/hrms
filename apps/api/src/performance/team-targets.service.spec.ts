import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import { peopleScope } from '../common/data-scope.js';
import { JOINED_SUBMISSION } from '../common/joined-joining.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TeamsQuery } from './dto/performance.query.js';
import type { SetTeamTargetDto } from './dto/set-target.dto.js';
import { TeamTargetsService } from './team-targets.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '00000000-0000-4000-8000-000000000001';
const LEAD_A = '00000000-0000-4000-8000-0000000000a1';
const LEAD_B = '00000000-0000-4000-8000-0000000000b2';
// 20:00 UTC on 30 Nov is 01:30 on 1 Dec in India.
const NOW = new Date('2026-11-30T20:00:00Z');

const caller = (role: Role, reportsToId: string | null = null) => ({
  agencyId: AGENCY,
  id: ME,
  role,
  reportsToId,
});
const owner = caller('BOSS');
const manager = caller('MANAGER');

const query = (over: Partial<TeamsQuery> = {}) =>
  Object.assign({ page: 1, pageSize: 20 }, over) as TeamsQuery;

function setup() {
  const db = {
    user: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue({ id: LEAD_A }),
    },
    submission: { count: vi.fn().mockResolvedValue(0) },
    performanceTeamTarget: {
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn(),
    },
  };
  const prisma = {
    ...db,
    $transaction: vi.fn((fn: (c: typeof db) => Promise<unknown>) => fn(db)),
  };
  return {
    db,
    prisma,
    service: new TeamTargetsService(prisma as unknown as PrismaService),
  };
}

type FindManyArgs = {
  where: { AND: unknown[] };
  skip: number;
  take: number;
  orderBy: unknown;
};

describe('TeamTargetsService.list', () => {
  it('defaults the month to the India month, not the UTC one', async () => {
    const { db, service } = setup();
    const res = await service.list(owner, query(), NOW);
    expect(res.month).toBe('2026-12');
    expect(db.performanceTeamTarget.findMany.mock.calls[0]?.[0].where).toEqual({
      teamLeadId: { in: [] },
      month: new Date('2026-12-01T00:00:00.000Z'),
    });
  });

  it('uses the month that was sent', async () => {
    const { db, service } = setup();
    const res = await service.list(owner, query({ month: '2026-09' }), NOW);
    expect(res.month).toBe('2026-09');
    expect(
      db.performanceTeamTarget.findMany.mock.calls[0]?.[0].where.month,
    ).toEqual(new Date('2026-09-01T00:00:00.000Z'));
  });

  it('limits the leads to the caller scope and active team leads, for count and rows alike', async () => {
    for (const user of [owner, manager, caller('TL', ME)]) {
      const { db, service } = setup();
      await service.list(user, query(), NOW);
      const expected = {
        AND: [peopleScope(user), { role: 'TL', archivedAt: null }, {}],
      };
      expect(db.user.count).toHaveBeenCalledWith({ where: expected });
      expect(db.user.findMany.mock.calls[0]?.[0].where).toEqual(expected);
    }
  });

  it('matches nobody for a role with no people scope (Accounts)', async () => {
    const { db, service } = setup();
    await service.list(caller('ACCOUNTS'), query(), NOW);
    const where = db.user.findMany.mock.calls[0]?.[0] as FindManyArgs;
    expect(where.where.AND[0]).toEqual(peopleScope(caller('ACCOUNTS')));
    expect(where.where.AND[0]).toEqual({ id: { in: [] } });
  });

  it('adds the name search only when q is sent', async () => {
    const { db, service } = setup();
    await service.list(owner, query({ q: 'dee' }), NOW);
    expect(db.user.count.mock.calls[0]?.[0].where.AND[2]).toEqual({
      name: { contains: 'dee', mode: 'insensitive' },
    });
    expect(db.user.findMany.mock.calls[0]?.[0].where.AND[2]).toEqual({
      name: { contains: 'dee', mode: 'insensitive' },
    });
    db.user.count.mockClear();
    await service.list(owner, query(), NOW);
    expect(db.user.count.mock.calls[0]?.[0].where.AND[2]).toEqual({});
  });

  it('pages the leads by name then id and counts over the same where', async () => {
    const { db, service } = setup();
    db.user.count.mockResolvedValueOnce(45);
    const res = await service.list(
      owner,
      query({ page: 2, pageSize: 20 }),
      NOW,
    );
    const args = db.user.findMany.mock.calls[0]?.[0] as FindManyArgs;
    expect(args).toMatchObject({
      skip: 20,
      take: 20,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    });
    expect(db.user.count.mock.calls[0]?.[0].where).toEqual(args.where);
    expect(res).toMatchObject({ total: 45, page: 2, pageSize: 20 });
  });

  it('answers a page past the end with no items and the total intact', async () => {
    const { db, service } = setup();
    db.user.count.mockResolvedValueOnce(3);
    const res = await service.list(owner, query({ page: 9999 }), NOW);
    expect(res.items).toEqual([]);
    expect(res.total).toBe(3);
    expect(db.user.findMany.mock.calls[0]?.[0].skip).toBe(9998 * 20);
  });

  it('runs in one read transaction', async () => {
    const { prisma, service } = setup();
    await service.list(owner, query(), NOW);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
  });

  it('with no team leads asks for no member count or team score', async () => {
    const { db, service } = setup();
    const res = await service.list(owner, query(), NOW);
    expect(res).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      month: '2026-12',
    });
    // Only the one count of the leads themselves.
    expect(db.user.count).toHaveBeenCalledTimes(1);
    expect(db.submission.count).not.toHaveBeenCalled();
  });

  it('counts each team as the lead plus the active direct reports, and merges the team score', async () => {
    const { db, service } = setup();
    db.user.count.mockImplementation((args: { where: { OR?: unknown[] } }) =>
      Promise.resolve(args.where.OR ? 4 : 2),
    );
    db.user.findMany.mockResolvedValue([
      { id: LEAD_A, name: 'Deepa A' },
      { id: LEAD_B, name: 'Deepa B' },
    ]);
    // submissions then joinings, per lead (the two leads run side by side).
    db.submission.count.mockImplementation(
      (args: { where: { AND: [unknown, { AND: unknown[] }] } }) =>
        Promise.resolve(
          args.where.AND[1].AND[0] === JOINED_SUBMISSION ? 3 : 12,
        ),
    );
    db.performanceTeamTarget.findMany.mockResolvedValue([
      { teamLeadId: LEAD_A, submissionsTarget: 40, joiningsTarget: 6 },
    ]);
    const res = await service.list(owner, query(), NOW);
    expect(res.items).toEqual([
      {
        teamLead: { id: LEAD_A, name: 'Deepa A' },
        members: 4,
        submissions: 12,
        joinings: 3,
        submissionsTarget: 40,
        joiningsTarget: 6,
      },
      {
        // No target row: zeros, not a missing value.
        teamLead: { id: LEAD_B, name: 'Deepa B' },
        members: 4,
        submissions: 12,
        joinings: 3,
        submissionsTarget: 0,
        joiningsTarget: 0,
      },
    ]);
    const teamWhere = (id: string) => ({
      archivedAt: null,
      OR: [{ id }, { reportsToId: id }],
    });
    expect(db.user.count).toHaveBeenCalledWith({ where: teamWhere(LEAD_A) });
    expect(db.user.count).toHaveBeenCalledWith({ where: teamWhere(LEAD_B) });
    // The team score reads submissions owned by that team only.
    const owners = db.submission.count.mock.calls.map(
      (c) => c[0].where.AND[0].owner,
    );
    expect(owners).toContainEqual(teamWhere(LEAD_A));
    expect(owners).toContainEqual(teamWhere(LEAD_B));
    expect(db.performanceTeamTarget.findMany.mock.calls[0]?.[0].where).toEqual({
      teamLeadId: { in: [LEAD_A, LEAD_B] },
      month: new Date('2026-12-01T00:00:00.000Z'),
    });
  });
});

describe('TeamTargetsService.set', () => {
  const dto = {
    teamLeadId: LEAD_A,
    month: '2026-12',
    submissionsTarget: 120,
    joiningsTarget: 0,
  } as SetTeamTargetDto;
  const saved = {
    teamLeadId: LEAD_A,
    submissionsTarget: 120,
    joiningsTarget: 0,
    setBy: { id: ME, name: 'Deepa' },
    updatedAt: new Date('2026-11-30T20:00:00Z'),
  };

  function ready() {
    const ctx = setup();
    ctx.db.performanceTeamTarget.upsert.mockResolvedValue(saved);
    return ctx;
  }

  it('refuses a month before this India month (400) and reads nothing', async () => {
    const { db, service } = ready();
    // In UTC it is still 30 Nov, but in India it is 1 Dec, so November is past.
    await expect(
      service.set(owner, { ...dto, month: '2026-11' }, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        'Targets can be set for this month or a later one.',
      ),
    );
    expect(db.user.findFirst).not.toHaveBeenCalled();
    expect(db.performanceTeamTarget.upsert).not.toHaveBeenCalled();
  });

  it('accepts this India month (inclusive) and a later one', async () => {
    const { service } = ready();
    await expect(service.set(owner, dto, NOW)).resolves.toMatchObject({
      month: '2026-12',
    });
    await expect(
      service.set(owner, { ...dto, month: '2027-01' }, NOW),
    ).resolves.toMatchObject({ month: '2027-01' });
  });

  it('is a 404 for a lead outside the scope, not a team lead or archived, and writes nothing', async () => {
    const { db, service } = ready();
    db.user.findFirst.mockResolvedValue(null);
    await expect(service.set(manager, dto, NOW)).rejects.toThrow(
      new NotFoundException('This team lead was not found.'),
    );
    expect(db.user.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: LEAD_A },
          peopleScope(manager),
          { role: 'TL', archivedAt: null },
        ],
      },
      select: { id: true },
    });
    expect(db.performanceTeamTarget.upsert).not.toHaveBeenCalled();
  });

  it('creates the row for a new month, with the caller as the setter', async () => {
    const { db, service } = ready();
    const res = await service.set(owner, dto, NOW);
    const month = new Date('2026-12-01T00:00:00.000Z');
    expect(db.performanceTeamTarget.upsert).toHaveBeenCalledWith({
      where: { teamLeadId_month: { teamLeadId: LEAD_A, month } },
      create: {
        teamLeadId: LEAD_A,
        month,
        submissionsTarget: 120,
        joiningsTarget: 0,
        setById: ME,
      },
      update: { submissionsTarget: 120, joiningsTarget: 0, setById: ME },
      select: {
        teamLeadId: true,
        submissionsTarget: true,
        joiningsTarget: true,
        setBy: { select: { id: true, name: true } },
        updatedAt: true,
      },
    });
    expect(res).toEqual({
      ...saved,
      month: '2026-12',
      updatedAt: '2026-11-30T20:00:00.000Z',
    });
  });

  it('writes a zero target as 0, never as a missing value', async () => {
    const { db, service } = ready();
    await service.set(
      owner,
      { ...dto, submissionsTarget: 0, joiningsTarget: 0 },
      NOW,
    );
    expect(db.performanceTeamTarget.upsert.mock.calls[0]?.[0].update).toEqual({
      submissionsTarget: 0,
      joiningsTarget: 0,
      setById: ME,
    });
  });

  it('refuses a Team Lead, Recruiter or Accounts caller (403) before reading or writing, even if routed here', async () => {
    for (const role of ['TL', 'RECRUITER', 'ACCOUNTS'] as const) {
      const { db, service } = ready();
      await expect(
        service.set(caller(role, ME), dto, NOW),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(db.user.findFirst).not.toHaveBeenCalled();
      expect(db.performanceTeamTarget.upsert).not.toHaveBeenCalled();
    }
  });
});

describe('TeamTargetsService edge cases (r2-15)', () => {
  it('treats an empty q as no name search, for count and rows alike', async () => {
    const { db, service } = setup();
    await service.list(owner, query({ q: '' }), NOW);
    expect(db.user.count.mock.calls[0]?.[0].where.AND[2]).toEqual({});
    expect(db.user.findMany.mock.calls[0]?.[0].where.AND[2]).toEqual({});
  });

  it('counts a team over active people only (archivedAt null) and with no members still answers 0', async () => {
    const { db, service } = setup();
    db.user.findMany.mockResolvedValue([{ id: LEAD_A, name: 'Deepa A' }]);
    db.user.count.mockResolvedValue(0);
    const res = await service.list(owner, query(), NOW);
    const memberCall = db.user.count.mock.calls
      .map((c) => c[0] as { where: { OR?: unknown[]; archivedAt?: null } })
      .find((a) => a.where.OR);
    expect(memberCall?.where).toEqual({
      archivedAt: null,
      OR: [{ id: LEAD_A }, { reportsToId: LEAD_A }],
    });
    expect(res.items[0]?.members).toBe(0);
  });

  it('refuses this month once India has moved to the next one (31 Dec 20:00 UTC is 1 Jan in India)', async () => {
    const { db, service } = setup();
    const dto = {
      teamLeadId: LEAD_A,
      month: '2026-12',
      submissionsTarget: 5,
      joiningsTarget: 1,
    } as SetTeamTargetDto;
    await expect(
      service.set(owner, dto, new Date('2026-12-31T20:00:00Z')),
    ).rejects.toThrow(
      new BadRequestException(
        'Targets can be set for this month or a later one.',
      ),
    );
    expect(db.user.findFirst).not.toHaveBeenCalled();
    expect(db.performanceTeamTarget.upsert).not.toHaveBeenCalled();
  });
});
