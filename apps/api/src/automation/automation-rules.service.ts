import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AUTOMATION_RULES_MAX,
  isAutomationEvent,
  type AutomationAction,
  type AutomationCondition,
  type AutomationRuleChangeKind,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  actionProblem,
  conditionProblem,
  parseActions,
  parseConditions,
} from './automation-rule.js';
import type { CreateAutomationRuleDto } from './dto/create-automation-rule.dto.js';
import type {
  AutomationRulePage,
  AutomationRuleResponse,
  AutomationRunPage,
} from './dto/automation.response.js';
import type { ListAutomationRulesQuery } from './dto/list-automation-rules.query.js';
import type { ListAutomationRunsQuery } from './dto/list-automation-runs.query.js';
import type { UpdateAutomationRuleDto } from './dto/update-automation-rule.dto.js';
import { toRunResponse, RUN_SELECT } from './automation-run-response.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'>;

const NOT_FOUND = 'Rule not found.';
const INACTIVE_PERSON = 'Choose people who are still active.';

const SELECT = {
  id: true,
  name: true,
  event: true,
  conditions: true,
  actions: true,
  active: true,
  archivedAt: true,
  createdAt: true,
  createdBy: { select: { name: true } },
} as const;
type Row = Prisma.AutomationRuleGetPayload<{ select: typeof SELECT }>;

/**
 * Workflow rules (T-871, F-138, D-318 to D-321). Owner only (the controller's `@Roles`); the whole agency has one list, so there
 * is no data-scope builder. Every step writes an `automation_rule_changes` row in the same transaction.
 */
