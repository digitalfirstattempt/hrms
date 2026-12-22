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
  type TaxRegime,
  findNavItem,
  netPayPaise,
  type StatutoryLayout,
  OVERTIME_STANDARD_MINUTES_DEFAULT,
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
import { ownPayslipScope, payslipScope } from '../common/data-scope.js';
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
  computeDeductions,
  financialYearOf,
  type DeductionOverrideRule,
} from './deductions.js';
import { workedMinutes } from '../attendance/attendance-day.js';
import { computeEarnings } from './earnings.js';
import { AttendanceRulesService } from '../attendance-rules/attendance-rules.service.js';
import { overtimeMinutesIn, overtimePaise } from './overtime.js';
import { EmployeeIdentityService } from '../employees/employee-identity.service.js';
import { statutoryReturnCsv } from './statutory-csv.js';
import {
  epfoEcrFile,
  esicContributionSheet,
  type StatutoryLayoutRow,
} from './statutory-layouts.js';
import { monthlyTds, tdsLineName, type TaxRule } from './tds.js';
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
  weekdayOf,
  type DayRules,
} from '../leave-policy/working-days.js';
import {
  unpaidHalfDaysIn,
  unpaidLeaveAmount,
  workingDaysIn,
  type UnpaidLeave,
} from './unpaid-leave.js';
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
  /** First and last day, `YYYY-MM-DD`, both included. */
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

/** What the payroll policy decides about overtime and unpaid leave (T-1911, D-1911). */
interface PayRules {
  /** Basis points of the hourly rate; null = overtime is not paid. */
  overtimeMultiplierBp: number | null;
  overtimeStandardMinutes: number;
  unpaidLeaveDeducts: boolean;
}

/** No version, or a weekly run: overtime is not paid and unpaid leave takes pay off, as before T-1911. */
const DEFAULT_PAY_RULES: PayRules = {
  overtimeMultiplierBp: null,
  overtimeStandardMinutes: OVERTIME_STANDARD_MINUTES_DEFAULT,
  unpaidLeaveDeducts: true,
};

