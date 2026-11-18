import {
  NO_BILLING_MINIMUM as NO_MINIMUM,
  type CommercialTerms,
} from '@fa/shared';
import {
  carriedNoteAmount,
  percentText,
  planStaffingLines,
  type StaffingExtraInput,
} from './staffing-invoice.js';

const BASE: CommercialTerms = {
  model: 'PER_HEAD',
  feePaise: 200_000,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
};

const GROUPS = [
  {
    site: 'Mumbai',
    headcount: 3,
    grossPaise: 9_000_000,
    employerContributionsPaise: 1_000_000,
  },
  {
    site: 'Pune',
    headcount: 2,
    grossPaise: 5_000_000,
    employerContributionsPaise: 500_000,
  },
];

describe('planStaffingLines', () => {
  it('PER_HEAD: one fee line per site, rate times that site head count', () => {
    const plan = planStaffingLines(BASE, '2026-10', GROUPS, []);
    expect(plan?.lines.map((l) => [l.site, l.lineKind, l.amountPaise])).toEqual(
      [
        ['Mumbai', 'STAFFING_FEE', 600_000],
        ['Pune', 'STAFFING_FEE', 400_000],
      ],
    );
    expect(plan?.subtotalPaise).toBe(1_000_000);
    expect(plan?.headcount).toBe(5);
    expect(plan?.lines[0]?.description).toBe(
      'October 2026: service fee per head, 3 people',
    );
  });

  it('RETAINER: one line for the whole client whatever the sites', () => {
    const plan = planStaffingLines(
      { ...BASE, model: 'RETAINER', feePaise: 750_000 },
      '2026-10',
      GROUPS,
      [],
    );
    expect(plan?.lines).toHaveLength(1);
    expect(plan?.lines[0]).toMatchObject({
      site: null,
      amountPaise: 750_000,
      headcount: 5,
    });
    expect(plan?.subtotalPaise).toBe(750_000);
  });

  it('MARKUP on gross pay: a share per site, no pass-through line', () => {
    const plan = planStaffingLines(
      {
        ...BASE,
        model: 'MARKUP',
        feePaise: null,
        feeBasisPoints: 1000,
        feeBase: 'GROSS_PAY',
      },
      '2026-10',
      GROUPS,
      [],
    );
    expect(plan?.lines.map((l) => l.amountPaise)).toEqual([900_000, 500_000]);
    expect(plan?.passThroughPaise).toBe(0);
    expect(plan?.basePaise).toBe(14_000_000);
    expect(plan?.lines[0]?.description).toBe(
      'October 2026: markup 10% of gross pay',
    );
  });

  it('COST_PLUS: the employer cost passes through, then the margin, per site', () => {
    const plan = planStaffingLines(
      {
        ...BASE,
        model: 'COST_PLUS',
        feePaise: null,
        feeBasisPoints: 500,
        feeBase: 'EMPLOYER_COST',
      },
      '2026-10',
      GROUPS,
      [],
    );
    expect(plan?.lines.map((l) => [l.site, l.lineKind, l.amountPaise])).toEqual(
      [
        ['Mumbai', 'STAFFING_COST', 10_000_000],
        ['Mumbai', 'STAFFING_FEE', 500_000],
        ['Pune', 'STAFFING_COST', 5_500_000],
        ['Pune', 'STAFFING_FEE', 275_000],
      ],
    );
    expect(plan?.subtotalPaise).toBe(
      10_000_000 + 500_000 + 5_500_000 + 275_000,
    );
    expect(plan?.passThroughPaise).toBe(15_500_000);
  });

  it('adds signed adjustments after the sites and into the subtotal', () => {
    const plan = planStaffingLines(BASE, '2026-10', GROUPS, [
      { description: 'Credit for September', amountPaise: -150_000 },
      { description: 'Joining kit', amountPaise: 20_000 },
    ]);
    expect(
      plan?.lines.slice(-2).map((l) => [l.lineKind, l.amountPaise]),
    ).toEqual([
      ['ADJUSTMENT', -150_000],
      ['ADJUSTMENT', 20_000],
    ]);
    expect(plan?.adjustmentsPaise).toBe(-130_000);
    expect(plan?.subtotalPaise).toBe(870_000);
  });

  it('is null for a placement model and for terms that lack their rate', () => {
    expect(
      planStaffingLines({ ...BASE, model: 'FLAT' }, '2026-10', GROUPS, []),
    ).toBeNull();
    expect(
      planStaffingLines({ ...BASE, feePaise: null }, '2026-10', GROUPS, []),
    ).toBeNull();
  });
});

