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

describe('planStaffingLines: supplementary invoice (T-1203)', () => {
  const EXTRA: StaffingExtraInput = {
    id: 'x1',
    kind: 'OVERTIME',
    description: 'Night shift',
    employeeName: null,
    costPaise: 10_000,
    treatment: 'PASS_THROUGH',
    markupBasisPoints: null,
    pureAgent: false,
  };

  it('carries only the approved extra: no retainer line, no fee, no minimum', () => {
    const plan = planStaffingLines(
      { ...BASE, model: 'RETAINER', feePaise: 750_000 },
      '2026-10',
      [],
      [],
      NO_MINIMUM,
      [EXTRA],
      null,
      null,
      [],
      true,
    );
    expect(plan?.lines.map((l) => l.lineKind)).toEqual(['STAFFING_EXTRA']);
    expect(plan).toMatchObject({
      serviceFeePaise: 0,
      subtotalPaise: 10_000,
      commitmentPaise: 0,
      minimumTopUpPaise: 0,
      quarterTrueUpPaise: 0,
      minimum: null,
      minimumDeferred: false,
    });
  });

  it('still prices the retainer on a normal invoice of the same terms', () => {
    const plan = planStaffingLines(
      { ...BASE, model: 'RETAINER', feePaise: 750_000 },
      '2026-10',
      GROUPS,
      [],
      NO_MINIMUM,
      [EXTRA],
    );
    expect(plan?.lines.map((l) => l.lineKind)).toEqual([
      'STAFFING_FEE',
      'STAFFING_EXTRA',
    ]);
    expect(plan?.subtotalPaise).toBe(760_000);
  });
});

