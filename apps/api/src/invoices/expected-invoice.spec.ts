import type { CommercialTerms } from '@fa/shared';
import { describe, expect, it } from 'vitest';
import {
  clientSourcing,
  creditDaysFor,
  expectedAmount,
  expectedInvoice,
  type FeeCtcBasis,
  missingFeeInputMessage,
  joiningFeeInput,
  paymentTermsFor,
  percentBase,
  requirementFeeInput,
  sourcingAmount,
  type SourcingFee,
} from './expected-invoice.js';

const base = {
  jdFeePaise: null as number | null,
  clientFeePaise: 5_000_000 as number | null,
  jdApproved: true,
  feePercentBp: null,
  annualCtcPaise: null,
  joiningDate: '2026-11-01',
  maturesOn: '2026-12-01',
  creditDays: 30,
  replacementDays: null,
  today: '2026-12-05',
};

describe('expectedInvoice', () => {
  it('uses the client fee and credit days', () => {
    expect(expectedInvoice(base)).toMatchObject({
      amountPaise: 5_000_000,
      basis: 'CLIENT',
      invoiceOn: '2026-12-01',
      dueOn: '2026-12-31',
      daysToDue: 26,
      replacementEndsOn: null,
      replacementOpen: false,
    });
  });
  it('uses the JD percent of the offered CTC when both are known', () => {
    const r = expectedInvoice({
      ...base,
      feePercentBp: 833,
      annualCtcPaise: 60_000_000,
    });
    expect(r.amountPaise).toBe(4_998_000);
    expect(r.basis).toBe('JD_PERCENT');
  });
  it('falls back to the flat fee when the CTC is not known', () => {
    const r = expectedInvoice({
      ...base,
      feePercentBp: 1200,
      jdFeePaise: 5_000_000,
    });
    expect(r.amountPaise).toBe(5_000_000);
    expect(r.basis).toBe('JD_FLAT');
  });
  it('has no amount and no basis when no fee is agreed', () => {
    const r = expectedInvoice({
      ...base,
      jdFeePaise: null,
      clientFeePaise: null,
    });
    expect(r.amountPaise).toBeNull();
    expect(r.basis).toBeNull();
  });
  it('shows an overdue due day as negative days', () => {
    expect(expectedInvoice({ ...base, today: '2027-01-10' }).daysToDue).toBe(
      -10,
    );
  });
  it('works out the replacement period and whether it is still open', () => {
    const open = expectedInvoice({ ...base, replacementDays: 60 });
    expect(open.replacementEndsOn).toBe('2026-12-31');
    expect(open.replacementOpen).toBe(true);
    expect(
      expectedInvoice({ ...base, replacementDays: 30, today: '2026-12-02' })
        .replacementOpen,
    ).toBe(false);
  });

  it('keeps the period open on its end day and closes it the day after (T-2439, D-22439)', () => {
    // Joined 1 Nov 2026 + 60 days: ends 31 Dec 2026.
    const on = (today: string) =>
      expectedInvoice({ ...base, replacementDays: 60, today }).replacementOpen;
    expect(on('2026-12-30')).toBe(true);
    expect(on('2026-12-31')).toBe(true);
    expect(on('2027-01-01')).toBe(false);
  });

  it('holds the reminder while the replacement period is open and releases it the day after (T-2310)', () => {
    const held = expectedInvoice({ ...base, replacementDays: 60 });
    expect(held.reminderOn).toBe('2027-01-01');
    expect(held.reminderHeld).toBe(true);
    expect(held.dueOn).toBe('2026-12-31');
    const lastDay = expectedInvoice({
      ...base,
      replacementDays: 60,
      today: '2026-12-31',
    });
    expect(lastDay.reminderHeld).toBe(true);
    const released = expectedInvoice({
      ...base,
      replacementDays: 60,
      today: '2027-01-01',
    });
    expect(released.reminderHeld).toBe(false);
    expect(released.reminderOn).toBe('2027-01-01');
  });
  it('does not hold the reminder with no replacement days, an unapproved JD or a period over before the due day (T-2310)', () => {
    expect(expectedInvoice(base)).toMatchObject({
      reminderOn: '2026-12-31',
      reminderHeld: false,
    });
    expect(
      expectedInvoice({
        ...base,
        jdApproved: false,
        replacementDays: 60,
      }),
    ).toMatchObject({ reminderHeld: false });
    expect(expectedInvoice({ ...base, replacementDays: 30 })).toMatchObject({
      reminderOn: '2026-12-31',
      reminderHeld: false,
    });
  });

  it('ignores the JD commercial until the JD is approved', () => {
    const r = expectedInvoice({
      ...base,
      jdApproved: false,
      jdFeePaise: 9_000_000,
      feePercentBp: 1000,
      annualCtcPaise: 60_000_000,
      replacementDays: 60,
    });
    expect(r.amountPaise).toBe(5_000_000);
    expect(r.basis).toBe('CLIENT');
    expect(r.replacementEndsOn).toBeNull();
  });
  it('uses the approved JD flat fee over the client fee', () => {
    const r = expectedInvoice({ ...base, jdFeePaise: 9_000_000 });
    expect(r.amountPaise).toBe(9_000_000);
    expect(r.basis).toBe('JD_FLAT');
  });

  it('ignores the JD commercial until the JD is approved', () => {
    const r = expectedInvoice({
      ...base,
      jdApproved: false,
      jdFeePaise: 9_000_000,
      feePercentBp: 1000,
      annualCtcPaise: 60_000_000,
      replacementDays: 60,
    });
    expect(r.amountPaise).toBe(5_000_000);
    expect(r.basis).toBe('CLIENT');
    expect(r.replacementEndsOn).toBeNull();
  });
  it('uses the approved JD flat fee over the client fee', () => {
    const r = expectedInvoice({ ...base, jdFeePaise: 9_000_000 });
    expect(r.amountPaise).toBe(9_000_000);
    expect(r.basis).toBe('JD_FLAT');
  });
});