describe('percentText', () => {
  it('drops trailing zeros', () => {
    expect(percentText(500)).toBe('5%');
    expect(percentText(1250)).toBe('12.5%');
    expect(percentText(1)).toBe('0.01%');
  });
});

describe('planStaffingLines with minimum billing (T-896)', () => {
  it('tops up once over every site, not per site, as a labelled client line', () => {
    // 5 heads x 2,000 = 10,000 rupees; minimum 15,000 -> one top-up line of 5,000
    const plan = planStaffingLines(BASE, '2026-10', GROUPS, [], {
      minMonthlyPaise: 1_500_000,
      minHeadcount: null,
    });
    const last = plan?.lines.at(-1);
    expect(last).toMatchObject({
      lineKind: 'STAFFING_MINIMUM',
      title: 'Minimum monthly charge',
      site: null,
      amountPaise: 500_000,
    });
    expect(last?.description).toContain('INR 15,000');
    expect(plan?.minimumTopUpPaise).toBe(500_000);
    expect(plan?.subtotalPaise).toBe(1_500_000);
  });

  it('bills the head count commitment first, then the minimum on the total', () => {
    const plan = planStaffingLines(BASE, '2026-10', GROUPS, [], {
      minMonthlyPaise: 1_600_000,
      minHeadcount: 7,
    });
    expect(
      plan?.lines
        .filter((l) => l.lineKind === 'STAFFING_MINIMUM')
        .map((l) => [l.title, l.headcount, l.amountPaise]),
    ).toEqual([
      ['Committed head count', 2, 400_000],
      ['Minimum monthly charge', null, 200_000],
    ]);
    expect(plan?.subtotalPaise).toBe(1_600_000);
  });

  it('adds no line when the fee already passes the minimum', () => {
    const plan = planStaffingLines(BASE, '2026-10', GROUPS, [], {
      minMonthlyPaise: 900_000,
      minHeadcount: 4,
    });
    expect(plan?.lines.some((l) => l.lineKind === 'STAFFING_MINIMUM')).toBe(
      false,
    );
    expect(plan?.subtotalPaise).toBe(1_000_000);
  });

  it('compares COST_PLUS minimum with the margin, not the pass-through', () => {
    const terms: CommercialTerms = {
      ...BASE,
      model: 'COST_PLUS',
      feePaise: null,
      feeBasisPoints: 1000,
      feeBase: 'GROSS_PAY',
    };
    // margin = 10% of 14,000,000 = 1,400,000; pass-through = 15,500,000
    const plan = planStaffingLines(terms, '2026-10', GROUPS, [], {
      minMonthlyPaise: 2_000_000,
      minHeadcount: null,
    });
    expect(plan?.minimumTopUpPaise).toBe(600_000);
    expect(plan?.passThroughPaise).toBe(15_500_000);
  });
});