describe('planStaffingLines: unpriceable terms', () => {
  it('is null when a rate part has a different fee model than the terms', () => {
    const retainer: CommercialTerms = {
      ...BASE,
      model: 'RETAINER',
      feePaise: 100,
    };
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      GROUPS,
      [],
      NO_MINIMUM,
      [],
      null,
      null,
      [
        { terms: BASE, days: 15, from: '2026-10-01' },
        { terms: retainer, days: 16, from: '2026-10-16' },
      ],
    );
    expect(plan).toBeNull();
  });

  it('is null when the subtotal passes the safe integer range', () => {
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      [],
      [
        { description: 'big', amountPaise: Number.MAX_SAFE_INTEGER },
        { description: 'bigger', amountPaise: 10 },
      ],
    );
    expect(plan).toBeNull();
  });

  it('prices a subtotal at exactly the safe integer limit', () => {
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      [],
      [{ description: 'big', amountPaise: Number.MAX_SAFE_INTEGER }],
    );
    expect(plan?.subtotalPaise).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('planStaffingLines: fee line descriptions', () => {
  const percent = (over: Partial<CommercialTerms>): CommercialTerms => ({
    ...BASE,
    feePaise: null,
    feeBasisPoints: 500,
    ...over,
  });

  it.each(['COST_PLUS', 'MARKUP'] as const)(
    'cannot price a %s fee with no fee base (so the "of cost" wording is never printed)',
    (model) => {
      expect(
        planStaffingLines(
          percent({ model, feeBase: null }),
          '2026-01',
          GROUPS,
          [],
        ),
      ).toBeNull();
    },
  );

  it('describes a COST_PLUS fee as a margin on the employer cost', () => {
    const plan = planStaffingLines(
      percent({ model: 'COST_PLUS', feeBase: 'EMPLOYER_COST' }),
      '2026-01',
      GROUPS,
      [],
    );
    const fee = plan?.lines.find((l) => l.lineKind === 'STAFFING_FEE');
    expect(fee?.description).toBe(
      'January 2026: margin 5% of gross pay plus employer contributions',
    );
  });

  it('names the fee base in lower case on a markup', () => {
    const plan = planStaffingLines(
      percent({ model: 'MARKUP', feeBasisPoints: 1000, feeBase: 'GROSS_PAY' }),
      '2026-10',
      GROUPS,
      [],
    );
    expect(plan?.lines[0]?.description).toBe(
      'October 2026: markup 10% of gross pay',
    );
  });

  it('says one person for a head count of one and 0 people for none', () => {
    const one = planStaffingLines(
      BASE,
      '2026-10',
      [{ ...GROUPS[0]!, headcount: 1 }],
      [],
    );
    expect(one?.lines[0]?.description).toBe(
      'October 2026: service fee per head, 1 person',
    );
    const none = planStaffingLines(
      BASE,
      '2026-10',
      [{ ...GROUPS[0]!, headcount: 0 }],
      [],
    );
    // A site of nobody is priced at zero, so it has no fee line at all.
    expect(none?.lines).toEqual([]);
    expect(none?.subtotalPaise).toBe(0);
  });

  it('lists a split month by the days each rate applied from', () => {
    const later: CommercialTerms = { ...BASE, feePaise: 300_000 };
    const plan = planStaffingLines(
      later,
      '2026-10',
      [GROUPS[1]!],
      [],
      NO_MINIMUM,
      [],
      null,
      null,
      [
        { terms: BASE, days: 15, from: '2026-10-01' },
        { terms: later, days: 16, from: '2026-10-16' },
      ],
    );
    expect(plan?.lines[0]?.description).toContain(
      'rate changed from 16 Oct 2026, priced by days',
    );
  });
});

describe('planStaffingLines: site rates that change nothing', () => {
  it('ignores a per-head rate on a markup contract: no site rate label and no siteRates entry', () => {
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
      [{ ...GROUPS[0]!, rate: { ratePaise: 1, rateBasisPoints: null } }],
      [],
    );
    expect(plan?.siteRates).toEqual([]);
    expect(plan?.lines[0]?.description).toBe(
      'October 2026: markup 10% of gross pay',
    );
  });

  it('still lists a site at its own rate when nobody is billable there', () => {
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      [
        {
          ...GROUPS[0]!,
          headcount: 0,
          grossPaise: 0,
          employerContributionsPaise: 0,
          rate: { ratePaise: 250_000, rateBasisPoints: null },
        },
      ],
      [],
    );
    expect(plan?.lines).toEqual([]);
    expect(plan?.siteRates).toEqual([
      { site: 'Mumbai', ratePaise: 250_000, rateBasisPoints: null },
    ]);
  });
});

