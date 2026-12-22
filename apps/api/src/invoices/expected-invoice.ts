import {
  monthlyCtcPaise,
  quoteFee,
  type ClientSourcingFeeBasis,
  type CommercialTerms,
  type FeeSlab,
  type PaymentTermsSource,
} from '@fa/shared';
import { addDays, daysBetween } from '../common/date-only.js';
import {
  replacementPeriodEnd,
  replacementPeriodOver,
  replacementPeriodOverFrom,
} from '../common/replacement-period.js';
import {
  commercialFor,
  feeBaseFor,
  liveFeeCtcBasis,
  overrideFor,
  type FeeBaseSnapshot,
  type JdOverride,
  type OverrideSnapshot,
  type RateSnapshot,
} from './rate-snapshot.js';

export type ExpectedInvoice = {
  amountPaise: number | null;
  basis: FeeBasis | null;
  /** The joining value the fee is a share of when it is not entered yet, so there is no amount (T-1797, D-2230). */
  missing: FeeInput | null;
  invoiceOn: string;
  dueOn: string;
  daysToDue: number;
  replacementEndsOn: string | null;
  replacementOpen: boolean;
  /**
   * The day the invoice-due reminder is raised (T-2310, D-22310): the due day, or the day after the replacement period
   * ends when that is later. Manual raising is never held.
   */
  reminderOn: string;
  /** True while the replacement period delays the reminder past its due day and it is not raised yet. */
  reminderHeld: boolean;
};

/**
 * Where a joining's fee comes from (T-1797, D-2230): the approved JD's percent, the JD's flat fee, the client's sourcing
 * fee (D-2132), or the client's commercial terms: a percent (`CLIENT_PERCENT`), a CTC slab (`CLIENT_SLAB`), the total of
 * the milestone instalments (`CLIENT_MILESTONE`) or the flat fee (`CLIENT`).
 */
export const FEE_BASES = [
  'JD_PERCENT',
  'JD_SLAB',
  'JD_FLAT',
  'SOURCING',
  'CLIENT_PERCENT',
  'CLIENT_SLAB',
  'CLIENT_MILESTONE',
  'CLIENT',
] as const;
export type FeeBasis = (typeof FEE_BASES)[number];

/** A value on the joining that a fee is worked out from (T-1797, D-2230). */
export const FEE_INPUTS = ['OFFERED_CTC', 'MONTHLY_TAKE_HOME'] as const;
export type FeeInput = (typeof FEE_INPUTS)[number];

/** How the missing value is named in a sentence. */
export const FEE_INPUT_LABEL: Record<FeeInput, string> = {
  OFFERED_CTC: 'offered CTC',
  MONTHLY_TAKE_HOME: 'offered monthly take-home',
};

/** What a JD or client percentage is taken of (`clients.feeCtcBasis`); null = the annual CTC. */
export type FeeCtcBasis = 'MONTHLY_CTC' | 'TAKE_HOME' | null;

/**
 * A client's sourcing fee terms: flat in paise or a share in basis points, and (T-2312) the client's own sourcing
 * basis. A null or left-out `ctcBasis` follows the fee basis of the input, so a client with none prices as before.
 */
export type SourcingFee = {
  paise: number | null;
  basisPoints: number | null;
  ctcBasis?: ClientSourcingFeeBasis | null;
};

/** The fee inputs of an expected invoice (the date inputs are not needed to price it). */
export type ExpectedFeeInput = {
  jdFeePaise: number | null;
  clientFeePaise: number | null;
  jdApproved: boolean;
  feePercentBp: number | null;
  /** The approved JD's salary slabs on the annual CTC (T-2151, D-2451); left out or null = none. */
  jdSlabs?: FeeSlab[] | null;
  annualCtcPaise: number | null;
  /**
   * The client's one-time sourcing fee when it bills joinings by it (a Payroll Staffing client, T-2053, D-2132), else
   * absent: flat in paise or a share of the client's fee basis in basis points (at most one set, T-2306). It takes the place of the
   * client's fee.
   */
  sourcing?: SourcingFee | null;
  /**
   * The client's commercial terms in force (T-1797, D-2230). A PERCENT_OF_CTC, SLAB or MILESTONE model prices the
   * joining with `quoteFee`; any other model, or none, charges `clientFeePaise` as before.
   */
  clientTerms?: CommercialTerms | null;
  /** What a JD or client percentage is taken of (D-2230); left out or null = the annual CTC. */
  feeCtcBasis?: FeeCtcBasis;
  /** The offered monthly take-home on the joining, integer paise; null until entered. */
  monthlyTakeHomePaise?: number | null;
};

