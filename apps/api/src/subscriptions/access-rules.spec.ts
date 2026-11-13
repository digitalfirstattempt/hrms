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

{
  const DAY = 86_400_000;
  const now = new Date('2026-06-15T10:00:00.000Z');
  const at = (days: number) => new Date(now.getTime() + days * DAY);
  const input = (over: Partial<AccessInput> = {}): AccessInput => ({
    status: 'ACTIVE',
    currentPeriodEnd: at(20),
    cancelAtPeriodEnd: false,
    graceUntil: null,
    overdueSince: null,
    agencySuspended: false,
    lengths: { graceDays: 5, restrictedDays: 10 },
    ...over,
  });

  describe('Subscriptions: access rules', () => {
    it('is full while a period runs, with a notice only when it will not renew and ends soon', () => {
      expect(accessOf(input(), now)).toMatchObject({
        state: 'FULL',
        notice: null,
      });
      expect(accessOf(input({ cancelAtPeriodEnd: true }), now)).toMatchObject({
        state: 'FULL',
        notice: null,
      });
      expect(
        accessOf(
          input({ cancelAtPeriodEnd: true, currentPeriodEnd: at(3) }),
          now,
        ),
      ).toMatchObject({ state: 'FULL', notice: 'PLAN_ENDING' });
      expect(
        accessOf(input({ status: 'TRIALING', currentPeriodEnd: at(2) }), now),
      ).toMatchObject({ state: 'FULL', notice: 'TRIAL_ENDING' });
      expect(
        accessOf(input({ status: 'TRIALING', currentPeriodEnd: at(60) }), now),
      ).toMatchObject({
        notice: null,
      });
    });

    it('walks a lapsed agency through grace, read-only and suspended, and honours a reactivation grace', () => {
      const lapsed = input({ status: 'EXPIRED', currentPeriodEnd: at(-1) });
      expect(accessOf(lapsed, now)).toMatchObject({
        state: 'GRACE',
        nextState: 'RESTRICTED',
      });
      expect(
        accessOf({ ...lapsed, currentPeriodEnd: at(-7) }, now),
      ).toMatchObject({
        state: 'RESTRICTED',
        nextState: 'SUSPENDED',
      });
      expect(
        accessOf({ ...lapsed, currentPeriodEnd: at(-30) }, now),
      ).toMatchObject({
        state: 'SUSPENDED',
        nextState: null,
        nextStateAt: null,
      });
      expect(
        accessOf(
          { ...lapsed, currentPeriodEnd: at(-30), graceUntil: at(1) },
          now,
        ),
      ).toMatchObject({ state: 'GRACE' });
      expect(
        accessOf(
          { ...lapsed, currentPeriodEnd: at(-30), graceUntil: at(-29) },
          now,
        ),
      ).toMatchObject({ state: 'SUSPENDED' });
      expect(accessOf(input({ agencySuspended: true }), now)).toMatchObject({
        state: 'SUSPENDED',
        notice: 'SUSPENDED_BY_PLATFORM',
      });
    });

    it('counts an overdue platform invoice as a lapse and starts it at the earlier day', () => {
      expect(hasLapsed(input({ overdueSince: at(1) }), now)).toBe(false);
      expect(hasLapsed(input({ overdueSince: at(-1) }), now)).toBe(true);
      // The invoice went overdue while the paid period still ran: the lapse starts then.
      expect(
        accessOf(
          input({ overdueSince: at(-2), currentPeriodEnd: at(20) }),
          now,
        ),
      ).toMatchObject({ state: 'GRACE', periodEnd: at(-2) });
      // Both lapsed: the earlier of the two starts it.
      expect(
        accessOf(
          input({
            status: 'CANCELLED',
            overdueSince: at(-9),
            currentPeriodEnd: at(-3),
          }),
          now,
        ),
      ).toMatchObject({ periodEnd: at(-9) });
      expect(
        accessOf(
          input({
            status: 'CANCELLED',
            overdueSince: at(-3),
            currentPeriodEnd: at(-9),
          }),
          now,
        ),
      ).toMatchObject({ periodEnd: at(-9) });
      expect(
        hasLapsed(input({ status: 'TRIALING', currentPeriodEnd: at(-1) }), now),
      ).toBe(true);
      expect(
        hasLapsed(
          input({ cancelAtPeriodEnd: true, currentPeriodEnd: at(-1) }),
          now,
        ),
      ).toBe(true);
      expect(hasLapsed(input({ currentPeriodEnd: at(-1) }), now)).toBe(false);
    });
  });
}
