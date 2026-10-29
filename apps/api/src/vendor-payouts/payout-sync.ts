import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Stage } from '@fa/shared';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { fromDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { payoutAmountPaise, payoutDueOn } from './payout-amount.js';

/** Why a payout is cancelled when its candidate is moved out of Joined (kept on the row and in the audit log). */
export const LEFT_JOINED_REASON = 'The candidate was moved out of Joined.';

export const PAYOUT_CHANGED =
  'This vendor payout was just changed by someone else. Refresh and try again.';

/**
 * A joining that counts as a placement: its submission is live, at Joined, and it has a joining row
 * (this is that row's side). TODO(T-432): swap this for the shared `JOINED_JOINING` builder from
 * `src/common/` once T-432 (D-095) is merged, and delete this function; nothing else here changes.
 */
function joinedJoining(): Prisma.JoiningWhereInput {
  return { submission: { AND: [LIVE_SUBMISSION, { stage: 'JOINED' }] } };
}

type StageMove = {
  submissionId: string;
  from: Stage;
  to: Stage;
  /** The person who moved the candidate; the audit row's `byId`. */
  userId: string;
};

/**
 * The vendor payout side of a stage move (T-702, D-100), called by `SubmissionsService.move` in the
 * move's own transaction, after the move itself succeeded. Moving a vendor's candidate to Joined
 * raises its payout; moving it out of Joined cancels the payout that is still due. A refusal throws,
 * so the move rolls back with it. Any other move, and any candidate no vendor sent, does nothing.
 */
export async function syncVendorPayout(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  if (move.to === 'JOINED' && move.from !== 'JOINED') {
    await raisePayout(tx, move);
  } else if (move.from === 'JOINED' && move.to !== 'JOINED') {
    await cancelDuePayout(tx, move);
  }
}

/**
 * Raises the payout of a vendor's candidate who reached Joined with a joining row: copies the
 * vendor's terms and the joining's CTC onto a `vendor_payouts` row, works out the amount and the
 * due day, and writes the CREATED audit row. Nothing is raised when no vendor sent the candidate,
 * the vendor has no terms, or a live payout already exists for the joining (a paid one stays when
 * a candidate is moved back to Joined). A percent payout with no CTC is a 400 naming the candidate.
 */
async function raisePayout(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  const joining = await tx.joining.findFirst({
    where: { AND: [{ submissionId: move.submissionId }, joinedJoining()] },
    select: {
      id: true,
      joiningDate: true,
      annualCtcPaise: true,
      submission: {
        select: {
          candidate: {
            select: {
              name: true,
              vendor: {
                select: {
                  id: true,
                  name: true,
                  payoutKind: true,
                  payoutBasisPoints: true,
                  payoutFlatPaise: true,
                  payoutDays: true,
                },
              },
            },
          },
        },
      },
    },
  });
  const candidate = joining?.submission.candidate;
  const vendor = candidate?.vendor;
  if (!joining || !candidate || !vendor || vendor.payoutKind === null) return;
  const { payoutKind: kind, payoutBasisPoints, payoutFlatPaise } = vendor;
  if (vendor.payoutDays === null) {
    // CHECK vendors_payout_terms keeps the four columns together.
    throw new Error(`Vendor ${vendor.id} has a payout kind and no days.`);
  }
  const live = await tx.vendorPayout.findFirst({
    where: { joiningId: joining.id, status: { not: 'CANCELLED' } },
    select: { id: true },
  });
  if (live) return;
  const amountPaise = payoutAmountPaise(
    { kind, basisPoints: payoutBasisPoints, flatPaise: payoutFlatPaise },
    joining.annualCtcPaise,
  );
  if (amountPaise === null) {
    throw new BadRequestException(
      `Enter ${candidate.name}'s offered CTC on the joining first: ${vendor.name} is paid a percentage of CTC, so the payout cannot be worked out without it.`,
    );
  }
  await tx.vendorPayout.create({
    data: {
      vendorId: vendor.id,
      joiningId: joining.id,
      kind,
      basisPoints: payoutBasisPoints,
      flatPaise: payoutFlatPaise,
      ctcPaise: joining.annualCtcPaise,
      amountPaise,
      dueOn: new Date(
        `${payoutDueOn(fromDbDate(joining.joiningDate), vendor.payoutDays)}T00:00:00.000Z`,
      ),
      events: {
        create: {
          kind: 'CREATED',
          fromStatus: null,
          toStatus: 'DUE',
          byId: move.userId,
        },
      },
    },
    select: { id: true },
  });
}

/**
 * Cancels the payout of this submission's joining that is still `DUE`, with the reason and one
 * CANCELLED audit row. A paid payout stays paid (recovery happens outside the system, D-100). The
 * guarded update (`status DUE`) makes a payout that was paid in the meantime a 409, never a
 * cancelled payout that carries a payment.
 */
async function cancelDuePayout(
  tx: Prisma.TransactionClient,
  move: StageMove,
): Promise<void> {
  const payout = await tx.vendorPayout.findFirst({
    where: { joining: { submissionId: move.submissionId }, status: 'DUE' },
    select: { id: true },
  });
  if (!payout) return;
  const { count } = await tx.vendorPayout.updateMany({
    where: { id: payout.id, status: 'DUE' },
    data: { status: 'CANCELLED', cancelledReason: LEFT_JOINED_REASON },
  });
  if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
  await tx.vendorPayoutEvent.create({
    data: {
      payoutId: payout.id,
      kind: 'CANCELLED',
      fromStatus: 'DUE',
      toStatus: 'CANCELLED',
      note: LEFT_JOINED_REASON,
      byId: move.userId,
    },
  });
}