/**
 * The client's sourcing fee when it bills a joining by it (T-2053, D-2132): a Payroll Staffing client's placements are
 * charged the one-time sourcing fee, not its monthly service fee. Null for any other client.
 */
export function clientSourcing(client: {
  serviceType: string;
  sourcingFeePaise: number | null;
  sourcingFeeBasisPoints: number | null;
  sourcingFeeCtcBasis?: ClientSourcingFeeBasis | null;
}): ExpectedFeeInput['sourcing'] {
  if (client.serviceType !== 'PAYROLL_STAFFING') return null;
  return {
    paise: client.sourcingFeePaise,
    basisPoints: client.sourcingFeeBasisPoints,
    ctcBasis: client.sourcingFeeCtcBasis ?? null,
  };
}

/**
 * The amount a JD or client percentage is taken of (D-2230): the annual CTC, the monthly CTC (the annual CTC over 12,
 * to the nearest paisa) or the monthly take-home. `missing` names the joining value that is not entered yet.
 */
export function percentBase(
  input: Pick<
    ExpectedFeeInput,
    'annualCtcPaise' | 'feeCtcBasis' | 'monthlyTakeHomePaise'
  >,
): { paise: number; missing: null } | { paise: null; missing: FeeInput } {
  if (input.feeCtcBasis === 'TAKE_HOME') {
    const takeHome = input.monthlyTakeHomePaise ?? null;
    return takeHome !== null && takeHome > 0
      ? { paise: takeHome, missing: null }
      : { paise: null, missing: 'MONTHLY_TAKE_HOME' };
  }
  const ctc = input.annualCtcPaise;
  if (ctc === null || ctc <= 0) return { paise: null, missing: 'OFFERED_CTC' };
  return {
    paise: input.feeCtcBasis === 'MONTHLY_CTC' ? monthlyCtcPaise(ctc) : ctc,
    missing: null,
  };
}

/** The basis the percent sourcing fee is taken of: its own when set, else the fee basis (null = annual CTC). */
function sourcingBasisOf(
  own: ClientSourcingFeeBasis | null | undefined,
  feeBasis: FeeCtcBasis,
): FeeCtcBasis {
  if (own === undefined || own === null) return feeBasis;
  return own === 'ANNUAL_CTC' ? null : own;
}

/**
 * The sourcing fee of a joining (T-2306, T-2312): the flat amount, or the share of the client's sourcing basis (annual CTC,
 * monthly CTC or monthly take-home, `percentBase`); with no sourcing basis, the fee basis of the input. Changing either
 * basis never moves the other fee. A percent with no basis value yet has no amount, and `missing` names
 * the value. Always whole paise.
 */
export function sourcingAmount(
  sourcing: SourcingFee,
  input: Pick<
    ExpectedFeeInput,
    'annualCtcPaise' | 'feeCtcBasis' | 'monthlyTakeHomePaise'
  >,
):
  { paise: number; missing: null } | { paise: null; missing: FeeInput | null } {
  if (sourcing.paise !== null) return { paise: sourcing.paise, missing: null };
  if (sourcing.basisPoints === null) return { paise: null, missing: null };
  const base = percentBase({
    ...input,
    feeCtcBasis: sourcingBasisOf(sourcing.ctcBasis, input.feeCtcBasis ?? null),
  });
  if (base.paise === null) return base;
  return {
    paise: Math.round((base.paise * sourcing.basisPoints) / 10000),
    missing: null,
  };
}

type FeeAmount = {
  amountPaise: number | null;
  basis: FeeBasis | null;
  missing: FeeInput | null;
};

