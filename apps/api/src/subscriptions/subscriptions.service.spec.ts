import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import {
  SUBSCRIPTION_RENEW_WINDOW_DAYS,
  SUBSCRIPTION_TRIAL_DAYS,
  SUBSCRIPTION_TRIAL_PLAN_CODE,
  type BillingInterval,
} from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PlatformBillingService } from '../platform-billing/platform-billing.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SubscriptionsService } from './subscriptions.service.js';
import { addDays, addInterval } from './subscription-rules.js';

const NOW = new Date('2026-12-06T10:00:00.000Z');
const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const OTHER_AGENCY = '00000000-0000-4000-8000-0000000000bb';
const CALLER = { id: 'u1', role: 'BOSS' as const, agencyId: AGENCY };

const STARTER = {
  id: 'p1',
  code: 'STARTER',
  name: 'Starter',
  description: 'Small agencies',
  monthlyPaise: 100_000,
  yearlyPaise: 1_000_000,
  sortOrder: 1,
};
const GROWTH = {
  id: 'p2',
  code: 'GROWTH',
  name: 'Growth',
  description: 'Growing agencies',
  monthlyPaise: 300_000,
  yearlyPaise: 3_000_000,
  sortOrder: 2,
};
const SCALE = {
  id: 'p3',
  code: 'SCALE',
  name: 'Scale',
  description: 'Large agencies',
  monthlyPaise: 900_000,
  yearlyPaise: 9_000_000,
  sortOrder: 3,
};

type RowOverrides = Partial<{
  id: string;
  agencyId: string;
  interval: BillingInterval;
  status: 'TRIALING' | 'ACTIVE' | 'CANCELLED' | 'EXPIRED';
  pricePaise: number;
  trialEndsAt: Date | null;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  cancelledAt: Date | null;
  pendingInterval: BillingInterval | null;
  plan: typeof GROWTH;
  pendingPlan: typeof GROWTH | null;
}>;

function row(over: RowOverrides = {}) {
  return {
    id: 's1',
    agencyId: AGENCY,
    interval: 'MONTHLY' as BillingInterval,
    status: 'ACTIVE' as const,
    pricePaise: GROWTH.monthlyPaise,
    trialEndsAt: null as Date | null,
    currentPeriodStart: addDays(NOW, -10),
    currentPeriodEnd: addDays(NOW, 20),
    cancelAtPeriodEnd: false,
    cancelledAt: null as Date | null,
    pendingInterval: null as BillingInterval | null,
    plan: GROWTH,
    pendingPlan: null as typeof GROWTH | null,
    ...over,
  };
}

function make() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    agencySubscription: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue(row()),
      findFirstOrThrow: vi.fn(),
    },
    subscriptionPlan: { findFirst: vi.fn() },
    subscriptionChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    agencySubscription: {
      count: vi.fn().mockResolvedValue(1),
      findMany: vi.fn().mockResolvedValue([]),
      findFirstOrThrow: vi.fn(),
    },
    subscriptionPlan: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    subscriptionChange: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn(async (arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof tx) => Promise<unknown>)(tx),
    ),
  };
  const billing = {
    creditUnusedIn: vi.fn().mockResolvedValue(undefined),
    issueForPeriod: vi.fn().mockResolvedValue(undefined),
  };
  const service = new SubscriptionsService(
    prisma as unknown as PrismaService,
    billing as unknown as PlatformBillingService,
  );
  /** The locked row first, then the row the response is built from. */
  const locked = (before: ReturnType<typeof row>, after = before) => {
    tx.agencySubscription.findFirstOrThrow
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce(after);
    tx.agencySubscription.update.mockResolvedValue(after);
  };
  return { service, prisma, tx, billing, locked };
}

const loggedChange = (tx: ReturnType<typeof make>['tx']) =>
  tx.subscriptionChange.create.mock.calls[0][0].data;

afterEach(() => vi.restoreAllMocks());

describe('SubscriptionsService.plans', () => {
  it('lists the active plans in sortOrder', async () => {
    const { service, prisma } = make();
    prisma.subscriptionPlan.findMany.mockResolvedValue([STARTER, GROWTH]);
    const out = await service.plans();
    expect(out.items).toEqual([STARTER, GROWTH]);
    expect(prisma.subscriptionPlan.findMany).toHaveBeenCalledWith({
      where: { active: true },
      select: expect.objectContaining({ id: true, code: true }),
      orderBy: { sortOrder: 'asc' },
    });
  });

  it('answers an empty list when no plan is active', async () => {
    const { service } = make();
    expect(await service.plans()).toEqual({ items: [] });
  });
});

