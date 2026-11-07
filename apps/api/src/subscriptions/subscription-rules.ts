import type { BillingInterval } from '@fa/shared';

/** What the rules need of a plan. */
export interface PlanPrices {
  sortOrder: number;
  monthlyPaise: number;
  yearlyPaise: number;
}

/** Price of a plan for an interval, in paise. */
export function priceOf(plan: PlanPrices, interval: BillingInterval): number {
  return interval === 'YEARLY' ? plan.yearlyPaise : plan.monthlyPaise;
}

/**
 * `from` plus one billing interval, in UTC calendar months. The day is kept, or clamped to the end of a shorter month
 * (31 Jan + 1 month = 28 or 29 Feb), so a period never skips a month.
 */
export function addInterval(from: Date, interval: BillingInterval): Date {
  const months = interval === 'YEARLY' ? 12 : 1;
  const target = new Date(
    Date.UTC(
      from.getUTCFullYear(),
      from.getUTCMonth() + months,
      1,
      from.getUTCHours(),
      from.getUTCMinutes(),
      from.getUTCSeconds(),
      from.getUTCMilliseconds(),
    ),
  );
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(from.getUTCDate(), lastDay));
  return target;
}

export function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * 86_400_000);
}

export type PlanChange = 'SAME' | 'UPGRADE' | 'AT_RENEWAL';

/**
 * How a move from one plan and interval to another is applied to an active subscription. A higher plan is an upgrade
 * and applies now; a lower plan, or the same plan on another interval, waits for the renewal.
 */
export function classifyChange(
  current: { plan: PlanPrices; interval: BillingInterval },
  target: { plan: PlanPrices; interval: BillingInterval },
): PlanChange {
  if (target.plan.sortOrder > current.plan.sortOrder) return 'UPGRADE';
  if (
    target.plan.sortOrder === current.plan.sortOrder &&
    target.interval === current.interval
  ) {
    return 'SAME';
  }
  return 'AT_RENEWAL';
}
