import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  canAccess,
  canManageEmployeeIdentity,
  canSeeSalary,
  DEDUCTION_COMPONENTS_MAX,
  DEDUCTION_VERSIONS_MAX,
  deductionVersionsForCycle,
  EARNING_COMPONENTS_MAX,
  EARNING_VERSIONS_MAX,
  earningVersionsForCycle,
  EMPLOYER_CONTRIBUTION_COMPONENTS_MAX,
  TAX_REGIMES,
  TAX_SLABS_MAX,
  type AttendanceOvertimeField,
  type PolicySubject,
  type TaxRegime,
  findNavItem,
  netPayPaise,
  type StatutoryLayout,
  PAYROLL_CYCLE_VERSIONS_MAX,
  cycleWindow,
  departmentKey,
  type CycleWindow,
} from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  indiaDayStart,
  monthEndOf,
  monthStartOf,
  monthLabel,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import { createNotifications } from '../common/create-notifications.js';
import {
  ownPayslipScope,
  payslipScope,
  settlementScope,
} from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { POLICY_SUBJECT_SELECT } from '../common/policy-scope.js';
import { CYCLE_VERSION_SELECT } from '../payroll-cycle-policy/payroll-cycle-policy.service.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { Prisma } from '../generated/prisma/client.js';
import { employerCostInForce } from '../employer-contribution-components/in-force.js';
import {
  recordSensitiveListRead,
  recordSensitiveRead,
} from '../common/sensitive-read.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  componentsFor,
  financialYearOf,
  type DeductionOverrideRule,
} from './deductions.js';
import { AttendanceRulesService } from '../attendance-rules/attendance-rules.service.js';
import { OVERTIME_LINE_NAME, overtimePaise } from './overtime.js';
import {
  DEFAULT_PAY_RULES,
  overtimeRuleOf,
  payRulesOf,
  type PayRules,
} from './pay-rules.js';
import { partMonthOf, personMonth, type PartMonth } from './part-month.js';
import { payslipAmounts, type PayslipAmounts } from './payslip-amounts.js';
import { overtimeMinutesOf, readFrom, unpaidLeavesOf } from './period-reads.js';
import {
  addTaken,
  approvedSettlementsOf,
  daysPaidAgain,
  SETTLEMENT_COST_SUM,
  settledPay,
  settlementCostPaise,
  type DayRange,
  type MonthPart,
  type SettledPay,
} from './settled-pay.js';
import { EmployeeIdentityService } from '../employees/employee-identity.service.js';
import { statutoryReturnCsv } from './statutory-csv.js';
import {
  epfoEcrFile,
  esicContributionSheet,
  type StatutoryLayoutRow,
} from './statutory-layouts.js';
import { tdsLineName, type TaxRule } from './tds.js';
import {
  INCENTIVE_LINE_NAME,
  INCENTIVE_LINE_SORT_ORDER,
  payableIncentives,
  payIncentivesOnPayslip,
  releaseIncentivesOfPayslip,
  type PayableIncentives,
} from '../incentives/incentive-payroll.js';
import { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import {
  dayRulesFor,
  weeklyOffsFor,
  weekdayOf,
  type DayRules,
} from '../leave-policy/working-days.js';
import { unpaidHalfDaysIn, workingDaysIn } from './unpaid-leave.js';
import {
  agencyCostPaise,
  computeEmployerContributions,
} from './employer-contributions.js';
import {
  BULK_WRITE_TRANSACTION,
  READ_TRANSACTION,
} from '../common/transaction-options.js';
import { weekShareOf, WHOLE_MONTH, type MonthShare } from './month-share.js';
import type { ListPayslipsQuery } from './dto/list-payslips.query.js';
import type {
  PayrollCostReportResponse,
  PayrollRunResponse,
  PayslipPage,
  PayslipResponse,
  PayslipVoidResponse,
} from './dto/payslip.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/** The pay period one run writes payslips for: a month (D-027) or a week (D-093). */
interface RunPeriod {
  /** `YYYY-MM`: the month, or the month the week's Monday falls in. */
  month: string;
  /** The week's Monday, or null for a monthly run. */
  weekStart: string | null;
  /**
   * First and last day, `YYYY-MM-DD`, both included. A person whose last payslip says how far it read starts the day after it
   * instead of on `first` (`readFrom`, T-2507).
   */
  first: string;
  last: string;
  /**
   * The first day of the period a day's pay is worked out on. It differs from `first` only in the month after the cycle start
   * day changed, when `first` is moved so no day is read twice or missed (`cycleWindow`, T-2507).
   */
  payFirst: string;
  /** Which part of each month's component amount a payslip carries (D-101). */
  share: MonthShare;
  /** Overtime and leave treatment of the policy version in force (T-1911, D-1911). */
  pay: PayRules;
  /** Only these people (a scoped cycle policy, T-2149); absent = everyone the run pays. */
  userIds?: string[];
}

/** The overtime earning line prints after the component lines and the incentives line, before TDS (T-1911). */
export const OVERTIME_LINE_SORT_ORDER = 110_000;

/**
 * Most people one payroll run reads at once. The agency has tens of staff; past this the run fails
 * instead of paying only some, and must move to batches (D-027, like `ORG_TREE_MAX` in D-013).
 */
export const PAYROLL_RUN_MAX = 2000;

/** A payslip's TDS line prints after every component line and the incentives line (T-751, D-134). */
export const TDS_LINE_SORT_ORDER = 200_000;

/** How many names a run's answer lists for people whose deductions pass their pay; the count is always whole. */
export const NEGATIVE_NET_NAMES_MAX = 20;

/** Most contribution names the cost report lists; a contribution renamed over a month can add to the 12 allowed. */
const COST_REPORT_CONTRIBUTIONS_MAX = 50;

/** Payslips with at least one employer PF or ESIC line: what the statutory returns file holds (T-1102, D-381). */
const STATUTORY_PAYSLIPS: Prisma.PayslipWhereInput = {
  employerContributions: {
    some: { component: { category: { in: ['EMPLOYER_PF', 'EMPLOYER_ESIC'] } } },
  },
};

function sumCategory(
  lines: readonly { amountPaise: number; component: { category: string } }[],
  category: string,
): number {
  return lines
    .filter((l) => l.component.category === category)
    .reduce((sum, l) => sum + l.amountPaise, 0);
}

/** A void's audit row, with the voided payslip it records (T-507, D-030). */
const VOID_SELECT = {
  reason: true,
  createdAt: true,
  voidedBy: { select: PERSON_SELECT },
  payslip: {
    select: { code: true, month: true, weekStart: true, grossPaise: true },
  },
} satisfies Prisma.PayslipVoidSelect;

type VoidRow = Prisma.PayslipVoidGetPayload<{ select: typeof VOID_SELECT }>;

const PAYSLIP_SELECT = {
  id: true,
  code: true,
  month: true,
  weekStart: true,
  grossPaise: true,
  earningsPaise: true,
  unpaidLeaveHalfDays: true,
  unpaidLeavePaise: true,
  deductionsPaise: true,
  tdsPaise: true,
  employerContributionsPaise: true,
  createdAt: true,
  earnings: {
    select: {
      componentId: true,
      name: true,
      kind: true,
      value: true,
      capPaise: true,
      amountPaise: true,
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  deductions: {
    select: {
      componentId: true,
      name: true,
      kind: true,
      value: true,
      capPaise: true,
      amountPaise: true,
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  employerContributions: {
    select: {
      name: true,
      kind: true,
      value: true,
      capPaise: true,
      amountPaise: true,
      component: {
        select: { wageBase: true, wageCeilingPaise: true, ceilingRule: true },
      },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  },
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      designation: true,
      department: true,
      employeeType: true,
      paymentFrequency: true,
      joiningDate: true,
    },
  },
  generatedBy: { select: PERSON_SELECT },
} satisfies Prisma.PayslipSelect;

type PayslipRow = Prisma.PayslipGetPayload<{ select: typeof PAYSLIP_SELECT }>;

/** A run that wrote nothing cost nothing. */
const NO_COST = {
  grossPaise: 0,
  earningsPaise: 0,
  unpaidLeavePaise: 0,
  employerContributionsPaise: 0,
  agencyCostPaise: 0,
};

const NOT_FOUND = 'This payslip was not found.';

/** The columns the run reads of each deduction component version (T-2337, D-22337). */
const DEDUCTION_PAYROLL_SELECT = {
  id: true,
  seriesId: true,
  effectiveFrom: true,
  name: true,
  kind: true,
  value: true,
  capPaise: true,
  yearlyCapPaise: true,
  appliesToRoles: true,
  appliesToEmployeeTypes: true,
  appliesToDepartments: true,
  active: true,
  sortOrder: true,
} satisfies Prisma.DeductionComponentSelect;

/** A subject no scoped version reaches: picks the agency-wide version alone. */
const NOBODY = { id: '', department: null, employeeType: 'FULL_TIME' as const };

/** One run's answer from the runs of each scoped-policy group (T-2149): counts and money add, names join up to the cap. */
function mergeRuns(
  a: PayrollRunResponse,
  b: PayrollRunResponse,
): PayrollRunResponse {
  return {
    month: a.month,
    weekStart: a.weekStart,
    created: a.created + b.created,
    alreadyGenerated: a.alreadyGenerated + b.alreadyGenerated,
    missingSalary: a.missingSalary + b.missingSalary,
    negativeNet: a.negativeNet + b.negativeNet,
    negativeNetPeople: [...a.negativeNetPeople, ...b.negativeNetPeople].slice(
      0,
      NEGATIVE_NET_NAMES_MAX,
    ),
    settled: a.settled + b.settled,
    settledPeople: [...a.settledPeople, ...b.settledPeople].slice(
      0,
      NEGATIVE_NET_NAMES_MAX,
    ),
    grossPaise: a.grossPaise + b.grossPaise,
    earningsPaise: a.earningsPaise + b.earningsPaise,
    unpaidLeavePaise: a.unpaidLeavePaise + b.unpaidLeavePaise,
    employerContributionsPaise:
      a.employerContributionsPaise + b.employerContributionsPaise,
    agencyCostPaise: a.agencyCostPaise + b.agencyCostPaise,
  };
}

/** `YYYY-MM` as the `@db.Date` values of its first and last day. */
export function monthBounds(month: string): { first: Date; last: Date } {
  const first = `${month}-01`;
  return { first: toDbDate(first), last: toDbDate(monthEndOf(first)) };
}

function toVoidResponse(row: VoidRow): PayslipVoidResponse {
  const { payslip, createdAt, ...fields } = row;
  return {
    ...fields,
    code: payslip.code,
    month: payslip.month.toISOString().slice(0, 7),
    weekStart: fromDbDate(payslip.weekStart),
    grossPaise: payslip.grossPaise,
    voidedAt: createdAt.toISOString(),
  };
}

function toResponse(
  row: PayslipRow,
  replaces: VoidRow | undefined,
  partMonth: PartMonth | null,
): PayslipResponse {
  const { user, month, weekStart, createdAt, unpaidLeaveHalfDays, ...fields } =
    row;
  return {
    ...fields,
    // The earning line with no component is the person's incentives (T-783, D-119), or their overtime (T-1911).
    earnings: fields.earnings.map(({ componentId, ...line }) => ({
      ...line,
      incentive: componentId === null && line.name !== OVERTIME_LINE_NAME,
      overtime: componentId === null && line.name === OVERTIME_LINE_NAME,
    })),
    // The one deduction line with no component is the person's TDS (T-751, D-134).
    deductions: fields.deductions.map(({ componentId, ...line }) => ({
      ...line,
      tds: componentId === null,
    })),
    // The wage a contribution was worked out on, so its rate is not read as a share of gross pay (T-2507).
    employerContributions: fields.employerContributions.map(
      ({ component, ...line }) => ({ ...line, ...component }),
    ),
    weekStart: fromDbDate(weekStart),
    unpaidLeaveDays: unpaidLeaveHalfDays / 2,
    month: month.toISOString().slice(0, 7),
    totalEarningsPaise: fields.grossPaise + fields.earningsPaise,
    netPaise: netPayPaise(fields),
    createdAt: createdAt.toISOString(),
    employee: { ...user, joiningDate: fromDbDate(user.joiningDate) },
    replaces: replaces ? toVoidResponse(replaces) : null,
    partMonth,
  };
}

@Injectable()
export class PayrollService {
  private readonly logger = new Logger(PayrollService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly leavePolicy: LeavePolicyService,
    private readonly identity: EmployeeIdentityService,
    private readonly attendanceRules: AttendanceRulesService,
  ) {}

  /**
   * Whether the caller may open their own payslips (T-508, D-072): the Owner and Accounts always (they
   * read every payslip in Payroll), everyone else only while the `payslip.selfService` setting is on.
   */
  async selfServiceOpen(caller: Caller): Promise<boolean> {
    return (
      canSeeSalary(caller.role) ||
      (await this.settings.get('payslip.selfService', caller.agencyId))
    );
  }

  private async assertSelfService(caller: Caller): Promise<void> {
    if (!(await this.selfServiceOpen(caller))) {
      throw new ForbiddenException('Payslips are not open to staff.');
    }
  }

  /** The caller's own payslips in force, newest month first (T-508). 403 while self-service is off. */
  async listOwn(
    caller: Caller,
    query: ListPayslipsQuery,
  ): Promise<PayslipPage> {
    await this.assertSelfService(caller);
    const where: Prisma.PayslipWhereInput = {
      AND: [
        ownPayslipScope(caller),
        { archivedAt: null },
        ...(query.month ? [{ month: monthBounds(query.month).first }] : []),
      ],
    };
    return this.page(caller, where, query);
  }

  /** One of the caller's own payslips, or 404 (someone else's included). 403 while self-service is off. */
  async findOwn(caller: Caller, id: string): Promise<PayslipResponse> {
    await this.assertSelfService(caller);
    return this.findInScope(caller, id, ownPayslipScope(caller));
  }

  /** Payslips in force: voided ones are hidden (T-507). */
  async list(caller: Caller, query: ListPayslipsQuery): Promise<PayslipPage> {
    const filters: Prisma.PayslipWhereInput[] = [
      payslipScope(caller),
      { archivedAt: null },
    ];
    if (query.month) {
      filters.push({ month: monthBounds(query.month).first });
    }
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({ user: { OR: [{ name: contains }, { email: contains }] } });
    }
    return this.page(caller, { AND: filters }, query);
  }

  private async page(
    caller: Caller,
    where: Prisma.PayslipWhereInput,
    query: ListPayslipsQuery,
  ): Promise<PayslipPage> {
    const [rows, total, sum] = await this.prisma.$transaction(
      [
        this.prisma.payslip.findMany({
          where,
          select: PAYSLIP_SELECT,
          orderBy: [{ month: 'desc' }, { code: 'asc' }],
          ...pageArgs(query),
        }),
        this.prisma.payslip.count({ where }),
        this.prisma.payslip.aggregate({ where, _sum: { grossPaise: true } }),
      ],
      READ_TRANSACTION,
    );
    return {
      items: await this.toResponses(caller, rows),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalGrossPaise: sum._sum.grossPaise ?? 0,
    };
  }

  /** A payslip in the caller's scope, or 404. A voided payslip is a 404 too (T-507). */
  async findOne(caller: Caller, id: string): Promise<PayslipResponse> {
    const payslip = await this.findInScope(caller, id, payslipScope(caller));
    // Someone else's payslip (screen or PDF) is a read the Owner can trace (T-2154, D-22154b).
    if (payslip.employee.id !== caller.id) {
      await recordSensitiveRead(
        this.prisma,
        caller.id,
        'PAYSLIP',
        { employeeId: payslip.employee.id },
        payslip.id,
      );
    }
    return payslip;
  }

  private async findInScope(
    caller: Caller,
    id: string,
    scope: Prisma.PayslipWhereInput,
  ): Promise<PayslipResponse> {
    const row = await this.prisma.payslip.findFirst({
      where: { AND: [{ id }, scope, { archivedAt: null }] },
      select: PAYSLIP_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const [response] = await this.toResponses(caller, [row]);
    return response;
  }

  /**
   * The responses, each with the void it re-issues (T-507) and the days it pays when a settlement paid the rest (D-22508b). Read in a second query, by the page's
   * ids: as a nested select inside the list's transaction Prisma runs it in parallel on one connection.
   */
  private async toResponses(
    caller: Caller,
    rows: PayslipRow[],
  ): Promise<PayslipResponse[]> {
    const parts = await this.partMonthsOf(caller, rows);
    const voids =
      rows.length > 0
        ? await this.prisma.payslipVoid.findMany({
            where: { replacementId: { in: rows.map((row) => row.id) } },
            select: { replacementId: true, ...VOID_SELECT },
          })
        : [];
    const byReplacement = new Map(
      voids.map(({ replacementId, ...audit }) => [replacementId, audit]),
    );
    return rows.map((row) =>
      toResponse(row, byReplacement.get(row.id), parts.get(row.id) ?? null),
    );
  }

  /**
   * Per payslip, the part of the month it pays (`partMonthOf`), for the ones written after a settlement paid the start of their
   * month. Few payslips are, so the deployments and the calendar are read only for those.
   */
  private async partMonthsOf(
    caller: Caller,
    rows: PayslipRow[],
  ): Promise<Map<string, PartMonth>> {
    const parts = new Map<string, PartMonth>();
    const monthly = rows.filter((row) => row.weekStart === null);
    if (monthly.length === 0) return parts;
    const settlements = await this.prisma.deploymentSettlement.findMany({
      where: {
        userId: { in: [...new Set(monthly.map((row) => row.user.id))] },
        month: { in: monthly.map((row) => row.month) },
        status: 'APPROVED',
        coveredByPayslip: false,
      },
      select: { userId: true, month: true, lastWorkingDay: true },
      orderBy: { lastWorkingDay: 'asc' },
    });
    if (settlements.length === 0) return parts;
    // In date order, so the last one set per person and month is the last settled day.
    const settledOn = new Map(
      settlements.map((s) => [
        personMonth(s.userId, s.month),
        fromDbDate(s.lastWorkingDay),
      ]),
    );
    const deployments = await this.prisma.employeeDeployment.findMany({
      where: { userId: { in: settlements.map((s) => s.userId) } },
      select: {
        userId: true,
        startsOn: true,
        endsOn: true,
        status: true,
        changes: {
          select: { toStatus: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    for (const row of monthly) {
      const lastSettledOn = settledOn.get(personMonth(row.user.id, row.month));
      if (!lastSettledOn) continue;
      const monthStart = fromDbDate(row.month);
      const monthEnd = monthEndOf(monthStart);
      const rules = await this.leavePolicy.agencyRules(
        caller.agencyId,
        monthStart,
        monthEnd,
      );
      const part = partMonthOf({
        lastSettledOn,
        writtenAt: row.createdAt,
        joiningDate: row.user.joiningDate,
        deployments: deployments.filter((d) => d.userId === row.user.id),
        rules: dayRulesFor(rules, row.user),
        monthStart,
        monthEnd,
      });
      if (part) parts.set(row.id, part);
    }
    return parts;
  }

  /**
   * What a month's pay cost the agency (T-754, D-086): the payslips in force (gross + earnings - unpaid leave + employer
   * contributions, with each contribution's total) and the approved final settlements (D-22508b). Sums in the database over the caller's scope,
   * so it is whole however many payslips there are.
   */
  async costReport(
    caller: Caller,
    month: string,
  ): Promise<PayrollCostReportResponse> {
    const where: Prisma.PayslipWhereInput = {
      AND: [
        payslipScope(caller),
        { archivedAt: null },
        { month: monthBounds(month).first },
      ],
    };
    const [sum, statutoryPayslips, byName, settled] =
      await this.prisma.$transaction(
        [
          this.prisma.payslip.aggregate({
            where,
            _count: { _all: true },
            _sum: {
              grossPaise: true,
              earningsPaise: true,
              unpaidLeavePaise: true,
              deductionsPaise: true,
              employerContributionsPaise: true,
            },
          }),
          this.prisma.payslip.count({
            where: { AND: [where, STATUTORY_PAYSLIPS] },
          }),
          this.prisma.payslipEmployerContribution.groupBy({
            by: ['name'],
            where: { payslip: where },
            _sum: { amountPaise: true },
            orderBy: { name: 'asc' },
            take: COST_REPORT_CONTRIBUTIONS_MAX,
          }),
          this.prisma.deploymentSettlement.aggregate({
            where: {
              AND: [
                settlementScope(caller),
                { status: 'APPROVED', month: monthBounds(month).first },
              ],
            },
            _count: { _all: true },
            _sum: SETTLEMENT_COST_SUM,
          }),
        ],
        READ_TRANSACTION,
      );
    const totals = {
      grossPaise: sum._sum.grossPaise ?? 0,
      earningsPaise: sum._sum.earningsPaise ?? 0,
      unpaidLeavePaise: sum._sum.unpaidLeavePaise ?? 0,
      employerContributionsPaise: sum._sum.employerContributionsPaise ?? 0,
    };
    const deductionsPaise = sum._sum.deductionsPaise ?? 0;
    const settlementPaise = settlementCostPaise(settled._sum);
    return {
      month,
      payslips: sum._count._all,
      statutoryPayslips,
      ...totals,
      deductionsPaise,
      netPaise: netPayPaise({ ...totals, deductionsPaise }),
      settlements: settled._count._all,
      settlementPaise,
      agencyCostPaise: agencyCostPaise(totals) + settlementPaise,
      contributions: byName.map((row) => ({
        name: row.name,
        amountPaise: row._sum.amountPaise ?? 0,
      })),
    };
  }

  /**
   * The month's employer PF and ESIC per person for the filing portals (T-1102, D-381), from the payslip
   * lines whose component is categorised EMPLOYER_PF or EMPLOYER_ESIC, plus each person's UAN and ESIC number for
   * the Owner and Accounts (T-1180, D-440). Same payslips as the cost report
   * (scope, not archived, the month), so the totals match its contribution lines. Bounded by one run.
   */
  async statutoryReturn(
    caller: Caller,
    month: string,
    layout: StatutoryLayout = 'SUMMARY',
  ): Promise<{ fileName: string; csv: string; contentType: string }> {
    const payslips = await this.prisma.payslip.findMany({
      where: {
        AND: [
          payslipScope(caller),
          { archivedAt: null },
          { month: monthBounds(month).first },
          STATUTORY_PAYSLIPS,
        ],
      },
      select: {
        grossPaise: true,
        earningsPaise: true,
        unpaidLeavePaise: true,
        unpaidLeaveHalfDays: true,
        user: { select: { id: true, name: true, email: true } },
        employerContributions: {
          where: {
            component: { category: { in: ['EMPLOYER_PF', 'EMPLOYER_ESIC'] } },
          },
          select: {
            amountPaise: true,
            component: { select: { category: true } },
          },
        },
        deductions: {
          where: { component: { category: 'EMPLOYEE_PF' } },
          select: { amountPaise: true },
        },
      },
      orderBy: [{ user: { name: 'asc' } }, { code: 'asc' }],
      take: PAYROLL_RUN_MAX + 1,
    });
    if (payslips.length > PAYROLL_RUN_MAX) {
      this.logger.warn(
        `Statutory export refused: more than ${PAYROLL_RUN_MAX} payslips (read ${payslips.length}).`,
      );
      throw new UnprocessableEntityException(
        `This month has more than ${PAYROLL_RUN_MAX} payslips and an export holds at most that many.`,
      );
    }
    const rows = payslips
      .map((p) => ({
        userId: p.user.id,
        name: p.user.name,
        email: p.user.email,
        pfPaise: sumCategory(p.employerContributions, 'EMPLOYER_PF'),
        esicPaise: sumCategory(p.employerContributions, 'EMPLOYER_ESIC'),
        wagesPaise: p.grossPaise + p.earningsPaise - p.unpaidLeavePaise,
        unpaidHalfDays: p.unpaidLeaveHalfDays,
        employeePfPaise: p.deductions.reduce(
          (sum, d) => sum + d.amountPaise,
          0,
        ),
      }))
      .filter((r) => r.pfPaise !== 0 || r.esicPaise !== 0);
    // The UAN and ESIC number columns exist only for the Owner and Accounts (T-1180, D-440). The values are
    // decrypted by the identity service, which logs one REVEALED row per value before the file is built.
    const withIds = canManageEmployeeIdentity(caller.role);
    if (layout !== 'SUMMARY' && !withIds) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
    const ids = withIds
      ? await this.identity.revealStatutoryIds(
          caller,
          rows.map((r) => r.userId),
        )
      : new Map<string, { uan: string | null; esicNumber: string | null }>();
    // Build the file first: the portal layouts refuse with 400 when a member lacks a UAN or ESIC
    // number, and a refused export writes no read row (T-2211, D-22211).
    let file: { fileName: string; csv: string; contentType: string };
    if (layout !== 'SUMMARY') {
      // Portal upload layouts (T-1340, D-1123).
      const people: StatutoryLayoutRow[] = rows.map((r) => ({
        ...r,
        uan: ids.get(r.userId)?.uan ?? null,
        esicNumber: ids.get(r.userId)?.esicNumber ?? null,
      }));
      file =
        layout === 'EPFO_ECR'
          ? {
              fileName: `ecr-${month}.txt`,
              csv: epfoEcrFile(month, people),
              contentType: 'text/plain; charset=utf-8',
            }
          : {
              fileName: `esic-contribution-${month}.csv`,
              csv: esicContributionSheet(month, people),
              contentType: 'text/csv; charset=utf-8',
            };
    } else {
      file = {
        fileName: `statutory-returns-${month}.csv`,
        contentType: 'text/csv; charset=utf-8',
        csv: statutoryReturnCsv(
          month,
          rows.map(({ userId, ...row }) => ({ ...row, ...ids.get(userId) })),
          withIds,
        ),
      };
    }
    // One read of the month's pay for these people, whichever layout (T-2211, D-22211).
    await recordSensitiveListRead(
      this.prisma,
      caller.id,
      'STATUTORY_EXPORT',
      rows.length,
      { month, layout },
    );
    return file;
  }

  /**
   * Yearly ceilings are worked out before the write, so two runs for different months of one year
   * could both see room left. Under an advisory lock the write re-reads the sums and refuses with
   * 409 when they moved since (D-079); running again is safe, it only adds what is missing.
   */
  private async assertYearlyTotalsUnchanged(
    tx: Prisma.TransactionClient,
    components: readonly { seriesId: string; yearlyCapPaise: number | null }[],
    userIds: readonly string[],
    period: Pick<RunPeriod, 'month' | 'weekStart'>,
    before: ReadonlyMap<string, ReadonlyMap<string, number>>,
  ): Promise<void> {
    if (!components.some((c) => c.yearlyCapPaise !== null)) return;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('payroll_yearly_caps'))`;
    const now = await this.paidThisYear(tx, components, userIds, period);
    const key = (m: ReadonlyMap<string, ReadonlyMap<string, number>>) =>
      JSON.stringify(
        userIds.map((id) => [...(m.get(id) ?? new Map()).entries()].sort()),
      );
    if (key(now) !== key(before)) {
      throw new ConflictException(
        'Another payroll run changed this year’s deductions. Run payroll again.',
      );
    }
  }

  /**
   * For the components with a yearly ceiling (D-079): per person, per component, what their other
   * payslips of this financial year already took, monthly and weekly alike (D-101). A voided payslip
   * doesn't count; the period being written (the month's monthly payslip, or the week's) has no payslip
   * in force, so it is left out too. One grouped query, bounded by the run.
   */
  private async paidThisYear(
    db: Pick<Prisma.TransactionClient, '$queryRaw'>,
    components: readonly { seriesId: string; yearlyCapPaise: number | null }[],
    userIds: readonly string[],
    { month, weekStart }: Pick<RunPeriod, 'month' | 'weekStart'>,
  ): Promise<Map<string, Map<string, number>>> {
    // Keyed by series: what earlier versions of a component took counts against the yearly ceiling (T-2337).
    const capped = components
      .filter((c) => c.yearlyCapPaise !== null)
      .map((c) => c.seriesId);
    const byPerson = new Map<string, Map<string, number>>();
    if (capped.length === 0 || userIds.length === 0) return byPerson;
    const year = financialYearOf(month);
    const rows = await db.$queryRaw<
      { userId: string; componentId: string; paid: number }[]
    >`
      SELECT p."userId", c."seriesId" AS "componentId", SUM(d."amountPaise")::int AS paid
      FROM payslip_deductions d
      JOIN deduction_components c ON c."id" = d."componentId"
      JOIN payslips p ON p."id" = d."payslipId"
      WHERE p."archivedAt" IS NULL
        AND p."month" >= ${year.start}::date AND p."month" < ${year.end}::date
        AND NOT (p."month" = ${`${month}-01`}::date
          AND p."weekStart" IS NOT DISTINCT FROM ${weekStart}::date)
        AND c."seriesId" = ANY(${capped}::text[])
        AND p."userId" = ANY(${[...userIds]}::text[])
      GROUP BY p."userId", c."seriesId"`;
    for (const row of rows) {
      const own = byPerson.get(row.userId) ?? new Map<string, number>();
      own.set(row.componentId, row.paid);
      byPerson.set(row.userId, own);
    }
    return byPerson;
  }

  /**
   * Writes the month's payslips (D-027): one for every active person paid monthly who joined by the
   * month's last day (or has no joining date) and has a salary above zero, unless they already
   * have one for that month. The amount is their salary now. Running it again only adds the
   * people still missing, so it is safe to repeat (also when two runs race: duplicates are skipped).
   * A voided payslip doesn't count (T-507, D-030): the run writes the person's payslip again and
   * records it on the void's audit row as the replacement.
   * Each active earning component is worked out from the gross and copied onto the payslip as a
   * line too (T-750, D-083); net = gross + earnings - deductions.
   * A person whose approved final settlement pays the month up to an exit gets a payslip only for the days after it on which they
   * are deployed or employed again (D-1110); deductions, TDS and leave are the month's less what the settlement took.
   * Approved leave of an unpaid type in the month takes pay off: salary x unpaid days / working days
   * (T-761, D-084), stored on the payslip as `unpaidLeaveHalfDays` and `unpaidLeavePaise`.
   * Each active employer contribution component is worked out from the gross and copied onto the
   * payslip too (T-754, D-086); it is the agency's cost and never changes net. The answer totals the
   * cost of the payslips written: gross + earnings + employer contributions.
   * Each active deduction component that applies to the person is worked out from the gross and copied onto the payslip as a
   * line (T-505, D-077), at the person's own rate when the Owner set an override (T-752, D-085); a person whose deductions
   * come to more than gross plus earnings less the unpaid-leave pay gets no payslip and is named in the answer, the others are written.
   */
  async run(
    caller: Caller,
    month: string,
    now: Date = new Date(),
  ): Promise<PayrollRunResponse> {
    if (month > indiaDay(now).slice(0, 7)) {
      throw new BadRequestException(
        "You can't run payroll for a month that hasn't started.",
      );
    }
    // The cycle's own dates from the version in force on its first day (T-1691, T-1722); no version is the calendar month.
    // Versions may be scoped (T-2149, D-2149): each person runs on the most specific scope with a version for the cycle.
    const versions = (
      await this.prisma.payrollCyclePolicy.findMany({
        where: { agencyId: caller.agencyId },
        select: CYCLE_VERSION_SELECT,
        // `PayrollCyclePolicyService.create` caps an agency's versions, so this reads them all.
        take: PAYROLL_CYCLE_VERSIONS_MAX,
      })
    ).map((v) => ({ ...v, effectiveFrom: fromDbDate(v.effectiveFrom) }));
    type Version = (typeof versions)[number];
    const periodOf = (
      { version, first, last, cycleFirst }: CycleWindow<Version>,
      userIds?: string[],
    ): RunPeriod => ({
      month,
      weekStart: null,
      first,
      last,
      payFirst: cycleFirst,
      share: WHOLE_MONTH,
      pay: payRulesOf(version),
      ...(userIds && { userIds }),
    });
    const agencyOnly = versions.filter((v) => v.scopeKind === 'AGENCY');
    const agencyWindow = cycleWindow(agencyOnly, month, NOBODY);
    if (agencyOnly.length === versions.length) {
      return this.generate(caller, periodOf(agencyWindow));
    }
    // Some versions are scoped: group the monthly people by the version and the days they run on, one run per group.
    const people = await this.prisma.user.findMany({
      where: {
        ...inAgency(caller),
        archivedAt: null,
        paymentFrequency: 'MONTHLY',
      },
      select: POLICY_SUBJECT_SELECT,
      orderBy: { id: 'asc' },
      take: PAYROLL_RUN_MAX + 1,
    });
    if (people.length > PAYROLL_RUN_MAX) {
      this.logger.warn(
        `Payroll run refused: more than ${PAYROLL_RUN_MAX} people (read ${people.length}).`,
      );
      throw new UnprocessableEntityException(
        'Too many people to run payroll at once.',
      );
    }
    const groups = new Map<
      string,
      { window: CycleWindow<Version>; ids: string[] }
    >();
    for (const person of people) {
      const window = cycleWindow(versions, month, person);
      const key = `${window.version?.version ?? ''}|${window.first}`;
      const group = groups.get(key) ?? { window, ids: [] };
      group.ids.push(person.id);
      groups.set(key, group);
    }
    let total: PayrollRunResponse | null = null;
    for (const group of groups.values()) {
      const result = await this.generate(
        caller,
        periodOf(group.window, group.ids),
      );
      total = total ? mergeRuns(total, result) : result;
    }
    return total ?? this.generate(caller, periodOf(agencyWindow));
  }

  /**
   * Writes a week's payslips (T-506, D-093): one for every active person paid weekly who joined by the
   * week's Sunday (or has no joining date) and has a salary above zero, unless they already have one for
   * that week. `week` is the week's Monday. The gross is their weekly salary now. Everything else is the
   * monthly run's (D-101): each component is worked out on the monthly-equivalent pay (weekly salary x the
   * Mondays of the month the week starts in) and split across those weeks, and unpaid leave takes the
   * weekly salary / the week's working days off per day. Safe to repeat, and a voided payslip is written
   * again and linked to its void, as in the monthly run.
   */
  async runWeekly(
    caller: Caller,
    week: string,
    now: Date = new Date(),
  ): Promise<PayrollRunResponse> {
    if (weekdayOf(week) !== 1) {
      throw new BadRequestException('A week starts on a Monday.');
    }
    if (week > indiaDay(now)) {
      throw new BadRequestException(
        "You can't run payroll for a week that hasn't started.",
      );
    }
    return this.generate(caller, {
      month: week.slice(0, 7),
      weekStart: week,
      first: week,
      last: addDays(week, 6),
      payFirst: week,
      share: weekShareOf(week),
      pay: DEFAULT_PAY_RULES,
    });
  }

  /** The monthly and the weekly run (D-027, D-093, D-101): one way to write a period's payslips. */
  private async generate(
    caller: Caller,
    period: RunPeriod,
  ): Promise<PayrollRunResponse> {
    const { month, weekStart, share, pay } = period;
    const monthDate = toDbDate(`${month}-01`);
    // Every version, then the one in force for this month per component (T-2337, D-22337): a past
    // cycle keeps the rule of its time. A component whose version in force is switched off is skipped.
    const versions = await this.prisma.deductionComponent.findMany({
      where: { agencyId: caller.agencyId, archivedAt: null },
      select: DEDUCTION_PAYROLL_SELECT,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      take: DEDUCTION_COMPONENTS_MAX * DEDUCTION_VERSIONS_MAX,
    });
    const components = deductionVersionsForCycle(
      versions.map((v) => ({
        ...v,
        effectiveFrom: fromDbDate(v.effectiveFrom),
      })),
      month,
    ).filter((c) => c.active);
    // The earning version in force for this month per component, like the deductions above; a version switched off is skipped.
    const earningVersions = await this.prisma.earningComponent.findMany({
      where: { agencyId: caller.agencyId, archivedAt: null },
      select: {
        id: true,
        seriesId: true,
        effectiveFrom: true,
        name: true,
        kind: true,
        value: true,
        capPaise: true,
        active: true,
        sortOrder: true,
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      take: EARNING_COMPONENTS_MAX * EARNING_VERSIONS_MAX,
    });
    const earningComponents = earningVersionsForCycle(
      earningVersions.map((v) => ({
        ...v,
        effectiveFrom: fromDbDate(v.effectiveFrom),
      })),
      month,
    ).filter((c) => c.active);
    const employerComponents =
      await this.prisma.employerContributionComponent.findMany({
        // The version in force on the last day of the payslip's month (T-900, D-357), the day the preview uses too: a week that
        // ends in the next month is still priced on its own month. A payslip copies it, so a later version never rewrites it.
        where: employerCostInForce(caller.agencyId, monthEndOf(`${month}-01`)),
        select: {
          id: true,
          name: true,
          kind: true,
          value: true,
          capPaise: true,
          appliesToEmployeeTypes: true,
          wageCeilingPaise: true,
          ceilingRule: true,
          wageBase: true,
          rounding: true,
          sortOrder: true,
        },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        take: EMPLOYER_CONTRIBUTION_COMPONENTS_MAX,
      });
    const people = await this.prisma.user.findMany({
      where: {
        ...inAgency(caller),
        archivedAt: null,
        paymentFrequency: weekStart ? 'WEEKLY' : 'MONTHLY',
        ...(period.userIds && { id: { in: period.userIds } }),
        OR: [
          { joiningDate: null },
          { joiningDate: { lte: toDbDate(period.last) } },
        ],
      },
      select: {
        id: true,
        name: true,
        role: true,
        department: true,
        employeeType: true,
        taxRegime: true,
        salaryPaise: true,
        basicSalaryPaise: true,
        joiningDate: true,
        // The period's payslips, voided ones too; at most one is in force (partial unique index).
        payslips: {
          // A monthly payslip is not a weekly one of the month (for someone who changed frequency).
          where: weekStart
            ? { weekStart: toDbDate(weekStart) }
            : { month: monthDate, weekStart: null },
          select: {
            archivedAt: true,
            readThrough: true,
            voided: { select: { id: true, replacementId: true } },
          },
        },
      },
      orderBy: { id: 'asc' },
      take: PAYROLL_RUN_MAX + 1,
    });
    if (people.length > PAYROLL_RUN_MAX) {
      // A business limit, not a server fault: 422, and a warning so ops sees the growth coming.
      this.logger.warn(
        `Payroll run refused: more than ${PAYROLL_RUN_MAX} people (read ${people.length}).`,
      );
      throw new UnprocessableEntityException(
        'Too many people to run payroll at once.',
      );
    }

    const userIds = people.map((p) => p.id);
    // What approved final settlements of the year already pay and took (T-1095, D-1110, T-2507).
    const seriesByName = new Map(versions.map((v) => [v.name, v.seriesId]));
    const settlements = await approvedSettlementsOf(
      this.prisma,
      userIds,
      month,
    );
    const settledOf = new Map<string, SettledPay>(
      people.map((p) => [
        p.id,
        settledPay(
          settlements.filter((s) => s.userId === p.id),
          month,
          seriesByName,
        ),
      ]),
    );
    const paidAgain = await this.daysPaidAgainOf(people, settledOf, period);
    const lastPayslips = await this.lastPayslipsOf(userIds, period);
    /** The first day each person's leave and overtime are read from. */
    const readFromOf = (userId: string) =>
      weekStart
        ? period.first
        : readFrom({
            windowFirst: period.first,
            monthStart: `${month}-01`,
            lastPayslip: lastPayslips.get(userId) ?? null,
            settledThrough: settledOf.get(userId)?.lastMonthThrough ?? null,
          });
    const readFirst = userIds
      .map(readFromOf)
      .reduce((a, b) => (a < b ? a : b), period.first);
    // The last day read. A payslip written again after a void reads to where the voided one did: the next month started after it,
    // whatever cycle the person is on now (T-2507).
    const readThroughOf = new Map(
      people.map((p) => [
        p.id,
        fromDbDate(
          p.payslips.find((slip) => slip.readThrough)?.readThrough ?? null,
        ) ?? period.last,
      ]),
    );
    const readLast = [...readThroughOf.values()].reduce(
      (a, b) => (a > b ? a : b),
      period.last,
    );
    const unpaidLeaves = await unpaidLeavesOf(
      this.prisma,
      userIds,
      readFirst,
      readLast,
    );
    // A person's weekly offs are their most specific scope's (T-2331a) and their holidays are everyone's plus their department's, so their working days and day rate are too (T-2190a).
    // Days after a settlement are priced on the calendar month, as the settlement is (D-355), so its days are read too.
    const monthEnd = monthEndOf(`${month}-01`);
    const agencyRules = await this.leavePolicy.agencyRules(
      caller.agencyId,
      [
        readFirst,
        period.payFirst,
        ...(paidAgain.size > 0 ? [`${month}-01`] : []),
      ].reduce((a, b) => (a < b ? a : b)),
      paidAgain.size > 0 && monthEnd > readLast ? monthEnd : readLast,
    );
    const calendars = new Map<
      string,
      { rules: DayRules; workingDays: number }
    >();
    const calendarOf = (person: PolicySubject) => {
      // Weekly offs may be the person's own (T-2331a), so a calendar is shared by everyone with the same days and department.
      const key = `${departmentKey(person.department ?? '')}|${weeklyOffsFor(agencyRules, person).join()}`;
      const known = calendars.get(key);
      if (known) return known;
      const rules = dayRulesFor(agencyRules, person);
      const calendar = {
        rules,
        workingDays: workingDaysIn(period.payFirst, period.last, rules),
      };
      calendars.set(key, calendar);
      return calendar;
    };

    // Overtime minutes per person from the checked-out days of a monthly period (T-1911). A weekly payslip is gross only (D-093).
    // Scoped attendance rules set overtime first (employee > group > department), then the cycle policy decides (T-2331, D-22331).
    const scopedOvertime = weekStart
      ? new Map<string, Record<AttendanceOvertimeField, number | null>>()
      : await this.attendanceRules.overtimeFor(caller.agencyId, people);
    const overtimeOf = (userId: string) =>
      overtimeRuleOf(scopedOvertime.get(userId), pay);
    const overtimePeople = people.filter(
      (p) => overtimeOf(p.id).multiplierBp !== null,
    );
    const overtimeMinutes: Map<string, number> = weekStart
      ? new Map()
      : await overtimeMinutesOf(
          this.prisma,
          overtimePeople.map((p) => {
            const through = settledOf.get(p.id)?.month.through;
            return {
              userId: p.id,
              standardMinutes: overtimeOf(p.id).standardMinutes,
              // A settlement paid the overtime up to its last day.
              first: through ? addDays(through, 1) : readFromOf(p.id),
              last: readThroughOf.get(p.id) ?? period.last,
            };
          }),
        );

    // Approved incentives each monthly-paid person is owed go on the payslip as one earning line (T-783, D-119).
    // A weekly payslip is gross only (D-093), so those people are paid their incentives by hand.
    const incentivesByPerson: Map<string, PayableIncentives> = weekStart
      ? new Map()
      : await payableIncentives(
          this.prisma,
          people.map((p) => p.id),
          indiaDayStart(addDays(period.last, 1)),
        );

    const paidThisYear = await this.paidThisYear(
      this.prisma,
      components,
      people.map((p) => p.id),
      period,
    );
    // Live per-person exceptions (T-752, D-085), at most one per person and component.
    const overrides = await this.prisma.deductionOverride.findMany({
      where: { archivedAt: null, userId: { in: people.map((p) => p.id) } },
      select: {
        userId: true,
        component: { select: { seriesId: true } },
        exempt: true,
        kind: true,
        value: true,
        capPaise: true,
      },
    });
    // Costs the Owner exempted a person from (T-1100, D-1101), by cost name so they hold across dated versions.
    const exemptions = await this.prisma.employerCostExemption.findMany({
      where: {
        agencyId: caller.agencyId,
        archivedAt: null,
        userId: { in: people.map((p) => p.id) },
      },
      select: { userId: true, componentName: true },
    });
    const exemptByPerson = new Map<string, Set<string>>();
    for (const row of exemptions) {
      const names = exemptByPerson.get(row.userId) ?? new Set<string>();
      names.add(row.componentName);
      exemptByPerson.set(row.userId, names);
    }
    const settledNames: string[] = [];
    const overridesByPerson = new Map<string, DeductionOverrideRule[]>();
    for (const override of overrides) {
      const list = overridesByPerson.get(override.userId) ?? [];
      // An override follows the component's series, so it holds across versions.
      list.push({
        ...override,
        componentId: override.component.seriesId,
      });
      overridesByPerson.set(override.userId, list);
    }
    // TDS on salary (T-751, D-134): monthly payslips only, for people whose regime has rules entered.
    const taxRules = weekStart
      ? new Map<TaxRegime, TaxRule>()
      : await this.taxRules(caller);
    const taxToDate = await this.taxToDate(
      this.prisma,
      taxRules,
      people.map((p) => p.id),
      month,
    );

    let alreadyGenerated = 0;
    let missingSalary = 0;
    const negativeNet: string[] = [];
    const data: Prisma.PayslipCreateManyInput[] = [];
    /** Per person, the money and the component lines of the payslip about to be written. */
    const amountsByPerson = new Map<
      string,
      PayslipAmounts<
        (typeof earningComponents)[number],
        (typeof components)[number]
      >
    >();
    /** Per person, the approved incentives the payslip about to be written pays. */
    const incentivesToPay = new Map<string, PayableIncentives>();
    /** Per person, the overtime minutes and pay of the payslip about to be written (T-1911). */
    const overtimeToPay = new Map<string, { minutes: number; paise: number }>();
    /** Per person, the employer contribution lines of the payslip about to be written. */
    const employerByPerson = new Map<
      string,
      ReturnType<
        typeof computeEmployerContributions<(typeof employerComponents)[number]>
      >['lines']
    >();
    /** Per person, the TDS the payslip about to be written takes. */
    const tdsByPerson = new Map<string, { regime: TaxRegime; paise: number }>();
    /** Per person, the void of their period's payslip that nothing replaces yet. */
    const openVoids = new Map<string, string>();
    for (const person of people) {
      if (person.payslips.some((slip) => slip.archivedAt === null)) {
        alreadyGenerated += 1;
        continue;
      }
      const settled = settledOf.get(person.id) ?? settledPay([], month);
      const { through } = settled.month;
      // An approved settlement pays the month up to its last day, so the run writes no payslip and names the person, unless they
      // are deployed or employed again after it (D-1110). One covered by a payslip pays no salary: that payslip's void is paid here.
      const ranges = paidAgain.get(person.id) ?? [];
      if (through && ranges.length === 0) {
        settledNames.push(person.name);
        continue;
      }
      if (!person.salaryPaise || person.salaryPaise <= 0) {
        missingSalary += 1;
        continue;
      }
      const calendar = calendarOf(person);
      const { rules } = calendar;
      const part: MonthPart | null = through
        ? {
            daysBefore: settled.month.days,
            days: ranges.reduce(
              (total, d) => total + workingDaysIn(d.first, d.last, rules),
              0,
            ),
            workingDays: workingDaysIn(`${month}-01`, monthEnd, rules),
          }
        : null;
      if (part && part.days === 0) {
        settledNames.push(person.name);
        continue;
      }
      const workingDays = part?.workingDays ?? calendar.workingDays;
      const incentive = incentivesByPerson.get(person.id);
      const overtimeMins = overtimeMinutes.get(person.id) ?? 0;
      const overtimePay = overtimePaise(
        person.salaryPaise,
        overtimeMins,
        workingDays,
        overtimeOf(person.id).standardMinutes,
        overtimeOf(person.id).multiplierBp,
      );
      // Nobody is absent before their first day, as in the final settlement (D-355), nor between two deployments.
      const joined = fromDbDate(person.joiningDate);
      const from = readFromOf(person.id);
      const readThrough = readThroughOf.get(person.id) ?? period.last;
      const readRanges: DayRange[] = through
        ? [
            { first: from, last: through },
            ...ranges.map(({ first, last }) => ({
              first,
              last: last < readThrough ? last : readThrough,
            })),
          ]
        : [
            {
              first: joined && joined > from ? joined : from,
              last: readThrough,
            },
          ];
      const unpaidLeaveHalfDays = Math.max(
        0,
        readRanges
          .filter(({ first, last }) => first <= last)
          .reduce(
            (total, { first, last }) =>
              total +
              unpaidHalfDaysIn(
                unpaidLeaves.get(person.id) ?? [],
                first,
                last,
                rules,
              ),
            0,
          ) - settled.month.leaveHalfDays,
      );
      const taxRule = taxRules.get(person.taxRegime);
      const amounts = payslipAmounts({
        salaryPaise: person.salaryPaise,
        share,
        part,
        workingDays,
        earningComponents,
        components: componentsFor(
          components,
          person,
          overridesByPerson.get(person.id),
        ),
        paidThisYear: addTaken(
          paidThisYear.get(person.id),
          settled.takenThisYear,
        ),
        unpaidHalfDays: unpaidLeaveHalfDays,
        // A policy that does not deduct unpaid leave still records the days on the payslip (T-1911).
        unpaidLeaveDeducts: pay.unpaidLeaveDeducts,
        incentivesPaise: incentive?.totalPaise ?? 0,
        overtimePaise: overtimePay,
        tax: taxRule
          ? {
              rule: taxRule,
              month,
              paidThisYearPaise:
                (taxToDate.get(person.id)?.paidPaise ?? 0) +
                settled.earlier.paidPaise,
              tdsThisYearPaise:
                (taxToDate.get(person.id)?.tdsPaise ?? 0) +
                settled.earlier.tdsPaise,
            }
          : null,
        settled: settled.month,
      });
      if (amounts.deductions.exceedsPay) {
        negativeNet.push(person.name);
        continue;
      }
      const { grossPaise, tdsPaise, netPaise } = amounts;
      const exemptNames = exemptByPerson.get(person.id);
      const employer = computeEmployerContributions(
        exemptNames
          ? employerComponents.filter((c) => !exemptNames.has(c.name))
          : employerComponents,
        person.salaryPaise * share.weeks,
        person.employeeType,
        share,
        person.basicSalaryPaise === null
          ? null
          : person.basicSalaryPaise * share.weeks,
        part,
      );
      // Nothing is owed on a payslip with no net pay, so it is paid from the start (T-902, D-340).
      data.push({
        userId: person.id,
        month: monthDate,
        ...(netPaise <= 0 && { disbursementState: 'PAID' as const }),
        ...(weekStart && { weekStart: toDbDate(weekStart) }),
        // The next month reads from the day after this one (T-2507).
        ...(!weekStart && { readThrough: toDbDate(readThrough) }),
        grossPaise,
        earningsPaise: amounts.earningsPaise,
        unpaidLeaveHalfDays,
        unpaidLeavePaise: amounts.unpaidLeavePaise,
        deductionsPaise: amounts.deductions.totalPaise,
        ...(tdsPaise > 0 && { tdsPaise }),
        employerContributionsPaise: employer.totalPaise,
        generatedById: caller.id,
      });
      amountsByPerson.set(person.id, amounts);
      if (tdsPaise > 0) {
        tdsByPerson.set(person.id, {
          regime: person.taxRegime,
          paise: tdsPaise,
        });
      }
      if (incentive) incentivesToPay.set(person.id, incentive);
      if (overtimePay > 0) {
        overtimeToPay.set(person.id, {
          minutes: overtimeMins,
          paise: overtimePay,
        });
      }
      employerByPerson.set(person.id, employer.lines);
      const open = person.payslips.find(
        (slip) => slip.voided !== null && slip.voided.replacementId === null,
      )?.voided;
      if (open) openVoids.set(person.id, open.id);
    }
    const negativeNetPeople = negativeNet.slice(0, NEGATIVE_NET_NAMES_MAX);
    const settled = settledNames.length;
    const settledPeople = settledNames.slice(0, NEGATIVE_NET_NAMES_MAX);
    if (data.length === 0) {
      return {
        month,
        weekStart,
        created: 0,
        alreadyGenerated,
        missingSalary,
        negativeNet: negativeNet.length,
        negativeNetPeople,
        settled,
        settledPeople,
        ...NO_COST,
      };
    }
    // A "payslip ready" notice goes only to a person who can open My payslips now (T-804): the page's
    // roles and the Owner's `payslip.selfService` setting, the same rule as `selfServiceOpen`.
    const selfServiceOn = await this.settings.get(
      'payslip.selfService',
      caller.agencyId,
    );
    const myPayslips = findNavItem('my-payslips');
    const notifyOf = new Set(
      people
        .filter(
          (p) => selfServiceOn && myPayslips && canAccess(p.role, myPayslips),
        )
        .map((p) => p.id),
    );
    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertSettlementsUnchanged(
        tx,
        data.map((d) => d.userId),
        period,
        settlements,
      );
      await this.assertYearlyTotalsUnchanged(
        tx,
        components,
        data.map((d) => d.userId),
        period,
        paidThisYear,
      );
      await this.assertTaxToDateUnchanged(
        tx,
        taxRules,
        data.map((d) => d.userId),
        month,
        taxToDate,
      );
      const rows = await tx.payslip.createManyAndReturn({
        data,
        skipDuplicates: true,
        select: { id: true, userId: true },
      });
      const lines = rows.flatMap((row) =>
        (amountsByPerson.get(row.userId)?.deductions.lines ?? []).map(
          ({ component, amountPaise }) => ({
            payslipId: row.id,
            componentId: component.id,
            name: component.name,
            kind: component.kind,
            value: component.value,
            capPaise: component.capPaise,
            amountPaise,
            sortOrder: component.sortOrder,
          }),
        ),
      );
      const tdsLines = rows.flatMap((row) => {
        const tds = tdsByPerson.get(row.userId);
        if (!tds) return [];
        return [
          {
            payslipId: row.id,
            componentId: null,
            name: tdsLineName(tds.regime),
            kind: 'FLAT_PAISE' as const,
            value: tds.paise,
            capPaise: null,
            amountPaise: tds.paise,
            sortOrder: TDS_LINE_SORT_ORDER,
          },
        ];
      });
      if (lines.length + tdsLines.length > 0)
        await tx.payslipDeduction.createMany({ data: [...lines, ...tdsLines] });
      const earningLines = rows.flatMap((row) =>
        (amountsByPerson.get(row.userId)?.earningLines ?? []).map(
          ({ component, amountPaise }) => ({
            payslipId: row.id,
            componentId: component.id,
            name: component.name,
            kind: component.kind,
            value: component.value,
            capPaise: component.capPaise,
            amountPaise,
            sortOrder: component.sortOrder,
          }),
        ),
      );
      const incentiveLines = rows.flatMap((row) => {
        const incentive = incentivesToPay.get(row.userId);
        if (!incentive) return [];
        return [
          {
            payslipId: row.id,
            componentId: null,
            name: INCENTIVE_LINE_NAME,
            kind: 'FLAT_PAISE' as const,
            value: incentive.totalPaise,
            capPaise: null,
            amountPaise: incentive.totalPaise,
            sortOrder: INCENTIVE_LINE_SORT_ORDER,
          },
        ];
      });
      // The overtime line: `value` holds the overtime minutes it paid (T-1911, D-1911).
      const overtimeLines = rows.flatMap((row) => {
        const overtime = overtimeToPay.get(row.userId);
        if (!overtime) return [];
        return [
          {
            payslipId: row.id,
            componentId: null,
            name: OVERTIME_LINE_NAME,
            kind: 'FLAT_PAISE' as const,
            value: overtime.minutes,
            capPaise: null,
            amountPaise: overtime.paise,
            sortOrder: OVERTIME_LINE_SORT_ORDER,
          },
        ];
      });
      if (
        earningLines.length + incentiveLines.length + overtimeLines.length >
        0
      )
        await tx.payslipEarning.createMany({
          data: [...earningLines, ...incentiveLines, ...overtimeLines],
        });
      for (const row of rows) {
        const incentive = incentivesToPay.get(row.userId);
        if (incentive)
          await payIncentivesOnPayslip(tx, row.id, incentive.ids, caller.id);
      }
      const employerLines = rows.flatMap((row) =>
        (employerByPerson.get(row.userId) ?? []).map(
          ({ component, amountPaise }) => ({
            payslipId: row.id,
            componentId: component.id,
            name: component.name,
            kind: component.kind,
            value: component.value,
            capPaise: component.capPaise,
            amountPaise,
            sortOrder: component.sortOrder,
          }),
        ),
      );
      if (employerLines.length > 0)
        await tx.payslipEmployerContribution.createMany({
          data: employerLines,
        });
      for (const row of rows) {
        const voidId = openVoids.get(row.userId);
        if (voidId) {
          await tx.payslipVoid.update({
            where: { id: voidId },
            data: { replacementId: row.id },
          });
        }
      }
      // Only payslips this run wrote (`rows`), so a payslip another run wrote first notifies once.
      await createNotifications(
        tx,
        rows
          .filter((row) => notifyOf.has(row.userId))
          .map((row) => ({
            userId: row.userId,
            kind: 'PAYSLIP_READY' as const,
            message: weekStart
              ? `Your payslip for the week of ${sentenceDay(weekStart)} is ready.`
              : `Your payslip for ${monthLabel(month)} is ready.`,
          })),
      );
      return rows;
    }, BULK_WRITE_TRANSACTION);
    // A payslip another run wrote in the meantime was skipped: it already exists.
    alreadyGenerated += data.length - created.length;
    const written = new Set(created.map((row) => row.userId));
    const totals = {
      grossPaise: 0,
      earningsPaise: 0,
      unpaidLeavePaise: 0,
      employerContributionsPaise: 0,
    };
    for (const row of data) {
      if (!written.has(row.userId)) continue;
      totals.grossPaise += row.grossPaise;
      totals.earningsPaise += row.earningsPaise ?? 0;
      totals.unpaidLeavePaise += row.unpaidLeavePaise ?? 0;
      totals.employerContributionsPaise += row.employerContributionsPaise ?? 0;
    }
    return {
      month,
      weekStart,
      created: created.length,
      alreadyGenerated,
      missingSalary,
      negativeNet: negativeNet.length,
      negativeNetPeople,
      settled,
      settledPeople,
      ...totals,
      agencyCostPaise: agencyCostPaise(totals),
    };
  }

  /**
   * Per person with an approved final settlement for the month, the days after it on which they are deployed or employed again
   * (D-1110). A person with none is left out. Only for the monthly run: a settlement pays monthly salary.
   */
  private async daysPaidAgainOf(
    people: readonly { id: string; joiningDate: Date | null }[],
    settledOf: ReadonlyMap<string, SettledPay>,
    period: Pick<RunPeriod, 'month' | 'weekStart'>,
  ): Promise<Map<string, DayRange[]>> {
    const result = new Map<string, DayRange[]>();
    if (period.weekStart) return result;
    const settled = people.flatMap((person) => {
      const through = settledOf.get(person.id)?.month.through;
      return through ? [{ ...person, through }] : [];
    });
    if (settled.length === 0) return result;
    const monthStart = `${period.month}-01`;
    const deployments = await this.prisma.employeeDeployment.findMany({
      where: {
        userId: { in: settled.map((p) => p.id) },
        // On hold is not at work.
        status: { in: ['ACTIVE', 'ENDED'] },
        startsOn: { lte: toDbDate(monthEndOf(monthStart)) },
        OR: [{ endsOn: null }, { endsOn: { gte: toDbDate(monthStart) } }],
      },
      select: { userId: true, startsOn: true, endsOn: true },
      take: PAYROLL_RUN_MAX * 31,
    });
    for (const { id, joiningDate, through } of settled) {
      const ranges = daysPaidAgain(
        through,
        deployments.filter((d) => d.userId === id),
        joiningDate,
      );
      if (ranges.length > 0) result.set(id, ranges);
    }
    return result;
  }

  /** Per person, how far the monthly payslip of the month before read (T-2507); absent when it is not there. */
  private async lastPayslipsOf(
    userIds: readonly string[],
    period: Pick<RunPeriod, 'month' | 'weekStart'>,
  ): Promise<Map<string, { readThrough: Date | null }>> {
    if (period.weekStart || userIds.length === 0) return new Map();
    const rows = await this.prisma.payslip.findMany({
      where: {
        userId: { in: [...userIds] },
        month: toDbDate(monthStartOf(addDays(`${period.month}-01`, -1))),
        weekStart: null,
        archivedAt: null,
      },
      select: { userId: true, readThrough: true },
      take: PAYROLL_RUN_MAX,
    });
    return new Map(rows.map((r) => [r.userId, r]));
  }

  /**
   * A final settlement approved after the run read them would pay the month beside this payslip, or move the year's tax and
   * ceilings (T-2507). Both sides lock the person's `users` row, so the second one sees the first; running again counts it. The lock
   * leaves the key alone (NO KEY UPDATE): an approval holds a key-share lock on its approver, who may be paid by this run.
   * Weekly pay has no settlement.
   */
  private async assertSettlementsUnchanged(
    tx: Prisma.TransactionClient,
    userIds: readonly string[],
    period: Pick<RunPeriod, 'month' | 'weekStart'>,
    before: readonly { id: string; userId: string }[],
  ): Promise<void> {
    if (period.weekStart) return;
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" IN (${Prisma.join([...userIds])}) ORDER BY "id" FOR NO KEY UPDATE`;
    const now = await approvedSettlementsOf(tx, userIds, period.month);
    const known = new Set(before.map((s) => s.id));
    if (now.some((s) => !known.has(s.id))) {
      throw new ConflictException(
        'A final settlement was just approved. Run payroll again.',
      );
    }
  }

  /** The Owner's tax rules by regime; a regime with none entered is absent, so its people have no TDS (T-751, D-134). */
  private async taxRules(caller: Caller): Promise<Map<TaxRegime, TaxRule>> {
    const rows = await this.prisma.taxRegimeConfig.findMany({
      where: inAgency(caller),
      select: {
        regime: true,
        standardDeductionPaise: true,
        rebateLimitPaise: true,
        rebateMaxPaise: true,
        cessBasisPoints: true,
        slabs: {
          select: { fromPaise: true, rateBasisPoints: true },
          orderBy: { fromPaise: 'asc' },
          take: TAX_SLABS_MAX,
        },
      },
      take: TAX_REGIMES.length,
    });
    return new Map(rows.map(({ regime, ...rule }) => [regime, rule]));
  }

  /**
   * Per person, what they were paid (gross + earnings - unpaid leave) and what TDS was taken in the financial year's
   * months before `month`, from payslips in force, weekly ones too (T-751, D-134). Later months are left out: this
   * month's projection already covers them. One grouped query, only when some regime has rules.
   */
  private async taxToDate(
    db: Pick<Prisma.TransactionClient, 'payslip'>,
    taxRules: ReadonlyMap<TaxRegime, TaxRule>,
    userIds: readonly string[],
    month: string,
  ): Promise<Map<string, { paidPaise: number; tdsPaise: number }>> {
    const byPerson = new Map<string, { paidPaise: number; tdsPaise: number }>();
    if (taxRules.size === 0 || userIds.length === 0) return byPerson;
    const rows = await db.payslip.groupBy({
      by: ['userId'],
      where: {
        archivedAt: null,
        userId: { in: [...userIds] },
        month: {
          gte: toDbDate(financialYearOf(month).start),
          lt: toDbDate(`${month}-01`),
        },
      },
      _sum: {
        grossPaise: true,
        earningsPaise: true,
        unpaidLeavePaise: true,
        tdsPaise: true,
      },
    });
    for (const row of rows) {
      byPerson.set(row.userId, {
        paidPaise:
          (row._sum.grossPaise ?? 0) +
          (row._sum.earningsPaise ?? 0) -
          (row._sum.unpaidLeavePaise ?? 0),
        tdsPaise: row._sum.tdsPaise ?? 0,
      });
    }
    return byPerson;
  }

  /**
   * TDS is worked out from the person's earlier payslips before the write, so a run for an earlier month landing in
   * between would leave it stale. Under an advisory lock the write reads them again and refuses with 409 when they
   * moved; running again is safe (T-751, D-134, as the yearly ceilings of D-079).
   */
  private async assertTaxToDateUnchanged(
    tx: Prisma.TransactionClient,
    taxRules: ReadonlyMap<TaxRegime, TaxRule>,
    userIds: readonly string[],
    month: string,
    before: ReadonlyMap<string, { paidPaise: number; tdsPaise: number }>,
  ): Promise<void> {
    if (taxRules.size === 0) return;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('payroll_tax_to_date'))`;
    const now = await this.taxToDate(tx, taxRules, userIds, month);
    const key = (
      m: ReadonlyMap<string, { paidPaise: number; tdsPaise: number }>,
    ) =>
      JSON.stringify(
        userIds.map((id) => [
          m.get(id)?.paidPaise ?? 0,
          m.get(id)?.tdsPaise ?? 0,
        ]),
      );
    if (key(now) !== key(before)) {
      throw new ConflictException(
        'Another payroll run changed this year’s tax. Run payroll again.',
      );
    }
  }

  /**
   * Voids a wrong payslip (T-507, D-030): archives it and writes the audit row (who, when, why) in
   * one transaction. The month is then free, so the next payroll run writes the person's payslip
   * again from their salary at that time. 404 outside the caller's scope, 409 when it is already
   * void (also when two people void it at once).
   */
  async void(
    caller: Caller,
    id: string,
    reason: string,
  ): Promise<PayslipVoidResponse> {
    const row = await this.prisma.payslip.findFirst({
      where: { AND: [{ id }, payslipScope(caller)] },
      select: { archivedAt: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    if (row.archivedAt) {
      throw new ConflictException('This payslip is already void.');
    }
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      // Only a payslip still in force changes, so a second void racing this one gets 409.
      const { count } = await tx.payslip.updateMany({
        where: { id, archivedAt: null, disbursedPaise: 0 },
        data: { archivedAt: now },
      });
      if (count === 0) {
        // Money the bank has paid keeps the payslip: reverse the payment first (T-902, D-339).
        const paid = await tx.payslip.count({
          where: { id, archivedAt: null, disbursedPaise: { gt: 0 } },
        });
        if (paid > 0) {
          throw new ConflictException(
            'The bank has paid this payslip. Reverse the payment before voiding it.',
          );
        }
        throw new ConflictException(
          'Someone else just voided this payslip. Refresh to see it.',
        );
      }
      await tx.payslipVoid.create({
        data: { payslipId: id, reason, voidedById: caller.id, createdAt: now },
        select: { id: true },
      });
      // The incentives it paid are owed again, for the replacement payslip (T-783, D-119).
      await releaseIncentivesOfPayslip(tx, id, caller.id);
    }, BULK_WRITE_TRANSACTION);
    // Read back outside the transaction, like `withReplaces`.
    const audit = await this.prisma.payslipVoid.findUniqueOrThrow({
      where: { payslipId: id },
      select: VOID_SELECT,
    });
    return toVoidResponse(audit);
  }
}
