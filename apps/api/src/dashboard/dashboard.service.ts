import { Injectable } from '@nestjs/common';
import {
  INTERVIEW_OUTCOMES,
  canManage,
  canSchedule,
  canSeeInvoiceTiles,
  canSeeRevenueTiles,
  canSeeSalary,
  isAccounts,
  isOwner,
  isPermissionModule,
  isRecruiter,
  permissionActionsOf,
  STAGES,
  todaysInterviewsHref,
} from '@fa/shared';
import { onOpenDay } from '../attendance/attendance-day.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { hasSubmissionWhere } from '../candidates/candidate-stage.js';
import { contractsEnding } from '../clients/contract-worklist.js';
import {
  attendancePeopleScope,
  attendanceScope,
  candidateTotalsScope,
  expenseScope,
  interviewTotalsScope,
  invoiceScope,
  leaveScope,
  paymentScope,
  payslipScope,
  requirementScope,
  submissionTotalsScope,
  taskScope,
} from '../common/data-scope.js';
import {
  indiaDayRange,
  indiaDayStart,
  monthEndOf,
  nextMonthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { interviewOutcomeWhere } from '../common/interview-outcome.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { approvedInMonthWhere } from '../expenses/approved-in-month.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  invoiceTotals,
  issuedBetween,
  standingWhere,
} from '../invoices/invoice-totals.js';
import { joiningsTotalsReach } from '../joinings/joinings-reach.js';
import { joiningsWhere } from '../joinings/joinings.service.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { loadPipelineRules } from '../pipeline-config/pipeline-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { dueWindowWhere } from '../tasks/tasks.service.js';
import { dashboardAlerts } from './alerts.js';
import {
  DashboardResponse,
  DashboardTile,
  InterviewOutcomeCount,
  PipelineStageCount,
  type TileUnit,
} from './dto/dashboard.response.js';
import { periodsAt, type DashboardPeriods } from './periods.js';
import { dashboardTargets } from './targets.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;
type Body = Pick<
  DashboardResponse,
  'tiles' | 'pipeline' | 'interviewOutcomes' | 'contractsEnding'
>;
type Db = Prisma.TransactionClient;
/** Whether the caller may open a page, by its nav slug: the `view` permission of the module it belongs to. */
type MayView = (slug: string) => boolean;

function tile(
  key: string,
  label: string,
  value: number,
  extra: { unit?: TileUnit; of?: number; href?: string } = {},
): DashboardTile {
  return { key, label, value, unit: extra.unit ?? 'COUNT', ...extra };
}

