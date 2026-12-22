import type { TeamReportPeriod } from '@fa/shared';
import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  interviewScope,
  requirementScope,
  submissionScope,
  taskScope,
} from '../common/data-scope.js';
import {
  addDays,
  daysBetween,
  indiaDay,
  indiaDayRange,
  indiaDayStart,
  monthEndOf,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { weekStartOf } from '../dashboard/periods.js';
import { interviewStartWhere } from '../interviews/schedule-round.js';
import { ReportsService } from '../reports/reports.service.js';
import { padded } from './assistant-tools.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** A live submission that has not moved for this many days, and is not yet Joined or Dropped, is stale. */
export const STALE_AFTER_DAYS = 7;
/** Codes sent to the model per list: enough to name the cases, few enough to stay short. */
export const FACT_CODES_MAX = 5;

/**
 * What the model may know about a person's day: counts and codes over their own data scope
 * (T-810, D-152). No name, phone, email, note or client is ever in it; a code (`REQ-0003`,
 * `CAND-0042`) says nothing about who the candidate is.
 */
export type FocusFacts = {
  today: string;
  staleSubmissions: {
    count: number;
    notMovedForDays: number;
    candidateCodes: string[];
  };
  /** Today's rounds still to come (T-2508): Scheduled and not started. The dashboard's Interviews today also counts the done ones. */
  interviewsLeftToday: number;
  overdueFollowUps: number;
  openRequirementsWithNoCandidate: { count: number; codes: string[] };
};

/** The pipeline counts of a window and of the window before it, for a team report. */
export type TeamNumbers = {
  period: TeamReportPeriod;
  window: { from: string; to: string };
  previousWindow: { from: string; to: string };
  counts: PipelineCounts;
  previousCounts: PipelineCounts;
};

export type PipelineCounts = {
  submissions: number;
  interviews: number;
  selections: number;
  joinings: number;
  successPercent: number | null;
};

/** True when no number asks for attention, so there is nothing to ask the model about. */
export function isQuiet(facts: FocusFacts): boolean {
  return (
    facts.staleSubmissions.count === 0 &&
    facts.interviewsLeftToday === 0 &&
    facts.overdueFollowUps === 0 &&
    facts.openRequirementsWithNoCandidate.count === 0
  );
}

/**
 * The windows of a team report: this week from Monday or this month from the 1st, both to today,
 * and the same number of days before it (the previous week, or the previous month cut to the same
 * length), so the two are comparable.
 */
export function reportWindows(period: TeamReportPeriod, today: string) {
  const from = period === 'WEEK' ? weekStartOf(today) : monthStartOf(today);
  const length = daysBetween(from, today);
  if (period === 'WEEK') {
    return {
      window: { from, to: today },
      previousWindow: { from: addDays(from, -7), to: addDays(today, -7) },
    };
  }
  const previousFrom = monthStartOf(addDays(from, -1));
  const previousTo = addDays(previousFrom, length);
  const previousEnd = monthEndOf(previousFrom);
  return {
    window: { from, to: today },
    previousWindow: {
      from: previousFrom,
      to: previousTo > previousEnd ? previousEnd : previousTo,
    },
  };
}

/**
 * Reads the numbers behind the suggestions and the team report, as the signed-in person: every
 * query `AND`s their data scope, the same filters as the dashboard and the pages the numbers
 * would link to. The model never names a user, a role or a scope.
 */
@Injectable()
export class AssistantFacts {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
  ) {}

  focus(user: Caller, now: Date): Promise<FocusFacts> {
    const today = indiaDay(now);
    return this.prisma.$transaction(async (db) => {
      const stale = {
        AND: [
          submissionScope(user),
          LIVE_SUBMISSION,
          {
            stage: { notIn: ['JOINED', 'DROPPED'] as ('JOINED' | 'DROPPED')[] },
          },
          {
            updatedAt: { lt: indiaDayStart(addDays(today, -STALE_AFTER_DAYS)) },
          },
        ],
      };
      const noCandidate = {
        AND: [
          requirementScope(user),
          { archivedAt: null, status: 'OPEN' as const },
          { submissions: { none: LIVE_SUBMISSION } },
        ],
      };
      const [staleCount, staleRows, noCandidateCount, noCandidateRows] =
        await Promise.all([
          db.submission.count({ where: stale }),
          db.submission.findMany({
            where: stale,
            orderBy: { updatedAt: 'asc' },
            take: FACT_CODES_MAX,
            select: { candidate: { select: { code: true } } },
          }),
          db.requirement.count({ where: noCandidate }),
          db.requirement.findMany({
            where: noCandidate,
            orderBy: { code: 'asc' },
            take: FACT_CODES_MAX,
            select: { code: true },
          }),
        ]);
      return {
        today,
        staleSubmissions: {
          count: staleCount,
          notMovedForDays: STALE_AFTER_DAYS,
          candidateCodes: staleRows.map((r) =>
            padded('CAND', r.candidate.code),
          ),
        },
        // Only what is left to prepare for: a round that is over, missed or cancelled is not (T-2508, D-22508d).
        interviewsLeftToday: await db.interview.count({
          where: {
            AND: [
              interviewScope(user),
              { submission: LIVE_SUBMISSION },
              { scheduledAt: indiaDayRange(today) },
              { status: 'SCHEDULED' },
              interviewStartWhere({ gte: now }),
            ],
          },
        }),
        // Follow-ups still open whose day has passed, across the people the caller may see.
        overdueFollowUps: await db.task.count({
          where: {
            AND: [
              taskScope(user),
              { kind: 'FOLLOW_UP', archivedAt: null, status: { not: 'DONE' } },
              { dueDate: { lt: toDbDate(today) } },
            ],
          },
        }),
        openRequirementsWithNoCandidate: {
          count: noCandidateCount,
          codes: noCandidateRows.map((r) => padded('REQ', r.code)),
        },
      };
    }, READ_TRANSACTION);
  }

  /** The window's pipeline counts and those of the window before it, from the numbers Reports shows. */
  async team(
    user: Caller,
    period: TeamReportPeriod,
    now: Date,
  ): Promise<TeamNumbers> {
    const { window, previousWindow } = reportWindows(period, indiaDay(now));
    const [counts, previousCounts] = await Promise.all([
      this.reports.summary(user, window, now),
      this.reports.summary(user, previousWindow, now),
    ]);
    const pick = ({
      submissions,
      interviews,
      selections,
      joinings,
      successPercent,
    }: PipelineCounts): PipelineCounts => ({
      submissions,
      interviews,
      selections,
      joinings,
      successPercent,
    });
    return {
      period,
      window,
      previousWindow,
      counts: pick(counts),
      previousCounts: pick(previousCounts),
    };
  }
}
