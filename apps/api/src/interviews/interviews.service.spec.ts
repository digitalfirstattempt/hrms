import {
  dayRange,
  nextRound,
  stageForStatus,
  timeFilter,
} from './interviews.service.js';

describe('nextRound', () => {
  it('starts at 1 and goes one past the last round', () => {
    expect(nextRound(null)).toBe(1);
    expect(nextRound(1)).toBe(2);
    expect(nextRound(4)).toBe(5);
  });
});

describe('stageForStatus', () => {
  it('moves the stage for scheduled and completed, never for cancelled or no show', () => {
    expect(stageForStatus('SCHEDULED')).toBe('INTERVIEW_SCHEDULED');
    expect(stageForStatus('COMPLETED')).toBe('INTERVIEW_COMPLETED');
    expect(stageForStatus('CANCELLED')).toBeNull();
    expect(stageForStatus('NO_SHOW')).toBeNull();
  });
});

describe('dayRange', () => {
  it('spans one India day: 00:00 +05:30 to the next 00:00 +05:30', () => {
    const { gte, lt } = dayRange('2026-10-11');
    expect(gte.toISOString()).toBe('2026-10-10T18:30:00.000Z');
    expect(lt.toISOString()).toBe('2026-10-11T18:30:00.000Z');
  });
});

describe('timeFilter', () => {
  // 19:00 UTC on 10 Oct is 00:30 on 11 Oct in India: UTC and India dates differ.
  const now = new Date('2026-10-10T19:00:00Z');

  it('TODAY is the India day of now, soonest first', () => {
    const { where, order } = timeFilter({ when: 'TODAY' }, now);
    expect(where?.gte?.valueOf()).toBe(
      new Date('2026-10-10T18:30:00Z').valueOf(),
    );
    expect(where?.lt?.valueOf()).toBe(
      new Date('2026-10-11T18:30:00Z').valueOf(),
    );
    expect(order).toBe('asc');
  });

  it('UPCOMING is from now, soonest first; PAST is before now, latest first', () => {
    expect(timeFilter({ when: 'UPCOMING' }, now)).toEqual({
      where: { gte: now },
      order: 'asc',
    });
    expect(timeFilter({ when: 'PAST' }, now)).toEqual({
      where: { lt: now },
      order: 'desc',
    });
  });

  it('applies from and to as whole India days, and narrows `when`', () => {
    const { where } = timeFilter(
      { when: 'UPCOMING', from: '2026-10-12', to: '2026-10-12' },
      now,
    );
    expect(where?.gte?.valueOf()).toBe(
      new Date('2026-10-11T18:30:00Z').valueOf(),
    );
    expect(where?.lt?.valueOf()).toBe(
      new Date('2026-10-12T18:30:00Z').valueOf(),
    );
  });

  it('has no time filter without when, from or to', () => {
    expect(timeFilter({}, now)).toEqual({ where: undefined, order: 'desc' });
  });
});
