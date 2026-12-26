import {
  INTERVIEW_RESULT_POST_STATUS,
  completedRoundPostStatus,
  type InterviewResult,
  type InterviewStatus,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import {
  roundOutcomeNote,
  setPostInterviewStatus,
  takeBackOutcome,
} from './post-interview-status.js';

/** The note of the change log and the outcome log when the person who moved the card typed none. */
export const COMPLETED_BY_MOVE =
  'Moved to Interview completed on the pipeline.';
export const SELECTED_BY_MOVE = 'Moved to Selected or Joined on the pipeline.';
export const NOT_ATTENDED_BY_MOVE =
  'Moved to Dropped, Not attended, on the pipeline.';

type RoundClose = {
  status: Extract<InterviewStatus, 'COMPLETED' | 'NO_SHOW'>;
  result: InterviewResult | null;
  note: string;
};

/** What a move by hand says of a round that is due, or null when it says nothing (any other drop, D-22508d). */
function closeFor(
  to: Stage,
  status: SubmissionStatus | null,
): RoundClose | null {
  if (to === 'INTERVIEW_COMPLETED') {
    return { status: 'COMPLETED', result: null, note: COMPLETED_BY_MOVE };
  }
  if (to === 'SELECTED' || to === 'JOINED') {
    return { status: 'COMPLETED', result: 'SELECTED', note: SELECTED_BY_MOVE };
  }
  if (to === 'DROPPED' && status === 'NO_SHOW') {
    return { status: 'NO_SHOW', result: null, note: NOT_ATTENDED_BY_MOVE };
  }
  return null;
}

/**
 * What a move by hand means for the interview (T-2521, D-22521, T-2536, D-22533, Book1 INTERVIEWS and LINEUPS: an attended
 * candidate leaves Interviews for Lineups). In the caller's transaction, after the stage move to `to`:
 * - the latest round, when it is still Scheduled and its day or time has come, is closed with its change-log row, as if it
 *   was closed on Interviews: Completed, with the result Selected on a move to Selected or Joined, or Not attended on a
 *   drop with that status. A round still to come is left alone, and so is any round on another drop (Not recorded);
 * - the after-interview outcome is set, which puts the row on Lineups. On Selected and Joined it is Selected, only when a
 *   round was closed. On Interview completed it is that round's (1st or 2nd round done, else Interview done), or Interview
 *   done when no round was closed and there is no outcome yet; moved with the status Hold, it is Shortlisted, as a Hold
 *   result gives. An outcome already there stays when no round was closed. Not attended sets none;
 * - a move back from Selected, Joined or Dropped to a stage before Selected takes back a Selected or Rejected outcome
 *   (`takeBackOutcome`, T-2547, D-22547), unless the round it closed has just set its own.
 */
export async function closeInterviewOnMove(
  tx: Prisma.TransactionClient,
  move: {
    submissionId: string;
    from: Stage;
    to: Stage;
    status: SubmissionStatus | null;
    changedById: string;
    note: string | null | undefined;
    now: Date;
  },
): Promise<void> {
  const close = closeFor(move.to, move.status);
  if (!close) return takeBackOutcome(tx, move);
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
      data: { status: close.status, result: close.result },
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
          toStatus: close.status,
          result: close.result,
          changedById: move.changedById,
          note: reason ?? close.note,
        },
      });
    }
  }
  if (close.status === 'NO_SHOW') return;
  if (closed === null) {
    if (close.result) return;
    const { postInterviewStatus } = await tx.submission.findUniqueOrThrow({
      where: { id: move.submissionId },
      select: { postInterviewStatus: true },
    });
    if (postInterviewStatus !== null) return takeBackOutcome(tx, move);
  }
  const result = move.status === 'SELECTED_HOLD' ? 'HOLD' : close.result;
  const to =
    result !== null
      ? INTERVIEW_RESULT_POST_STATUS[result]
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
        ? (reason ?? close.note)
        : roundOutcomeNote(closed, to, reason),
  });
}
