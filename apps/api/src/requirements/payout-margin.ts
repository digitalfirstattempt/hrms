import {
  payoutMarginPaise,
  type CommercialTerms,
  type PayoutTermValues,
  type RequirementSalaryBasis,
} from '@fa/shared';
import {
  expectedAmount,
  FEE_INPUT_LABEL,
  REQUIREMENT_FEE_SELECT,
  requirementFeeInput,
  type JoiningFeeRow,
} from '../invoices/expected-invoice.js';
import { heldFeeReason } from './requirement-commercial.js';

/** The requirement columns the margin reads: the fee override, the salary and the client's fee terms (T-2431, CH-04). */
export const REQUIREMENT_MARGIN_SELECT = {
  ...REQUIREMENT_FEE_SELECT,
  salaryMaxPaise: true,
  salaryBasis: true,
  client: {
    select: {
      id: true,
      feePaise: true,
      serviceType: true,
      sourcingFeePaise: true,
      sourcingFeeBasisPoints: true,
      sourcingFeeCtcBasis: true,
      feeCtcBasis: true,
    },
  },
} as const;

export type MarginRequirement = JoiningFeeRow['submission']['requirement'] & {
  salaryMaxPaise: number | null;
  salaryBasis: RequirementSalaryBasis;
};

/** The client fee for one joining on a requirement, or why there is none to compare with. */
export type RequirementClientFee = {
  clientFeePaise: number | null;
  /** A sentence for the UI when `clientFeePaise` is null; null otherwise. */
  reason: string | null;
};

export type PayoutMarginResult = {
  clientFeePaise: number;
  maxPayoutPaise: number;
  marginPaise: number;
  negativeMargin: boolean;
};

export const NO_FEE_REASON =
  'No fee is agreed with the client or on this job yet, so there is nothing to compare a payout with.';

/**
 * The annual CTC a requirement's salary range stands for (T-2431): the salary maximum, a monthly figure times 12. A
 * monthly take-home is not a CTC, and a job with no maximum has none, so both give null.
 */
export function estimatedAnnualCtcPaise(
  requirement: Pick<MarginRequirement, 'salaryMaxPaise' | 'salaryBasis'>,
): number | null {
  const max = requirement.salaryMaxPaise;
  if (max === null || max <= 0) return null;
  if (requirement.salaryBasis === 'ANNUAL_CTC') return max;
  if (requirement.salaryBasis === 'MONTHLY_CTC') return max * 12;
  return null;
}

/**
 * The client's fee for one joining on the requirement (T-2431, CH-04), through `expectedAmount`, the same fee chain
 * the raise uses (the approved JD's override, else the client's terms in force). A fee that is a share of the CTC
 * is read on the salary maximum, annualised; a flat fee needs no CTC.
 */
export function requirementClientFee(
  requirement: MarginRequirement,
  terms: CommercialTerms | null,
): RequirementClientFee {
  const input = requirementFeeInput(
    requirement,
    terms,
    estimatedAnnualCtcPaise(requirement),
  );
  const { amountPaise, missing } = expectedAmount(input);
  if (amountPaise !== null)
    return { clientFeePaise: amountPaise, reason: null };
  if (missing === null) {
    return {
      clientFeePaise: null,
      reason: heldFeeReason(requirement, false) ?? NO_FEE_REASON,
    };
  }
  const label = FEE_INPUT_LABEL[missing];
  return {
    clientFeePaise: null,
    reason:
      missing === 'OFFERED_CTC'
        ? `The client fee is worked out from the ${label}, which is not known yet. Add a salary maximum in annual or monthly CTC to this job to see the margin.`
        : `The client fee is worked out from the ${label}, which a job does not have until someone joins, so there is no margin to show yet.`,
  };
}

/** One term against the client fee: null when there is no fee to compare with. */
export function payoutMarginOf(
  term: PayoutTermValues,
  clientFeePaise: number | null,
): PayoutMarginResult | null {
  if (clientFeePaise === null) return null;
  const margin = payoutMarginPaise(term, clientFeePaise);
  return margin ? { clientFeePaise, ...margin } : null;
}
