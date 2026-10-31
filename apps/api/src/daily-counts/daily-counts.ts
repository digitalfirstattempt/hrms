import { DAILY_COUNT_GRACE_DAYS, type DailyCountKind } from '@fa/shared';
import {
  addDays,
  fromDbDate,
  monthEndOf,
  nextMonthStartOf,
  toDbDate,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

type Db = Prisma.TransactionClient;

/** The four counts of a day or a month. */
export type Counts = Record<DailyCountKind, number>;

/** The last day (India) a month's days can still be edited by the person: the month's end plus the grace days. */
export function editableUntil(month: string): string {
  return addDays(monthEndOf(`${month}-01`), DAILY_COUNT_GRACE_DAYS);
}

/** True once `today` (India, `YYYY-MM-DD`) is past `editableUntil(month)`. */
export function isMonthLocked(month: string, today: string): boolean {
  return today > editableUntil(month);
}

/** The `@db.Date` range of a month's days, for a `day` filter. */
export function monthDays(month: string): { gte: Date; lt: Date } {
  return {
    gte: toDbDate(`${month}-01`),
    lt: toDbDate(nextMonthStartOf(`${month}-01`)),
  };
}

export function sumCounts(rows: Counts[]): Counts {
  const total: Counts = { calls: 0, lineups: 0, interviews: 0, selections: 0 };
  for (const row of rows) {
    total.calls += row.calls;
    total.lineups += row.lineups;
    total.interviews += row.interviews;
    total.selections += row.selections;
  }
  return total;
}

/**
 * Each person's counts summed over a month (T-796, D-130). People who logged nothing are not in the map; read them
 * as zeros. One grouped query, so a page of people is one read.
 */
export async function monthTotals(
  db: Db,
  userIds: string[],
  month: string,
): Promise<Map<string, Counts>> {
  const groups = await db.dailyCount.groupBy({
    by: ['userId'],
    where: { userId: { in: userIds }, day: monthDays(month) },
    _sum: { calls: true, lineups: true, interviews: true, selections: true },
  });
  return new Map(
    groups.map((g) => [
      g.userId,
      {
        calls: g._sum.calls ?? 0,
        lineups: g._sum.lineups ?? 0,
        interviews: g._sum.interviews ?? 0,
        selections: g._sum.selections ?? 0,
      },
    ]),
  );
}

/** A stored day as `{ day, ...counts }` with the day as `YYYY-MM-DD`. */
export function dayRow(row: { day: Date } & Counts): { day: string } & Counts {
  return {
    day: fromDbDate(row.day),
    calls: row.calls,
    lineups: row.lineups,
    interviews: row.interviews,
    selections: row.selections,
  };
}
