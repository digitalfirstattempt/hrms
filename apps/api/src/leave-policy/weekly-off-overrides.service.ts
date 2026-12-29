import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_TYPE_LABEL,
  isEmployeeType,
  WEEKDAY_LABEL,
  WEEKLY_OFF_OVERRIDES_MAX,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs } from '../common/pagination.query.js';
import { storedScope } from '../common/policy-scope.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateWeeklyOffOverrideDto,
  ListWeeklyOffOverridesQuery,
  WeeklyOffOverridePage,
  WeeklyOffOverrideResponse,
} from './dto/weekly-off-override.dto.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'>;
type Tx = Prisma.TransactionClient;

const SELECT = {
  id: true,
  scopeKind: true,
  scopeValue: true,
  scopeLabel: true,
  scopeUser: { select: { id: true, name: true } },
  weeklyOffDays: true,
  reason: true,
  createdAt: true,
  createdBy: { select: { name: true } },
  archivedAt: true,
  archivedBy: { select: { name: true } },
} satisfies Prisma.WeeklyOffOverrideSelect;

type Row = Prisma.WeeklyOffOverrideGetPayload<{ select: typeof SELECT }>;

const RACE = 'These weekly offs changed at the same time. Try again.';

function toResponse(row: Row): WeeklyOffOverrideResponse {
  return {
    id: row.id,
    scopeKind: row.scopeKind,
    department: row.scopeKind === 'DEPARTMENT' ? row.scopeLabel : null,
    employeeType:
      row.scopeKind === 'EMPLOYEE_TYPE' && isEmployeeType(row.scopeValue)
        ? row.scopeValue
        : null,
    person: row.scopeUser,
    days: row.weeklyOffDays,
    reason: row.reason,
    createdByName: row.createdBy.name,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    archivedByName: row.archivedBy?.name ?? null,
  };
}

/** What the change log shows for a scope: "Weekly offs: Sales". */
function labelOf(row: Row): string {
  const { employeeType, department, person } = toResponse(row);
  const scope = employeeType
    ? EMPLOYEE_TYPE_LABEL[employeeType]
    : (department ?? person?.name ?? 'removed person');
  return `Weekly offs: ${scope}`;
}

function auditValue(days: readonly number[]): Prisma.InputJsonObject {
  return { days: [...days], names: days.map((d) => WEEKDAY_LABEL[d]) };
}

/**
 * Weekly offs of a department, an employee group or one employee over the agency's own (T-2331a, D-22331a, NEW-018), in the
 * shape of the scoped attendance rules (D-2149): one live row per scope, a change archives it and writes a new one. Every edit
 * also writes a `leave_policy_changes` row. `LeavePolicyService.agencyRules` reads the live rows, so every day count follows.
 */
@Injectable()
export class WeeklyOffOverridesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListWeeklyOffOverridesQuery,
  ): Promise<WeeklyOffOverridePage> {
    const where: Prisma.WeeklyOffOverrideWhereInput = {
      agencyId: caller.agencyId,
      archivedAt: query.archived ? { not: null } : null,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.weeklyOffOverride.findMany({
        where,
        select: SELECT,
        orderBy: query.archived
          ? [{ archivedAt: 'desc' }, { id: 'asc' }]
          : [{ scopeKind: 'asc' }, { scopeValue: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.weeklyOffOverride.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Sets a scope's weekly offs: its live row is archived and the new one written in one transaction. The same days again write
   * nothing. The whole agency's days are `PUT /leave-policy/weekly-offs` (400 here).
   */
  async create(
    caller: Caller,
    dto: CreateWeeklyOffOverrideDto,
  ): Promise<WeeklyOffOverrideResponse> {
    if ((dto.scopeKind ?? 'AGENCY') === 'AGENCY') {
      throw new BadRequestException(
        'The weekly offs of the whole agency are set under Weekly offs.',
      );
    }
    const days = [...dto.days].sort((a, b) => a - b);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, caller);
        const scope = await storedScope(tx, caller, dto);
        const live = await tx.weeklyOffOverride.findFirst({
          where: {
            agencyId: caller.agencyId,
            scopeKind: scope.scopeKind,
            scopeValue: scope.scopeValue,
            archivedAt: null,
          },
          select: SELECT,
        });
        if (live && live.weeklyOffDays.join() === days.join()) {
          return toResponse(live);
        }
        if (live) {
          await tx.weeklyOffOverride.updateMany({
            where: { id: live.id, agencyId: caller.agencyId, archivedAt: null },
            data: { archivedAt: new Date(), archivedById: caller.id },
          });
        } else {
          const count = await tx.weeklyOffOverride.count({
            where: { agencyId: caller.agencyId, archivedAt: null },
          });
          if (count >= WEEKLY_OFF_OVERRIDES_MAX) {
            throw new ConflictException(
              `An agency can hold at most ${WEEKLY_OFF_OVERRIDES_MAX} of these. Remove one first.`,
            );
          }
        }
        const row = await tx.weeklyOffOverride.create({
          data: {
            agencyId: caller.agencyId,
            ...scope,
            weeklyOffDays: days,
            reason: dto.reason,
            createdById: caller.id,
          },
          select: SELECT,
        });
        await tx.leavePolicyChange.create({
          data: {
            subject: 'WEEKLY_OFF',
            subjectId: row.id,
            label: labelOf(row),
            fromValue: live ? auditValue(live.weeklyOffDays) : undefined,
            toValue: auditValue(days),
            agencyId: caller.agencyId,
            changedById: caller.id,
          },
        });
        return toResponse(row);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(RACE);
      throw error;
    }
  }

  /** Removes a scope's weekly offs (its people fall back to the next scope); 404 when it is not live in the caller's agency. */
  async archive(
    caller: Caller,
    id: string,
  ): Promise<WeeklyOffOverrideResponse> {
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, caller);
      const { count } = await tx.weeklyOffOverride.updateMany({
        where: { id, agencyId: caller.agencyId, archivedAt: null },
        data: { archivedAt: new Date(), archivedById: caller.id },
      });
      if (count === 0) {
        throw new NotFoundException('These weekly offs were not found.');
      }
      const row = await tx.weeklyOffOverride.findFirstOrThrow({
        where: { id, agencyId: caller.agencyId },
        select: SELECT,
      });
      await tx.leavePolicyChange.create({
        data: {
          subject: 'WEEKLY_OFF',
          subjectId: id,
          label: labelOf(row),
          fromValue: auditValue(row.weeklyOffDays),
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
      });
      return toResponse(row);
    });
  }

  /** One edit of the weekly offs at a time per agency, the same lock as `LeavePolicyService.setWeeklyOffs`. */
  private async lock(tx: Tx, caller: Caller): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`leave_policy:${caller.agencyId}`}))`;
  }
}
