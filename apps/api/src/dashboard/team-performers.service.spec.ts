import { BadRequestException } from '@nestjs/common';
import { peopleScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { monthScores } from '../performance/performance-counts.js';
import { LEADERBOARD_MAX_PEOPLE } from '../performance/performance.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { TeamPerformersService } from './team-performers.service.js';

vi.mock('../performance/performance-counts.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  monthScores: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const tl = {
  id: 'tl',
  role: 'TL' as const,
  reportsToId: null,
  agencyId: AGENCY,
};
const NOW = new Date('2026-12-05T20:00:00Z');

const person = (i: number) => ({ id: `u${i}`, name: `Deepa ${i}` });
const score = (submissions: number, joinings: number) => ({
  submissions,
  joinings,
});

describe('TeamPerformersService', () => {
  let findMany: ReturnType<typeof vi.fn>;
  let $transaction: ReturnType<typeof vi.fn>;
  let service: TeamPerformersService;

  beforeEach(() => {
    findMany = vi.fn().mockResolvedValue([]);
    const db = { user: { findMany } };
    $transaction = vi.fn((fn: (tx: typeof db) => unknown) => fn(db));
    vi.mocked(monthScores).mockReset().mockResolvedValue(new Map());
    service = new TeamPerformersService({
      $transaction,
    } as unknown as PrismaService);
  });

  it('answers an empty team with no top or lowest, scoring nobody', async () => {
    const res = await service.get(tl, NOW);
    expect(res).toEqual({
      month: '2026-12',
      teamSize: 0,
      top: null,
      lowest: null,
    });
    expect(monthScores).toHaveBeenCalledWith(expect.anything(), [], '2026-12');
  });

  it('reads the active recruiters of the caller’s people scope, in a read transaction', async () => {
    await service.get(tl, NOW);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        AND: [peopleScope(tl), { role: 'RECRUITER' }, { archivedAt: null }],
      },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: LEADERBOARD_MAX_PEOPLE + 1,
    });
    expect($transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
  });

  it('takes the month in India, not UTC', async () => {
    // 19:00 UTC on 30 Nov is already 1 Dec in India.
    const res = await service.get(tl, new Date('2026-11-30T19:00:00Z'));
    expect(res.month).toBe('2026-12');
    expect(monthScores).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      '2026-12',
    );
  });

  it('accepts exactly the largest team', async () => {
    findMany.mockResolvedValue(
      Array.from({ length: LEADERBOARD_MAX_PEOPLE }, (_, i) => person(i)),
    );
    const res = await service.get(tl, NOW);
    expect(res.teamSize).toBe(LEADERBOARD_MAX_PEOPLE);
  });

  it('is 400 one recruiter past the limit, and scores nobody', async () => {
    findMany.mockResolvedValue(
      Array.from({ length: LEADERBOARD_MAX_PEOPLE + 1 }, (_, i) => person(i)),
    );
    await expect(service.get(tl, NOW)).rejects.toThrow(
      new BadRequestException(
        `The team has more than ${LEADERBOARD_MAX_PEOPLE} recruiters.`,
      ),
    );
    expect(monthScores).not.toHaveBeenCalled();
  });

  it('names the top and the lowest, scoring a recruiter with no row as zero', async () => {
    findMany.mockResolvedValue([person(1), person(2), person(3)]);
    vi.mocked(monthScores).mockResolvedValue(
      new Map([
        ['u1', score(5, 2)],
        ['u2', score(1, 0)],
      ]),
    );
    const res = await service.get(tl, NOW);
    expect(monthScores).toHaveBeenCalledWith(
      expect.anything(),
      ['u1', 'u2', 'u3'],
      '2026-12',
    );
    expect(res).toEqual({
      month: '2026-12',
      teamSize: 3,
      top: {
        userId: 'u1',
        name: 'Deepa 1',
        submissions: 5,
        joinings: 2,
        tiedWith: 0,
      },
      lowest: {
        userId: 'u3',
        name: 'Deepa 3',
        submissions: 0,
        joinings: 0,
        tiedWith: 0,
      },
    });
  });

  it('names nobody when the whole team has no activity, but still counts the team', async () => {
    findMany.mockResolvedValue([person(1), person(2)]);
    const res = await service.get(tl, NOW);
    expect(res).toEqual({
      month: '2026-12',
      teamSize: 2,
      top: null,
      lowest: null,
    });
  });
});
