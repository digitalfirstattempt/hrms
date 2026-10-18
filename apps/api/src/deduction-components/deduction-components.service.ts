import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  BASIS_POINTS_MAX,
  DEDUCTION_COMPONENTS_MAX,
  type DeductionKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateDeductionComponentDto } from './dto/create-deduction-component.dto.js';
import type {
  DeductionComponentPage,
  DeductionComponentResponse,
} from './dto/deduction-component.response.js';
import type {
  DeductionComponentChangePage,
  DeductionFieldsResponse,
} from './dto/deduction-component-change.response.js';
import type { UpdateDeductionComponentDto } from './dto/update-deduction-component.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

const SELECT = {
  id: true,
  name: true,
  kind: true,
  value: true,
  capPaise: true,
  yearlyCapPaise: true,
  active: true,
  sortOrder: true,
  updatedAt: true,
} satisfies Prisma.DeductionComponentSelect;

type Row = Prisma.DeductionComponentGetPayload<{ select: typeof SELECT }>;

/** The fields an audit row keeps, `from` and `to` alike. */
type Fields = {
  name: string;
  kind: DeductionKind;
  value: number;
  capPaise: number | null;
  yearlyCapPaise: number | null;
  active: boolean;
  sortOrder: number;
};

const NOT_FOUND = 'This deduction was not found.';
const DUPLICATE = 'A deduction with this name already exists.';

function fieldsOf(row: Fields): Fields {
  return {
    name: row.name,
    kind: row.kind,
    value: row.value,
    capPaise: row.capPaise,
    yearlyCapPaise: row.yearlyCapPaise,
    active: row.active,
    sortOrder: row.sortOrder,
  };
}

function toResponse(row: Row): DeductionComponentResponse {
  return { ...row, updatedAt: row.updatedAt.toISOString() };
}

/** An audit row's JSON back into fields; rows written before the yearly ceiling have no such key (D-079). */
function parseFields(json: Prisma.JsonValue): DeductionFieldsResponse {
  const raw = json as Partial<Fields>;
  return {
    name: raw.name ?? '',
    kind: raw.kind ?? 'FLAT_PAISE',
    value: raw.value ?? 0,
    capPaise: raw.capPaise ?? null,
    yearlyCapPaise: raw.yearlyCapPaise ?? null,
    active: raw.active ?? true,
    sortOrder: raw.sortOrder ?? 0,
  };
}

/** The sentence for a combination of fields that can't work, or null. */
function fieldsError(fields: Fields): string | null {
  if (fields.kind === 'PERCENT_OF_GROSS' && fields.value > BASIS_POINTS_MAX) {
    return 'A percentage can be at most 100%.';
  }
  if (fields.kind === 'FLAT_PAISE' && fields.capPaise !== null) {
    return 'A cap only applies to a percentage.';
  }
  return null;
}

/**
 * The payroll deduction components the Owner defines (T-505, D-077). Owner only (the controller's
 * roles). Every create, change and archive writes an audit row in the same
 * transaction, under one advisory lock so two writes at once keep a clean from/to chain and the
 * count limit holds. Payslips copy a component's lines when they are written, so none of this
 * touches an issued payslip.
 */
@Injectable()
export class DeductionComponentsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Components not archived, in payslip order. */
  async list(query: PaginationQuery): Promise<DeductionComponentPage> {
    const where = { archivedAt: null };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.deductionComponent.findMany({
        where,
        select: SELECT,
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.deductionComponent.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Every create, edit and archive, newest first, paginated (T-753, D-079). */
  async changes(query: PaginationQuery): Promise<DeductionComponentChangePage> {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.deductionComponentChange.findMany({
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
      this.prisma.deductionComponentChange.count(),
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
    dto: CreateDeductionComponentDto,
  ): Promise<DeductionComponentResponse> {
    const fields: Fields = {
      name: dto.name,
      kind: dto.kind,
      value: dto.value,
      capPaise: dto.capPaise ?? null,
      yearlyCapPaise: dto.yearlyCapPaise ?? null,
      active: dto.active ?? true,
      sortOrder: dto.sortOrder ?? 0,
    };
    const message = fieldsError(fields);
    if (message) throw new BadRequestException(message);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx);
        const count = await tx.deductionComponent.count({
          where: { archivedAt: null },
        });
        if (count >= DEDUCTION_COMPONENTS_MAX) {
          throw new UnprocessableEntityException(
            `You can have at most ${DEDUCTION_COMPONENTS_MAX} deductions. Archive one you no longer use first.`,
          );
        }
        const created = await tx.deductionComponent.create({
          data: { ...fields, createdById: caller.id },
          select: SELECT,
        });
        await tx.deductionComponentChange.create({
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
    dto: UpdateDeductionComponentDto,
  ): Promise<DeductionComponentResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx);
        const current = await tx.deductionComponent.findFirst({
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
          yearlyCapPaise:
            dto.yearlyCapPaise === undefined
              ? from.yearlyCapPaise
              : dto.yearlyCapPaise,
          active: dto.active ?? from.active,
          sortOrder: dto.sortOrder ?? from.sortOrder,
        };
        const message = fieldsError(next);
        if (message) throw new BadRequestException(message);
        if (JSON.stringify(next) === JSON.stringify(from)) return current;
        const saved = await tx.deductionComponent.update({
          where: { id },
          data: next,
          select: SELECT,
        });
        await tx.deductionComponentChange.create({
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
  ): Promise<DeductionComponentResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx);
      const current = await tx.deductionComponent.findFirst({
        where: { id, archivedAt: null },
        select: SELECT,
      });
      if (!current) throw new NotFoundException(NOT_FOUND);
      await tx.deductionComponent.update({
        where: { id },
        data: { archivedAt: new Date() },
      });
      await tx.deductionComponentChange.create({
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
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('deduction_components'))`;
  }
}
