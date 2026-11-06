import { describe, expect, it } from 'vitest';
import { settlementAmounts } from './deployment-settlement.js';

const pf = {
  id: 'pf',
  name: 'PF',
  kind: 'PERCENT_OF_GROSS' as const,
  value: 1200,
  capPaise: null,
  yearlyCapPaise: null,
};
const flat = {
  ...pf,
  id: 'fl',
  name: 'Fee',
  kind: 'FLAT_PAISE' as const,
  value: 50_000,
};
const base = {
  monthlySalaryPaise: 3_000_000,
  workedDays: 10,
  workingDays: 20,
  coveredByPayslip: false,
  unpaidHalfDays: 0,
  components: [],
};

describe('settlementAmounts (D-355)', () => {
  it('prorates the salary over working days, half-up', () => {
    const r = settlementAmounts(base);
    expect(r.salaryDuePaise).toBe(1_500_000);
    expect(r.netPaise).toBe(1_500_000);
    const odd = settlementAmounts({
      ...base,
      monthlySalaryPaise: 100_001,
      workedDays: 1,
      workingDays: 3,
    });
    expect(odd.salaryDuePaise).toBe(33_334);
  });

  it('takes unpaid leave and deductions off, and net adds up', () => {
    const r = settlementAmounts({
      ...base,
      unpaidHalfDays: 2,
      components: [pf, flat],
    });
    expect(r.unpaidLeavePaise).toBe(150_000);
    expect(r.lines).toEqual([
      { name: 'PF', amountPaise: 180_000 },
      { name: 'Fee', amountPaise: 50_000 },
    ]);
    expect(r.deductionsPaise).toBe(230_000);
    expect(r.netPaise).toBe(1_500_000 - 150_000 - 230_000);
  });

  it('holds deductions to the pay left, never negative', () => {
    const r = settlementAmounts({
      ...base,
      monthlySalaryPaise: 100_000,
      workedDays: 1,
      workingDays: 20,
      components: [flat, flat],
    });
    expect(r.salaryDuePaise).toBe(5_000);
    expect(r.deductionsPaise).toBe(5_000);
    expect(r.netPaise).toBe(0);
  });

  it('is zero when a payslip covers the month or the month has no working day', () => {
    expect(
      settlementAmounts({ ...base, coveredByPayslip: true, components: [pf] })
        .netPaise,
    ).toBe(0);
    expect(
      settlementAmounts({ ...base, workingDays: 0, workedDays: 0 })
        .salaryDuePaise,
    ).toBe(0);
  });

  it('never pays more than the monthly salary', () => {
    expect(settlementAmounts({ ...base, workedDays: 30 }).salaryDuePaise).toBe(
      3_000_000,
    );
  });
});