describe('planStaffingLines: minimum on one site of a split month', () => {
  const MIN = { minMonthlyPaise: 3_000_000, minHeadcount: null };
  const NASHIK = [GROUPS[1]!];
  const split = (over: object) => ({
    otherHeadcount: 3,
    otherFeePaise: 600_000,
    billedCommitmentPaise: 0,
    billedTopUpPaise: 0,
    settles: true,
    ...over,
  });

  it('floors what an earlier invoice billed at zero, with no line, when it billed the whole top-up', () => {
    // Whole month: 5 heads, fee 1,000,000, so the top-up to 3,000,000 is 2,000,000.
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      NASHIK,
      [],
      MIN,
      [],
      split({ billedTopUpPaise: 2_500_000 }),
    );
    expect(plan?.minimumTopUpPaise).toBe(0);
    expect(plan?.lines.some((l) => l.title === 'Minimum monthly charge')).toBe(
      false,
    );
    expect(plan?.minimumOverbilledPaise).toBe(500_000);
  });

  it('subtracts what earlier invoices billed of the top-up', () => {
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      NASHIK,
      [],
      MIN,
      [],
      split({ billedTopUpPaise: 500_000 }),
    );
    expect(plan?.minimumTopUpPaise).toBe(1_500_000);
    expect(plan?.minimumOverbilledPaise).toBe(0);
  });

  it('reports no overbilling while the minimum is deferred, and no minimum block', () => {
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      NASHIK,
      [],
      MIN,
      [],
      split({ settles: false, billedTopUpPaise: 9_000_000 }),
    );
    expect(plan).toMatchObject({
      minimumDeferred: true,
      minimumOverbilledPaise: 0,
      commitmentPaise: 0,
      minimumTopUpPaise: 0,
      minimum: null,
    });
  });

  it('is not deferred, and shows no minimum block, when the client has no minimum', () => {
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
    expect(plan?.minimum).toBeNull();
  });

  it('bills the head count commitment on the settling invoice less what was billed, never below zero', () => {
    const heads = { minMonthlyPaise: null, minHeadcount: 10 };
    // Whole month: 5 heads against 10, 5 short at 2,000 each = 1,000,000.
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      NASHIK,
      [],
      heads,
      [],
      split({ billedCommitmentPaise: 400_000 }),
    );
    expect(plan?.commitmentPaise).toBe(600_000);
    expect(
      plan?.lines.find((l) => l.title === 'Committed head count'),
    ).toMatchObject({
      amountPaise: 600_000,
      headcount: 5,
    });
    const over = planStaffingLines(
      BASE,
      '2026-10',
      NASHIK,
      [],
      heads,
      [],
      split({ billedCommitmentPaise: 1_500_000 }),
    );
    expect(over?.commitmentPaise).toBe(0);
    expect(over?.lines.some((l) => l.title === 'Committed head count')).toBe(
      false,
    );
  });

  it('holds the quarter true-up on a site invoice that does not complete the month, and bills it on the one that does', () => {
    const quarter = {
      commitmentPaise: 9_000_000,
      billedFeePaise: 0,
      alreadyTrueUpPaise: 0,
    };
    const held = planStaffingLines(
      BASE,
      '2026-12',
      NASHIK,
      [],
      NO_MINIMUM,
      [],
      split({ settles: false }),
      quarter,
    );
    expect(held?.quarterTrueUpPaise).toBe(0);
    expect(
      held?.lines.some((l) => l.title === 'Quarterly minimum true-up'),
    ).toBe(false);
    const billed = planStaffingLines(
      BASE,
      '2026-12',
      NASHIK,
      [],
      NO_MINIMUM,
      [],
      split({ settles: true }),
      quarter,
    );
    // This site's fee is 400,000 of the 9,000,000 commitment.
    expect(billed?.quarterTrueUpPaise).toBe(8_600_000);
  });

  it('adds the true-up line once, and no line when the quarter is covered', () => {
    const quarter = {
      commitmentPaise: 100_000,
      billedFeePaise: 60_000,
      alreadyTrueUpPaise: 0,
    };
    const plan = planStaffingLines(
      BASE,
      '2026-12',
      [],
      [],
      NO_MINIMUM,
      [],
      null,
      quarter,
    );
    expect(
      plan?.lines.filter((l) => l.title === 'Quarterly minimum true-up'),
    ).toEqual([
      expect.objectContaining({
        lineKind: 'STAFFING_MINIMUM',
        amountPaise: 40_000,
      }),
    ]);
    const covered = planStaffingLines(
      BASE,
      '2026-12',
      [],
      [],
      NO_MINIMUM,
      [],
      null,
      { ...quarter, billedFeePaise: 100_000 },
    );
    expect(covered?.lines).toEqual([]);
  });
});