/** The overtime earning line prints after the component lines and the incentives line, before TDS (T-1911). */
export const OVERTIME_LINE_NAME = 'Overtime';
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
    return this.page(where, query);
  }

  /** One of the caller's own payslips, or 404 (someone else's included). 403 while self-service is off. */
  async findOwn(caller: Caller, id: string): Promise<PayslipResponse> {
    await this.assertSelfService(caller);
    return this.findInScope(id, ownPayslipScope(caller));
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
    return this.page({ AND: filters }, query);
  }

  private async page(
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
      items: await this.withReplaces(rows),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalGrossPaise: sum._sum.grossPaise ?? 0,
    };
  }

  /** A payslip in the caller's scope, or 404. A voided payslip is a 404 too (T-507). */
  async findOne(caller: Caller, id: string): Promise<PayslipResponse> {
    const payslip = await this.findInScope(id, payslipScope(caller));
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
    id: string,
    scope: Prisma.PayslipWhereInput,
  ): Promise<PayslipResponse> {
    const row = await this.prisma.payslip.findFirst({
      where: { AND: [{ id }, scope, { archivedAt: null }] },
      select: PAYSLIP_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const [response] = await this.withReplaces([row]);
    return response;
  }

  /**
   * The responses, each with the void it re-issues (T-507). Read in a second query, by the page's
   * ids: as a nested select inside the list's transaction Prisma runs it in parallel on one connection.
   */
  private async withReplaces(rows: PayslipRow[]): Promise<PayslipResponse[]> {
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
    return rows.map((row) => toResponse(row, byReplacement.get(row.id)));
  }

  /**
   * What a month's payslips in force cost the agency (T-754, D-086): gross + earnings - unpaid leave + employer
   * contributions, with each contribution's total. Sums in the database over the caller's scope,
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
    const [sum, statutoryPayslips, byName] = await this.prisma.$transaction(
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
    return {
      month,
      payslips: sum._count._all,
      statutoryPayslips,
      ...totals,
      deductionsPaise,
      netPaise: netPayPaise({ ...totals, deductionsPaise }),
      agencyCostPaise: agencyCostPaise(totals),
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
      pay: version
        ? {
            overtimeMultiplierBp: version.overtimeMultiplierBp ?? null,
            overtimeStandardMinutes:
              version.overtimeStandardMinutes ??
              OVERTIME_STANDARD_MINUTES_DEFAULT,
            unpaidLeaveDeducts: version.unpaidLeaveDeducts ?? true,
          }
        : DEFAULT_PAY_RULES,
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

    const unpaidLeaves = await this.unpaidLeavesOf(
      people.map((p) => p.id),
      toDbDate(period.first),
      toDbDate(period.last),
    );
    // A person's holidays are everyone's plus their department's, so their working days and day rate are too (T-2190a).
    const agencyRules = await this.leavePolicy.agencyRules(
      caller.agencyId,
      period.first < period.payFirst ? period.first : period.payFirst,
      period.last,
    );
    const calendars = new Map<
      string,
      { rules: DayRules; workingDays: number }
    >();
    const calendarOf = (department: string | null) => {
      const key = departmentKey(department ?? '');
      const known = calendars.get(key);
      if (known) return known;
      const rules = dayRulesFor(agencyRules, department);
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
    const overtimeOf = (userId: string) => {
      const scoped = scopedOvertime.get(userId);
      return {
        multiplierBp: scoped?.overtimeMultiplierBp ?? pay.overtimeMultiplierBp,
        standardMinutes:
          scoped?.overtimeStandardMinutes ?? pay.overtimeStandardMinutes,
      };
    };
    const overtimePeople = people.filter(
      (p) => overtimeOf(p.id).multiplierBp !== null,
    );
    const overtimeMinutes: Map<string, number> = weekStart
      ? new Map()
      : await this.overtimeMinutesOf(
          overtimePeople.map((p) => ({
            userId: p.id,
            standardMinutes: overtimeOf(p.id).standardMinutes,
          })),
          period.first,
          period.last,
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
    // People whose approved final settlement pays their pay for this month (T-1095, D-1110): the run writes no
    // payslip for them and names them. A settlement covered by a live payslip pays no pending salary, so it
    // never skips (a later void of that payslip must still be paid by the re-run).
    // One approved for the month before already took that month's unpaid leave, so this month reads leave from its 1st (T-2507).
    const lastMonth = monthStartOf(addDays(`${month}-01`, -1));
    const settlements = await this.prisma.deploymentSettlement.findMany({
      where: {
        userId: { in: people.map((p) => p.id) },
        month: { in: [toDbDate(lastMonth), monthDate] },
        status: 'APPROVED',
        coveredByPayslip: false,
      },
      select: { userId: true, month: true },
    });
    const settledIn = (day: string) =>
      new Set(
        settlements
          .filter((s) => fromDbDate(s.month) === day)
          .map((s) => s.userId),
      );
    const settledIds = settledIn(`${month}-01`);
    const settledLastMonth = settledIn(lastMonth);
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
    /** Per person, the deduction lines of the payslip about to be written. */
    const linesByPerson = new Map<
      string,
      ReturnType<typeof computeDeductions<(typeof components)[number]>>['lines']
    >();
    /** Per person, the earning lines of the payslip about to be written. */
    const earningsByPerson = new Map<
      string,
      ReturnType<
        typeof computeEarnings<(typeof earningComponents)[number]>
      >['lines']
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
      if (settledIds.has(person.id)) {
        settledNames.push(person.name);
        continue;
      }
      if (!person.salaryPaise || person.salaryPaise <= 0) {
        missingSalary += 1;
        continue;
      }
      const { rules, workingDays } = calendarOf(person.department);
      // Components are monthly amounts: worked out on a month's pay, then this payslip's share (D-101).
      const monthGrossPaise = person.salaryPaise * share.weeks;
      const earnings = computeEarnings(
        earningComponents,
        monthGrossPaise,
        share,
      );
      const incentive = incentivesByPerson.get(person.id);
      const overtimeMins = overtimeMinutes.get(person.id) ?? 0;
      const overtimePay = overtimePaise(
        person.salaryPaise,
        overtimeMins,
        workingDays,
        overtimeOf(person.id).standardMinutes,
        overtimeOf(person.id).multiplierBp,
      );
      // Overtime is pay on top of the salary like incentives, so it moves tax and deductions the same way.
      const incentivePaise = (incentive?.totalPaise ?? 0) + overtimePay;
      // Nobody is absent before their first day, as in the final settlement (D-355).
      const leaveFrom = [
        period.first,
        fromDbDate(person.joiningDate) ?? '',
        settledLastMonth.has(person.id) ? `${month}-01` : '',
      ].reduce((a, b) => (a > b ? a : b));
      const unpaidLeaveHalfDays = unpaidHalfDaysIn(
        unpaidLeaves.get(person.id) ?? [],
        leaveFrom,
        period.last,
        rules,
      );
      // A policy that does not deduct unpaid leave still records the days on the payslip (T-1911).
      const unpaidLeavePaise = pay.unpaidLeaveDeducts
        ? unpaidLeaveAmount(
            person.salaryPaise,
            unpaidLeaveHalfDays,
            workingDays,
          )
        : 0;
      const taxRule = taxRules.get(person.taxRegime);
      const tdsPaise = taxRule
        ? monthlyTds({
            rule: taxRule,
            month,
            paidThisYearPaise: taxToDate.get(person.id)?.paidPaise ?? 0,
            tdsThisYearPaise: taxToDate.get(person.id)?.tdsPaise ?? 0,
            monthPayPaise:
              person.salaryPaise +
              earnings.totalPaise +
              incentivePaise -
              unpaidLeavePaise,
            regularPayPaise: person.salaryPaise + earnings.totalPaise,
          }).tdsPaise
        : 0;
      const deductions = computeDeductions(
        componentsFor(components, person, overridesByPerson.get(person.id)),
        monthGrossPaise,
        paidThisYear.get(person.id),
        earnings.totalPaise + incentivePaise - unpaidLeavePaise,
        share,
        tdsPaise,
      );
      if (deductions.exceedsPay) {
        negativeNet.push(person.name);
        continue;
      }
      const exemptNames = exemptByPerson.get(person.id);
      const employer = computeEmployerContributions(
        exemptNames
          ? employerComponents.filter((c) => !exemptNames.has(c.name))
          : employerComponents,
        monthGrossPaise,
        person.employeeType,
        share,
        person.basicSalaryPaise === null
          ? null
          : person.basicSalaryPaise * share.weeks,
      );
      // Nothing is owed on a payslip with no net pay, so it is paid from the start (T-902, D-340).
      const netPaise =
        person.salaryPaise +
        earnings.totalPaise +
        incentivePaise -
        unpaidLeavePaise -
        deductions.totalPaise;
      data.push({
        userId: person.id,
        month: monthDate,
        ...(netPaise <= 0 && { disbursementState: 'PAID' as const }),
        ...(weekStart && { weekStart: toDbDate(weekStart) }),
        grossPaise: person.salaryPaise,
        earningsPaise: earnings.totalPaise + incentivePaise,
        unpaidLeaveHalfDays,
        unpaidLeavePaise,
        deductionsPaise: deductions.totalPaise,
        ...(tdsPaise > 0 && { tdsPaise }),
        employerContributionsPaise: employer.totalPaise,
        generatedById: caller.id,
      });
      linesByPerson.set(person.id, deductions.lines);
      if (tdsPaise > 0) {
        tdsByPerson.set(person.id, {
          regime: person.taxRegime,
          paise: tdsPaise,
        });
      }
      earningsByPerson.set(person.id, earnings.lines);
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
      await this.assertNotSettled(
        tx,
        data.map((d) => d.userId),
        period,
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
        (linesByPerson.get(row.userId) ?? []).map(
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
        (earningsByPerson.get(row.userId) ?? []).map(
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
   * A final settlement approved after the run read them would pay the month beside this payslip (T-2507). Both sides lock the
   * person's `users` row, so the second one sees the first; running again skips the person (D-1110). Weekly pay has no settlement.
   */
  private async assertNotSettled(
    tx: Prisma.TransactionClient,
    userIds: readonly string[],
    period: Pick<RunPeriod, 'month' | 'weekStart'>,
  ): Promise<void> {
    if (period.weekStart) return;
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" IN (${Prisma.join([...userIds])}) ORDER BY "id" FOR UPDATE`;
    const settled = await tx.deploymentSettlement.count({
      where: {
        userId: { in: [...userIds] },
        month: toDbDate(`${period.month}-01`),
        status: 'APPROVED',
        coveredByPayslip: false,
      },
    });
    if (settled > 0) {
      throw new ConflictException(
        'A final settlement for this month was just approved. Run payroll again.',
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
   * Per person, the overtime minutes of their checked-out days in the period (T-1911, D-1911): worked minutes (breaks out)
   * past the policy's standard day, day by day. Bounded by the run's size x 31 days.
   */
  private async overtimeMinutesOf(
    people: readonly { userId: string; standardMinutes: number }[],
    first: string,
    last: string,
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (people.length === 0) return result;
    const userIds = people.map((p) => p.userId);
    const standardOf = new Map(
      people.map((p) => [p.userId, p.standardMinutes]),
    );
    const days = await this.prisma.attendanceDay.findMany({
      where: {
        userId: { in: [...userIds] },
        day: { gte: toDbDate(first), lte: toDbDate(last) },
        checkOutAt: { not: null },
      },
      select: {
        userId: true,
        checkInAt: true,
        checkOutAt: true,
        breaks: { select: { startedAt: true, endedAt: true } },
      },
      take: PAYROLL_RUN_MAX * 31,
    });
    const worked = new Map<string, (number | null)[]>();
    for (const d of days) {
      const own = worked.get(d.userId) ?? [];
      own.push(workedMinutes(d.checkInAt, d.checkOutAt, d.breaks));
      worked.set(d.userId, own);
    }
    for (const [userId, minutes] of worked) {
      result.set(
        userId,
        overtimeMinutesIn(minutes, standardOf.get(userId) ?? 0),
      );
    }
    return result;
  }

  /**
   * Per person, their approved leave of an unpaid type that touches the period (D-084, D-101). Bounded: a
   * person has at most 31 requests in a month (one day each), so the cap is the run's size x 31.
   */
  private async unpaidLeavesOf(
    userIds: readonly string[],
    first: Date,
    last: Date,
  ): Promise<Map<string, UnpaidLeave[]>> {
    const byPerson = new Map<string, UnpaidLeave[]>();
    if (userIds.length === 0) return byPerson;
    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        userId: { in: [...userIds] },
        status: 'APPROVED',
        leaveType: { paid: false },
        startDate: { lte: last },
        endDate: { gte: first },
      },
      select: {
        userId: true,
        startDate: true,
        endDate: true,
        startHalf: true,
        endHalf: true,
        halfDays: true,
      },
      take: PAYROLL_RUN_MAX * 31,
    });
    for (const row of rows) {
      const own = byPerson.get(row.userId) ?? [];
      own.push({
        startDate: fromDbDate(row.startDate),
        endDate: fromDbDate(row.endDate),
        startHalf: row.startHalf,
        endHalf: row.endHalf,
        halfDays: row.halfDays,
      });
      byPerson.set(row.userId, own);
    }
    return byPerson;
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
