import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateEmployerCostExemptionDto } from './dto/create-employer-cost-exemption.dto.js';
import type { EmployerCostExemptionQuery } from './dto/employer-cost-exemption.query.js';
import type {
  EmployerCostExemptionPage,
  EmployerCostExemptionResponse,
} from './dto/employer-cost-exemption.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const SELECT = {
  id: true,
  componentName: true,
  reason: true,
  createdAt: true,
  user: { select: { id: true, name: true } },
} satisfies Prisma.EmployerCostExemptionSelect;

type Row = Prisma.EmployerCostExemptionGetPayload<{ select: typeof SELECT }>;

const NOT_FOUND = 'This exemption was not found.';
const DUPLICATE = 'This person is already exempt from this cost.';

function toResponse(row: Row): EmployerCostExemptionResponse {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/**
 * Per-person exemptions from an employer cost (T-1100, D-1101), named by the cost so they hold across its dated versions.
 * Every create and archive writes an audit row in the same transaction. The payroll run and the preview read the live
 * rows; payslips copy their lines, so none of this touches an issued payslip.
 */
@Injectable()
export class EmployerCostExemptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: EmployerCostExemptionQuery,
  ): Promise<EmployerCostExemptionPage> {
    const where: Prisma.EmployerCostExemptionWhereInput = {
      agencyId: caller.agencyId,
      archivedAt: null,
      ...(query.userId ? { userId: query.userId } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.employerCostExemption.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.employerCostExemption.count({ where }),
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
    dto: CreateEmployerCostExemptionDto,
  ): Promise<EmployerCostExemptionResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const [person, cost] = await Promise.all([
          tx.user.findFirst({
            where: { id: dto.userId, ...inAgency(caller), archivedAt: null },
            select: { id: true },
          }),
          tx.employerContributionComponent.findFirst({
            where: {
              agencyId: caller.agencyId,
              name: dto.componentName,
              archivedAt: null,
            },
            select: { id: true },
          }),
        ]);
        if (!person) throw new NotFoundException('This person was not found.');
        if (!cost) {
          throw new NotFoundException('This employer cost was not found.');
        }
        const created = await tx.employerCostExemption.create({
          data: {
            agencyId: caller.agencyId,
            userId: dto.userId,
            componentName: dto.componentName,
            reason: dto.reason ?? null,
            createdById: caller.id,
          },
          select: SELECT,
        });
        await tx.employerCostExemptionChange.create({
          data: {
            agencyId: caller.agencyId,
            exemptionId: created.id,
            action: 'CREATED',
            changedById: caller.id,
          },
        });
        return created;
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  /** Archives an exemption: later runs charge the cost again. 404 when gone or already archived. */
  async archive(
    caller: Caller,
    id: string,
  ): Promise<EmployerCostExemptionResponse> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.employerCostExemption.findFirst({
        where: { id, agencyId: caller.agencyId, archivedAt: null },
        select: SELECT,
      });
      if (!current) throw new NotFoundException(NOT_FOUND);
      const { count } = await tx.employerCostExemption.updateMany({
        where: { id, agencyId: caller.agencyId, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      await tx.employerCostExemptionChange.create({
        data: {
          agencyId: caller.agencyId,
          exemptionId: id,
          action: 'ARCHIVED',
          changedById: caller.id,
        },
      });
      return toResponse(current);
    });
  }
}
