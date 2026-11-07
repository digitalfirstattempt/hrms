import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DeploymentStatus } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { lockClient } from '../clients/lock-client.js';
import {
  deploymentClientScope,
  employeeDeploymentScope,
} from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { deploymentDaysIn } from '../timesheets/timesheet-days.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateDeploymentDto } from './dto/create-deployment.dto.js';
import type {
  DeploymentPage,
  DeploymentResponse,
} from './dto/deployment.response.js';
import type { ListDeploymentsQuery } from './dto/list-deployments.query.js';
import type { UpdateDeploymentDto } from './dto/update-deployment.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

export const DEPLOYMENT_SELECT = {
  id: true,
  site: true,
  branch: true,
  department: true,
  startsOn: true,
  endsOn: true,
  status: true,
  note: true,
  joiningConfirmedOn: true,
  createdAt: true,
  updatedAt: true,
  user: { select: { id: true, name: true } },
  client: { select: { id: true, code: true, name: true } },
  agreement: { select: { id: true, title: true } },
} satisfies Prisma.EmployeeDeploymentSelect;

type DeploymentRow = Prisma.EmployeeDeploymentGetPayload<{
  select: typeof DEPLOYMENT_SELECT;
}>;

const CLIENT_NOT_FOUND = 'This client was not found.';
const EMPLOYEE_NOT_FOUND = 'This employee was not found.';
const DEPLOYMENT_NOT_FOUND = 'This deployment was not found.';
const AGREEMENT_NOT_FOUND = 'This contract was not found for this client.';
const ALREADY_ACTIVE =
  'This employee already has an active deployment. End it or put it on hold first.';
const ENDED_LOCKED = 'An ended deployment cannot be changed.';
const CUTS_TIMESHEET =
  'Timesheet days are recorded outside these dates, or a client-approved timesheet would change. Reopen or correct the timesheets first.';
const END_BEFORE_START = 'The end date cannot be before the start date.';