/**
 * Role dashboards (T-601, D-036). Every number is counted here, in one repeatable-read
 * transaction so the tiles agree with each other, and every query composes the caller's data
 * scope with `AND` (never inside `OR`). Tiles a role may not see are left out, not zeroed, and so are the money tiles and
 * alerts of a module the Owner switched off for the caller (D-661, T-2508): the page they open would refuse them.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly permissions: PermissionsService,
  ) {}

  async get(user: Caller, now = new Date()): Promise<DashboardResponse> {
    const periods = periodsAt(now);
    const mayView = await this.mayView(user);
    const teamLeadTargets = await this.settings.get(
      'performance.teamLeadTargets',
      user.agencyId,
    );
    const contractAlertDays = await this.settings.get(
      'clients.contractAlertDays',
      user.agencyId,
    );
    const fundingPayoutDay = await this.settings.get(
      'payroll.fundingPayoutDay',
      user.agencyId,
    );
    const fundingAlertDays = await this.settings.get(
      'payroll.fundingAlertDays',
      user.agencyId,
    );
    const body = await this.prisma.$transaction(
      async (db) => ({
        ...(await this.forRole(db, user, periods, now, mayView)),
        alerts: await dashboardAlerts(
          db,
          user,
          {
            now,
            today: periods.today,
            contractAlertDays,
            fundingPayoutDay,
            fundingAlertDays,
          },
          mayView,
        ),
        // Target against achievement (T-808): the recruiting roles; Accounts has none.
        targets: await dashboardTargets(
          db,
          user,
          periods.monthStart,
          teamLeadTargets,
        ),
      }),
      READ_TRANSACTION,
    );
    return { generatedAt: now.toISOString(), periods, ...body };
  }

  /** One read of the caller's overrides; a page outside the permission builder is always open here. */
  private async mayView(user: Caller): Promise<MayView> {
    const { items } = await this.permissions.mine(user);
    const open = new Set<string>(
      items
        .filter((i) => i.action === 'view' && i.allowed)
        .map((i) => i.module),
    );
    return (slug) =>
      !isPermissionModule(slug) ||
      !permissionActionsOf(slug).includes('view') ||
      open.has(slug);
  }

  private forRole(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
    now: Date,
    mayView: MayView,
  ): Promise<Body> {
    if (canSchedule(user.role))
      return this.lead(db, user, periods, now, mayView);
    if (isRecruiter(user.role)) return this.recruiter(db, user, periods, now);
    if (isAccounts(user.role)) return this.accounts(db, user, periods, mayView);
    return unknownRole(user.role);
  }

  /** Owner, Manager and TL: the same tiles over a wider or narrower scope. */
  private async lead(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
    now: Date,
    mayView: MayView,
  ): Promise<Body> {
    const tiles = [
      await this.openRequirements(db, user, 'Open requirements'),
      await this.submissionsThisWeek(db, user, periods),
      await this.interviewsToday(db, user, periods),
      // Links to this month's Joined tab (T-767, T-2432, T-2507: the month view also lists joinings still to come and
      // dropped ones); the month is explicit so the list and the tile count agree
      // across India midnight at month end. The Recruiter's tile has no link, as Joinings is not theirs to open.
      await this.joiningsThisMonth(db, user, periods, 'Joinings this month', {
        href: `/joinings?view=joined&month=${periods.monthStart.slice(0, 7)}`,
      }),
    ];

    const [present, headcount, pendingLeave] = [
      await db.attendanceDay.count({
        where: {
          AND: [
            attendanceScope(user),
            onOpenDay(now, db.user.fields),
            { user: { archivedAt: null } },
          ],
        },
      }),
      await db.user.count({
        where: { AND: [attendancePeopleScope(user), { archivedAt: null }] },
      }),
      // The leave the caller may decide: the same rule as `GET /leaves?toDecide`.
      await db.leaveRequest.count({
        where: {
          AND: [
            leaveScope(user),
            { status: 'PENDING' },
            isOwner(user.role) ? {} : { user: { reportsToId: user.id } },
          ],
        },
      }),
    ];
    tiles.push(
      tile('teamAttendanceToday', 'Checked in today', present, {
        of: headcount,
        href: '/attendance?tab=team',
      }),
      tile('pendingLeave', 'Leave to approve', pendingLeave, {
        href: '/attendance?tab=leave&view=decide',
      }),
    );

    if (canManage(user.role)) {
      const pending = await db.expense.count({
        where: this.pendingExpenses(user),
      });
      tiles.push(
        tile('pendingExpenses', 'Pending expenses', pending, {
          href: '/expenses?status=PENDING',
        }),
      );
    }
    if (canSeeSalary(user.role) && mayView('payroll')) {
      tiles.push(...(await this.payslipTiles(db, user, periods)));
    }
    if (canSeeInvoiceTiles(user.role) && mayView('invoices')) {
      tiles.push(...(await this.invoiceTiles(db, user, periods)));
    }
    if (canSeeRevenueTiles(user.role)) {
      tiles.push(...(await this.revenueTiles(db, user, periods, mayView)));
    }
    return {
      tiles,
      pipeline: await this.pipeline(db, user),
      // The donut is the Owner's and Manager's; a Team Lead has the tiles only.
      ...(canManage(user.role)
        ? { interviewOutcomes: await this.interviewOutcomes(db, user, periods) }
        : {}),
      // The contract alert (T-773) is for the roles that run clients; the widget hides it at 0.
      ...(canManage(user.role)
        ? {
            contractsEnding: await contractsEnding(
              db,
              user,
              periods.today,
              await this.settings.get(
                'clients.contractAlertDays',
                user.agencyId,
              ),
            ),
          }
        : {}),
    };
  }

  private async recruiter(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
    now: Date,
  ): Promise<Body> {
    const due: Prisma.TaskWhereInput = {
      AND: [
        taskScope(user),
        { assigneeId: user.id, archivedAt: null },
        dueWindowWhere('DUE', toDbDate(periods.today)),
      ],
    };
    const tiles = [
      await this.openRequirements(db, user, 'My open requirements'),
      await this.submissionsThisWeek(
        db,
        user,
        periods,
        'My submissions this week',
      ),
      await this.interviewsToday(db, user, periods, 'My interviews today'),
      await this.joiningsThisMonth(db, user, periods, 'My joinings this month'),
      await this.recruiterMonth(db, user, periods),
      tile(
        'tasksDue',
        'My tasks due or overdue',
        await db.task.count({ where: { AND: [due, { kind: 'TASK' }] } }),
        { href: '/tasks?due=DUE' },
      ),
      tile(
        'followUpsDue',
        'Follow-ups due or overdue',
        await db.task.count({ where: { AND: [due, { kind: 'FOLLOW_UP' }] } }),
        { href: '/follow-ups?due=DUE' },
      ),
      tile(
        'checkedInToday',
        'Checked in today',
        await db.attendanceDay.count({
          where: {
            AND: [attendanceScope(user), onOpenDay(now, db.user.fields)],
          },
        }),
        { href: '/attendance' },
      ),
    ];
    return { tiles: tiles.flat(), pipeline: await this.pipeline(db, user) };
  }

  /**
   * A Recruiter's own month (T-1735, Excel ORG-009): submissions made and interviews held (not cancelled)
   * this month, in the caller's scope, so they equal the numbers on the Recruiter's Targets & rewards page.
   */
  private async recruiterMonth(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
  ): Promise<DashboardTile[]> {
    const from = indiaDayStart(periods.monthStart);
    const to = indiaDayStart(nextMonthStartOf(periods.monthStart));
    const submissions = await db.submission.count({
      where: {
        AND: [
          submissionTotalsScope(user),
          LIVE_SUBMISSION,
          { createdAt: { gte: from, lt: to } },
        ],
      },
    });
    const interviews = await db.interview.count({
      where: {
        AND: [
          interviewTotalsScope(user),
          { submission: LIVE_SUBMISSION },
          { scheduledAt: { gte: from, lt: to } },
          { status: { not: 'CANCELLED' } },
        ],
      },
    });
    // No list holds a month of submissions or rounds; Targets & rewards shows both numbers for this month (T-2507).
    const href = '/performance';
    return [
      tile('submissionsThisMonth', 'My submissions this month', submissions, {
        href,
      }),
      tile('interviewsThisMonth', 'My interviews this month', interviews, {
        href,
      }),
    ];
  }

  /** Accounts: finance only. Their submission and requirement scopes are empty, so no pipeline. */
  private async accounts(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
    mayView: MayView,
  ): Promise<Body> {
    const pending = await db.expense.aggregate({
      where: this.pendingExpenses(user),
      _count: { _all: true },
      _sum: { amountPaise: true },
    });
    const month = periods.monthStart.slice(0, 7);
    const approved = await db.expense.aggregate({
      where: {
        AND: [
          expenseScope(user),
          { archivedAt: null },
          approvedInMonthWhere(month),
        ],
      },
      _count: { _all: true },
      _sum: { amountPaise: true },
    });
    const expensesHref = '/expenses?status=PENDING';
    const approvedHref = `/expenses?approved=${month}`;
    return {
      tiles: [
        tile('pendingExpenses', 'Pending expenses', pending._count._all, {
          href: expensesHref,
        }),
        tile(
          'pendingExpensesAmount',
          'Pending expense amount',
          pending._sum.amountPaise ?? 0,
          { unit: 'PAISE', href: expensesHref },
        ),
        tile(
          'approvedExpensesThisMonth',
          'Expenses approved this month',
          approved._count._all,
          { href: approvedHref },
        ),
        tile(
          'approvedExpensesAmountThisMonth',
          'Approved this month',
          approved._sum.amountPaise ?? 0,
          { unit: 'PAISE', href: approvedHref },
        ),
        ...(mayView('payroll')
          ? await this.payslipTiles(db, user, periods)
          : []),
        ...(canSeeInvoiceTiles(user.role) && mayView('invoices')
          ? await this.invoiceTiles(db, user, periods)
          : []),
        ...(canSeeRevenueTiles(user.role)
          ? await this.revenueTiles(db, user, periods, mayView)
          : []),
      ],
    };
  }

  private pendingExpenses(user: Caller): Prisma.ExpenseWhereInput {
    return {
      AND: [expenseScope(user), { archivedAt: null, status: 'PENDING' }],
    };
  }

  /**
   * What clients still owe, and the part of it past its due date (T-515, D-053). Both come from
   * `invoiceTotals`, the helper behind the Outstanding total on `/invoices`, over `invoiceScope`
   * (void invoices left out), so a tile equals that page's total.
   */
  private async invoiceTiles(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
  ): Promise<DashboardTile[]> {
    const scope = invoiceScope(user);
    const outstanding = await invoiceTotals(db, scope);
    const overdue = await invoiceTotals(db, {
      AND: [scope, standingWhere('OVERDUE', periods.today, db.invoice.fields)],
    });
    return [
      tile(
        'invoicesOutstanding',
        'Outstanding invoices',
        outstanding.outstandingPaise,
        { unit: 'PAISE', href: '/invoices' },
      ),
      tile('invoicesOverdue', 'Overdue invoices', overdue.outstandingPaise, {
        unit: 'PAISE',
        href: '/invoices?standing=OVERDUE',
      }),
    ];
  }

  /**
   * Money raised and money in this India month (T-808, F-006). Raised is Client billing's Invoiced
   * (`issuedBetween` + `invoiceTotals`, the helpers behind the invoice list's Invoiced total and the
   * revenue chart, D-116) and Collected is the live cash payments received in the month (the Payments
   * list's total for the same dates; TDS withheld is not cash). Both run under the caller's invoice
   * scope, so a Manager's are their own clients' only; each links to the list for the month.
   */
  private async revenueTiles(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
    mayView: MayView,
  ): Promise<DashboardTile[]> {
    const month = periods.monthStart.slice(0, 7);
    const from = periods.monthStart;
    const to = monthEndOf(periods.monthStart);
    const tiles: DashboardTile[] = [];
    if (mayView('invoices')) {
      const raised = await invoiceTotals(db, {
        AND: [invoiceScope(user), issuedBetween(from, to)],
      });
      tiles.push(
        tile(
          'revenueRaisedThisMonth',
          'Invoiced this month',
          raised.invoicedPaise,
          { unit: 'PAISE', href: `/invoices?month=${month}` },
        ),
      );
    }
    if (mayView('payments')) {
      const collected = await db.payment.aggregate({
        where: {
          AND: [
            paymentScope(user),
            { archivedAt: null },
            { receivedOn: { gte: toDbDate(from), lte: toDbDate(to) } },
          ],
        },
        _sum: { amountPaise: true },
      });
      tiles.push(
        tile(
          'revenueCollectedThisMonth',
          'Collected this month',
          collected._sum.amountPaise ?? 0,
          { unit: 'PAISE', href: `/payments?month=${month}` },
        ),
      );
    }
    return tiles;
  }

  private async payslipTiles(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
  ): Promise<DashboardTile[]> {
    const month = periods.monthStart.slice(0, 7);
    const payslips = await db.payslip.aggregate({
      where: {
        AND: [
          payslipScope(user),
          { archivedAt: null, month: toDbDate(periods.monthStart) },
        ],
      },
      _count: { _all: true },
      _sum: { grossPaise: true },
    });
    const href = `/payroll?month=${month}`;
    return [
      tile('payslipsThisMonth', 'Payslips this month', payslips._count._all, {
        href,
      }),
      tile(
        'payslipsGrossThisMonth',
        'Gross pay on payslips this month',
        payslips._sum.grossPaise ?? 0,
        { unit: 'PAISE', href },
      ),
    ];
  }

  private async openRequirements(
    db: Db,
    user: Caller,
    label: string,
  ): Promise<DashboardTile> {
    const count = await db.requirement.count({
      where: {
        AND: [requirementScope(user), { archivedAt: null, status: 'OPEN' }],
      },
    });
    return tile('openRequirements', label, count, {
      href: '/requirements?status=OPEN',
    });
  }

  /** Submission rows created since Monday 00:00 India time. */
  private async submissionsThisWeek(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
    label = 'Submissions this week',
  ): Promise<DashboardTile> {
    const count = await db.submission.count({
      where: {
        AND: [
          submissionTotalsScope(user),
          LIVE_SUBMISSION,
          { createdAt: { gte: indiaDayStart(periods.weekStart) } },
        ],
      },
    });
    return tile('submissionsThisWeek', label, count);
  }

  /** Interviews of live submissions on today's India day, in the caller's scope; any status. */
  private todaysInterviews(
    user: Caller,
    periods: DashboardPeriods,
  ): Prisma.InterviewWhereInput {
    return {
      AND: [
        interviewTotalsScope(user),
        { submission: LIVE_SUBMISSION },
        { scheduledAt: indiaDayRange(periods.today) },
      ],
    };
  }

  /** Interviews on today's India day that were not cancelled: the total of the donut and of the list it links to. */
  private async interviewsToday(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
    label = 'Interviews today',
  ): Promise<DashboardTile> {
    const count = await db.interview.count({
      where: {
        AND: [
          this.todaysInterviews(user, periods),
          interviewOutcomeWhere('ALL'),
        ],
      },
    });
    return tile('interviewsToday', label, count, {
      href: todaysInterviewsHref(),
    });
  }

  /**
   * Today's interviews per outcome (T-776, D-107), every outcome in `INTERVIEW_OUTCOMES` order.
   * Each count is `interviewOutcomeWhere` over the same filter as the Today list, so a segment
   * equals `GET /interviews?when=TODAY&outcome=`, and the four add up to the Interviews today tile.
   */
  private async interviewOutcomes(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
  ): Promise<InterviewOutcomeCount[]> {
    const today = this.todaysInterviews(user, periods);
    const counts: InterviewOutcomeCount[] = [];
    for (const outcome of INTERVIEW_OUTCOMES) {
      const count = await db.interview.count({
        where: { AND: [today, interviewOutcomeWhere(outcome)] },
      });
      counts.push({ outcome, count });
    }
    return counts;
  }

  /**
   * Joinings whose joining date falls in this India calendar month, for a live submission at
   * Joined now (T-432, D-095): the `where` of the Joined tab for the month, so the tile equals the list it opens
   * (T-2507), except that a TL's tile also counts the vendor rows the list hides from them (T-2486a, D-22486a). `link.href` is where the tile leads, if anywhere.
   */
  private async joiningsThisMonth(
    db: Db,
    user: Caller,
    periods: DashboardPeriods,
    label = 'Joinings this month',
    link: { href?: string } = {},
  ): Promise<DashboardTile> {
    const count = await db.joining.count({
      where: joiningsWhere(
        user,
        { joined: true, month: periods.monthStart.slice(0, 7) },
        joiningsTotalsReach(user),
      ),
    });
    return tile('joiningsThisMonth', label, count, link);
  }

  /**
   * How many people the page of each pipeline step lists (T-2394, T-2507), in `STAGES` order. A step opens
   * Candidates narrowed to the stage, which lists a person once however many submissions they have there;
   * Selected opens the Selected page, which lists submissions. A step the agency switched off is left out once nobody is
   * in it, as on the board (T-2508).
   */
  private async pipeline(db: Db, user: Caller): Promise<PipelineStageCount[]> {
    const rules = await loadPipelineRules(db, user.agencyId);
    const off = new Set(rules.filter((r) => !r.enabled).map((r) => r.stage));
    const counts: PipelineStageCount[] = [];
    for (const stage of STAGES) {
      const count =
        stage === 'SELECTED'
          ? await db.submission.count({
              where: {
                AND: [submissionTotalsScope(user), LIVE_SUBMISSION, { stage }],
              },
            })
          : await db.candidate.count({
              where: {
                AND: [
                  candidateTotalsScope(user),
                  { archivedAt: null },
                  hasSubmissionWhere(submissionTotalsScope(user), [{ stage }]),
                ],
              },
            });
      if (count > 0 || !off.has(stage)) counts.push({ stage, count });
    }
    return counts;
  }
}

function unknownRole(role: never): never {
  throw new Error(`No dashboard for role ${String(role)}.`);
}
