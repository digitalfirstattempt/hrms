import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import {
  BILLING_INTERVAL_LABEL,
  SUBSCRIPTION_RENEW_WINDOW_DAYS,
  SUBSCRIPTION_TRIAL_DAYS,
  SUBSCRIPTION_TRIAL_PLAN_CODE,
  type BillingInterval,
  type SubscriptionChangeAction,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { Prisma } from '../generated/prisma/client.js';
import { PlatformBillingService } from '../platform-billing/platform-billing.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ChoosePlanDto } from './dto/choose-plan.dto.js';
import type {
  SubscriptionChangePage,
  SubscriptionPlanList,
  SubscriptionPlanResponse,
  SubscriptionResponse,
} from './dto/subscription.response.js';
import {
  addDays,
  addInterval,
  classifyChange,
  priceOf,
} from './subscription-rules.js';

const PLAN_SELECT = {
  id: true,
  code: true,
  name: true,
  description: true,
  monthlyPaise: true,
  yearlyPaise: true,
  sortOrder: true,
} satisfies Prisma.SubscriptionPlanSelect;

const SELECT = {
  id: true,
  agencyId: true,
  interval: true,
  status: true,
  pricePaise: true,
  trialEndsAt: true,
  currentPeriodStart: true,
  currentPeriodEnd: true,
  cancelAtPeriodEnd: true,
  cancelledAt: true,
  pendingInterval: true,
  plan: { select: PLAN_SELECT },
  pendingPlan: { select: PLAN_SELECT },
} satisfies Prisma.AgencySubscriptionSelect;

type Row = Prisma.AgencySubscriptionGetPayload<{ select: typeof SELECT }>;
type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/** How many due subscriptions one tick of the runner settles per kind; the next tick takes the rest. */
const DUE_BATCH = 100;

const NOT_AVAILABLE = 'That plan is not available.';

/** What a log row keeps of a state: the plan name, the interval and the status. */
function stateOf(row: Row) {
  return {
    plan: row.plan.name,
    interval: row.interval,
    status: row.status,
  };
}

function stateLabel(value: Prisma.JsonValue | null): string {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return '';
  }
  const { plan, interval } = value;
  if (typeof plan !== 'string') return '';
  if (interval === 'MONTHLY' || interval === 'YEARLY') {
    return `${plan}, ${BILLING_INTERVAL_LABEL[interval].toLowerCase()}`;
  }
  return plan;
}

function planResponse(
  plan: Prisma.SubscriptionPlanGetPayload<{ select: typeof PLAN_SELECT }>,
): SubscriptionPlanResponse {
  return { ...plan };
}

/** "Renew now" is open: `now` is in the last days of the period (the window's first moment counts). */
function inRenewWindow(periodEnd: Date, now: Date): boolean {
  return (
    periodEnd.getTime() <=
    addDays(now, SUBSCRIPTION_RENEW_WINDOW_DAYS).getTime()
  );
}

function toResponse(row: Row, now: Date): SubscriptionResponse {
  const renews = row.status === 'ACTIVE' && !row.cancelAtPeriodEnd;
  const next = row.pendingPlan ?? row.plan;
  const nextInterval = row.pendingInterval ?? row.interval;
  return {
    id: row.id,
    status: row.status,
    plan: planResponse(row.plan),
    interval: row.interval,
    pricePaise: row.pricePaise,
    trialEndsAt: row.trialEndsAt?.toISOString() ?? null,
    currentPeriodStart: row.currentPeriodStart.toISOString(),
    currentPeriodEnd: row.currentPeriodEnd.toISOString(),
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    pendingChange:
      row.pendingPlan && row.pendingInterval
        ? {
            plan: planResponse(row.pendingPlan),
            interval: row.pendingInterval,
          }
        : null,
    nextRenewalPaise: renews ? priceOf(next, nextInterval) : null,
    canRenew: renews && inRenewWindow(row.currentPeriodEnd, now),
  };
}

