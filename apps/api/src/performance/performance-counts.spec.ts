import { JOINED_SUBMISSION } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  dayScores,
  joinedInMonth,
  monthDate,
  monthFirstDay,
  monthInstants,
  monthScores,
  rankByScore,
  rankPeople,
  teamMonthScore,
} from './performance-counts.js';

const person = (
  id: string,
  name: string,
  submissions: number,
  joinings: number,
) => ({ id, name, submissions, joinings });

describe('rankByScore', () => {
  const scored = (
    id: string,
    name: string,
    score: number,
    joinings: number,
    submissions = 0,
  ) => ({ id, name, score, joinings, submissions });

  it('ranks by score first, then joinings, then submissions', () => {
    const ranked = rankByScore([
      scored('a', 'Deepa A', 10, 1, 0),
      scored('b', 'Deepa B', 30, 0, 30),
      scored('c', 'Deepa C', 10, 1, 4),
      scored('d', 'Deepa D', 10, 0, 10),
    ]);
    expect(ranked.map((p) => [p.id, p.rank])).toEqual([
      ['b', 1],
      ['c', 2],
      ['a', 3],
      ['d', 4],
    ]);
  });

  it('shares a rank only when score, joinings and submissions are all equal', () => {
    const ranked = rankByScore([
      scored('a', 'Deepa A', 10, 1, 2),
      scored('b', 'Deepa B', 10, 1, 2),
      scored('c', 'Deepa C', 10, 0, 10),
    ]);
    expect(ranked.map((p) => p.rank)).toEqual([1, 1, 3]);
  });
});

describe('rankPeople', () => {
  it('ranks by joinings first, then submissions', () => {
    const ranked = rankPeople([
      person('a', 'Deepa A', 30, 1),
      person('b', 'Deepa B', 5, 3),
      person('c', 'Deepa C', 40, 1),
    ]);
    expect(ranked.map((p) => [p.id, p.rank])).toEqual([
      ['b', 1],
      ['c', 2],
      ['a', 3],
    ]);
  });

  it('gives equal scores the same rank and skips the next one', () => {
    const ranked = rankPeople([
      person('a', 'Deepa A', 4, 1),
      person('b', 'Deepa B', 4, 1),
      person('c', 'Deepa C', 2, 0),
    ]);
    expect(ranked.map((p) => p.rank)).toEqual([1, 1, 3]);
  });

  it('puts people with no activity last, all at the same rank', () => {
    const ranked = rankPeople([
      person('a', 'Deepa A', 0, 0),
      person('b', 'Deepa B', 1, 0),
      person('c', 'Deepa C', 0, 0),
    ]);
    expect(ranked.map((p) => [p.id, p.rank])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 2],
    ]);
  });

  it('orders ties by name and does not change its input', () => {
    const input = [person('b', 'Zed', 1, 1), person('a', 'Ann', 1, 1)];
    expect(rankPeople(input).map((p) => p.id)).toEqual(['a', 'b']);
    expect(input.map((p) => p.id)).toEqual(['b', 'a']);
  });

  it('returns nothing for nobody', () => {
    expect(rankPeople([])).toEqual([]);
  });
});

describe('month keys', () => {
  it('turns a month into its first day', () => {
    expect(monthFirstDay('2026-10')).toBe('2026-10-01');
    expect(monthDate('2026-10').toISOString()).toBe('2026-10-01T00:00:00.000Z');
  });
});

describe('dayScores (T-817)', () => {
  it('counts one India day: submissions by creation time, joinings by joining date, zeros for no activity', async () => {
    const groupBy = vi
      .fn()
      .mockResolvedValueOnce([{ ownerId: 'ann', _count: { _all: 2 } }])
      .mockResolvedValueOnce([{ ownerId: 'ann', _count: { _all: 1 } }]);
    const db = {
      submission: { groupBy },
    } as unknown as Prisma.TransactionClient;
    const scores = await dayScores(db, ['ann', 'bob'], '2026-10-31');
    expect(scores.get('ann')).toEqual({ submissions: 2, joinings: 1 });
    expect(scores.get('bob')).toEqual({ submissions: 0, joinings: 0 });
    expect(groupBy.mock.calls[0]?.[0].where.AND[2]).toEqual({
      createdAt: {
        gte: new Date('2026-10-30T18:30:00.000Z'),
        lt: new Date('2026-10-31T18:30:00.000Z'),
      },
    });
    expect(groupBy.mock.calls[1]?.[0].where.AND).toEqual([
      { ownerId: { in: ['ann', 'bob'] } },
      JOINED_SUBMISSION,
      { joining: { joiningDate: new Date('2026-10-31T00:00:00.000Z') } },
    ]);
  });
});