describe('expectedAmount (the amount the raise bills, T-1796)', () => {
  const fee = {
    jdFeePaise: 4_200_000 as number | null,
    clientFeePaise: 3_600_000 as number | null,
    jdApproved: true,
    feePercentBp: 1000 as number | null,
    annualCtcPaise: 50_000_000 as number | null,
  };

  it('is the JD percent of CTC when both are known', () => {
    expect(expectedAmount(fee)).toEqual({
      amountPaise: 5_000_000,
      basis: 'JD_PERCENT',
      missing: null,
    });
  });

  it('rounds the percent to a whole paisa', () => {
    expect(
      expectedAmount({ ...fee, feePercentBp: 833, annualCtcPaise: 1_000_001 }),
    ).toEqual({ amountPaise: 83_300, basis: 'JD_PERCENT', missing: null });
  });

  it('falls back to the JD flat fee when the CTC is not known or the percent is zero', () => {
    expect(expectedAmount({ ...fee, annualCtcPaise: null })).toEqual({
      amountPaise: 4_200_000,
      basis: 'JD_FLAT',
      missing: null,
    });
    expect(expectedAmount({ ...fee, feePercentBp: 0 }).basis).toBe('JD_FLAT');
  });

  it('ignores an unapproved JD and uses the client fee', () => {
    expect(expectedAmount({ ...fee, jdApproved: false })).toEqual({
      amountPaise: 3_600_000,
      basis: 'CLIENT',
      missing: null,
    });
  });

  it('has no amount when nothing is agreed', () => {
    expect(
      expectedAmount({
        ...fee,
        jdFeePaise: null,
        clientFeePaise: null,
        feePercentBp: null,
      }),
    ).toEqual({ amountPaise: null, basis: null, missing: null });
  });
});

describe('the sourcing fee (T-2053, D-2132)', () => {
  const staffing = {
    serviceType: 'PAYROLL_STAFFING',
    sourcingFeePaise: null as number | null,
    sourcingFeeBasisPoints: null as number | null,
  };

  it('applies only to a Payroll Staffing client', () => {
    expect(
      clientSourcing({ ...staffing, serviceType: 'RECRUITMENT' }),
    ).toBeNull();
    expect(clientSourcing({ ...staffing, serviceType: 'BOTH' })).toBeNull();
    expect(clientSourcing({ ...staffing, sourcingFeePaise: 100 })).toEqual({
      paise: 100,
      basisPoints: null,
      ctcBasis: null,
    });
    expect(
      clientSourcing({
        ...staffing,
        sourcingFeeBasisPoints: 500,
        sourcingFeeCtcBasis: 'TAKE_HOME',
      }),
    ).toMatchObject({ ctcBasis: 'TAKE_HOME' });
  });

  it('takes the place of the client fee: flat, or a share of the annual CTC', () => {
    const flat = expectedAmount({
      ...base,
      sourcing: { paise: 1_500_000, basisPoints: null },
    });
    expect(flat).toEqual({
      amountPaise: 1_500_000,
      basis: 'SOURCING',
      missing: null,
    });
    const percent = expectedAmount({
      ...base,
      annualCtcPaise: 36_000_000,
      sourcing: { paise: null, basisPoints: 500 },
    });
    expect(percent).toEqual({
      amountPaise: 1_800_000,
      basis: 'SOURCING',
      missing: null,
    });
  });

  it('has no amount while a percent fee has no CTC, and yields to the JD commercial', () => {
    expect(
      expectedAmount({
        ...base,
        sourcing: { paise: null, basisPoints: 500 },
      }),
    ).toEqual({
      amountPaise: null,
      basis: 'SOURCING',
      missing: 'OFFERED_CTC',
    });
    expect(
      expectedAmount({
        ...base,
        jdFeePaise: 2_000_000,
        sourcing: { paise: 1_500_000, basisPoints: null },
      }).basis,
    ).toBe('JD_FLAT');
    // A client with no sourcing fee set keeps its own fee.
    expect(
      expectedAmount({
        ...base,
        sourcing: { paise: null, basisPoints: null },
      }).basis,
    ).toBe('CLIENT');
  });

  it('works out the share to the nearest paisa', () => {
    expect(
      sourcingAmount(
        { paise: null, basisPoints: 833 },
        { annualCtcPaise: 1_234_567, feeCtcBasis: null },
      ),
    ).toEqual({ paise: 102_839, missing: null });
  });
});

