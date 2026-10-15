import {
  nextRound,
  revivesInterview,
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
  it('moves the stage for scheduled and completed and names the round in the note', () => {
    expect(stageForStatus('SCHEDULED', 1)).toEqual({
      stage: 'INTERVIEW_SCHEDULED',
      note: 'Round 1 scheduled',
    });
    expect(stageForStatus('COMPLETED', 3)).toEqual({
      stage: 'INTERVIEW_COMPLETED',
      note: 'Round 3 completed',
    });
  });

  it('never moves the stage for cancelled or no show', () => {
    expect(stageForStatus('CANCELLED', 2)).toBeNull();
    expect(stageForStatus('NO_SHOW', 2)).toBeNull();
  });
});

describe('revivesInterview', () => {
  it('is true for a new time, or a change to scheduled or completed', () => {
    expect(revivesInterview(true, false, 'SCHEDULED')).toBe(true);
    expect(revivesInterview(true, true, 'CANCELLED')).toBe(true);
    expect(revivesInterview(false, true, 'SCHEDULED')).toBe(true);
    expect(revivesInterview(false, true, 'COMPLETED')).toBe(true);
  });

  it('is false for cancelling, a no show, or an edit that changes neither time nor status', () => {
    expect(revivesInterview(false, true, 'CANCELLED')).toBe(false);
    expect(revivesInterview(false, true, 'NO_SHOW')).toBe(false);
    expect(revivesInterview(false, false, 'SCHEDULED')).toBe(false);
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
