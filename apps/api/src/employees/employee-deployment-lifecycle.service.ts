import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  canSeeSettlement,
  cycleWindow,
  DEDUCTION_COMPONENTS_MAX,
  DEDUCTION_VERSIONS_MAX,
  deductionVersionsForCycle,
  EARNING_COMPONENTS_MAX,
  EARNING_VERSIONS_MAX,
  earningVersionsForCycle,
  PAYROLL_CYCLE_VERSIONS_MAX,
  TAX_SLABS_MAX,
  type DeploymentEventKind,
  type PolicySubject,
} from '@fa/shared';
import { AttendanceRulesService } from '../attendance-rules/attendance-rules.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { flagUnderCommitment } from '../clients/headcount-commitment.js';
import { lockClient } from '../clients/lock-client.js';
import { employeeDeploymentScope } from '../common/data-scope.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  monthEndOf,
  monthStartOf,
  nextMonthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { deployedOn, isDeployedOn } from '../common/deployed-on.js';
import { settlementPaymentState } from '../common/settlement-payment-state.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { POLICY_SUBJECT_SELECT } from '../common/policy-scope.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import { payableIncentives } from '../incentives/incentive-payroll.js';
import { CYCLE_VERSION_SELECT } from '../payroll-cycle-policy/payroll-cycle-policy.service.js';
import { componentsFor, financialYearOf } from '../payroll/deductions.js';
import { overtimePaise } from '../payroll/overtime.js';
import { overtimeRuleOf, payRulesOf } from '../payroll/pay-rules.js';
import {
  overtimeMinutesOf,
  readFrom,
  unpaidLeavesOf,
} from '../payroll/period-reads.js';
import {
  addTaken,
  approvedSettlementsOf,
  settledPay,
  type SettledLine,
  type SettledPay,
} from '../payroll/settled-pay.js';
import { unpaidHalfDaysIn, workingDaysIn } from '../payroll/unpaid-leave.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { settlementAmounts } from './deployment-settlement.js';
import type {
  BulkExitDeploymentsDto,
  ConfirmJoiningDto,
  ExitDeploymentDto,
  TransferDeploymentDto,
} from './dto/deployment-lifecycle.dto.js';
import type {
  BulkExitResponse,
  ContractImpactResponse,
  DeploymentEventPage,
  DeploymentExitResponse,
  DeploymentTransferResponse,
  SettlementResponse,
} from './dto/deployment-lifecycle.response.js';
import type { ListDeploymentEventsQuery } from './dto/list-deployment-events.query.js';
import {
  DEPLOYMENT_SELECT,
  EmployeeDeploymentsService,
  toResponse,
} from './employee-deployments.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Tx = Prisma.TransactionClient;

const SETTLEMENT_SELECT = {
  id: true,
  deploymentId: true,
  status: true,
  lastWorkingDay: true,
  month: true,
  monthlySalaryPaise: true,
  workedDays: true,
  workingDays: true,
  coveredByPayslip: true,
  salaryDuePaise: true,
  unpaidLeaveHalfDays: true,
  unpaidLeavePaise: true,
  deductionsPaise: true,
  deductionLines: true,
  noticePeriodDays: true,
  noticeGivenOn: true,
  noticeShortDays: true,
  dailySalaryPaise: true,
  noticeShortfallPaise: true,
  earningsPaise: true,
  earningLines: true,
  incentivesPaise: true,
  tdsPaise: true,
  tdsRegime: true,
  netPaise: true,
  computedAt: true,
  approvedAt: true,
  approvedBy: { select: PERSON_SELECT },
  // The bank's one payment of it, if any (T-1092).
  disbursements: {
    where: { status: 'PAID' },
    select: { paidOn: true },
    take: 1,
  },
} satisfies Prisma.DeploymentSettlementSelect;

/** The figures of a draft that must still be the same when it is approved (T-2507). */
const DRAFT_FIGURES_SELECT = {
  monthlySalaryPaise: true,
  workedDays: true,
  workingDays: true,
  coveredByPayslip: true,
  salaryDuePaise: true,
  unpaidLeaveHalfDays: true,
  unpaidLeavePaise: true,
  earningsPaise: true,
  incentivesPaise: true,
  deductionsPaise: true,
  tdsPaise: true,
  noticeShortfallPaise: true,
  netPaise: true,
} satisfies Prisma.DeploymentSettlementSelect;

type DraftFigures = Prisma.DeploymentSettlementGetPayload<{
  select: typeof DRAFT_FIGURES_SELECT;
}>;

const DRAFT_FIGURES = Object.keys(
  DRAFT_FIGURES_SELECT,
) as (keyof DraftFigures)[];

type SettlementRow = Prisma.DeploymentSettlementGetPayload<{
  select: typeof SETTLEMENT_SELECT;
}>;

