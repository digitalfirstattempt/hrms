import type { Role } from "./roles.js";

/**
 * Funding promises (T-1162, D-1114): a client says it will fund a work month's payroll by a day. The payout day of a
 * month is the Owner's `payroll.fundingPayoutDay` of the month after the work month; the shortage alert opens
 * `payroll.fundingAlertDays` before it.
 */

/** Who records and cancels a promise: the Owner, Accounts, and a Manager for the clients they run. */
export const FUNDING_PROMISE_WRITE_ROLES = ["BOSS", "MANAGER", "ACCOUNTS"] as const satisfies readonly Role[];

/** Largest single promise, in paise (INR 2 crore, the `Int` column's safe range). */
export const FUNDING_PROMISE_MAX_PAISE = 2_000_000_000;

export const FUNDING_PROMISE_NOTE_MAX = 300;

/** The payout day (`YYYY-MM-DD`) of a work month (`YYYY-MM`): `day` of the following month. */
export function fundingPayoutDay(month: string, day: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const year = m === 12 ? y + 1 : y;
  const next = m === 12 ? 1 : m + 1;
  return `${year}-${String(next).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** What a client's shortage is after its promises. */
export const FUNDING_STATES = ["COVERED", "EXPECTED", "SHORT"] as const;
export type FundingState = (typeof FUNDING_STATES)[number];
