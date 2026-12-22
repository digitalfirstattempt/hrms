import type {
  FeeSlab,
  RequirementOverrideState,
  RequirementSalaryBasis,
  Stage,
} from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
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

/** The rest of the approved JD fee override copied at Joined (T-2151, D-2453): slabs and payment terms. */
export type OverrideSnapshot = {
  rateSnapshotAt: Date | null;
  rateFeeSlabs: Prisma.JsonValue | null;
  ratePaymentTermsDays: number | null;
};

/** A JD's fee override columns beyond the flat fee and percent (T-2151, D-2451), as the pricing reads them. */
export type JdOverride = {
  approvalStatus: string;
  commercialStatus: string;
  feeCtcBasis: RequirementSalaryBasis | null;
  feeSlabs: Prisma.JsonValue | null;
  paymentTermsDays: number | null;
};

/**
 * True when a JD's fee override may price a joining (D-2451): the JD is released (`approvalStatus`, D-1800) and its
 * override is approved (`commercialStatus`, T-2151).
 */
export function overrideApproved(jd: {
  approvalStatus: string;
  commercialStatus: string;
}): boolean {
  return jd.approvalStatus === 'APPROVED' && jd.commercialStatus === 'APPROVED';
}

/**
 * Why a JD's fee terms are not in force (T-2508, D-22508f), or null when `overrideApproved`. It says nothing about
 * whether the JD has terms of its own (`overrideStateOf` in `requirements/requirement-commercial.ts` does).
 */
export function overrideHeldBy(jd: {
  approvalStatus: string;
  commercialStatus: string;
}): Exclude<RequirementOverrideState, 'NONE' | 'IN_FORCE'> | null {
  if (overrideApproved(jd)) return null;
  if (jd.commercialStatus === 'PENDING') return 'PENDING';
  if (jd.commercialStatus === 'REJECTED') return 'REJECTED';
  return 'JOB_NOT_APPROVED';
}

/** The fee basis a JD names, in the client's terms (`clients.feeCtcBasis`, null = annual CTC). */
export function feeCtcBasisOf(basis: RequirementSalaryBasis): FeeCtcBasis {
  switch (basis) {
    case 'ANNUAL_CTC':
      return null;
    case 'MONTHLY_CTC':
      return 'MONTHLY_CTC';
    case 'MONTHLY_TAKE_HOME':
      return 'TAKE_HOME';
  }
}

/** A stored slab list (written only from a checked `FeeSlabDto[]`, D-2451); null or empty = no slabs. */
export function slabsOf(value: Prisma.JsonValue | null): FeeSlab[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  return value as unknown as FeeSlab[];
}

/**
 * The fee basis a percentage of this joining is taken of while no snapshot was taken (D-2451): the approved JD's own
 * basis when it names one, else the client's.
 */
export function liveFeeCtcBasis(
  jd: JdOverride,
  clientBasis: FeeCtcBasis,
): FeeCtcBasis {
  return overrideApproved(jd) && jd.feeCtcBasis !== null
    ? feeCtcBasisOf(jd.feeCtcBasis)
    : clientBasis;
}

/**
 * What a percentage is taken of for a joining (T-2111, D-2380): the fee basis and the take-home copied at Joined when
 * the snapshot was taken, else the live basis (`liveFeeCtcBasis`) and joining take-home. A take-home not entered by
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

/**
 * What the expected invoice reads: the snapshot when one was taken, else the live approved JD. `jdApproved` is the JD's
 * release (D-1800); the live fee and percent are also null while the JD's fee override is not approved (T-2151,
 * D-2451) when the caller passes `commercialStatus` (the pricing does; the replacement readers need only the days).
 */
export function commercialFor(
  snapshot: RateSnapshot,
  live: {
    approvalStatus: string;
    commercialStatus?: string;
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
  const feeUsable =
    live.commercialStatus === undefined || live.commercialStatus === 'APPROVED';
  return {
    jdFeePaise: feeUsable ? live.feePaise : null,
    feePercentBp: feeUsable ? live.feePercentBp : null,
    replacementDays: live.replacementDays,
    jdApproved: live.approvalStatus === 'APPROVED',
  };
}

/**
 * The JD's salary slabs and payment terms a joining is priced and dated on (T-2151, D-2453): the copy taken at Joined,
 * else the live JD's while its override is approved; null for none (the client's terms apply).
 */
export function overrideFor(
  snapshot: OverrideSnapshot,
  live: JdOverride,
): { jdSlabs: FeeSlab[] | null; paymentTermsDays: number | null } {
  if (snapshot.rateSnapshotAt) {
    return {
      jdSlabs: slabsOf(snapshot.rateFeeSlabs),
      paymentTermsDays: snapshot.ratePaymentTermsDays,
    };
  }
  if (!overrideApproved(live)) return { jdSlabs: null, paymentTermsDays: null };
  return {
    jdSlabs: slabsOf(live.feeSlabs),
    paymentTermsDays: live.paymentTermsDays,
  };
}

/**
 * Copies the JD's approved commercial onto the joining on a move to Joined, in the move's transaction. An unreleased JD
 * copies nothing (null values), so the client fee applies as before; a released JD whose fee override is not approved
 * (T-2151, D-2453) copies its replacement days only. The fee basis (the JD's approved basis, else the client's) and the
 * joining's offered monthly take-home are copied whatever the JD (T-2111, D-2380).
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
              commercialStatus: true,
              feePaise: true,
              feePercentBp: true,
              replacementDays: true,
              feeCtcBasis: true,
              feeSlabs: true,
              paymentTermsDays: true,
              client: { select: { feeCtcBasis: true } },
            },
          },
        },
      },
    },
  });
  if (!joining) return;
  const jd = joining.submission.requirement;
  const released = jd.approvalStatus === 'APPROVED';
  const priced = overrideApproved(jd);
  const slabs = priced ? slabsOf(jd.feeSlabs) : null;
  await tx.joining.update({
    where: { id: joining.id },
    data: {
      rateSnapshotAt: now,
      rateFeePaise: priced ? jd.feePaise : null,
      rateFeePercentBp: priced ? jd.feePercentBp : null,
      rateReplacementDays: released ? jd.replacementDays : null,
      rateFeeCtcBasis: liveFeeCtcBasis(jd, jd.client.feeCtcBasis),
      rateMonthlyTakeHomePaise: joining.monthlyTakeHomePaise,
      rateFeeSlabs: slabs
        ? (slabs as unknown as Prisma.InputJsonValue)
        : Prisma.DbNull,
      ratePaymentTermsDays: priced ? jd.paymentTermsDays : null,
    },
  });
}