describe('SubscriptionsService.startTrial', () => {
  it('creates the trial for an agency with no subscription', async () => {
    const { service, prisma, tx } = make();
    prisma.agencySubscription.count.mockResolvedValue(0);
    prisma.subscriptionPlan.findUnique.mockResolvedValue(GROWTH);
    await service.startTrial(AGENCY, NOW, 'u1');
    expect(prisma.agencySubscription.count).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
    });
    expect(prisma.subscriptionPlan.findUnique).toHaveBeenCalledWith({
      where: { code: SUBSCRIPTION_TRIAL_PLAN_CODE },
      select: expect.anything(),
    });
    const end = addDays(NOW, SUBSCRIPTION_TRIAL_DAYS);
    const arg = tx.agencySubscription.createMany.mock.calls[0][0];
    expect(arg.skipDuplicates).toBe(true);
    expect(arg.data).toEqual([
      {
        id: expect.any(String),
        agencyId: AGENCY,
        planId: GROWTH.id,
        interval: 'MONTHLY',
        status: 'TRIALING',
        pricePaise: 0,
        trialEndsAt: end,
        currentPeriodStart: NOW,
        currentPeriodEnd: end,
      },
    ]);
    expect(tx.subscriptionChange.create).toHaveBeenCalledWith({
      data: {
        subscriptionId: arg.data[0].id,
        action: 'TRIAL_STARTED',
        fromValue: Prisma.DbNull,
        toValue: { plan: 'Growth', interval: 'MONTHLY', status: 'TRIALING' },
        changedById: 'u1',
      },
    });
  });

  it('is a no-op when a subscription already exists', async () => {
    const { service, prisma, tx } = make();
    prisma.agencySubscription.count.mockResolvedValue(1);
    await expect(service.startTrial(AGENCY, NOW)).resolves.toBeUndefined();
    expect(prisma.subscriptionPlan.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.agencySubscription.createMany).not.toHaveBeenCalled();
    expect(tx.subscriptionChange.create).not.toHaveBeenCalled();
  });

  it('answers 500 and logs when the trial plan row is missing', async () => {
    const { service, prisma, tx } = make();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    prisma.agencySubscription.count.mockResolvedValue(0);
    prisma.subscriptionPlan.findUnique.mockResolvedValue(null);
    const failure = await service.startTrial(AGENCY, NOW).catch((e) => e);
    expect(failure).toBeInstanceOf(InternalServerErrorException);
    expect(failure.message).toBe('The subscription plans are not set up.');
    expect(failure.getStatus()).toBe(500);
    expect(error).toHaveBeenCalledWith(
      `Trial plan ${SUBSCRIPTION_TRIAL_PLAN_CODE} is missing`,
    );
    expect(tx.agencySubscription.createMany).not.toHaveBeenCalled();
  });

  it('writes no log row when a concurrent call created the trial first', async () => {
    const { service, prisma, tx } = make();
    prisma.agencySubscription.count.mockResolvedValue(0);
    prisma.subscriptionPlan.findUnique.mockResolvedValue(GROWTH);
    tx.agencySubscription.createMany.mockResolvedValue({ count: 0 });
    await expect(service.startTrial(AGENCY, NOW)).resolves.toBeUndefined();
    expect(tx.subscriptionChange.create).not.toHaveBeenCalled();
  });

  it('logs a null person when the system starts the trial', async () => {
    const { service, prisma, tx } = make();
    prisma.agencySubscription.count.mockResolvedValue(0);
    prisma.subscriptionPlan.findUnique.mockResolvedValue(GROWTH);
    await service.startTrial(AGENCY, NOW);
    expect(loggedChange(tx).changedById).toBeNull();
  });
});

describe('SubscriptionsService.current', () => {
  it('starts the trial if missing, then reads only the caller’s agency row', async () => {
    const { service, prisma } = make();
    prisma.agencySubscription.count.mockResolvedValue(1);
    prisma.agencySubscription.findFirstOrThrow.mockResolvedValue(
      row({ plan: GROWTH }),
    );
    const out = await service.current(CALLER);
    expect(prisma.agencySubscription.count).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
    });
    expect(prisma.agencySubscription.findFirstOrThrow).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
      select: expect.anything(),
    });
    expect(out.status).toBe('ACTIVE');
    expect(out.currentPeriodEnd).toBe(addDays(NOW, 20).toISOString());
  });
});

describe('toResponse (through current)', () => {
  const respond = async (over: RowOverrides) => {
    const { service, prisma } = make();
    prisma.agencySubscription.findFirstOrThrow.mockResolvedValue(row(over));
    return service.current(CALLER);
  };

  it('has no next renewal price for a trial', async () => {
    const out = await respond({
      status: 'TRIALING',
      trialEndsAt: addDays(NOW, 5),
      pricePaise: 0,
    });
    expect(out.nextRenewalPaise).toBeNull();
    expect(out.trialEndsAt).toBe(addDays(NOW, 5).toISOString());
  });

  it('has no next renewal price when the cancellation is scheduled', async () => {
    const out = await respond({
      cancelAtPeriodEnd: true,
      cancelledAt: NOW,
    });
    expect(out.nextRenewalPaise).toBeNull();
    expect(out.cancelledAt).toBe(NOW.toISOString());
  });

  it('prices the next renewal on the current plan when nothing is pending', async () => {
    const out = await respond({ interval: 'YEARLY' });
    expect(out.nextRenewalPaise).toBe(GROWTH.yearlyPaise);
    expect(out.pendingChange).toBeNull();
    expect(out.trialEndsAt).toBeNull();
    expect(out.cancelledAt).toBeNull();
  });

  it('offers the renewal only where renew accepts it: an active plan that renews, inside the window (T-2507c)', async () => {
    const canRenew = async (over: RowOverrides) => {
      const { service, prisma } = make();
      prisma.agencySubscription.findFirstOrThrow.mockResolvedValue(row(over));
      return (await service.current(CALLER, NOW)).canRenew;
    };
    const edge = addDays(NOW, SUBSCRIPTION_RENEW_WINDOW_DAYS);
    const outside = new Date(edge.getTime() + 1);
    expect(await canRenew({ currentPeriodEnd: edge })).toBe(true);
    expect(await canRenew({ currentPeriodEnd: outside })).toBe(false);
    expect(
      await canRenew({ currentPeriodEnd: edge, cancelAtPeriodEnd: true }),
    ).toBe(false);
    expect(await canRenew({ currentPeriodEnd: edge, status: 'TRIALING' })).toBe(
      false,
    );
  });

  it('prices the next renewal on the pending plan and interval', async () => {
    const out = await respond({
      pendingPlan: STARTER,
      pendingInterval: 'YEARLY',
    });
    expect(out.nextRenewalPaise).toBe(STARTER.yearlyPaise);
    expect(out.pendingChange).toEqual({ plan: STARTER, interval: 'YEARLY' });
  });

  it('shows a pending change only when both the plan and the interval are set', async () => {
    const half = await respond({ pendingPlan: STARTER, pendingInterval: null });
    expect(half.pendingChange).toBeNull();
    const other = await respond({
      pendingPlan: null,
      pendingInterval: 'YEARLY',
    });
    expect(other.pendingChange).toBeNull();
  });
});

