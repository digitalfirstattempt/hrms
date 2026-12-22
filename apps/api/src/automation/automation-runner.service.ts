import { inAgency } from '../common/agency.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  HttpException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import {
  AUTOMATION_RULES_MAX,
  AUTOMATION_RUNS_PER_MINUTE,
  canManageAutomation,
  conditionsHold,
  isAutomationEvent,
  type AutomationAction,
  type AutomationActionType,
  type AutomationEvent,
  type AutomationRunStatus,
} from '@fa/shared';
import { addDays, indiaDay } from '../common/date-only.js';
import { createNotifications } from '../common/create-notifications.js';
import { Prisma } from '../generated/prisma/client.js';
import { WebhookDeliveryService } from '../integrations/webhook-delivery.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TasksService } from '../tasks/tasks.service.js';
import {
  contextOf,
  parseActions,
  parseConditions,
  withContext,
} from './automation-rule.js';
import { loadStageNames } from '../pipeline-config/pipeline-rules.js';

/** One action's outcome, as stored in `automation_runs.results`. */
export type AutomationRunResult = {
  type: AutomationActionType;
  ok: boolean;
  message: string;
};

/** The rules that are running in the current call chain. A rule that fires again inside its own run is stopped (D-320). */
export const running = new AsyncLocalStorage<ReadonlySet<string>>();

type Subject = { id: string; facts: Record<string, string> };

/** What an event's data says. An event with no usable id is ignored. */
export function subjectOf(
  event: AutomationEvent,
  data: Prisma.InputJsonObject,
): Subject | null {
  if (event === 'candidate.created') {
    const id = data.candidateId;
    return typeof id === 'string' ? { id, facts: {} } : null;
  }
  if (event === 'joining.scheduled') {
    const id = data.joiningId;
    return typeof id === 'string' ? { id, facts: {} } : null;
  }
  if (event === 'invoice.issued') {
    const id = data.invoiceId;
    return typeof id === 'string' ? { id, facts: {} } : null;
  }
  const id = data.submissionId;
  const stage = data.stage;
  return typeof id === 'string' && typeof stage === 'string'
    ? { id, facts: { stage } }
    : null;
}

type Creator = {
  id: string;
  name: string;
  role: 'BOSS' | 'MANAGER' | 'TL' | 'RECRUITER' | 'ACCOUNTS';
  agencyId: string;
};

/**
 * Runs the rules for an event (T-871, D-319 to D-321). It listens on the same emission point the webhooks use
 * (`WebhookDeliveryService.emit`), which the controllers call after the business action has committed, so a rule never runs
 * inside another module's transaction and its failure never reaches the caller. Each matching rule writes one `automation_runs`
 * row with an outcome per action. Loop protection has two layers: a rule that fires inside its own run is stopped
 * (BLOCKED), and one rule runs at most `AUTOMATION_RUNS_PER_MINUTE` times a minute (the next ones are stopped, one BLOCKED
 * row says so). The actions (a bell notice, a task, an approval) emit no event themselves.
 */
@Injectable()
export class AutomationRunnerService implements OnModuleInit {
  private readonly logger = new Logger(AutomationRunnerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly webhooks: WebhookDeliveryService,
  ) {}

  onModuleInit(): void {
    this.webhooks.listen((event, data, agencyId) =>
      this.handle(event, data, agencyId),
    );
  }

