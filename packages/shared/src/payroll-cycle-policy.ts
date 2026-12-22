import { mostSpecific, type PolicyScope, type PolicySubject } from "./policy-scope.js";
import type { Role } from "./roles.js";

/** Who writes payroll cycle policy versions (T-1636, D-1161): the Owner only. */
export const PAYROLL_CYCLE_POLICY_WRITE_ROLES = ["BOSS"] as const satisfies readonly Role[];

/** Who reads them: the Owner, and Accounts read-only. */
export const PAYROLL_CYCLE_POLICY_READ_ROLES = ["BOSS", "ACCOUNTS"] as const satisfies readonly Role[];

/** The latest day of a month a cycle may start on, so every month has it. */
export const PAYROLL_CYCLE_START_DAY_MAX = 28;

export const PAYROLL_CYCLE_REASON_MAX = 200;

/**
 * The most versions one agency may hold, of every scope together (T-2149, D-2149). Versions are append-only, so this caps
 * every read of them (the run, the list's in-force flags, the month lookup) at a known size.
 */
export const PAYROLL_CYCLE_VERSIONS_MAX = 500;

/** Overtime pay as basis points of the normal hourly rate (T-1911, D-1911): 10000 is 1 times, 30000 is 3 times. */
export const OVERTIME_MULTIPLIER_MIN_BP = 10_000;
export const OVERTIME_MULTIPLIER_MAX_BP = 30_000;

/** Minutes of a worked day that are normal time when no version says otherwise, and the limits a version may set. */
export const OVERTIME_STANDARD_MINUTES_DEFAULT = 480;
export const OVERTIME_STANDARD_MINUTES_MIN = 60;
export const OVERTIME_STANDARD_MINUTES_MAX = 960;

/** The cycle start day when no version is in force: the calendar month. */
export const DEFAULT_CYCLE_START_DAY = 1;

/** One dated version, as far as picking the one in force needs. */
export interface CyclePolicyVersion {
  effectiveFrom: string;
  cycleStartDay: number;
}

/** The version in force on `day` (`YYYY-MM-DD`): the latest `effectiveFrom` on or before it, or null. */
export function cyclePolicyInForce<T extends CyclePolicyVersion>(versions: readonly T[], day: string): T | null {
  let best: T | null = null;
  for (const v of versions) {
    if (v.effectiveFrom <= day && (best === null || v.effectiveFrom > best.effectiveFrom)) best = v;
  }
  return best;
}

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const index = y * 12 + (m - 1) + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

function lastDayOf(month: string): number {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * The days payroll cycle `month` (`YYYY-MM`) covers for a start day. Start day 1 is the calendar month; start day 26 makes
 * cycle 2026-11 run 26 Oct to 25 Nov (a cycle is named for the month it ends in).
 */
export function cycleDates(month: string, startDay: number): { first: string; last: string } {
  if (startDay <= 1) return { first: `${month}-01`, last: `${month}-${String(lastDayOf(month)).padStart(2, "0")}` };
  const before = shiftMonth(month, -1);
  return { first: `${before}-${String(startDay).padStart(2, "0")}`, last: `${month}-${String(startDay - 1).padStart(2, "0")}` };
}

/**
 * The version a cycle `month` runs with (T-1722): the latest version whose `effectiveFrom` is on or before the start of the
 * cycle it would produce (the cycle's own first day, not the 1st of the month). Null means no version applies: the calendar month.
 */
export function cyclePolicyForCycle<T extends CyclePolicyVersion>(versions: readonly T[], month: string): T | null {
  let best: T | null = null;
  for (const v of versions) {
    if (v.effectiveFrom > cycleDates(month, v.cycleStartDay).first) continue;
    if (best === null || v.effectiveFrom > best.effectiveFrom) best = v;
  }
  return best;
}

function groupByScope<T extends PolicyScope>(versions: readonly T[]): Map<string, T[]> {
  const byScope = new Map<string, T[]>();
  for (const v of versions) {
    const key = `${v.scopeKind}:${v.scopeValue}`;
    byScope.set(key, [...(byScope.get(key) ?? []), v]);
  }
  return byScope;
}

/**
 * The version a person's cycle `month` runs with when versions are scoped (T-2149, D-2149): per scope the version for the
 * cycle (`cyclePolicyForCycle`), then the most specific scope that reaches the person (employee > group > department >
 * agency). Null means no version applies: the calendar month and the default rules.
 */
export function scopedCyclePolicyForCycle<T extends CyclePolicyVersion & PolicyScope>(
  versions: readonly T[],
  month: string,
  subject: PolicySubject,
): T | null {
  const byScope = groupByScope(versions);
  const candidates: T[] = [];
  for (const list of byScope.values()) {
    const found = cyclePolicyForCycle(list, month);
    if (found) candidates.push(found);
  }
  return mostSpecific(candidates, subject);
}

/** What one person's payroll month reads: the version it runs with, the cycle's own days and the days it takes over. */
export interface CycleWindow<T> {
  version: T | null;
  /** The cycle's own first day (`cycleDates`): with `last`, the period a day's pay is worked out on. */
  cycleFirst: string;
  /** The day after the cycle before it ended: leave, overtime and attendance are read from here. */
  first: string;
  last: string;
}

/**
 * The days payroll month `month` reads for a person (T-2507). Cycles follow on from each other: a month starts the day after
 * the month before it ended, so when the start day changes no day of unpaid leave or overtime is counted in two payslips and
 * none is left out. In every other month `first` is the cycle's own first day.
 */
export function cycleWindow<T extends CyclePolicyVersion & PolicyScope>(versions: readonly T[], month: string, subject: PolicySubject): CycleWindow<T> {
  const version = scopedCyclePolicyForCycle(versions, month, subject);
  const cycle = cycleDates(month, version?.cycleStartDay ?? DEFAULT_CYCLE_START_DAY);
  const before = shiftMonth(month, -1);
  const last = cycleDates(before, scopedCyclePolicyForCycle(versions, before, subject)?.cycleStartDay ?? DEFAULT_CYCLE_START_DAY).last;
  const next = new Date(`${last}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return { version, cycleFirst: cycle.first, first: next.toISOString().slice(0, 10), last: cycle.last };
}

/** Of dated scoped versions, the one in force on `day` for each scope (for the list's in-force flag). */
export function inForcePerScope<T extends CyclePolicyVersion & PolicyScope>(versions: readonly T[], day: string): T[] {
  const byScope = groupByScope(versions);
  const out: T[] = [];
  for (const list of byScope.values()) {
    const found = cyclePolicyInForce(list, day);
    if (found) out.push(found);
  }
  return out;
}
