import type { Stage } from '@fa/shared';
import { JOINED_JOINING } from '../common/joined-joining.js';
import type { Prisma } from '../generated/prisma/client.js';

/** Why an incentive lapses when its candidate is moved out of Joined (kept on the row and in the audit log). */
export const LEFT_JOINED_REASON = 'The candidate was moved out of Joined.';

/** Why an incentive is held when its candidate is dropped (T-1748, FLOW-048); the replacement joining or a return to Joined lifts it. */
export const DROP_HOLD_REASON =
  'The candidate was dropped. The incentive is held until a replacement joins.';

/** Why the incentive of a replacement who takes a held seat lapses (T-1747, FLOW-048): the original incentive stands. */
export const REPLACEMENT_SEAT_REASON =
  'This joining replaces a dropped candidate whose held incentive was restored, so the seat earns one incentive.';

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
 * The incentive side of a stage move (T-783, D-119; hold T-1748, Excel FLOW-048), called by `changeStage` in the
 * move's own transaction. Moving a candidate from Joined to Dropped holds the per-joining incentives of that joining that are
 * still `PENDING` or `APPROVED` (they cannot be approved, paid or put on a payslip) so a replacement joining can restore
 * them; moving from Joined to any other stage lapses them. Moving from Dropped back to Joined lifts the hold. Each is a
 * guarded update on the status read, so one paid at the same moment stays paid (the move never fails for it). A `PAID`
 * incentive stays; recovery is outside the system. A slab incentive is a month's total and is not touched (cancel it by
 * hand). Incentives are raised only once a joining has matured, so a move out of Joined before then has nothing to hold
 * or lapse. Every other move does nothing.
 */
export async function lapseIncentives(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  if (move.from === 'DROPPED' && move.to === 'JOINED') {
    await releaseIncentiveHold(
      tx,
      { submissionId: move.submissionId },
      move.userId,
    );
    return;
  }
  if (move.from !== 'JOINED' || move.to === 'JOINED') return;
  const dropped = move.to === 'DROPPED';
  const open = await tx.incentive.findMany({
    where: {
      status: { in: ['PENDING', 'APPROVED'] },
      joining: { submissionId: move.submissionId },
      ...(dropped && { heldAt: null }),
    },
    select: { id: true, status: true },
  });
  for (const row of open) {
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: row.status },
      data: dropped
        ? {
            // A hold also ends an approval, so it is approved again after the release.
            status: 'PENDING',
            approvedAt: null,
            approvedById: null,
            heldAt: new Date(),
            holdReason: DROP_HOLD_REASON,
          }
        : {
            status: 'LAPSED',
            reason: LEFT_JOINED_REASON,
            heldAt: null,
            holdReason: null,
          },
    });
    if (count === 0) continue;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: row.id,
        kind: dropped ? 'HELD' : 'LAPSED',
        fromStatus: row.status,
        toStatus: dropped ? 'PENDING' : 'LAPSED',
        note: dropped ? DROP_HOLD_REASON : LEFT_JOINED_REASON,
        byId: move.userId,
      },
      select: { id: true },
    });
  }
}

/**
 * Lifts the hold a drop put on the incentives of a joining (T-1748): a replacement joining was linked, or the candidate is
 * back at Joined. The rows are the original ones, so they keep their rule and amount. Only a hold with the drop's reason
 * is lifted. Returns how many were lifted.
 */
export async function releaseIncentiveHold(
  tx: Prisma.TransactionClient,
  where: { joiningId: string } | { submissionId: string },
  userId: string,
): Promise<number> {
  const joining =
    'joiningId' in where
      ? { id: where.joiningId }
      : { submissionId: where.submissionId };
  const held = await tx.incentive.findMany({
    where: {
      joining,
      status: 'PENDING',
      heldAt: { not: null },
      holdReason: DROP_HOLD_REASON,
    },
    select: { id: true },
  });
  let lifted = 0;
  for (const { id } of held) {
    const { count } = await tx.incentive.updateMany({
      where: { id, status: 'PENDING', holdReason: DROP_HOLD_REASON },
      data: { heldAt: null, holdReason: null },
    });
    if (count === 0) continue;
    lifted += 1;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: id,
        kind: 'RELEASED',
        fromStatus: 'PENDING',
        toStatus: 'PENDING',
        note: 'A replacement joined, or the candidate is back at Joined, so the hold is lifted.',
        byId: userId,
      },
      select: { id: true },
    });
  }
  return lifted;
}

/**
 * Lapses the open incentives of the joining that replaced a dropped candidate (T-1747, FLOW-048): the seat's original
 * incentive was restored "under original terms", so the seat earns one. A paid one stays. Returns how many lapsed.
 */
export async function lapseReplacementIncentives(
  tx: Prisma.TransactionClient,
  replacementJoiningId: string,
  userId: string,
): Promise<number> {
  const open = await tx.incentive.findMany({
    where: {
      joiningId: replacementJoiningId,
      status: { in: ['PENDING', 'APPROVED'] },
    },
    select: { id: true, status: true },
  });
  let lapsed = 0;
  for (const row of open) {
    const { count } = await tx.incentive.updateMany({
      where: { id: row.id, status: row.status },
      data: {
        status: 'LAPSED',
        reason: REPLACEMENT_SEAT_REASON,
        heldAt: null,
        holdReason: null,
      },
    });
    if (count === 0) continue;
    lapsed += 1;
    await tx.incentiveEvent.create({
      data: {
        incentiveId: row.id,
        kind: 'LAPSED',
        fromStatus: row.status,
        toStatus: 'LAPSED',
        note: REPLACEMENT_SEAT_REASON,
        byId: userId,
      },
      select: { id: true },
    });
  }
  return lapsed;
}

/**
 * The raise sweep's filter (T-1747): a joining that replaces a dropped one whose own incentive under the same rule is
 * still live (open or paid) earns none, so the seat has one incentive. A joining that replaces a seat whose incentive
 * lapsed or was never raised earns its own.
 */
export function coveredByOriginal(ruleId: string): Prisma.JoiningWhereInput {
  return {
    NOT: {
      replacementFor: {
        is: {
          status: 'FULFILLED',
          originalJoining: {
            incentives: {
              some: {
                ruleId,
                status: { in: ['PENDING', 'APPROVED', 'PAID'] },
              },
            },
          },
        },
      },
    },
  };
}

/**
 * The replacement guard for a term row (T-2317, D-22317): a term row has no rule, so the original's incentive stands
 * whichever rule (or term) raised it. A joining that replaces a dropped one whose own incentive is still live (open or
 * paid) earns no term row; a replacement of a seat whose incentive lapsed or was never raised earns its own.
 */
export function coveredByOriginalTerm(): Prisma.JoiningWhereInput {
  return {
    NOT: {
      replacementFor: {
        is: {
          status: 'FULFILLED',
          originalJoining: {
            incentives: {
              some: { status: { in: ['PENDING', 'APPROVED', 'PAID'] } },
            },
          },
        },
      },
    },
  };
}

/**
 * A joining whose incentive still counts (T-1748): one that is Joined, or a dropped one whose seat a replacement
 * filled (FULFILLED case), whose held incentive was restored under its original terms.
 */
export const COUNTED_JOINING: Prisma.JoiningWhereInput = {
  OR: [JOINED_JOINING, { replacementCases: { some: { status: 'FULFILLED' } } }],
};
