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
  CANCELLED_BY_SELECTION,
  cancelComingRounds,
} from '../interviews/cancel-coming-rounds.js';
import { cancelRoundRequest } from '../interviews/no-show-return.js';
import {
  clearNotAttendedOutcome,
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

/** What a move by hand says of the interview, or null when it says nothing (any other drop, D-22508d). */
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

/** The rounds of one submission that stand, latest first. */
const STANDING_SELECT = {
  id: true,
  round: true,
  status: true,
  scheduledAt: true,
  timeSet: true,
} satisfies Prisma.InterviewSelect;

type StandingRound = Prisma.InterviewGetPayload<{
  select: typeof STANDING_SELECT;
}>;

/**
 * The round a move by hand closes (T-2521, T-2560), from the rounds that stand, latest first, or null:
 * - a drop as Not attended: the latest round, when it is Scheduled and has come;
 * - a move forward: the latest round that has come, when it is still Scheduled; else the latest round when it is Not
 *   attended, which the move corrects; else, with no round Completed, the first round still to come: it took place early.
 */
function roundToClose(
  rounds: readonly StandingRound[],
  to: RoundClose['status'],
  now: Date,
): StandingRound | null {
  const isDue = (r: StandingRound) =>
    r.status === 'SCHEDULED' && r.scheduledAt <= now;
  const isComing = (r: StandingRound) =>
    r.status === 'SCHEDULED' && r.scheduledAt > now;
  const latest = rounds[0];
  if (!latest) return null;
  if (to === 'NO_SHOW') return isDue(latest) ? latest : null;
  const come = rounds.find((r) => !isComing(r));
  if (come && isDue(come)) return come;
  if (latest.status === 'NO_SHOW') return latest;
  if (rounds.some((r) => r.status === 'COMPLETED')) return null;
  return rounds.findLast(isComing) ?? null;
}

/**
 * What a move by hand means for the interview (T-2521, D-22521, T-2536, D-22533, T-2560, D-22560, Book1 INTERVIEWS and
 * LINEUPS: an attended candidate leaves Interviews for Lineups). In the caller's transaction, after the stage move to `to`:
 * - one round (`roundToClose`) is closed with its change-log row, as if it was closed on Interviews: Completed, with the
 *   result Selected on a move to Selected or Joined, or Not attended on a drop with that status. A Not attended round
 *   corrected this way cancels the drop request it raised. On another drop a round that has come stays (Not recorded), and
 *   `changeStage` has cancelled the ones to come;
 * - after a round already Completed, a round still to come stays on a move to Interview completed (two facts, D-22505), and
 *   on Selected or Joined every round still to come is cancelled: nobody needs it;
 * - the after-interview outcome is set, which puts the row on Lineups. On Selected and Joined it is Selected, only when a
 *   round was closed. On Interview completed it is that round's (1st or 2nd round done, else Interview done), or Interview
 *   done when no round was closed and there is no outcome yet; moved with the status Hold, it is Shortlisted, as a Hold
 *   result gives. An outcome already there stays when no round was closed. Not attended sets none, and clears the one there when a round stands and none
 *   is Completed (`clearNotAttendedOutcome`);
 * - a move back from Selected, Joined or Dropped to a stage before Selected takes back a Selected or Rejected outcome
 *   (`takeBackOutcome`, T-2547, D-22547), unless the round it closed has just set its own. An approved request that takes a result back
 *   (`resultTakenBack`, T-2560) does only this: it closes no round, whatever stage it goes back to.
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
    resultTakenBack?: boolean;
  },
): Promise<void> {
  const close = closeFor(move.to, move.status);
  if (!close || move.resultTakenBack) return takeBackOutcome(tx, move);
  const reason = move.note?.trim() || null;
  // Bounded: the rounds of one submission.
  const rounds = await tx.interview.findMany({
    where: { submissionId: move.submissionId, status: { not: 'CANCELLED' } },
    orderBy: [{ round: 'desc' }, { id: 'desc' }],
    select: STANDING_SELECT,
  });
  const target = roundToClose(rounds, close.status, move.now);
  let closed: number | null = null;
  if (target) {
    // Guarded on what was read, so a reschedule or a result landing meanwhile wins.
    const { count } = await tx.interview.updateMany({
      where: {
        id: target.id,
        status: target.status,
        scheduledAt: target.scheduledAt,
      },
      data: { status: close.status, result: close.result },
    });
    if (count > 0) {
      closed = target.round;
      await tx.interviewChange.create({
        data: {
          interviewId: target.id,
          fromScheduledAt: target.scheduledAt,
          toScheduledAt: target.scheduledAt,
          fromTimeSet: target.timeSet,
          toTimeSet: target.timeSet,
          fromStatus: target.status,
          toStatus: close.status,
          result: close.result,
          changedById: move.changedById,
          note: reason ?? close.note,
        },
      });
      if (target.status === 'NO_SHOW') {
        // As on Interviews (T-2509): approving it later would drop someone who did attend.
        await cancelRoundRequest(tx, {
          submissionId: move.submissionId,
          round: target.round,
          raisedBy: 'NO_SHOW',
          changedById: move.changedById,
          note: `Round ${target.round} is no longer Not attended.${reason ? ` ${reason}` : ''}`,
        });
      }
    }
  }
  if (close.status === 'NO_SHOW') {
    return clearNotAttendedOutcome(tx, {
      submissionId: move.submissionId,
      changedById: move.changedById,
      note: reason ?? close.note,
    });
  }
  if (close.result) {
    await cancelComingRounds(tx, {
      submissionId: move.submissionId,
      changedById: move.changedById,
      why: CANCELLED_BY_SELECTION,
      note: reason,
      now: move.now,
    });
  }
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
