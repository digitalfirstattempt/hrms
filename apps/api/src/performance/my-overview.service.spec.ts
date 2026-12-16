import {
  BadRequestException,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ACTIVITY_MAX_MOVES, MIN_PEERS, funnelOf } from './my-overview.js';
import { MyOverviewService } from './my-overview.service.js';
import { monthInstants, monthScores } from './performance-counts.js';
import { LEADERBOARD_MAX_PEOPLE } from './performance.service.js';

vi.mock('./my-overview.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./my-overview.js')>()),
  funnelOf: vi.fn(),
}));
vi.mock('./performance-counts.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./performance-counts.js')>()),
  monthScores: vi.fn(),
}));

const funnelMock = vi.mocked(funnelOf);
const scoresMock = vi.mocked(monthScores);

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const LINE = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const user = {
  id: ME,
  role: 'RECRUITER' as const,
  reportsToId: LINE as string | null,
  agencyId: '00000000-0000-4000-8000-000000000001',
};

const OWN = { reached: [10, 8, 6, 4, 3, 2, 1], dropped: 2 };
const TEAM = { reached: [100, 50, 40, 30, 20, 10, 5], dropped: 9 };

function build(opts: { peers?: number; moves?: Date[] } = {}) {
  const peers = Array.from({ length: opts.peers ?? 0 }, (_, i) => ({
    id: `peer-${i}`,
  }));
  const db = {
    user: { findMany: vi.fn().mockResolvedValue(peers) },
    submissionStageChange: {
      findMany: vi
        .fn()
        .mockResolvedValue(
          (opts.moves ?? []).map((createdAt) => ({ createdAt })),
        ),
    },
  };
  const prisma = {
    $transaction: vi.fn((run: (tx: typeof db) => unknown, _options?: object) =>
      run(db),
    ),
  };
  const service = new MyOverviewService(prisma as unknown as PrismaService);
  return { service, db, prisma, peers };
}