describe('planStaffingLines: extras and adjustments', () => {
  const EXTRA: StaffingExtraInput = {
    id: 'x1',
    kind: 'REIMBURSEMENT',
    description: 'Train fare',
    employeeName: 'Deepa',
    costPaise: 33_333,
    treatment: 'MARKUP',
    markupBasisPoints: 1250,
    pureAgent: false,
  };

  it('describes a markup extra with the cost, the percentage and the markup, and the person', () => {
    const plan = planStaffingLines(BASE, '2026-10', [], [], NO_MINIMUM, [
      EXTRA,
    ]);
    // 12.5% of 33,333 = 4,166.625 -> 4,167 paise.
    expect(plan?.lines[0]?.description).toBe(
      'October 2026: Train fare, Deepa, cost INR 333.33 plus 12.5% markup INR 41.67',
    );
    expect(plan?.lines[0]).toMatchObject({
      amountPaise: 33_333 + 4_167,
      costPaise: 33_333,
      markupBasisPoints: 1250,
      pureAgent: false,
    });
    expect(plan?.extrasMarkupPaise).toBe(4_167);
    expect(plan?.exemptPaise).toBe(0);
  });

  it('says at cost for a pass-through and names the pure agent, with no GST, when it is one', () => {
    const at = {
      ...EXTRA,
      treatment: 'PASS_THROUGH' as const,
      markupBasisPoints: null,
      employeeName: null,
    };
    const plain = planStaffingLines(BASE, '2026-10', [], [], NO_MINIMUM, [at]);
    expect(plain?.lines[0]?.description).toBe(
      'October 2026: Train fare, at cost',
    );
    expect(plain?.lines[0]?.markupBasisPoints).toBe(0);
    const agent = planStaffingLines(BASE, '2026-10', [], [], NO_MINIMUM, [
      { ...at, pureAgent: true },
    ]);
    expect(agent?.lines[0]?.description).toBe(
      'October 2026: Train fare, at cost, as a pure agent, no GST',
    );
    expect(agent?.exemptPaise).toBe(33_333);
  });

  it('titles an adjustment, and a carried note keeps its note id', () => {
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      [],
      [
        { description: 'Credit', amountPaise: -500 },
        { description: 'Debit note carried', amountPaise: 900, noteId: 'n1' },
      ],
    );
    expect(plan?.lines[0]).toMatchObject({
      title: 'Adjustment',
      lineKind: 'ADJUSTMENT',
    });
    expect(plan?.lines[0]).not.toHaveProperty('noteId');
    expect(plan?.lines[1]).toMatchObject({
      title: 'Note carried',
      noteId: 'n1',
    });
    expect(plan?.adjustmentsPaise).toBe(400);
    expect(plan?.subtotalPaise).toBe(400);
  });
});

describe('percentText and the amounts it prints', () => {
  it.each([
    [1250, '12.5%'],
    [500, '5%'],
    [1, '0.01%'],
    [12345, '123.45%'],
    [0, '0%'],
  ])('%i basis points is %s', (bp, text) => {
    expect(percentText(bp)).toBe(text);
  });
});

describe('carriedNoteAmount: boundaries', () => {
  it('is -1, never 0, when the scaled excess rounds to nothing', () => {
    expect(
      carriedNoteAmount({
        kind: 'CREDIT',
        subtotalPaise: 1,
        totalPaise: 118_000,
        excessPaise: 1,
      }),
    ).toBe(-1);
  });

  it('scales a credit note excess back to taxable value', () => {
    expect(
      carriedNoteAmount({
        kind: 'CREDIT',
        subtotalPaise: 100_000,
        totalPaise: 118_000,
        excessPaise: 59_000,
      }),
    ).toBe(-50_000);
  });

  it('carries a debit note at its subtotal whatever the excess', () => {
    expect(
      carriedNoteAmount({
        kind: 'DEBIT',
        subtotalPaise: 50_000,
        totalPaise: 59_000,
        excessPaise: 0,
      }),
    ).toBe(50_000);
  });
});

