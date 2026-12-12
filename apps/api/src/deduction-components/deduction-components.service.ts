import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  DEDUCTION_COMPONENTS_MAX,
  DEDUCTION_FROM_THE_START,
  DEDUCTION_VERSIONS_MAX,
  departmentKey,
  type DeductionCategory,
  type EmployeeType,
  type Role,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  fromDbDate,
  indiaDay,
  isRealDay,
  nextMonthStartOf,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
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

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const SELECT = {
  id: true,
  name: true,
  kind: true,
  value: true,
  capPaise: true,
  yearlyCapPaise: true,
  category: true,
  appliesToRoles: true,
  appliesToEmployeeTypes: true,
  appliesToDepartments: true,
  seriesId: true,
  version: true,
  effectiveFrom: true,
  active: true,
  sortOrder: true,
  updatedAt: true,
} satisfies Prisma.DeductionComponentSelect;

type Row = Prisma.DeductionComponentGetPayload<{ select: typeof SELECT }>;

/** The fields an audit row keeps, `from` and `to` alike. */
type Fields = PayComponentFields & {
  yearlyCapPaise: number | null;
  category: DeductionCategory;
  appliesToRoles: Role[];
  appliesToEmployeeTypes: EmployeeType[];
  appliesToDepartments: string[];
};

const NOT_FOUND = 'This deduction was not found.';
const DUPLICATE =
  'A deduction with this name and effective date already exists.';
const BAD_DAY = 'Enter a real effective date as YYYY-MM-DD.';

/** Department names as scope keys, each once (T-2337, D-22337). */
function departmentKeys(names: readonly string[]): string[] {
  return [...new Set(names.map(departmentKey).filter((k) => k !== ''))];
}

function fieldsOf(row: Fields): Fields {
  return {
    name: row.name,
    kind: row.kind,
    value: row.value,
    capPaise: row.capPaise,
    yearlyCapPaise: row.yearlyCapPaise,
    category: row.category,
    appliesToRoles: [...row.appliesToRoles],
    appliesToEmployeeTypes: [...row.appliesToEmployeeTypes],
    appliesToDepartments: [...row.appliesToDepartments],
    active: row.active,
    sortOrder: row.sortOrder,
  };
}

/** Fields with the list columns sorted, so a list sent in another order compares equal. */
function canonical(fields: Fields): Fields {
  return {
    ...fields,
    appliesToRoles: [...fields.appliesToRoles].sort(),
    appliesToEmployeeTypes: [...fields.appliesToEmployeeTypes].sort(),
    appliesToDepartments: [...fields.appliesToDepartments].sort(),
  };
}

/** True when two field sets mean the same rule, whatever the order of their lists. */
function sameFields(a: Fields, b: Fields): boolean {
  return JSON.stringify(canonical(fieldsOf(a))) ===
    JSON.stringify(canonical(fieldsOf(b)));
}

/** What an audit row keeps: the fields plus the version's first day. */
function auditOf(row: Row): Fields & { effectiveFrom: string } {
  return { ...fieldsOf(row), effectiveFrom: fromDbDate(row.effectiveFrom) };
}