describe('MyOverviewService.overview', () => {
  beforeEach(() => {
    funnelMock.mockReset();
    scoresMock.mockReset();
    scoresMock.mockResolvedValue(
      new Map([[ME, { submissions: 10, joinings: 1 }]]),
    );
    funnelMock.mockResolvedValue(OWN);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('runs every read in one read transaction on the same client', async () => {
    const { service, db, prisma } = build({ peers: MIN_PEERS });
    await service.overview(user, { month: '2026-03' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0]?.[1]).toBe(READ_TRANSACTION);
    expect(scoresMock.mock.calls[0]?.[0]).toBe(db);
    expect(funnelMock.mock.calls[0]?.[0]).toBe(db);
  });

  it('reads colleagues of the same role and line manager, active, the caller left out, bounded', async () => {
    const { service, db } = build();
    await service.overview(user, { month: '2026-03' });
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: {
        role: 'RECRUITER',
        reportsToId: LINE,
        agencyId: user.agencyId,
        archivedAt: null,
        id: { not: ME },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: LEADERBOARD_MAX_PEOPLE + 1,
    });
  });

  it('reads the stage moves of the session user on live submissions in the month', async () => {
    const { service, db } = build();
    await service.overview(user, { month: '2026-03' });
    expect(db.submissionStageChange.findMany).toHaveBeenCalledWith({
      where: {
        changedById: ME,
        createdAt: monthInstants('2026-03'),
        submission: LIVE_SUBMISSION,
      },
      select: { createdAt: true },
      take: ACTIVITY_MAX_MOVES + 1,
    });
    expect(scoresMock).toHaveBeenCalledWith(expect.anything(), [ME], '2026-03');
  });

  it('has no team and reads no colleagues for a caller with no line manager', async () => {
    const { service, db } = build();
    const result = await service.overview(
      { ...user, reportsToId: null },
      { month: '2026-03' },
    );
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(funnelMock).toHaveBeenCalledTimes(1);
    expect(funnelMock).toHaveBeenCalledWith(expect.anything(), [ME], '2026-03');
    expect(result.teamSize).toBe(0);
    expect(result.conversions.every((c) => c.teamPercent === null)).toBe(true);
  });

  it('shows no comparison for a team below the minimum', async () => {
    const { service } = build({ peers: MIN_PEERS - 1 });
    const result = await service.overview(user, { month: '2026-03' });
    expect(funnelMock).toHaveBeenCalledTimes(1);
    expect(result.teamSize).toBe(0);
    expect(result.conversions.every((c) => c.teamPercent === null)).toBe(true);
  });

  it('pools the colleagues into one team funnel at exactly the minimum', async () => {
    funnelMock.mockResolvedValueOnce(OWN).mockResolvedValueOnce(TEAM);
    const { service, peers } = build({ peers: MIN_PEERS });
    const result = await service.overview(user, { month: '2026-03' });
    expect(funnelMock).toHaveBeenCalledTimes(2);
    expect(funnelMock).toHaveBeenCalledWith(
      expect.anything(),
      peers.map((p) => p.id),
      '2026-03',
    );
    expect(result.teamSize).toBe(MIN_PEERS);
    expect(result.conversions[0]?.teamPercent).toBe(50);
  });

  it('returns the month score, funnel and dropped count of the caller', async () => {
    const { service } = build();
    const result = await service.overview(user, { month: '2026-03' });
    expect(result).toMatchObject({
      month: '2026-03',
      submissions: 10,
      joinings: 1,
      dropped: 2,
    });
    expect(result.funnel.map((s) => s.reached)).toEqual(OWN.reached);
    expect(result.activity.days).toHaveLength(31);
  });

  it('gives zero submissions and joinings to a person with no score', async () => {
    scoresMock.mockResolvedValue(new Map());
    const { service } = build();
    const result = await service.overview(user, { month: '2026-03' });
    expect(result.submissions).toBe(0);
    expect(result.joinings).toBe(0);
  });

  it('defaults the month to the current India month', async () => {
    const { service } = build();
    // 19:00 UTC on 30 April is 00:30 on 1 May in India.
    const result = await service.overview(
      user,
      {},
      new Date('2026-04-30T19:00:00Z'),
    );
    expect(result.month).toBe('2026-05');
    const given = await service.overview(
      user,
      { month: '2026-03' },
      new Date('2026-04-30T19:00:00Z'),
    );
    expect(given.month).toBe('2026-03');
  });

  it('counts the moves of the month by India day', async () => {
    const { service } = build({
      moves: [
        new Date('2026-03-09T18:45:00Z'), // 10 March 00:15 India
        new Date('2026-03-10T05:00:00Z'),
        new Date('2026-03-10T06:00:00Z'),
      ],
    });
    const result = await service.overview(user, { month: '2026-03' });
    expect(result.activity.total).toBe(3);
    expect(
      result.activity.days.find((d) => d.day === '2026-03-10')?.moves,
    ).toBe(3);
    // 18:45 UTC on 9 March is already 10 March in India.
    expect(
      result.activity.days.find((d) => d.day === '2026-03-09')?.moves,
    ).toBe(0);
  });

  it('allows exactly the move cap', async () => {
    const moves = Array.from(
      { length: ACTIVITY_MAX_MOVES },
      () => new Date('2026-03-10T05:00:00Z'),
    );
    const { service } = build({ moves });
    const result = await service.overview(user, { month: '2026-03' });
    expect(result.activity.total).toBe(ACTIVITY_MAX_MOVES);
  });

  it('refuses one move more than the cap with a 422 and a log line', async () => {
    const moves = Array.from(
      { length: ACTIVITY_MAX_MOVES + 1 },
      () => new Date('2026-03-10T05:00:00Z'),
    );
    const { service } = build({ moves });
    const error = await service
      .overview(user, { month: '2026-03' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).message).toContain(
      `more than ${ACTIVITY_MAX_MOVES} recorded moves`,
    );
    expect(Logger.prototype.warn).toHaveBeenCalledWith(
      expect.stringContaining(ME),
    );
  });
});

describe('MyOverviewService.overview, team scope and caps', () => {
  beforeEach(() => {
    funnelMock.mockReset();
    scoresMock.mockReset();
    scoresMock.mockResolvedValue(new Map());
    funnelMock.mockResolvedValue(OWN);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('reads colleagues only of the caller agency and of the caller own role', async () => {
    const { service, db } = build();
    await service.overview(
      {
        ...user,
        role: 'TL' as const,
        agencyId: '00000000-0000-4000-8000-0000000000aa',
      },
      { month: '2026-03' },
    );
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          role: 'TL',
          reportsToId: LINE,
          agencyId: '00000000-0000-4000-8000-0000000000aa',
          archivedAt: null,
          id: { not: ME },
        },
      }),
    );
  });

  it('reports a team of exactly the read cap as that many people, and pools only them', async () => {
    funnelMock.mockResolvedValueOnce(OWN).mockResolvedValueOnce(TEAM);
    const { service, peers } = build({ peers: LEADERBOARD_MAX_PEOPLE });
    const result = await service.overview(user, { month: '2026-03' });
    expect(result.teamSize).toBe(LEADERBOARD_MAX_PEOPLE);
    expect(funnelMock.mock.calls[1]?.[1]).toEqual(peers.map((p) => p.id));
  });

  it('refuses a team above the read cap with a 400 instead of pooling a partial team', async () => {
    const { service } = build({ peers: LEADERBOARD_MAX_PEOPLE + 1 });
    await expect(
      service.overview(user, { month: '2026-03' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(funnelMock).not.toHaveBeenCalled();
  });

  it('does not read the stage moves of anyone but the caller, even with a team', async () => {
    const { service, db } = build({ peers: MIN_PEERS });
    await service.overview(user, { month: '2026-03' });
    expect(
      db.submissionStageChange.findMany.mock.calls[0]?.[0].where.changedById,
    ).toBe(ME);
    expect(funnelMock.mock.calls[0]?.[1]).toEqual([ME]);
  });

  it('refuses the move cap overflow even for a caller with no team, and builds no result', async () => {
    const moves = Array.from(
      { length: ACTIVITY_MAX_MOVES + 1 },
      () => new Date('2026-03-10T05:00:00Z'),
    );
    const { service } = build({ moves });
    const error = await service
      .overview({ ...user, reportsToId: null }, { month: '2026-03' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getStatus()).toBe(422);
  });

  it('puts a move at the first and the last India minute of the month in the right bucket', async () => {
    const { service } = build({
      moves: [
        new Date('2026-02-28T18:30:00Z'), // 1 March 00:00 India
        new Date('2026-03-31T18:29:00Z'), // 31 March 23:59 India
      ],
    });
    const result = await service.overview(user, { month: '2026-03' });
    const day = (d: string) =>
      result.activity.days.find((x) => x.day === d)?.moves;
    expect(day('2026-03-01')).toBe(1);
    expect(day('2026-03-31')).toBe(1);
  });

  it('propagates an error from the transaction instead of returning a partial result', async () => {
    const { service, db } = build();
    db.user.findMany.mockRejectedValueOnce(new Error('db down'));
    await expect(service.overview(user, { month: '2026-03' })).rejects.toThrow(
      'db down',
    );
  });
});
