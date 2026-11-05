import type { CommercialTerms, FeeMilestone, FeeSlab } from '@fa/shared';
import type {
  ClientCommercialModel,
  Prisma,
  StaffingFeeBase,
} from '../generated/prisma/client.js';

/** The columns of a client or snapshot row that hold the terms. */
export interface TermsRow {
  commercialModel?: ClientCommercialModel;
  model?: ClientCommercialModel;
  feePaise: number | null;
  feeBasisPoints: number | null;
  minFeePaise: number | null;
  feeBase: StaffingFeeBase | null;
  feeRules: Prisma.JsonValue | null;
}

/** The terms of a stored row. `feeRules` was written by `rulesJson`, so its shape is the model's. */
export function termsOf(row: TermsRow): CommercialTerms {
  const model = (row.commercialModel ?? row.model) as ClientCommercialModel;
  const rules = Array.isArray(row.feeRules) ? row.feeRules : [];
  return {
    model,
    feePaise: row.feePaise,
    feeBasisPoints: row.feeBasisPoints,
    minFeePaise: row.minFeePaise,
    feeBase: row.feeBase,
    slabs: model === 'SLAB' ? (rules as unknown as FeeSlab[]) : [],
    milestones:
      model === 'MILESTONE' ? (rules as unknown as FeeMilestone[]) : [],
  };
}

/** The `feeRules` column value for terms: the list the model uses, else null. */
export function rulesJson(
  terms: CommercialTerms,
): Prisma.InputJsonValue | null {
  if (terms.model === 'SLAB') return terms.slabs.map((s) => ({ ...s }));
  if (terms.model === 'MILESTONE')
    return terms.milestones.map((m) => ({ ...m }));
  return null;
}

/**
 * Appends a snapshot of the client's current terms (D-268). The caller holds the client row lock
 * (`lockClient`), so the next version cannot be taken twice.
 */
export async function recordSnapshot(
  tx: Prisma.TransactionClient,
  clientId: string,
  changedById: string,
): Promise<void> {
  const client = await tx.client.findUniqueOrThrow({
    where: { id: clientId },
    select: {
      commercialModel: true,
      feePaise: true,
      feeBasisPoints: true,
      minFeePaise: true,
      feeBase: true,
      feeRules: true,
    },
  });
  const last = await tx.clientCommercialSnapshot.aggregate({
    where: { clientId },
    _max: { version: true },
  });
  await tx.clientCommercialSnapshot.create({
    data: {
      clientId,
      version: (last._max.version ?? 0) + 1,
      model: client.commercialModel,
      feePaise: client.feePaise,
      feeBasisPoints: client.feeBasisPoints,
      minFeePaise: client.minFeePaise,
      feeBase: client.feeBase,
      feeRules: client.feeRules ?? undefined,
      changedById,
    },
  });
}
