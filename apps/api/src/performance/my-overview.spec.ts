import { FUNNEL_STAGES } from '@fa/shared';
import {
  activityByDay,
  conversions,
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
