import {
  addDays,
  fromDbDate,
  monthEndOf,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { Prisma } from '../generated/prisma/client.js';
import { financialYearOf } from './deductions.js';
import { unpaidLeaveAmount } from './unpaid-leave.js';

/** The part of a month's pay one payslip or final settlement carries, in working days of the month. */
export interface MonthPart {
  /** Working days the month's approved settlements already pay. */
  daysBefore: number;
  days: number;
  workingDays: number;
}

function upTo(amountPaise: number, days: number, workingDays: number): number {
  const held = Math.min(days, workingDays);
  return Math.floor((amountPaise * held * 2 + workingDays) / (2 * workingDays));
}

/**
 * A month's amount for the days one part pays, half-up. Worked out from the month's start and less the days before it, so the
 * parts of a month always add up to the month (T-2507). A month with no working day has no part to pay.
 */
export function partOfMonth(amountPaise: number, part: MonthPart): number {
  if (part.workingDays <= 0) return 0;
  return (
    upTo(amountPaise, part.daysBefore + part.days, part.workingDays) -
    upTo(amountPaise, part.daysBefore, part.workingDays)
  );
}

/** What the month's approved settlements already pay and took, for the payslip or settlement that pays the rest of it. */
export interface SettledMonth {
  /** The last day they pay (every working day up to it counts), or null when none pays the month's salary. */
  through: string | null;
  days: number;
  salaryPaise: number;
  /** Salary, earnings and incentives less unpaid leave. */
  paidPaise: number;
  tdsPaise: number;
  leaveHalfDays: number;
  /** Unpaid leave they counted but could not take, because it was more than their pay. */
  leaveOwedPaise: number;
  /** Per deduction series, what they took. */
  taken: ReadonlyMap<string, number>;
}

export const NOTHING_SETTLED: SettledMonth = {
  through: null,
  days: 0,
  salaryPaise: 0,
  paidPaise: 0,
  tdsPaise: 0,
  leaveHalfDays: 0,
  leaveOwedPaise: 0,
  taken: new Map(),
};

/**
 * What an approved final settlement costs the agency, column by column: the pay owed for the days worked, less the pay forfeited
 * (unpaid leave, notice not served). Deductions and TDS are still paid out, to others, so they stay in the cost (D-22508b).
 */
const SETTLEMENT_COST_SIGN = {
  salaryDuePaise: 1,
  earningsPaise: 1,
  incentivesPaise: 1,
  unpaidLeavePaise: -1,
  noticeShortfallPaise: -1,
} as const;
type SettlementCostColumn = keyof typeof SETTLEMENT_COST_SIGN;
const COST_COLUMNS = Object.keys(
  SETTLEMENT_COST_SIGN,
) as SettlementCostColumn[];

/** The cost of one settlement, or of a sum of them. */
export function settlementCostPaise(
  s: Readonly<Record<SettlementCostColumn, number | null>>,
): number {
  return COST_COLUMNS.reduce(
    (total, c) => total + SETTLEMENT_COST_SIGN[c] * (s[c] ?? 0),
    0,
  );
}

/** The same rule as SQL over the table alias `alias`. */
export function settlementCostSql(alias: string): Prisma.Sql {
  return Prisma.raw(
    COST_COLUMNS.map(
      (c) => `${SETTLEMENT_COST_SIGN[c]} * ${alias}."${c}"`,
    ).join(' + '),
  );
}

/** The columns `settlementCostPaise` adds, for a Prisma `_sum`. */
export const SETTLEMENT_COST_SUM = {
  salaryDuePaise: true,
  earningsPaise: true,
  incentivesPaise: true,
  unpaidLeavePaise: true,
  noticeShortfallPaise: true,
} as const satisfies Record<SettlementCostColumn, true>;

/** A person's approved settlements as one payroll month sees them. */
export interface SettledPay {
  month: SettledMonth;
  /** Income and TDS of the financial year's settlements before this month. */
  earlier: { paidPaise: number; tdsPaise: number };
  /** Per deduction series, what every settlement of the financial year took (for the yearly ceilings, D-079). */
  takenThisYear: ReadonlyMap<string, number>;
  /** The last day a settlement pays in the month before, or null. */
  lastMonthThrough: string | null;
}

const SETTLED_SELECT = {
  id: true,
  userId: true,
  month: true,
  lastWorkingDay: true,
  coveredByPayslip: true,
  monthlySalaryPaise: true,
  workedDays: true,
  workingDays: true,
  salaryDuePaise: true,
  earningsPaise: true,
  incentivesPaise: true,
  unpaidLeaveHalfDays: true,
  unpaidLeavePaise: true,
  deductionLines: true,
  tdsPaise: true,
} satisfies Prisma.DeploymentSettlementSelect;

export type SettledRow = Prisma.DeploymentSettlementGetPayload<{
  select: typeof SETTLED_SELECT;
}>;

/** A stored deduction line. `seriesId` names the component; a line written before T-2507 has only the name. */
export type SettledLine = {
  seriesId?: string;
  name: string;
  amountPaise: number;
};

function lastMonthOf(month: string): string {
  return monthStartOf(addDays(`${month}-01`, -1));
}

/**
 * The approved final settlements that a payroll month (`YYYY-MM`) of these people must count: the financial year's, and the month
 * before. An approved settlement never changes, so the ids alone say whether something was approved since.
 */
export async function approvedSettlementsOf(
  db: Pick<Prisma.TransactionClient, 'deploymentSettlement'>,
  userIds: readonly string[],
  month: string,
  exceptDeploymentId?: string,
): Promise<SettledRow[]> {
  if (userIds.length === 0) return [];
  const year = financialYearOf(month);
  const lastMonth = lastMonthOf(month);
  return db.deploymentSettlement.findMany({
    where: {
      userId: { in: [...userIds] },
      status: 'APPROVED',
      month: {
        gte: toDbDate(lastMonth < year.start ? lastMonth : year.start),
        lt: toDbDate(year.end),
      },
      ...(exceptDeploymentId && { deploymentId: { not: exceptDeploymentId } }),
    },
    select: SETTLED_SELECT,
    orderBy: { id: 'asc' },
  });
}

const sum = <T>(rows: readonly T[], of: (row: T) => number) =>
  rows.reduce((total, row) => total + of(row), 0);

const paidOf = (s: SettledRow) =>
  s.salaryDuePaise + s.earningsPaise + s.incentivesPaise - s.unpaidLeavePaise;

function throughOf(rows: readonly SettledRow[]): string | null {
  return (
    rows
      .map((s) => fromDbDate(s.lastWorkingDay))
      .sort()
      .at(-1) ?? null
  );
}

/**
 * One person's approved settlements, added up for a payroll month (T-2507). A settlement covered by a payslip pays no salary, so it
 * holds no days, but its incentives and TDS still count. `seriesByName` finds the component of an old line that has no series.
 */
export function settledPay(
  rows: readonly SettledRow[],
  month: string,
  seriesByName: ReadonlyMap<string, string> = new Map(),
): SettledPay {
  const year = financialYearOf(month);
  const dated = rows.map((row) => ({ row, day: fromDbDate(row.month) }));
  const inMonth = (day: string) =>
    dated.filter((d) => d.day === day).map((d) => d.row);
  const inYear = dated.filter((d) => d.day >= year.start && d.day < year.end);
  const takenBy = (list: readonly SettledRow[]) => {
    const taken = new Map<string, number>();
    for (const line of list.flatMap(
      (s) => s.deductionLines as unknown as SettledLine[],
    )) {
      const series = line.seriesId ?? seriesByName.get(line.name);
      if (series)
        taken.set(series, (taken.get(series) ?? 0) + line.amountPaise);
    }
    return taken;
  };
  const now = inMonth(`${month}-01`);
  const paying = now.filter((s) => !s.coveredByPayslip);
  const before = inYear.filter((d) => d.day < `${month}-01`).map((d) => d.row);
  return {
    month: {
      through: throughOf(paying),
      days: sum(paying, (s) => s.workedDays),
      salaryPaise: sum(paying, (s) => s.salaryDuePaise),
      paidPaise: sum(now, paidOf),
      tdsPaise: sum(now, (s) => s.tdsPaise),
      leaveHalfDays: sum(paying, (s) => s.unpaidLeaveHalfDays),
      leaveOwedPaise: Math.max(
        0,
        sum(
          paying,
          (s) =>
            unpaidLeaveAmount(
              s.monthlySalaryPaise,
              s.unpaidLeaveHalfDays,
              s.workingDays,
            ) - s.unpaidLeavePaise,
        ),
      ),
      taken: takenBy(now),
    },
    earlier: {
      paidPaise: sum(before, paidOf),
      tdsPaise: sum(before, (s) => s.tdsPaise),
    },
    takenThisYear: takenBy(inYear.map((d) => d.row)),
    lastMonthThrough: throughOf(
      inMonth(lastMonthOf(month)).filter((s) => !s.coveredByPayslip),
    ),
  };
}

/** Two per-series amounts added together. */
export function addTaken(
  a: ReadonlyMap<string, number> | undefined,
  b: ReadonlyMap<string, number>,
): Map<string, number> {
  const total = new Map(a);
  for (const [series, paise] of b)
    total.set(series, (total.get(series) ?? 0) + paise);
  return total;
}

/**
 * Pay taken off for unpaid leave by the payslip or settlement that pays the rest of a month: its own half days, plus what the
 * month's settlements counted but could not take. The caller holds it to the pay.
 */
export function leaveTakenOff(input: {
  salaryPaise: number;
  halfDays: number;
  workingDays: number;
  /** False: the cycle policy pays unpaid leave, the days are only recorded (T-1911). */
  deducts: boolean;
  settled: SettledMonth;
}): number {
  if (!input.deducts) return 0;
  const { leaveHalfDays, leaveOwedPaise } = input.settled;
  const amount = (halfDays: number) =>
    unpaidLeaveAmount(input.salaryPaise, halfDays, input.workingDays);
  return (
    amount(leaveHalfDays + input.halfDays) -
    amount(leaveHalfDays) +
    leaveOwedPaise
  );
}

export interface DayRange {
  first: string;
  last: string;
}

/**
 * The days of the month after the last settled one on which the person is deployed or employed again (D-1110): the days a payroll
 * run still pays. Empty = nothing is left and the run skips the person. The days between two deployments are nobody's.
 */
export function daysPaidAgain(
  through: string,
  deployments: readonly { startsOn: Date; endsOn: Date | null }[],
  joiningDate: Date | null,
): DayRange[] {
  const monthEnd = monthEndOf(through);
  const after = addDays(through, 1);
  const joined = fromDbDate(joiningDate);
  const ranges = deployments
    .map((d) => ({
      first: fromDbDate(d.startsOn),
      last: fromDbDate(d.endsOn) ?? monthEnd,
    }))
    .concat(
      joined && joined > through ? [{ first: joined, last: monthEnd }] : [],
    )
    .map(({ first, last }) => ({
      first: first > after ? first : after,
      last: last < monthEnd ? last : monthEnd,
    }))
    .filter(({ first, last }) => first <= last)
    .sort((a, b) => a.first.localeCompare(b.first));
  const merged: DayRange[] = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range.first <= addDays(previous.last, 1)) {
      if (range.last > previous.last) previous.last = range.last;
    } else merged.push({ ...range });
  }
  return merged;
}
