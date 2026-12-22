import { BadRequestException, ConflictException } from '@nestjs/common';
import { STAGES, type Stage, type SubmissionStatus } from '@fa/shared';
import { indiaDay, toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { loadStageNames } from '../pipeline-config/pipeline-rules.js';

export const MOVED_MEANWHILE =
  'Someone else just moved this candidate. Refresh to see the new stage.';
export const CUSTOM_STAGE_GONE =
  'This custom stage was archived. Refresh and choose another.';
export const CUSTOM_STAGE_OTHER_STAGE =
  'This custom stage belongs to another stage. Choose one of the stage you move to.';

type StageMove = {
  submissionId: string;
  from: Stage;
  to: Stage;
  changedById: string;
  note?: string | null;
  /** Why it is dropped (T-882); kept only when `to` is Dropped, cleared on every other move (CHECK). */
  rejectionReasonId?: string | null;
  /** The day the person dropped, `YYYY-MM-DD` (T-2061); only with `to` Dropped. Left out = the India day of the move. */
  droppedOn?: string;
  /**
   * The status within `to` (T-1904, D-2280); the caller has checked it belongs to `to`. Left out = none, so a
   * move (a system advance included) never carries a status into a stage it does not belong to.
   */
  status?: SubmissionStatus | null;
  /**
   * The agency's custom stage inside `to` (T-2456, D-22456); the caller has checked it is the agency's. `null` = the
   * base column. Left out = kept on a change within the same stage (a status-only change never pulls the card out of
   * its column), the base column on a move to another stage (a system advance, an approved request).
   */
  customStageId?: string | null;
};

/**
 * The one rule for changing a stage (T-304, D-032): update guarded by the stage the caller read
 * (409 when it changed meanwhile), then the `submission_stage_changes` row, in the caller's
 * transaction. Used by `SubmissionsService.move` and by the stage side effects of interviews
 * and joinings (T-305, D-037). `from` equal to `to` is a status or custom-stage change within the stage (T-1904,
 * T-2456): it is logged the same way, keeps the drop reason, and leaves pending requests and the joining's status dates
 * alone.
 */
export async function moveStage(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  const before = await tx.submission.findUniqueOrThrow({
    where: { id: move.submissionId },
    select: {
      stage: true,
      status: true,
      rejectionReasonId: true,
      customStageId: true,
    },
  });
  const sameStage = move.from === move.to;
  const customStageId =
    move.customStageId === undefined
      ? sameStage
        ? before.customStageId
        : null
      : move.customStageId;
  if (move.customStageId) {
    await assertCustomStageOpen(tx, move.customStageId, move.to);
  }
  // The update is guarded by the stage the caller read and the status and custom stage read here: any moved = 409.
  const { count } = await tx.submission.updateMany({
    where: {
      id: move.submissionId,
      stage: move.from,
      status: before.status,
      customStageId: before.customStageId,
    },
    data: {
      stage: move.to,
      status: move.status ?? null,
      customStageId,
      rejectionReasonId: sameStage
        ? before.rejectionReasonId
        : move.to === 'DROPPED'
          ? (move.rejectionReasonId ?? null)
          : null,
    },
  });
  if (count === 0) throw new ConflictException(MOVED_MEANWHILE);
  await tx.submissionStageChange.create({
    data: {
      submissionId: move.submissionId,
      fromStage: move.from,
      toStage: move.to,
      fromStatus: before.status,
      toStatus: move.status ?? null,
      fromCustomStageId: before.customStageId,
      toCustomStageId: customStageId,
      changedById: move.changedById,
      note: move.note ?? null,
    },
  });
  if (sameStage) return;
  await closeStaleRequest(tx, move);
  await syncJoiningStatus(tx, move);
}

/**
 * The custom stage a move lands in must be live and belong to `to` (T-2456, D-22456). The row is read `FOR SHARE`, so an
 * archive running at the same time (which locks it `FOR UPDATE`) either finishes first and this sees it archived (400),
 * or waits for this move and then finds the candidate in it (409). The composite key repeats the kind rule in the DB.
 */
async function assertCustomStageOpen(
  tx: Prisma.TransactionClient,
  id: string,
  to: Stage,
): Promise<void> {
  const rows = await tx.$queryRaw<{ kind: Stage; archived: boolean }[]>`
    SELECT "kind"::text AS "kind", "archivedAt" IS NOT NULL AS "archived"
    FROM "pipeline_custom_stages" WHERE "id" = ${id} FOR SHARE`;
  const row = rows[0];
  if (!row || row.archived) throw new BadRequestException(CUSTOM_STAGE_GONE);
  if (row.kind !== to) throw new BadRequestException(CUSTOM_STAGE_OTHER_STAGE);
}

/**
 * Keeps the joining's status dates in step with the stage (T-2061, D-2190), in the move's transaction: a move to
 * Dropped records the drop day and keeps `activeSince` (it shows the person had been working); any other move clears
 * both, so Active is confirmed again after a new move to Joined. A submission with no joining has nothing to update.
 */
async function syncJoiningStatus(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  const droppedOn =
    move.to === 'DROPPED'
      ? toDbDate(move.droppedOn ?? indiaDay(new Date()))
      : null;
  await tx.joining.updateMany({
    where: { submissionId: move.submissionId },
    data:
      move.to === 'DROPPED'
        ? { droppedOn }
        : { droppedOn: null, activeSince: null },
  });
}

/**
 * A pending stage-change request asked from a stage the submission has now left is out of date
 * (T-816, D-154): close it in the same transaction as the move, with a status-change row naming who
 * moved the candidate. An approval has already settled its own request, so it never matches here.
 */
async function closeStaleRequest(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  const stale = await tx.stageChangeRequest.findFirst({
    where: {
      submissionId: move.submissionId,
      status: 'PENDING',
      fromStage: { not: move.to },
    },
    select: {
      id: true,
      fromStage: true,
      submission: {
        select: {
          requirement: { select: { client: { select: { agencyId: true } } } },
        },
      },
    },
  });
  if (!stale) return;
  const { count } = await tx.stageChangeRequest.updateMany({
    where: { id: stale.id, status: 'PENDING' },
    data: { status: 'OUT_OF_DATE' },
  });
  if (count === 0) return;
  const nameOf = await loadStageNames(
    tx,
    stale.submission.requirement.client.agencyId,
  );
  await tx.stageRequestStatusChange.create({
    data: {
      requestId: stale.id,
      fromStatus: 'PENDING',
      toStatus: 'OUT_OF_DATE',
      changedById: move.changedById,
      note: `Candidate moved from ${nameOf(move.from)} to ${nameOf(move.to)} meanwhile.`,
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
