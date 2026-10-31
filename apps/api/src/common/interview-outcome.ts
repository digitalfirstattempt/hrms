import type { InterviewOutcome } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/** Stages that make a completed interview count as Selected (T-776, D-107): Selected, and Joined after it. */
const SELECTED_STAGES = ['SELECTED', 'JOINED'] as const;

/**
 * The one definition of an interview outcome (T-776, D-107), used by the dashboard donut and the
 * `outcome` filter of `GET /interviews`, so a donut segment equals the list behind it. Scheduled
 * and No show are the status. Completed and Selected split the Completed status by the
 * submission's stage now. Cancelled has no outcome. Compose it with `AND` next to the caller's
 * `interviewScope` and the live-submission rule, never inside `OR`.
 */
export function interviewOutcomeWhere(
  outcome: InterviewOutcome,
): Prisma.InterviewWhereInput {
  switch (outcome) {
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
