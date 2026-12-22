import type { CommercialTerms, FeeMilestone, FeeSlab } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type {
  ClientCommercialModel,
  StaffingFeeBase,
} from '../generated/prisma/client.js';
import type { SetClientCommercialDto } from './dto/set-client-commercial.dto.js';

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

/** Only the fields the model reads are kept, so a stale slab list cannot ride along on a FLAT fee. */
export function normaliseTerms(dto: SetClientCommercialDto): CommercialTerms {
  const { model } = dto;
  const flat =
    model === 'FLAT' ||
    model === 'MILESTONE' ||
    model === 'PER_HEAD' ||
    model === 'RETAINER';
  const rate =
    model === 'PERCENT_OF_CTC' || model === 'MARKUP' || model === 'COST_PLUS';
  const staffingBase = model === 'MARKUP' || model === 'COST_PLUS';
  return {
    model,
    feePaise: flat ? (dto.feePaise ?? null) : null,
    feeBasisPoints: rate ? (dto.feeBasisPoints ?? null) : null,
    minFeePaise: dto.minFeePaise ?? null,
    feeBase: staffingBase ? (dto.feeBase ?? null) : null,
    slabs: model === 'SLAB' ? (dto.slabs ?? []) : [],
    milestones: model === 'MILESTONE' ? (dto.milestones ?? []) : [],
  };
}

/**
 * JSON text with every object's keys sorted. Postgres JSONB returns keys in its own order (shorter names first), so a
 * slab read back from `feeRules` has other key order than the one the DTO built; plain `JSON.stringify` would call
 * unchanged terms different and write a revision and snapshot for nothing.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function sameTerms(a: CommercialTerms, b: CommercialTerms): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/** Makes `terms` the client's live terms and appends the snapshot (D-268). The caller holds the client lock. */
export async function applyTerms(
  tx: Prisma.TransactionClient,
  clientId: string,
  terms: CommercialTerms,
  changedById: string,
): Promise<void> {
  await tx.client.update({
    where: { id: clientId },
    data: {
      commercialModel: terms.model,
      feePaise: terms.feePaise,
      feeBasisPoints: terms.feeBasisPoints,
      minFeePaise: terms.minFeePaise,
      feeBase: terms.feeBase,
      feeRules: rulesJson(terms) ?? Prisma.DbNull,
    },
  });
  await recordSnapshot(tx, clientId, changedById);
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
