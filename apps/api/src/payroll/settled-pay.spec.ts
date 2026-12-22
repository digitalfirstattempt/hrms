import { monthEndOf, toDbDate } from '../common/date-only.js';
import { settlementAmounts } from '../employees/deployment-settlement.js';
import { WHOLE_MONTH } from './month-share.js';
import { payslipAmounts } from './payslip-amounts.js';
import { readFrom } from './period-reads.js';
import {
  addTaken,
  daysPaidAgain,
  leaveTakenOff,
  NOTHING_SETTLED,
  partOfMonth,
  settledPay,
  settlementCostPaise,
  settlementCostSql,
  type SettledRow,
} from './settled-pay.js';
import { unpaidLeaveAmount, workingDaysIn } from './unpaid-leave.js';

const at = (day: string) => new Date(`${day}T00:00:00.000Z`);
const rules = { weeklyOffs: [0], holidays: new Map<string, string>() };

const settled = (over: Partial<SettledRow> = {}): SettledRow => ({
  id: 's1',
  userId: 'a',
  month: at('2026-11-01'),
  lastWorkingDay: at('2026-11-10'),
  coveredByPayslip: false,
  monthlySalaryPaise: 2_500_000,
  workedDays: 8,
  workingDays: 25,
  salaryDuePaise: 800_000,
  earningsPaise: 0,
  incentivesPaise: 0,
  unpaidLeaveHalfDays: 0,
  unpaidLeavePaise: 0,
  deductionLines: [],
  tdsPaise: 0,
  ...over,
});