describe('the sourcing fee basis of its own (T-2312, D-22312)', () => {
  const joining = {
    ...base,
    annualCtcPaise: 36_000_000 as number | null,
    monthlyTakeHomePaise: 2_000_000 as number | null,
  };
  const percent = (ctcBasis?: SourcingFee['ctcBasis']): SourcingFee => ({
    paise: null,
    basisPoints: 500,
    ctcBasis,
  });
  const amount = (sourcing: SourcingFee, feeCtcBasis: FeeCtcBasis) =>
    expectedAmount({ ...joining, sourcing, feeCtcBasis }).amountPaise;

  it('prices on the fee basis when the client has no sourcing basis (nothing moves for existing rows)', () => {
    expect(amount(percent(), null)).toBe(1_800_000);
    expect(amount(percent(null), 'MONTHLY_CTC')).toBe(150_000);
    expect(amount(percent(null), 'TAKE_HOME')).toBe(100_000);
  });

  it('keeps its own basis whatever the fee basis is', () => {
    for (const feeBasis of [null, 'MONTHLY_CTC', 'TAKE_HOME'] as const) {
      expect(amount(percent('ANNUAL_CTC'), feeBasis)).toBe(1_800_000);
      expect(amount(percent('MONTHLY_CTC'), feeBasis)).toBe(150_000);
      expect(amount(percent('TAKE_HOME'), feeBasis)).toBe(100_000);
    }
  });

  it('names the take-home of its own basis when it is missing', () => {
    expect(
      expectedAmount({
        ...joining,
        sourcing: percent('TAKE_HOME'),
        feeCtcBasis: null,
        monthlyTakeHomePaise: null,
      }).missing,
    ).toBe('MONTHLY_TAKE_HOME');
  });

  it('does not touch a flat sourcing fee', () => {
    expect(
      amount(
        { paise: 700_000, basisPoints: null, ctcBasis: null },
        'TAKE_HOME',
      ),
    ).toBe(700_000);
  });
});

describe('the sourcing fee basis (T-2306, D-22306)', () => {
  const percent = { paise: null, basisPoints: 500 };
  const joining = {
    ...base,
    annualCtcPaise: 36_000_000 as number | null,
    monthlyTakeHomePaise: 2_000_000 as number | null,
    sourcing: percent as SourcingFee,
  };

  it('takes the percent of the annual CTC when no basis is set', () => {
    expect(expectedAmount({ ...joining, feeCtcBasis: null })).toEqual({
      amountPaise: 1_800_000,
      basis: 'SOURCING',
      missing: null,
    });
  });

  it('takes the percent of the monthly CTC, to the nearest paisa', () => {
    expect(expectedAmount({ ...joining, feeCtcBasis: 'MONTHLY_CTC' })).toEqual({
      amountPaise: 150_000,
      basis: 'SOURCING',
      missing: null,
    });
    const odd = expectedAmount({
      ...joining,
      annualCtcPaise: 1_234_567,
      feeCtcBasis: 'MONTHLY_CTC',
    });
    expect(Number.isInteger(odd.amountPaise)).toBe(true);
    expect(odd.amountPaise).toBe(
      Math.round((Math.round(1_234_567 / 12) * 500) / 10000),
    );
  });

  it('takes the percent of the monthly take-home', () => {
    expect(expectedAmount({ ...joining, feeCtcBasis: 'TAKE_HOME' })).toEqual({
      amountPaise: 100_000,
      basis: 'SOURCING',
      missing: null,
    });
  });

  it('has no amount and names the take-home when it is not entered', () => {
    expect(
      expectedAmount({
        ...joining,
        feeCtcBasis: 'TAKE_HOME',
        monthlyTakeHomePaise: null,
      }),
    ).toEqual({
      amountPaise: null,
      basis: 'SOURCING',
      missing: 'MONTHLY_TAKE_HOME',
    });
    expect(
      expectedAmount({
        ...joining,
        feeCtcBasis: 'MONTHLY_CTC',
        annualCtcPaise: null,
      }),
    ).toEqual({ amountPaise: null, basis: 'SOURCING', missing: 'OFFERED_CTC' });
  });

  it('ignores the basis for a flat sourcing fee', () => {
    for (const feeCtcBasis of [null, 'MONTHLY_CTC', 'TAKE_HOME'] as const) {
      expect(
        expectedAmount({
          ...joining,
          feeCtcBasis,
          monthlyTakeHomePaise: null,
          annualCtcPaise: null,
          sourcing: { paise: 700_000, basisPoints: null },
        }),
      ).toEqual({ amountPaise: 700_000, basis: 'SOURCING', missing: null });
    }
  });

  it('leaves a client without sourcing fee on its own fee, whatever the basis', () => {
    expect(
      expectedAmount({ ...joining, sourcing: null, feeCtcBasis: 'TAKE_HOME' }),
    ).toMatchObject({ amountPaise: 5_000_000, basis: 'CLIENT' });
  });

  it('prices the recurring percent fee separately from the sourcing fee', () => {
    const terms: CommercialTerms = {
      model: 'PERCENT_OF_CTC',
      feePaise: null,
      feeBasisPoints: 1000,
      minFeePaise: null,
      feeBase: null,
      slabs: [],
      milestones: [],
    };
    const without = expectedAmount({
      ...joining,
      sourcing: null,
      clientTerms: terms,
      feeCtcBasis: 'TAKE_HOME',
    });
    expect(without).toEqual({
      amountPaise: 200_000,
      basis: 'CLIENT_PERCENT',
      missing: null,
    });
    // With a sourcing fee set, the joining is billed the sourcing fee; the recurring terms are not touched.
    expect(
      expectedAmount({
        ...joining,
        clientTerms: terms,
        feeCtcBasis: 'TAKE_HOME',
      }).amountPaise,
    ).toBe(100_000);
  });
});

