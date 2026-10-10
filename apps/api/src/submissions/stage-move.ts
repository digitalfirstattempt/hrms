import { ConflictException } from '@nestjs/common';
import { STAGES, type Stage } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

export const MOVED_MEANWHILE =
  'Someone else just moved this candidate. Refresh to see the new stage.';

type StageMove = {
  submissionId: string;
  from: Stage;
  to: Stage;
  changedById: string;
  note?: string | null;
};

/**
 * The one rule for changing a stage (T-304, D-032): update guarded by the stage the caller read
 * (409 when it changed meanwhile), then the `submission_stage_changes` row, in the caller's
 * transaction. Used by `SubmissionsService.move` and by the stage side effects of interviews
 * and joinings (T-305, D-034).
 */
export async function moveStage(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  const { count } = await tx.submission.updateMany({
    where: { id: move.submissionId, stage: move.from },
    data: { stage: move.to },
  });
  if (count === 0) throw new ConflictException(MOVED_MEANWHILE);
  await tx.submissionStageChange.create({
    data: {
      submissionId: move.submissionId,
      fromStage: move.from,
      toStage: move.to,
      changedById: move.changedById,
      note: move.note ?? null,
    },
  });
}

/** True when `to` comes after `from` in the pipeline order (`STAGES`). */
export function isForward(from: Stage, to: Stage): boolean {
  return STAGES.indexOf(to) > STAGES.indexOf(from);
}

/**
 * Moves the submission to `to` only when that is forward of its current stage; otherwise leaves
 * it alone (never backward: a candidate already Selected stays Selected when a later interview
 * round is scheduled). Returns whether it moved. Reads the stage inside the transaction.
 */
export async function advanceStage(
  tx: Prisma.TransactionClient,
  submissionId: string,
  to: Stage,
  changedById: string,
  note: string,
): Promise<boolean> {
  const current = await tx.submission.findUniqueOrThrow({
    where: { id: submissionId },
    select: { stage: true },
  });
  if (!isForward(current.stage, to)) return false;
  await moveStage(tx, {
    submissionId,
    from: current.stage,
    to,
    changedById,
    note,
  });
  return true;
}
