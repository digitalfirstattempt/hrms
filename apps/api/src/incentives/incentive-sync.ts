import type { Stage } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/** Why an incentive lapses when its candidate is moved out of Joined (kept on the row and in the audit log). */
export const LEFT_JOINED_REASON = 'The candidate was moved out of Joined.';

/** The 409 sentence when an incentive changed while the caller was acting on it. */
export const INCENTIVE_CHANGED =
  'This incentive was just changed by someone else. Refresh and try again.';

type StageMove = {
  submissionId: string;
  from: Stage;
  to: Stage;
  /** The person who moved the candidate; the audit row's `byId`. */
  userId: string;
};

/**
 * The incentive side of a stage move (T-783, D-114), called by `SubmissionsService.move` in the
 * move's own transaction. Moving a candidate out of Joined lapses the per-joining incentives of
 * that joining that are still `PENDING` or `APPROVED`: a guarded update on the status read, so one
 * paid at the same moment stays paid (the move never fails for it). A `PAID` incentive stays; recovery
 * is outside the system. A slab incentive is a month's total and is not touched (cancel it by hand).
 * Incentives are raised only once a joining has matured, so a move out of Joined before then has
 * nothing to lapse. Every other move does nothing.
 */
export async function lapseIncentives(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  if (move.from !== 'JOINED' || move.to === 'JOINED') return;
  const open = await tx.incentive.findMany({
    where: {
      status: { in: ['PENDING', 'APPROVED'] },
      joining: { submissionId: move.submissionId },
    },
    select: { id: true, status: true },
  });
  for (const row of open) {
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: row.status },
      data: { status: 'LAPSED', reason: LEFT_JOINED_REASON },
    });
    if (count === 0) continue;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: row.id,
        kind: 'LAPSED',
        fromStatus: row.status,
        toStatus: 'LAPSED',
        note: LEFT_JOINED_REASON,
        byId: move.userId,
      },
      select: { id: true },
    });
  }
}
