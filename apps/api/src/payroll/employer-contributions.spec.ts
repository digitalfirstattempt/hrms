import { WHOLE_MONTH } from './month-share.js';
import type { EmployerContributionRule } from './employer-contributions.js';
import {
  agencyCostPaise,
  computeEmployerContributions as compute,
  employerContributionBreakdown,
  roundEmployerCost,
} from './employer-contributions.js';

const NO_TERMS = {
  appliesToEmployeeTypes: [],
  wageCeilingPaise: null,
  ceilingRule: 'CAP_BASE',
  wageBase: 'GROSS',
  rounding: 'PAISE_HALF_UP',
} as const;

/** Every existing case is a FULL_TIME person. */
const computeEmployerContributions = <C extends EmployerContributionRule>(
  components: readonly C[],
  gross: number,
) => compute(components, gross, 'FULL_TIME');

const flat = (id: string, value: number) => ({
  id,
  kind: 'FLAT_PAISE' as const,
  value,
  capPaise: null,
  ...NO_TERMS,
});
const percent = (
  id: string,
  value: number,
  capPaise: number | null = null,
) => ({
  id,
  kind: 'PERCENT_OF_GROSS' as const,
  value,
  capPaise,
  ...NO_TERMS,
});

describe('computeEmployerContributions', () => {
  it('is empty with no components', () => {
    expect(computeEmployerContributions([], 1_000_000)).toEqual({
      lines: [],
      totalPaise: 0,
    });
  });

  it('works out a percentage of gross and a flat amount, in order', () => {
    const result = computeEmployerContributions(
      [percent('pf', 1200), flat('fee', 5_000)],
      5_000_000,
    );
    expect(result.lines.map((l) => [l.component.id, l.amountPaise])).toEqual([
      ['pf', 600_000],
      ['fee', 5_000],
    ]);
    expect(result.totalPaise).toBe(605_000);
  });

  it('holds a percentage to its monthly cap', () => {
    const result = computeEmployerContributions(
      [percent('pf', 1200, 180_000)],
      5_000_000,
    );
    expect(result.totalPaise).toBe(180_000);
  });

  it('rounds half up to the paisa and writes no line for 0', () => {
    expect(
      computeEmployerContributions([percent('a', 1)], 5_050).lines[0]
        .amountPaise,
    ).toBe(1);
    expect(computeEmployerContributions([percent('a', 1)], 40).lines).toEqual(
      [],
    );
  });
});

const rule = (over: Partial<EmployerContributionRule>) => ({
  kind: 'PERCENT_OF_GROSS' as const,
  value: 1200,
  capPaise: null,
  ...NO_TERMS,
  ...over,
});

describe('employerContributionBreakdown (T-900)', () => {
  it('works a CAP_BASE ceiling on the wage up to it (provident fund)', () => {
    const pf = rule({ wageCeilingPaise: 1_500_000, ceilingRule: 'CAP_BASE' });
    expect(employerContributionBreakdown(pf, 5_000_000, 'FULL_TIME')).toEqual({
      basePaise: 1_500_000,
      amountPaise: 180_000,
      skipped: null,
    });
    expect(
      employerContributionBreakdown(pf, 1_000_000, 'FULL_TIME'),
    ).toMatchObject({
      basePaise: 1_000_000,
      amountPaise: 120_000,
    });
  });

  it('owes nothing above an EXEMPT_ABOVE ceiling and rounds ESIC up to the rupee', () => {
    const esic = rule({
      value: 325,
      wageCeilingPaise: 2_100_000,
      ceilingRule: 'EXEMPT_ABOVE',
      rounding: 'RUPEE_UP',
    });
    expect(
      employerContributionBreakdown(esic, 2_100_001, 'FULL_TIME'),
    ).toMatchObject({
      amountPaise: 0,
      skipped: 'ABOVE_CEILING',
    });
    // 3.25% of 20,001.00 = 650.0325 -> 651.00
    expect(
      employerContributionBreakdown(esic, 2_000_100, 'FULL_TIME').amountPaise,
    ).toBe(65_100);
    // The wage exactly at the ceiling is in.
    expect(
      employerContributionBreakdown(esic, 2_100_000, 'FULL_TIME').amountPaise,
    ).toBe(68_300);
  });

  it('skips a person whose employee type is not listed; none listed = everyone', () => {
    const interns = rule({ appliesToEmployeeTypes: ['INTERN'] });
    expect(
      employerContributionBreakdown(interns, 1_000_000, 'FULL_TIME'),
    ).toMatchObject({
      amountPaise: 0,
      skipped: 'EMPLOYEE_TYPE',
    });
    expect(
      employerContributionBreakdown(interns, 1_000_000, 'INTERN').amountPaise,
    ).toBe(120_000);
    expect(
      employerContributionBreakdown(rule({}), 1_000_000, 'INTERN').amountPaise,
    ).toBe(120_000);
  });

  it('applies the cap after the rounding and names a zero amount', () => {
    const capped = rule({ rounding: 'RUPEE_UP', capPaise: 50_050 });
    expect(
      employerContributionBreakdown(capped, 5_000_000, 'FULL_TIME').amountPaise,
    ).toBe(50_050);
    expect(
      employerContributionBreakdown(rule({ value: 1 }), 40, 'FULL_TIME'),
    ).toMatchObject({
      amountPaise: 0,
      skipped: 'ZERO',
    });
  });

  it('lets a flat amount skip above a ceiling', () => {
    const flatFee = rule({
      kind: 'FLAT_PAISE',
      value: 50_000,
      wageCeilingPaise: 2_100_000,
      ceilingRule: 'EXEMPT_ABOVE',
    });
    expect(
      employerContributionBreakdown(flatFee, 2_000_000, 'FULL_TIME')
        .amountPaise,
    ).toBe(50_000);
    expect(
      employerContributionBreakdown(flatFee, 2_100_001, 'FULL_TIME')
        .amountPaise,
    ).toBe(0);
  });

  it('rounds by each rule', () => {
    expect(roundEmployerCost(12_350, 'PAISE_HALF_UP')).toBe(12_350);
    expect(roundEmployerCost(12_350, 'RUPEE_NEAREST')).toBe(12_400);
    expect(roundEmployerCost(12_349, 'RUPEE_NEAREST')).toBe(12_300);
    expect(roundEmployerCost(12_301, 'RUPEE_UP')).toBe(12_400);
    expect(roundEmployerCost(12_399, 'RUPEE_DOWN')).toBe(12_300);
    expect(roundEmployerCost(12_300, 'RUPEE_UP')).toBe(12_300);
  });
});

