import {
  ELIGIBILITY_CHECKS,
  type EligibilityCode,
  type EligibilitySeverity,
} from '@fa/shared';
import { sentenceDay } from '../common/date-only.js';
import { type FeeInput, missingFeeInputMessage } from './expected-invoice.js';

/** One condition a candidate fails, in a sentence that names the candidate (T-855, D-240). */
export type EligibilityFailure = {
  code: EligibilityCode;
  severity: EligibilitySeverity;
  message: string;
};

/** What the checks read about one candidate, whether billed per joining or per selection. */
export type EligibilityFacts = {
  name: string;
  /** The candidate's client is the one the invoice is for. */
  sameClient: boolean;
  /** Stage Joined (per joining) or Selected / Joined (per selection), not archived. */
  confirmed: boolean;
  kind: 'JOINING' | 'SELECTION';
  /** The joining date; null on a selection. */
  joiningDate: string | null;
  /** The day billing opens: joining date or selection day plus billing days; null when never selected. */
  billableFrom: string | null;
  feePaise: number | null;
  /** The joining value a fee is worked out from when it is not entered, so there is no fee (T-1797, T-2087). */
  missingFeeInput?: FeeInput | null;
  /** Why the fee the job names cannot be billed yet (`heldFeeReason`, T-2508), or null when it names none. */
  heldFee?: string | null;
  clientStatus: 'ACTIVE' | 'ON_HOLD' | 'CLOSED';
  /** The number of the live invoice that bills this candidate, if any. */
  invoicedOn: string | null;
};

function failure(code: EligibilityCode, message: string): EligibilityFailure {
  return { code, severity: ELIGIBILITY_CHECKS[code].severity, message };
}

/**
 * Every check that fails for one candidate, in the order of `ELIGIBILITY_CODES` (D-240). Pure: the
 * service loads the facts. The sentences are the ones the invoice refusals always used.
 */
export function evaluateEligibility(
  facts: EligibilityFacts,
  today: string,
): EligibilityFailure[] {
  const { name } = facts;
  const failures: EligibilityFailure[] = [];
  if (!facts.sameClient) {
    failures.push(
      failure(
        'WRONG_CLIENT',
        `${name} was placed with another client. One invoice bills one client.`,
      ),
    );
  }
  if (!facts.confirmed) {
    failures.push(
      failure(
        'NOT_CONFIRMED',
        facts.kind === 'JOINING'
          ? `${name} has not joined. Move them to Joined in the pipeline first.`
          : `${name} is not selected. Move them to Selected in the pipeline first.`,
      ),
    );
  }
  if (facts.joiningDate !== null && facts.joiningDate > today) {
    failures.push(
      failure(
        'JOINING_DATE_NOT_REACHED',
        `${name} is due to join on ${sentenceDay(facts.joiningDate)}, which has not come yet.`,
      ),
    );
  } else if (facts.billableFrom !== null && facts.billableFrom > today) {
    failures.push(
      failure(
        'BILLING_PERIOD_OPEN',
        `${name} can be billed from ${sentenceDay(facts.billableFrom)}, when the billing period ends.`,
      ),
    );
  }
  if (facts.feePaise === null && facts.missingFeeInput) {
    failures.push(
      failure(
        'FEE_NOT_AGREED',
        missingFeeInputMessage(facts.missingFeeInput, name),
      ),
    );
  } else if (facts.feePaise === null) {
    failures.push(
      failure(
        'FEE_NOT_AGREED',
        facts.heldFee
          ? `${name}: ${facts.heldFee}`
          : `No fee is agreed for ${name}. Set one on the requirement or the client first.`,
      ),
    );
  } else if (facts.feePaise <= 0) {
    failures.push(
      failure('FEE_NOT_AGREED', `The agreed fee for ${name} is zero.`),
    );
  }
  if (facts.clientStatus !== 'ACTIVE') {
    failures.push(
      failure(
        'CLIENT_NOT_ACTIVE',
        `The client of ${name} is ${facts.clientStatus === 'ON_HOLD' ? 'on hold' : 'closed'}.`,
      ),
    );
  }
  if (facts.invoicedOn !== null) {
    failures.push(
      failure(
        'ALREADY_INVOICED',
        `${name} is already billed on ${facts.invoicedOn}.`,
      ),
    );
  }
  return failures;
}
