import {
  INTERVIEW_DECIDED_STAGES,
  type InterviewOutcomeFilter,
  type InterviewResultFilter,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/** A round that stands: every status but Cancelled. Today and This week count these (T-2508, D-22508d). */
export const STANDING_ROUND = {
  status: { not: 'CANCELLED' },
} as const satisfies Prisma.InterviewWhereInput;

/** The one interview date a submission row prints: its latest round, past or to come, that was not cancelled (D-22492, T-2508). */
export const LATEST_ROUND = {
  where: STANDING_ROUND,
  select: { scheduledAt: true, timeSet: true, status: true },
  orderBy: [{ scheduledAt: 'desc' }, { id: 'desc' }],
  take: 1,
} satisfies Prisma.Submission$interviewsArgs;

/** Stages that make a completed interview count as Selected (T-776, D-107): Selected, and Joined after it. */
const SELECTED_STAGES = ['SELECTED', 'JOINED'] as const;

/**
 * The one definition of an interview outcome (T-776, D-107), used by the dashboard donut and the
 * `outcome` filter of `GET /interviews`, so a donut segment equals the list behind it. Scheduled
 * and No show are the status. Completed and Selected split the Completed status by the
 * submission's stage now. Cancelled has no outcome. ALL is the four together: every round not
 * cancelled, the Interviews today tile (T-2507). Compose it with `AND` next to the caller's
 * `interviewScope` and the live-submission rule, never inside `OR`.
 */
export function interviewOutcomeWhere(
  outcome: InterviewOutcomeFilter,
): Prisma.InterviewWhereInput {
  switch (outcome) {
    case 'ALL':
      return STANDING_ROUND;
    case 'SCHEDULED':
      return { status: 'SCHEDULED' };
    case 'NO_SHOW':
      return { status: 'NO_SHOW' };
    case 'COMPLETED':
      return {
        status: 'COMPLETED',
        submission: { stage: { notIn: [...SELECTED_STAGES] } },
      };
    case 'SELECTED':
      return {
        status: 'COMPLETED',
        submission: { stage: { in: [...SELECTED_STAGES] } },
      };
  }
}

/**
 * The `result` filter of `GET /interviews` (T-2332, FLOW-033 and FLOW-034, D-22332). A recorded
 * result is a Completed interview with that result. Pending is derived, never stored: Scheduled,
 * no result, and the time has passed (a day-only interview once its whole day has). Compose it
 * with `AND` like `interviewOutcomeWhere`.
 */
export function interviewResultFilterWhere(
  filter: InterviewResultFilter,
  now: Date,
): Prisma.InterviewWhereInput {
  if (filter === 'PENDING') return pendingInterviewWhere(now);
  return { status: 'COMPLETED', result: filter };
}

/**
 * A Scheduled round with no result of a candidate who neither joined nor was dropped, so a result is still waited for
 * (T-2508, D-22508d). Pending and the SLA feedback clock both read it, so they never count different candidates.
 */
export const AWAITING_RESULT = {
  status: 'SCHEDULED',
  result: null,
  submission: { stage: { notIn: [...INTERVIEW_DECIDED_STAGES] } },
} satisfies Prisma.InterviewWhereInput;

/**
 * Scheduled with no result and past, of a candidate who neither joined nor was dropped: the explicit Pending state
 * (T-2332, T-2507). The list, its count, the dashboard alert and the reminder all read it; `isInterviewPending` is its
 * twin in memory.
 */
export function pendingInterviewWhere(now: Date): Prisma.InterviewWhereInput {
  return {
    ...AWAITING_RESULT,
    OR: [
      { timeSet: true, scheduledAt: { lt: now } },
      {
        timeSet: false,
        scheduledAt: { lt: new Date(now.getTime() - 24 * 3600 * 1000) },
      },
    ],
  };
}