describe('fee bases (T-1797, D-2230)', () => {
  const none = {
    jdFeePaise: null as number | null,
    clientFeePaise: null as number | null,
    jdApproved: true,
    feePercentBp: null as number | null,
    annualCtcPaise: 60_000_000 as number | null,
  };
  const terms = (over: Partial<CommercialTerms>): CommercialTerms => ({
    model: 'FLAT',
    feePaise: null,
    feeBasisPoints: null,
    minFeePaise: null,
    feeBase: null,
    slabs: [],
    milestones: [],
    ...over,
  });

  it('takes a JD percent of the monthly CTC or the monthly take-home', () => {
    const jd = { ...none, feePercentBp: 5000 };
    expect(expectedAmount({ ...jd, feeCtcBasis: 'MONTHLY_CTC' })).toEqual({
      amountPaise: 2_500_000,
      basis: 'JD_PERCENT',
      missing: null,
    });
    expect(
      expectedAmount({
        ...jd,
        feeCtcBasis: 'TAKE_HOME',
        monthlyTakeHomePaise: 4_000_000,
      }).amountPaise,
    ).toBe(2_000_000);
  });

  it('rounds a monthly CTC share once to the paisa', () => {
    expect(
      percentBase({ annualCtcPaise: 100, feeCtcBasis: 'MONTHLY_CTC' }),
    ).toEqual({
      paise: 8,
      missing: null,
    });
  });

  it('names the missing take-home and has no amount when nothing else prices it', () => {
    expect(
      expectedAmount({
        ...none,
        feePercentBp: 5000,
        feeCtcBasis: 'TAKE_HOME',
        monthlyTakeHomePaise: null,
      }),
    ).toEqual({ amountPaise: null, basis: null, missing: 'MONTHLY_TAKE_HOME' });
    // A flat client fee still stands in for a JD percent without its base, as before.
    expect(
      expectedAmount({
        ...none,
        clientFeePaise: 1_000,
        feePercentBp: 5000,
        feeCtcBasis: 'TAKE_HOME',
      }),
    ).toEqual({ amountPaise: 1_000, basis: 'CLIENT', missing: null });
  });

  it("prices a client's percent terms on the fee base, with the minimum", () => {
    const percent = terms({ model: 'PERCENT_OF_CTC', feeBasisPoints: 833 });
    expect(expectedAmount({ ...none, clientTerms: percent })).toEqual({
      amountPaise: 4_998_000,
      basis: 'CLIENT_PERCENT',
      missing: null,
    });
    expect(
      expectedAmount({
        ...none,
        clientTerms: { ...percent, minFeePaise: 500_000 },
        feeCtcBasis: 'MONTHLY_CTC',
      }).amountPaise,
    ).toBe(500_000);
    expect(
      expectedAmount({ ...none, annualCtcPaise: null, clientTerms: percent }),
    ).toEqual({
      amountPaise: null,
      basis: 'CLIENT_PERCENT',
      missing: 'OFFERED_CTC',
    });
  });

  it('falls back to the flat client fee when the base is missing, and refuses only without one', () => {
    const percent = terms({ model: 'PERCENT_OF_CTC', feeBasisPoints: 833 });
    const slab = terms({
      model: 'SLAB',
      slabs: [{ upToCtcPaise: null, flatPaise: 100, basisPoints: null }],
    });
    for (const clientTerms of [percent, slab]) {
      expect(
        expectedAmount({
          ...none,
          annualCtcPaise: null,
          clientFeePaise: 3_600_000,
          clientTerms,
        }),
      ).toEqual({ amountPaise: 3_600_000, basis: 'CLIENT', missing: null });
    }
    expect(
      expectedAmount({
        ...none,
        clientFeePaise: 3_600_000,
        clientTerms: percent,
        feeCtcBasis: 'TAKE_HOME',
      }).basis,
    ).toBe('CLIENT');
  });

  it("picks a client's slab by the annual CTC whatever the fee base", () => {
    const slab = terms({
      model: 'SLAB',
      slabs: [
        { upToCtcPaise: 50_000_000, flatPaise: 3_000_000, basisPoints: null },
        { upToCtcPaise: null, flatPaise: null, basisPoints: 1000 },
      ],
    });
    expect(
      expectedAmount({ ...none, clientTerms: slab, feeCtcBasis: 'TAKE_HOME' }),
    ).toEqual({ amountPaise: 6_000_000, basis: 'CLIENT_SLAB', missing: null });
    expect(
      expectedAmount({ ...none, annualCtcPaise: 40_000_000, clientTerms: slab })
        .amountPaise,
    ).toBe(3_000_000);
    expect(
      expectedAmount({ ...none, annualCtcPaise: null, clientTerms: slab })
        .missing,
    ).toBe('OFFERED_CTC');
  });

  it("bills a milestone client's whole fee once, and a flat client as before", () => {
    const milestone = terms({
      model: 'MILESTONE',
      feePaise: 9_000_000,
      milestones: [
        { label: 'On joining', afterDays: 0, shareBasisPoints: 10000 },
      ],
    });
    expect(
      expectedAmount({
        ...none,
        clientFeePaise: 9_000_000,
        clientTerms: milestone,
      }),
    ).toEqual({
      amountPaise: 9_000_000,
      basis: 'CLIENT_MILESTONE',
      missing: null,
    });
    expect(
      expectedAmount({
        ...none,
        clientFeePaise: 1_234,
        clientTerms: terms({ feePaise: 1_234 }),
      }),
    ).toEqual({ amountPaise: 1_234, basis: 'CLIENT', missing: null });
  });

  it('keeps the JD flat fee ahead of the client terms', () => {
    expect(
      expectedAmount({
        ...none,
        jdFeePaise: 700,
        clientTerms: terms({ model: 'PERCENT_OF_CTC', feeBasisPoints: 833 }),
      }).basis,
    ).toBe('JD_FLAT');
  });

  it('words the missing input with the candidate', () => {
    expect(missingFeeInputMessage('OFFERED_CTC', 'Deepa')).toBe(
      'The fee for Deepa is worked out from the offered CTC, which is not on the joining. Enter it on the joining first.',
    );
  });
});

