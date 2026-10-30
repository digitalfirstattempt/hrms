import { BadRequestException } from '@nestjs/common';
import type { VendorPayoutKind } from '@fa/shared';

/** A vendor's payout terms (T-702, D-100): the four columns that decide a payout, null when none are agreed. */
export type PayoutTerms = {
  payoutKind: VendorPayoutKind | null;
  payoutBasisPoints: number | null;
  payoutFlatPaise: number | null;
  payoutDays: number | null;
};

/** The vendor columns that make up the terms; a body that names none leaves the terms alone. */
export const PAYOUT_TERM_FIELDS = [
  'payoutKind',
  'payoutBasisPoints',
  'payoutFlatPaise',
  'payoutDays',
] as const satisfies readonly (keyof PayoutTerms)[];

/** True when a create or update body names any of the terms (a left-out field is `undefined`). */
export function namesPayoutTerms(body: Partial<PayoutTerms>): boolean {
  return PAYOUT_TERM_FIELDS.some((field) => body[field] !== undefined);
}

/** The terms a vendor ends up with: what the body names over what the vendor has (`null` clears). */
export function mergePayoutTerms(
  current: PayoutTerms,
  body: Partial<PayoutTerms>,
): PayoutTerms {
  return {
    payoutKind:
      body.payoutKind === undefined ? current.payoutKind : body.payoutKind,
    payoutBasisPoints:
      body.payoutBasisPoints === undefined
        ? current.payoutBasisPoints
        : body.payoutBasisPoints,
    payoutFlatPaise:
      body.payoutFlatPaise === undefined
        ? current.payoutFlatPaise
        : body.payoutFlatPaise,
    payoutDays:
      body.payoutDays === undefined ? current.payoutDays : body.payoutDays,
  };
}

/**
 * The sentences that stop these terms from being saved, grouped by the field to blame, or `{}` when
 * they hold together: none at all, or a kind with exactly its own amount and the days until due.
 * The database CHECK `vendors_payout_terms` is the same rule.
 */
export function payoutTermsErrors(
  terms: PayoutTerms,
): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  const add = (field: string, sentence: string) => {
    errors[field] = [...(errors[field] ?? []), sentence];
  };
  if (terms.payoutKind === null) {
    if (
      terms.payoutBasisPoints !== null ||
      terms.payoutFlatPaise !== null ||
      terms.payoutDays !== null
    ) {
      add(
        'payoutKind',
        'Choose how the vendor is paid, or clear the rate and the days.',
      );
    }
    return errors;
  }
  if (terms.payoutKind === 'PERCENT_OF_CTC') {
    if (terms.payoutBasisPoints === null) {
      add(
        'payoutBasisPoints',
        'Enter the percentage of CTC the vendor is paid.',
      );
    }
    if (terms.payoutFlatPaise !== null) {
      add(
        'payoutFlatPaise',
        'A payout of a percentage of CTC has no flat amount. Clear it.',
      );
    }
  } else {
    if (terms.payoutFlatPaise === null) {
      add('payoutFlatPaise', 'Enter the flat amount the vendor is paid.');
    }
    if (terms.payoutBasisPoints !== null) {
      add('payoutBasisPoints', 'A flat payout has no percentage. Clear it.');
    }
  }
  if (terms.payoutDays === null) {
    add('payoutDays', 'Enter the days after joining the payout falls due.');
  }
  return errors;
}

/** Throws the 400 for terms that do not hold together, with `fields` so a form shows each sentence by its input. */
export function assertPayoutTerms(terms: PayoutTerms): void {
  const fields = payoutTermsErrors(terms);
  const message = Object.values(fields).flat();
  if (message.length === 0) return;
  throw new BadRequestException({
    statusCode: 400,
    message,
    error: 'Bad Request',
    fields,
  });
}
