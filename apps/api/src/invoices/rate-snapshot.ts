import type { Stage } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type { FeeCtcBasis } from './expected-invoice.js';

/** The commercial a joining is billed on, as copied at Joined (T-1798, NEW-081). */
export type RateSnapshot = {
  rateSnapshotAt: Date | null;
  rateFeePaise: number | null;
  rateFeePercentBp: number | null;
  rateReplacementDays: number | null;
};

/** The fee base copied at Joined (T-2111, D-2380). */
export type FeeBaseSnapshot = {
  rateSnapshotAt: Date | null;
  rateFeeCtcBasis: FeeCtcBasis;
  rateMonthlyTakeHomePaise: number | null;
};

/**
 * What a percentage is taken of for a joining (T-2111, D-2380): the client's fee basis and the take-home copied at
 * Joined when the snapshot was taken, else the live client basis and joining take-home. A take-home not entered by
 * Joined is read live, so entering it later still prices the joining.
 */
export function feeBaseFor(
  snapshot: FeeBaseSnapshot,
  live: { feeCtcBasis: FeeCtcBasis; monthlyTakeHomePaise: number | null },
): { feeCtcBasis: FeeCtcBasis; monthlyTakeHomePaise: number | null } {
  if (!snapshot.rateSnapshotAt) return live;
  return {
    feeCtcBasis: snapshot.rateFeeCtcBasis,
    monthlyTakeHomePaise:
      snapshot.rateMonthlyTakeHomePaise ?? live.monthlyTakeHomePaise,
  };
}

/** What the expected invoice reads: the snapshot when one was taken, else the live approved JD. */
export function commercialFor(
  snapshot: RateSnapshot,
  live: {
    approvalStatus: string;
    feePaise: number | null;
    feePercentBp: number | null;
    replacementDays: number | null;
  },
): {
  jdFeePaise: number | null;
  feePercentBp: number | null;
  replacementDays: number | null;
  jdApproved: boolean;
} {
  if (snapshot.rateSnapshotAt) {
    // The snapshot holds only values of an approved JD, so it counts as approved.
    return {
      jdFeePaise: snapshot.rateFeePaise,
      feePercentBp: snapshot.rateFeePercentBp,
      replacementDays: snapshot.rateReplacementDays,
      jdApproved: true,
    };
  }
  return {
    jdFeePaise: live.feePaise,
    feePercentBp: live.feePercentBp,
    replacementDays: live.replacementDays,
    jdApproved: live.approvalStatus === 'APPROVED',
  };
}

/**
 * Copies the JD's approved fee, percent and replacement days onto the joining on a move to Joined, in the
 * move's transaction. An unapproved JD copies nothing (null values), so the client fee applies as before. The client's
 * fee basis and the joining's offered monthly take-home are copied whatever the JD (T-2111, D-2380).
 * Called by `changeStage` only; a later JD edit never touches the copy, and a new move to Joined takes a fresh one.
 */
export async function snapshotRate(
  tx: Prisma.TransactionClient,
  change: { submissionId: string; from: Stage; to: Stage },
  now: Date = new Date(),
): Promise<void> {
  if (change.to !== 'JOINED' || change.from === 'JOINED') return;
  const joining = await tx.joining.findUnique({
    where: { submissionId: change.submissionId },
    select: {
      id: true,
      monthlyTakeHomePaise: true,
      submission: {
        select: {
          requirement: {
            select: {
              approvalStatus: true,
              feePaise: true,
              feePercentBp: true,
              replacementDays: true,
              client: { select: { feeCtcBasis: true } },
            },
          },
        },
      },
    },
  });
  if (!joining) return;
  const jd = joining.submission.requirement;
  const approved = jd.approvalStatus === 'APPROVED';
  await tx.joining.update({
    where: { id: joining.id },
    data: {
      rateSnapshotAt: now,
      rateFeePaise: approved ? jd.feePaise : null,
      rateFeePercentBp: approved ? jd.feePercentBp : null,
      rateReplacementDays: approved ? jd.replacementDays : null,
      rateFeeCtcBasis: jd.client.feeCtcBasis,
      rateMonthlyTakeHomePaise: joining.monthlyTakeHomePaise,
    },
  });
}