describe('JD salary slabs and payment terms (T-2151, D-2451)', () => {
  const slabs = [
    { upToCtcPaise: 50_000_000, flatPaise: 2_500_000, basisPoints: null },
    { upToCtcPaise: null, flatPaise: null, basisPoints: 800 },
  ];
  const fee = {
    jdFeePaise: 4_200_000 as number | null,
    clientFeePaise: 3_600_000 as number | null,
    jdApproved: true,
    feePercentBp: null as number | null,
    jdSlabs: slabs,
    annualCtcPaise: 40_000_000 as number | null,
  };

  it('prices the band the annual CTC falls in, ahead of the JD flat fee', () => {
    expect(expectedAmount(fee)).toEqual({
      amountPaise: 2_500_000,
      basis: 'JD_SLAB',
      missing: null,
    });
    expect(expectedAmount({ ...fee, annualCtcPaise: 100_000_000 })).toEqual({
      amountPaise: 8_000_000,
      basis: 'JD_SLAB',
      missing: null,
    });
  });

  it('comes after the JD percent', () => {
    expect(expectedAmount({ ...fee, feePercentBp: 1000 }).basis).toBe(
      'JD_PERCENT',
    );
  });

  it('without a CTC falls back to the JD flat fee', () => {
    expect(expectedAmount({ ...fee, annualCtcPaise: null })).toEqual({
      amountPaise: 4_200_000,
      basis: 'JD_FLAT',
      missing: null,
    });
  });

  it('without a CTC or a flat fee names the CTC when nothing else prices it', () => {
    expect(
      expectedAmount({
        ...fee,
        jdFeePaise: null,
        clientFeePaise: null,
        annualCtcPaise: null,
      }),
    ).toEqual({ amountPaise: null, basis: null, missing: 'OFFERED_CTC' });
  });

  it('an unreleased JD prices nothing of its own', () => {
    expect(expectedAmount({ ...fee, jdApproved: false }).basis).toBe('CLIENT');
  });

  it('the JD payment terms come before the client credit days and the default', () => {
    expect(creditDaysFor(15, 45, 30)).toBe(15);
    expect(creditDaysFor(null, 45, 30)).toBe(45);
    expect(creditDaysFor(null, null, 30)).toBe(30);
    expect(paymentTermsFor(0, 45, 30)).toEqual({ days: 0, source: 'JOB' });
    expect(paymentTermsFor(null, 0, 30)).toEqual({ days: 0, source: 'CLIENT' });
    expect(paymentTermsFor(null, null, 15)).toEqual({
      days: 15,
      source: 'DEFAULT',
    });
  });
});

