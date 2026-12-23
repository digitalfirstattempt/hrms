import {
  INTERVIEW_RESULTS,
  INTERVIEW_RESULT_LABEL,
  INTERVIEW_RESULT_MOVE,
  NO_SHOW_MOVE,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * Whether a note is the one a No show recorded on round `round` wrote (T-2509): `Round N: Not attended`, by hand or in
 * an approved request (`approvedMoveNote`). Rows from before T-2507 say "No show". The log and the request have no link
 * to the round, so the note is read, as written first (staff may edit a stage-log note, T-1640).
 */
export function isNoShowNote(round: number, note: string | null): boolean {
  return (
    note !== null &&
    new RegExp(
      `^(Approved request from .+?: )?Round ${round}: (Not attended|No show)(\\. |$)`,
    ).test(note)
  );
}

/**
 * True when the drop a candidate (Dropped / Not attended) sits in now was made by the No show of round `round`
 * (T-2509, D-22509): the latest stage-log row into Dropped carries that round's note. A drop a person made, or another
 * round's No show, is not.
 */
export async function droppedByNoShow(
  tx: Prisma.TransactionClient,
  submissionId: string,
  round: number,
): Promise<boolean> {
  const drop = await tx.submissionStageChange.findFirst({
    where: {
      submissionId,
      toStage: 'DROPPED',
      fromStage: { not: 'DROPPED' },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      toStatus: true,
      note: true,
      noteEdits: {
        select: { previousNote: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 1,
      },
    },
  });
  if (drop?.toStatus !== 'NO_SHOW') return false;
  const [firstEdit] = drop.noteEdits;
  return isNoShowNote(round, firstEdit ? firstEdit.previousNote : drop.note);
}

/**
 * Whether a request's first note is the one a result of round `round` wrote (T-2509a): `Round N: <result label>`, then
 * the reason (`InterviewsService.resultMove`).
 */
export function isResultNote(round: number, note: string | null): boolean {
  return INTERVIEW_RESULTS.some((result) => {
    const start = `Round ${round}: ${INTERVIEW_RESULT_LABEL[result]}`;
    return note === start || note?.startsWith(`${start}. `) === true;
  });
}

/** What a request asked for, and how its first note names the round that raised it. */
const ROUND_REQUESTS = {
  NO_SHOW: { moves: [NO_SHOW_MOVE], isNote: isNoShowNote },
  RESULT: {
    moves: INTERVIEW_RESULTS.map((result) => INTERVIEW_RESULT_MOVE[result]),
    isNote: isResultNote,
  },
};

/**
 * Cancels the request a No show (T-2509, D-22509) or a result (T-2509a) on round `round` raised while it is pending: the
 * round no longer says so, so approving it later would move a candidate on an outcome that was taken back. The same
 * write as a cancel (`StageRequestsService.settle`): Cancelled with an audit row naming who and why. A request a person
 * made, or one of another round, is left alone.
 */
export async function cancelRoundRequest(
  tx: Prisma.TransactionClient,
  input: {
    submissionId: string;
    round: number;
    raisedBy: keyof typeof ROUND_REQUESTS;
    changedById: string;
    note: string;
  },
): Promise<void> {
  const { moves, isNote } = ROUND_REQUESTS[input.raisedBy];
  const request = await tx.stageChangeRequest.findFirst({
    where: {
      submissionId: input.submissionId,
      status: 'PENDING',
      OR: moves.map(({ stage, status }) => ({
        toStage: stage,
        toStatus: status,
      })),
    },
    select: {
      id: true,
      statusChanges: {
        where: { fromStatus: null },
        select: { note: true },
        take: 1,
      },
    },
  });
  if (
    !request ||
    !isNote(input.round, request.statusChanges[0]?.note ?? null)
  ) {
    return;
  }
  const { count } = await tx.stageChangeRequest.updateMany({
    where: { id: request.id, status: 'PENDING' },
    data: { status: 'CANCELLED' },
  });
  if (count === 0) return;
  await tx.stageRequestStatusChange.create({
    data: {
      requestId: request.id,
      fromStatus: 'PENDING',
      toStatus: 'CANCELLED',
      changedById: input.changedById,
      note: input.note,
    },
  });
}
