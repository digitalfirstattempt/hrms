import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  EARNING_COMPONENTS_MAX,
  EARNING_FROM_THE_START,
  EARNING_VERSIONS_MAX,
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
import type { CreateEarningComponentDto } from './dto/create-earning-component.dto.js';
import type {
  EarningComponentPage,
  EarningComponentResponse,
} from './dto/earning-component.response.js';
import type {
  EarningComponentChangePage,
  EarningFieldsResponse,
} from './dto/earning-component-change.response.js';
import type { UpdateEarningComponentDto } from './dto/update-earning-component.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const SELECT = {
  id: true,
  name: true,
  kind: true,
  value: true,
  capPaise: true,
  seriesId: true,
  version: true,
  effectiveFrom: true,
  active: true,
  sortOrder: true,
  updatedAt: true,
} satisfies Prisma.EarningComponentSelect;

type Row = Prisma.EarningComponentGetPayload<{ select: typeof SELECT }>;

/** The fields an audit row keeps, `from` and `to` alike. */
type Fields = PayComponentFields;

const NOT_FOUND = 'This earning was not found.';
const DUPLICATE = 'An earning with this name and effective date already exists.';
const BAD_DAY = 'Enter a real effective date as YYYY-MM-DD.';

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

/** What an audit row keeps: the fields plus the version's first day. */
function auditOf(row: Row): Fields & { effectiveFrom: string } {
  return { ...fieldsOf(row), effectiveFrom: fromDbDate(row.effectiveFrom) };
}

function toResponse(row: Row, inForce: boolean): EarningComponentResponse {
  return {
    ...row,
    effectiveFrom: fromDbDate(row.effectiveFrom),
    inForce,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** An audit row's JSON back into fields; rows written before versions have no `effectiveFrom`. */
function parseFields(json: Prisma.JsonValue): EarningFieldsResponse {
  return {
    ...parsePayComponentFields(json),
    effectiveFrom: (json as { effectiveFrom?: string }).effectiveFrom ?? null,
  };
}

/**
 * The payroll earning components the Owner defines (T-750, D-083). Owner only (the controller's
 * roles). Every create, change and archive writes an audit row in the same
 * transaction, under one advisory lock so two writes at once keep a clean from/to chain and the
 * count limit holds. Payslips copy a component's lines when they are written, so none of this
 * touches an issued payslip.
 */
@Injectable()
export class EarningComponentsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Components not archived (every version), in payslip order; `inForce` marks the version in force today. */
  async list(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<EarningComponentPage> {
    const where = { agencyId: caller.agencyId, archivedAt: null };
    const today = indiaDay(new Date());
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.earningComponent.findMany({
        where,
        select: SELECT,
        orderBy: [
          { sortOrder: 'asc' },
          { name: 'asc' },
          { effectiveFrom: 'desc' },
        ],
        ...pageArgs(query),
      }),
      this.prisma.earningComponent.count({ where }),
    ]);
    const started = await this.prisma.earningComponent.groupBy({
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

  /** Every create, edit and archive, newest first, paginated (D-083). */
  async changes(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<EarningComponentChangePage> {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.earningComponentChange.findMany({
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
      this.prisma.earningComponentChange.count({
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
    dto: CreateEarningComponentDto,
  ): Promise<EarningComponentResponse> {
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
    const effectiveFrom = dto.effectiveFrom ?? EARNING_FROM_THE_START;
    if (!isRealDay(effectiveFrom)) throw new BadRequestException(BAD_DAY);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, caller.agencyId);
        await this.assertNameFree(tx, caller.agencyId, fields.name, null);
        const series = await tx.earningComponent.groupBy({
          by: ['seriesId'],
          where: { agencyId: caller.agencyId, archivedAt: null },
        });
        if (series.length >= EARNING_COMPONENTS_MAX) {
          throw new UnprocessableEntityException(
            `You can have at most ${EARNING_COMPONENTS_MAX} earnings. Archive one you no longer use first.`,
          );
        }
        const id = randomUUID();
        const created = await tx.earningComponent.create({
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
        await tx.earningComponentChange.create({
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
   * Changes the fields given, as a new version: the edit takes effect on `effectiveFrom` (left out = the first day of
   * next month, never in the past), and the earlier version stays for the cycles it covered. An edit for the day the
   * latest version already starts replaces that version; one for an earlier day is 409. An edit that changes nothing
   * writes nothing. `id` may be any version of the component.
   */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateEarningComponentDto,
  ): Promise<EarningComponentResponse> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, caller.agencyId);
        const found = await tx.earningComponent.findFirst({
          where: { id, agencyId: caller.agencyId, archivedAt: null },
          select: { seriesId: true },
        });
        if (!found) throw new NotFoundException(NOT_FOUND);
        const current = await tx.earningComponent.findFirst({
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
        if (JSON.stringify(next) === JSON.stringify(from)) {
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
          const saved = await tx.earningComponent.update({
            where: { id: current.id },
            data: next,
            select: SELECT,
          });
          await tx.earningComponentChange.create({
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
        const versions = await tx.earningComponent.count({
          where: { seriesId: current.seriesId, archivedAt: null },
        });
        if (versions >= EARNING_VERSIONS_MAX) {
          throw new UnprocessableEntityException(
            `An earning can have at most ${EARNING_VERSIONS_MAX} versions.`,
          );
        }
        const saved = await tx.earningComponent.create({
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
        await tx.earningComponentChange.create({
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
  async archive(caller: Caller, id: string): Promise<EarningComponentResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, caller.agencyId);
      const found = await tx.earningComponent.findFirst({
        where: { id, agencyId: caller.agencyId, archivedAt: null },
        select: { seriesId: true },
      });
      if (!found) throw new NotFoundException(NOT_FOUND);
      const current = await tx.earningComponent.findFirst({
        where: {
          seriesId: found.seriesId,
          agencyId: caller.agencyId,
          archivedAt: null,
        },
        orderBy: { version: 'desc' },
        select: SELECT,
      });
      if (!current) throw new NotFoundException(NOT_FOUND);
      await tx.earningComponent.updateMany({
        where: {
          seriesId: found.seriesId,
          agencyId: caller.agencyId,
          archivedAt: null,
        },
        data: { archivedAt: new Date() },
      });
      await tx.earningComponentChange.create({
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
    const clash = await tx.earningComponent.findFirst({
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
    return lockPayComponents(tx, agencyId, 'earning_components');
  }
}
