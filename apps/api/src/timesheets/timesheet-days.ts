import type { TimesheetDayStatus } from '@fa/shared';
import { addDays, monthEndOf } from '../common/date-only.js';

/**
 * The days of `month` (`YYYY-MM`) a deployment runs, `YYYY-MM-DD` (T-898, D-309): the month cut to the
 * deployment's start and end dates. Empty when the deployment does not touch the month.
 */
export function deploymentDaysIn(
  month: string,
  startsOn: string,
  endsOn: string | null,
): string[] {
  const first = `${month}-01`;
  const last = monthEndOf(first);
  const from = startsOn > first ? startsOn : first;
  const to = endsOn !== null && endsOn < last ? endsOn : last;
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

export interface DayCount {
  status: TimesheetDayStatus;
  count: number;
  workedMinutes: number;
}

/** Counts per day status, worked minutes and how many expected days have no entry yet. */
export function summarize(counts: DayCount[], expectedDays: number) {
  const of = (status: TimesheetDayStatus) =>
    counts.find((c) => c.status === status)?.count ?? 0;
  const recorded = counts.reduce((sum, c) => sum + c.count, 0);
  return {
    present: of('PRESENT'),
    halfDays: of('HALF_DAY'),
    absent: of('ABSENT'),
    leave: of('LEAVE'),
    holiday: of('HOLIDAY'),
    weekOff: of('WEEK_OFF'),
    workedMinutes: counts.reduce((sum, c) => sum + c.workedMinutes, 0),
    missing: Math.max(0, expectedDays - recorded),
  };
}
