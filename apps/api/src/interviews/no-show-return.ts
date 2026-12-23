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
 * Cancels the drop request a Recruiter's No show on round `round` raised (T-2509, D-22509) while it is pending: the round
 * no longer stands as a No show, so approving it later would drop a candidate with a live interview. The same write as a
 * cancel (`StageRequestsService.settle`): Cancelled with an audit row naming who and why. A request for anything else,
 * or for another round, is left alone.
 */
export async function cancelNoShowRequest(
  tx: Prisma.TransactionClient,
  input: {
    submissionId: string;
    round: number;
    changedById: string;
    note: string;
  },
): Promise<void> {
  const request = await tx.stageChangeRequest.findFirst({
    where: {
      submissionId: input.submissionId,
      status: 'PENDING',
      toStage: 'DROPPED',
      toStatus: 'NO_SHOW',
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
    !isNoShowNote(input.round, request.statusChanges[0]?.note ?? null)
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
