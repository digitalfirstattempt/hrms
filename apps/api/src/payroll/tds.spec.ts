import { describe, expect, it } from 'vitest';
import {
  annualTax,
  monthlyTds,
  monthsLeftInYear,
  tdsLineName,
  type TaxRule,
} from './tds.js';
import { financialYearOf } from './deductions.js';

const rupees = (n: number) => n * 100;

/** Made-up rules for the tests: nothing here is a real rate. */
const RULE: TaxRule = {
  standardDeductionPaise: rupees(50_000),
  rebateLimitPaise: rupees(500_000),
  rebateMaxPaise: rupees(12_500),
  cessBasisPoints: 400,
  slabs: [
    { fromPaise: 0, rateBasisPoints: 0 },
    { fromPaise: rupees(300_000), rateBasisPoints: 500 },
    { fromPaise: rupees(600_000), rateBasisPoints: 1000 },
    { fromPaise: rupees(900_000), rateBasisPoints: 2000 },
  ],
};

describe('annualTax', () => {
  it('taxes each slab at its own rate, then adds the cess', () => {
    // taxable 950,000: 15,000 + 30,000 + 10,000 = 55,000; cess 2,200
    expect(annualTax(RULE, rupees(1_000_000))).toBe(rupees(57_200));
  });

  it('takes the standard deduction off first and never goes below 0', () => {
    expect(annualTax(RULE, rupees(40_000))).toBe(0);
    expect(annualTax(RULE, 0)).toBe(0);
  });

  it('applies the rebate up to its income limit, so a taxable income at the limit pays nothing', () => {
    // taxable exactly 500,000: slab tax 10,000 is under the 12,500 rebate
    expect(annualTax(RULE, rupees(550_000))).toBe(0);
  });

  it('gives no rebate once the taxable income is above the limit', () => {
    // taxable 550,000: 12,500 + cess 500
    expect(annualTax(RULE, rupees(600_000))).toBe(rupees(13_000));
  });

  it('holds the rebate to its largest amount', () => {
    const rule = { ...RULE, rebateMaxPaise: rupees(4_000) };
    // taxable 500,000: slab tax 10,000 less 4,000, cess 4% of 6,000 = 240
    expect(annualTax(rule, rupees(550_000))).toBe(rupees(6_240));
  });

  it('gives no rebate when the rule has no limit', () => {
    const rule = { ...RULE, rebateLimitPaise: 0, rebateMaxPaise: 0 };
    // slab tax 10,000, cess 400
    expect(annualTax(rule, rupees(550_000))).toBe(rupees(10_400));
  });

  it('rounds the slab tax and the cess half-up to the paisa, once', () => {
    const rule: TaxRule = {
      standardDeductionPaise: 0,
      rebateLimitPaise: 0,
      rebateMaxPaise: 0,
      cessBasisPoints: 400,
      slabs: [{ fromPaise: 0, rateBasisPoints: 1000 }],
    };
    // 10% of 1005 paise = 100.5 -> 101; cess 4% of 101 = 4.04 -> 4
    expect(annualTax(rule, 1005)).toBe(105);
    // 10% of 1004 paise = 100.4 -> 100; cess 4
    expect(annualTax(rule, 1004)).toBe(104);
  });

  it('treats the last slab as having no upper limit', () => {
    const rule: TaxRule = {
      standardDeductionPaise: 0,
      rebateLimitPaise: 0,
      rebateMaxPaise: 0,
      cessBasisPoints: 0,
      slabs: [
        { fromPaise: 0, rateBasisPoints: 0 },
        { fromPaise: 1000, rateBasisPoints: 3000 },
      ],
    };
    expect(annualTax(rule, 2_000_000_000)).toBe(
      Math.round(((2_000_000_000 - 1000) * 3000) / 10000),
    );
  });
});

describe('monthsLeftInYear', () => {
  it('counts the month itself, April to March', () => {
    expect(monthsLeftInYear('2026-04')).toBe(12);
    expect(monthsLeftInYear('2026-10')).toBe(6);
    expect(monthsLeftInYear('2026-12')).toBe(4);
    expect(monthsLeftInYear('2027-01')).toBe(3);
    expect(monthsLeftInYear('2027-03')).toBe(1);
  });
});

