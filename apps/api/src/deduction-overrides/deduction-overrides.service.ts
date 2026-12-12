import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PayComponentKind } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import {
  lockPayComponents,
  payComponentFieldsError,
} from '../common/pay-component/pay-component.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateDeductionOverrideDto } from './dto/create-deduction-override.dto.js';
import type { DeductionOverrideQuery } from './dto/deduction-override.query.js';
import type {
  DeductionOverrideChangePage,
  DeductionOverridePage,
  DeductionOverrideResponse,
} from './dto/deduction-override.response.js';
import type { UpdateDeductionOverrideDto } from './dto/update-deduction-override.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const SELECT = {
  id: true,
  exempt: true,
  kind: true,
  value: true,
  capPaise: true,
  updatedAt: true,
  user: { select: { id: true, name: true } },
  component: { select: { id: true, name: true } },
} satisfies Prisma.DeductionOverrideSelect;

type Row = Prisma.DeductionOverrideGetPayload<{ select: typeof SELECT }>;

/** The fields an audit row keeps (a plain type, so Prisma takes it as JSON). */
type Fields = {
  exempt: boolean;
  kind: PayComponentKind | null;
  value: number | null;
  capPaise: number | null;
};

const NOT_FOUND = 'This exception was not found.';
const DUPLICATE = 'This person already has an exception for this deduction.';

function fieldsOf(row: Fields): Fields {
  return {
    exempt: row.exempt,
    kind: row.kind,
    value: row.value,
    capPaise: row.capPaise,
  };
}

/**
 * The overrides of the caller's agency (D-600): an override has no agency of its own, it reaches it through the
 * person it is for, whom `create` checks with `inAgency`. Another agency's row is not found (404).
 */
function ofAgency(caller: Caller): Prisma.DeductionOverrideWhereInput {
  return { user: inAgency(caller) };
}

function toResponse(row: Row): DeductionOverrideResponse {
  return { ...row, updatedAt: row.updatedAt.toISOString() };
}

/** An audit row's JSON back into fields. */
function parseFields(json: Prisma.JsonValue): Fields {
  const raw = json as Partial<Fields>;
  return {
    exempt: raw.exempt ?? false,
    kind: raw.kind ?? null,
    value: raw.value ?? null,
    capPaise: raw.capPaise ?? null,
  };
}

/** Checks the mode against the rate, returning the clean fields or the sentence that says what is wrong. */
function checked(input: {
  exempt: boolean;
  kind?: PayComponentKind | null;
  value?: number | null;
  capPaise?: number | null;
}): Fields {
  if (input.exempt) {
    if (input.kind != null || input.value != null || input.capPaise != null) {
      throw new BadRequestException('An exempt person has no rate.');
    }
    return { exempt: true, kind: null, value: null, capPaise: null };
  }
  if (input.kind == null || input.value == null) {
    throw new BadRequestException('Enter the rate this person pays instead.');
  }
  const fields = {
    exempt: false,
    kind: input.kind,
    value: input.value,
    capPaise: input.capPaise ?? null,
  };
  const message = payComponentFieldsError({
    ...fields,
    kind: input.kind,
    value: input.value,
  });
  if (message) throw new BadRequestException(message);
  return fields;
}

/**
 * Per-person exceptions to a deduction component (T-752, D-085). Owner only (the controller's roles).
 * Every create, change and archive writes an audit row in the same transaction. The payroll run reads
 * the live ones (`componentsFor`); payslips copy their lines, so none of this touches an issued payslip.
 */