describe('SubscriptionsService.subscribe', () => {
  it('starts a paid yearly period from a trial', async () => {
    const { service, tx, locked } = make();
    const trial = row({ status: 'TRIALING', pricePaise: 0, plan: STARTER });
    locked(trial, row({ plan: SCALE, interval: 'YEARLY' }));
    tx.subscriptionPlan.findFirst.mockResolvedValue(SCALE);
    await service.subscribe(
      CALLER,
      { planCode: 'SCALE', interval: 'YEARLY' },
      NOW,
    );
    expect(tx.subscriptionPlan.findFirst).toHaveBeenCalledWith({
      where: { code: 'SCALE', active: true },
      select: expect.anything(),
    });
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: {
        planId: SCALE.id,
        interval: 'YEARLY',
        status: 'ACTIVE',
        pricePaise: SCALE.yearlyPaise,
        currentPeriodStart: NOW,
        currentPeriodEnd: addInterval(NOW, 'YEARLY'),
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        pendingPlanId: null,
        pendingInterval: null,
      },
      select: expect.anything(),
    });
    const log = loggedChange(tx);
    expect(log.action).toBe('SUBSCRIBED');
    expect(log.fromValue).toEqual({
      plan: 'Starter',
      interval: 'MONTHLY',
      status: 'TRIALING',
    });
    expect(log.changedById).toBe('u1');
  });

  it('prices a monthly start with the monthly price', async () => {
    const { service, tx, locked } = make();
    locked(row({ status: 'EXPIRED' }));
    tx.subscriptionPlan.findFirst.mockResolvedValue(STARTER);
    await service.subscribe(
      CALLER,
      { planCode: 'STARTER', interval: 'MONTHLY' },
      NOW,
    );
    const data = tx.agencySubscription.update.mock.calls[0][0].data;
    expect(data.pricePaise).toBe(STARTER.monthlyPaise);
    expect(data.currentPeriodEnd).toEqual(addInterval(NOW, 'MONTHLY'));
  });

  it('restarts after a cancellation and clears the cancellation', async () => {
    const { service, tx, locked } = make();
    locked(row({ status: 'CANCELLED', cancelledAt: addDays(NOW, -3) }));
    tx.subscriptionPlan.findFirst.mockResolvedValue(GROWTH);
    await service.subscribe(
      CALLER,
      { planCode: 'GROWTH', interval: 'MONTHLY' },
      NOW,
    );
    const data = tx.agencySubscription.update.mock.calls[0][0].data;
    expect(data.status).toBe('ACTIVE');
    expect(data.cancelledAt).toBeNull();
    expect(data.cancelAtPeriodEnd).toBe(false);
  });

  it('refuses an active agency with 409', async () => {
    const { service, tx, locked } = make();
    locked(row({ status: 'ACTIVE' }));
    const failure = await service
      .subscribe(CALLER, { planCode: 'GROWTH', interval: 'MONTHLY' }, NOW)
      .catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe(
      'You already have an active subscription. Use Change plan instead.',
    );
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
    expect(tx.subscriptionChange.create).not.toHaveBeenCalled();
  });

  it('refuses an unknown or inactive plan code with 400', async () => {
    const { service, tx, locked } = make();
    locked(row({ status: 'TRIALING' }));
    tx.subscriptionPlan.findFirst.mockResolvedValue(null);
    const failure = await service
      .subscribe(CALLER, { planCode: 'NOPE', interval: 'MONTHLY' }, NOW)
      .catch((e) => e);
    expect(failure).toBeInstanceOf(BadRequestException);
    expect(failure.message).toBe('That plan is not available.');
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
  });

  it('locks the caller’s agency, never an id from the request', async () => {
    const { service, tx, locked, prisma } = make();
    locked(row({ status: 'EXPIRED' }));
    tx.subscriptionPlan.findFirst.mockResolvedValue(GROWTH);
    await service.subscribe(
      CALLER,
      { planCode: 'GROWTH', interval: 'MONTHLY' },
      NOW,
    );
    expect(prisma.agencySubscription.count).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
    });
    const sql = tx.$queryRaw.mock.calls[0];
    expect(sql[0].join('?')).toContain('FOR UPDATE');
    expect(sql[1]).toBe(AGENCY);
    expect(tx.agencySubscription.findFirstOrThrow).toHaveBeenNthCalledWith(1, {
      where: { agencyId: AGENCY },
      select: expect.anything(),
    });
    expect(tx.agencySubscription.findFirstOrThrow).toHaveBeenNthCalledWith(2, {
      where: { id: 's1' },
      select: expect.anything(),
    });
  });
});