  /** Runs every live rule for the event whose conditions hold. Never throws. */
  async handle(
    event: string,
    data: Prisma.InputJsonObject,
    agencyId: string,
    now: Date = new Date(),
  ): Promise<void> {
    if (!isAutomationEvent(event)) return;
    const subject = subjectOf(event, data);
    if (!subject) return;
    const rules = await this.prisma.automationRule.findMany({
      // A rule runs on the events of the agency of the Owner who made it, never on another agency's (T-822, D-600).
      where: { event, active: true, archivedAt: null, createdBy: { agencyId } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: AUTOMATION_RULES_MAX,
      select: {
        id: true,
        name: true,
        conditions: true,
        actions: true,
        createdBy: {
          select: {
            id: true,
            name: true,
            role: true,
            agencyId: true,
            archivedAt: true,
          },
        },
      },
    });
    for (const rule of rules) {
      try {
        if (!conditionsHold(parseConditions(rule.conditions), subject.facts)) {
          continue;
        }
        await this.runRule(rule, event, subject, now);
      } catch (error) {
        this.logger.error(
          `Rule run failed: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      }
    }
  }

  private async runRule(
    rule: {
      id: string;
      name: string;
      actions: Prisma.JsonValue;
      createdBy: Creator & { archivedAt: Date | null };
    },
    event: AutomationEvent,
    subject: Subject,
    now: Date,
  ): Promise<void> {
    const parents = running.getStore() ?? new Set<string>();
    if (parents.has(rule.id)) {
      await this.blocked(
        rule.id,
        event,
        subject.id,
        'The rule started itself again while it was running.',
      );
      return;
    }
    const since = new Date(now.getTime() - 60_000);
    // Count and create under one per-rule advisory lock, so parallel events or API instances cannot overshoot the cap.
    const run = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`automation_rule_runs:${rule.id}`}))`;
      const recent = await tx.automationRun.findMany({
        where: { ruleId: rule.id, createdAt: { gte: since } },
        orderBy: { createdAt: 'desc' },
        take: AUTOMATION_RUNS_PER_MINUTE,
        select: { status: true },
      });
      if (recent.length >= AUTOMATION_RUNS_PER_MINUTE) {
        // One BLOCKED row per minute is enough to say it, so a storm does not fill the log.
        if (!recent.some((r) => r.status === 'BLOCKED')) {
          await tx.automationRun.create({
            data: {
              ruleId: rule.id,
              event,
              subjectId: subject.id,
              status: 'BLOCKED',
              results: [
                {
                  type: 'NOTIFY',
                  ok: false,
                  message: `The rule ran ${AUTOMATION_RUNS_PER_MINUTE} times in a minute. Further runs are stopped until it quiets down.`,
                },
              ],
            },
          });
        }
        return null;
      }
      // The run row comes first so an approval can point at it. It reads FAILED with no results until the actions finish.
      return tx.automationRun.create({
        data: {
          ruleId: rule.id,
          event,
          subjectId: subject.id,
          status: 'FAILED',
          results: [],
        },
        select: { id: true },
      });
    });
    if (!run) return;
    const actions = parseActions(rule.actions);
    const creator = rule.createdBy;
    const context =
      subject.facts.stage === undefined
        ? ''
        : contextOf(
            subject.facts,
            await loadStageNames(this.prisma, creator.agencyId),
          );
    const results: AutomationRunResult[] = [];
    await running.run(new Set([...parents, rule.id]), async () => {
      for (const action of actions) {
        results.push(
          await this.perform(
            action,
            creator,
            rule,
            run.id,
            subject,
            context,
            now,
          ),
        );
      }
    });
    await this.prisma.automationRun.update({
      where: { id: run.id },
      data: { status: statusOf(results), results },
    });
  }

  private async blocked(
    ruleId: string,
    event: AutomationEvent,
    subjectId: string,
    message: string,
  ): Promise<void> {
    await this.prisma.automationRun.create({
      data: {
        ruleId,
        event,
        subjectId,
        status: 'BLOCKED',
        results: [{ type: 'NOTIFY', ok: false, message }],
      },
    });
  }

  /** One action. A refusal is the action's result, never a throw. */
  private async perform(
    action: AutomationAction,
    creator: Creator & { archivedAt: Date | null },
    rule: { id: string; name: string },
    runId: string,
    subject: Subject,
    context: string,
    now: Date,
  ): Promise<AutomationRunResult> {
    const fail = (message: string): AutomationRunResult => ({
      type: action.type,
      ok: false,
      message,
    });
    // The rule acts as the Owner who made it. If that person is archived or no longer the Owner, nothing runs.
    if (creator.archivedAt !== null || !canManageAutomation(creator.role)) {
      return fail('The person who made the rule can no longer run rules.');
    }
    const text = withContext(action.text, context);
    try {
      // Inside the try, so a database error is this action's result and the run still ends with its outcome.
      const person = await this.prisma.user.findFirst({
        where: { id: action.userId, ...inAgency(creator), archivedAt: null },
        select: { id: true },
      });
      if (!person) return fail('That person is no longer active.');
      switch (action.type) {
        case 'NOTIFY':
          await createNotifications(this.prisma, [
            { userId: person.id, kind: 'AUTOMATION_NOTICE', message: text },
          ]);
          return { type: action.type, ok: true, message: 'Notice sent.' };
        case 'CREATE_TASK':
          await this.tasks.create(creator, {
            title: text,
            notes: `Made by the rule "${rule.name}".`,
            assigneeId: person.id,
            dueDate:
              action.dueInDays === null
                ? null
                : addDays(indiaDay(now), action.dueInDays),
          });
          return { type: action.type, ok: true, message: 'Task created.' };
        case 'REQUEST_APPROVAL':
          await this.prisma.$transaction(async (tx) => {
            await tx.automationApproval.create({
              data: {
                ruleId: rule.id,
                runId,
                subjectId: subject.id,
                title: text,
                approverId: person.id,
              },
            });
            await createNotifications(tx, [
              {
                userId: person.id,
                kind: 'AUTOMATION_APPROVAL_ASKED',
                message: `Approval asked: ${text}`,
              },
            ]);
          });
          return { type: action.type, ok: true, message: 'Approval asked.' };
      }
    } catch (error) {
      if (error instanceof HttpException) return fail(error.message);
      this.logger.error(
        `Rule action failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return fail('The action could not be done.');
    }
  }
}

/** SUCCEEDED when every action worked, FAILED when none did, PARTIAL between. No actions at all is FAILED. */
export function statusOf(
  results: readonly AutomationRunResult[],
): AutomationRunStatus {
  const ok = results.filter((r) => r.ok).length;
  if (results.length > 0 && ok === results.length) return 'SUCCEEDED';
  return ok === 0 ? 'FAILED' : 'PARTIAL';
}