describe('monthScores', () => {
  const ANN = 'ann';
  const run = async (created: unknown[], joined: unknown[]) => {
    const groupBy = vi
      .fn()
      .mockResolvedValueOnce(created)
      .mockResolvedValueOnce(joined);
    const db = {
      submission: { groupBy },
    } as unknown as Prisma.TransactionClient;
    const scores = await monthScores(db, [ANN, 'bob'], '2026-10');
    return { scores, groupBy };
  };

  it('counts submissions by creation time and joinings by joining date, zeros for no activity', async () => {
    const { scores, groupBy } = await run(
      [{ ownerId: ANN, _count: { _all: 5 } }],
      [{ ownerId: ANN, _count: { _all: 2 } }],
    );
    expect(scores.get(ANN)).toEqual({ submissions: 5, joinings: 2 });
    expect(scores.get('bob')).toEqual({ submissions: 0, joinings: 0 });
    expect(groupBy.mock.calls[0]?.[0].where.AND[0]).toEqual({
      ownerId: { in: [ANN, 'bob'] },
    });
    expect(groupBy.mock.calls[0]?.[0].where.AND[1]).toEqual({
      AND: [
        LIVE_SUBMISSION,
        {
          createdAt: {
            gte: new Date('2026-09-30T18:30:00.000Z'),
            lt: new Date('2026-10-31T18:30:00.000Z'),
          },
        },
      ],
    });
  });

  it('counts a joining from the joining date of a live submission at Joined, never from the stage log (T-432, D-095)', async () => {
    const { groupBy } = await run([], []);
    const where = groupBy.mock.calls[1]?.[0].where;
    expect(where).toEqual({
      AND: [
        { ownerId: { in: [ANN, 'bob'] } },
        {
          AND: [
            JOINED_SUBMISSION,
            {
              joining: {
                joiningDate: {
                  gte: new Date('2026-10-01T00:00:00.000Z'),
                  lt: new Date('2026-11-01T00:00:00.000Z'),
                },
              },
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(where)).not.toContain('stageChanges');
  });
});

describe('teamMonthScore', () => {
  it('counts the month with the same two definitions as monthScores over the owners it is given', async () => {
    const count = vi.fn().mockResolvedValueOnce(7).mockResolvedValueOnce(3);
    const db = { submission: { count } } as unknown as Prisma.TransactionClient;
    const owners = { id: { in: ['ann'] } };
    expect(await teamMonthScore(db, owners, '2026-10')).toEqual({
      submissions: 7,
      joinings: 3,
    });
    const submitted = count.mock.calls[0]?.[0].where.AND;
    const joined = count.mock.calls[1]?.[0].where.AND;
    expect(submitted[0]).toEqual({ owner: owners });
    expect(submitted[1].AND).toContainEqual(LIVE_SUBMISSION);
    expect(joined[0]).toEqual({ owner: owners });
    expect(joined[1].AND[0]).toBe(JOINED_SUBMISSION);
    expect(JSON.stringify(joined)).not.toContain('stageChanges');
  });
});

describe('month keys (December and the year end)', () => {
  it('turns December into its first day and its db date', () => {
    expect(monthFirstDay('2026-12')).toBe('2026-12-01');
    expect(monthDate('2026-12').toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('starts a month at midnight India and ends it at the next midnight India, across a year', () => {
    expect(monthInstants('2026-12')).toEqual({
      gte: new Date('2026-11-30T18:30:00.000Z'),
      lt: new Date('2026-12-31T18:30:00.000Z'),
    });
  });

  it('counts a joining date range that crosses the year, with the next month excluded', () => {
    expect(joinedInMonth('2026-12')).toEqual({
      AND: [
        JOINED_SUBMISSION,
        {
          joining: {
            joiningDate: {
              gte: new Date('2026-12-01T00:00:00.000Z'),
              lt: new Date('2027-01-01T00:00:00.000Z'),
            },
          },
        },
      ],
    });
  });
});

describe('monthScores and dayScores (unknown owners)', () => {
  const run = async (
    fn: typeof monthScores | typeof dayScores,
    arg: string,
  ) => {
    const groupBy = vi
      .fn()
      .mockResolvedValueOnce([
        { ownerId: 'stranger', _count: { _all: 9 } },
        { ownerId: 'ann', _count: { _all: 1 } },
      ])
      .mockResolvedValueOnce([{ ownerId: 'stranger', _count: { _all: 4 } }]);
    const db = {
      submission: { groupBy },
    } as unknown as Prisma.TransactionClient;
    return fn(db, ['ann'], arg);
  };

  it.each([
    ['monthScores', monthScores, '2026-10'],
    ['dayScores', dayScores, '2026-10-05'],
  ] as const)(
    '%s ignores a row for an owner it was not asked about',
    async (_name, fn, arg) => {
      const scores = await run(fn, arg);
      expect([...scores.keys()]).toEqual(['ann']);
      expect(scores.get('ann')).toEqual({ submissions: 1, joinings: 0 });
    },
  );

  it('asks for nobody and gets an empty map', async () => {
    const groupBy = vi.fn().mockResolvedValue([]);
    const db = {
      submission: { groupBy },
    } as unknown as Prisma.TransactionClient;
    expect((await monthScores(db, [], '2026-10')).size).toBe(0);
    expect(groupBy.mock.calls[0]?.[0].where.AND[0]).toEqual({
      ownerId: { in: [] },
    });
  });
});

describe('dayScores (exact day)', () => {
  it('matches the joining date exactly, never a range, so the next day is excluded', async () => {
    const groupBy = vi.fn().mockResolvedValue([]);
    const db = {
      submission: { groupBy },
    } as unknown as Prisma.TransactionClient;
    await dayScores(db, ['ann'], '2026-12-31');
    const joining = groupBy.mock.calls[1]?.[0].where.AND[2];
    expect(joining).toEqual({
      joining: { joiningDate: new Date('2026-12-31T00:00:00.000Z') },
    });
  });
});

describe('ranking (ties and missing keys)', () => {
  it('breaks a tie of equal names by id and shares the rank when every key is equal', () => {
    const ranked = rankPeople([
      person('b', 'Deepa', 2, 1),
      person('a', 'Deepa', 2, 1),
    ]);
    expect(ranked.map((p) => [p.id, p.rank])).toEqual([
      ['a', 1],
      ['b', 1],
    ]);
  });

  it('does not share a rank when only the joinings match', () => {
    const ranked = rankPeople([
      person('a', 'Deepa A', 5, 1),
      person('b', 'Deepa B', 4, 1),
    ]);
    expect(ranked.map((p) => p.rank)).toEqual([1, 2]);
  });

  it('does not share a rank by score when only score and joinings match', () => {
    const ranked = rankByScore([
      { id: 'a', name: 'Deepa A', score: 10, joinings: 1, submissions: 5 },
      { id: 'b', name: 'Deepa B', score: 10, joinings: 1, submissions: 4 },
    ]);
    expect(ranked.map((p) => p.rank)).toEqual([1, 2]);
  });

  it('skips to the next rank after a shared rank of three', () => {
    const ranked = rankByScore([
      { id: 'a', name: 'Deepa A', score: 10, joinings: 1, submissions: 2 },
      { id: 'b', name: 'Deepa B', score: 10, joinings: 1, submissions: 2 },
      { id: 'c', name: 'Deepa C', score: 10, joinings: 1, submissions: 2 },
      { id: 'd', name: 'Deepa D', score: 8, joinings: 1, submissions: 2 },
    ]);
    expect(ranked.map((p) => p.rank)).toEqual([1, 1, 1, 4]);
  });

  it('ranks a lone person first', () => {
    expect(rankPeople([person('a', 'Deepa', 0, 0)])[0]?.rank).toBe(1);
  });
});