/**
 * The client's flat fee when a percentage or slab cannot be worked out for lack of a joining value (D-2230): a client
 * that has a flat `feePaise` was billed it before its terms priced joinings, so it still is; null when it has none.
 */
function flatFallback(input: ExpectedFeeInput): FeeAmount | null {
  return input.clientFeePaise === null
    ? null
    : { amountPaise: input.clientFeePaise, basis: 'CLIENT', missing: null };
}

/** The client's commercial terms as a fee, or null when they are a model the flat client fee stands for. */
function clientTermsAmount(input: ExpectedFeeInput): FeeAmount | null {
  const terms = input.clientTerms;
  if (!terms) return null;
  if (terms.model === 'PERCENT_OF_CTC') {
    const base = percentBase(input);
    if (base.paise === null) {
      return (
        flatFallback(input) ?? {
          amountPaise: null,
          basis: 'CLIENT_PERCENT',
          missing: base.missing,
        }
      );
    }
    return {
      amountPaise: quoteFee(terms, base.paise)?.feePaise ?? null,
      basis: 'CLIENT_PERCENT',
      missing: null,
    };
  }
  if (terms.model === 'SLAB') {
    // The bands are set on the annual CTC, so the band and a band's percentage read it whatever the fee basis.
    const ctc = input.annualCtcPaise;
    if (ctc === null || ctc <= 0) {
      return (
        flatFallback(input) ?? {
          amountPaise: null,
          basis: 'CLIENT_SLAB',
          missing: 'OFFERED_CTC',
        }
      );
    }
    return {
      amountPaise: quoteFee(terms, ctc)?.feePaise ?? null,
      basis: 'CLIENT_SLAB',
      missing: null,
    };
  }
  if (terms.model === 'MILESTONE') {
    // The whole fee is billed once; the instalments are not split across invoices (D-2230).
    return {
      amountPaise: input.clientFeePaise,
      basis: input.clientFeePaise === null ? null : 'CLIENT_MILESTONE',
      missing: null,
    };
  }
  return null;
}

/** A JD's salary slabs as SLAB terms, so `quoteFee` prices them like a client's (T-2151, D-2451). */
export function jdSlabTerms(slabs: FeeSlab[]): CommercialTerms {
  return {
    model: 'SLAB',
    feePaise: null,
    feeBasisPoints: null,
    minFeePaise: null,
    feeBase: null,
    slabs,
    milestones: [],
  };
}

/**
 * The amount before GST, where it came from and, when there is none for lack of a joining value, which one (T-1797,
 * D-2230). The approved JD's percent of the fee base, else the approved JD's salary slab on the annual CTC (T-2151,
 * D-2451), else the client's sourcing fee when it bills joinings by it
 * (D-2132), else the JD's own flat fee, else the client's commercial terms (percent of the fee base, CTC slab or the
 * milestone total), else the client's flat fee. One rule for the billing-due list and the raise (T-1796). An unapproved
 * JD has no commercial yet, so its fee and percent are ignored (NEW-081). A JD percent without its base falls back to
 * the rest as before; when nothing else prices the joining, `missing` still names the base.
 */
