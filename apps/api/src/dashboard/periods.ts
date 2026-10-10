import { addDays, indiaDay, toDbDate } from '../common/date-only.js';

/** The calendar windows the dashboard counts over, all in India time (T-601, D-034). */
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

/** First day of the month that holds `day`. */
export function monthStartOf(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** First day of the month after the one that holds `day`. */
export function nextMonthStartOf(day: string): string {
  const date = toDbDate(monthStartOf(day));
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 10);
}

/** The instant a business day begins in India (00:00 IST), for `DateTime` (not `@db.Date`) columns. */
export function indiaDayStart(day: string): Date {
  return new Date(`${day}T00:00:00+05:30`);
}

export function periodsAt(now: Date): DashboardPeriods {
  const today = indiaDay(now);
  return {
    today,
    weekStart: weekStartOf(today),
    monthStart: monthStartOf(today),
  };
}
