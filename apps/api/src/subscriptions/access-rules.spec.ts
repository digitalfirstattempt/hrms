import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESS_LENGTHS,
  accessOf,
  hasLapsed,
  type AccessInput,
} from './access-rules.js';
import { addDays } from './subscription-rules.js';

const NOW = new Date('2026-11-11T00:00:00Z');

function input(patch: Partial<AccessInput> = {}): AccessInput {
  return {
    status: 'ACTIVE',
    currentPeriodEnd: addDays(NOW, 90),
    cancelAtPeriodEnd: false,
    graceUntil: null,
    overdueSince: null,
    agencySuspended: false,
    lengths: DEFAULT_ACCESS_LENGTHS,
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

describe('accessOf with an overdue platform invoice (T-1594)', () => {
  it('stays full before the invoice is overdue', () => {
    const row = input({ overdueSince: addDays(NOW, 1) });
    expect(hasLapsed(row, NOW)).toBe(false);
    expect(accessOf(row, NOW).state).toBe('FULL');
  });

  it('enters grace when an invoice is overdue on a running paid plan', () => {
    const row = input({ overdueSince: addDays(NOW, -1) });
    expect(hasLapsed(row, NOW)).toBe(true);
    expect(accessOf(row, NOW)).toMatchObject({
      state: 'GRACE',
      notice: 'LAPSED',
      periodEnd: addDays(NOW, -1),
    });
  });

  it('then becomes read only and suspended as the days pass', () => {
    const row = input({ overdueSince: addDays(NOW, -8) });
    expect(accessOf(row, NOW).state).toBe('RESTRICTED');
    expect(
      accessOf(input({ overdueSince: addDays(NOW, -60) }), NOW).state,
    ).toBe('SUSPENDED');
  });

  it('counts the lapse from the earlier of the plan end and the overdue day', () => {
    const row = input({
      status: 'EXPIRED',
      currentPeriodEnd: addDays(NOW, -2),
      overdueSince: addDays(NOW, -5),
    });
    expect(accessOf(row, NOW).periodEnd).toEqual(addDays(NOW, -5));
  });

  it('never suspends a paid-up agency (no overdue invoice, running plan)', () => {
    const row = input({ overdueSince: null });
    expect(hasLapsed(row, NOW)).toBe(false);
    expect(accessOf(row, NOW)).toMatchObject({ state: 'FULL', notice: null });
  });
});

describe('accessOf with the platform lengths (T-1591)', () => {
  const lapsed = (lengths: AccessInput['lengths']) =>
    input({
      status: 'EXPIRED',
      currentPeriodEnd: addDays(NOW, -10),
      lengths,
    });

  it('uses the shipped 7 and 23 days by default', () => {
    expect(accessOf(lapsed(DEFAULT_ACCESS_LENGTHS), NOW).state).toBe(
      'RESTRICTED',
    );
    expect(
      accessOf(lapsed(DEFAULT_ACCESS_LENGTHS), addDays(NOW, 20)).state,
    ).toBe('SUSPENDED');
  });

  it('a longer grace keeps the agency in grace', () => {
    const row = lapsed({ graceDays: 30, restrictedDays: 5 });
    expect(accessOf(row, NOW)).toMatchObject({
      state: 'GRACE',
      nextState: 'RESTRICTED',
      nextStateAt: addDays(NOW, 20),
    });
  });

  it('a shorter read-only length suspends sooner, and zero days skip the state', () => {
    const row = lapsed({ graceDays: 3, restrictedDays: 2 });
    expect(accessOf(row, NOW).state).toBe('SUSPENDED');
    const none = lapsed({ graceDays: 0, restrictedDays: 20 });
    expect(accessOf(none, NOW).state).toBe('RESTRICTED');
  });
});