describe('planStaffingLines extras (T-906, D-388)', () => {
  const extra = (
    over: Partial<StaffingExtraInput> = {},
  ): StaffingExtraInput => ({
    id: 'e1',
    kind: 'OVERTIME',
    description: 'Night shift hours',
    employeeName: 'Deepa',
    costPaise: 100_001,
    treatment: 'MARKUP',
    markupBasisPoints: 1250,
    pureAgent: false,
    ...over,
  });

  it('a pure-agent reimbursement is listed at cost, outside GST value, and adds up with the rest (D-1135)', () => {
    const plan = planStaffingLines(BASE, '2026-10', GROUPS, [], undefined, [
      extra(),
      extra({
        id: 'e2',
        kind: 'REIMBURSEMENT',
        description: 'Uniforms',
        costPaise: 250_000,
        treatment: 'PASS_THROUGH',
        markupBasisPoints: null,
        pureAgent: true,
      }),
    ]);
    const line = plan?.lines.find((l) => l.pureAgent);
    expect(line?.amountPaise).toBe(250_000);
    expect(line?.description).toContain('pure agent, no GST');
    expect(plan?.exemptPaise).toBe(250_000);
    const withoutIt = planStaffingLines(
      BASE,
      '2026-10',
      GROUPS,
      [],
      undefined,
      [extra()],
    );
    expect(plan?.subtotalPaise).toBe((withoutIt?.subtotalPaise ?? 0) + 250_000);
    expect(withoutIt?.exemptPaise).toBe(0);
  });

  it('a markup extra bills cost plus the rounded markup and keeps both on the line', () => {
    const plan = planStaffingLines(BASE, '2026-10', GROUPS, [], undefined, [
      extra(),
    ]);
    const line = plan?.lines.find((l) => l.lineKind === 'STAFFING_EXTRA');
    // 100,001 x 12.5% = 12,500.125 -> 12,500
    expect(line).toMatchObject({
      title: 'Overtime',
      amountPaise: 112_501,
      costPaise: 100_001,
      markupBasisPoints: 1250,
    });
    expect(line?.description).toContain('plus 12.5% markup');
    expect(plan?.extrasCostPaise).toBe(100_001);
    expect(plan?.extrasMarkupPaise).toBe(12_500);
    expect(plan?.subtotalPaise).toBe(1_000_000 + 112_501);
  });

  it('a pass-through extra bills exactly its cost, at 0 basis points', () => {
    const plan = planStaffingLines(BASE, '2026-10', GROUPS, [], undefined, [
      extra({
        kind: 'REIMBURSEMENT',
        treatment: 'PASS_THROUGH',
        markupBasisPoints: null,
        employeeName: null,
      }),
    ]);
    const line = plan?.lines.find((l) => l.lineKind === 'STAFFING_EXTRA');
    expect(line).toMatchObject({
      amountPaise: 100_001,
      costPaise: 100_001,
      markupBasisPoints: 0,
    });
    expect(line?.description).toMatch(/at cost$/);
    expect(plan?.extrasMarkupPaise).toBe(0);
  });

  it('extras never count toward the monthly minimum', () => {
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      GROUPS,
      [],
      { minMonthlyPaise: 1_200_000, minHeadcount: null },
      [extra({ treatment: 'PASS_THROUGH', markupBasisPoints: null })],
    );
    expect(plan?.minimumTopUpPaise).toBe(200_000);
  });
});

describe('planStaffingLines for one site of a split month (T-910, D-406)', () => {
  const MIN = { minMonthlyPaise: 1_000_000, minHeadcount: null };
  /** The last site of the month: two people at the per-head rate. */
  const NASHIK = [GROUPS[1] as (typeof GROUPS)[number]];
  const split = (
    over: Partial<NonNullable<Parameters<typeof planStaffingLines>[6]>>,
  ) => ({
    otherHeadcount: 3,
    otherFeePaise: 600_000,
    billedCommitmentPaise: 0,
    billedTopUpPaise: 0,
    settles: true,
    ...over,
  });

  it('a site that does not complete the month bills its own fee and no minimum', () => {
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      NASHIK,
      [],
      MIN,
      [],
      split({ settles: false }),
    );
    expect(plan?.lines.map((l) => [l.lineKind, l.amountPaise])).toEqual([
      ['STAFFING_FEE', 400_000],
    ]);
    expect(plan?.minimumDeferred).toBe(true);
    expect(plan?.minimum).toBeNull();
    expect(plan?.subtotalPaise).toBe(400_000);
  });

  it('the invoice that completes the month tops up on the whole month, so the sites add up to the one invoice', () => {
    const min = { minMonthlyPaise: 1_500_000, minHeadcount: null };
    const whole = planStaffingLines(BASE, '2026-10', GROUPS, [], min);
    const last = planStaffingLines(
      BASE,
      '2026-10',
      NASHIK,
      [],
      min,
      [],
      split({}),
    );
    const first = planStaffingLines(
      BASE,
      '2026-10',
      [GROUPS[0] as (typeof GROUPS)[number]],
      [],
      min,
      [],
      split({ settles: false, otherHeadcount: 2, otherFeePaise: 400_000 }),
    );
    expect(whole?.subtotalPaise).toBe(1_500_000);
    expect(first?.subtotalPaise).toBe(600_000);
    expect(last?.lines.map((l) => [l.lineKind, l.amountPaise])).toEqual([
      ['STAFFING_FEE', 400_000],
      ['STAFFING_MINIMUM', 500_000],
    ]);
    expect((first?.subtotalPaise ?? 0) + (last?.subtotalPaise ?? 0)).toBe(
      whole?.subtotalPaise,
    );
  });

  it('bills only what an earlier invoice of the month did not already bill of the minimum', () => {
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      NASHIK,
      [],
      MIN,
      [],
      split({ billedTopUpPaise: 100_000 }),
    );
    // Month fee 1,000,000 is the minimum itself: nothing to top up, nothing billed twice.
    expect(plan?.minimumTopUpPaise).toBe(0);
    const short = planStaffingLines(
      BASE,
      '2026-10',
      NASHIK,
      [],
      { minMonthlyPaise: 2_000_000, minHeadcount: null },
      [],
      split({ billedTopUpPaise: 100_000 }),
    );
    // Whole month 1,000,000 against 2,000,000 is 1,000,000 short; 100,000 was billed already.
    expect(short?.minimumTopUpPaise).toBe(900_000);
  });

  it('with no minimum nothing is deferred and the result is the plain site invoice', () => {
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      NASHIK,
      [],
      NO_MINIMUM,
      [],
      split({ settles: false }),
    );
    expect(plan?.minimumDeferred).toBe(false);
    expect(plan?.subtotalPaise).toBe(400_000);
  });
});