function toResponse(row: Row, inForce: boolean): DeductionComponentResponse {
  return {
    ...row,
    effectiveFrom: fromDbDate(row.effectiveFrom),
    inForce,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** An audit row's JSON back into fields; rows written before the yearly ceiling have no such key (D-079). */
function parseFields(json: Prisma.JsonValue): DeductionFieldsResponse {
  const raw = json as Partial<Fields>;
  return {
    ...parsePayComponentFields(json),
    yearlyCapPaise: raw.yearlyCapPaise ?? null,
    category: raw.category ?? 'OTHER',
    appliesToRoles: raw.appliesToRoles ?? [],
    appliesToEmployeeTypes: raw.appliesToEmployeeTypes ?? [],
    appliesToDepartments: raw.appliesToDepartments ?? [],
    effectiveFrom: (raw as { effectiveFrom?: string }).effectiveFrom ?? null,
  };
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

  /** Components not archived (every version), in payslip order; `inForce` marks the version in force today. */
  async list(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<DeductionComponentPage> {
    const where = { agencyId: caller.agencyId, archivedAt: null };
    const today = indiaDay(new Date());
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.deductionComponent.findMany({
        where,
        select: SELECT,
        orderBy: [
          { sortOrder: 'asc' },
          { name: 'asc' },
          { effectiveFrom: 'desc' },
        ],
        ...pageArgs(query),
      }),
      this.prisma.deductionComponent.count({ where }),
    ]);
    const started = await this.prisma.deductionComponent.groupBy({
      by: ['seriesId'],
      where: {
        ...where,
        seriesId: { in: [...new Set(rows.map((r) => r.seriesId))] },
        effectiveFrom: { lte: toDbDate(today) },
      },
      _max: { effectiveFrom: true },
    });
    const inForceFrom = new Map(
      started.map((s) => [s.seriesId, s._max.effectiveFrom?.getTime()]),
    );
    return {
      items: rows.map((row) =>
        toResponse(
          row,
          inForceFrom.get(row.seriesId) === row.effectiveFrom.getTime(),
        ),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Every create, edit and archive, newest first, paginated (T-753, D-079). */
  async changes(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<DeductionComponentChangePage> {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.deductionComponentChange.findMany({
        where: { agencyId: caller.agencyId },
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
      this.prisma.deductionComponentChange.count({
        where: { agencyId: caller.agencyId },
      }),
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
      category: dto.category ?? 'OTHER',
      appliesToRoles: dto.appliesToRoles ?? [],
      appliesToEmployeeTypes: dto.appliesToEmployeeTypes ?? [],
      appliesToDepartments: departmentKeys(dto.appliesToDepartments ?? []),
      active: dto.active ?? true,
      sortOrder: dto.sortOrder ?? 0,
    };
    const message = payComponentFieldsError(fields);
    if (message) throw new BadRequestException(message);
    const effectiveFrom = dto.effectiveFrom ?? DEDUCTION_FROM_THE_START;
    if (!isRealDay(effectiveFrom)) throw new BadRequestException(BAD_DAY);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, caller.agencyId);
        await this.assertNameFree(tx, caller.agencyId, fields.name, null);
        const series = await tx.deductionComponent.groupBy({
          by: ['seriesId'],
          where: { agencyId: caller.agencyId, archivedAt: null },
        });
        if (series.length >= DEDUCTION_COMPONENTS_MAX) {
          throw new UnprocessableEntityException(
            `You can have at most ${DEDUCTION_COMPONENTS_MAX} deductions. Archive one you no longer use first.`,
          );
        }
        const id = randomUUID();
        const created = await tx.deductionComponent.create({
          data: {
            ...fields,
            id,
            seriesId: id,
            version: 1,
            effectiveFrom: toDbDate(effectiveFrom),
            agencyId: caller.agencyId,
            createdById: caller.id,
          },
          select: SELECT,
        });
        await tx.deductionComponentChange.create({
          data: {
            componentId: created.id,
            action: 'CREATED',
            toValue: auditOf(created),
            agencyId: caller.agencyId,
            changedById: caller.id,
          },
        });
        return created;
      });
      return toResponse(row, effectiveFrom <= indiaDay(new Date()));
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  /**
   * Changes the fields given, as a new version (T-2337, D-22337): the edit takes effect on `effectiveFrom` (left out =
   * the first day of next month, never in the past), and the earlier version stays for the cycles it covered. An edit
   * for the day the latest version already starts replaces that version; one for an earlier day is 409. An edit that
   * changes nothing writes nothing. `id` may be any version of the component.
   */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateDeductionComponentDto,
  ): Promise<DeductionComponentResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, caller.agencyId);
        const found = await tx.deductionComponent.findFirst({
          where: { id, agencyId: caller.agencyId, archivedAt: null },
          select: { seriesId: true },
        });
        if (!found) throw new NotFoundException(NOT_FOUND);
        const current = await tx.deductionComponent.findFirst({
          where: {
            seriesId: found.seriesId,
            agencyId: caller.agencyId,
            archivedAt: null,
          },
          orderBy: { version: 'desc' },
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
          category: dto.category ?? from.category,
          appliesToRoles: dto.appliesToRoles ?? from.appliesToRoles,
          appliesToEmployeeTypes:
            dto.appliesToEmployeeTypes ?? from.appliesToEmployeeTypes,
          appliesToDepartments:
            dto.appliesToDepartments === undefined
              ? from.appliesToDepartments
              : departmentKeys(dto.appliesToDepartments),
          active: dto.active ?? from.active,
          sortOrder: dto.sortOrder ?? from.sortOrder,
        };
        const message = payComponentFieldsError(next);
        if (message) throw new BadRequestException(message);
        if (next.name !== from.name) {
          await this.assertNameFree(
            tx,
            caller.agencyId,
            next.name,
            found.seriesId,
          );
        }
        const today = indiaDay(new Date());
        const latestFrom = fromDbDate(current.effectiveFrom);
        if (sameFields(next, from)) {
          return { saved: current, today };
        }
        const effectiveFrom = dto.effectiveFrom ?? nextMonthStartOf(today);
        if (!isRealDay(effectiveFrom)) throw new BadRequestException(BAD_DAY);
        if (effectiveFrom < today) {
          throw new BadRequestException(
            'The effective date can’t be in the past: payroll already run keeps the rule it used.',
          );
        }
        if (effectiveFrom < latestFrom) {
          throw new ConflictException(
            `A later version already starts on ${sentenceDay(latestFrom)}. Choose a date after it.`,
          );
        }
        const fromAudit = auditOf(current);
        if (effectiveFrom === latestFrom) {
          const saved = await tx.deductionComponent.update({
            where: { id: current.id },
            data: next,
            select: SELECT,
          });
          await tx.deductionComponentChange.create({
            data: {
              componentId: current.id,
              action: 'UPDATED',
              fromValue: fromAudit,
              toValue: auditOf(saved),
              agencyId: caller.agencyId,
              changedById: caller.id,
            },
          });
          return { saved, today };
        }
        const versions = await tx.deductionComponent.count({
          where: { seriesId: current.seriesId, archivedAt: null },
        });
        if (versions >= DEDUCTION_VERSIONS_MAX) {
          throw new UnprocessableEntityException(
            `A deduction can have at most ${DEDUCTION_VERSIONS_MAX} versions.`,
          );
        }
        const saved = await tx.deductionComponent.create({
          data: {
            ...next,
            seriesId: current.seriesId,
            version: current.version + 1,
            effectiveFrom: toDbDate(effectiveFrom),
            agencyId: caller.agencyId,
            createdById: caller.id,
          },
          select: SELECT,
        });
        await tx.deductionComponentChange.create({
          data: {
            componentId: saved.id,
            action: 'UPDATED',
            fromValue: fromAudit,
            toValue: auditOf(saved),
            agencyId: caller.agencyId,
            changedById: caller.id,
          },
        });
        return { saved, today };
      });
      return toResponse(
        row.saved,
        fromDbDate(row.saved.effectiveFrom) <= row.today,
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(DUPLICATE);
      throw error;
    }
  }

  /** Archives a component with all its versions: later payslips skip it, issued ones keep their copy. 404 when it is gone or already archived. */
  async archive(
    caller: Caller,
    id: string,
  ): Promise<DeductionComponentResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, caller.agencyId);
      const found = await tx.deductionComponent.findFirst({
        where: { id, agencyId: caller.agencyId, archivedAt: null },
        select: { seriesId: true },
      });
      if (!found) throw new NotFoundException(NOT_FOUND);
      const current = await tx.deductionComponent.findFirst({
        where: {
          seriesId: found.seriesId,
          agencyId: caller.agencyId,
          archivedAt: null,
        },
        orderBy: { version: 'desc' },
        select: SELECT,
      });
      if (!current) throw new NotFoundException(NOT_FOUND);
      await tx.deductionComponent.updateMany({
        where: {
          seriesId: found.seriesId,
          agencyId: caller.agencyId,
          archivedAt: null,
        },
        data: { archivedAt: new Date() },
      });
      await tx.deductionComponentChange.create({
        data: {
          componentId: current.id,
          action: 'ARCHIVED',
          fromValue: auditOf(current),
          toValue: auditOf(current),
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
      });
      return current;
    });
    return toResponse(
      row,
      fromDbDate(row.effectiveFrom) <= indiaDay(new Date()),
    );
  }

  /** One live series per name: a second series with the same name would apply twice in payroll. */
  private async assertNameFree(
    tx: Prisma.TransactionClient,
    agencyId: string,
    name: string,
    ownSeriesId: string | null,
  ): Promise<void> {
    const clash = await tx.deductionComponent.findFirst({
      where: {
        agencyId,
        name,
        archivedAt: null,
        ...(ownSeriesId ? { seriesId: { not: ownSeriesId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw new ConflictException(DUPLICATE);
  }

  private lock(tx: Prisma.TransactionClient, agencyId: string) {
    return lockPayComponents(tx, agencyId, 'deduction_components');
  }
}
