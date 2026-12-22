import {
  commercialTermsError,
  isOwner,
  type FeeSlab,
  type RequirementCommercialStatus,
  type RequirementOverrideState,
  type RequirementSalaryBasis,
  type Role,
} from '@fa/shared';
import { createNotifications } from '../common/create-notifications.js';
import { Prisma } from '../generated/prisma/client.js';
import { jdSlabTerms } from '../invoices/expected-invoice.js';
import { overrideHeldBy, slabsOf } from '../invoices/rate-snapshot.js';

/**
 * A JD's fee override (T-2151, D-2451, Excel FLOW-013): what replaces the client's terms for this JD's joinings once
 * approved. `replacementDays` is not part of it: it has its own request flow (T-1746).
 */
export type FeeOverride = {
  feePaise: number | null;
  feePercentBp: number | null;
  feeCtcBasis: RequirementSalaryBasis | null;
  feeSlabs: FeeSlab[] | null;
  paymentTermsDays: number | null;
};

/** The override columns, for a `select` (the lock read and the trail rows). */
export const FEE_OVERRIDE_SELECT = {
  feePaise: true,
  feePercentBp: true,
  feeCtcBasis: true,
  feeSlabs: true,
  paymentTermsDays: true,
} as const;

/** The override of a stored row (`feeSlabs` was written from a checked list, so its shape is `FeeSlab[]`). */
export function overrideOf(row: {
  feePaise: number | null;
  feePercentBp: number | null;
  feeCtcBasis: RequirementSalaryBasis | null;
  feeSlabs: Prisma.JsonValue | null;
  paymentTermsDays: number | null;
}): FeeOverride {
  return {
    feePaise: row.feePaise,
    feePercentBp: row.feePercentBp,
    feeCtcBasis: row.feeCtcBasis,
    feeSlabs: slabsOf(row.feeSlabs),
    paymentTermsDays: row.paymentTermsDays,
  };
}

/**
 * The same override, slab by slab. The bands are compared field by field: PostgreSQL's `jsonb` keeps its own key order,
 * so a stored list never serializes like the one sent.
 */
export function sameOverride(a: FeeOverride, b: FeeOverride): boolean {
  const as = a.feeSlabs ?? [];
  const bs = b.feeSlabs ?? [];
  return (
    a.feePaise === b.feePaise &&
    a.feePercentBp === b.feePercentBp &&
    a.feeCtcBasis === b.feeCtcBasis &&
    a.paymentTermsDays === b.paymentTermsDays &&
    as.length === bs.length &&
    as.every((s, i) => {
      const t = bs[i];
      return (
        t !== undefined &&
        s.upToCtcPaise === t.upToCtcPaise &&
        s.flatPaise === t.flatPaise &&
        s.basisPoints === t.basisPoints
      );
    })
  );
}

/** True when the JD overrides anything of the client's terms. */
export function hasOverride(o: FeeOverride): boolean {
  return (
    o.feePaise !== null ||
    o.feePercentBp !== null ||
    o.feeCtcBasis !== null ||
    o.paymentTermsDays !== null ||
    (o.feeSlabs !== null && o.feeSlabs.length > 0)
  );
}

/** Where a JD's own fee terms stand for billing (T-2508, D-22508f): `overrideApproved` is the one rule of "in force". */
export function overrideStateOf(
  jd: FeeOverride & { approvalStatus: string; commercialStatus: string },
): RequirementOverrideState {
  if (!hasOverride(jd)) return 'NONE';
  return overrideHeldBy(jd) ?? 'IN_FORCE';
}

/** True when the JD names a fee of its own (an amount, a percent or slabs), whatever its approval. */
export function namesFee(
  jd: Pick<FeeOverride, 'feePaise' | 'feePercentBp'> & { feeSlabs: unknown },
): boolean {
  return (
    jd.feePaise !== null ||
    (jd.feePercentBp !== null && jd.feePercentBp > 0) ||
    (Array.isArray(jd.feeSlabs) && jd.feeSlabs.length > 0)
  );
}

/**
 * Why a placement has no fee although the job names one (T-2508, D-22508f), or null when the job names none. Read it only
 * when neither the job's terms in force nor the client's price the placement. `snapshotted`: the commercial was already
 * copied at Joined, and a later approval does not reprice it (D-2453), so only a fee on the client helps.
 */