const NOT_FOUND = 'This deployment was not found.';
const NOT_ACTIVE_CONFIRM = 'Only an active deployment can be confirmed.';
const ALREADY_CONFIRMED = 'The joining is already confirmed.';
const NOT_ACTIVE_TRANSFER = 'Only an active deployment can be transferred.';
const ALREADY_ACTIVE =
  'This employee already has an active deployment. End it or put it on hold first.';
const CONFIRM_BEFORE_START =
  'The joining cannot be confirmed before the start.';
const FUTURE_DAY = 'This date cannot be in the future.';
const TRANSFER_BEFORE_START =
  'The transfer date must be after the start of the current deployment.';
const NOTICE_BEFORE_START = 'The notice cannot be given before the start.';
const EXIT_BEFORE_START = 'The last working day cannot be before the start.';
const NOTICE_AFTER_LAST_DAY =
  'Notice cannot be given after the last working day.';
const NO_SETTLEMENT = 'This deployment has no settlement yet.';
const NOT_ENDED = 'The deployment has not ended.';
const NOT_AN_EXIT =
  'This deployment ended in a transfer, not an exit. A settlement is drafted when the person exits.';
const PAYSLIP_NOW_COVERS =
  'A payslip now pays this month. Recalculate the settlement first.';
const DRAFT_OUTDATED =
  'The figures changed since this settlement was calculated. Recalculate this settlement first.';
const SETTLEMENT_LOCKED = 'An approved settlement cannot be changed.';
const INCENTIVES_CHANGED =
  'The approved incentives changed. Recalculate the settlement first.';
const WEEKLY_NOTE = 'Weekly-paid people have no settlement draft.';
const NO_SALARY_NOTE = 'No salary is set, so no settlement draft was made.';

function toSettlement(row: SettlementRow): SettlementResponse {
  const {
    lastWorkingDay,
    month,
    computedAt,
    approvedAt,
    noticeGivenOn,
    disbursements,
    ...rest
  } = row;
  const paid = disbursements.at(0);
  return {
    ...rest,
    noticeGivenOn: noticeGivenOn ? fromDbDate(noticeGivenOn) : null,
    noticeShortfallUnrecoveredPaise:
      row.noticeShortDays * row.dailySalaryPaise - row.noticeShortfallPaise,
    lastWorkingDay: fromDbDate(lastWorkingDay),
    month: fromDbDate(month).slice(0, 7),
    // The component series on a stored line is for the next payslip's sums, not for the reader.
    deductionLines: (row.deductionLines as unknown as SettledLine[]).map(
      ({ name, amountPaise }) => ({ name, amountPaise }),
    ),
    earningLines:
      row.earningLines as unknown as SettlementResponse['earningLines'],
    computedAt: computedAt.toISOString(),
    approvedAt: approvedAt?.toISOString() ?? null,
    paymentState:
      row.status === 'APPROVED'
        ? settlementPaymentState(row.netPaise, paid !== undefined)
        : null,
    paidOn: fromDbDate(paid?.paidOn ?? null),
  };
}

/**
 * Deployment lifecycle and final settlement (T-904, F-171, D-354 to D-356): confirm the joining, transfer (end
 * the old deployment and start the new one in one transaction), exit with a reason and last working day, the
 * exit's settlement draft and the read-only contract impact. Every step writes an `employee_deployment_events` row
 * in its transaction, under `lockClient`. Reuses `EmployeeDeploymentsService` for scope and the shared checks.
 */
@Injectable()
export class EmployeeDeploymentLifecycleService {
  private readonly logger = new Logger(EmployeeDeploymentLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly deployments: EmployeeDeploymentsService,
    private readonly leavePolicy: LeavePolicyService,
    private readonly attendanceRules: AttendanceRulesService,
  ) {}

