import { BadRequestException } from '@nestjs/common';
import {
  assertPayoutTerms,
  mergePayoutTerms,
  namesPayoutTerms,
  payoutTermsErrors,
  type PayoutTerms,
} from './payout-terms.js';

const NONE: PayoutTerms = {
  payoutKind: null,
  payoutBasisPoints: null,
  payoutFlatPaise: null,
  payoutDays: null,
};
const PERCENT: PayoutTerms = {
  payoutKind: 'PERCENT_OF_CTC',
  payoutBasisPoints: 833,
  payoutFlatPaise: null,
  payoutDays: 30,
};
const FLAT: PayoutTerms = {
  payoutKind: 'FLAT',
  payoutBasisPoints: null,
  payoutFlatPaise: 500_000,
  payoutDays: 15,
};

describe('payoutTermsErrors', () => {
  it('accepts no terms, a percent payout and a flat payout', () => {
    expect(payoutTermsErrors(NONE)).toEqual({});
    expect(payoutTermsErrors(PERCENT)).toEqual({});
    expect(payoutTermsErrors(FLAT)).toEqual({});
    expect(payoutTermsErrors({ ...FLAT, payoutDays: 0 })).toEqual({});
  });

  it('refuses a rate or days with no kind', () => {
    expect(payoutTermsErrors({ ...NONE, payoutDays: 30 })).toHaveProperty(
      'payoutKind',
    );
    expect(
      payoutTermsErrors({ ...NONE, payoutBasisPoints: 100 }),
    ).toHaveProperty('payoutKind');
  });

  it('wants a percent payout to have its percentage and no flat amount', () => {
    expect(
      payoutTermsErrors({ ...PERCENT, payoutBasisPoints: null }),
    ).toHaveProperty('payoutBasisPoints');
    expect(
      payoutTermsErrors({ ...PERCENT, payoutFlatPaise: 100 }),
    ).toHaveProperty('payoutFlatPaise');
  });

  it('wants a flat payout to have its amount and no percentage', () => {
    expect(
      payoutTermsErrors({ ...FLAT, payoutFlatPaise: null }),
    ).toHaveProperty('payoutFlatPaise');
    expect(
      payoutTermsErrors({ ...FLAT, payoutBasisPoints: 100 }),
    ).toHaveProperty('payoutBasisPoints');
  });

  it('wants the days of any kind', () => {
    expect(payoutTermsErrors({ ...PERCENT, payoutDays: null })).toHaveProperty(
      'payoutDays',
    );
    expect(payoutTermsErrors({ ...FLAT, payoutDays: null })).toHaveProperty(
      'payoutDays',
    );
  });
});

describe('mergePayoutTerms and namesPayoutTerms', () => {
  it('keeps what the body leaves out and clears what it nulls', () => {
    expect(mergePayoutTerms(PERCENT, {})).toEqual(PERCENT);
    expect(mergePayoutTerms(PERCENT, { payoutDays: 45 })).toEqual({
      ...PERCENT,
      payoutDays: 45,
    });
    expect(
      mergePayoutTerms(PERCENT, {
        payoutKind: null,
        payoutBasisPoints: null,
        payoutDays: null,
      }),
    ).toEqual(NONE);
  });

  it('knows whether a body names any term', () => {
    expect(namesPayoutTerms({})).toBe(false);
    expect(namesPayoutTerms({ payoutDays: undefined })).toBe(false);
    expect(namesPayoutTerms({ payoutKind: null })).toBe(true);
    expect(namesPayoutTerms({ payoutDays: 0 })).toBe(true);
  });
});

describe('assertPayoutTerms', () => {
  it('passes good terms and throws a 400 with fields for bad ones', () => {
    expect(() => assertPayoutTerms(FLAT)).not.toThrow();
    try {
      assertPayoutTerms({ ...PERCENT, payoutBasisPoints: null });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      const body = (error as BadRequestException).getResponse() as {
        message: string[];
        fields: Record<string, string[]>;
      };
      expect(body.message).toEqual([
        'Enter the percentage of CTC the vendor is paid.',
      ]);
      expect(body.fields).toEqual({
        payoutBasisPoints: ['Enter the percentage of CTC the vendor is paid.'],
      });
    }
  });
});