describe('one month paid in parts comes to the month paid once (T-2507)', () => {
  // A salary, an allowance and a leave day that do not divide evenly by the days.
  const SALARY = 20_000_033;
  const allowance = {
    id: 'hra',
    name: 'Deepa allowance',
    kind: 'FLAT_PAISE' as const,
    value: 100_001,
    capPaise: null,
  };
  const component = {
    capPaise: null as number | null,
    yearlyCapPaise: null as number | null,
  };
  const components = [
    {
      ...component,
      id: 'pf',
      name: 'Deepa PF',
      kind: 'PERCENT_OF_GROSS' as const,
      value: 1200,
      capPaise: 180_000,
    },
    {
      ...component,
      id: 'pt',
      name: 'Deepa PT',
      kind: 'FLAT_PAISE' as const,
      value: 20_000,
    },
    {
      ...component,
      id: 'fund',
      name: 'Deepa fund',
      kind: 'PERCENT_OF_GROSS' as const,
      value: 333,
    },
    {
      ...component,
      id: 'year',
      name: 'Deepa yearly',
      kind: 'FLAT_PAISE' as const,
      value: 50_000,
      yearlyCapPaise: 240_000,
    },
  ];
  const paidThisYear = new Map([['year', 210_000]]);
  const rule = {
    standardDeductionPaise: 7_500_000,
    rebateLimitPaise: 0,
    rebateMaxPaise: 0,
    cessBasisPoints: 400,
    slabs: [
      { fromPaise: 0, rateBasisPoints: 0 },
      { fromPaise: 40_000_000, rateBasisPoints: 500 },
      { fromPaise: 80_000_000, rateBasisPoints: 1000 },
      { fromPaise: 120_000_000, rateBasisPoints: 1500 },
    ],
  };

  interface Totals {
    days: number;
    gross: number;
    earnings: number;
    leaveHalfDays: number;
    leave: number;
    deductions: Record<string, number>;
    tds: number;
  }

  /** One month of a person who took one unpaid day on the 3rd and one on the 24th, paid by exits and then a run. */
  function pay(month: string, exits: string[], run: 'run' | 'none'): Totals {
    const first = `${month}-01`;
    const monthEnd = monthEndOf(first);
    const workingDays = workingDaysIn(first, monthEnd, rules);
    // What the year paid and took before the month: 22,00,000.00 a month since April, tax held evenly.
    const months = month === '2027-03' ? 11 : 7;
    const before = {
      paidThisYearPaise: months * SALARY,
      tdsThisYearPaise: months * 1_800_000,
    };
    const leaveUpTo = (day: string) =>
      [3, 24].filter((d) => d <= Number(day.slice(8))).length * 2;
    const rows: SettledRow[] = [];
    const total: Totals = {
      days: 0,
      gross: 0,
      earnings: 0,
      leaveHalfDays: 0,
      leave: 0,
      deductions: {},
      tds: 0,
    };
    const take = (series: string, paise: number) => {
      total.deductions[series] = (total.deductions[series] ?? 0) + paise;
    };
    for (const last of exits) {
      const { month: now, takenThisYear } = settledPay(rows, month);
      const workedDays = workingDaysIn(first, last, rules) - now.days;
      const unpaidHalfDays = leaveUpTo(last) - now.leaveHalfDays;
      const out = settlementAmounts({
        monthlySalaryPaise: SALARY,
        workedDays,
        workingDays,
        coveredByPayslip: false,
        unpaidHalfDays,
        unpaidLeaveDeducts: true,
        overtimePaise: 0,
        settled: now,
        components,
        earningComponents: [allowance],
        incentivesPaise: 0,
        paidThisYear: addTaken(paidThisYear, takenThisYear),
        tax: {
          rule,
          paidThisYearPaise: before.paidThisYearPaise + now.paidPaise,
          tdsThisYearPaise: before.tdsThisYearPaise + now.tdsPaise,
        },
        noticePeriodDays: null,
        noticeGivenOn: null,
        lastWorkingDay: last,
      });
      rows.push(
        settled({
          id: last,
          month: at(first),
          lastWorkingDay: at(last),
          monthlySalaryPaise: SALARY,
          workedDays,
          workingDays,
          salaryDuePaise: out.salaryDuePaise,
          earningsPaise: out.earningsPaise,
          unpaidLeaveHalfDays: unpaidHalfDays,
          unpaidLeavePaise: out.unpaidLeavePaise,
          deductionLines: out.lines,
          tdsPaise: out.tdsPaise,
        }),
      );
      total.days += workedDays;
      total.gross += out.salaryDuePaise;
      total.earnings += out.earningsPaise;
      total.leaveHalfDays += unpaidHalfDays;
      total.leave += out.unpaidLeavePaise;
      for (const line of out.lines) take(line.seriesId, line.amountPaise);
      total.tds += out.tdsPaise;
    }
    if (run === 'run') {
      const { month: now, takenThisYear } = settledPay(rows, month);
      const days = workingDays - now.days;
      const unpaidHalfDays = leaveUpTo(monthEnd) - now.leaveHalfDays;
      const out = payslipAmounts({
        salaryPaise: SALARY,
        share: WHOLE_MONTH,
        part: now.through ? { daysBefore: now.days, days, workingDays } : null,
        workingDays,
        earningComponents: [allowance],
        components,
        paidThisYear: addTaken(paidThisYear, takenThisYear),
        unpaidHalfDays,
        unpaidLeaveDeducts: true,
        incentivesPaise: 0,
        overtimePaise: 0,
        tax: { rule, month, ...before },
        settled: now,
      });
      expect(out.netPaise).toBeGreaterThan(0);
      total.days += days;
      total.gross += out.grossPaise;
      total.earnings += out.earningsPaise;
      total.leaveHalfDays += unpaidHalfDays;
      total.leave += out.unpaidLeavePaise;
      for (const line of out.deductions.lines)
        take(line.component.id, line.amountPaise);
      total.tds += out.tdsPaise;
    }
    return total;
  }

  // In March a settlement and a payslip both take the year's last tax, so all four agree to the paisa.
  it.each([
    ['one settlement for the whole month', ['2027-03-31'], 'none'],
    ['two exits', ['2027-03-10', '2027-03-31'], 'none'],
    ['three exits', ['2027-03-02', '2027-03-10', '2027-03-31'], 'none'],
    ['exit, re-deployment and run', ['2027-03-10'], 'run'],
    ['an exit on the 1st, re-deployment and run', ['2027-03-01'], 'run'],
    ['two exits, re-deployment and run', ['2027-03-10', '2027-03-20'], 'run'],
  ] as const)('%s = no exit', (_, exits, run) => {
    const whole = pay('2027-03', [], 'run');
    expect(whole).toMatchObject({
      days: 27,
      gross: SALARY,
      leaveHalfDays: 4,
      deductions: { pf: 180_000, pt: 20_000, year: 30_000 },
    });
    expect(whole.tds).toBeGreaterThan(0);
    expect(pay('2027-03', [...exits], run)).toEqual(whole);
  });

  // Earlier in the year a settlement takes the year's tax as if it were the last pay (D-1131) and a payslip takes an instalment.
  it('in November two exits take the tax of one settlement, and exit plus run the tax of a payslip', () => {
    const { tds: instalment, ...whole } = pay('2026-11', [], 'run');
    const { tds: trueUp, ...one } = pay('2026-11', ['2026-11-30'], 'none');
    expect(one).toEqual(whole);
    expect(pay('2026-11', ['2026-11-10', '2026-11-30'], 'none')).toEqual({
      ...whole,
      tds: trueUp,
    });
    expect(pay('2026-11', ['2026-11-10'], 'run')).toEqual({
      ...whole,
      tds: instalment,
    });
  });
});