/**
 * The agency subscription (T-823, F-090, D-680): trial, subscribe, upgrade now, downgrade or change interval at the next
 * renewal, cancel at the end of the period, renew. One row per agency, found by the caller's agency and never by an id
 * from the request. Every change locks the row `FOR UPDATE`, checks the state under the lock, writes it and one
 * `subscription_changes` row in the same transaction. No money moves here: `pricePaise` is what T-825 will invoice.
 * `SubscriptionsRunner` calls `processDue` to end trials and renew or end paid periods.
 */
@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: PlatformBillingService,
  ) {}

  async plans(): Promise<SubscriptionPlanList> {
    const rows = await this.prisma.subscriptionPlan.findMany({
      where: { active: true },
      select: PLAN_SELECT,
      orderBy: { sortOrder: 'asc' },
    });
    return { items: rows.map(planResponse) };
  }

  async current(
    caller: Caller,
    now: Date = new Date(),
  ): Promise<SubscriptionResponse> {
    await this.startTrial(caller.agencyId, now, caller.id);
    const row = await this.prisma.agencySubscription.findFirstOrThrow({
      where: inAgency(caller),
      select: SELECT,
    });
    return toResponse(row, now);
  }

  /**
   * Gives an agency its trial unless it already has a subscription. T-821 calls it when it creates an agency; `current`
   * calls it for an agency made some other way, so every agency has a state the later tasks can read. Safe to repeat.
   */
  async startTrial(
    agencyId: string,
    now: Date = new Date(),
    changedById: string | null = null,
  ): Promise<void> {
    const exists = await this.prisma.agencySubscription.count({
      where: { agencyId },
    });
    if (exists > 0) return;
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { code: SUBSCRIPTION_TRIAL_PLAN_CODE },
      select: PLAN_SELECT,
    });
    if (!plan) {
      this.logger.error(
        `Trial plan ${SUBSCRIPTION_TRIAL_PLAN_CODE} is missing`,
      );
      throw new InternalServerErrorException(
        'The subscription plans are not set up.',
      );
    }
    const id = randomUUID();
    const trialEndsAt = addDays(now, SUBSCRIPTION_TRIAL_DAYS);
    await this.prisma.$transaction(async (tx) => {
      const created = await tx.agencySubscription.createMany({
        data: [
          {
            id,
            agencyId,
            planId: plan.id,
            interval: 'MONTHLY',
            status: 'TRIALING',
            pricePaise: 0,
            trialEndsAt,
            currentPeriodStart: now,
            currentPeriodEnd: trialEndsAt,
          },
        ],
        skipDuplicates: true,
      });
      if (created.count === 0) return;
      await this.log(tx, id, 'TRIAL_STARTED', null, changedById, {
        plan: plan.name,
        interval: 'MONTHLY',
        status: 'TRIALING',
      });
    });
  }

  /** Starts (or restarts) a paid subscription after a trial, an expiry or a cancellation. */
  async subscribe(
    caller: Caller,
    dto: ChoosePlanDto,
    now: Date = new Date(),
  ): Promise<SubscriptionResponse> {
    return this.mutate(caller, now, async (tx, row) => {
      if (row.status === 'ACTIVE') {
        throw new ConflictException(
          'You already have an active subscription. Use Change plan instead.',
        );
      }
      const plan = await this.planFor(tx, dto.planCode);
      await this.apply(
        tx,
        row,
        {
          planId: plan.id,
          interval: dto.interval,
          status: 'ACTIVE',
          pricePaise: priceOf(plan, dto.interval),
          currentPeriodStart: now,
          currentPeriodEnd: addInterval(now, dto.interval),
          cancelAtPeriodEnd: false,
          cancelledAt: null,
          pendingPlanId: null,
          pendingInterval: null,
        },
        'SUBSCRIBED',
        caller.id,
      );
    });
  }

  /**
   * Moves an active subscription to another plan or interval. A higher plan applies now and starts a new period and the
   * unused days of the old one are credited by a platform credit note (T-1580, D-862); a lower plan, or the same plan on another interval, is kept as the
   * pending change and applied at the renewal. Asking for the plan you are on removes a pending change.
   */
  async change(
    caller: Caller,
    dto: ChoosePlanDto,
    now: Date = new Date(),
  ): Promise<SubscriptionResponse> {
    return this.mutate(caller, now, async (tx, row) => {
      if (row.status !== 'ACTIVE') {
        throw new ConflictException(
          'Subscribe to a plan first. There is no active subscription to change.',
        );
      }
      const plan = await this.planFor(tx, dto.planCode);
      const kind = classifyChange(
        { plan: row.plan, interval: row.interval },
        { plan, interval: dto.interval },
      );
      if (kind === 'SAME') {
        if (!row.pendingPlan) {
          throw new ConflictException(
            'You are already on this plan and billing interval.',
          );
        }
        await this.apply(
          tx,
          row,
          { pendingPlanId: null, pendingInterval: null },
          'CHANGE_UNSCHEDULED',
          caller.id,
        );
        return;
      }
      if (kind === 'UPGRADE') {
        // T-1580, D-862: credit the unused days of the period being replaced, in this transaction.
        await this.billing.creditUnusedIn(
          tx,
          {
            id: row.id,
            agencyId: caller.agencyId,
            periodStart: row.currentPeriodStart,
            periodEnd: row.currentPeriodEnd,
          },
          caller.id,
          now,
        );
        await this.apply(
          tx,
          row,
          {
            planId: plan.id,
            interval: dto.interval,
            pricePaise: priceOf(plan, dto.interval),
            currentPeriodStart: now,
            currentPeriodEnd: addInterval(now, dto.interval),
            pendingPlanId: null,
            pendingInterval: null,
          },
          'UPGRADED',
          caller.id,
        );
        return;
      }
      if (
        row.pendingPlan?.id === plan.id &&
        row.pendingInterval === dto.interval
      ) {
        throw new ConflictException(
          'This change is already scheduled for your next renewal.',
        );
      }
      await this.apply(
        tx,
        row,
        { pendingPlanId: plan.id, pendingInterval: dto.interval },
        'DOWNGRADE_SCHEDULED',
        caller.id,
        { plan: plan.name, interval: dto.interval, status: row.status },
      );
    });
  }

  /** A trial ends at once; a paid subscription runs to the end of its period and then stops. */
  async cancel(
    caller: Caller,
    now: Date = new Date(),
  ): Promise<SubscriptionResponse> {
    return this.mutate(caller, now, async (tx, row) => {
      if (row.status === 'TRIALING') {
        await this.apply(
          tx,
          row,
          {
            status: 'CANCELLED',
            cancelledAt: now,
            currentPeriodEnd:
              now > row.currentPeriodStart ? now : row.currentPeriodEnd,
            pendingPlanId: null,
            pendingInterval: null,
          },
          'CANCELLED',
          caller.id,
        );
        return;
      }
      if (row.status !== 'ACTIVE') {
        throw new ConflictException('There is no subscription to cancel.');
      }
      if (row.cancelAtPeriodEnd) {
        throw new ConflictException(
          'Your subscription is already set to end with this period.',
        );
      }
      await this.apply(
        tx,
        row,
        { cancelAtPeriodEnd: true, cancelledAt: now },
        'CANCEL_SCHEDULED',
        caller.id,
      );
    });
  }

  /** Withdraws a cancellation that has not taken effect yet. */
  async resume(
    caller: Caller,
    now: Date = new Date(),
  ): Promise<SubscriptionResponse> {
    return this.mutate(caller, now, async (tx, row) => {
      if (row.status !== 'ACTIVE' || !row.cancelAtPeriodEnd) {
        throw new ConflictException('There is no cancellation to withdraw.');
      }
      await this.apply(
        tx,
        row,
        { cancelAtPeriodEnd: false, cancelledAt: null },
        'RESUMED',
        caller.id,
      );
    });
  }

  /** Renews now, in the last days of a period, instead of waiting for the automatic renewal. */
  async renew(
    caller: Caller,
    now: Date = new Date(),
  ): Promise<SubscriptionResponse> {
    return this.mutate(caller, now, async (tx, row) => {
      if (row.status !== 'ACTIVE') {
        throw new ConflictException(
          'There is no active subscription to renew.',
        );
      }
      if (row.cancelAtPeriodEnd) {
        throw new ConflictException(
          'Withdraw the cancellation first, then renew.',
        );
      }
      if (!inRenewWindow(row.currentPeriodEnd, now)) {
        throw new ConflictException(
          `You can renew in the last ${SUBSCRIPTION_RENEW_WINDOW_DAYS} days of the period.`,
        );
      }
      await this.renewIn(tx, row, caller.id);
    });
  }

  async changes(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<SubscriptionChangePage> {
    await this.startTrial(caller.agencyId, new Date(), caller.id);
    const where = { subscription: inAgency(caller) };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.subscriptionChange.findMany({
        where,
        select: {
          id: true,
          action: true,
          fromValue: true,
          toValue: true,
          createdAt: true,
          changedBy: { select: { name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.subscriptionChange.count({ where }),
    ]);
    return {
      items: rows.map((r) => {
        const to = stateLabel(r.toValue);
        const from = stateLabel(r.fromValue);
        return {
          id: r.id,
          action: r.action,
          detail: from && to && from !== to ? `${from} → ${to}` : to,
          changedByName: r.changedBy?.name ?? null,
          createdAt: r.createdAt.toISOString(),
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The system's step, run by the runner for every agency (not a request, so no caller): a trial past its end becomes
   * EXPIRED; a paid period past its end becomes CANCELLED when it was set to end, else it renews (the next period starts
   * where the last one ended and a pending plan change applies). Each subscription is settled under its own lock and
   * re-checked there, so two instances or a user acting at the same moment settle it once. A subscription more than one
   * period behind is brought up one period per tick.
   */
  async processDue(
    now: Date = new Date(),
  ): Promise<{ expired: number; renewed: number; ended: number }> {
    const result = { expired: 0, renewed: 0, ended: 0 };
    const renewedAgencies: string[] = [];
    const due = await this.prisma.agencySubscription.findMany({
      where: {
        status: { in: ['TRIALING', 'ACTIVE'] },
        currentPeriodEnd: { lte: now },
      },
      select: { id: true, agencyId: true },
      orderBy: { currentPeriodEnd: 'asc' },
      take: DUE_BATCH,
    });
    for (const { id, agencyId } of due) {
      try {
        // Counted only after the transaction commits, so a failed commit neither inflates the result nor invoices.
        const outcome = await this.prisma.$transaction(
          async (tx): Promise<'expired' | 'ended' | 'renewed' | null> => {
            const row = await this.lock(tx, agencyId);
            if (row.id !== id || row.currentPeriodEnd > now) return null;
            if (row.status === 'TRIALING') {
              await this.apply(
                tx,
                row,
                { status: 'EXPIRED' },
                'TRIAL_EXPIRED',
                null,
              );
              return 'expired';
            }
            if (row.status === 'ACTIVE' && row.cancelAtPeriodEnd) {
              await this.apply(
                tx,
                row,
                {
                  status: 'CANCELLED',
                  pendingPlanId: null,
                  pendingInterval: null,
                },
                'CANCELLED',
                null,
              );
              return 'ended';
            }
            if (row.status === 'ACTIVE') {
              await this.renewIn(tx, row, null);
              return 'renewed';
            }
            return null;
          },
        );
        if (outcome) result[outcome] += 1;
        if (outcome === 'renewed') renewedAgencies.push(agencyId);
      } catch (error) {
        this.logger.error(
          `Subscription ${id} could not be settled: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      }
    }
    // Billing seam (T-825, D-740): a renewed period is invoiced after its transaction commits. A failure is logged and the
    // renewal stands; the platform operator issues the invoice from Platform billing, and issuing is idempotent per period.
    for (const agencyId of renewedAgencies) {
      try {
        await this.billing.issueForPeriod(agencyId, null, now);
      } catch (error) {
        this.logger.error(
          `Agency ${agencyId} was renewed but its invoice could not be issued: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      }
    }
    return result;
  }

  /** Runs `step` on the caller's subscription under its row lock, then answers the row as it is after. */
  private async mutate(
    caller: Caller,
    now: Date,
    step: (tx: Prisma.TransactionClient, row: Row) => Promise<void>,
  ): Promise<SubscriptionResponse> {
    await this.startTrial(caller.agencyId, now, caller.id);
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lock(tx, caller.agencyId);
      await step(tx, row);
      const after = await tx.agencySubscription.findFirstOrThrow({
        where: { id: row.id },
        select: SELECT,
      });
      return toResponse(after, now);
    });
  }

  /** The agency's row, locked. The agency is the caller's own; the job passes the agency of a row it just read. */
  private async lock(
    tx: Prisma.TransactionClient,
    agencyId: string,
  ): Promise<Row> {
    await tx.$queryRaw`SELECT "id" FROM "agency_subscriptions" WHERE "agencyId" = ${agencyId} FOR UPDATE`;
    return tx.agencySubscription.findFirstOrThrow({
      where: { agencyId },
      select: SELECT,
    });
  }

  private async planFor(tx: Prisma.TransactionClient, code: string) {
    const plan = await tx.subscriptionPlan.findFirst({
      where: { code, active: true },
      select: PLAN_SELECT,
    });
    if (!plan) throw new BadRequestException(NOT_AVAILABLE);
    return plan;
  }

  /** The next period: starts where the last one ended, on the pending plan if there is one. */
  private async renewIn(
    tx: Prisma.TransactionClient,
    row: Row,
    changedById: string | null,
  ): Promise<void> {
    const plan = row.pendingPlan ?? row.plan;
    const interval: BillingInterval = row.pendingInterval ?? row.interval;
    await this.apply(
      tx,
      row,
      {
        planId: plan.id,
        interval,
        pricePaise: priceOf(plan, interval),
        currentPeriodStart: row.currentPeriodEnd,
        currentPeriodEnd: addInterval(row.currentPeriodEnd, interval),
        pendingPlanId: null,
        pendingInterval: null,
      },
      'RENEWED',
      changedById,
    );
  }

  /** Writes the new state and its log row (`to` is read back from the row unless given). */
  private async apply(
    tx: Prisma.TransactionClient,
    row: Row,
    data: Prisma.AgencySubscriptionUncheckedUpdateInput,
    action: SubscriptionChangeAction,
    changedById: string | null,
    to?: Prisma.InputJsonObject,
  ): Promise<void> {
    const saved = await tx.agencySubscription.update({
      where: { id: row.id },
      data,
      select: SELECT,
    });
    await this.log(
      tx,
      row.id,
      action,
      stateOf(row),
      changedById,
      to ?? stateOf(saved),
    );
  }

  private async log(
    tx: Prisma.TransactionClient,
    subscriptionId: string,
    action: SubscriptionChangeAction,
    from: Prisma.InputJsonObject | null,
    changedById: string | null,
    to: Prisma.InputJsonObject,
  ): Promise<void> {
    await tx.subscriptionChange.create({
      data: {
        subscriptionId,
        action,
        fromValue: from ?? Prisma.DbNull,
        toValue: to,
        changedById,
      },
    });
  }
}