  async confirmJoining(caller: Caller, id: string, dto: ConfirmJoiningDto) {
    const current = await this.deployments.writable(caller, id);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, current.clientId);
      const locked = await this.deployments.writable(caller, id, tx);
      if (locked.status !== 'ACTIVE') {
        throw new ConflictException(NOT_ACTIVE_CONFIRM);
      }
      const done = await tx.employeeDeployment.findUniqueOrThrow({
        where: { id },
        select: { joiningConfirmedOn: true },
      });
      if (done.joiningConfirmedOn) {
        throw new ConflictException(ALREADY_CONFIRMED);
      }
      const day = dto.confirmedOn ?? indiaDay(new Date());
      if (day > indiaDay(new Date())) throw new BadRequestException(FUTURE_DAY);
      if (day < fromDbDate(locked.startsOn)) {
        throw new BadRequestException(CONFIRM_BEFORE_START);
      }
      const updated = await tx.employeeDeployment.update({
        where: { id },
        data: { joiningConfirmedOn: toDbDate(day) },
        select: DEPLOYMENT_SELECT,
      });
      await this.event(tx, caller, id, 'JOINING_CONFIRMED', day);
      return updated;
    });
    return toResponse(row);
  }

  async transfer(
    caller: Caller,
    id: string,
    dto: TransferDeploymentDto,
  ): Promise<DeploymentTransferResponse> {
    const current = await this.deployments.writable(caller, id);
    await this.deployments.visibleClient(caller, dto.clientId);
    const newId = randomUUID();
    try {
      const { from, to } = await this.prisma.$transaction(async (tx) => {
        // Both clients are locked in id order so two transfers the other way round cannot deadlock.
        const clientIds = [...new Set([current.clientId, dto.clientId])].sort();
        for (const clientId of clientIds) await lockClient(tx, clientId);
        const locked = await this.deployments.writable(caller, id, tx);
        if (locked.status !== 'ACTIVE') {
          throw new ConflictException(NOT_ACTIVE_TRANSFER);
        }
        await this.deployments.visibleClient(caller, dto.clientId, tx);
        await this.deployments.assertAgreement(
          dto.clientId,
          dto.agreementId,
          tx,
        );
        const oldStart = fromDbDate(locked.startsOn);
        if (dto.startsOn <= oldStart) {
          throw new BadRequestException(TRANSFER_BEFORE_START);
        }
        if (dto.startsOn > indiaDay(new Date())) {
          throw new BadRequestException(FUTURE_DAY);
        }
        const lastDay = addDays(dto.startsOn, -1);
        await this.deployments.assertTimesheetsHold(
          tx,
          id,
          locked,
          oldStart,
          lastDay,
        );
        const ended = await tx.employeeDeployment.update({
          where: { id },
          data: { status: 'ENDED', endsOn: toDbDate(lastDay) },
          select: DEPLOYMENT_SELECT,
        });
        await tx.employeeDeploymentChange.create({
          data: {
            deploymentId: id,
            fromStatus: 'ACTIVE',
            toStatus: 'ENDED',
            changedById: caller.id,
          },
        });
        await this.event(
          tx,
          caller,
          id,
          'TRANSFER_OUT',
          dto.startsOn,
          dto.reason,
          newId,
        );
        const started = await tx.employeeDeployment.create({
          data: {
            id: newId,
            userId: locked.userId,
            clientId: dto.clientId,
            agreementId: dto.agreementId ?? null,
            site: dto.site,
            branch: dto.branch ?? null,
            department: dto.department ?? null,
            startsOn: toDbDate(dto.startsOn),
            status: 'ACTIVE',
            createdById: caller.id,
            changes: {
              create: {
                fromStatus: null,
                toStatus: 'ACTIVE',
                changedById: caller.id,
              },
            },
          },
          select: DEPLOYMENT_SELECT,
        });
        await this.event(
          tx,
          caller,
          newId,
          'TRANSFER_IN',
          dto.startsOn,
          dto.reason,
          id,
        );
        // The person left the old contract: flag it if that took it under its commitment (T-1093, D-1112).
        await flagUnderCommitment(tx, caller, locked.agreementId, id);
        return { from: ended, to: started };
      });
      return { from: toResponse(from), to: toResponse(to) };
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(ALREADY_ACTIVE);
      throw error;
    }
  }

  async exit(
    caller: Caller,
    id: string,
    dto: ExitDeploymentDto,
  ): Promise<DeploymentExitResponse> {
    const current = await this.deployments.writable(caller, id);
    const { deployment, settlement, note, shortBy } =
      await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, current.clientId);
        const locked = await this.deployments.writable(caller, id, tx);
        const startsOn = fromDbDate(locked.startsOn);
        if (dto.lastWorkingDay < startsOn) {
          throw new BadRequestException(EXIT_BEFORE_START);
        }
        if (dto.lastWorkingDay > indiaDay(new Date())) {
          throw new BadRequestException(FUTURE_DAY);
        }
        if (dto.noticeGivenOn && dto.noticeGivenOn < startsOn) {
          throw new BadRequestException(NOTICE_BEFORE_START);
        }
        if (dto.noticeGivenOn && dto.noticeGivenOn > dto.lastWorkingDay) {
          throw new BadRequestException(NOTICE_AFTER_LAST_DAY);
        }
        await this.deployments.assertTimesheetsHold(
          tx,
          id,
          locked,
          startsOn,
          dto.lastWorkingDay,
        );
        const ended = await tx.employeeDeployment.update({
          where: { id },
          data: {
            status: 'ENDED',
            endsOn: toDbDate(dto.lastWorkingDay),
            noticeGivenOn: dto.noticeGivenOn
              ? toDbDate(dto.noticeGivenOn)
              : null,
          },
          select: DEPLOYMENT_SELECT,
        });
        await tx.employeeDeploymentChange.create({
          data: {
            deploymentId: id,
            fromStatus: locked.status,
            toStatus: 'ENDED',
            changedById: caller.id,
          },
        });
        await this.event(
          tx,
          caller,
          id,
          'EXIT',
          dto.lastWorkingDay,
          dto.reason,
        );
        const draft = await this.writeDraft(
          tx,
          caller,
          id,
          locked.userId,
          dto.lastWorkingDay,
        );
        // An ON_HOLD person was not counted in the headcount, so their exit changes nothing (T-1093, D-1112).
        const shortBy =
          locked.status === 'ACTIVE'
            ? await flagUnderCommitment(tx, caller, locked.agreementId, id)
            : null;
        return {
          deployment: ended,
          settlement: draft.row,
          note: draft.note,
          shortBy,
        };
      });
    return {
      deployment: toResponse(deployment),
      settlement:
        settlement && canSeeSettlement(caller.role)
          ? toSettlement(settlement)
          : null,
      settlementNote:
        !settlement && canSeeSettlement(caller.role) ? note : null,
      underCommitmentBy: shortBy,
    };
  }

  /**
   * Exits several deployments with the same day and reason (T-1094, D-1107). Each goes through `exit` in its own
   * transaction, so one person gets one exit event and one settlement draft, and a failure (out of scope, already
   * ended, timesheets) is reported for that person without undoing the rest.
   */
  async bulkExit(
    caller: Caller,
    dto: BulkExitDeploymentsDto,
  ): Promise<BulkExitResponse> {
    const { deploymentIds, ...body } = dto;
    const results: BulkExitResponse['results'] = [];
    for (const deploymentId of deploymentIds) {
      try {
        const exit = await this.exit(caller, deploymentId, body);
        results.push({ deploymentId, ok: true, exit, error: null });
      } catch (e) {
        if (e instanceof HttpException && e.getStatus() < 500) {
          results.push({
            deploymentId,
            ok: false,
            exit: null,
            error: e.message,
          });
          continue;
        }
        // Earlier exits are already committed, so report this one as failed and keep the partial result.
        this.logger.error(
          `Bulk exit failed for a deployment: ${e instanceof Error ? e.name : 'UnknownError'}`,
        );
        results.push({
          deploymentId,
          ok: false,
          exit: null,
          error: 'This exit could not be completed. Try it again.',
        });
      }
    }
    const exited = results.filter((r) => r.ok).length;
    return { results, exited, failed: results.length - exited };
  }

  async events(
    caller: Caller,
    id: string,
    query: ListDeploymentEventsQuery,
  ): Promise<DeploymentEventPage> {
    await this.visible(caller, id);
    const where = { deploymentId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.employeeDeploymentEvent.findMany({
        where,
        select: {
          id: true,
          kind: true,
          effectiveOn: true,
          reason: true,
          relatedDeploymentId: true,
          createdAt: true,
          createdBy: { select: PERSON_SELECT },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.employeeDeploymentEvent.count({ where }),
    ]);
    const relatedIds = rows.flatMap((r) =>
      r.relatedDeploymentId ? [r.relatedDeploymentId] : [],
    );
    const related = await this.prisma.employeeDeployment.findMany({
      where: {
        AND: [{ id: { in: relatedIds } }, employeeDeploymentScope(caller)],
      },
      select: { id: true, site: true, client: { select: { name: true } } },
    });
    const byId = new Map(related.map((r) => [r.id, r]));
    return {
      items: rows.map(
        ({ relatedDeploymentId, effectiveOn, createdAt, ...r }) => {
          const other = relatedDeploymentId
            ? byId.get(relatedDeploymentId)
            : null;
          return {
            ...r,
            effectiveOn: fromDbDate(effectiveOn),
            related: other
              ? {
                  id: other.id,
                  clientName: other.client.name,
                  site: other.site,
                }
              : null,
            createdAt: createdAt.toISOString(),
          };
        },
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async contractImpact(
    caller: Caller,
    id: string,
  ): Promise<ContractImpactResponse> {
    const row = await this.prisma.employeeDeployment.findFirst({
      where: { AND: [{ id }, employeeDeploymentScope(caller)] },
      select: {
        id: true,
        clientId: true,
        agreementId: true,
        status: true,
        startsOn: true,
        endsOn: true,
        client: { select: { id: true, code: true, name: true } },
        agreement: {
          select: {
            id: true,
            title: true,
            kind: true,
            status: true,
            effectiveOn: true,
            expiresOn: true,
            committedHeadcount: true,
          },
        },
      },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const today = indiaDay(new Date());
    const [clientHeadcount, agreementHeadcount] =
      await this.prisma.$transaction([
        this.prisma.employeeDeployment.count({
          where: { clientId: row.clientId, ...deployedOn(today) },
        }),
        this.prisma.employeeDeployment.count({
          where: row.agreementId
            ? { agreementId: row.agreementId, ...deployedOn(today) }
            : { id: { in: [] } },
        }),
      ]);
    const counts = isDeployedOn(row, today) ? 1 : 0;
    const committed = row.agreement?.committedHeadcount ?? null;
    return {
      deploymentId: row.id,
      client: row.client,
      agreement: row.agreement
        ? {
            id: row.agreement.id,
            title: row.agreement.title,
            kind: row.agreement.kind,
            status: row.agreement.status,
            effectiveOn: fromDbDate(row.agreement.effectiveOn),
            expiresOn: fromDbDate(row.agreement.expiresOn),
          }
        : null,
      committedHeadcount: committed,
      underCommitmentAfterExit:
        committed !== null && agreementHeadcount - counts < committed,
      countsInHeadcount: counts === 1,
      clientHeadcount,
      clientHeadcountAfterExit: clientHeadcount - counts,
      agreementHeadcount: row.agreementId ? agreementHeadcount : null,
      agreementHeadcountAfterExit: row.agreementId
        ? agreementHeadcount - counts
        : null,
    };
  }

  async settlement(caller: Caller, id: string): Promise<SettlementResponse> {
    await this.visible(caller, id);
    const row = await this.prisma.deploymentSettlement.findUnique({
      where: { deploymentId: id },
      select: SETTLEMENT_SELECT,
    });
    if (!row) throw new NotFoundException(NO_SETTLEMENT);
    return toSettlement(row);
  }

  /** Works the draft out again (or makes it for a deployment ended another way) while it is still a draft. */
  async calculate(caller: Caller, id: string): Promise<SettlementResponse> {
    const dep = await this.visible(caller, id);
    if (dep.status !== 'ENDED' || !dep.endsOn) {
      throw new ConflictException(NOT_ENDED);
    }
    const lastDay = fromDbDate(dep.endsOn);
    const result = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, dep.clientId);
      const exit = await tx.employeeDeploymentEvent.count({
        where: { deploymentId: id, kind: 'EXIT' },
      });
      if (exit === 0) throw new ConflictException(NOT_AN_EXIT);
      const existing = await tx.deploymentSettlement.findUnique({
        where: { deploymentId: id },
        select: { status: true },
      });
      if (existing?.status === 'APPROVED') {
        throw new ConflictException(SETTLEMENT_LOCKED);
      }
      const draft = await this.writeDraft(tx, caller, id, dep.userId, lastDay);
      if (!draft.row) throw new ConflictException(draft.note);
      await this.event(tx, caller, id, 'SETTLEMENT_RECALCULATED', lastDay);
      return draft.row;
    });
    return toSettlement(result);
  }

  async approve(caller: Caller, id: string): Promise<SettlementResponse> {
    const dep = await this.visible(caller, id);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, dep.clientId);
      // The lock a payroll run also takes: a payslip or a second settlement for the month waits for this one (T-2507). It leaves
      // the key alone, so the approver's own foreign key below never waits for a run that holds the approver's row.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${dep.userId} FOR NO KEY UPDATE`;
      const draft = await tx.deploymentSettlement.findUnique({
        where: { deploymentId: id },
        select: {
          status: true,
          month: true,
          incentiveIds: true,
          ...DRAFT_FIGURES_SELECT,
        },
      });
      if (draft?.status === 'DRAFT' && !draft.coveredByPayslip) {
        const covered = await tx.payslip.count({
          where: {
            userId: dep.userId,
            month: draft.month,
            weekStart: null,
            archivedAt: null,
          },
        });
        if (covered > 0) throw new ConflictException(PAYSLIP_NOW_COVERS);
      }
      if (draft?.status === 'DRAFT') {
        await this.assertDraftCurrent(tx, caller, id, dep, draft);
        await this.payIncentives(
          tx,
          caller,
          dep.userId,
          draft.incentiveIds as unknown as string[],
        );
      }
      const done = await tx.deploymentSettlement.updateMany({
        where: { deploymentId: id, status: 'DRAFT' },
        data: {
          status: 'APPROVED',
          approvedAt: new Date(),
          approvedById: caller.id,
        },
      });
      if (done.count === 0) {
        const exists = await tx.deploymentSettlement.count({
          where: { deploymentId: id },
        });
        throw exists
          ? new ConflictException(SETTLEMENT_LOCKED)
          : new NotFoundException(NO_SETTLEMENT);
      }
      await this.event(
        tx,
        caller,
        id,
        'SETTLEMENT_APPROVED',
        indiaDay(new Date()),
      );
      return tx.deploymentSettlement.findUniqueOrThrow({
        where: { deploymentId: id },
        select: SETTLEMENT_SELECT,
      });
    });
    return toSettlement(row);
  }

  /**
   * The month of an exit: its rules for this person, the day their leave and overtime are read from, the working days of the month
   * and the ones up to the last day that no other approved settlement pays (T-2507). A settlement pays every working day up to its
   * last one, so a second exit in the month starts after it.
   */
  private async exitMonth(
    tx: Tx,
    caller: Caller,
    person: PolicySubject & { joiningDate: Date | null },
    lastDay: string,
    settled: SettledPay,
  ) {
    const monthStart = monthStartOf(lastDay);
    const monthEnd = monthEndOf(lastDay);
    const versions = await tx.payrollCyclePolicy.findMany({
      where: { agencyId: caller.agencyId },
      select: CYCLE_VERSION_SELECT,
      take: PAYROLL_CYCLE_VERSIONS_MAX,
    });
    const window = cycleWindow(
      versions.map((v) => ({
        ...v,
        effectiveFrom: fromDbDate(v.effectiveFrom),
      })),
      monthStart.slice(0, 7),
      person,
    );
    const lastPayslip = await tx.payslip.findFirst({
      where: {
        userId: person.id,
        month: toDbDate(monthStartOf(addDays(monthStart, -1))),
        weekStart: null,
        archivedAt: null,
      },
      select: { readThrough: true },
    });
    // Leave the last payslip did not read yet (its cycle ended before the month did) is taken here (T-2507).
    const cutoff = readFrom({
      windowFirst: window.first,
      monthStart,
      lastPayslip,
      settledThrough: settled.lastMonthThrough,
    });
    const { through } = settled.month;
    const joined = fromDbDate(person.joiningDate);
    const later = (a: string, b: string | null) => (b && b > a ? b : a);
    // Someone who joined again after a settled exit was employed before it: their leave is read from the start all the same.
    const leaveFrom = later(
      cutoff,
      through && joined && joined > through ? null : joined,
    );
    const first = later(
      later(monthStart, joined),
      through && addDays(through, 1),
    );
    const rules = await this.leavePolicy.rules(
      caller.agencyId,
      cutoff < monthStart ? cutoff : monthStart,
      monthEnd,
      tx,
      person.department,
    );
    return {
      monthStart,
      rules,
      pay: payRulesOf(window.version),
      leaveFrom,
      overtimeFrom: later(leaveFrom, through && addDays(through, 1)),
      workingDays: workingDaysIn(monthStart, monthEnd, rules),
      workedDays: first > lastDay ? 0 : workingDaysIn(first, lastDay, rules),
    };
  }

  /**
   * 409 when the settlement worked out now is not the draft (T-2507): another settlement, a payslip, leave, the salary or a pay rule
   * changed since, or an earlier version of the app worked it out. Incentives have their own answer (`payIncentives`).
   */
  private async assertDraftCurrent(
    tx: Tx,
    caller: Caller,
    id: string,
    dep: { userId: string; endsOn: Date | null },
    draft: DraftFigures & { incentiveIds: Prisma.JsonValue },
  ): Promise<void> {
    const lastDay = fromDbDate(dep.endsOn);
    if (!lastDay) return;
    const { data } = await this.draftOf(tx, caller, id, dep.userId, lastDay);
    if (!data) throw new ConflictException(DRAFT_OUTDATED);
    const ids = (list: unknown) => [...(list as string[])].sort().join();
    if (ids(data.incentiveIds) !== ids(draft.incentiveIds)) return;
    if (DRAFT_FIGURES.some((figure) => data[figure] !== draft[figure]))
      throw new ConflictException(DRAFT_OUTDATED);
  }

  /**
   * Pays the incentives the draft counted (T-1090, D-1131), by hand on the settlement: the same approved ones are still
   * owed (else 409, recalculate), each moves APPROVED to PAID with a guarded update and a PAID event.
   */
  private async payIncentives(
    tx: Tx,
    caller: Caller,
    userId: string,
    counted: readonly string[],
  ): Promise<void> {
    const owed = (await payableIncentives(tx, [userId], new Date())).get(
      userId,
    );
    const now = [...(owed?.ids ?? [])].sort();
    const then = [...counted].sort();
    if (now.length !== then.length || now.some((x, i) => x !== then[i])) {
      throw new ConflictException(INCENTIVES_CHANGED);
    }
    if (then.length === 0) return;
    const { count } = await tx.incentive.updateMany({
      where: { id: { in: then }, status: 'APPROVED' },
      data: {
        status: 'PAID',
        paidVia: 'DIRECT',
        paidOn: toDbDate(indiaDay(new Date())),
        method: 'OTHER',
        reference: 'Final settlement',
        paidById: caller.id,
      },
    });
    if (count !== then.length) throw new ConflictException(INCENTIVES_CHANGED);
    await tx.incentiveEvent.createMany({
      data: then.map((incentiveId) => ({
        incentiveId,
        kind: 'PAID' as const,
        fromStatus: 'APPROVED' as const,
        toStatus: 'PAID' as const,
        note: 'Paid in the final settlement.',
        byId: caller.id,
      })),
    });
  }

  private async visible(caller: Caller, id: string) {
    const row = await this.prisma.employeeDeployment.findFirst({
      where: { AND: [{ id }, employeeDeploymentScope(caller)] },
      select: {
        id: true,
        userId: true,
        clientId: true,
        status: true,
        endsOn: true,
      },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  private event(
    tx: Tx,
    caller: Caller,
    deploymentId: string,
    kind: DeploymentEventKind,
    effectiveOn: string,
    reason?: string,
    relatedDeploymentId?: string,
  ) {
    return tx.employeeDeploymentEvent.create({
      data: {
        deploymentId,
        kind,
        effectiveOn: toDbDate(effectiveOn),
        reason: reason ?? null,
        relatedDeploymentId: relatedDeploymentId ?? null,
        createdById: caller.id,
      },
    });
  }

  /** Works out and stores the draft for the exit month (D-355). Null row plus a note when there is none (`draftOf`). */
  private async writeDraft(
    tx: Tx,
    caller: Caller,
    deploymentId: string,
    userId: string,
    lastDay: string,
  ): Promise<{ row: SettlementRow | null; note: string }> {
    // `approve` holds the same lock, so a draft never misses a settlement being approved beside it (T-2507).
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
    const { data, note } = await this.draftOf(
      tx,
      caller,
      deploymentId,
      userId,
      lastDay,
    );
    if (!data) return { row: null, note };
    const stored = { ...data, computedAt: new Date() };
    const row = await tx.deploymentSettlement.upsert({
      where: { deploymentId },
      create: { ...stored, deploymentId, createdById: caller.id },
      update: stored,
      select: SETTLEMENT_SELECT,
    });
    return { row, note };
  }

  /**
   * What the settlement of an exit comes to now: the payslip's own rules for working days, unpaid leave and deduction components,
   * over the pending salary. No data plus a note when the person is paid weekly or has no salary. Writes nothing; the caller holds
   * the person's lock.
   */
  private async draftOf(
    tx: Tx,
    caller: Caller,
    deploymentId: string,
    userId: string,
    lastDay: string,
  ) {
    const person = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        department: true,
        employeeType: true,
        salaryPaise: true,
        paymentFrequency: true,
        joiningDate: true,
        noticePeriodDays: true,
        taxRegime: true,
      },
    });
    const given = await tx.employeeDeployment.findUniqueOrThrow({
      where: { id: deploymentId },
      select: { noticeGivenOn: true },
    });
    const noticeGivenOn = given.noticeGivenOn
      ? fromDbDate(given.noticeGivenOn)
      : null;
    if (person.paymentFrequency !== 'MONTHLY') {
      return { data: null, note: WEEKLY_NOTE };
    }
    if (!person.salaryPaise || person.salaryPaise <= 0) {
      return { data: null, note: NO_SALARY_NOTE };
    }
    const [versions, overrideRows] = await Promise.all([
      tx.deductionComponent.findMany({
        where: { agencyId: caller.agencyId, archivedAt: null },
        select: {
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
        },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        take: DEDUCTION_COMPONENTS_MAX * DEDUCTION_VERSIONS_MAX,
      }),
      tx.deductionOverride.findMany({
        where: { archivedAt: null, userId },
        select: {
          component: { select: { seriesId: true } },
          exempt: true,
          kind: true,
          value: true,
          capPaise: true,
        },
      }),
    ]);
    const exitMonthKey = lastDay.slice(0, 7);
    const settled = settledPay(
      await approvedSettlementsOf(tx, [userId], exitMonthKey, deploymentId),
      exitMonthKey,
      new Map(versions.map((v) => [v.name, v.seriesId])),
    );
    const {
      monthStart,
      rules,
      pay,
      leaveFrom,
      overtimeFrom,
      workingDays,
      workedDays,
    } = await this.exitMonth(tx, caller, person, lastDay, settled);
    const leaves = await unpaidLeavesOf(tx, [userId], leaveFrom, lastDay);
    const unpaidHalfDays = Math.max(
      0,
      unpaidHalfDaysIn(leaves.get(userId) ?? [], leaveFrom, lastDay, rules) -
        settled.month.leaveHalfDays,
    );
    const scopedOvertime = await this.attendanceRules.overtimeFor(
      caller.agencyId,
      [person],
    );
    const overtimeRule = overtimeRuleOf(scopedOvertime.get(userId), pay);
    const overtimeMinutes =
      overtimeRule.multiplierBp === null
        ? 0
        : ((
            await overtimeMinutesOf(tx, [
              {
                userId,
                standardMinutes: overtimeRule.standardMinutes,
                first: overtimeFrom,
                last: lastDay,
              },
            ])
          ).get(userId) ?? 0);
    const covered = await tx.payslip.count({
      where: {
        userId,
        month: toDbDate(monthStart),
        weekStart: null,
        archivedAt: null,
      },
    });
    // The version of each component in force for the exit month (T-2337, D-22337); overrides follow the series.
    const components = deductionVersionsForCycle(
      versions.map((v) => ({
        ...v,
        effectiveFrom: fromDbDate(v.effectiveFrom),
      })),
      monthStart.slice(0, 7),
    ).filter((c) => c.active);
    const overrides = overrideRows.map(({ component, ...rest }) => ({
      ...rest,
      componentId: component.seriesId,
    }));
    const earningVersions = await tx.earningComponent.findMany({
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
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      take: EARNING_COMPONENTS_MAX * EARNING_VERSIONS_MAX,
    });
    // The version of each earning in force for the exit month, like the deductions above.
    const earningComponents = earningVersionsForCycle(
      earningVersions.map((v) => ({
        ...v,
        effectiveFrom: fromDbDate(v.effectiveFrom),
      })),
      monthStart.slice(0, 7),
    ).filter((c) => c.active);
    const incentives = (await payableIncentives(tx, [userId], new Date())).get(
      userId,
    ) ?? { ids: [], totalPaise: 0 };
    const year = financialYearOf(monthStart.slice(0, 7));
    const cappedSeries = new Set(
      components
        .filter((c) => c.yearlyCapPaise !== null)
        .map((c) => c.seriesId),
    );
    const seriesOfVersion = new Map(versions.map((v) => [v.id, v.seriesId]));
    const cappedIds = versions
      .filter((v) => cappedSeries.has(v.seriesId))
      .map((v) => v.id);
    const paidByPayslips = new Map<string, number>();
    if (cappedIds.length > 0) {
      const rows = await tx.payslipDeduction.groupBy({
        by: ['componentId'],
        where: {
          componentId: { in: cappedIds },
          payslip: {
            userId,
            archivedAt: null,
            month: { gte: toDbDate(year.start), lt: toDbDate(year.end) },
          },
        },
        _sum: { amountPaise: true },
      });
      for (const row of rows) {
        const series = row.componentId
          ? seriesOfVersion.get(row.componentId)
          : undefined;
        if (series) {
          paidByPayslips.set(
            series,
            (paidByPayslips.get(series) ?? 0) + (row._sum.amountPaise ?? 0),
          );
        }
      }
    }
    const taxConfig = await tx.taxRegimeConfig.findFirst({
      where: { agencyId: caller.agencyId, regime: person.taxRegime },
      select: {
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
    });
    let tax: Parameters<typeof settlementAmounts>[0]['tax'] = null;
    if (taxConfig) {
      // Payslips in force from the year's start to the end of the exit month, so a payslip that already pays it counts.
      const earlier = await tx.payslip.aggregate({
        where: {
          userId,
          archivedAt: null,
          month: {
            gte: toDbDate(year.start),
            lt: toDbDate(nextMonthStartOf(monthStart)),
          },
        },
        _sum: {
          grossPaise: true,
          earningsPaise: true,
          unpaidLeavePaise: true,
          tdsPaise: true,
        },
      });
      // Every approved settlement of the year is income and tax too, so its TDS refund is not given again (T-2507).
      tax = {
        rule: taxConfig,
        paidThisYearPaise:
          (earlier._sum.grossPaise ?? 0) +
          (earlier._sum.earningsPaise ?? 0) -
          (earlier._sum.unpaidLeavePaise ?? 0) +
          settled.earlier.paidPaise +
          settled.month.paidPaise,
        tdsThisYearPaise:
          (earlier._sum.tdsPaise ?? 0) +
          settled.earlier.tdsPaise +
          settled.month.tdsPaise,
      };
    }
    const amounts = settlementAmounts({
      monthlySalaryPaise: person.salaryPaise,
      workedDays,
      workingDays,
      coveredByPayslip: covered > 0,
      unpaidHalfDays,
      unpaidLeaveDeducts: pay.unpaidLeaveDeducts,
      overtimePaise: overtimePaise(
        person.salaryPaise,
        overtimeMinutes,
        workingDays,
        overtimeRule.standardMinutes,
        overtimeRule.multiplierBp,
      ),
      settled: settled.month,
      components: componentsFor(components, person, overrides),
      earningComponents,
      incentivesPaise: incentives.totalPaise,
      paidThisYear: addTaken(paidByPayslips, settled.takenThisYear),
      tax,
      noticePeriodDays: person.noticePeriodDays,
      noticeGivenOn,
      lastWorkingDay: lastDay,
    });
    const data = {
      userId,
      lastWorkingDay: toDbDate(lastDay),
      month: toDbDate(monthStart),
      monthlySalaryPaise: person.salaryPaise,
      workedDays,
      workingDays,
      coveredByPayslip: covered > 0,
      salaryDuePaise: amounts.salaryDuePaise,
      unpaidLeaveHalfDays: covered > 0 ? 0 : unpaidHalfDays,
      unpaidLeavePaise: amounts.unpaidLeavePaise,
      deductionsPaise: amounts.deductionsPaise,
      deductionLines: amounts.lines,
      noticePeriodDays: person.noticePeriodDays,
      noticeGivenOn: given.noticeGivenOn,
      noticeShortDays: amounts.noticeShortDays,
      dailySalaryPaise: amounts.dailySalaryPaise,
      noticeShortfallPaise: amounts.noticeShortfallPaise,
      earningsPaise: amounts.earningsPaise,
      earningLines: amounts.earningLines,
      incentivesPaise: amounts.incentivesPaise,
      incentiveIds: incentives.ids,
      tdsPaise: amounts.tdsPaise,
      tdsRegime: amounts.tdsPaise !== 0 ? person.taxRegime : null,
      netPaise: amounts.netPaise,
    };
    return { data, note: '' };
  }
}