export function expectedAmount(input: ExpectedFeeInput): FeeAmount {
  const feePercentBp = input.jdApproved ? input.feePercentBp : null;
  const jdFeePaise = input.jdApproved ? input.jdFeePaise : null;
  let missing: FeeInput | null = null;
  if (feePercentBp !== null && feePercentBp > 0) {
    const base = percentBase(input);
    if (base.paise !== null) {
      return {
        amountPaise: Math.round((base.paise * feePercentBp) / 10000),
        basis: 'JD_PERCENT',
        missing: null,
      };
    }
    missing = base.missing;
  }
  const jdSlabs = input.jdApproved ? (input.jdSlabs ?? null) : null;
  if (jdSlabs !== null && jdSlabs.length > 0) {
    // Like the client's slabs, the bands and a band's percentage read the annual CTC whatever the fee basis (D-2451).
    const ctc = input.annualCtcPaise;
    if (ctc !== null && ctc > 0) {
      const fee = quoteFee(jdSlabTerms(jdSlabs), ctc)?.feePaise ?? null;
      if (fee !== null) {
        return { amountPaise: fee, basis: 'JD_SLAB', missing: null };
      }
    } else {
      missing ??= 'OFFERED_CTC';
    }
  }
  const { sourcing } = input;
  if (
    jdFeePaise === null &&
    sourcing &&
    (sourcing.paise !== null || sourcing.basisPoints !== null)
  ) {
    const fee = sourcingAmount(sourcing, input);
    return { amountPaise: fee.paise, basis: 'SOURCING', missing: fee.missing };
  }
  if (jdFeePaise !== null) {
    return { amountPaise: jdFeePaise, basis: 'JD_FLAT', missing: null };
  }
  const fromTerms = clientTermsAmount(input);
  if (fromTerms) {
    return fromTerms.amountPaise === null && fromTerms.missing === null
      ? { ...fromTerms, missing }
      : fromTerms;
  }
  const flat = input.clientFeePaise;
  return {
    amountPaise: flat,
    basis: flat === null ? null : 'CLIENT',
    missing: flat === null ? missing : null,
  };
}

/** The joining columns a fee is worked out from (T-1797); the raise and the reminder both select them. */
export const JOINING_FEE_SELECT = {
  annualCtcPaise: true,
  monthlyTakeHomePaise: true,
  rateSnapshotAt: true,
  rateFeePaise: true,
  rateFeePercentBp: true,
  rateReplacementDays: true,
  rateFeeCtcBasis: true,
  rateMonthlyTakeHomePaise: true,
  rateFeeSlabs: true,
  ratePaymentTermsDays: true,
} as const;

/** The requirement columns `joiningFeeInput` reads besides its client (T-2151: the fee override and its approval). */
export const REQUIREMENT_FEE_SELECT = {
  approvalStatus: true,
  commercialStatus: true,
  feePaise: true,
  feePercentBp: true,
  replacementDays: true,
  feeCtcBasis: true,
  feeSlabs: true,
  paymentTermsDays: true,
} as const;

/** A joining with its JD and client, as `joiningFeeInput` reads it (the raise's and the reminder's selects). */
export type JoiningFeeRow = RateSnapshot &
  FeeBaseSnapshot &
  OverrideSnapshot & {
    annualCtcPaise: number | null;
    monthlyTakeHomePaise: number | null;
    submission: {
      requirement: JdOverride & {
        feePaise: number | null;
        feePercentBp: number | null;
        replacementDays: number | null;
        client: {
          feePaise: number | null;
          serviceType: string;
          sourcingFeePaise: number | null;
          sourcingFeeBasisPoints: number | null;
          sourcingFeeCtcBasis: ClientSourcingFeeBasis | null;
          feeCtcBasis: FeeCtcBasis;
        };
      };
    };
  };

/**
 * What a joining's fee is worked out from (T-1797, D-2230), for the raise, the billable and billing-due lists and the
 * expected-invoice reminder alike: the commercial copied at Joined (else the live approved JD), the client's fee and
 * terms in force (`FeeRevisionsService.applyInForce` sets `client.feePaise` and answers the terms) and the joining's
 * values; the fee basis and take-home copied at Joined (`feeBaseFor`, T-2111, D-2380). One builder, so the reminder's
 * amount is the raise's.
 */
export function joiningFeeInput(
  row: JoiningFeeRow,
  terms: CommercialTerms | null,
) {
  const { requirement } = row.submission;
  return {
    ...commercialFor(row, requirement),
    ...overrideFor(row, requirement),
    clientFeePaise: requirement.client.feePaise,
    sourcing: clientSourcing(requirement.client),
    clientTerms: terms,
    ...feeBaseFor(row, {
      feeCtcBasis: liveFeeCtcBasis(requirement, requirement.client.feeCtcBasis),
      monthlyTakeHomePaise: row.monthlyTakeHomePaise,
    }),
    annualCtcPaise: row.annualCtcPaise,
  };
}

