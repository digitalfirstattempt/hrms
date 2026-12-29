import {
  INTERVIEW_RESULTS,
  INTERVIEW_RESULT_LABEL,
  INTERVIEW_RESULT_MOVE,
  NO_SHOW_MOVE,
  type InterviewResult,
  type Stage,
  type SubmissionStatus,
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
      OR: [
        { fromStage: { not: 'DROPPED' } },
        // A wrong result corrected to Not attended keeps the stage and changes the status (T-2539).
        { toStatus: 'NO_SHOW', fromStatus: null },
        { toStatus: 'NO_SHOW', fromStatus: { not: 'NO_SHOW' } },
      ],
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

/** How the note of a move that takes a result back starts, after `Round N: ` (T-2539, D-22533). */
export function takenBackLabel(result: InterviewResult): string {
  return `Result ${INTERVIEW_RESULT_LABEL[result]} taken back`;
}

/** Whether a request's first note is one that takes a result back, of any round (T-2560). */
export function isResultTakenBackNote(note: string | null): boolean {
  const round = note?.match(/^Round (\d+): /)?.[1];
  return round !== undefined && isTakenBackNote(Number(round), note);
}

/** Whether a request's first note is the one taking back a result of round `round` wrote (T-2539). */
function isTakenBackNote(round: number, note: string | null): boolean {
  return INTERVIEW_RESULTS.some(
    (result) =>
      note?.startsWith(`Round ${round}: ${takenBackLabel(result)}`) === true,
  );
}

/**
 * The stage move `result` of round `round` made, when the candidate is still where it put them (T-2539, D-22533): where
 * they were `before` it. Null when a person or another round has moved them since, when the result only asked for the
 * move, or when it moved nobody. A move between the columns of the stage is no move. The log has no link to the round, so
 * the note is read as written first, by hand or in an approved request, as `droppedByNoShow` does.
 */
export async function resultMoveOf(
  db: Pick<Prisma.TransactionClient, 'submission' | 'submissionStageChange'>,
  submissionId: string,
  round: number,
  result: InterviewResult,
): Promise<{
  before: { stage: Stage; status: SubmissionStatus | null };
} | null> {
  const { stage, status } = await db.submission.findUniqueOrThrow({
    where: { id: submissionId },
    select: { stage: true, status: true },
  });
  const target = INTERVIEW_RESULT_MOVE[result];
  if (stage !== target.stage || status !== target.status) return null;
  const move = await db.submissionStageChange.findFirst({
    where: {
      submissionId,
      toStage: stage,
      toStatus: status,
      OR: [
        { fromStage: { not: stage } },
        ...(status === null
          ? [{ fromStatus: { not: null } }]
          : [{ fromStatus: null }, { fromStatus: { not: status } }]),
      ],
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      fromStage: true,
      fromStatus: true,
      note: true,
      noteEdits: {
        select: { previousNote: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 1,
      },
    },
  });
  if (!move?.fromStage) return null;
  const [firstEdit] = move.noteEdits;
  const note = firstEdit ? firstEdit.previousNote : move.note;
  const written = note?.replace(/^Approved request from .+?: (?=Round )/, '');
  const start = `Round ${round}: ${INTERVIEW_RESULT_LABEL[result]}`;
  if (written !== start && !written?.startsWith(`${start}. `)) return null;
  return { before: { stage: move.fromStage, status: move.fromStatus } };
}

/** What a request asked for, and how its first note names the round that raised it. */
const ROUND_REQUESTS = {
  NO_SHOW: { moves: [NO_SHOW_MOVE], isNote: isNoShowNote },
  RESULT: {
    moves: INTERVIEW_RESULTS.map((result) => INTERVIEW_RESULT_MOVE[result]),
    isNote: isResultNote,
  },
  // Back to where the candidate was, which may be any stage: the note says it.
  TAKEN_BACK: { moves: null, isNote: isTakenBackNote },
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
      ...(moves && {
        OR: moves.map(({ stage, status }) => ({
          toStage: stage,
          toStatus: status,
        })),
      }),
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