describe('SubscriptionsService.change', () => {
  it.each(['TRIALING', 'CANCELLED', 'EXPIRED'] as const)(
    'refuses a %s subscription with 409',
    async (status) => {
      const { service, tx, billing, locked } = make();
      locked(row({ status }));
      const failure = await service
        .change(CALLER, { planCode: 'SCALE', interval: 'MONTHLY' }, NOW)
        .catch((e) => e);
      expect(failure).toBeInstanceOf(ConflictException);
      expect(failure.message).toBe(
        'Subscribe to a plan first. There is no active subscription to change.',
      );
      expect(billing.creditUnusedIn).not.toHaveBeenCalled();
      expect(tx.agencySubscription.update).not.toHaveBeenCalled();
    },
  );

  it('refuses an unknown plan with 400', async () => {
    const { service, tx, locked } = make();
    locked(row());
    tx.subscriptionPlan.findFirst.mockResolvedValue(null);
    await expect(
      service.change(CALLER, { planCode: 'NOPE', interval: 'MONTHLY' }, NOW),
    ).rejects.toThrow('That plan is not available.');
  });

  it('refuses the same plan and interval with no pending change', async () => {
    const { service, tx, locked } = make();
    locked(row());
    tx.subscriptionPlan.findFirst.mockResolvedValue(GROWTH);
    const failure = await service
      .change(CALLER, { planCode: 'GROWTH', interval: 'MONTHLY' }, NOW)
      .catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe(
      'You are already on this plan and billing interval.',
    );
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
  });

  it('clears a pending change when the current plan is chosen again', async () => {
    const { service, tx, billing, locked } = make();
    locked(row({ pendingPlan: STARTER, pendingInterval: 'MONTHLY' }), row());
    tx.subscriptionPlan.findFirst.mockResolvedValue(GROWTH);
    await service.change(
      CALLER,
      { planCode: 'GROWTH', interval: 'MONTHLY' },
      NOW,
    );
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { pendingPlanId: null, pendingInterval: null },
      select: expect.anything(),
    });
    expect(loggedChange(tx).action).toBe('CHANGE_UNSCHEDULED');
    expect(billing.creditUnusedIn).not.toHaveBeenCalled();
  });

  it('upgrades now: credits the unused days, then starts a new period', async () => {
    const { service, tx, billing, locked } = make();
    const before = row();
    const calls: string[] = [];
    billing.creditUnusedIn.mockImplementation(async () => {
      calls.push('credit');
    });
    locked(before, row({ plan: SCALE, interval: 'YEARLY' }));
    tx.agencySubscription.update.mockImplementation(async () => {
      calls.push('update');
      return row({ plan: SCALE, interval: 'YEARLY' });
    });
    tx.subscriptionPlan.findFirst.mockResolvedValue(SCALE);
    await service.change(
      CALLER,
      { planCode: 'SCALE', interval: 'YEARLY' },
      NOW,
    );
    expect(calls).toEqual(['credit', 'update']);
    expect(billing.creditUnusedIn).toHaveBeenCalledWith(
      tx,
      {
        id: 's1',
        agencyId: AGENCY,
        periodStart: before.currentPeriodStart,
        periodEnd: before.currentPeriodEnd,
      },
      'u1',
      NOW,
    );
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: {
        planId: SCALE.id,
        interval: 'YEARLY',
        pricePaise: SCALE.yearlyPaise,
        currentPeriodStart: NOW,
        currentPeriodEnd: addInterval(NOW, 'YEARLY'),
        pendingPlanId: null,
        pendingInterval: null,
      },
      select: expect.anything(),
    });
    expect(loggedChange(tx).action).toBe('UPGRADED');
  });

  it('credits with the caller’s agency, not the row’s', async () => {
    const { service, tx, billing, locked } = make();
    locked(row({ agencyId: OTHER_AGENCY }));
    tx.subscriptionPlan.findFirst.mockResolvedValue(SCALE);
    await service.change(
      CALLER,
      { planCode: 'SCALE', interval: 'MONTHLY' },
      NOW,
    );
    expect(billing.creditUnusedIn.mock.calls[0][1].agencyId).toBe(AGENCY);
  });

  it('does not write when the credit fails', async () => {
    const { service, tx, billing, locked } = make();
    locked(row());
    tx.subscriptionPlan.findFirst.mockResolvedValue(SCALE);
    billing.creditUnusedIn.mockRejectedValue(new Error('credit failed'));
    await expect(
      service.change(CALLER, { planCode: 'SCALE', interval: 'MONTHLY' }, NOW),
    ).rejects.toThrow('credit failed');
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
    expect(tx.subscriptionChange.create).not.toHaveBeenCalled();
  });

  it('schedules a downgrade for the next renewal and keeps the price', async () => {
    const { service, tx, billing, locked } = make();
    locked(row(), row({ pendingPlan: STARTER, pendingInterval: 'MONTHLY' }));
    tx.subscriptionPlan.findFirst.mockResolvedValue(STARTER);
    await service.change(
      CALLER,
      { planCode: 'STARTER', interval: 'MONTHLY' },
      NOW,
    );
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { pendingPlanId: STARTER.id, pendingInterval: 'MONTHLY' },
      select: expect.anything(),
    });
    expect(billing.creditUnusedIn).not.toHaveBeenCalled();
    const log = loggedChange(tx);
    expect(log.action).toBe('DOWNGRADE_SCHEDULED');
    expect(log.toValue).toEqual({
      plan: 'Starter',
      interval: 'MONTHLY',
      status: 'ACTIVE',
    });
  });

  it('schedules the same plan on another interval for the renewal', async () => {
    const { service, tx, billing, locked } = make();
    locked(row());
    tx.subscriptionPlan.findFirst.mockResolvedValue(GROWTH);
    await service.change(
      CALLER,
      { planCode: 'GROWTH', interval: 'YEARLY' },
      NOW,
    );
    expect(tx.agencySubscription.update.mock.calls[0][0].data).toEqual({
      pendingPlanId: GROWTH.id,
      pendingInterval: 'YEARLY',
    });
    expect(billing.creditUnusedIn).not.toHaveBeenCalled();
  });

  it('refuses to schedule a change that is already scheduled', async () => {
    const { service, tx, locked } = make();
    locked(row({ pendingPlan: STARTER, pendingInterval: 'MONTHLY' }));
    tx.subscriptionPlan.findFirst.mockResolvedValue(STARTER);
    const failure = await service
      .change(CALLER, { planCode: 'STARTER', interval: 'MONTHLY' }, NOW)
      .catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe(
      'This change is already scheduled for your next renewal.',
    );
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
  });

  it('replaces a pending change that differs in interval', async () => {
    const { service, tx, locked } = make();
    locked(row({ pendingPlan: STARTER, pendingInterval: 'MONTHLY' }));
    tx.subscriptionPlan.findFirst.mockResolvedValue(STARTER);
    await service.change(
      CALLER,
      { planCode: 'STARTER', interval: 'YEARLY' },
      NOW,
    );
    expect(tx.agencySubscription.update.mock.calls[0][0].data).toEqual({
      pendingPlanId: STARTER.id,
      pendingInterval: 'YEARLY',
    });
  });
});

