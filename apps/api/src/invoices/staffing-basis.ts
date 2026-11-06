import {
  CLIENT_COMMERCIAL_MODELS,
  STAFFING_FEE_BASES,
  type ClientCommercialModel,
  type StaffingFeeBase,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type { StaffingBasisResponse } from './dto/invoice.response.js';

/** The stored `invoices.staffingBasis` is the response shape (T-901, D-349), so it reads back as it was written. */
export type StaffingBasis = StaffingBasisResponse;

const NUMBERS = [
  'headcount',
  'excludedHeadcount',
  'grossPaise',
  'employerContributionsPaise',
  'basePaise',
  'serviceFeePaise',
  'passThroughPaise',
  'adjustmentsPaise',
] as const;

const isModel = (v: unknown): v is ClientCommercialModel =>
  (CLIENT_COMMERCIAL_MODELS as readonly unknown[]).includes(v);
const isBase = (v: unknown): v is StaffingFeeBase =>
  (STAFFING_FEE_BASES as readonly unknown[]).includes(v);
const nullableNumber = (v: unknown): number | null | undefined =>
  v === null ? null : typeof v === 'number' ? v : undefined;

/** The stored JSON with its shape checked; null when it is absent or not the shape we write. */
export function toStaffingBasis(
  value: Prisma.JsonValue | null,
): StaffingBasis | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const { month, model, feeBase, effectiveFrom } = value;
  const ratePaise = nullableNumber(value.ratePaise);
  const rateBasisPoints = nullableNumber(value.rateBasisPoints);
  if (
    typeof month !== 'string' ||
    !isModel(model) ||
    (feeBase !== null && !isBase(feeBase)) ||
    (effectiveFrom !== null && typeof effectiveFrom !== 'string') ||
    ratePaise === undefined ||
    rateBasisPoints === undefined ||
    feeBase === undefined ||
    effectiveFrom === undefined
  ) {
    return null;
  }
  const numbers: Record<string, number> = {};
  for (const key of NUMBERS) {
    const n = value[key];
    if (typeof n !== 'number') return null;
    numbers[key] = n;
  }
  return {
    month,
    model,
    ratePaise,
    rateBasisPoints,
    feeBase,
    effectiveFrom,
    headcount: numbers.headcount ?? 0,
    excludedHeadcount: numbers.excludedHeadcount ?? 0,
    grossPaise: numbers.grossPaise ?? 0,
    employerContributionsPaise: numbers.employerContributionsPaise ?? 0,
    basePaise: numbers.basePaise ?? 0,
    serviceFeePaise: numbers.serviceFeePaise ?? 0,
    passThroughPaise: numbers.passThroughPaise ?? 0,
    adjustmentsPaise: numbers.adjustmentsPaise ?? 0,
  };
}
