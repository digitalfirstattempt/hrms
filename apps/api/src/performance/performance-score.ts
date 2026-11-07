import {
  POINT_SETTING_KEY,
  activityBadges,
  monthlyScore,
  type ActivityBadgeCode,
  type PointCounts,
  type PointValues,
} from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import { toDbDate } from '../common/date-only.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { JOINED_SUBMISSION } from '../common/joined-joining.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  monthFirstDay,
  monthInstants,
  type MonthScore,
} from './performance-counts.js';

type Db = Prisma.TransactionClient;

/** The counts a month's score needs beyond `MonthScore`, plus the one fact the first-joining badge reads. */
export type MonthExtras = {
  interviews: number;
  selections: number;
  /** Joinings dated before the month (the same rule as a joining in the month). */
  joinedBefore: number;
};

/** The Owner's four point settings, read at once (T-813, D-141). Never cached: a change applies to the next score. */
export async function readPoints(
  settings: Pick<AppSettingsService, 'get'>,
  agencyId: string,
): Promise<PointValues> {
  const [submission, interview, selection, joining] = await Promise.all([
    settings.get(POINT_SETTING_KEY.submission, agencyId),
    settings.get(POINT_SETTING_KEY.interview, agencyId),
    settings.get(POINT_SETTING_KEY.selection, agencyId),
    settings.get(POINT_SETTING_KEY.joining, agencyId),
  ]);
  return { submission, interview, selection, joining };
}

/**
 * What `monthScores` leaves out, per person (T-813, D-141): the same person, the same live rule (D-032),
 * the same India month.
 *
 * - Interviews: rounds scheduled in the month on a live submission the person owns, cancelled ones
 *   left out (as Reports and the dashboard, D-036). The person is the submission's owner, not who
 *   booked the round.
 * - Selections: live submissions the person owns that have a move to Selected in the stage log
 *   inside the month, each counted once (as Reports).
 * - Joined before: the person's joinings (`JOINED_SUBMISSION`, D-095) dated before the month.
 *
 * People with no activity are in the result with zeros.
 */
export async function monthExtras(
  db: Db,
  userIds: string[],
  month: string,
): Promise<Map<string, MonthExtras>> {
  const at = monthInstants(month);
  const first = monthFirstDay(month);
  const extras = new Map<string, MonthExtras>(
    userIds.map((id) => [
      id,
      { interviews: 0, selections: 0, joinedBefore: 0 },
    ]),
  );
  // The live rule of D-032, written once more in SQL: a join cannot reuse the Prisma filter.
  const [interviews, selections, before] = await Promise.all([
    db.$queryRaw<{ ownerId: string; n: number }[]>`
      SELECT s."ownerId", COUNT(*)::int AS "n"
      FROM "interviews" i
      JOIN "submissions" s ON s."id" = i."submissionId"
      JOIN "candidates" c ON c."id" = s."candidateId"
      JOIN "requirements" r ON r."id" = s."requirementId"
      WHERE s."ownerId" = ANY(${userIds}::text[])
        AND s."archivedAt" IS NULL AND c."archivedAt" IS NULL AND r."archivedAt" IS NULL
        AND i."status" <> 'CANCELLED'
        AND i."scheduledAt" >= ${at.gte} AND i."scheduledAt" < ${at.lt}
      GROUP BY s."ownerId"`,
    db.submission.groupBy({
      by: ['ownerId'],
      where: {
        AND: [
          LIVE_SUBMISSION,
          { ownerId: { in: userIds } },
          {
            stageChanges: {
              some: { toStage: 'SELECTED', createdAt: at },
            },
          },
        ],
      },
      _count: { _all: true },
    }),
    db.submission.groupBy({
      by: ['ownerId'],
      where: {
        AND: [
          JOINED_SUBMISSION,
          { ownerId: { in: userIds } },
          { joining: { joiningDate: { lt: toDbDate(first) } } },
        ],
      },
      _count: { _all: true },
    }),
  ]);
  for (const row of interviews) {
    const extra = extras.get(row.ownerId);
    if (extra) extra.interviews = row.n;
  }
  for (const row of selections) {
    const extra = extras.get(row.ownerId);
    if (extra) extra.selections = row._count._all;
  }
  for (const row of before) {
    const extra = extras.get(row.ownerId);
    if (extra) extra.joinedBefore = row._count._all;
  }
  return extras;
}

export type ScoredPerson = MonthScore &
  MonthExtras & { score: number; badges: ActivityBadgeCode[] };

/**
 * Joins a person's counts into their score and badges. `topScore` is the highest score of the
 * group the person is ranked in, so the badges follow the same group as the rank.
 */
export function scorePerson(
  score: MonthScore,
  extras: MonthExtras,
  points: PointValues,
): Omit<ScoredPerson, 'badges'> {
  const counts: PointCounts = {
    submission: score.submissions,
    interview: extras.interviews,
    selection: extras.selections,
    joining: score.joinings,
  };
  return { ...score, ...extras, score: monthlyScore(counts, points) };
}

/** Adds the badges of each person, given the group's top score. */
export function withBadges<T extends Omit<ScoredPerson, 'badges'>>(
  people: readonly T[],
): (T & { badges: ActivityBadgeCode[] })[] {
  const topScore = people.reduce((top, p) => Math.max(top, p.score), 0);
  return people.map((p) => ({
    ...p,
    badges: activityBadges({
      joinings: p.joinings,
      joinedBefore: p.joinedBefore,
      score: p.score,
      topScore,
    }),
  }));
}
