import type { CommercialTerms, PayoutTermValues } from '@fa/shared';
import {
  estimatedAnnualCtcPaise,
  NO_FEE_REASON,
  payoutMarginOf,
  requirementClientFee,
  type MarginRequirement,
} from './payout-margin.js';

const percentTerms = (feeBasisPoints: number): CommercialTerms => ({
  model: 'PERCENT_OF_CTC',
  feePaise: null,
  feeBasisPoints,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
});

const slabTerms: CommercialTerms = {
  model: 'SLAB',
  feePaise: null,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [
    { upToCtcPaise: 30_000_000, flatPaise: 2_000_000, basisPoints: null },
    { upToCtcPaise: null, flatPaise: null, basisPoints: 1000 },
  ],
  milestones: [],
};

/** A requirement with a Rs 6,00,000 annual salary maximum and no fee set anywhere unless a test sets it. */
function requirement(over: Partial<MarginRequirement> = {}): MarginRequirement {
  const { client: clientOver, ...rest } = over;
  return {
    approvalStatus: 'APPROVED',
    commercialStatus: 'NONE',
    feePaise: null,
    feePercentBp: null,
    replacementDays: null,
    feeCtcBasis: null,
    feeSlabs: null,
    paymentTermsDays: null,
    salaryMaxPaise: 60_000_000,
    salaryBasis: 'ANNUAL_CTC',
    client: {
      feePaise: null,
      serviceType: 'RECRUITMENT',
      sourcingFeePaise: null,
      sourcingFeeBasisPoints: null,
      sourcingFeeCtcBasis: null,
      feeCtcBasis: null,
      ...clientOver,
    },
    ...rest,
  };
}

const flat = (amountPaise: number): PayoutTermValues => ({
  kind: 'FLAT_PER_JOINING',
  amountPaise,
  basisPoints: null,
  slabs: null,
});

describe('estimatedAnnualCtcPaise (T-2431)', () => {
  it('reads an annual maximum as is and a monthly CTC times 12', () => {
    expect(estimatedAnnualCtcPaise(requirement())).toBe(60_000_000);
    expect(
      estimatedAnnualCtcPaise(
        requirement({ salaryBasis: 'MONTHLY_CTC', salaryMaxPaise: 5_000_000 }),
      ),
    ).toBe(60_000_000);
  });

  it('a monthly take-home, no maximum or a zero maximum is no CTC', () => {
    expect(
      estimatedAnnualCtcPaise(
        requirement({ salaryBasis: 'MONTHLY_TAKE_HOME' }),
      ),
    ).toBeNull();
    expect(
      estimatedAnnualCtcPaise(requirement({ salaryMaxPaise: null })),
    ).toBeNull();
    expect(
      estimatedAnnualCtcPaise(requirement({ salaryMaxPaise: 0 })),
    ).toBeNull();
  });
});