describe('payslipAmounts after a settlement', () => {
  it('holds the TDS to the pay when the settlement refunded more than the days left pay', () => {
    const out = payslipAmounts({
      salaryPaise: 2_500_000,
      share: WHOLE_MONTH,
      part: { daysBefore: 24, days: 1, workingDays: 25 },
      workingDays: 25,
      earningComponents: [],
      components: [],
      paidThisYear: new Map(),
      unpaidHalfDays: 0,
      unpaidLeaveDeducts: true,
      incentivesPaise: 0,
      overtimePaise: 0,
      tax: {
        rule: {
          standardDeductionPaise: 0,
          rebateLimitPaise: 0,
          rebateMaxPaise: 0,
          cessBasisPoints: 0,
          slabs: [{ fromPaise: 0, rateBasisPoints: 1000 }],
        },
        month: '2026-11',
        paidThisYearPaise: 17_500_000,
        tdsThisYearPaise: 1_750_000,
      },
      settled: {
        ...NOTHING_SETTLED,
        through: '2026-11-28',
        days: 24,
        salaryPaise: 2_400_000,
        paidPaise: 2_400_000,
        tdsPaise: -900_000,
      },
    });
    expect(out.tdsPaise).toBe(100_000);
    expect(out.deductions.exceedsPay).toBe(false);
    expect(out.netPaise).toBe(0);
  });
});

describe('what a settlement costs (T-2508, D-22508b)', () => {
  const s = {
    salaryDuePaise: 1_000,
    earningsPaise: 200,
    incentivesPaise: 30,
    unpaidLeavePaise: 100,
    noticeShortfallPaise: 50,
  };

  it('is the pay owed less the pay forfeited; deductions and TDS stay in it', () => {
    expect(settlementCostPaise(s)).toBe(1_080);
    expect(settlementCostPaise({ ...s, earningsPaise: null })).toBe(880);
  });

  it('is the same sum in SQL', () => {
    expect(settlementCostSql('s').sql).toBe(
      '1 * s."salaryDuePaise" + 1 * s."earningsPaise" + 1 * s."incentivesPaise" + -1 * s."unpaidLeavePaise" + -1 * s."noticeShortfallPaise"',
    );
  });
});

describe('partOfMonth', () => {
  it('adds up to the month, rounds half-up and stops at the last working day', () => {
    const part = (daysBefore: number, days: number) =>
      partOfMonth(100, { daysBefore, days, workingDays: 3 });
    expect([part(0, 1), part(1, 1), part(2, 1)]).toEqual([33, 34, 33]);
    expect(part(0, 5)).toBe(100);
    expect(part(3, 1)).toBe(0);
    expect(part(1, 0)).toBe(0);
  });

  it('is nothing in a month with no working day', () => {
    expect(partOfMonth(100, { daysBefore: 0, days: 0, workingDays: 0 })).toBe(
      0,
    );
  });
});

