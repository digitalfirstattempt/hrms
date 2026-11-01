import {
  indiaDayStart,
  nextMonthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { JOINED_SUBMISSION } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';

type Db = Prisma.TransactionClient;

export type MonthScore = { submissions: number; joinings: number };

/** First day of `month` (`YYYY-MM`) as `YYYY-MM-DD`. */
export function monthFirstDay(month: string): string {
  return `${month}-01`;
}

/** `@db.Date` value of the first day of `month`, the key of a target or a reward. */
export function monthDate(month: string): Date {
  return toDbDate(monthFirstDay(month));
}

/** The instants `month` starts and the next one starts in India. */
export function monthInstants(month: string): { gte: Date; lt: Date } {
  const first = monthFirstDay(month);
  return {
    gte: indiaDayStart(first),
    lt: indiaDayStart(nextMonthStartOf(first)),
  };
}

/**
 * Each person's month, counted from the pipeline and nothing else (T-405, D-055):
 *
 * - Submissions: live submissions the person owns that were created in the month.
 * - Joinings: live submissions the person owns that are at Joined now and whose joining date is in
 *   the month (T-432, D-095: `JOINED_SUBMISSION`, the same rule as Reports and the dashboard,
 *   never the stage log), each counted once. A past month is counted from dates too.
 *
 * "Live" is `LIVE_SUBMISSION` (D-032), so a count matches the board and the reports. The count is
 * the person's own (`ownerId`), whoever asks: the caller's scope decides which people they may
 * see (`peopleScope`), not which of those people's submissions are counted. People with no
 * activity are in the result with zeros.
 */
export async function monthScores(
  db: Db,
  userIds: string[],
  month: string,
): Promise<Map<string, MonthScore>> {
  const at = monthInstants(month);
  const first = monthFirstDay(month);
  const joiningDate = {
    gte: toDbDate(first),
    lt: toDbDate(nextMonthStartOf(first)),
  };
  const owned: Prisma.SubmissionWhereInput = {
    AND: [LIVE_SUBMISSION, { ownerId: { in: userIds } }],
  };
  const [created, joined] = await Promise.all([
    db.submission.groupBy({
      by: ['ownerId'],
      where: { AND: [owned, { createdAt: at }] },
      _count: { _all: true },
    }),
    db.submission.groupBy({
      by: ['ownerId'],
      where: {
        AND: [
          JOINED_SUBMISSION,
          { ownerId: { in: userIds } },
          { joining: { joiningDate } },
        ],
      },
      _count: { _all: true },
    }),
  ]);
  const scores = new Map<string, MonthScore>(
    userIds.map((id) => [id, { submissions: 0, joinings: 0 }]),
  );
  for (const row of created) {
    const score = scores.get(row.ownerId);
    if (score) score.submissions = row._count._all;
  }
  for (const row of joined) {
    const score = scores.get(row.ownerId);
    if (score) score.joinings = row._count._all;
  }
  return scores;
}

/**
 * Ranks people by `keys` (each highest first), then name. People with equal keys share a rank and the
 * next rank skips (1, 2, 2, 4).
 */
function rankWith<T extends { id: string; name: string }>(
  people: readonly T[],
  keys: (person: T) => number[],
): (T & { rank: number })[] {
  const sorted = [...people].sort((a, b) => {
    const ka = keys(a);
    const kb = keys(b);
    for (const [i, value] of ka.entries()) {
      const diff = (kb[i] ?? 0) - value;
      if (diff !== 0) return diff;
    }
    return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  });
  const ranked: (T & { rank: number })[] = [];
  for (const [index, person] of sorted.entries()) {
    const before = ranked[index - 1];
    const tied =
      before !== undefined &&
      keys(before).every((value, i) => value === keys(person)[i]);
    ranked.push({ ...person, rank: tied ? before.rank : index + 1 });
  }
  return ranked;
}

/**
 * Ranks people by joinings, then submissions (both highest first), then name. People with the same
 * joinings and submissions share a rank and the next rank skips (1, 2, 2, 4).
 */
export function rankPeople<T extends MonthScore & { id: string; name: string }>(
  people: readonly T[],
): (T & { rank: number })[] {
  return rankWith(people, (p) => [p.joinings, p.submissions]);
}

/**
 * Ranks people by score (T-813, D-141), then joinings, then submissions, then name. People with the
 * same score, joinings and submissions share a rank.
 */
export function rankByScore<
  T extends MonthScore & { id: string; name: string; score: number },
>(people: readonly T[]): (T & { rank: number })[] {
  return rankWith(people, (p) => [p.score, p.joinings, p.submissions]);
}