@Injectable()
export class AutomationRulesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListAutomationRulesQuery,
  ): Promise<AutomationRulePage> {
    // A rule belongs to the agency of the Owner who made it (T-822, D-600).
    const where: Prisma.AutomationRuleWhereInput = {
      createdBy: inAgency(caller),
      archivedAt: query.archived ? { not: null } : null,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.automationRule.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.automationRule.count({ where }),
    ]);
    return {
      items: await this.respond(rows),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreateAutomationRuleDto,
  ): Promise<AutomationRuleResponse> {
    const conditions = dto.conditions.map(toCondition);
    const actions = dto.actions.map(toAction);
    this.assertRule(dto.event, conditions, actions);
    await this.assertPeople(caller, actions);
    const row = await this.prisma.$transaction(async (tx) => {
      // One lock for the table, so two parallel creates cannot both pass the cap check.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('automation_rules'))`;
      const live = await tx.automationRule.count({
        where: { archivedAt: null, createdBy: inAgency(caller) },
      });
      if (live >= AUTOMATION_RULES_MAX) {
        throw new UnprocessableEntityException(
          `You can have at most ${AUTOMATION_RULES_MAX} rules. Archive one you no longer use first.`,
        );
      }
      const created = await tx.automationRule.create({
        data: {
          name: dto.name,
          event: dto.event,
          conditions,
          actions,
          createdById: caller.id,
        },
        select: SELECT,
      });
      await this.log(tx, created.id, 'CREATED', caller);
      return created;
    });
    return (await this.respond([row]))[0];
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateAutomationRuleDto,
  ): Promise<AutomationRuleResponse> {
    const current = await this.prisma.automationRule.findFirst({
      where: { id, archivedAt: null, createdBy: inAgency(caller) },
      select: { event: true, conditions: true, actions: true },
    });
    if (!current || !isAutomationEvent(current.event)) {
      throw new NotFoundException(NOT_FOUND);
    }
    const event = dto.event ?? current.event;
    const conditions = dto.conditions
      ? dto.conditions.map(toCondition)
      : parseConditions(current.conditions);
    const actions = dto.actions
      ? dto.actions.map(toAction)
      : parseActions(current.actions);
    this.assertRule(event, conditions, actions);
    if (dto.actions) await this.assertPeople(caller, actions);
    const row = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.automationRule.updateMany({
        where: { id, archivedAt: null, createdBy: inAgency(caller) },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          event,
          conditions,
          actions,
        },
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      await this.log(tx, id, 'UPDATED', caller);
      return tx.automationRule.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      });
    });
    return (await this.respond([row]))[0];
  }

  /** Pauses (`active` false) or resumes. A step that changes nothing writes nothing. */
  async setActive(
    caller: Caller,
    id: string,
    active: boolean,
  ): Promise<AutomationRuleResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.automationRule.updateMany({
        where: {
          id,
          archivedAt: null,
          active: !active,
          createdBy: inAgency(caller),
        },
        data: { active },
      });
      if (count > 0) {
        await this.log(tx, id, active ? 'RESUMED' : 'PAUSED', caller);
      }
      const found = await tx.automationRule.findFirst({
        where: { id, archivedAt: null, createdBy: inAgency(caller) },
        select: SELECT,
      });
      if (!found) throw new NotFoundException(NOT_FOUND);
      return found;
    });
    return (await this.respond([row]))[0];
  }

  async archive(caller: Caller, id: string): Promise<AutomationRuleResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.automationRule.updateMany({
        where: { id, archivedAt: null, createdBy: inAgency(caller) },
        data: { active: false, archivedAt: new Date() },
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      await this.log(tx, id, 'ARCHIVED', caller);
      return tx.automationRule.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      });
    });
    return (await this.respond([row]))[0];
  }

  /** The run log, newest first. */
  async runs(
    caller: Caller,
    query: ListAutomationRunsQuery,
  ): Promise<AutomationRunPage> {
    const where: Prisma.AutomationRunWhereInput = {
      rule: { createdBy: inAgency(caller) },
      ...(query.ruleId ? { ruleId: query.ruleId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.automationRun.findMany({
        where,
        select: RUN_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.automationRun.count({ where }),
    ]);
    return {
      items: rows.map(toRunResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private assertRule(
    event: Parameters<typeof conditionProblem>[0],
    conditions: AutomationCondition[],
    actions: AutomationAction[],
  ): void {
    const problem =
      conditionProblem(event, conditions) ?? actionProblem(actions);
    if (problem) throw new BadRequestException(problem);
  }

  /** Everyone an action names must be active now. */
  private async assertPeople(
    caller: Caller,
    actions: AutomationAction[],
  ): Promise<void> {
    const ids = [...new Set(actions.map((a) => a.userId))];
    const active = await this.prisma.user.count({
      where: { id: { in: ids }, ...inAgency(caller), archivedAt: null },
    });
    if (active !== ids.length) throw new BadRequestException(INACTIVE_PERSON);
  }

  private async log(
    tx: Prisma.TransactionClient,
    ruleId: string,
    kind: AutomationRuleChangeKind,
    caller: Caller,
  ): Promise<void> {
    await tx.automationRuleChange.create({
      data: { ruleId, kind, changedById: caller.id },
    });
  }

  private async respond(rows: Row[]): Promise<AutomationRuleResponse[]> {
    const parsed = rows.map((r) => ({
      row: r,
      conditions: parseConditions(r.conditions),
      actions: parseActions(r.actions),
    }));
    const userIds = [
      ...new Set(parsed.flatMap((p) => p.actions.map((a) => a.userId))),
    ];
    const [people, lastRuns] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true },
      }),
      this.prisma.automationRun.groupBy({
        by: ['ruleId'],
        where: { ruleId: { in: rows.map((r) => r.id) } },
        _max: { createdAt: true },
      }),
    ]);
    const names = new Map(people.map((p) => [p.id, p.name]));
    const last = new Map(lastRuns.map((r) => [r.ruleId, r._max.createdAt]));
    return parsed.map(({ row, conditions, actions }) => ({
      id: row.id,
      name: row.name,
      // The API only writes events from the list (the DTO checks), so a stored one is always one of them.
      event: row.event as AutomationRuleResponse['event'],
      conditions,
      actions: actions.map((a) => ({
        ...a,
        userName: names.get(a.userId) ?? 'Unknown person',
      })),
      active: row.active,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      lastRunAt: last.get(row.id)?.toISOString() ?? null,
      createdByName: row.createdBy.name,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}

function toCondition(
  c: CreateAutomationRuleDto['conditions'][number],
): AutomationCondition {
  return { field: c.field, op: c.op, values: [...new Set(c.values)] };
}

function toAction(
  a: CreateAutomationRuleDto['actions'][number],
): AutomationAction {
  return {
    type: a.type,
    userId: a.userId,
    text: a.text,
    dueInDays: a.dueInDays ?? null,
  };
}