describe('SubscriptionsService.cancel', () => {
  it('ends a trial now', async () => {
    const { service, tx, locked } = make();
    locked(
      row({
        status: 'TRIALING',
        currentPeriodStart: addDays(NOW, -4),
        currentPeriodEnd: addDays(NOW, 10),
        pendingPlan: STARTER,
        pendingInterval: 'YEARLY',
      }),
    );
    await service.cancel(CALLER, NOW);
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: {
        status: 'CANCELLED',
        cancelledAt: NOW,
        currentPeriodEnd: NOW,
        pendingPlanId: null,
        pendingInterval: null,
      },
      select: expect.anything(),
    });
    expect(loggedChange(tx).action).toBe('CANCELLED');
  });

  it('keeps the period end when the trial is cancelled the moment it starts', async () => {
    const { service, tx, locked } = make();
    const end = addDays(NOW, 14);
    locked(
      row({
        status: 'TRIALING',
        currentPeriodStart: NOW,
        currentPeriodEnd: end,
      }),
    );
    await service.cancel(CALLER, NOW);
    expect(tx.agencySubscription.update.mock.calls[0][0].data).toMatchObject({
      status: 'CANCELLED',
      currentPeriodEnd: end,
    });
  });

  it('schedules the end of an active period', async () => {
    const { service, tx, locked } = make();
    locked(row());
    await service.cancel(CALLER, NOW);
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { cancelAtPeriodEnd: true, cancelledAt: NOW },
      select: expect.anything(),
    });
    expect(loggedChange(tx).action).toBe('CANCEL_SCHEDULED');
  });

  it('refuses a second cancel of an active period', async () => {
    const { service, tx, locked } = make();
    locked(row({ cancelAtPeriodEnd: true }));
    const failure = await service.cancel(CALLER, NOW).catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe(
      'Your subscription is already set to end with this period.',
    );
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
  });

  it.each(['CANCELLED', 'EXPIRED'] as const)(
    'refuses a %s subscription',
    async (status) => {
      const { service, tx, locked } = make();
      locked(row({ status }));
      const failure = await service.cancel(CALLER, NOW).catch((e) => e);
      expect(failure).toBeInstanceOf(ConflictException);
      expect(failure.message).toBe('There is no subscription to cancel.');
      expect(tx.agencySubscription.update).not.toHaveBeenCalled();
    },
  );
});

describe('SubscriptionsService.resume', () => {
  it('withdraws a scheduled cancellation', async () => {
    const { service, tx, locked } = make();
    locked(row({ cancelAtPeriodEnd: true, cancelledAt: NOW }));
    await service.resume(CALLER, NOW);
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { cancelAtPeriodEnd: false, cancelledAt: null },
      select: expect.anything(),
    });
    expect(loggedChange(tx).action).toBe('RESUMED');
  });

  it('refuses when no cancellation is scheduled', async () => {
    const { service, tx, locked } = make();
    locked(row());
    const failure = await service.resume(CALLER, NOW).catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe('There is no cancellation to withdraw.');
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
  });

  it('refuses a subscription that is not active, even with the flag set', async () => {
    const { service, tx, locked } = make();
    locked(row({ status: 'TRIALING', cancelAtPeriodEnd: true }));
    await expect(service.resume(CALLER, NOW)).rejects.toThrow(
      'There is no cancellation to withdraw.',
    );
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
  });
});

