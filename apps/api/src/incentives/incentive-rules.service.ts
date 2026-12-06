import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  INCENTIVE_LOOKBACK_MONTHS,
  INCENTIVE_RULES_MAX,
  isOwner,
  type IncentiveRoleScope,
  type IncentiveRuleKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope, incentiveRuleScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateIncentiveRuleDto } from './dto/create-incentive-rule.dto.js';
import type {
  IncentiveRulePage,
  IncentiveRuleResponse,
} from './dto/incentive-rule.response.js';
import type { UpdateIncentiveRuleDto } from './dto/update-incentive-rule.dto.js';
import {
  ruleValuesError,
  sortedTiers,
  type RuleValues,
} from './incentive-rule.js';
import type { SlabTier } from './incentive-amount.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const NOT_FOUND = 'This incentive rule was not found.';
const NOT_YOURS = "You can't change a rule the Owner made.";

const RULE_SELECT = {
  id: true,
  name: true,
  roleScope: true,
  kind: true,
  amountPaise: true,
  basisPoints: true,
  onReceipts: true,
  clientId: true,
  client: { select: { id: true, name: true } },
  activeFrom: true,
  active: true,
  createdBy: { select: PERSON_SELECT },
  slabs: {
    select: { fromJoinings: true, amountPaise: true },
    orderBy: { fromJoinings: 'asc' },
  },
  updatedAt: true,
} satisfies Prisma.IncentiveRuleSelect;

type RuleRow = Prisma.IncentiveRuleGetPayload<{ select: typeof RULE_SELECT }>;

/** What a rule's audit row keeps, `from` and `to` alike. */
type Fields = {
  name: string;
  roleScope: IncentiveRoleScope;
  kind: IncentiveRuleKind;
  amountPaise: number | null;
  basisPoints: number | null;
  slabs: SlabTier[];
  onReceipts: boolean;
  clientId: string | null;
  active: boolean;
  activeFrom: string;
};

function fieldsOf(row: RuleRow): Fields {
  return {
    name: row.name,
    roleScope: row.roleScope,
    kind: row.kind,
    amountPaise: row.amountPaise,
    basisPoints: row.basisPoints,
    slabs: row.slabs,
    onReceipts: row.onReceipts,
    clientId: row.clientId,
    active: row.active,
    activeFrom: fromDbDate(row.activeFrom),
  };
}

/** Whether `caller` may edit a rule: the Owner any, a Manager only one they made. */
function mayEdit(caller: Caller, row: Pick<RuleRow, 'createdBy'>): boolean {
  return isOwner(caller.role) || row.createdBy.id === caller.id;
}

function toResponse(caller: Caller, row: RuleRow): IncentiveRuleResponse {
  const { clientId: _clientId, activeFrom, updatedAt, ...rest } = row;
  return {
    ...rest,
    activeFrom: fromDbDate(activeFrom),
    editable: mayEdit(caller, row),
    updatedAt: updatedAt.toISOString(),
  };
}