describe('monthlyTds', () => {
  const salary = rupees(100_000);
  const base = {
    rule: RULE,
    regularPayPaise: salary,
    monthPayPaise: salary,
  };

  it('spreads the tax on a full year evenly from April', () => {
    // 12 x 100,000 = 1,200,000: taxable 1,150,000 -> 95,000 + cess 3,800 = 98,800
    const april = monthlyTds({
      ...base,
      month: '2026-04',
      paidThisYearPaise: 0,
      tdsThisYearPaise: 0,
    });
    expect(april.projectedIncomePaise).toBe(rupees(1_200_000));
    expect(april.annualTaxPaise).toBe(rupees(98_800));
    expect(april.tdsPaise).toBe(823_333);
  });

  it('follows the pay so far: the same steady pay keeps the instalment', () => {
    const may = monthlyTds({
      ...base,
      month: '2026-05',
      paidThisYearPaise: salary,
      tdsThisYearPaise: 823_333,
    });
    expect(may.projectedIncomePaise).toBe(rupees(1_200_000));
    expect(may.tdsPaise).toBe(823_333);
  });

  it('projects a mid-year joiner from the joining month', () => {
    // joined October: 6 months at 100,000 = 600,000: taxable 550,000 -> 12,500 + cess 500 = 13,000
    const october = monthlyTds({
      ...base,
      month: '2026-10',
      paidThisYearPaise: 0,
      tdsThisYearPaise: 0,
    });
    expect(october.projectedIncomePaise).toBe(rupees(600_000));
    expect(october.annualTaxPaise).toBe(rupees(13_000));
    expect(october.tdsPaise).toBe(Math.round(rupees(13_000) / 6));
  });

  it('moves the rest of the year when the pay changes', () => {
    // paid 3 x 100,000 and taken 3 x 823,333; from July the pay is 150,000
    const july = monthlyTds({
      rule: RULE,
      month: '2026-07',
      paidThisYearPaise: 3 * salary,
      tdsThisYearPaise: 3 * 823_333,
      monthPayPaise: rupees(150_000),
      regularPayPaise: rupees(150_000),
    });
    // 300,000 + 9 x 150,000 = 1,650,000: taxable 1,600,000 -> 15,000 + 30,000 + 140,000 = 185,000 + cess 7,400
    expect(july.projectedIncomePaise).toBe(rupees(1_650_000));
    expect(july.annualTaxPaise).toBe(rupees(192_400));
    expect(july.tdsPaise).toBe(Math.round((rupees(192_400) - 3 * 823_333) / 9));
  });

  it('counts a one-off incentive in its month only, not in the months after', () => {
    const withIncentive = monthlyTds({
      ...base,
      month: '2026-11',
      paidThisYearPaise: 7 * salary,
      tdsThisYearPaise: 7 * 823_333,
      monthPayPaise: salary + rupees(60_000),
    });
    // 700,000 + 160,000 + 4 x 100,000 = 1,260,000
    expect(withIncentive.projectedIncomePaise).toBe(rupees(1_260_000));
    const without = monthlyTds({
      ...base,
      month: '2026-11',
      paidThisYearPaise: 7 * salary,
      tdsThisYearPaise: 7 * 823_333,
    });
    expect(withIncentive.tdsPaise).toBeGreaterThan(without.tdsPaise);
  });

  it('takes whatever is left in March', () => {
    const march = monthlyTds({
      ...base,
      month: '2027-03',
      paidThisYearPaise: 11 * salary,
      tdsThisYearPaise: 11 * 823_333,
    });
    expect(march.tdsPaise).toBe(rupees(98_800) - 11 * 823_333);
  });

  it('never goes below 0 when more was already taken than the year owes', () => {
    const result = monthlyTds({
      ...base,
      month: '2026-06',
      paidThisYearPaise: 2 * salary,
      tdsThisYearPaise: rupees(500_000),
    });
    expect(result.tdsPaise).toBe(0);
  });

  it('is 0 when the projected income is under the standard deduction', () => {
    const result = monthlyTds({
      rule: RULE,
      month: '2026-04',
      paidThisYearPaise: 0,
      tdsThisYearPaise: 0,
      monthPayPaise: rupees(3_000),
      regularPayPaise: rupees(3_000),
    });
    expect(result.annualTaxPaise).toBe(0);
    expect(result.tdsPaise).toBe(0);
  });
});

describe('tdsLineName', () => {
  it('names the regime on the payslip line', () => {
    expect(tdsLineName('NEW')).toBe('TDS (new regime)');
    expect(tdsLineName('OLD')).toBe('TDS (old regime)');
  });
});

{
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

  describe('Payroll: tax', () => {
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
  });
}