describe('SubscriptionsService.renew', () => {
  it.each(['TRIALING', 'CANCELLED', 'EXPIRED'] as const)(
    'refuses a %s subscription',
    async (status) => {
      const { service, locked } = make();
      locked(row({ status }));
      await expect(service.renew(CALLER, NOW)).rejects.toThrow(
        'There is no active subscription to renew.',
      );
    },
  );

  it('refuses while a cancellation is scheduled', async () => {
    const { service, tx, locked } = make();
    locked(row({ cancelAtPeriodEnd: true }));
    const failure = await service.renew(CALLER, NOW).catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe(
      'Withdraw the cancellation first, then renew.',
    );
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
  });

  it('allows a renewal exactly at the edge of the window', async () => {
    const { service, tx, locked } = make();
    const end = addDays(NOW, SUBSCRIPTION_RENEW_WINDOW_DAYS);
    locked(row({ currentPeriodEnd: end }));
    await service.renew(CALLER, NOW);
    expect(tx.agencySubscription.update).toHaveBeenCalledTimes(1);
  });

  it('refuses one millisecond outside the window', async () => {
    const { service, tx, locked } = make();
    const end = new Date(
      addDays(NOW, SUBSCRIPTION_RENEW_WINDOW_DAYS).getTime() + 1,
    );
    locked(row({ currentPeriodEnd: end }));
    const failure = await service.renew(CALLER, NOW).catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe(
      `You can renew in the last ${SUBSCRIPTION_RENEW_WINDOW_DAYS} days of the period.`,
    );
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
  });

  it('starts the next period at the old end and applies the pending plan', async () => {
    const { service, tx, locked } = make();
    const end = addDays(NOW, 5);
    locked(
      row({
        currentPeriodEnd: end,
        pendingPlan: STARTER,
        pendingInterval: 'YEARLY',
      }),
    );
    await service.renew(CALLER, NOW);
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: {
        planId: STARTER.id,
        interval: 'YEARLY',
        pricePaise: STARTER.yearlyPaise,
        currentPeriodStart: end,
        currentPeriodEnd: addInterval(end, 'YEARLY'),
        pendingPlanId: null,
        pendingInterval: null,
      },
      select: expect.anything(),
    });
    const log = loggedChange(tx);
    expect(log.action).toBe('RENEWED');
    expect(log.changedById).toBe('u1');
  });

  it('keeps the plan and interval when nothing is pending', async () => {
    const { service, tx, locked } = make();
    const end = addDays(NOW, 5);
    locked(row({ currentPeriodEnd: end, interval: 'YEARLY' }));
    await service.renew(CALLER, NOW);
    const data = tx.agencySubscription.update.mock.calls[0][0].data;
    expect(data.planId).toBe(GROWTH.id);
    expect(data.interval).toBe('YEARLY');
    expect(data.pricePaise).toBe(GROWTH.yearlyPaise);
  });

  it('clamps a month-end renewal to the end of the shorter month', async () => {
    const { service, tx, locked } = make();
    const end = new Date('2027-01-31T10:00:00.000Z');
    locked(row({ currentPeriodEnd: end }));
    await service.renew(CALLER, new Date('2027-01-20T10:00:00.000Z'));
    expect(
      tx.agencySubscription.update.mock.calls[0][0].data.currentPeriodEnd,
    ).toEqual(new Date('2027-02-28T10:00:00.000Z'));
  });
});