export function toResponse(row: DeploymentRow): DeploymentResponse {
  const {
    user,
    startsOn,
    endsOn,
    joiningConfirmedOn,
    createdAt,
    updatedAt,
    ...rest
  } = row;
  return {
    ...rest,
    employee: user,
    startsOn: fromDbDate(startsOn),
    endsOn: fromDbDate(endsOn),
    joiningConfirmedOn: fromDbDate(joiningConfirmedOn),
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}

/**
 * Deployed employee mapping (T-897, F-164, D-270 to D-272): which client, contract, site, branch and
 * department an employee works at, with dates and status. Reads follow `deploymentClientScope` (Owner and
 * Accounts all, a Manager the clients they run, 404 outside); writes are Owner and Manager (a route rule).
 * A write needs an active client and runs under its row lock; an employee has at most one ACTIVE
 * deployment (partial unique index, 409). ENDED is final. Each step writes a change row in the same
 * transaction.
 */
@Injectable()
export class EmployeeDeploymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListDeploymentsQuery,
  ): Promise<DeploymentPage> {
    const search: Prisma.EmployeeDeploymentWhereInput = query.q
      ? {
          OR: [
            { user: { name: { contains: query.q, mode: 'insensitive' } } },
            { site: { contains: query.q, mode: 'insensitive' } },
            { branch: { contains: query.q, mode: 'insensitive' } },
            { department: { contains: query.q, mode: 'insensitive' } },
          ],
        }
      : {};
    const where: Prisma.EmployeeDeploymentWhereInput = {
      AND: [
        employeeDeploymentScope(caller),
        query.userId ? { userId: query.userId } : {},
        query.clientId ? { clientId: query.clientId } : {},
        query.status ? { status: query.status } : {},
        search,
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.employeeDeployment.findMany({
        where,
        select: DEPLOYMENT_SELECT,
        // Live ones first (ACTIVE, ON_HOLD, ENDED is the enum order), then the latest start.
        orderBy: [{ status: 'asc' }, { startsOn: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.employeeDeployment.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreateDeploymentDto,
  ): Promise<DeploymentResponse> {
    this.assertDates(dto.startsOn, dto.endsOn ?? null);
    await this.visibleClient(caller, dto.clientId);
    const status = dto.status ?? 'ACTIVE';
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, dto.clientId);
        await this.visibleClient(caller, dto.clientId, tx);
        const employee = await tx.user.findFirst({
          where: { id: dto.userId, ...inAgency(caller), archivedAt: null },
          select: { id: true },
        });
        if (!employee) throw new NotFoundException(EMPLOYEE_NOT_FOUND);
        await this.assertAgreement(dto.clientId, dto.agreementId, tx);
        return tx.employeeDeployment.create({
          data: {
            userId: dto.userId,
            clientId: dto.clientId,
            agreementId: dto.agreementId ?? null,
            site: dto.site,
            branch: dto.branch ?? null,
            department: dto.department ?? null,
            startsOn: toDbDate(dto.startsOn),
            endsOn: toDbDate(dto.endsOn ?? null),
            status,
            note: dto.note ?? null,
            createdById: caller.id,
            changes: {
              create: {
                fromStatus: null,
                toStatus: status,
                changedById: caller.id,
              },
            },
          },
          select: DEPLOYMENT_SELECT,
        });
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(ALREADY_ACTIVE);
      throw error;
    }
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateDeploymentDto,
  ): Promise<DeploymentResponse> {
    const current = await this.writable(caller, id);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, current.clientId);
        const locked = await this.writable(caller, id, tx);
        const status: DeploymentStatus = dto.status ?? locked.status;
        const startsOn = dto.startsOn ?? fromDbDate(locked.startsOn);
        let endsOn =
          dto.endsOn === undefined ? fromDbDate(locked.endsOn) : dto.endsOn;
        // Ending without a date ends it today (India).
        if (status === 'ENDED' && endsOn === null)
          endsOn = indiaDay(new Date());
        this.assertDates(startsOn, endsOn);
        await this.assertTimesheetsHold(tx, id, locked, startsOn, endsOn);
        if (dto.agreementId) {
          await this.assertAgreement(locked.clientId, dto.agreementId, tx);
        }
        const updated = await tx.employeeDeployment.update({
          where: { id },
          data: {
            agreementId: dto.agreementId,
            site: dto.site,
            branch: dto.branch,
            department: dto.department,
            startsOn: toDbDate(startsOn),
            endsOn: toDbDate(endsOn),
            status,
            note: dto.note,
          },
          select: DEPLOYMENT_SELECT,
        });
        if (status !== locked.status) {
          await tx.employeeDeploymentChange.create({
            data: {
              deploymentId: id,
              fromStatus: locked.status,
              toStatus: status,
              changedById: caller.id,
            },
          });
        }
        return updated;
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(ALREADY_ACTIVE);
      throw error;
    }
  }

  /**
   * A date edit must not strand recorded timesheet days (T-898, D-310) or change the days a client-approved
   * timesheet covers: 409 when a day lies outside the new dates, or an approved month's expected days differ.
   */
  async assertTimesheetsHold(
    tx: Prisma.TransactionClient,
    deploymentId: string,
    before: { startsOn: Date; endsOn: Date | null },
    startsOn: string,
    endsOn: string | null,
  ) {
    const oldStart = fromDbDate(before.startsOn);
    const oldEnd = fromDbDate(before.endsOn);
    if (startsOn === oldStart && endsOn === oldEnd) return;
    const outside: Prisma.DeploymentTimesheetDayWhereInput[] = [
      { day: { lt: toDbDate(startsOn) } },
    ];
    if (endsOn !== null) outside.push({ day: { gt: toDbDate(endsOn) } });
    const stranded = await tx.deploymentTimesheetDay.count({
      where: { timesheet: { deploymentId }, OR: outside },
    });
    if (stranded > 0) throw new ConflictException(CUTS_TIMESHEET);
    const approved = await tx.deploymentTimesheet.findMany({
      where: { deploymentId, status: 'CLIENT_APPROVED' },
      select: { month: true },
    });
    for (const { month } of approved) {
      const key = fromDbDate(month).slice(0, 7);
      const was = deploymentDaysIn(key, oldStart, oldEnd);
      const now = deploymentDaysIn(key, startsOn, endsOn);
      if (was.length !== now.length || was[0] !== now[0]) {
        throw new ConflictException(CUTS_TIMESHEET);
      }
    }
  }

  assertDates(startsOn: string, endsOn: string | null) {
    if (endsOn !== null && endsOn < startsOn) {
      throw new BadRequestException(END_BEFORE_START);
    }
  }

  /** The client must be in the caller's scope and not archived, or 404. */
  async visibleClient(
    caller: Caller,
    clientId: string,
    db: Pick<Prisma.TransactionClient, 'client'> = this.prisma,
  ) {
    const row = await db.client.findFirst({
      where: {
        AND: [
          { id: clientId },
          deploymentClientScope(caller),
          { archivedAt: null },
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }

  /** The agreement must be the client's own and not archived. */
  async assertAgreement(
    clientId: string,
    agreementId: string | null | undefined,
    db: Pick<Prisma.TransactionClient, 'clientAgreement'>,
  ) {
    if (!agreementId) return;
    const row = await db.clientAgreement.findFirst({
      where: { id: agreementId, clientId, archivedAt: null },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(AGREEMENT_NOT_FOUND);
  }

  /** A deployment of an active client in scope that is not ended, or 404 (409 when ended). */
  async writable(
    caller: Caller,
    id: string,
    db: Pick<Prisma.TransactionClient, 'employeeDeployment'> = this.prisma,
  ) {
    const row = await db.employeeDeployment.findFirst({
      where: {
        AND: [
          { id },
          { client: { archivedAt: null } },
          employeeDeploymentScope(caller),
        ],
      },
      select: {
        id: true,
        userId: true,
        clientId: true,
        agreementId: true,
        status: true,
        startsOn: true,
        endsOn: true,
      },
    });
    if (!row) throw new NotFoundException(DEPLOYMENT_NOT_FOUND);
    if (row.status === 'ENDED') throw new ConflictException(ENDED_LOCKED);
    return row;
  }
}
