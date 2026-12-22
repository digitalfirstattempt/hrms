import { describe, expect, it } from 'vitest';
import { NOTHING_SETTLED } from '../payroll/settled-pay.js';
import { noticeShortfall, settlementAmounts } from './deployment-settlement.js';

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
  unpaidLeaveDeducts: true,
  overtimePaise: 0,
  settled: NOTHING_SETTLED,
  components: [],
  earningComponents: [],
  incentivesPaise: 0,
  paidThisYear: new Map<string, number>(),
  tax: null,
  noticePeriodDays: null,
  noticeGivenOn: null,
  lastWorkingDay: '2026-11-10',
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
      { seriesId: 'pf', name: 'PF', amountPaise: 180_000 },
      { seriesId: 'fl', name: 'Fee', amountPaise: 50_000 },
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

  it('takes no deduction again when a payslip covers the month and only incentives are owed (T-2507)', () => {
    const r = settlementAmounts({
      ...base,
      coveredByPayslip: true,
      components: [flat],
      incentivesPaise: 100_000,
      overtimePaise: 7_000,
    });
    expect(r.lines).toEqual([]);
    expect(r.earningLines).toEqual([]);
    expect(r.netPaise).toBe(100_000);
  });

  it('takes a flat and a capped deduction once when another settlement of the month took them (T-2507)', () => {
    const capped = { ...pf, id: 'cap', name: 'PF', capPaise: 120_000 };
    const r = settlementAmounts({
      ...base,
      components: [capped, flat],
      settled: {
        ...NOTHING_SETTLED,
        through: '2026-11-05',
        days: 5,
        salaryPaise: 750_000,
        taken: new Map([
          ['cap', 90_000],
          ['fl', 50_000],
        ]),
      },
    });
    expect(r.lines).toEqual([
      { seriesId: 'cap', name: 'PF', amountPaise: 30_000 },
    ]);
  });

  it('records unpaid leave and takes nothing off when the cycle policy pays it (T-2507)', () => {
    const r = settlementAmounts({
      ...base,
      unpaidHalfDays: 4,
      unpaidLeaveDeducts: false,
    });
    expect(r.unpaidLeavePaise).toBe(0);
    expect(r.netPaise).toBe(1_500_000);
  });

  it('takes the leave an earlier settlement could not take from its small pay (T-2507)', () => {
    const r = settlementAmounts({
      ...base,
      settled: {
        ...NOTHING_SETTLED,
        through: '2026-11-02',
        days: 1,
        salaryPaise: 150_000,
        leaveHalfDays: 4,
        leaveOwedPaise: 150_000,
      },
    });
    expect(r.unpaidLeavePaise).toBe(150_000);
  });

  it('pays overtime as an earning line of its own, only when there is some (T-2507)', () => {
    const r = settlementAmounts({ ...base, overtimePaise: 43_056 });
    expect(r.earningLines).toEqual([{ name: 'Overtime', amountPaise: 43_056 }]);
    expect(r.earningsPaise).toBe(43_056);
    expect(r.netPaise).toBe(1_543_056);
    expect(settlementAmounts(base).earningLines).toEqual([]);
  });

  it('never pays more than the monthly salary', () => {
    expect(settlementAmounts({ ...base, workedDays: 30 }).salaryDuePaise).toBe(
      3_000_000,
    );
  });

  it('adds the notice shortfall: days short x daily salary, shown with its parts', () => {
    const r = settlementAmounts({
      ...base,
      noticePeriodDays: 30,
      noticeGivenOn: '2026-10-21',
    });
    // served 20 days (21 Oct to 10 Nov), short 10, daily 3,000,000 / 30
    expect(r.noticeShortDays).toBe(10);
    expect(r.dailySalaryPaise).toBe(100_000);
    expect(r.noticeShortfallPaise).toBe(1_000_000);
    expect(r.netPaise).toBe(1_500_000 - 1_000_000);
  });

  it('has no shortfall when the notice is served or none is stored', () => {
    const served = settlementAmounts({
      ...base,
      noticePeriodDays: 30,
      noticeGivenOn: '2026-10-11',
    });
    expect(served.noticeShortDays).toBe(0);
    expect(served.noticeShortfallPaise).toBe(0);
    expect(settlementAmounts(base).noticeShortfallPaise).toBe(0);
  });

  it('counts the whole notice as short when none was given, and holds it to the pay left', () => {
    const r = settlementAmounts({ ...base, noticePeriodDays: 30 });
    expect(r.noticeShortDays).toBe(30);
    expect(r.noticeShortfallPaise).toBe(1_500_000);
    expect(r.netPaise).toBe(0);
    expect(
      noticeShortfall({
        monthlySalaryPaise: 3_000_000,
        noticePeriodDays: 30,
        noticeGivenOn: null,
        lastWorkingDay: '2026-11-10',
      }).fullPaise,
    ).toBe(3_000_000);
  });

  it('takes the shortfall after deductions and the identity holds', () => {
    const r = settlementAmounts({
      ...base,
      components: [pf],
      noticePeriodDays: 5,
    });
    expect(r.deductionsPaise).toBe(180_000);
    expect(r.noticeShortfallPaise).toBe(500_000);
    expect(r.netPaise).toBe(
      r.salaryDuePaise -
        r.unpaidLeavePaise -
        r.deductionsPaise -
        r.noticeShortfallPaise,
    );
  });

  it('adds earnings pro-rated by days and the approved incentives', () => {
    const hra = {
      id: 'hra',
      name: 'HRA',
      kind: 'PERCENT_OF_GROSS' as const,
      value: 1000,
      capPaise: null,
    };
    const r = settlementAmounts({
      ...base,
      earningComponents: [hra],
      incentivesPaise: 200_000,
    });
    expect(r.earningLines).toEqual([{ name: 'HRA', amountPaise: 150_000 }]);
    expect(r.earningsPaise).toBe(150_000);
    expect(r.netPaise).toBe(1_500_000 + 150_000 + 200_000);
    const covered = settlementAmounts({
      ...base,
      coveredByPayslip: true,
      earningComponents: [hra],
      incentivesPaise: 200_000,
    });
    expect(covered.earningsPaise).toBe(0);
    expect(covered.netPaise).toBe(200_000);
  });

  it('holds a yearly-capped deduction to what the year has left', () => {
    const capped = { ...pf, yearlyCapPaise: 100_000 };
    const r = settlementAmounts({
      ...base,
      components: [capped],
      paidThisYear: new Map([['pf', 70_000]]),
    });
    expect(r.lines).toEqual([
      { seriesId: 'pf', name: 'PF', amountPaise: 30_000 },
    ]);
  });

  it('takes the TDS true-up on the year paid so far plus this pay', () => {
    const rule = {
      standardDeductionPaise: 0,
      rebateLimitPaise: 0,
      rebateMaxPaise: 0,
      cessBasisPoints: 0,
      slabs: [
        { fromPaise: 0, rateBasisPoints: 0 },
        { fromPaise: 10_000_000, rateBasisPoints: 1000 },
      ],
    };
    const r = settlementAmounts({
      ...base,
      tax: { rule, paidThisYearPaise: 10_000_000, tdsThisYearPaise: 50_000 },
    });
    // tax on 1,00,00,000 + 15,00,000 pay = 10% of 15,00,000 = 150,000; 50,000 already taken
    expect(r.tdsPaise).toBe(100_000);
    expect(r.netPaise).toBe(1_500_000 - 100_000);
  });

  it('refunds TDS the payslips over-withheld', () => {
    const rule = {
      standardDeductionPaise: 0,
      rebateLimitPaise: 0,
      rebateMaxPaise: 0,
      cessBasisPoints: 0,
      slabs: [
        { fromPaise: 0, rateBasisPoints: 0 },
        { fromPaise: 10_000_000, rateBasisPoints: 1000 },
      ],
    };
    const r = settlementAmounts({
      ...base,
      tax: { rule, paidThisYearPaise: 10_000_000, tdsThisYearPaise: 400_000 },
    });
    // tax on the year so far is 150,000; 400,000 was taken, so 250,000 comes back
    expect(r.tdsPaise).toBe(-250_000);
    expect(r.netPaise).toBe(1_500_000 + 250_000);
  });
});