/** A joining with no snapshot taken yet: every `rate*` column null, so the live JD and client terms price it. */
export const NO_SNAPSHOT = {
  rateSnapshotAt: null,
  rateFeePaise: null,
  rateFeePercentBp: null,
  rateReplacementDays: null,
  rateFeeCtcBasis: null,
  rateMonthlyTakeHomePaise: null,
  rateFeeSlabs: null,
  ratePaymentTermsDays: null,
} as const;

/**
 * What the fee of a placement on a requirement is worked out from before anyone has joined (T-2431, CH-04): the live
 * approved JD override and the client's terms in force, with the estimated annual CTC and no take-home. It is
 * `joiningFeeInput` over a joining with no snapshot, so the fee chain is the raise's and is not copied.
 */
export function requirementFeeInput(
  requirement: JoiningFeeRow['submission']['requirement'],
  terms: CommercialTerms | null,
  annualCtcPaise: number | null,
) {
  return joiningFeeInput(
    {
      ...NO_SNAPSHOT,
      annualCtcPaise,
      monthlyTakeHomePaise: null,
      submission: { requirement },
    },
    terms,
  );
}

/**
 * The days an invoice is due after and whose they are (T-2508, D-22508f): the approved JD's payment terms, else the
 * client's credit days, else the agency's default due days. The one rule of the due day and of every screen that shows
 * payment days.
 */
export function paymentTermsFor(
  paymentTermsDays: number | null,
  clientCreditDays: number | null,
  defaultDueDays: number,
): { days: number; source: PaymentTermsSource } {
  if (paymentTermsDays != null)
    return { days: paymentTermsDays, source: 'JOB' };
  if (clientCreditDays != null)
    return { days: clientCreditDays, source: 'CLIENT' };
  return { days: defaultDueDays, source: 'DEFAULT' };
}

/** The credit days a joining's invoice is due after (T-2151, D-2451): the days of `paymentTermsFor`. */
export function creditDaysFor(
  paymentTermsDays: number | null,
  clientCreditDays: number | null,
  defaultDueDays: number,
): number {
  return paymentTermsFor(paymentTermsDays, clientCreditDays, defaultDueDays)
    .days;
}

/**
 * The sentence a raise or the billable list gives when a fee has no amount for lack of a joining value (T-1797,
 * T-2087, D-2230), naming the candidate when `name` is given.
 */
export function missingFeeInputMessage(
  missing: FeeInput,
  name?: string,
): string {
  const label = FEE_INPUT_LABEL[missing];
  const whose = name ? ` for ${name}` : '';
  return `The fee${whose} is worked out from the ${label}, which is not on the joining. Enter it on the joining first.`;
}

/**
 * The invoice a Joined placement is expected to produce (T-1736, FLOW-039, D-1737), priced by `expectedAmount`. The invoice day is the maturity day, the due day adds the client's credit days, and the
 * replacement period runs from the joining date for the JD's replacement days.
 */
export function expectedInvoice(
  input: ExpectedFeeInput & {
    joiningDate: string;
    maturesOn: string;
    creditDays: number;
    replacementDays: number | null;
    today: string;
  },
): ExpectedInvoice {
  const { amountPaise, basis, missing } = expectedAmount(input);
  const replacementDays = input.jdApproved ? input.replacementDays : null;
  const dueOn = addDays(input.maturesOn, input.creditDays);
  const replacementEndsOn =
    replacementDays === null
      ? null
      : replacementPeriodEnd(input.joiningDate, replacementDays);
  const replacementOpen =
    replacementEndsOn !== null &&
    !replacementPeriodOver(replacementEndsOn, input.today);
  // The reminder waits for the day after the period ends (T-2310, D-22310); a period over before the due day holds nothing.
  const releaseOn =
    replacementEndsOn === null
      ? dueOn
      : replacementPeriodOverFrom(replacementEndsOn);
  const reminderOn = releaseOn > dueOn ? releaseOn : dueOn;
  return {
    amountPaise,
    basis,
    missing,
    invoiceOn: input.maturesOn,
    dueOn,
    daysToDue: daysBetween(input.today, dueOn),
    replacementEndsOn,
    replacementOpen,
    reminderOn,
    reminderHeld: reminderOn > dueOn && reminderOn > input.today,
  };
}
