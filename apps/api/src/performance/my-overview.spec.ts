import { FUNNEL_STAGES, MY_PERFORMANCE_RULE } from '@fa/shared';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  activityByDay,
  conversions,
  funnelOf,
  funnelSteps,
  percentOf,
  type Funnel,
} from './my-overview.js';

/** A funnel from the seven step counts, first to last. */
const funnel = (reached: number[], dropped = 0): Funnel => ({
  reached,
  dropped,
});

describe('percentOf', () => {
  it('rounds to one decimal and is null with nothing to divide by', () => {
    expect(percentOf(1, 3)).toBe(33.3);
    expect(percentOf(2, 3)).toBe(66.7);
    expect(percentOf(5, 5)).toBe(100);
    expect(percentOf(0, 4)).toBe(0);
    expect(percentOf(0, 0)).toBeNull();
  });
});

describe('funnelSteps', () => {
  it('names each step by its stage, in order', () => {
    const steps = funnelSteps(funnel([20, 10, 8, 6, 4, 2, 1]));
    expect(steps.map((s) => s.stage)).toEqual([...FUNNEL_STAGES]);
    expect(steps.map((s) => s.reached)).toEqual([20, 10, 8, 6, 4, 2, 1]);
  });
});

describe('conversions', () => {
  const own = funnel([20, 10, 5, 5, 2, 1, 1]);

  it('gives one row per step to the next', () => {
    const rows = conversions(own, funnel([100, 50, 25, 20, 10, 5, 2]), 3);
    expect(rows).toHaveLength(FUNNEL_STAGES.length - 1);
    expect(rows[0]).toMatchObject({
      from: 'INTERESTED',
      to: 'CV_SUBMITTED',
      ownPercent: 50,
      teamPercent: 50,
      verdict: 'ON_PAR',
    });
    expect(rows[5]).toMatchObject({ from: 'SELECTED', to: 'JOINED' });
  });

  it('marks a strength and a weak area against the team', () => {
    const team = funnel([100, 40, 40, 40, 40, 40, 40]);
    const rows = conversions(own, team, 3);
    // CV submitted -> Screening: 50% against 100%, weak. Interested -> CV: 50% against 40%, strength.
    expect(rows[0]?.verdict).toBe('STRENGTH');
    expect(rows[1]?.verdict).toBe('WEAK');
  });

  it('says not enough data when the person has too few submissions at a step', () => {
    const rows = conversions(own, funnel([100, 50, 25, 20, 10, 5, 2]), 3);
    // Screening reached 5, interview completed 2: only 5 at the step before is enough, 2 is not.
    expect(rows[4]?.verdict).toBe('NOT_ENOUGH_DATA');
    expect(rows[4]?.ownPercent).toBe(50);
  });

  it('shows no team figure and no verdict without a team', () => {
    const rows = conversions(own, null, 0);
    for (const row of rows) {
      expect(row.teamPercent).toBeNull();
      expect(row.verdict).toBe('NOT_ENOUGH_DATA');
    }
  });

  it('has no own percent for a step nobody reached', () => {
    const rows = conversions(funnel([0, 0, 0, 0, 0, 0, 0]), null, 0);
    expect(rows.every((r) => r.ownPercent === null)).toBe(true);
  });
});

describe('activityByDay', () => {
  it('lists every day of the month with its count', () => {
    const { days, total } = activityByDay('2026-02', [
      new Date('2026-02-03T05:00:00Z'),
      new Date('2026-02-03T06:00:00Z'),
      new Date('2026-02-28T05:00:00Z'),
    ]);
    expect(days).toHaveLength(28);
    expect(days[0]).toEqual({ day: '2026-02-01', moves: 0 });
    expect(days[2]).toEqual({ day: '2026-02-03', moves: 2 });
    expect(days[27]).toEqual({ day: '2026-02-28', moves: 1 });
    expect(total).toBe(3);
  });

  it('puts a move on its India day, not its UTC day', () => {
    // 19:00 UTC on the 3rd is 00:30 on the 4th in India.
    const { days } = activityByDay('2026-10', [
      new Date('2026-10-03T19:00:00Z'),
    ]);
    expect(days.find((d) => d.day === '2026-10-03')?.moves).toBe(0);
    expect(days.find((d) => d.day === '2026-10-04')?.moves).toBe(1);
  });

  it('is all zeros for no activity', () => {
    const { days, total } = activityByDay('2026-10', []);
    expect(days).toHaveLength(31);
    expect(total).toBe(0);
    expect(days.every((d) => d.moves === 0)).toBe(true);
  });
});