describe('fee amounts that cannot be priced (branch pins)', () => {
  const terms = (over: Partial<CommercialTerms>): CommercialTerms => ({
    model: 'PERCENT_OF_CTC',
    feePaise: null,
    feeBasisPoints: null,
    minFeePaise: null,
    feeBase: null,
    slabs: [],
    milestones: [],
    ...over,
  });
  const fee = {
    jdFeePaise: null as number | null,
    clientFeePaise: null as number | null,
    jdApproved: true,
    feePercentBp: null as number | null,
    annualCtcPaise: 10_000_000 as number | null,
  };

  it('a sourcing fee with neither a flat amount nor a share has no amount and nothing missing', () => {
    expect(
      sourcingAmount(
        { paise: null, basisPoints: null, ctcBasis: 'MONTHLY_CTC' },
        { annualCtcPaise: 10_000_000, feeCtcBasis: null },
      ),
    ).toEqual({ paise: null, missing: null });
  });

  it('percent client terms with no rate give no amount and no reason, keeping the basis', () => {
    expect(expectedAmount({ ...fee, clientTerms: terms({}) })).toEqual({
      amountPaise: null,
      basis: 'CLIENT_PERCENT',
      missing: null,
    });
  });

  it('slab client terms with no band for the CTC give no amount and no reason', () => {
    expect(
      expectedAmount({
        ...fee,
        clientTerms: terms({
          model: 'SLAB',
          slabs: [{ upToCtcPaise: 100, flatPaise: 5, basisPoints: null }],
        }),
      }),
    ).toEqual({ amountPaise: null, basis: 'CLIENT_SLAB', missing: null });
  });

  it('milestone terms with no client fee have no basis; with a fee they bill it whole', () => {
    const milestone = terms({ model: 'MILESTONE' });
    expect(expectedAmount({ ...fee, clientTerms: milestone })).toEqual({
      amountPaise: null,
      basis: null,
      missing: null,
    });
    expect(
      expectedAmount({
        ...fee,
        clientFeePaise: 500_000,
        clientTerms: milestone,
      }),
    ).toEqual({
      amountPaise: 500_000,
      basis: 'CLIENT_MILESTONE',
      missing: null,
    });
  });

  it('a JD slab with no band for the CTC falls through to the client flat fee', () => {
    expect(
      expectedAmount({
        ...fee,
        clientFeePaise: 300_000,
        jdSlabs: [{ upToCtcPaise: 100, flatPaise: 5, basisPoints: null }],
      }),
    ).toEqual({ amountPaise: 300_000, basis: 'CLIENT', missing: null });
  });

  it('keeps the missing joining value when the client terms price nothing and name nothing', () => {
    expect(
      expectedAmount({
        ...fee,
        annualCtcPaise: null,
        feePercentBp: 1000,
        clientTerms: terms({ model: 'MILESTONE' }),
      }),
    ).toEqual({ amountPaise: null, basis: null, missing: 'OFFERED_CTC' });
  });

  it('words the missing input for the monthly take-home, with and without a name', () => {
    expect(missingFeeInputMessage('MONTHLY_TAKE_HOME')).toBe(
      'The fee is worked out from the offered monthly take-home, which is not on the joining. Enter it on the joining first.',
    );
    expect(missingFeeInputMessage('OFFERED_CTC')).not.toContain(' for ');
  });
});

describe('requirementFeeInput (T-2431)', () => {
  const client = {
    feePaise: 400_000,
    serviceType: 'PLACEMENT',
    sourcingFeePaise: null,
    sourcingFeeBasisPoints: null,
    sourcingFeeCtcBasis: null,
    feeCtcBasis: null,
  };
  const requirement = {
    approvalStatus: 'APPROVED',
    commercialStatus: 'APPROVED',
    feePaise: 600_000,
    feePercentBp: null,
    replacementDays: 60,
    feeCtcBasis: null,
    feeSlabs: null,
    paymentTermsDays: 20,
    client,
  };

  it('is the joining fee input of a joining with no snapshot and no take-home', () => {
    const input = requirementFeeInput(requirement, null, 9_000_000);
    expect(input).toEqual(
      joiningFeeInput(
        {
          rateSnapshotAt: null,
          rateFeePaise: null,
          rateFeePercentBp: null,
          rateReplacementDays: null,
          rateFeeCtcBasis: null,
          rateMonthlyTakeHomePaise: null,
          rateFeeSlabs: null,
          ratePaymentTermsDays: null,
          annualCtcPaise: 9_000_000,
          monthlyTakeHomePaise: null,
          submission: { requirement },
        },
        null,
      ),
    );
    expect(input).toMatchObject({
      jdFeePaise: 600_000,
      jdApproved: true,
      clientFeePaise: 400_000,
      annualCtcPaise: 9_000_000,
      monthlyTakeHomePaise: null,
      sourcing: null,
      paymentTermsDays: 20,
    });
  });

  it('ignores a JD fee whose override is not approved, and carries a missing CTC as null', () => {
    const input = requirementFeeInput(
      { ...requirement, commercialStatus: 'PENDING' },
      null,
      null,
    );
    expect(input).toMatchObject({
      jdFeePaise: null,
      annualCtcPaise: null,
      paymentTermsDays: null,
    });
  });
});

describe('percentBase (the amount a percentage is taken of)', () => {
  it('takes the monthly take-home as is, and ignores the annual CTC, on the take-home basis', () => {
    expect(
      percentBase({
        feeCtcBasis: 'TAKE_HOME',
        monthlyTakeHomePaise: 80_000,
        annualCtcPaise: 1_200_000,
      }),
    ).toEqual({ paise: 80_000, missing: null });
  });

  it.each([null, 0, -5, undefined])(
    'names the take-home as missing when it is %s',
    (takeHome) => {
      expect(
        percentBase({
          feeCtcBasis: 'TAKE_HOME',
          monthlyTakeHomePaise: takeHome,
          annualCtcPaise: 1_200_000,
        }),
      ).toEqual({ paise: null, missing: 'MONTHLY_TAKE_HOME' });
    },
  );

  it.each([null, 0, -1])(
    'names the CTC as missing when the annual CTC is %s',
    (ctc) => {
      for (const feeCtcBasis of [null, 'MONTHLY_CTC'] as const) {
        expect(percentBase({ feeCtcBasis, annualCtcPaise: ctc })).toEqual({
          paise: null,
          missing: 'OFFERED_CTC',
        });
      }
    },
  );

  it('divides the annual CTC by twelve to the nearest paisa, with the half rounding up', () => {
    const monthly = (annualCtcPaise: number) =>
      percentBase({ feeCtcBasis: 'MONTHLY_CTC', annualCtcPaise }).paise;
    expect(monthly(1_000_000)).toBe(83_333); // 83333.33
    expect(monthly(1_000_001)).toBe(83_333); // 83333.42
    expect(monthly(1_000_006)).toBe(83_334); // 83333.83
    expect(monthly(18)).toBe(2); // 1.5 rounds up
    expect(monthly(1)).toBe(0); // 0.08: a positive CTC can round to a zero base
  });

  it('takes the whole annual CTC on the annual basis', () => {
    expect(
      percentBase({ feeCtcBasis: null, annualCtcPaise: 1_000_001 }),
    ).toEqual({ paise: 1_000_001, missing: null });
  });
});

