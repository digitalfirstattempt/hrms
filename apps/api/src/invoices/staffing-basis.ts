import {
  CLIENT_COMMERCIAL_MODELS,
  MINIMUM_EXCEPTION_KINDS,
  type MinimumExceptionKind,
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
const isExceptionKind = (v: unknown): v is MinimumExceptionKind =>
  (MINIMUM_EXCEPTION_KINDS as readonly unknown[]).includes(v);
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
  // Absent on an invoice raised before T-906, which reads as none.
  const extras = {
    cost: typeof value.extrasCostPaise === 'number' ? value.extrasCostPaise : 0,
    markup:
      typeof value.extrasMarkupPaise === 'number' ? value.extrasMarkupPaise : 0,
  };
  const minimum = toMinimumBasis(value.minimum);
  if (minimum === undefined) return null;
  const rateParts = toRateParts(value.rateParts);
  const siteRates = toSiteRates(value.siteRates);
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
    extrasCostPaise: extras.cost,
    extrasMarkupPaise: extras.markup,
    quarterTrueUpPaise:
      typeof value.quarterTrueUpPaise === 'number'
        ? value.quarterTrueUpPaise
        : 0,
    ...(rateParts ? { rateParts } : {}),
    ...(siteRates ? { siteRates } : {}),
    minimum,
  };
}

/** The revisions that priced a split month (T-1017); absent on a month that was not split. */
function toRateParts(value: Prisma.JsonValue | undefined) {
  if (!Array.isArray(value)) return undefined;
  const out: { from: string; days: number; revisionId: string | null }[] = [];
  for (const p of value) {
    if (typeof p !== 'object' || p === null || Array.isArray(p))
      return undefined;
    const { from, days, revisionId } = p;
    if (
      typeof from !== 'string' ||
      typeof days !== 'number' ||
      (revisionId !== null && typeof revisionId !== 'string')
    ) {
      return undefined;
    }
    out.push({ from, days, revisionId });
  }
  return out;
}

/** The sites billed at their own rate (T-2074); absent on an invoice with none or raised before it. */
function toSiteRates(value: Prisma.JsonValue | undefined) {
  if (!Array.isArray(value)) return undefined;
  const out: {
    site: string;
    ratePaise: number | null;
    rateBasisPoints: number | null;
  }[] = [];
  for (const r of value) {
    if (typeof r !== 'object' || r === null || Array.isArray(r))
      return undefined;
    const ratePaise = nullableNumber(r.ratePaise);
    const rateBasisPoints = nullableNumber(r.rateBasisPoints);
    if (
      typeof r.site !== 'string' ||
      ratePaise === undefined ||
      rateBasisPoints === undefined
    ) {
      return undefined;
    }
    out.push({ site: r.site, ratePaise, rateBasisPoints });
  }
  return out;
}

/** The minimum block (T-896, D-374); absent on an invoice raised before it, which reads as none. undefined = malformed. */
function toMinimumBasis(
  value: Prisma.JsonValue | undefined,
): StaffingBasis['minimum'] | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { minMonthlyPaise, minHeadcount, exception } = value;
  const a = nullableNumber(minMonthlyPaise);
  const b = nullableNumber(minHeadcount);
  const c = value.commitmentPaise;
  const d = value.topUpPaise;
  const e = value.commitmentHeads;
  if (
    a === undefined ||
    b === undefined ||
    typeof c !== 'number' ||
    typeof d !== 'number' ||
    typeof e !== 'number' ||
    (exception !== null && !isExceptionKind(exception))
  ) {
    return undefined;
  }
  return {
    minMonthlyPaise: a,
    minHeadcount: b,
    commitmentHeads: e,
    commitmentPaise: c,
    topUpPaise: d,
    // Absent on an invoice raised before T-1907, which netted no retainer.
    retainerPaise:
      typeof value.retainerPaise === 'number' ? value.retainerPaise : 0,
    exception,
  };
}
