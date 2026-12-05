import type { CommercialTerms } from '@fa/shared';
import { describe, expect, it } from 'vitest';
import {
  clientSourcing,
  creditDaysFor,
  expectedAmount,
  expectedInvoice,
  type FeeCtcBasis,
  missingFeeInputMessage,
  percentBase,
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
  });
});