describe('sourcingAmount and clientSourcing, edges', () => {
  it('lets a flat amount win over a share set beside it, whatever the CTC', () => {
    expect(
      sourcingAmount(
        { paise: 250_000, basisPoints: 1000 },
        { annualCtcPaise: null, feeCtcBasis: null },
      ),
    ).toEqual({ paise: 250_000, missing: null });
  });

  it('takes the annual CTC on its own annual basis even when the input basis is monthly', () => {
    expect(
      sourcingAmount(
        { paise: null, basisPoints: 1000, ctcBasis: 'ANNUAL_CTC' },
        { annualCtcPaise: 1_200_000, feeCtcBasis: 'MONTHLY_CTC' },
      ),
    ).toEqual({ paise: 120_000, missing: null });
  });

  it('follows the input basis when its own basis is null or left out', () => {
    for (const ctcBasis of [null, undefined]) {
      expect(
        sourcingAmount(
          { paise: null, basisPoints: 2000, ctcBasis },
          {
            annualCtcPaise: null,
            feeCtcBasis: 'TAKE_HOME',
            monthlyTakeHomePaise: 50_000,
          },
        ),
      ).toEqual({ paise: 10_000, missing: null });
    }
  });

  it('names the take-home when its own take-home basis has none, even with an annual CTC', () => {
    expect(
      sourcingAmount(
        { paise: null, basisPoints: 1000, ctcBasis: 'TAKE_HOME' },
        { annualCtcPaise: 1_200_000, feeCtcBasis: null },
      ),
    ).toEqual({ paise: null, missing: 'MONTHLY_TAKE_HOME' });
  });

  it('reads a client whose sourcing basis is left out as null', () => {
    expect(
      clientSourcing({
        serviceType: 'PAYROLL_STAFFING',
        sourcingFeePaise: null,
        sourcingFeeBasisPoints: 500,
      }),
    ).toEqual({ paise: null, basisPoints: 500, ctcBasis: null });
  });
});

describe('expectedAmount, chain edges', () => {
  const fee = {
    jdFeePaise: null as number | null,
    clientFeePaise: null as number | null,
    jdApproved: true,
    feePercentBp: null as number | null,
    annualCtcPaise: 10_000_000 as number | null,
  };
  const terms = (over: Partial<CommercialTerms>): CommercialTerms => ({
    model: 'PERCENT_OF_CTC',
    feePaise: null,
    feeBasisPoints: null,
    minFeePaise: null,
    feeBase: null,
    slabs: [],
    milestones: [],
    ...over,
  });

  it('ignores an unapproved JD flat fee, percent and slabs together', () => {
    expect(
      expectedAmount({
        ...fee,
        jdApproved: false,
        jdFeePaise: 200_000,
        feePercentBp: 1000,
        jdSlabs: [{ upToCtcPaise: null, flatPaise: 7, basisPoints: null }],
        clientFeePaise: 300_000,
      }),
    ).toEqual({ amountPaise: 300_000, basis: 'CLIENT', missing: null });
  });

  it('skips the sourcing fee when the JD has its own flat fee', () => {
    expect(
      expectedAmount({
        ...fee,
        jdFeePaise: 200_000,
        sourcing: { paise: 90_000, basisPoints: null },
      }),
    ).toEqual({ amountPaise: 200_000, basis: 'JD_FLAT', missing: null });
  });

  it('treats empty and null JD slabs as none', () => {
    for (const jdSlabs of [[], null, undefined]) {
      expect(expectedAmount({ ...fee, jdSlabs, clientFeePaise: 5 })).toEqual({
        amountPaise: 5,
        basis: 'CLIENT',
        missing: null,
      });
    }
  });

  it('keeps the missing CTC named by a JD percent when its slabs have no CTC either', () => {
    expect(
      expectedAmount({
        ...fee,
        annualCtcPaise: null,
        feePercentBp: 1000,
        jdSlabs: [{ upToCtcPaise: null, flatPaise: 7, basisPoints: null }],
      }),
    ).toEqual({ amountPaise: null, basis: null, missing: 'OFFERED_CTC' });
  });

  it('prices a zero JD percent as no percent and goes on to the client fee', () => {
    expect(
      expectedAmount({ ...fee, feePercentBp: 0, clientFeePaise: 9 }),
    ).toEqual({ amountPaise: 9, basis: 'CLIENT', missing: null });
  });

  it('shows the sourcing basis with no amount when the share has no base, ignoring the client flat fee', () => {
    // Pinned: a sourcing fee that cannot be worked out does not fall back to the client's flat fee.
    expect(
      expectedAmount({
        ...fee,
        annualCtcPaise: null,
        clientFeePaise: 300_000,
        sourcing: { paise: null, basisPoints: 1000 },
      }),
    ).toEqual({
      amountPaise: null,
      basis: 'SOURCING',
      missing: 'OFFERED_CTC',
    });
  });

  it('prices client percent terms on the base and falls back to the flat fee only without a base', () => {
    const pct = terms({ feeBasisPoints: 1000 });
    expect(expectedAmount({ ...fee, clientTerms: pct })).toEqual({
      amountPaise: 1_000_000,
      basis: 'CLIENT_PERCENT',
      missing: null,
    });
    expect(
      expectedAmount({
        ...fee,
        annualCtcPaise: null,
        clientFeePaise: 300_000,
        clientTerms: pct,
      }),
    ).toEqual({ amountPaise: 300_000, basis: 'CLIENT', missing: null });
    expect(
      expectedAmount({ ...fee, annualCtcPaise: null, clientTerms: pct }),
    ).toEqual({
      amountPaise: null,
      basis: 'CLIENT_PERCENT',
      missing: 'OFFERED_CTC',
    });
  });

  it('names the take-home for client percent terms on a take-home basis with none entered', () => {
    expect(
      expectedAmount({
        ...fee,
        feeCtcBasis: 'TAKE_HOME',
        monthlyTakeHomePaise: null,
        clientTerms: terms({ feeBasisPoints: 1000 }),
      }),
    ).toEqual({
      amountPaise: null,
      basis: 'CLIENT_PERCENT',
      missing: 'MONTHLY_TAKE_HOME',
    });
  });

  it('uses the client flat fee for a flat model, and for a model the terms do not price', () => {
    for (const model of ['FLAT', 'PER_HEAD'] as const) {
      expect(
        expectedAmount({
          ...fee,
          clientFeePaise: 400_000,
          clientTerms: terms({ model }),
        }),
      ).toEqual({ amountPaise: 400_000, basis: 'CLIENT', missing: null });
    }
  });

  it('copies the JD percent missing value into a no-flat-fee result', () => {
    expect(
      expectedAmount({
        ...fee,
        annualCtcPaise: null,
        feePercentBp: 1000,
        feeCtcBasis: 'TAKE_HOME',
        monthlyTakeHomePaise: null,
      }),
    ).toEqual({
      amountPaise: null,
      basis: null,
      missing: 'MONTHLY_TAKE_HOME',
    });
  });
});