export function heldFeeReason(
  jd: Pick<FeeOverride, 'feePaise' | 'feePercentBp'> & {
    approvalStatus: string;
    commercialStatus: string;
    feeSlabs: unknown;
  },
  snapshotted: boolean,
): string | null {
  if (!namesFee(jd)) return null;
  const held = overrideHeldBy(jd);
  const joined =
    'It was not approved when the candidate joined, so set a fee on the client.';
  switch (held) {
    case 'PENDING':
      return snapshotted
        ? `Fee is waiting for approval. ${joined}`
        : 'Fee is waiting for approval.';
    case 'REJECTED':
      return snapshotted
        ? 'The job fee was rejected. Set a fee on the client.'
        : 'The job fee was rejected. Set a new one on the requirement, or a fee on the client.';
    case 'JOB_NOT_APPROVED':
      return snapshotted
        ? 'The job was not approved when the candidate joined, so set a fee on the client.'
        : 'The job is not approved yet, so its fee does not apply.';
    case null:
      return snapshotted
        ? 'The job fee was approved after the candidate joined. Set a fee on the client.'
        : null;
  }
}

/**
 * The slabs a body sends, as stored: a plain copy of each band, an empty list as null, left out as undefined (no
 * change).
 */
export function cleanSlabs(
  slabs: readonly FeeSlab[] | null | undefined,
): FeeSlab[] | null | undefined {
  if (slabs === undefined) return undefined;
  if (slabs === null || slabs.length === 0) return null;
  return slabs.map((s) => ({
    upToCtcPaise: s.upToCtcPaise ?? null,
    flatPaise: s.flatPaise ?? null,
    basisPoints: s.basisPoints ?? null,
  }));
}

/** Why the slabs cannot price a fee, checked like a client's SLAB terms (`commercialTermsError`), or null. */
export function slabsError(slabs: FeeSlab[] | null | undefined): string | null {
  if (!slabs) return null;
  return commercialTermsError(jdSlabTerms(slabs));
}

/** The JSON column value of a slab list. */
export function slabsJson(
  slabs: FeeSlab[] | null,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return slabs ? (slabs as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
}

/**
 * Where an override stands after a person sets it (D-2451): the Owner's is approved at once, and so is no override at
 * all (the client's terms apply); anyone else's waits for a decision.
 */
export function statusAfterEdit(
  role: Role,
  after: FeeOverride,
): RequirementCommercialStatus {
  return isOwner(role) || !hasOverride(after) ? 'APPROVED' : 'PENDING';
}

/** One trail row of the override (D-2456), with the override as it stands at the step. */
export async function recordOverrideStep(
  tx: Prisma.TransactionClient,
  step: {
    requirementId: string;
    from: RequirementCommercialStatus | null;
    to: RequirementCommercialStatus;
    note: string | null;
    override: FeeOverride;
    changedById: string;
  },
): Promise<void> {
  const { override } = step;
  await tx.requirementCommercialChange.create({
    data: {
      requirementId: step.requirementId,
      fromStatus: step.from,
      toStatus: step.to,
      note: step.note,
      feePaise: override.feePaise,
      feePercentBp: override.feePercentBp,
      feeCtcBasis: override.feeCtcBasis,
      feeSlabs: slabsJson(override.feeSlabs),
      paymentTermsDays: override.paymentTermsDays,
      changedById: step.changedById,
    },
  });
}

/**
 * Tells the agency's Owners and the client's Manager (never the proposer) that a JD's fee override waits for them
 * (D-2451), in the proposal's transaction. Reuses the requirement approval notice kind.
 */
export async function askOverrideApproval(
  tx: Prisma.TransactionClient,
  caller: { id: string; name: string; agencyId: string },
  requirementId: string,
): Promise<void> {
  const row = await tx.requirement.findUniqueOrThrow({
    where: { id: requirementId },
    select: {
      title: true,
      client: { select: { name: true, managerId: true } },
    },
  });
  // Key-share locked like the requirement approval's notice, so a person deleted meanwhile cannot fail the write.
  const people = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "users"
    WHERE "agencyId" = ${caller.agencyId} AND "archivedAt" IS NULL
      AND ("role" = 'BOSS' OR "id" = ${row.client.managerId})
    FOR KEY SHARE`;
  await createNotifications(
    tx,
    people
      .filter((p) => p.id !== caller.id)
      .map((p) => ({
        userId: p.id,
        kind: 'REQUIREMENT_APPROVAL_ASKED' as const,
        message: `${caller.name} asked you to approve the fee terms of ${row.title} (${row.client.name}).`,
      })),
  );
}
