import { addDays, daysBetween } from '../common/date-only.js';

export type ExpectedInvoice = {
  amountPaise: number | null;
  basis: 'JD_PERCENT' | 'JD_FLAT' | 'CLIENT' | null;
  invoiceOn: string;
  dueOn: string;
  daysToDue: number;
  replacementEndsOn: string | null;
  replacementOpen: boolean;
};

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
  joiningDate: string;
  maturesOn: string;
  creditDays: number;
  replacementDays: number | null;
  today: string;
}): ExpectedInvoice {
  const { annualCtcPaise } = input;
  // An unapproved JD has no commercial yet: its fee, percent and replacement days are ignored (NEW-081).
  const feePercentBp = input.jdApproved ? input.feePercentBp : null;
  const jdFeePaise = input.jdApproved ? input.jdFeePaise : null;
  const flatFeePaise = jdFeePaise ?? input.clientFeePaise;
  const replacementDays = input.jdApproved ? input.replacementDays : null;
  const percent =
    feePercentBp !== null &&
    feePercentBp > 0 &&
    annualCtcPaise !== null &&
    annualCtcPaise > 0;
  const amountPaise = percent
    ? Math.round((annualCtcPaise * feePercentBp) / 10000)
    : flatFeePaise;
  const basis = percent
    ? 'JD_PERCENT'
    : flatFeePaise === null
      ? null
      : jdFeePaise !== null
        ? 'JD_FLAT'
        : 'CLIENT';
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
