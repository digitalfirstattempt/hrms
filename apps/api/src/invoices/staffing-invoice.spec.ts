import type { CommercialTerms } from '@fa/shared';
import { percentText, planStaffingLines } from './staffing-invoice.js';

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
