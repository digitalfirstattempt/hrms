import type { VendorPayoutKind } from '@fa/shared';
import { fromDbDate } from '../common/date-only.js';
import type { PayoutTerms } from '../vendor-payouts/payout-terms.js';

/** A live (not voided) agreement version, as far as choosing one needs. `effectiveFrom` is the `@db.Date` column. */
export type AgreementVersion = {
  id: string;
  version: number;
  effectiveFrom: Date;
  payoutKind: VendorPayoutKind;
  payoutBasisPoints: number | null;
  payoutFlatPaise: number | null;
  payoutDays: number;
  replacementDays: number | null;
  /** Payout conditions of the version (T-1004, D-970). */
  requireClientPaid: boolean;
  minSeatDays: number | null;
};

/** The vendor's own columns: its standard terms and standard replacement period. */
export type StandardTerms = PayoutTerms & { replacementDays: number | null };

/** The terms that decide one placement's commission, due day and replacement period. */
export type EffectiveTerms = {
  /** The version they come from; null when they are the vendor's standard terms. */
  agreementId: string | null;
  agreementVersion: number | null;
  payoutKind: VendorPayoutKind | null;
  payoutBasisPoints: number | null;
  payoutFlatPaise: number | null;
  payoutDays: number | null;
  replacementDays: number | null;
  /** The vendor's standard terms carry no conditions: the client invoice must be paid, no minimum days in seat. */
  requireClientPaid: boolean;
  minSeatDays: number | null;
};

/**
 * The live version in force on `day` (`YYYY-MM-DD`): the one with the latest `effectiveFrom` on or before it, or
 * `null` when none has started (T-847, D-330). Voided versions are never passed in. The one place a version is
 * chosen: payout raising, the forecast and the payout list all call it.
 */
export function agreementOn<V extends Pick<AgreementVersion, 'effectiveFrom'>>(
  versions: readonly V[],
  day: string,
): V | null {
  let best: V | null = null;
  for (const v of versions) {
    if (fromDbDate(v.effectiveFrom) > day) continue;
    if (best === null || v.effectiveFrom > best.effectiveFrom) best = v;
  }
  return best;
}

/**
 * The terms for a placement joining on `day`: the version in force when there is one, else the vendor's standard
 * terms. A version replaces the whole set, replacement period included (a version with none means none agreed).
 */
export function effectiveTerms(
  standard: StandardTerms,
  versions: readonly AgreementVersion[],
  day: string,
): EffectiveTerms {
  const v = agreementOn(versions, day);
  if (v === null) {
    return {
      ...standard,
      agreementId: null,
      agreementVersion: null,
      requireClientPaid: true,
      minSeatDays: null,
    };
  }
  return {
    agreementId: v.id,
    agreementVersion: v.version,
    payoutKind: v.payoutKind,
    payoutBasisPoints: v.payoutBasisPoints,
    payoutFlatPaise: v.payoutFlatPaise,
    payoutDays: v.payoutDays,
    replacementDays: v.replacementDays,
    requireClientPaid: v.requireClientPaid,
    minSeatDays: v.minSeatDays,
  };
}

/** The Prisma `select` of the live versions of a vendor, for a service that works out terms. */
export const LIVE_AGREEMENTS_SELECT = {
  where: { voidedAt: null },
  select: {
    id: true,
    version: true,
    effectiveFrom: true,
    payoutKind: true,
    payoutBasisPoints: true,
    payoutFlatPaise: true,
    payoutDays: true,
    replacementDays: true,
    requireClientPaid: true,
    minSeatDays: true,
  },
} as const;
