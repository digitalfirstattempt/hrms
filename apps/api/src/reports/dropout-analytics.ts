import { BadRequestException } from '@nestjs/common';
import { DROPOUT_MAX_DAYS, STAGES, type Stage } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { daysBetween } from '../common/date-only.js';
import {
  interviewTotalsScope,
  stageChangeTotalsScope,
} from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type {
  DropoutReason,
  DropoutsResponse,
  DropoutStage,
  NoShowRound,
  NoShowSummary,
} from './dto/dropouts.response.js';
import {
  instants,
  percentOf,
  type Caller,
  type Db,
  type ReportRange,
} from './report-metrics.js';

/** Rows read per query: the log reads page by keyset so a busy agency never loads every row at once. */
export const DROPOUT_PAGE_SIZE = 1000;

type Body = Pick<
  DropoutsResponse,
  'noShows' | 'dropped' | 'reasons' | 'leakage'
>;

/** A window longer than the cap is a 400: the analytics read the window's rows once (D-172). */
export function assertDropoutWindow(range: ReportRange): void {
  if (daysBetween(range.from, range.to) + 1 > DROPOUT_MAX_DAYS) {
    throw new BadRequestException(
      `Choose a window of at most ${DROPOUT_MAX_DAYS} days.`,
    );
  }
}

/**
 * No-shows of the interviews held in the window (by `scheduledAt`), inside the caller's scope. A
 * no-show rate is no-shows over interviews that were completed or missed: scheduled ones have not
 * happened yet and cancelled ones were called off, so neither is in the base. An interview is
 * rescheduled when one of its log rows moved the time (`fromScheduledAt` differs from `toScheduledAt`).
 */