describe('expectedInvoice, replacement and reminder edges', () => {
  const input = {
    jdFeePaise: null as number | null,
    clientFeePaise: 5_000_000 as number | null,
    jdApproved: true,
    feePercentBp: null,
    annualCtcPaise: null,
    joiningDate: '2026-11-01',
    maturesOn: '2026-12-01',
    creditDays: 30,
    replacementDays: null as number | null,
    today: '2026-12-05',
  };

  it('ignores replacement days of an unapproved JD for the period and the hold', () => {
    const r = expectedInvoice({
      ...input,
      jdApproved: false,
      replacementDays: 90,
    });
    expect(r).toMatchObject({
      replacementEndsOn: null,
      replacementOpen: false,
      reminderOn: r.dueOn,
      reminderHeld: false,
    });
  });

  it('holds the reminder past the due day while the period is open, with replacement days from an approved JD', () => {
    const r = expectedInvoice({ ...input, replacementDays: 90 });
    expect(r.replacementEndsOn).not.toBeNull();
    expect(r.replacementOpen).toBe(true);
    expect(r.reminderOn > r.dueOn).toBe(true);
    expect(r.reminderHeld).toBe(true);
  });

  it('does not hold the reminder once today is the release day', () => {
    const held = expectedInvoice({ ...input, replacementDays: 90 });
    const later = expectedInvoice({
      ...input,
      replacementDays: 90,
      today: held.reminderOn,
    });
    expect(later.reminderOn).toBe(held.reminderOn);
    expect(later.reminderHeld).toBe(false);
  });

  it('counts a negative day to due once the due day is past', () => {
    expect(expectedInvoice({ ...input, today: '2027-01-02' }).daysToDue).toBe(
      -2,
    );
  });

  it('gives a zero day to due on the due day', () => {
    expect(expectedInvoice({ ...input, today: '2026-12-31' }).daysToDue).toBe(
      0,
    );
  });

  it('adds zero credit days so the due day is the invoice day', () => {
    expect(expectedInvoice({ ...input, creditDays: 0 })).toMatchObject({
      invoiceOn: '2026-12-01',
      dueOn: '2026-12-01',
    });
  });
});

describe('creditDaysFor and missingFeeInputMessage, edges', () => {
  it('keeps a zero from the JD or the client instead of passing it over', () => {
    expect(creditDaysFor(0, 20, 30)).toBe(0);
    expect(creditDaysFor(null, 0, 30)).toBe(0);
    expect(creditDaysFor(45, null, 30)).toBe(45);
  });

  it('names the candidate in the missing-CTC sentence', () => {
    expect(missingFeeInputMessage('OFFERED_CTC', 'Deepa')).toBe(
      'The fee for Deepa is worked out from the offered CTC, which is not on the joining. Enter it on the joining first.',
    );
    expect(missingFeeInputMessage('OFFERED_CTC')).toBe(
      'The fee is worked out from the offered CTC, which is not on the joining. Enter it on the joining first.',
    );
  });
});
