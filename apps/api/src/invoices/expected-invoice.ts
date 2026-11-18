import { addDays, daysBetween } from '../common/date-only.js';

export type ExpectedInvoice = {
  amountPaise: number | null;
  basis: 'JD_PERCENT' | 'JD_FLAT' | 'SOURCING' | 'CLIENT' | null;
  invoiceOn: string;
  dueOn: string;
  daysToDue: number;
  replacementEndsOn: string | null;
  replacementOpen: boolean;
};

/** The fee inputs of an expected invoice (the date inputs are not needed to price it). */
export type ExpectedFeeInput = {
  jdFeePaise: number | null;
  clientFeePaise: number | null;
  jdApproved: boolean;
  feePercentBp: number | null;
  annualCtcPaise: number | null;
  /**
   * The client's one-time sourcing fee when it bills joinings by it (a Payroll Staffing client, T-2053, D-2132), else
   * absent: flat in paise or a share of the annual CTC in basis points (at most one set). It takes the place of the
   * client's fee.
   */
  sourcing?: { paise: number | null; basisPoints: number | null } | null;
};

/**
 * The client's sourcing fee when it bills a joining by it (T-2053, D-2132): a Payroll Staffing client's placements are
 * charged the one-time sourcing fee, not its monthly service fee. Null for any other client.
 */
export function clientSourcing(client: {
  serviceType: string;
  sourcingFeePaise: number | null;
  sourcingFeeBasisPoints: number | null;
}): ExpectedFeeInput['sourcing'] {
  if (client.serviceType !== 'PAYROLL_STAFFING') return null;
  return {
    paise: client.sourcingFeePaise,
    basisPoints: client.sourcingFeeBasisPoints,
  };
}

/** The sourcing fee of a joining: the flat amount, or the share of the annual CTC (null while the CTC is not known). */
export function sourcingAmount(
  sourcing: { paise: number | null; basisPoints: number | null },
  annualCtcPaise: number | null,
): number | null {
  if (sourcing.paise !== null) return sourcing.paise;
  if (sourcing.basisPoints === null) return null;
  if (annualCtcPaise === null || annualCtcPaise <= 0) return null;
  return Math.round((annualCtcPaise * sourcing.basisPoints) / 10000);
}

/**
 * The amount before GST and where it came from: the approved JD's percent of the offered CTC, else the JD's own flat
 * fee, else the client's sourcing fee when it bills joinings by it (D-2132), else the client's fee. One rule for the billing-due list and the raise (T-1796). An unapproved JD has no commercial
 * yet, so its fee and percent are ignored (NEW-081).
 */
export function expectedAmount(input: ExpectedFeeInput): {
  amountPaise: number | null;
  basis: ExpectedInvoice['basis'];
} {
  const { annualCtcPaise } = input;
  const feePercentBp = input.jdApproved ? input.feePercentBp : null;
  const jdFeePaise = input.jdApproved ? input.jdFeePaise : null;
  const flatFeePaise = jdFeePaise ?? input.clientFeePaise;
  if (
    feePercentBp !== null &&
    feePercentBp > 0 &&
    annualCtcPaise !== null &&
    annualCtcPaise > 0
  ) {
    return {
      amountPaise: Math.round((annualCtcPaise * feePercentBp) / 10000),
      basis: 'JD_PERCENT',
    };
  }
  const { sourcing } = input;
  if (
    jdFeePaise === null &&
    sourcing &&
    (sourcing.paise !== null || sourcing.basisPoints !== null)
  ) {
    return {
      amountPaise: sourcingAmount(sourcing, annualCtcPaise),
      basis: 'SOURCING',
    };
  }
  return {
    amountPaise: flatFeePaise,
    basis:
      flatFeePaise === null ? null : jdFeePaise !== null ? 'JD_FLAT' : 'CLIENT',
  };
}

/**
 * The invoice a Joined placement is expected to produce (T-1736, FLOW-039, D-1737). The JD's percent of the offered
 * annual CTC wins when both are known; else the JD's own flat fee; else the client's fee. A percent with no CTC yet falls
 * back to the flat fee. The invoice day is the maturity day, the due day adds the client's credit days, and the
 * replacement period runs from the joining date for the JD's replacement days.
 */
export function expectedInvoice(input: {
  /** The JD's own flat fee, and the client's; the JD's commercial counts only once the JD is approved. */
  jdFeePaise: number | null;
  clientFeePaise: number | null;
  jdApproved: boolean;
  feePercentBp: number | null;
  annualCtcPaise: number | null;
  sourcing?: ExpectedFeeInput['sourcing'];
  joiningDate: string;
  maturesOn: string;
  creditDays: number;
  replacementDays: number | null;
  today: string;
}): ExpectedInvoice {
  const { amountPaise, basis } = expectedAmount(input);
  const replacementDays = input.jdApproved ? input.replacementDays : null;
  const dueOn = addDays(input.maturesOn, input.creditDays);
  const replacementEndsOn =
    replacementDays === null
      ? null
      : addDays(input.joiningDate, replacementDays);
  return {
    amountPaise,
    basis,
    invoiceOn: input.maturesOn,
    dueOn,
    daysToDue: daysBetween(input.today, dueOn),
    replacementEndsOn,
    replacementOpen:
      replacementEndsOn !== null && replacementEndsOn >= input.today,
  };
}
