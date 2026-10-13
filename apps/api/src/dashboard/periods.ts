import {
  addDays,
  indiaDay,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';

/** The calendar windows the dashboard counts over, all in India time (T-601, D-036). */
export type DashboardPeriods = {
  /** Today's India business day, `YYYY-MM-DD`. */
  today: string;
  /** The Monday of this week, `YYYY-MM-DD`. */
  weekStart: string;
  /** The first day of this month, `YYYY-MM-DD`. */
  monthStart: string;
};

/** Monday of the week that holds `day` (`YYYY-MM-DD`); a Sunday belongs to the week before. */
export function weekStartOf(day: string): string {
  const sinceMonday = (toDbDate(day).getUTCDay() + 6) % 7;
  return addDays(day, -sinceMonday);
}

export function periodsAt(now: Date): DashboardPeriods {
  const today = indiaDay(now);
  return {
    today,
    weekStart: weekStartOf(today),
    monthStart: monthStartOf(today),
  };
}
