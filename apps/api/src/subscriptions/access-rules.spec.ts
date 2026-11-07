import { describe, expect, it } from 'vitest';
import { accessOf, hasLapsed, type AccessInput } from './access-rules.js';
import { addDays } from './subscription-rules.js';

const NOW = new Date('2026-11-11T00:00:00Z');

function input(patch: Partial<AccessInput> = {}): AccessInput {
  return {
    status: 'ACTIVE',
    currentPeriodEnd: addDays(NOW, 90),
    cancelAtPeriodEnd: false,
    graceUntil: null,
    agencySuspended: false,
    ...patch,
  };
}

describe('accessOf', () => {
  it('is full and quiet for a paid period far from its end', () => {
    expect(accessOf(input(), NOW)).toMatchObject({
      state: 'FULL',
      notice: null,
    });
  });

  it('is full and quiet for an active period that renews by itself, even past its end', () => {
    const past = input({ currentPeriodEnd: addDays(NOW, -1) });
    expect(hasLapsed(past, NOW)).toBe(false);
    expect(accessOf(past, NOW).state).toBe('FULL');
    expect(
      accessOf(input({ currentPeriodEnd: addDays(NOW, 2) }), NOW).notice,
    ).toBeNull();
  });

  it('warns in the last 7 days of a trial or of a cancelled period', () => {
    const trial = input({
      status: 'TRIALING',
      currentPeriodEnd: addDays(NOW, 7),
    });
    expect(accessOf(trial, NOW)).toMatchObject({
      state: 'FULL',
      notice: 'TRIAL_ENDING',
    });
    const trialEarly = input({
      status: 'TRIALING',
      currentPeriodEnd: addDays(NOW, 8),
    });
    expect(accessOf(trialEarly, NOW).notice).toBeNull();
    const ending = input({
      cancelAtPeriodEnd: true,
      currentPeriodEnd: addDays(NOW, 3),
    });
    expect(accessOf(ending, NOW).notice).toBe('PLAN_ENDING');
  });

  it('runs lapse, grace, restricted, suspended on the day counts', () => {
    const lapsed = (days: number) =>
      accessOf(
        input({ status: 'EXPIRED', currentPeriodEnd: addDays(NOW, -days) }),
        NOW,
      );
    expect(lapsed(0)).toMatchObject({
      state: 'GRACE',
      notice: 'LAPSED',
      nextState: 'RESTRICTED',
    });
    expect(lapsed(6.9).state).toBe('GRACE');
    expect(lapsed(7)).toMatchObject({
      state: 'RESTRICTED',
      nextState: 'SUSPENDED',
    });
    expect(lapsed(29.9).state).toBe('RESTRICTED');
    expect(lapsed(30)).toMatchObject({ state: 'SUSPENDED', nextState: null });
  });

  it('treats a trial past its end that the runner has not settled yet as lapsed', () => {
    const row = input({
      status: 'TRIALING',
      currentPeriodEnd: addDays(NOW, -8),
    });
    expect(accessOf(row, NOW).state).toBe('RESTRICTED');
  });

  it('keeps a reactivated agency in grace until graceUntil', () => {
    const row = input({
      status: 'EXPIRED',
      currentPeriodEnd: addDays(NOW, -40),
      graceUntil: addDays(NOW, 7),
    });
    expect(accessOf(row, NOW).state).toBe('GRACE');
    expect(accessOf(row, addDays(NOW, 8)).state).toBe('RESTRICTED');
  });

  it('suspended by the platform wins over a running subscription', () => {
    expect(accessOf(input({ agencySuspended: true }), NOW)).toMatchObject({
      state: 'SUSPENDED',
      notice: 'SUSPENDED_BY_PLATFORM',
    });
  });
});
