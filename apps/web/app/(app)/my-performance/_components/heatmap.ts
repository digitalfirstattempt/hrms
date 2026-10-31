/** One day of the month with how many stage moves were written on it. */
export type ActivityDay = { day: string; moves: number };

/** Intensity steps after "none": a cell is level 1 to 4 by its share of the busiest day. */
export const HEAT_LEVELS = 4;

/** 0 for no activity, else 1 to 4 by the share of the month's busiest day (a quiet day is never shown as none). */
export function heatLevel(moves: number, busiest: number): number {
  if (moves <= 0 || busiest <= 0) return 0;
  return Math.min(HEAT_LEVELS, Math.max(1, Math.ceil((moves / busiest) * HEAT_LEVELS)));
}

/** Monday = 0 … Sunday = 6 for a `YYYY-MM-DD` day. */
export function weekdayIndex(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/**
 * The month as weeks, Monday first: each week is 7 cells, `null` where the week is not in the month (before the 1st,
 * after the last day). A calendar layout so the same weekday is always the same row.
 */
export function weekColumns(days: readonly ActivityDay[]): (ActivityDay | null)[][] {
  const first = days[0];
  if (!first) return [];
  const cells: (ActivityDay | null)[] = [...Array<null>(weekdayIndex(first.day)).fill(null), ...days];
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

/** The busiest day (the earliest on a tie), null when no day has activity. */
export function busiestDay(days: readonly ActivityDay[]): ActivityDay | null {
  let best: ActivityDay | null = null;
  for (const day of days) if (day.moves > 0 && (best === null || day.moves > best.moves)) best = day;
  return best;
}