describe('planStaffingLines: unpriceable fee and minimum', () => {
  it('is null when a retainer has no price to quote', () => {
    expect(
      planStaffingLines(
        { ...BASE, model: 'RETAINER', feePaise: null },
        '2026-10',
        GROUPS,
        [],
      ),
    ).toBeNull();
  });

  it('is null when a site has no price to quote', () => {
    expect(
      planStaffingLines({ ...BASE, feePaise: null }, '2026-10', GROUPS, []),
    ).toBeNull();
  });

  it('is null when the head count commitment is too large to bill', () => {
    expect(
      planStaffingLines(
        { ...BASE, feePaise: 2_000_000_000 },
        '2026-10',
        [
          {
            site: 'Mumbai',
            headcount: 0,
            grossPaise: 0,
            employerContributionsPaise: 0,
          },
        ],
        [],
        { minMonthlyPaise: null, minHeadcount: 100_000 },
      ),
    ).toBeNull();
  });

  it('names the retainer paid apart when a minimum top-up nets it off', () => {
    // 5 heads x 2,000 = 10,000 rupees fee; minimum 15,000 less the 3,000 retainer paid apart -> top-up 2,000.
    const plan = planStaffingLines(BASE, '2026-10', GROUPS, [], {
      minMonthlyPaise: 1_500_000,
      minHeadcount: null,
      retainerPaise: 300_000,
    });
    const top = plan?.lines.find((l) => l.title === 'Minimum monthly charge');
    expect(top?.amountPaise).toBe(200_000);
    expect(top?.description).toBe(
      'October 2026: top-up to the minimum of INR 15,000, less the retainer of INR 3,000',
    );
    expect(plan?.minimumTopUpPaise).toBe(200_000);
    expect(plan?.minimum?.retainerPaise).toBe(300_000);
  });

  it('prints no retainer text when none is netted off', () => {
    const plan = planStaffingLines(BASE, '2026-10', GROUPS, [], {
      minMonthlyPaise: 1_500_000,
      minHeadcount: null,
      retainerPaise: null,
    });
    const top = plan?.lines.find((l) => l.title === 'Minimum monthly charge');
    expect(top?.description).not.toContain('retainer');
  });

  it('adds no top-up when the retainer alone reaches the minimum', () => {
    const plan = planStaffingLines(BASE, '2026-10', GROUPS, [], {
      minMonthlyPaise: 1_500_000,
      minHeadcount: null,
      retainerPaise: 5_000_000,
    });
    expect(plan?.minimumTopUpPaise).toBe(0);
    expect(plan?.lines.some((l) => l.lineKind === 'STAFFING_MINIMUM')).toBe(
      false,
    );
  });
});

describe('carriedNoteAmount: guards', () => {
  const credit = (over: Partial<Parameters<typeof carriedNoteAmount>[0]>) => ({
    kind: 'CREDIT' as const,
    subtotalPaise: 10_000,
    totalPaise: 11_800,
    excessPaise: 1_180,
    ...over,
  });

  it('never returns NaN for a credit note whose total is zero: it carries -1', () => {
    const amount = carriedNoteAmount(
      credit({ totalPaise: 0, subtotalPaise: 0, excessPaise: 0 }),
    );
    expect(Number.isNaN(amount)).toBe(false);
    expect(amount).toBe(-1);
  });

  it('carries the whole subtotal, negative, when the excess is the whole total', () => {
    expect(carriedNoteAmount(credit({ excessPaise: 11_800 }))).toBe(-10_000);
  });

  it('rounds a third of a paisa down and still carries -1', () => {
    expect(
      carriedNoteAmount(
        credit({ excessPaise: 1, subtotalPaise: 1, totalPaise: 3 }),
      ),
    ).toBe(-1);
  });

  it('rounds a half paisa up', () => {
    // 3 * 1 / 2 = 1.5 -> 2
    expect(
      carriedNoteAmount(
        credit({ excessPaise: 3, subtotalPaise: 1, totalPaise: 2 }),
      ),
    ).toBe(-2);
  });

  it('takes a debit note at its subtotal even when its total is zero', () => {
    expect(
      carriedNoteAmount({
        kind: 'DEBIT',
        subtotalPaise: 10_000,
        totalPaise: 0,
        excessPaise: 0,
      }),
    ).toBe(10_000);
  });
});