describe('planStaffingLines with a quarterly commitment (T-1150, D-1133)', () => {
  // This month bills 5 heads x 2,000 = 1,000,000 paise of fee.
  const plan = (
    q: {
      commitmentPaise: number;
      billedFeePaise: number;
      alreadyTrueUpPaise: number;
    },
    minimum = NO_MINIMUM,
  ) => planStaffingLines(BASE, '2026-12', GROUPS, [], minimum, [], null, q);

  it('bills the quarter shortfall once, as a labelled line', () => {
    const p = plan({
      commitmentPaise: 4_000_000,
      billedFeePaise: 2_000_000,
      alreadyTrueUpPaise: 0,
    });
    const last = p?.lines.at(-1);
    expect(last).toMatchObject({
      lineKind: 'STAFFING_MINIMUM',
      title: 'Quarterly minimum true-up',
      amountPaise: 1_000_000,
    });
    expect(last?.description).toContain('INR 40,000');
    expect(p?.quarterTrueUpPaise).toBe(1_000_000);
    expect(p?.subtotalPaise).toBe(2_000_000);
  });

  it('bills nothing when earlier surplus covers the quarter', () => {
    const p = plan({
      commitmentPaise: 4_000_000,
      billedFeePaise: 3_500_000,
      alreadyTrueUpPaise: 0,
    });
    expect(p?.quarterTrueUpPaise).toBe(0);
    expect(p?.lines.some((l) => l.title.includes('Quarterly'))).toBe(false);
  });

  it('does not bill it twice when another invoice of the month already did', () => {
    const p = plan({
      commitmentPaise: 4_000_000,
      billedFeePaise: 2_000_000,
      alreadyTrueUpPaise: 1_000_000,
    });
    expect(p?.quarterTrueUpPaise).toBe(0);
  });

  it('counts the monthly top-up toward the quarter', () => {
    const p = plan(
      {
        commitmentPaise: 4_000_000,
        billedFeePaise: 2_000_000,
        alreadyTrueUpPaise: 0,
      },
      { minMonthlyPaise: 1_500_000, minHeadcount: null },
    );
    // fee 1,000,000 + top-up 500,000 + 2,000,000 billed = 3,500,000; shortfall 500,000
    expect(p?.minimumTopUpPaise).toBe(500_000);
    expect(p?.quarterTrueUpPaise).toBe(500_000);
  });
});