describe('requirementClientFee (T-2431, CH-04)', () => {
  it('8.33% of Rs 6,00,000 is Rs 49,980', () => {
    expect(requirementClientFee(requirement(), percentTerms(833))).toEqual({
      clientFeePaise: 4_998_000,
      reason: null,
    });
  });

  it('a monthly CTC maximum is annualised before the percent', () => {
    const r = requirement({
      salaryBasis: 'MONTHLY_CTC',
      salaryMaxPaise: 5_000_000,
    });
    expect(requirementClientFee(r, percentTerms(833)).clientFeePaise).toBe(
      4_998_000,
    );
  });

  it('an approved JD percent beats the client terms', () => {
    const r = requirement({
      commercialStatus: 'APPROVED',
      feePercentBp: 1000,
    });
    expect(requirementClientFee(r, percentTerms(833)).clientFeePaise).toBe(
      6_000_000,
    );
  });

  it('a JD override that is not approved is ignored', () => {
    const r = requirement({
      commercialStatus: 'PENDING',
      feePercentBp: 1000,
    });
    expect(requirementClientFee(r, percentTerms(833)).clientFeePaise).toBe(
      4_998_000,
    );
  });

  it('an approved JD flat fee wins and needs no CTC', () => {
    const r = requirement({
      commercialStatus: 'APPROVED',
      feePaise: 3_000_000,
      salaryMaxPaise: null,
    });
    expect(requirementClientFee(r, percentTerms(833))).toEqual({
      clientFeePaise: 3_000_000,
      reason: null,
    });
  });

  it("the client's flat fee works without a CTC", () => {
    const r = requirement({
      salaryMaxPaise: null,
      client: { ...requirement().client, feePaise: 4_000_000 },
    });
    expect(requirementClientFee(r, null)).toEqual({
      clientFeePaise: 4_000_000,
      reason: null,
    });
  });

  it("the client's CTC slab is read on the annual CTC", () => {
    expect(requirementClientFee(requirement(), slabTerms).clientFeePaise).toBe(
      6_000_000,
    );
  });

  it('no fee agreed gives no fee and says so', () => {
    expect(requirementClientFee(requirement(), null)).toEqual({
      clientFeePaise: null,
      reason: NO_FEE_REASON,
    });
  });

  it('a job fee waiting for approval is named, not called missing (T-2508)', () => {
    expect(
      requirementClientFee(
        requirement({ feePaise: 1_000_000, commercialStatus: 'PENDING' }),
        null,
      ),
    ).toEqual({ clientFeePaise: null, reason: 'Fee is waiting for approval.' });
  });

  it('a percent fee with no CTC gives no fee and names the offered CTC', () => {
    const r = requirement({ salaryMaxPaise: null });
    const out = requirementClientFee(r, percentTerms(833));
    expect(out.clientFeePaise).toBeNull();
    expect(out.reason).toMatch(/offered CTC/);
    expect(out.reason).toMatch(/salary maximum/);
  });

  it('a slab fee with a take-home salary basis has no CTC either', () => {
    const r = requirement({ salaryBasis: 'MONTHLY_TAKE_HOME' });
    const out = requirementClientFee(r, slabTerms);
    expect(out.clientFeePaise).toBeNull();
    expect(out.reason).toMatch(/offered CTC/);
  });

  it('a percent fee on the monthly take-home says a job has none before a joining', () => {
    const r = requirement({
      client: { ...requirement().client, feeCtcBasis: 'TAKE_HOME' },
    });
    const out = requirementClientFee(r, percentTerms(833));
    expect(out.clientFeePaise).toBeNull();
    expect(out.reason).toMatch(/offered monthly take-home/);
    expect(out.reason).toMatch(/until someone joins/);
  });
});

describe('payoutMarginOf (T-2431, CH-04)', () => {
  it('Rs 72,000 payout against a Rs 49,980 fee is a negative margin', () => {
    expect(payoutMarginOf(flat(7_200_000), 4_998_000)).toEqual({
      clientFeePaise: 4_998_000,
      maxPayoutPaise: 7_200_000,
      marginPaise: -2_202_000,
      negativeMargin: true,
    });
  });

  it('a payout under the fee has a positive margin and no flag', () => {
    expect(payoutMarginOf(flat(1_000_000), 4_998_000)).toEqual({
      clientFeePaise: 4_998_000,
      maxPayoutPaise: 1_000_000,
      marginPaise: 3_998_000,
      negativeMargin: false,
    });
  });

  it('no client fee gives no margin', () => {
    expect(payoutMarginOf(flat(1_000_000), null)).toBeNull();
  });

  it('a percent of revenue term can never go negative', () => {
    const t: PayoutTermValues = {
      kind: 'PERCENT_OF_REVENUE',
      amountPaise: null,
      basisPoints: 10_000,
      slabs: null,
    };
    expect(payoutMarginOf(t, 4_998_000)?.negativeMargin).toBe(false);
  });

  it('an invalid stored term gives no margin', () => {
    expect(
      payoutMarginOf(
        {
          kind: 'FLAT_PER_JOINING',
          amountPaise: null,
          basisPoints: null,
          slabs: null,
        },
        4_998_000,
      ),
    ).toBeNull();
  });
});