async function noShowSummary(
  db: Db,
  user: Caller,
  range: ReportRange,
): Promise<NoShowSummary> {
  const inWindow = {
    AND: [
      interviewTotalsScope(user),
      { submission: LIVE_SUBMISSION },
      { scheduledAt: instants(range) },
    ],
  };
  const [byRound, cancelled] = await Promise.all([
    db.interview.groupBy({
      by: ['round', 'status'],
      where: { AND: [inWindow, { status: { in: ['COMPLETED', 'NO_SHOW'] } }] },
      _count: { _all: true },
    }),
    db.interview.count({ where: { AND: [inWindow, { status: 'CANCELLED' }] } }),
  ]);

  const rounds = new Map<number, { decided: number; noShows: number }>();
  let decided = 0;
  let noShows = 0;
  for (const row of byRound) {
    const n = row._count._all;
    const round = rounds.get(row.round) ?? { decided: 0, noShows: 0 };
    round.decided += n;
    decided += n;
    if (row.status === 'NO_SHOW') {
      round.noShows += n;
      noShows += n;
    }
    rounds.set(row.round, round);
  }

  const movesWhere: Prisma.InterviewChangeWhereInput = {
    fromScheduledAt: { not: null },
    interview: {
      AND: [inWindow, { status: { in: ['COMPLETED', 'NO_SHOW'] } }],
    },
  };
  const moved = new Map<string, { moves: number; noShow: boolean }>();
  let after: string | undefined;
  for (;;) {
    const page = await db.interviewChange.findMany({
      where: movesWhere,
      select: {
        id: true,
        interviewId: true,
        fromScheduledAt: true,
        toScheduledAt: true,
        interview: { select: { status: true } },
      },
      orderBy: { id: 'asc' },
      take: DROPOUT_PAGE_SIZE,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    for (const change of page) {
      if (
        change.fromScheduledAt?.getTime() === change.toScheduledAt.getTime()
      ) {
        continue;
      }
      const seen = moved.get(change.interviewId) ?? {
        moves: 0,
        noShow: change.interview.status === 'NO_SHOW',
      };
      seen.moves += 1;
      moved.set(change.interviewId, seen);
    }
    if (page.length < DROPOUT_PAGE_SIZE) break;
    after = page[page.length - 1].id;
  }
  const rescheduledDecided = moved.size;
  const rescheduledNoShows = [...moved.values()].filter((m) => m.noShow).length;
  const totalMoves = [...moved.values()].reduce((sum, m) => sum + m.moves, 0);

  return {
    decided,
    noShows,
    noShowPercent: percentOf(noShows, decided),
    cancelled,
    notRescheduledDecided: decided - rescheduledDecided,
    rescheduledDecided,
    rescheduledNoShows,
    rescheduledNoShowPercent: percentOf(rescheduledNoShows, rescheduledDecided),
    notRescheduledNoShowPercent: percentOf(
      noShows - rescheduledNoShows,
      decided - rescheduledDecided,
    ),
    movesPerRescheduled:
      rescheduledDecided === 0
        ? null
        : Math.round((totalMoves * 10) / rescheduledDecided) / 10,
    rounds: [...rounds.entries()]
      .sort(([a], [b]) => a - b)
      .map(([round, r]): NoShowRound => ({
        round,
        decided: r.decided,
        noShows: r.noShows,
        noShowPercent: percentOf(r.noShows, r.decided),
      })),
  };
}

/**
 * Candidates whose latest drop is in the window and who are still dropped, each once, from the
 * audit log of stage moves (`toStage` DROPPED): the stage they dropped from is that row's
 * `fromStage`, the reason is the submission's catalog reason (T-882). A candidate is looked up by
 * a drop in the window, then judged on their overall latest drop, so one dropped in January,
 * brought back and dropped again in March counts in March only, with March's stage; one brought
 * back and left in the pipeline is none.
 */
async function dropouts(
  db: Db,
  user: Caller,
  range: ReportRange,
): Promise<Pick<Body, 'dropped' | 'reasons' | 'leakage'>> {
  const drop: Prisma.SubmissionStageChangeWhereInput = {
    toStage: 'DROPPED',
    fromStage: { not: null },
  };
  const where: Prisma.SubmissionStageChangeWhereInput = {
    AND: [
      stageChangeTotalsScope(user),
      drop,
      {
        submission: {
          AND: [
            LIVE_SUBMISSION,
            { stage: 'DROPPED' },
            {
              stageChanges: {
                some: { AND: [drop, { createdAt: instants(range) }] },
              },
            },
          ],
        },
      },
    ],
  };
  const { gte, lt } = instants(range);
  // Rows are newest first: the first row of a candidate is their latest drop, wherever the page
  // boundary falls, because `seen` carries across pages.
  const seen = new Set<string>();
  const latest: {
    fromStage: Stage | null;
    submission: { rejectionReason: { id: string; label: string } | null };
  }[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await db.submissionStageChange.findMany({
      where,
      select: {
        id: true,
        submissionId: true,
        fromStage: true,
        createdAt: true,
        submission: {
          select: { rejectionReason: { select: { id: true, label: true } } },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: DROPOUT_PAGE_SIZE,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    for (const row of page) {
      if (seen.has(row.submissionId)) continue;
      seen.add(row.submissionId);
      if (row.createdAt >= gte && row.createdAt < lt) latest.push(row);
    }
    if (page.length < DROPOUT_PAGE_SIZE) break;
    after = page[page.length - 1].id;
  }
  const dropped = latest.length;

  const reasonCount = new Map<string | null, DropoutReason>();
  const stageCount = new Map<Stage, number>();
  for (const change of latest) {
    const reason = change.submission.rejectionReason;
    const key = reason?.id ?? null;
    const entry = reasonCount.get(key) ?? {
      reasonId: key,
      label: reason?.label ?? null,
      count: 0,
      percent: 0,
    };
    entry.count += 1;
    reasonCount.set(key, entry);
    if (change.fromStage) {
      stageCount.set(
        change.fromStage,
        (stageCount.get(change.fromStage) ?? 0) + 1,
      );
    }
  }
  const reasons = [...reasonCount.values()]
    .map((r) => ({ ...r, percent: percentOf(r.count, dropped) ?? 0 }))
    .sort(
      (a, b) =>
        b.count - a.count || (a.label ?? '￿').localeCompare(b.label ?? '￿'),
    );
  const leakage = STAGES.filter((stage) => stageCount.has(stage)).map(
    (stage): DropoutStage => {
      const count = stageCount.get(stage) ?? 0;
      return { stage, count, percent: percentOf(count, dropped) ?? 0 };
    },
  );
  return { dropped, reasons, leakage };
}

/**
 * No-show and dropout analytics (T-842, F-109, D-171): interview no-shows with the rescheduling
 * pattern, why candidates dropped and the stages they dropped from. Read-only, from rows that
 * exist; every read is inside the caller's scope (`interviewTotalsScope`, `stageChangeTotalsScope`).
 */
export async function dropoutAnalytics(
  db: Db,
  user: Caller,
  range: ReportRange,
): Promise<Body> {
  assertDropoutWindow(range);
  const [noShows, dropped] = await Promise.all([
    noShowSummary(db, user, range),
    dropouts(db, user, range),
  ]);
  return { noShows, ...dropped };
}