describe('percentOf (edges)', () => {
  it('rounds to one decimal, a zero part is 0 and not null, an empty whole is null', () => {
    expect(percentOf(1, 8)).toBe(12.5);
    expect(percentOf(1, 6)).toBe(16.7);
    expect(percentOf(0, 5)).toBe(0);
    expect(percentOf(3, 0)).toBeNull();
    expect(percentOf(3, -1)).toBeNull();
  });
});

describe('funnelOf', () => {
  const OWNERS = ['ann', 'bob'];
  // The cohort every count starts from: live, the people's own, created in the month in India.
  const cohort = (gte: string, lt: string) => ({
    AND: [
      LIVE_SUBMISSION,
      { ownerId: { in: OWNERS } },
      {
        createdAt: { gte: new Date(gte), lt: new Date(lt) },
      },
    ],
  });
  function dbWith(counts: (where: Prisma.SubmissionWhereInput) => number) {
    const count = vi.fn((args: { where: Prisma.SubmissionWhereInput }) =>
      Promise.resolve(counts(args.where)),
    );
    return {
      count,
      db: { submission: { count } } as unknown as Prisma.TransactionClient,
    };
  }

  it('counts the first step as the cohort alone, with no stage or stage-log term', async () => {
    const { db, count } = dbWith(() => 9);
    await funnelOf(db, OWNERS, '2026-12');
    // IST: December starts at 18:30 UTC on 30 Nov and January at 18:30 UTC on 31 Dec.
    expect(count.mock.calls[0]?.[0].where).toEqual(
      cohort('2026-11-30T18:30:00.000Z', '2026-12-31T18:30:00.000Z'),
    );
  });

  it('counts a later step as a move into it or a later funnel stage, or sitting there now', async () => {
    const { db, count } = dbWith(() => 4);
    const res = await funnelOf(db, OWNERS, '2026-12');
    const from = FUNNEL_STAGES.slice(1);
    expect(count.mock.calls[1]?.[0].where).toEqual({
      AND: [
        cohort('2026-11-30T18:30:00.000Z', '2026-12-31T18:30:00.000Z'),
        {
          OR: [
            { stageChanges: { some: { toStage: { in: from } } } },
            { stage: { in: from } },
          ],
        },
      ],
    });
    expect(res.reached).toHaveLength(FUNNEL_STAGES.length);
  });

  it('counts Dropped on its own, inside the same cohort', async () => {
    const { db, count } = dbWith((where) =>
      JSON.stringify(where).includes('"stage":"DROPPED"') ? 3 : 10,
    );
    const res = await funnelOf(db, OWNERS, '2026-12');
    expect(res.dropped).toBe(3);
    expect(res.reached.every((n) => n === 10)).toBe(true);
    const last = count.mock.calls[FUNNEL_STAGES.length]?.[0].where;
    expect(last).toEqual({
      AND: [
        cohort('2026-11-30T18:30:00.000Z', '2026-12-31T18:30:00.000Z'),
        { stage: 'DROPPED' },
      ],
    });
    // One count per funnel step plus the Dropped one.
    expect(count).toHaveBeenCalledTimes(FUNNEL_STAGES.length + 1);
  });

  it('keeps the reached counts in funnel order', async () => {
    let n = FUNNEL_STAGES.length + 10;
    const { db } = dbWith(() => n--);
    const res = await funnelOf(db, OWNERS, '2026-10');
    expect(res.reached).toEqual(
      FUNNEL_STAGES.map((_, i) => FUNNEL_STAGES.length + 10 - i),
    );
  });
});

describe('funnelSteps (edges)', () => {
  it('fills a missing step with 0', () => {
    const steps = funnelSteps(funnel([5]));
    expect(steps).toHaveLength(FUNNEL_STAGES.length);
    expect(steps[0]).toEqual({ stage: FUNNEL_STAGES[0], reached: 5 });
    expect(steps.slice(1).every((s) => s.reached === 0)).toBe(true);
  });
});

