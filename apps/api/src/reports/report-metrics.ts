import { BadRequestException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  interviewTotalsScope,
  joiningTotalsScope,
  submissionTotalsScope,
} from '../common/data-scope.js';
import {
  addDays,
  indiaDay,
  indiaDayStart,
  monthEndOf,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ReportCell } from './dto/report.response.js';

export type Db = Prisma.TransactionClient;
export type Caller = Pick<
  SessionUser,
  'id' | 'role' | 'reportsToId' | 'agencyId'
>;

/** A report's window: India business days, both ends included. */
export type ReportRange = { from: string; to: string };

/**
 * The window of a report: the whole of this India month where `from` or `to` is left out (T-771 shares it). It runs to
 * the last day, not to today, so interviews still to come this month are counted as on the dashboard and Performance
 * (T-2508, D-22508e).
 */
export function reportWindow(
  query: { from?: string; to?: string },
  now: Date,
): ReportRange {
  const today = indiaDay(now);
  const from = query.from ?? monthStartOf(today);
  const to = query.to ?? monthEndOf(today);
  if (from > to) {
    throw new BadRequestException(
      'The from date must be on or before the to date.',
    );
  }
  return { from, to };
}

/** `DateTime` bounds of the range: 00:00 India time on `from` up to 00:00 on the day after `to`. */
export function instants(range: ReportRange): { gte: Date; lt: Date } {
  return {
    gte: indiaDayStart(range.from),
    lt: indiaDayStart(addDays(range.to, 1)),
  };
}

/** `@db.Date` bounds of the range. */
function dates(range: ReportRange): { gte: Date; lte: Date } {
  return { gte: toDbDate(range.from), lte: toDbDate(range.to) };
}

export type Metrics = {
  submissions: number;
  interviews: number;
  selections: number;
  joinings: number;
};

/** The joinings of a slice of submissions in `range`: the one filter behind the Joinings column and its order. */
export function joiningsIn(
  user: Caller,
  range: ReportRange,
  subWhere: Prisma.SubmissionWhereInput,
): Prisma.JoiningWhereInput {
  return {
    AND: [
      joiningTotalsScope(user),
      JOINED_JOINING,
      { submission: { AND: [LIVE_SUBMISSION, subWhere] } },
      { joiningDate: dates(range) },
    ],
  };
}

/**
 * The four counts every pipeline report shows, over `range`, for the submissions that match
 * `subWhere` (the row's own slice, or the whole filtered set for the totals row). Each count
 * `AND`s the caller's data scope (never inside `OR`) with the live rule, so a row only counts
 * what the caller may see (D-010).
 *
 * - Submissions: rows created in the range.
 * - Interviews: rounds scheduled in the range, cancelled ones left out (as the dashboard).
 * - Selections: submissions moved to Selected in the range (a submission counts once).
 * - Joinings: joinings whose joining date is in the range and whose submission is live and at
 *   Joined now (`JOINED_JOINING`, T-432, D-095; as Performance and the dashboard).
 */
export async function pipelineMetrics(
  db: Db,
  user: Caller,
  range: ReportRange,
  subWhere: Prisma.SubmissionWhereInput,
): Promise<Metrics> {
  const slice: Prisma.SubmissionWhereInput = {
    AND: [LIVE_SUBMISSION, subWhere],
  };
  const at = instants(range);
  const [submissions, interviews, selections, joinings] = await Promise.all([
    db.submission.count({
      where: {
        AND: [submissionTotalsScope(user), slice, { createdAt: at }],
      },
    }),
    db.interview.count({
      where: {
        AND: [
          interviewTotalsScope(user),
          { submission: slice },
          { status: { not: 'CANCELLED' } },
          { scheduledAt: at },
        ],
      },
    }),
    db.submission.count({
      where: {
        AND: [
          submissionTotalsScope(user),
          slice,
          { stageChanges: { some: { toStage: 'SELECTED', createdAt: at } } },
        ],
      },
    }),
    db.joining.count({ where: joiningsIn(user, range, subWhere) }),
  ]);
  return { submissions, interviews, selections, joinings };
}

/** What `whole` counts and `part` does not. Exact when `part` is a slice of `whole`. */
export function metricsLess(whole: Metrics, part: Metrics): Metrics {
  return {
    submissions: whole.submissions - part.submissions,
    interviews: whole.interviews - part.interviews,
    selections: whole.selections - part.selections,
    joinings: whole.joinings - part.joinings,
  };
}

/** `part` as a percentage of `whole`, one decimal; `null` when `whole` is 0. It can pass 100. */
export function percentOf(part: number, whole: number): number | null {
  if (whole === 0) return null;
  return Math.round((part * 1000) / whole) / 10;
}

/** Joinings as a percentage of submissions, one decimal; `null` when there were no submissions. */
export function successPercent(metrics: Metrics): number | null {
  return percentOf(metrics.joinings, metrics.submissions);
}

/** The metric cells in column order: submissions, interviews, selections, joinings, success %. */
export function metricCells(metrics: Metrics): ReportCell[] {
  return [
    metrics.submissions,
    metrics.interviews,
    metrics.selections,
    metrics.joinings,
    successPercent(metrics),
  ];
}
