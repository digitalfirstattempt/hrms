import {
  AGENCY_GRACE_DAYS,
  AGENCY_RESTRICTED_DAYS,
  SUBSCRIPTION_NOTICE_DAYS,
  type AgencyAccessNotice,
  type AgencyAccessState,
  type SubscriptionStatus,
} from '@fa/shared';
import { addDays } from './subscription-rules.js';

/** What the access rules read of an agency: its subscription row and the agency's own status. */
export interface AccessInput {
  status: SubscriptionStatus;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  graceUntil: Date | null;
  /**
   * When the agency's oldest unpaid platform invoice became overdue (the day after its due date, T-1594); null when it
   * has none. Counts as a lapse from that moment, whatever the subscription says.
   */
  overdueSince: Date | null;
  /** `agencies.status`: SUSPENDED is the platform's explicit suspension. */
  agencySuspended: boolean;
  /** The platform's grace and read-only lengths (T-1591, D-823); the `@fa/shared` defaults when left out. */
  lengths?: AccessLengths;
}

/** How many days a lapsed agency keeps full access, then read-only access. */
export interface AccessLengths {
  graceDays: number;
  restrictedDays: number;
}

export const DEFAULT_ACCESS_LENGTHS: AccessLengths = {
  graceDays: AGENCY_GRACE_DAYS,
  restrictedDays: AGENCY_RESTRICTED_DAYS,
};

export interface AgencyAccess {
  state: AgencyAccessState;
  notice: AgencyAccessNotice | null;
  /** The end of the paid or trial period the notice is about; null for none. */
  periodEnd: Date | null;
  /** When the state gets stricter (grace to restricted, restricted to suspended); null when it does not. */
  nextStateAt: Date | null;
  nextState: AgencyAccessState | null;
}

const FULL_QUIET: AgencyAccess = {
  state: 'FULL',
  notice: null,
  periodEnd: null,
  nextStateAt: null,
  nextState: null,
};

function isOverdue(input: AccessInput, now: Date): boolean {
  return (
    input.overdueSince !== null && input.overdueSince.getTime() <= now.getTime()
  );
}

function subscriptionLapsed(input: AccessInput, now: Date): boolean {
  if (input.status === 'EXPIRED' || input.status === 'CANCELLED') return true;
  if (input.currentPeriodEnd.getTime() > now.getTime()) return false;
  return input.status === 'TRIALING' || input.cancelAtPeriodEnd;
}

/** True when the subscription has run out (ended, or past its end and not going to renew by itself) or an invoice is overdue. */
export function hasLapsed(input: AccessInput, now: Date): boolean {
  return isOverdue(input, now) || subscriptionLapsed(input, now);
}

/** When the lapse began: the earlier of the subscription's end (if it lapsed) and the invoice becoming overdue. */
function lapseStart(input: AccessInput, now: Date): Date {
  const overdue = isOverdue(input, now) ? input.overdueSince : null;
  if (!overdue) return input.currentPeriodEnd;
  if (!subscriptionLapsed(input, now)) return overdue;
  return overdue.getTime() < input.currentPeriodEnd.getTime()
    ? overdue
    : input.currentPeriodEnd;
}

/**
 * The agency's access state at `now` (T-826, F-093, D-750). Pure. The platform's suspension wins. A running period is
 * `FULL` (with a notice in its last `SUBSCRIPTION_NOTICE_DAYS[0]` days when it will not renew). A lapsed one is `GRACE`
 * for `lengths.graceDays`, `RESTRICTED` for the next `lengths.restrictedDays` (platform settings, T-1591), then `SUSPENDED`. An unpaid platform invoice past its due date counts as a lapse too (T-1594). `graceUntil` (set when
 * the platform reactivates) keeps the agency in grace until that moment at least.
 */
export function accessOf(input: AccessInput, now: Date): AgencyAccess {
  if (input.agencySuspended) {
    return {
      ...FULL_QUIET,
      state: 'SUSPENDED',
      notice: 'SUSPENDED_BY_PLATFORM',
    };
  }
  const end = lapseStart(input, now);
  if (!hasLapsed(input, now)) {
    const ending = input.status === 'TRIALING' || input.cancelAtPeriodEnd;
    const soon =
      end.getTime() - now.getTime() <=
      addDays(new Date(0), SUBSCRIPTION_NOTICE_DAYS[0]).getTime();
    if (!ending || !soon) return FULL_QUIET;
    return {
      ...FULL_QUIET,
      notice: input.status === 'TRIALING' ? 'TRIAL_ENDING' : 'PLAN_ENDING',
      periodEnd: end,
    };
  }
  const lengths = input.lengths ?? DEFAULT_ACCESS_LENGTHS;
  const natural = addDays(end, lengths.graceDays);
  const graceEnd =
    input.graceUntil && input.graceUntil.getTime() > natural.getTime()
      ? input.graceUntil
      : natural;
  const restrictedEnd = addDays(graceEnd, lengths.restrictedDays);
  if (now.getTime() < graceEnd.getTime()) {
    return {
      state: 'GRACE',
      notice: 'LAPSED',
      periodEnd: end,
      nextStateAt: graceEnd,
      nextState: 'RESTRICTED',
    };
  }
  if (now.getTime() < restrictedEnd.getTime()) {
    return {
      state: 'RESTRICTED',
      notice: 'LAPSED',
      periodEnd: end,
      nextStateAt: restrictedEnd,
      nextState: 'SUSPENDED',
    };
  }
  return {
    state: 'SUSPENDED',
    notice: 'LAPSED',
    periodEnd: end,
    nextStateAt: null,
    nextState: null,
  };
}
