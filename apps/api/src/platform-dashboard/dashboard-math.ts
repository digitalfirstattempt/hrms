import type { BillingInterval } from '@fa/shared';

/**
 * What a subscription adds to monthly recurring revenue, in paise: a monthly price as it is, a yearly price over 12
 * months. Takes the summed price of a group, so it rounds once per group.
 */
export function monthlyPaise(
  interval: BillingInterval,
  pricePaise: number,
): number {
  return interval === 'YEARLY' ? Math.round(pricePaise / 12) : pricePaise;
}