function shiftMonth(month: string, by: number): string {
  const [year, mon] = month.split('-').map(Number);
  const index = (year ?? 0) * 12 + ((mon ?? 1) - 1) + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/**
 * Incentive rules (T-783, D-119). The Owner defines rules that cover everyone they name; a Manager
 * defines rules that cover only people in their own chain, and may not edit one the Owner made.
 * Every create, edit that changed something and archive writes an audit row in the same
 * transaction, under one advisory lock so two writes at once keep the limit and a clean from/to
 * chain. A rule never changes an incentive already raised (the row copies the rate).
 */
@Injectable()
export class IncentiveRulesService {
  constructor(private readonly prisma: PrismaService) {}

  /** The rules the caller may read (live ones, newest first). */
  async list(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<IncentiveRulePage> {
    const where: Prisma.IncentiveRuleWhereInput = {
      AND: [incentiveRuleScope(caller), { archivedAt: null }],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.incentiveRule.findMany({
        where,
        select: RULE_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.incentiveRule.count({ where }),
    ]);
    return {
      items: rows.map((row) => toResponse(caller, row)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreateIncentiveRuleDto,
    now: Date = new Date(),
  ): Promise<IncentiveRuleResponse> {
    const values: RuleValues = {
      kind: dto.kind,
      amountPaise: dto.amountPaise ?? null,
      basisPoints: dto.basisPoints ?? null,
      slabs: sortedTiers(dto.slabs ?? []),
      onReceipts: dto.onReceipts ?? false,
    };
    const message = ruleValuesError(values);
    if (message) throw new BadRequestException(message);
    const thisMonth = indiaDay(now).slice(0, 7);
    const activeFrom = dto.activeFrom ?? thisMonth;
    if (activeFrom < shiftMonth(thisMonth, -INCENTIVE_LOOKBACK_MONTHS)) {
      throw new BadRequestException(
        `A rule can start at most ${INCENTIVE_LOOKBACK_MONTHS} months back.`,
      );
    }
    await this.assertClient(caller, dto.clientId ?? null);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, caller.agencyId);
      const count = await tx.incentiveRule.count({
        where: { agencyId: caller.agencyId, archivedAt: null },
      });
      if (count >= INCENTIVE_RULES_MAX) {
        throw new UnprocessableEntityException(
          `You can have at most ${INCENTIVE_RULES_MAX} incentive rules. Archive one you no longer use first.`,
        );
      }
      const created = await tx.incentiveRule.create({
        data: {
          agencyId: caller.agencyId,
          name: dto.name,
          roleScope: dto.roleScope,
          kind: dto.kind,
          amountPaise: values.amountPaise,
          basisPoints: values.basisPoints,
          onReceipts: values.onReceipts,
          clientId: dto.clientId ?? null,
          activeFrom: toDbDate(`${activeFrom}-01`),
          createdById: caller.id,
          slabs: { create: values.slabs },
        },
        select: RULE_SELECT,
      });
      await tx.incentiveRuleChange.create({
        data: {
          ruleId: created.id,
          action: 'CREATED',
          toValue: fieldsOf(created),
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
        select: { id: true },
      });
      return created;
    });
    return toResponse(caller, row);
  }

  /** Changes the fields given. An edit that changes nothing writes nothing. */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateIncentiveRuleDto,
  ): Promise<IncentiveRuleResponse> {
    if (dto.clientId) await this.assertClient(caller, dto.clientId);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, caller.agencyId);
      const current = await this.editable(tx, caller, id);
      const from = fieldsOf(current);
      const next: Fields = {
        ...from,
        name: dto.name ?? from.name,
        amountPaise:
          dto.amountPaise === undefined ? from.amountPaise : dto.amountPaise,
        basisPoints:
          dto.basisPoints === undefined ? from.basisPoints : dto.basisPoints,
        slabs: dto.slabs === undefined ? from.slabs : sortedTiers(dto.slabs),
        onReceipts: dto.onReceipts ?? from.onReceipts,
        clientId: dto.clientId === undefined ? from.clientId : dto.clientId,
        active: dto.active ?? from.active,
      };
      const message = ruleValuesError(next);
      if (message) throw new BadRequestException(message);
      if (JSON.stringify(next) === JSON.stringify(from)) return current;
      await tx.incentiveRule.update({
        where: { id },
        data: {
          name: next.name,
          amountPaise: next.amountPaise,
          basisPoints: next.basisPoints,
          onReceipts: next.onReceipts,
          clientId: next.clientId,
          active: next.active,
        },
        select: { id: true },
      });
      if (dto.slabs !== undefined) {
        await tx.incentiveRuleSlab.deleteMany({ where: { ruleId: id } });
        await tx.incentiveRuleSlab.createMany({
          data: next.slabs.map((tier) => ({ ...tier, ruleId: id })),
        });
      }
      await tx.incentiveRuleChange.create({
        data: {
          ruleId: id,
          action: 'UPDATED',
          fromValue: from,
          toValue: next,
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
        select: { id: true },
      });
      return tx.incentiveRule.findUniqueOrThrow({
        where: { id },
        select: RULE_SELECT,
      });
    });
    return toResponse(caller, row);
  }

  /** Archives a rule: it raises nothing more and the incentives it raised stay. */
  async archive(caller: Caller, id: string): Promise<IncentiveRuleResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, caller.agencyId);
      const current = await this.editable(tx, caller, id);
      await tx.incentiveRule.update({
        where: { id },
        data: { archivedAt: new Date() },
        select: { id: true },
      });
      await tx.incentiveRuleChange.create({
        data: {
          ruleId: id,
          action: 'ARCHIVED',
          fromValue: fieldsOf(current),
          toValue: fieldsOf(current),
          agencyId: caller.agencyId,
          changedById: caller.id,
        },
        select: { id: true },
      });
      return current;
    });
    return toResponse(caller, row);
  }

  /** A live rule the caller may read and edit: 404 outside scope or archived, 403 (an Owner's rule, for a Manager). */
  private async editable(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
  ): Promise<RuleRow> {
    const row = await tx.incentiveRule.findFirst({
      where: {
        AND: [{ id }, incentiveRuleScope(caller), { archivedAt: null }],
      },
      select: RULE_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    if (!mayEdit(caller, row)) throw new ForbiddenException(NOT_YOURS);
    return row;
  }

  /** A client filter must be a client the caller can read (a Manager's own clients); anything else is a 400. */
  private async assertClient(
    caller: Caller,
    clientId: string | null,
  ): Promise<void> {
    if (!clientId) return;
    const found = await this.prisma.client.findFirst({
      where: {
        AND: [{ id: clientId }, clientScope(caller), { archivedAt: null }],
      },
      select: { id: true },
    });
    if (!found) throw new BadRequestException('Choose one of your clients.');
  }

  /** One lock per agency, so writes of unrelated agencies do not wait on each other (T-1500, D-780). */
  private lock(tx: Prisma.TransactionClient, agencyId: string) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`incentive_rules:${agencyId}`}))`;
  }
}