describe('agencyCostPaise', () => {
  it('is gross plus earnings plus employer contributions', () => {
    expect(
      agencyCostPaise({
        grossPaise: 5_000_000,
        earningsPaise: 100_000,
        unpaidLeavePaise: 0,
        employerContributionsPaise: 605_000,
      }),
    ).toBe(5_705_000);
  });

  it('takes off the pay not paid for unpaid leave (D-084)', () => {
    expect(
      agencyCostPaise({
        grossPaise: 5_000_000,
        earningsPaise: 100_000,
        unpaidLeavePaise: 200_000,
        employerContributionsPaise: 605_000,
      }),
    ).toBe(5_505_000);
  });

  it('is gross alone when nothing else applies', () => {
    expect(
      agencyCostPaise({
        grossPaise: 5_000_000,
        earningsPaise: 0,
        unpaidLeavePaise: 0,
        employerContributionsPaise: 0,
      }),
    ).toBe(5_000_000);
  });
});

describe('wage base (T-1101, D-1120)', () => {
  const onBasic = { ...percent('pf', 1200), wageBase: 'BASIC' as const };

  it('works a basic-wage cost on the basic, and a gross cost on the gross', () => {
    const rule = employerContributionBreakdown(
      onBasic,
      5_000_000,
      'FULL_TIME',
      2_000_000,
    );
    expect(rule).toMatchObject({ basePaise: 2_000_000, amountPaise: 240_000 });
    expect(
      employerContributionBreakdown(
        percent('pf', 1200),
        5_000_000,
        'FULL_TIME',
        2_000_000,
      ).amountPaise,
    ).toBe(600_000);
  });

  it('falls back to the gross when no basic is set', () => {
    expect(
      employerContributionBreakdown(onBasic, 5_000_000, 'FULL_TIME')
        .amountPaise,
    ).toBe(600_000);
  });

  it('applies the ceiling to the basic wage', () => {
    const capped = { ...onBasic, wageCeilingPaise: 1_500_000 };
    expect(
      employerContributionBreakdown(capped, 5_000_000, 'FULL_TIME', 2_000_000)
        .basePaise,
    ).toBe(1_500_000);
  });

  it('computeEmployerContributions passes the basic through, with the week share', () => {
    const result = compute(
      [onBasic],
      5_000_000,
      'FULL_TIME',
      WHOLE_MONTH,
      2_000_000,
    );
    expect(result.totalPaise).toBe(240_000);
  });
});

{
  describe('Payroll: employer contributions', () => {
    it('rounds an employer cost every way and says why a cost is nothing', () => {
      expect(roundEmployerCost(12_349, 'PAISE_HALF_UP')).toBe(12_349);
      expect(roundEmployerCost(12_350, 'RUPEE_NEAREST')).toBe(12_400);
      expect(roundEmployerCost(12_301, 'RUPEE_UP')).toBe(12_400);
      expect(roundEmployerCost(12_399, 'RUPEE_DOWN')).toBe(12_300);
      const pf: EmployerContributionRule = {
        kind: 'PERCENT_OF_GROSS',
        value: 1200,
        capPaise: null,
        appliesToEmployeeTypes: [],
        wageCeilingPaise: 1_500_000,
        ceilingRule: 'CAP_BASE',
        wageBase: 'GROSS',
        rounding: 'RUPEE_DOWN',
      };
      expect(
        employerContributionBreakdown(pf, 4_000_000, 'FULL_TIME'),
      ).toMatchObject({
        basePaise: 1_500_000,
        amountPaise: 180_000,
        skipped: null,
      });
      expect(
        employerContributionBreakdown(
          { ...pf, capPaise: 100_000 },
          4_000_000,
          'FULL_TIME',
        ).amountPaise,
      ).toBe(100_000);
      expect(
        employerContributionBreakdown(
          { ...pf, appliesToEmployeeTypes: ['INTERN'] },
          1,
          'FULL_TIME',
        ),
      ).toMatchObject({ skipped: 'EMPLOYEE_TYPE', amountPaise: 0 });
      expect(
        employerContributionBreakdown(
          { ...pf, ceilingRule: 'EXEMPT_ABOVE' },
          4_000_000,
          'FULL_TIME',
        ),
      ).toMatchObject({ skipped: 'ABOVE_CEILING' });
      expect(employerContributionBreakdown(pf, 50, 'FULL_TIME')).toMatchObject({
        amountPaise: 0,
        skipped: 'ZERO',
      });
      expect(
        employerContributionBreakdown(
          { ...pf, wageBase: 'BASIC' },
          4_000_000,
          'FULL_TIME',
          500_000,
        ),
      ).toMatchObject({ basePaise: 500_000 });
      expect(
        employerContributionBreakdown(
          { ...pf, wageBase: 'BASIC' },
          4_000_000,
          'FULL_TIME',
          null,
        ),
      ).toMatchObject({ basePaise: 1_500_000 });
    });
  });
}