describe('planStaffingLines: description and price edges', () => {
  const extra = (over: Partial<StaffingExtraInput>): StaffingExtraInput => ({
    id: 'x',
    kind: 'OVERTIME',
    description: 'Night hours',
    employeeName: null,
    costPaise: 100_000,
    treatment: 'MARKUP',
    markupBasisPoints: null,
    pureAgent: false,
    ...over,
  });

  it('says at cost for a markup extra with no basis points, and not the markup wording', () => {
    const plan = planStaffingLines(BASE, '2026-10', [], [], NO_MINIMUM, [
      extra({}),
    ]);
    expect(plan?.lines[0]?.description).toBe(
      'October 2026: Night hours, at cost',
    );
    expect(plan?.lines[0]?.markupBasisPoints).toBe(0);
  });

  it('prints a zero-markup basis-points extra with the markup wording when the treatment is MARKUP and points are 0', () => {
    const plan = planStaffingLines(BASE, '2026-10', [], [], NO_MINIMUM, [
      extra({ markupBasisPoints: 0 }),
    ]);
    expect(plan?.lines[0]?.description).toBe(
      'October 2026: Night hours, cost INR 1,000 plus 0% markup INR 0',
    );
    expect(plan?.lines[0]?.amountPaise).toBe(100_000);
  });

  it('exempts only the pure-agent cost, not the markup of another extra', () => {
    const plan = planStaffingLines(BASE, '2026-10', [], [], NO_MINIMUM, [
      extra({ treatment: 'PASS_THROUGH', pureAgent: true, costPaise: 10_000 }),
      extra({ id: 'y', markupBasisPoints: 1000, costPaise: 10_000 }),
    ]);
    expect(plan?.exemptPaise).toBe(10_000);
    expect(plan?.extrasCostPaise).toBe(20_000);
    expect(plan?.extrasMarkupPaise).toBe(1_000);
    expect(plan?.subtotalPaise).toBe(21_000);
  });

  it('prices a month with one rate part exactly as a month with none', () => {
    const one = planStaffingLines(
      BASE,
      '2026-10',
      GROUPS,
      [],
      NO_MINIMUM,
      [],
      null,
      null,
      [{ terms: BASE, days: 31, from: '2026-10-01' }],
    );
    const none = planStaffingLines(BASE, '2026-10', GROUPS, []);
    expect(one).toEqual(none);
    expect(one?.lines[0]?.description).not.toContain('rate changed');
  });

  it('bills no fee line, and no subtotal, for a retainer of zero', () => {
    const plan = planStaffingLines(
      { ...BASE, model: 'RETAINER', feePaise: 0 },
      '2026-10',
      GROUPS,
      [],
    );
    expect(plan?.lines).toEqual([]);
    expect(plan?.serviceFeePaise).toBe(0);
    expect(plan?.subtotalPaise).toBe(0);
  });

  it('is null for a flat model before any pricing, even with groups', () => {
    expect(
      planStaffingLines({ ...BASE, model: 'FLAT' }, '2026-10', GROUPS, []),
    ).toBeNull();
  });

  it('says the quarter true-up needs a settling invoice: a site invoice that is not the last bills none', () => {
    const plan = planStaffingLines(
      BASE,
      '2026-10',
      GROUPS,
      [],
      NO_MINIMUM,
      [],
      {
        otherHeadcount: 1,
        otherFeePaise: 0,
        billedCommitmentPaise: 0,
        billedTopUpPaise: 0,
        settles: false,
      },
      { commitmentPaise: 90_000_000, billedFeePaise: 0, alreadyTrueUpPaise: 0 },
    );
    expect(plan?.quarterTrueUpPaise).toBe(0);
    expect(
      plan?.lines.some((l) => l.title === 'Quarterly minimum true-up'),
    ).toBe(false);
  });
});
