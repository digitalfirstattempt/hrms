import { BadRequestException } from '@nestjs/common';
import {
  annualTax,
  monthlyTds,
  monthsLeftInYear,
  tdsLineName,
  type TaxRule,
} from './../src/payroll/tds.js';
import { componentsFor, financialYearOf } from './../src/payroll/deductions.js';
import {
  employerContributionBreakdown,
  roundEmployerCost,
  type EmployerContributionRule,
} from './../src/payroll/employer-contributions.js';
import {
  mondaysOfMonth,
  shareOfMonth,
  weekShareOf,
} from './../src/payroll/month-share.js';
import {
  epfoEcrFile,
  esicContributionSheet,
  type StatutoryLayoutRow,
} from './../src/payroll/statutory-layouts.js';
import { statutoryReturnCsv } from './../src/payroll/statutory-csv.js';
import {
  unpaidHalfDaysIn,
  unpaidLeaveAmount,
  workingDaysIn,
} from './../src/payroll/unpaid-leave.js';

const rule: TaxRule = {
  standardDeductionPaise: 7_500_000,
  rebateLimitPaise: 120_000_000,
  rebateMaxPaise: 6_000_000,
  cessBasisPoints: 400,
  slabs: [
    { fromPaise: 0, rateBasisPoints: 0 },
    { fromPaise: 30_000_000, rateBasisPoints: 500 },
    { fromPaise: 70_000_000, rateBasisPoints: 1000 },
  ],
};