describe('SubscriptionsService.changes', () => {
  const page = { page: 2, pageSize: 5 };
  const change = (over: Record<string, unknown>) => ({
    id: 'c1',
    action: 'UPGRADED',
    fromValue: null,
    toValue: null,
    createdAt: NOW,
    changedBy: { name: 'Deepa' },
    ...over,
  });

  it('lists only the caller’s agency, newest first, with paging', async () => {
    const { service, prisma } = make();
    prisma.subscriptionChange.count.mockResolvedValue(11);
    const out = await service.changes(CALLER, page);
    expect(prisma.subscriptionChange.findMany).toHaveBeenCalledWith({
      where: { subscription: { agencyId: AGENCY } },
      select: expect.anything(),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 5,
      take: 5,
    });
    expect(prisma.subscriptionChange.count).toHaveBeenCalledWith({
      where: { subscription: { agencyId: AGENCY } },
    });
    expect(out).toEqual({ items: [], total: 11, page: 2, pageSize: 5 });
  });

  it('starts the trial of an agency that has none before listing', async () => {
    const { service, prisma } = make();
    prisma.agencySubscription.count.mockResolvedValue(0);
    prisma.subscriptionPlan.findUnique.mockResolvedValue(GROWTH);
    await service.changes(CALLER, page);
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('shows from and to when the label changed', async () => {
    const { service, prisma } = make();
    prisma.subscriptionChange.findMany.mockResolvedValue([
      change({
        fromValue: { plan: 'Pro', interval: 'MONTHLY', status: 'ACTIVE' },
        toValue: { plan: 'Pro', interval: 'YEARLY', status: 'ACTIVE' },
      }),
    ]);
    const out = await service.changes(CALLER, page);
    expect(out.items[0]).toEqual({
      id: 'c1',
      action: 'UPGRADED',
      detail: 'Pro, monthly → Pro, yearly',
      changedByName: 'Deepa',
      createdAt: NOW.toISOString(),
    });
  });

  it('shows only the new state when both sides read the same', async () => {
    const { service, prisma } = make();
    const same = { plan: 'Pro', interval: 'MONTHLY', status: 'ACTIVE' };
    prisma.subscriptionChange.findMany.mockResolvedValue([
      change({ fromValue: same, toValue: same }),
    ]);
    const out = await service.changes(CALLER, page);
    expect(out.items[0].detail).toBe('Pro, monthly');
  });

  it('shows only the new state when there is no old one, and a null person', async () => {
    const { service, prisma } = make();
    prisma.subscriptionChange.findMany.mockResolvedValue([
      change({
        toValue: { plan: 'Growth', interval: 'MONTHLY' },
        changedBy: null,
      }),
    ]);
    const out = await service.changes(CALLER, page);
    expect(out.items[0].detail).toBe('Growth, monthly');
    expect(out.items[0].changedByName).toBeNull();
  });

  it.each([
    ['null', null, ''],
    ['a string', 'x', ''],
    ['an array', ['Pro'], ''],
    ['no plan', { interval: 'MONTHLY' }, ''],
    ['a non-string plan', { plan: 5, interval: 'MONTHLY' }, ''],
    ['an unknown interval', { plan: 'Pro', interval: 'WEEKLY' }, 'Pro'],
    ['no interval', { plan: 'Pro' }, 'Pro'],
    ['a yearly plan', { plan: 'Pro', interval: 'YEARLY' }, 'Pro, yearly'],
  ])('labels %s', async (_name, toValue, expected) => {
    const { service, prisma } = make();
    prisma.subscriptionChange.findMany.mockResolvedValue([change({ toValue })]);
    const out = await service.changes(CALLER, page);
    expect(out.items[0].detail).toBe(expected);
  });

  it('shows the new state alone when the old one cannot be read', async () => {
    const { service, prisma } = make();
    prisma.subscriptionChange.findMany.mockResolvedValue([
      change({
        fromValue: 'junk',
        toValue: { plan: 'Pro', interval: 'MONTHLY' },
      }),
    ]);
    const out = await service.changes(CALLER, page);
    expect(out.items[0].detail).toBe('Pro, monthly');
  });
});

describe('SubscriptionsService.processDue', () => {
  const due = (id = 's1', agencyId = AGENCY) => ({ id, agencyId });

  it('looks for due trials and active periods, oldest first, in a bounded batch', async () => {
    const { service, prisma } = make();
    await service.processDue(NOW);
    expect(prisma.agencySubscription.findMany).toHaveBeenCalledWith({
      where: {
        status: { in: ['TRIALING', 'ACTIVE'] },
        currentPeriodEnd: { lte: NOW },
      },
      select: { id: true, agencyId: true },
      orderBy: { currentPeriodEnd: 'asc' },
      take: 100,
    });
  });

  it('answers zeros when nothing is due', async () => {
    const { service, billing } = make();
    expect(await service.processDue(NOW)).toEqual({
      expired: 0,
      renewed: 0,
      ended: 0,
    });
    expect(billing.issueForPeriod).not.toHaveBeenCalled();
  });

  it('expires an overdue trial and logs it with no person', async () => {
    const { service, prisma, tx, billing, locked } = make();
    prisma.agencySubscription.findMany.mockResolvedValue([due()]);
    locked(
      row({ status: 'TRIALING', currentPeriodEnd: addDays(NOW, -1) }),
      row({ status: 'EXPIRED' }),
    );
    const out = await service.processDue(NOW);
    expect(out).toEqual({ expired: 1, renewed: 0, ended: 0 });
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { status: 'EXPIRED' },
      select: expect.anything(),
    });
    const log = loggedChange(tx);
    expect(log.action).toBe('TRIAL_EXPIRED');
    expect(log.changedById).toBeNull();
    expect(billing.issueForPeriod).not.toHaveBeenCalled();
  });

  it('cancels a paid period that was set to end, without renewing or invoicing', async () => {
    const { service, prisma, tx, billing, locked } = make();
    prisma.agencySubscription.findMany.mockResolvedValue([due()]);
    locked(
      row({
        cancelAtPeriodEnd: true,
        currentPeriodEnd: addDays(NOW, -1),
        pendingPlan: STARTER,
        pendingInterval: 'MONTHLY',
      }),
      row({ status: 'CANCELLED' }),
    );
    const out = await service.processDue(NOW);
    expect(out).toEqual({ expired: 0, renewed: 0, ended: 1 });
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: {
        status: 'CANCELLED',
        pendingPlanId: null,
        pendingInterval: null,
      },
      select: expect.anything(),
    });
    expect(loggedChange(tx).action).toBe('CANCELLED');
    expect(billing.issueForPeriod).not.toHaveBeenCalled();
  });

  it('renews an active period from its old end and invoices the agency once', async () => {
    const { service, prisma, tx, billing, locked } = make();
    const end = addDays(NOW, -1);
    prisma.agencySubscription.findMany.mockResolvedValue([due()]);
    locked(row({ currentPeriodEnd: end }));
    const out = await service.processDue(NOW);
    expect(out).toEqual({ expired: 0, renewed: 1, ended: 0 });
    const data = tx.agencySubscription.update.mock.calls[0][0].data;
    expect(data.currentPeriodStart).toEqual(end);
    expect(data.currentPeriodEnd).toEqual(addInterval(end, 'MONTHLY'));
    const log = loggedChange(tx);
    expect(log.action).toBe('RENEWED');
    expect(log.changedById).toBeNull();
    expect(billing.issueForPeriod).toHaveBeenCalledTimes(1);
    expect(billing.issueForPeriod).toHaveBeenCalledWith(AGENCY, null, NOW);
  });

  it('catches a lapsed subscription up by one period per tick', async () => {
    const { service, prisma, tx, locked } = make();
    const end = new Date('2026-10-01T10:00:00.000Z');
    prisma.agencySubscription.findMany.mockResolvedValue([due()]);
    locked(row({ currentPeriodEnd: end }));
    const out = await service.processDue(NOW);
    expect(out.renewed).toBe(1);
    expect(tx.agencySubscription.update).toHaveBeenCalledTimes(1);
    expect(
      tx.agencySubscription.update.mock.calls[0][0].data.currentPeriodEnd,
    ).toEqual(new Date('2026-11-01T10:00:00.000Z'));
  });

  it('skips a row that was settled under the lock', async () => {
    const { service, prisma, tx, billing, locked } = make();
    prisma.agencySubscription.findMany.mockResolvedValue([due()]);
    locked(row({ currentPeriodEnd: addDays(NOW, 25) }));
    const out = await service.processDue(NOW);
    expect(out).toEqual({ expired: 0, renewed: 0, ended: 0 });
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
    expect(tx.subscriptionChange.create).not.toHaveBeenCalled();
    expect(billing.issueForPeriod).not.toHaveBeenCalled();
  });

  it('settles a period that ends exactly now', async () => {
    const { service, prisma, locked } = make();
    prisma.agencySubscription.findMany.mockResolvedValue([due()]);
    locked(row({ currentPeriodEnd: NOW }));
    expect((await service.processDue(NOW)).renewed).toBe(1);
  });

  it('skips a row whose id is not the one queued', async () => {
    const { service, prisma, tx, locked } = make();
    prisma.agencySubscription.findMany.mockResolvedValue([due('s9')]);
    locked(row({ id: 's1', currentPeriodEnd: addDays(NOW, -1) }));
    const out = await service.processDue(NOW);
    expect(out.renewed).toBe(0);
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
  });

  it('does nothing for a row that is no longer trialing or active', async () => {
    const { service, prisma, tx, locked } = make();
    prisma.agencySubscription.findMany.mockResolvedValue([due()]);
    locked(row({ status: 'CANCELLED', currentPeriodEnd: addDays(NOW, -1) }));
    expect(await service.processDue(NOW)).toEqual({
      expired: 0,
      renewed: 0,
      ended: 0,
    });
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
  });

  it('locks each row by the agency it was read for', async () => {
    const { service, prisma, tx, locked } = make();
    prisma.agencySubscription.findMany.mockResolvedValue([
      due('s1', OTHER_AGENCY),
    ]);
    locked(row({ agencyId: OTHER_AGENCY, currentPeriodEnd: addDays(NOW, -1) }));
    await service.processDue(NOW);
    expect(tx.$queryRaw.mock.calls[0][1]).toBe(OTHER_AGENCY);
    expect(tx.agencySubscription.findFirstOrThrow).toHaveBeenCalledWith({
      where: { agencyId: OTHER_AGENCY },
      select: expect.anything(),
    });
  });

  it('isolates a failing subscription and settles the next one', async () => {
    const { service, prisma, tx, billing } = make();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    prisma.agencySubscription.findMany.mockResolvedValue([
      due('s1', AGENCY),
      due('s2', OTHER_AGENCY),
    ]);
    const boom = new Error('constraint');
    boom.name = 'PrismaClientKnownRequestError';
    tx.agencySubscription.findFirstOrThrow
      .mockRejectedValueOnce(boom)
      .mockResolvedValueOnce(
        row({
          id: 's2',
          agencyId: OTHER_AGENCY,
          currentPeriodEnd: addDays(NOW, -1),
        }),
      );
    const out = await service.processDue(NOW);
    expect(out).toEqual({ expired: 0, renewed: 1, ended: 0 });
    expect(error).toHaveBeenCalledWith(
      'Subscription s1 could not be settled: PrismaClientKnownRequestError',
    );
    expect(billing.issueForPeriod).toHaveBeenCalledTimes(1);
    expect(billing.issueForPeriod).toHaveBeenCalledWith(
      OTHER_AGENCY,
      null,
      NOW,
    );
  });

  it('logs "unknown error" for a non-Error failure', async () => {
    const { service, prisma, tx } = make();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    prisma.agencySubscription.findMany.mockResolvedValue([due()]);
    tx.agencySubscription.findFirstOrThrow.mockRejectedValueOnce('nope');
    await service.processDue(NOW);
    expect(error).toHaveBeenCalledWith(
      'Subscription s1 could not be settled: unknown error',
    );
  });

  it('keeps the renewal when the invoice cannot be issued, and logs it', async () => {
    const { service, prisma, billing, locked } = make();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    prisma.agencySubscription.findMany.mockResolvedValue([due()]);
    locked(row({ currentPeriodEnd: addDays(NOW, -1) }));
    const boom = new Error('mail down');
    boom.name = 'InvoiceError';
    billing.issueForPeriod.mockRejectedValue(boom);
    const out = await service.processDue(NOW);
    expect(out).toEqual({ expired: 0, renewed: 1, ended: 0 });
    expect(error).toHaveBeenCalledWith(
      `Agency ${AGENCY} was renewed but its invoice could not be issued: InvoiceError`,
    );
  });

  it('logs "unknown error" when the invoice failure is not an Error', async () => {
    const { service, prisma, billing, locked } = make();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    prisma.agencySubscription.findMany.mockResolvedValue([due()]);
    locked(row({ currentPeriodEnd: addDays(NOW, -1) }));
    billing.issueForPeriod.mockRejectedValue('nope');
    await service.processDue(NOW);
    expect(error).toHaveBeenCalledWith(
      `Agency ${AGENCY} was renewed but its invoice could not be issued: unknown error`,
    );
  });

  it('invoices only the renewed agencies of a mixed batch', async () => {
    const { service, prisma, tx, billing } = make();
    prisma.agencySubscription.findMany.mockResolvedValue([
      due('s1', AGENCY),
      due('s2', OTHER_AGENCY),
    ]);
    const past = addDays(NOW, -1);
    tx.agencySubscription.findFirstOrThrow
      .mockResolvedValueOnce(row({ currentPeriodEnd: past }))
      .mockResolvedValueOnce(
        row({
          id: 's2',
          agencyId: OTHER_AGENCY,
          status: 'TRIALING',
          currentPeriodEnd: past,
        }),
      );
    const out = await service.processDue(NOW);
    expect(out).toEqual({ expired: 1, renewed: 1, ended: 0 });
    expect(billing.issueForPeriod).toHaveBeenCalledTimes(1);
    expect(billing.issueForPeriod).toHaveBeenCalledWith(AGENCY, null, NOW);
  });

  it('counts and invoices nothing when the transaction fails after its steps ran', async () => {
    const { service, prisma, tx, billing, locked } = make();
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    prisma.agencySubscription.findMany.mockResolvedValue([due()]);
    locked(row({ currentPeriodEnd: addDays(NOW, -1) }));
    prisma.$transaction.mockImplementationOnce(async (arg: unknown) => {
      await (arg as (t: typeof tx) => Promise<unknown>)(tx);
      throw new Error('commit failed');
    });
    const out = await service.processDue(NOW);
    expect(out).toEqual({ expired: 0, renewed: 0, ended: 0 });
    expect(billing.issueForPeriod).not.toHaveBeenCalled();
  });
});