@Injectable()
export class DeductionOverridesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Live overrides of the caller's agency, newest change first, optionally one person's. */
  async list(
    caller: Caller,
    query: DeductionOverrideQuery,
  ): Promise<DeductionOverridePage> {
    const where: Prisma.DeductionOverrideWhereInput = {
      ...ofAgency(caller),
      archivedAt: null,
      ...(query.userId ? { userId: query.userId } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.deductionOverride.findMany({
        where,
        select: SELECT,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.deductionOverride.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Every create, edit and archive of the caller's agency's overrides, newest first. */
  async changes(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<DeductionOverrideChangePage> {
    const where: Prisma.DeductionOverrideChangeWhereInput = {
      override: ofAgency(caller),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.deductionOverrideChange.findMany({
        where,
        select: {
          id: true,
          action: true,
          fromValue: true,
          toValue: true,
          changedBy: { select: { id: true, name: true } },
          createdAt: true,
          override: {
            select: {
              user: { select: { id: true, name: true } },
              component: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.deductionOverrideChange.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        user: row.override.user,
        component: row.override.component,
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
    dto: CreateDeductionOverrideDto,
  ): Promise<DeductionOverrideResponse> {
    const fields = checked(dto);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // One create at a time, so two parallel ones cannot both pass the series check below.
        await lockPayComponents(tx, caller.agencyId, 'deduction_overrides');
        const [person, component] = await Promise.all([
          tx.user.findFirst({
            where: { id: dto.userId, ...inAgency(caller), archivedAt: null },
            select: { id: true },
          }),
          tx.deductionComponent.findFirst({
            where: {
              id: dto.componentId,
              agencyId: caller.agencyId,
              archivedAt: null,
            },
            select: { id: true, seriesId: true },
          }),
        ]);
        if (!person) throw new NotFoundException('This person was not found.');
        if (!component) {
          throw new NotFoundException('This deduction was not found.');
        }
        // An override follows the component's series (T-2337, D-22337), so a second one on another
        // version of the same component is the same exception twice.
        const sameSeries = await tx.deductionOverride.findFirst({
          where: {
            userId: dto.userId,
            archivedAt: null,
            component: { seriesId: component.seriesId },
          },
          select: { id: true },
        });
        if (sameSeries) throw new ConflictException(DUPLICATE);
        const created = await tx.deductionOverride.create({
          data: {
            userId: dto.userId,
            componentId: dto.componentId,
            ...fields,
            createdById: caller.id,
          },
          select: SELECT,
        });
        await tx.deductionOverrideChange.create({
          data: {
            overrideId: created.id,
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

  /** Replaces the mode and rate with the ones sent. An edit that changes nothing writes nothing. */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateDeductionOverrideDto,
  ): Promise<DeductionOverrideResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await lockPayComponents(tx, caller.agencyId, 'deduction_overrides');
      const current = await tx.deductionOverride.findFirst({
        where: { id, ...ofAgency(caller), archivedAt: null },
        select: SELECT,
      });
      if (!current) throw new NotFoundException(NOT_FOUND);
      const from = fieldsOf(current);
      const next = checked({
        exempt: dto.exempt ?? from.exempt,
        ...(dto.exempt === true
          ? {}
          : {
              kind: dto.kind ?? from.kind,
              value: dto.value ?? from.value,
              capPaise:
                dto.capPaise === undefined ? from.capPaise : dto.capPaise,
            }),
      });
      if (JSON.stringify(next) === JSON.stringify(from)) return current;
      // Guarded on archivedAt, so an archive that got in first is a 404, not a write to a dead row.
      const { count } = await tx.deductionOverride.updateMany({
        where: { id, ...ofAgency(caller), archivedAt: null },
        data: next,
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      const saved = await tx.deductionOverride.findFirst({
        where: { id },
        select: SELECT,
      });
      if (!saved) throw new NotFoundException(NOT_FOUND);
      await tx.deductionOverrideChange.create({
        data: {
          overrideId: id,
          action: 'UPDATED',
          fromValue: from,
          toValue: next,
          changedById: caller.id,
        },
      });
      return saved;
    });
    return toResponse(row);
  }

  /** Archives an override: later payslips use the component's own rule again. 404 when gone or already archived. */
  async archive(
    caller: Caller,
    id: string,
  ): Promise<DeductionOverrideResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await lockPayComponents(tx, caller.agencyId, 'deduction_overrides');
      const current = await tx.deductionOverride.findFirst({
        where: { id, ...ofAgency(caller), archivedAt: null },
        select: SELECT,
      });
      if (!current) throw new NotFoundException(NOT_FOUND);
      // Guarded, so a second archive in parallel writes neither a second change row nor a 200.
      const { count } = await tx.deductionOverride.updateMany({
        where: { id, ...ofAgency(caller), archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      await tx.deductionOverrideChange.create({
        data: {
          overrideId: id,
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
}
