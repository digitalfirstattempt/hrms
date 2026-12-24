import {
  INTERVIEW_RESULT_POST_STATUS,
  completedRoundPostStatus,
  type SubmissionStatus,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import {
  roundOutcomeNote,
  setPostInterviewStatus,
} from './post-interview-status.js';

/** The note of the change log and the outcome log when the person who moved the card typed none. */
export const COMPLETED_BY_MOVE =
  'Moved to Interview completed on the pipeline.';

/**
 * What a move to Interview completed by hand means for the interview (T-2521, D-22521, Book1 INTERVIEWS and LINEUPS: an
 * attended candidate leaves Interviews for Lineups). In the caller's transaction, after the stage move:
 * - the latest round, when it is still Scheduled and its day or time has come, is Completed with its change-log row, as if
 *   it was closed on Interviews. A round still to come is left alone;
 * - the after-interview outcome is set, which puts the row on Lineups: that round's (1st or 2nd round done, else Interview
 *   done), or Interview done when no round was closed and there is no outcome yet. Moved with the status Hold, it is
 *   Shortlisted, as a Hold result gives. An outcome already there stays when no round was closed.
 */
export async function completeInterviewOnMove(
  tx: Prisma.TransactionClient,
  move: {
    submissionId: string;
    status: SubmissionStatus | null;
    changedById: string;
    note: string | null | undefined;
    now: Date;
  },
): Promise<void> {
  const reason = move.note?.trim() || null;
  const latest = await tx.interview.findFirst({
    where: { submissionId: move.submissionId, status: { not: 'CANCELLED' } },
    orderBy: [{ round: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      round: true,
      status: true,
      scheduledAt: true,
      timeSet: true,
    },
  });
  let closed: number | null = null;
  if (latest?.status === 'SCHEDULED' && latest.scheduledAt <= move.now) {
    // Guarded on what was read, so a reschedule or a result landing meanwhile wins.
    const { count } = await tx.interview.updateMany({
      where: {
        id: latest.id,
        status: 'SCHEDULED',
        scheduledAt: latest.scheduledAt,
      },
      data: { status: 'COMPLETED' },
    });
    if (count > 0) {
      closed = latest.round;
      await tx.interviewChange.create({
        data: {
          interviewId: latest.id,
          fromScheduledAt: latest.scheduledAt,
          toScheduledAt: latest.scheduledAt,
          fromTimeSet: latest.timeSet,
          toTimeSet: latest.timeSet,
          fromStatus: 'SCHEDULED',
          toStatus: 'COMPLETED',
          changedById: move.changedById,
          note: reason ?? COMPLETED_BY_MOVE,
        },
      });
    }
  }
  if (closed === null) {
    const { postInterviewStatus } = await tx.submission.findUniqueOrThrow({
      where: { id: move.submissionId },
      select: { postInterviewStatus: true },
    });
    if (postInterviewStatus !== null) return;
  }
  const to =
    move.status === 'SELECTED_HOLD'
      ? INTERVIEW_RESULT_POST_STATUS.HOLD
      : closed === null
        ? 'INTERVIEW_DONE'
        : completedRoundPostStatus(closed);
  await setPostInterviewStatus(tx, {
    submissionId: move.submissionId,
    to,
    changedById: move.changedById,
    // The round is named first, so setting that round back takes the outcome back too (`outcomeSetByRound`).
    note:
      closed === null
        ? (reason ?? COMPLETED_BY_MOVE)
        : roundOutcomeNote(closed, to, reason),
  });
}