describe('conversions (edges)', () => {
  it('has no team percent without a team, and none when the team never reached the step', () => {
    const own = funnel([20, 10, 5, 5, 2, 1, 1]);
    expect(conversions(own, null, 5).every((r) => r.teamPercent === null)).toBe(
      true,
    );
    const rows = conversions(own, funnel([0, 0, 0, 0, 0, 0, 0]), 5);
    expect(rows.every((r) => r.teamPercent === null)).toBe(true);
    expect(rows[0]?.ownPercent).toBe(50);
  });

  it('treats a missing own count as 0 and gives no own percent', () => {
    const rows = conversions(funnel([4]), funnel([10, 5, 2, 1, 1, 1, 1]), 5);
    expect(rows).toHaveLength(FUNNEL_STAGES.length - 1);
    expect(rows[0]?.ownPercent).toBe(0);
    expect(rows[1]?.ownPercent).toBeNull();
    expect(rows[1]?.verdict).toBe('NOT_ENOUGH_DATA');
  });

  it('passes the number of peers to the verdict: too few peers is not enough data', () => {
    const own = funnel([40, 40, 40, 40, 40, 40, 40]);
    const team = funnel([100, 20, 20, 20, 20, 20, 20]);
    const few = conversions(own, team, MY_PERFORMANCE_RULE.MIN_PEERS - 1);
    expect(few[0]?.verdict).toBe('NOT_ENOUGH_DATA');
    const enough = conversions(own, team, MY_PERFORMANCE_RULE.MIN_PEERS);
    expect(enough[0]?.verdict).toBe('STRENGTH');
  });

  it('names each row from and to in funnel order', () => {
    const rows = conversions(funnel([1, 1, 1, 1, 1, 1, 1]), null, 0);
    rows.forEach((row, i) => {
      expect(row.from).toBe(FUNNEL_STAGES[i]);
      expect(row.to).toBe(FUNNEL_STAGES[i + 1]);
    });
  });
});

describe('activityByDay (edges)', () => {
  it('lists 28 days for February 2027 and 29 for the leap February 2028', () => {
    expect(activityByDay('2027-02', []).days).toHaveLength(28);
    const leap = activityByDay('2028-02', []).days;
    expect(leap).toHaveLength(29);
    expect(leap[28]?.day).toBe('2028-02-29');
  });

  it('lists the days in order as YYYY-MM-DD across a year end', () => {
    const { days } = activityByDay('2026-12', []);
    expect(days).toHaveLength(31);
    expect(days[0]?.day).toBe('2026-12-01');
    expect(days[30]?.day).toBe('2026-12-31');
    const names = days.map((d) => d.day);
    expect(names).toEqual([...names].sort());
  });

  it('puts 18:30 UTC on 30 Nov on 1 December in India, not on 30 November', () => {
    const { days } = activityByDay('2026-12', [
      new Date('2026-11-30T18:30:00Z'),
    ]);
    expect(days.find((d) => d.day === '2026-12-01')?.moves).toBe(1);
    expect(days.find((d) => d.day === '2026-12-02')?.moves).toBe(0);
  });

  it('puts 18:29 UTC on the same day on that India day still', () => {
    const { days } = activityByDay('2026-11', [
      new Date('2026-11-30T18:29:59Z'),
    ]);
    expect(days.find((d) => d.day === '2026-11-30')?.moves).toBe(1);
  });
});

describe('activityByDay (moves outside the month)', () => {
  it('buckets only the days of the month, while total is the number of moves given (the caller reads the month only)', () => {
    const { days, total } = activityByDay('2026-12', [
      new Date('2026-12-10T05:00:00Z'),
      new Date('2026-11-15T05:00:00Z'),
    ]);
    expect(total).toBe(2);
    expect(days).toHaveLength(31);
    expect(days.reduce((sum, d) => sum + d.moves, 0)).toBe(1);
    expect(days.find((d) => d.day === '2026-12-10')?.moves).toBe(1);
  });
});
