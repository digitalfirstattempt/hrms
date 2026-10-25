import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EMPLOYER_CONTRIBUTION_COMPONENTS_MAX } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import {
  lockPayComponents,
  parsePayComponentFields,
  payComponentFieldsError,
  type PayComponentFields,
} from '../common/pay-component/pay-component.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateEmployerContributionComponentDto } from './dto/create-employer-contribution-component.dto.js';
import type {
  EmployerContributionComponentPage,
  EmployerContributionComponentResponse,
} from './dto/employer-contribution-component.response.js';
import type {
  EmployerContributionComponentChangePage,
  EmployerContributionFieldsResponse,
} from './dto/employer-contribution-component-change.response.js';
import type { UpdateEmployerContributionComponentDto } from './dto/update-employer-contribution-component.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

const SELECT = {
  id: true,
  name: true,
  kind: true,
  value: true,
  capPaise: true,
  active: true,
  sortOrder: true,
  updatedAt: true,
} satisfies Prisma.EmployerContributionComponentSelect;

type Row = Prisma.EmployerContributionComponentGetPayload<{
  select: typeof SELECT;
}>;

/** The fields an audit row keeps, `from` and `to` alike. */
type Fields = PayComponentFields;

const NOT_FOUND = 'This employer contribution was not found.';
const DUPLICATE = 'An employer contribution with this name already exists.';

function fieldsOf(row: Fields): Fields {
  return {
    name: row.name,
    kind: row.kind,
    value: row.value,
    capPaise: row.capPaise,
    active: row.active,
    sortOrder: row.sortOrder,
  };
}

function toResponse(row: Row): EmployerContributionComponentResponse {
  return { ...row, updatedAt: row.updatedAt.toISOString() };
}

const parseFields = parsePayComponentFields;

/**
 * The payroll employer contribution components the Owner defines (T-754, D-086). Owner only (the controller's
 * roles). Every create, change and archive writes an audit row in the same
 * transaction, under one advisory lock so two writes at once keep a clean from/to chain and the
 * count limit holds. Payslips copy a component's lines when they are written, so none of this
 * touches an issued payslip.
 */
@Injectable()
export class EmployerContributionComponentsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Components not archived, in payslip order. */
  async list(
    query: PaginationQuery,
  ): Promise<EmployerContributionComponentPage> {
    const where = { archivedAt: null };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.employerContributionComponent.findMany({
        where,
        select: SELECT,
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.employerContributionComponent.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Every create, edit and archive, newest first, paginated (D-086). */
  async changes(
    query: PaginationQuery,
  ): Promise<EmployerContributionComponentChangePage> {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.employerContributionComponentChange.findMany({
        select: {
          id: true,
          action: true,
          fromValue: true,
          toValue: true,
          changedBy: { select: { id: true, name: true } },
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.employerContributionComponentChange.count(),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        from: row.fromValue === null ? null : parseFields(row.fromValue),
        to: parseFields(row.toValue),
        changedBy: row.changedBy,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreateEmployerContributionComponentDto,
  ): Promise<EmployerContributionComponentResponse> {
    const fields: Fields = {
      name: dto.name,
      kind: dto.kind,
      value: dto.value,
      capPaise: dto.capPaise ?? null,
      active: dto.active ?? true,
      sortOrder: dto.sortOrder ?? 0,
    };
    const message = payComponentFieldsError(fields);
    if (message) throw new BadRequestException(message);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx);
        const count = await tx.employerContributionComponent.count({
          where: { archivedAt: null },
        });
        if (count >= EMPLOYER_CONTRIBUTION_COMPONENTS_MAX) {
          throw new UnprocessableEntityException(
            `You can have at most ${EMPLOYER_CONTRIBUTION_COMPONENTS_MAX} employer contributions. Archive one you no longer use first.`,
          );
        }
        const created = await tx.employerContributionComponent.create({
          data: { ...fields, createdById: caller.id },
          select: SELECT,
        });
        await tx.employerContributionComponentChange.create({
          data: {
            componentId: created.id,
            action: 'CREATED',
            toValue: fieldsOf(created),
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

  /** Changes the fields given. An edit that changes nothing writes nothing. */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateEmployerContributionComponentDto,
  ): Promise<EmployerContributionComponentResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx);
        const current = await tx.employerContributionComponent.findFirst({
          where: { id, archivedAt: null },
          select: SELECT,
        });
        if (!current) throw new NotFoundException(NOT_FOUND);
        const from = fieldsOf(current);
        const next: Fields = {
          name: dto.name ?? from.name,
          kind: dto.kind ?? from.kind,
          value: dto.value ?? from.value,
          capPaise: dto.capPaise === undefined ? from.capPaise : dto.capPaise,
          active: dto.active ?? from.active,
          sortOrder: dto.sortOrder ?? from.sortOrder,
        };
        const message = payComponentFieldsError(next);
        if (message) throw new BadRequestException(message);
        if (JSON.stringify(next) === JSON.stringify(from)) return current;
        const saved = await tx.employerContributionComponent.update({
          where: { id },
          data: next,
          select: SELECT,
        });
        await tx.employerContributionComponentChange.create({
          data: {
            componentId: id,
            action: 'UPDATED',
            fromValue: from,
            toValue: next,
            changedById: caller.id,
          },
        });
        return saved;
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  /** Archives a component: later payslips skip it, issued ones keep their copy. 404 when it is gone or already archived. */
  async archive(
    caller: Caller,
    id: string,
  ): Promise<EmployerContributionComponentResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx);
      const current = await tx.employerContributionComponent.findFirst({
        where: { id, archivedAt: null },
        select: SELECT,
      });
      if (!current) throw new NotFoundException(NOT_FOUND);
      await tx.employerContributionComponent.update({
        where: { id },
        data: { archivedAt: new Date() },
      });
      await tx.employerContributionComponentChange.create({
        data: {
          componentId: id,
          action: 'ARCHIVED',
          fromValue: fieldsOf(current),
          toValue: fieldsOf(current),
          changedById: caller.id,
        },
      });
      return current;
    });
    return toResponse(row);
  }

  private lock(tx: Prisma.TransactionClient) {
    return lockPayComponents(tx, 'employer_contribution_components');
  }
}