describe('Payroll: pure rules (e2e suite)', () => {
  it('taxes a year slab by slab, with the rebate only within its limit and none when it is off', () => {
    expect(annualTax(rule, 0)).toBe(0);
    expect(annualTax(rule, 5_000_000)).toBe(0);
    // Inside the rebate limit: the slab tax is rebated away.
    expect(annualTax(rule, 100_000_000)).toBe(0);
    // Above it: slab tax plus cess.
    const high = annualTax(rule, 200_000_000);
    expect(high).toBeGreaterThan(0);
    const noRebate = annualTax({ ...rule, rebateLimitPaise: 0 }, 100_000_000);
    expect(noRebate).toBeGreaterThan(0);
    expect(
      annualTax({ ...rule, rebateMaxPaise: 1_000 }, 100_000_000),
    ).toBeGreaterThan(0);
    expect(tdsLineName('NEW')).toMatch(/^TDS \(/);
  });

  it('counts the months left in the financial year from April to March', () => {
    expect(monthsLeftInYear('2026-04')).toBe(12);
    expect(monthsLeftInYear('2027-01')).toBe(3);
    expect(monthsLeftInYear('2027-03')).toBe(1);
    expect(financialYearOf('2027-03')).toEqual({
      start: '2026-04-01',
      end: '2027-04-01',
    });
    expect(financialYearOf('2026-04')).toEqual({
      start: '2026-04-01',
      end: '2027-04-01',
    });
  });

  it('spreads the tax left over the months left and never goes below zero', () => {
    const input = {
      rule,
      month: '2026-10',
      paidThisYearPaise: 60_000_000,
      tdsThisYearPaise: 0,
      monthPayPaise: 20_000_000,
      regularPayPaise: 20_000_000,
    };
    const first = monthlyTds(input);
    expect(first.projectedIncomePaise).toBe(
      60_000_000 + 20_000_000 + 5 * 20_000_000,
    );
    expect(first.tdsPaise).toBeGreaterThan(0);
    const over = monthlyTds({
      ...input,
      tdsThisYearPaise: first.annualTaxPaise + 100,
    });
    expect(over.tdsPaise).toBe(0);
  });

  it('applies a deduction by role and type, and a person’s override beats it', () => {
    const base = {
      kind: 'FLAT_PAISE' as const,
      value: 100,
      capPaise: null,
      yearlyCapPaise: null,
    };
    const comps = [
      { id: 'a', ...base, appliesToRoles: [], appliesToEmployeeTypes: [] },
      {
        id: 'b',
        ...base,
        appliesToRoles: ['MANAGER' as const],
        appliesToEmployeeTypes: [],
      },
      {
        id: 'c',
        ...base,
        appliesToRoles: [],
        appliesToEmployeeTypes: ['INTERN' as const],
      },
      { id: 'd', ...base, appliesToRoles: [], appliesToEmployeeTypes: [] },
      { id: 'e', ...base, appliesToRoles: [], appliesToEmployeeTypes: [] },
    ];
    const person = {
      role: 'RECRUITER' as const,
      employeeType: 'FULL_TIME' as const,
    };
    expect(componentsFor(comps, person).map((c) => c.id)).toEqual([
      'a',
      'd',
      'e',
    ]);
    const overrides = [
      {
        componentId: 'a',
        exempt: true,
        kind: null,
        value: null,
        capPaise: null,
      },
      {
        componentId: 'b',
        exempt: false,
        kind: 'PERCENT_OF_GROSS' as const,
        value: 500,
        capPaise: 9,
      },
      // An override with no rate falls back to the component's own applicability.
      {
        componentId: 'd',
        exempt: false,
        kind: null,
        value: null,
        capPaise: null,
      },
    ];
    const result = componentsFor(comps, person, overrides);
    expect(result.map((c) => c.id)).toEqual(['b', 'd', 'e']);
    expect(result[0]).toMatchObject({
      kind: 'PERCENT_OF_GROSS',
      value: 500,
      capPaise: 9,
    });
    expect(
      componentsFor(comps, { role: 'MANAGER', employeeType: 'INTERN' }).map(
        (c) => c.id,
      ),
    ).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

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

  it('shares a month across its Mondays so the weeks add up, and refuses a day that is not a Monday', () => {
    const mondays = mondaysOfMonth('2026-03-15');
    expect(mondays).toHaveLength(5);
    expect(weekShareOf('2026-03-09')).toEqual({ index: 1, weeks: 5 });
    expect(() => weekShareOf('2026-03-10')).toThrow('is not a Monday');
    const parts = Array.from({ length: 5 }, (_, index) =>
      shareOfMonth(1003, { index, weeks: 5 }),
    );
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1003);
    expect(parts[4]).toBe(203);
  });

  it('counts unpaid leave inside a period, across its edges, and takes it off pay without passing the salary', () => {
    const rules = {
      weeklyOffs: [0],
      holidays: new Map([['2026-03-04', 'Holi']]),
    };
    expect(workingDaysIn('2026-03-01', '2026-03-31', rules)).toBe(25);
    const leave = (
      startDate: string,
      endDate: string,
      startHalf = false,
      endHalf = false,
      halfDays = 4,
    ) => ({
      startDate,
      endDate,
      startHalf,
      endHalf,
      halfDays,
    });
    expect(
      unpaidHalfDaysIn(
        [leave('2026-02-10', '2026-02-12')],
        '2026-03-01',
        '2026-03-31',
        rules,
      ),
    ).toBe(0);
    expect(
      unpaidHalfDaysIn(
        [leave('2026-04-10', '2026-04-12')],
        '2026-03-01',
        '2026-03-31',
        rules,
      ),
    ).toBe(0);
    expect(
      unpaidHalfDaysIn(
        [leave('2026-03-10', '2026-03-11')],
        '2026-03-01',
        '2026-03-31',
        rules,
      ),
    ).toBe(4);
    // Starts before the month: only the March part counts, with today's rules.
    expect(
      unpaidHalfDaysIn(
        [leave('2026-02-27', '2026-03-02', true, false)],
        '2026-03-01',
        '2026-03-31',
        rules,
      ),
    ).toBe(2);
    // Runs past the month end, and the half-day end only counts when it is the request's own last day.
    expect(
      unpaidHalfDaysIn(
        [leave('2026-03-30', '2026-04-02', false, true)],
        '2026-03-01',
        '2026-03-31',
        rules,
      ),
    ).toBe(4);
    expect(
      unpaidHalfDaysIn(
        [
          leave('2026-03-30', '2026-03-31', false, false),
          leave('2026-03-02', '2026-03-02'),
        ],
        '2026-03-01',
        '2026-03-31',
        rules,
      ),
    ).toBe(8);
    expect(unpaidLeaveAmount(3_000_000, 0, 25)).toBe(0);
    expect(unpaidLeaveAmount(3_000_000, 4, 0)).toBe(0);
    expect(unpaidLeaveAmount(3_000_000, 4, 25)).toBe(240_000);
    expect(unpaidLeaveAmount(3_000_000, 1000, 25)).toBe(3_000_000);
  });

  it('writes the portal files, refusing people the portals would reject, and the statutory returns with and without ids', () => {
    const row = (
      over: Partial<StatutoryLayoutRow> = {},
    ): StatutoryLayoutRow => ({
      name: 'Deepa #One\r\n',
      wagesPaise: 3_000_050,
      unpaidHalfDays: 3,
      pfPaise: 180_000,
      esicPaise: 0,
      employeePfPaise: 180_000,
      uan: '100200300400',
      esicNumber: '1234567890',
      ...over,
    });
    const ecr = epfoEcrFile('2026-03', [
      row(),
      row({ pfPaise: 0, name: 'Skipped' }),
    ]);
    expect(ecr.split('#~#')[0]).toBe('100200300400');
    expect(ecr).toContain('Deepa One');
    expect(ecr.endsWith('\r\n')).toBe(true);
    expect(epfoEcrFile('2026-03', [])).toBe('');
    expect(() => epfoEcrFile('2026-03', [row({ uan: null })])).toThrow(
      BadRequestException,
    );
    expect(() => epfoEcrFile('2026-03', [row({ employeePfPaise: 0 })])).toThrow(
      /Employee PF/,
    );
    const many = Array.from({ length: 7 }, (_, i) =>
      row({ name: `Deepa ${i}`, uan: null }),
    );
    expect(() => epfoEcrFile('2026-03', many)).toThrow(/and 2 more/);

    const sheet = esicContributionSheet('2026-03', [
      row({ esicPaise: 5_000 }),
      row({ esicPaise: 5_000, unpaidHalfDays: 70, name: 'Away' }),
      row({ esicPaise: 0, name: 'Out' }),
    ]);
    expect(sheet).toContain('1234567890,"Deepa #One');
    expect(sheet).toMatch(/Away,0,30001,1,/);
    expect(() =>
      esicContributionSheet('2026-03', [
        row({ esicPaise: 1, esicNumber: '12' }),
      ]),
    ).toThrow(/10-digit/);
    expect(() =>
      esicContributionSheet('2026-03', [
        row({ esicPaise: 1, esicNumber: null }),
      ]),
    ).toThrow(/10-digit/);

    const plain = statutoryReturnCsv('2026-03', [
      { name: 'Deepa', email: 'd@example.test', pfPaise: 100, esicPaise: 50 },
    ]);
    expect(plain).not.toContain('UAN');
    expect(plain).toContain('2026-03,Total,,1.00,0.50,1.50');
    const withIds = statutoryReturnCsv(
      '2026-03',
      [
        {
          name: 'Deepa',
          email: 'd@example.test',
          pfPaise: 100,
          esicPaise: 50,
          uan: '1',
          esicNumber: '2',
        },
        {
          name: 'Deepa Two',
          email: 'e@example.test',
          pfPaise: 0,
          esicPaise: 0,
        },
      ],
      true,
    );
    expect(withIds).toContain('UAN,ESIC number');
    expect(withIds).toContain(',1,2,');
  });
});