describe('planStaffingLines across a mid-month rate change (T-1017, D-1141)', () => {
  const NEW = { ...BASE, feePaise: 300_000 };
  const parts = [
    { terms: BASE, days: 15, from: '2026-10-01' },
    { terms: NEW, days: 16, from: '2026-10-16' },
  ];
  const plan = (p: typeof parts) =>
    planStaffingLines(
      BASE,
      '2026-10',
      GROUPS,
      [],
      undefined,
      [],
      null,
      null,
      p,
    );

  it('prices the first 15 days on the old rate and the rest on the new', () => {
    // Per head: (200000 * 15 + 300000 * 16) / 31 = 251612.9 per head; Mumbai 3 heads, Pune 2.
    expect(plan(parts)?.lines.map((l) => [l.site, l.amountPaise])).toEqual([
      ['Mumbai', 754_839],
      ['Pune', 503_226],
    ]);
    expect(plan(parts)?.lines[0]?.description).toBe(
      'October 2026: service fee per head, 3 people; rate changed from 16 Oct 2026, priced by days',
    );
  });

  it('lands between the old and the new whole-month fee', () => {
    const old = planStaffingLines(BASE, '2026-10', GROUPS, []);
    const next = planStaffingLines(NEW, '2026-10', GROUPS, []);
    const split = plan(parts)?.subtotalPaise ?? 0;
    expect(split).toBeGreaterThan(old?.subtotalPaise ?? 0);
    expect(split).toBeLessThan(next?.subtotalPaise ?? 0);
  });

  it('refuses days that do not fill the month', () => {
    expect(plan([parts[0]!, { ...parts[1]!, days: 10 }])).toBeNull();
  });
});

describe('carriedNoteAmount (T-1073)', () => {
  it('carries a debit note at its taxable value', () => {
    expect(
      carriedNoteAmount({
        kind: 'DEBIT',
        subtotalPaise: 30_000,
        totalPaise: 35_400,
        excessPaise: 0,
      }),
    ).toBe(30_000);
  });

  it('carries only the excess of a credit note, scaled to taxable value, negative', () => {
    expect(
      carriedNoteAmount({
        kind: 'CREDIT',
        subtotalPaise: 50_000,
        totalPaise: 59_000,
        excessPaise: 59_000,
      }),
    ).toBe(-50_000);
    expect(
      carriedNoteAmount({
        kind: 'CREDIT',
        subtotalPaise: 50_000,
        totalPaise: 59_000,
        excessPaise: 29_500,
      }),
    ).toBe(-25_000);
  });

  it('never carries zero', () => {
    expect(
      carriedNoteAmount({
        kind: 'CREDIT',
        subtotalPaise: 1,
        totalPaise: 100,
        excessPaise: 1,
      }),
    ).toBe(-1);
  });
});

describe('planStaffingLines with site rates (T-2074, D-2231)', () => {
  it('prices a site with its own per-head rate and the others at the contract price', () => {
    const groups = [
      { ...GROUPS[0]!, rate: { ratePaise: 250_000, rateBasisPoints: null } },
      GROUPS[1]!,
    ];
    const plan = planStaffingLines(BASE, '2026-10', groups, []);
    expect(plan?.lines.map((l) => [l.site, l.amountPaise])).toEqual([
      ['Mumbai', 750_000],
      ['Pune', 400_000],
    ]);
    expect(plan?.serviceFeePaise).toBe(1_150_000);
    expect(plan?.lines[0]?.description).toBe(
      'October 2026: service fee per head, 3 people, site rate',
    );
    expect(plan?.siteRates).toEqual([
      { site: 'Mumbai', ratePaise: 250_000, rateBasisPoints: null },
    ]);
  });

  it('takes a site percentage on a markup client, and ignores a rate of the wrong kind', () => {
    const markup: CommercialTerms = {
      ...BASE,
      model: 'MARKUP',
      feePaise: null,
      feeBasisPoints: 1000,
      feeBase: 'GROSS_PAY',
    };
    const plan = planStaffingLines(
      markup,
      '2026-10',
      [
        { ...GROUPS[0]!, rate: { ratePaise: null, rateBasisPoints: 500 } },
        { ...GROUPS[1]!, rate: { ratePaise: 1, rateBasisPoints: null } },
      ],
      [],
    );
    // 5% of ₹90,000 and the contract's 10% of ₹50,000.
    expect(plan?.lines.map((l) => l.amountPaise)).toEqual([450_000, 500_000]);
    expect(plan?.siteRates.map((r) => r.site)).toEqual(['Mumbai']);
  });
});