describe('settledPay', () => {
  it('is empty with no settlement', () => {
    expect(settledPay([], '2026-11')).toEqual({
      month: NOTHING_SETTLED,
      earlier: { paidPaise: 0, tdsPaise: 0 },
      takenThisYear: new Map(),
      lastMonthThrough: null,
    });
  });

  it('counts the income, TDS and deductions of one covered by a payslip, but none of its days', () => {
    const out = settledPay(
      [
        settled({
          coveredByPayslip: true,
          salaryDuePaise: 0,
          incentivesPaise: 50_000,
          tdsPaise: 5_000,
        }),
      ],
      '2026-11',
    );
    expect(out.month).toMatchObject({
      through: null,
      days: 0,
      paidPaise: 50_000,
      tdsPaise: 5_000,
    });
  });

  it('keeps last month apart from the year that ended with it', () => {
    const march = settled({
      month: at('2026-03-01'),
      lastWorkingDay: at('2026-03-20'),
      tdsPaise: 7,
      deductionLines: [{ seriesId: 'pt', name: 'PT', amountPaise: 9 }],
    });
    const out = settledPay([march], '2026-04');
    expect(out.lastMonthThrough).toBe('2026-03-20');
    expect(out.earlier).toEqual({ paidPaise: 0, tdsPaise: 0 });
    expect(out.takenThisYear).toEqual(new Map());
  });

  it('takes a later month against the yearly ceilings but not into the tax so far', () => {
    const later = settled({
      month: at('2026-12-01'),
      lastWorkingDay: at('2026-12-10'),
      deductionLines: [{ seriesId: 'pt', name: 'PT', amountPaise: 9 }],
    });
    const out = settledPay([later], '2026-11');
    expect(out.earlier.paidPaise).toBe(0);
    expect(out.takenThisYear).toEqual(new Map([['pt', 9]]));
  });

  it('owes only the unpaid leave the settlement could not take', () => {
    const row = settled({
      workedDays: 1,
      salaryDuePaise: 100_000,
      unpaidLeaveHalfDays: 6,
      unpaidLeavePaise: 100_000,
    });
    const { month } = settledPay([row], '2026-11');
    expect(month.leaveOwedPaise).toBe(
      unpaidLeaveAmount(2_500_000, 6, 25) - 100_000,
    );
    const next = { salaryPaise: 2_500_000, workingDays: 25, settled: month };
    expect(leaveTakenOff({ ...next, halfDays: 0, deducts: true })).toBe(
      200_000,
    );
    expect(leaveTakenOff({ ...next, halfDays: 2, deducts: true })).toBe(
      300_000,
    );
    expect(leaveTakenOff({ ...next, halfDays: 2, deducts: false })).toBe(0);
  });
});

describe('daysPaidAgain (D-1110)', () => {
  const dep = (startsOn: string, endsOn: string | null = null) => ({
    startsOn: at(startsOn),
    endsOn: endsOn ? at(endsOn) : null,
  });
  const days = (
    deployments: ReturnType<typeof dep>[],
    joined: string | null = '2025-01-01',
  ) =>
    daysPaidAgain(
      '2026-11-10',
      deployments,
      joined ? toDbDate(joined) : null,
    ).map(({ first, last }) => `${first.slice(8)}-${last.slice(8)}`);

  it.each([
    ['nothing after the exit', [dep('2026-10-01', '2026-11-10')], []],
    ['the next day', [dep('2026-11-11')], ['11-30']],
    ['after a gap', [dep('2026-11-21')], ['21-30']],
    [
      'an end before the month end',
      [dep('2026-11-12', '2026-11-20')],
      ['12-20'],
    ],
    ['a start before the settled days', [dep('2026-10-01')], ['11-30']],
    ['a start next month', [dep('2026-12-01')], []],
    [
      'two, one after the other and overlapping',
      [
        dep('2026-11-20', '2026-11-25'),
        dep('2026-11-12', '2026-11-15'),
        dep('2026-11-16', '2026-11-21'),
      ],
      ['12-25'],
    ],
    [
      'two with days between them',
      [dep('2026-11-12', '2026-11-13'), dep('2026-11-20')],
      ['12-13', '20-30'],
    ],
  ])('%s', (_, deployments, expected) => {
    expect(days(deployments)).toEqual(expected);
  });

  it('counts someone who joined again without a deployment, from the joining day', () => {
    expect(days([], '2026-11-16')).toEqual(['16-30']);
    expect(days([], '2026-11-10')).toEqual([]);
    expect(days([], null)).toEqual([]);
  });
});

describe('readFrom', () => {
  const base = {
    windowFirst: '2026-10-26',
    monthStart: '2026-11-01',
    lastPayslip: null,
    settledThrough: null,
  };
  const read = (day: string | null) => ({
    readThrough: day ? at(day) : null,
  });
  it.each([
    ['the cycle window with no pay before', {}, '2026-10-26'],
    [
      'the 1st after a settlement only',
      { settledThrough: '2026-10-10' },
      '2026-11-01',
    ],
    [
      'the day after the last payslip',
      { lastPayslip: read('2026-10-31') },
      '2026-11-01',
    ],
    [
      'the cycle window after an old payslip',
      { lastPayslip: read(null) },
      '2026-10-26',
    ],
    [
      'the day after a payslip that followed a settlement',
      { lastPayslip: read('2026-10-25'), settledThrough: '2026-10-10' },
      '2026-10-26',
    ],
    [
      'the day after a settlement that ran past the payslip',
      { lastPayslip: read('2026-10-25'), settledThrough: '2026-10-28' },
      '2026-10-29',
    ],
  ])('is %s', (_, over, expected) => {
    expect(readFrom({ ...base, ...over })).toBe(expected);
  });
});
