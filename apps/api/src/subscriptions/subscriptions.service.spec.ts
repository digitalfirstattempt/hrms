import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import type { PlatformBillingService } from '../platform-billing/platform-billing.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SubscriptionsService } from './subscriptions.service.js';

const CALLER = {
  id: 'u-1',
  role: 'BOSS' as const,
  agencyId: '00000000-0000-4000-8000-0000000000aa',
};
const NOW = new Date('2026-11-13T06:00:00Z');
const START = new Date('2026-11-01T00:00:00Z');
const END = new Date('2026-12-01T00:00:00Z');

const BASIC = {
  id: 'p-basic',
  code: 'BASIC',
  name: 'Basic',
  description: null,
  monthlyPaise: 100_000,
  yearlyPaise: 1_000_000,
  sortOrder: 1,
};
const PRO = {
  ...BASIC,
  id: 'p-pro',
  code: 'PRO',
  name: 'Pro',
  monthlyPaise: 300_000,
  yearlyPaise: 3_000_000,
  sortOrder: 2,
};

function sub(over: Record<string, unknown> = {}) {
  return {
    id: 'sub-1',
    agencyId: CALLER.agencyId,
    interval: 'MONTHLY',
    status: 'ACTIVE',
    pricePaise: 100_000,
    trialEndsAt: null,
    currentPeriodStart: START,
    currentPeriodEnd: END,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    pendingInterval: null,
    plan: BASIC,
    pendingPlan: null,
    ...over,
  };
}

function setup(row: Record<string, unknown> = sub()) {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn(),
    agencySubscription: {
      count: vi.fn().mockResolvedValue(1),
      createMany: vi.fn(),
      findFirstOrThrow: vi.fn().mockResolvedValue(row),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue(row),
    },
    subscriptionPlan: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    subscriptionChange: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  };
  db.$transaction.mockImplementation(
    async (arg: ((tx: typeof db) => unknown) | Promise<unknown>[]) =>
      typeof arg === 'function' ? arg(db) : Promise.all(arg),
  );
  const billing = {
    creditUnusedIn: vi.fn().mockResolvedValue(0),
    issueForPeriod: vi.fn().mockResolvedValue({ created: true }),
  };
  const service = new SubscriptionsService(
    db as unknown as PrismaService,
    billing as unknown as PlatformBillingService,
  );
  return { db, billing, service };
}

type Ctx = ReturnType<typeof setup>;

function lastLog(db: Ctx['db']) {
  return (
    db.subscriptionChange.create.mock.calls.at(-1)![0] as {
      data: { action: string; changedById: string | null };
    }
  ).data;
}

function updateData(db: Ctx['db']) {
  return (
    db.agencySubscription.update.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    }
  ).data;
}

describe('SubscriptionsService.plans and current', () => {
  it('lists only active plans in sort order', async () => {
    const { db, service } = setup();
    db.subscriptionPlan.findMany.mockResolvedValue([BASIC, PRO]);
    const out = await service.plans();
    expect(out.items.map((p) => p.code)).toEqual(['BASIC', 'PRO']);
    expect(db.subscriptionPlan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { active: true } }),
    );
  });

  it('shows the renewal price of an active, non-cancelling plan and its pending change', async () => {
    const { service } = setup(
      sub({ pendingPlan: PRO, pendingInterval: 'YEARLY' }),
    );
    const out = await service.current(CALLER);
    expect(out.nextRenewalPaise).toBe(3_000_000);
    expect(out.pendingChange).toMatchObject({ interval: 'YEARLY' });
    expect(out.pendingChange?.plan.code).toBe('PRO');
  });

  it('shows no renewal price for a cancelling or trialing subscription', async () => {
    const a = await setup(sub({ cancelAtPeriodEnd: true })).service.current(
      CALLER,
    );
    expect(a.nextRenewalPaise).toBeNull();
    const b = await setup(
      sub({ status: 'TRIALING', trialEndsAt: END }),
    ).service.current(CALLER);
    expect(b.nextRenewalPaise).toBeNull();
    expect(b.trialEndsAt).toBe(END.toISOString());
    expect(b.pendingChange).toBeNull();
  });
});

describe('SubscriptionsService.startTrial', () => {
  it('does nothing when the agency already has a subscription', async () => {
    const { db, service } = setup();
    await service.startTrial(CALLER.agencyId, NOW);
    expect(db.subscriptionPlan.findUnique).not.toHaveBeenCalled();
  });

  it('is a server error when the trial plan is missing', async () => {
    const { db, service } = setup();
    db.agencySubscription.count.mockResolvedValue(0);
    db.subscriptionPlan.findUnique.mockResolvedValue(null);
    await expect(service.startTrial(CALLER.agencyId, NOW)).rejects.toThrow(
      InternalServerErrorException,
    );
  });

  it('creates a trial ending after the trial days and logs it with the actor', async () => {
    const { db, service } = setup();
    db.agencySubscription.count.mockResolvedValue(0);
    db.subscriptionPlan.findUnique.mockResolvedValue(BASIC);
    db.agencySubscription.createMany.mockResolvedValue({ count: 1 });
    await service.startTrial(CALLER.agencyId, NOW, 'u-1');
    const data = (
      db.agencySubscription.createMany.mock.calls[0]![0] as {
        data: { status: string; pricePaise: number; trialEndsAt: Date }[];
      }
    ).data[0]!;
    expect(data.status).toBe('TRIALING');
    expect(data.pricePaise).toBe(0);
    expect(data.trialEndsAt.getTime()).toBeGreaterThan(NOW.getTime());
    expect(lastLog(db)).toMatchObject({
      action: 'TRIAL_STARTED',
      changedById: 'u-1',
    });
  });

  it('writes no log row when a parallel request already created the trial', async () => {
    const { db, service } = setup();
    db.agencySubscription.count.mockResolvedValue(0);
    db.subscriptionPlan.findUnique.mockResolvedValue(BASIC);
    db.agencySubscription.createMany.mockResolvedValue({ count: 0 });
    await service.startTrial(CALLER.agencyId, NOW);
    expect(db.subscriptionChange.create).not.toHaveBeenCalled();
  });
});

describe('SubscriptionsService.subscribe', () => {
  const dto = { planCode: 'PRO', interval: 'YEARLY' } as never;

  it('refuses when the agency already has an active subscription', async () => {
    const { service } = setup();
    await expect(service.subscribe(CALLER, dto, NOW)).rejects.toThrow(
      /Use Change plan/,
    );
  });

  it('refuses a plan that is not available', async () => {
    const { db, service } = setup(sub({ status: 'EXPIRED' }));
    db.subscriptionPlan.findFirst.mockResolvedValue(null);
    await expect(service.subscribe(CALLER, dto, NOW)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('starts a paid period at the interval price and clears any cancellation or pending change', async () => {
    const { db, service } = setup(sub({ status: 'CANCELLED' }));
    db.subscriptionPlan.findFirst.mockResolvedValue(PRO);
    db.agencySubscription.update.mockResolvedValue(sub({ plan: PRO }));
    await service.subscribe(CALLER, dto, NOW);
    const data = updateData(db);
    expect(data).toMatchObject({
      status: 'ACTIVE',
      pricePaise: 3_000_000,
      cancelAtPeriodEnd: false,
      cancelledAt: null,
      pendingPlanId: null,
      currentPeriodStart: NOW,
    });
    expect((data.currentPeriodEnd as Date).toISOString()).toBe(
      '2027-11-13T06:00:00.000Z',
    );
    expect(lastLog(db).action).toBe('SUBSCRIBED');
  });
});

describe('SubscriptionsService.change', () => {
  it('needs an active subscription', async () => {
    const { service } = setup(sub({ status: 'TRIALING' }));
    await expect(
      service.change(
        CALLER,
        { planCode: 'PRO', interval: 'MONTHLY' } as never,
        NOW,
      ),
    ).rejects.toThrow(/Subscribe to a plan first/);
  });

  it('refuses a move to the plan and interval already held', async () => {
    const { db, service } = setup();
    db.subscriptionPlan.findFirst.mockResolvedValue(BASIC);
    await expect(
      service.change(
        CALLER,
        { planCode: 'BASIC', interval: 'MONTHLY' } as never,
        NOW,
      ),
    ).rejects.toThrow(/already on this plan/);
  });

  it('withdraws a pending change when asked for the current plan', async () => {
    const { db, service } = setup(
      sub({ pendingPlan: PRO, pendingInterval: 'MONTHLY' }),
    );
    db.subscriptionPlan.findFirst.mockResolvedValue(BASIC);
    await service.change(
      CALLER,
      { planCode: 'BASIC', interval: 'MONTHLY' } as never,
      NOW,
    );
    expect(lastLog(db).action).toBe('CHANGE_UNSCHEDULED');
  });

  it('upgrades at once: credits the unused days then starts a new period at the new price', async () => {
    const { db, billing, service } = setup();
    db.subscriptionPlan.findFirst.mockResolvedValue(PRO);
    await service.change(
      CALLER,
      { planCode: 'PRO', interval: 'MONTHLY' } as never,
      NOW,
    );
    expect(billing.creditUnusedIn).toHaveBeenCalledWith(
      expect.anything(),
      {
        id: 'sub-1',
        agencyId: CALLER.agencyId,
        periodStart: START,
        periodEnd: END,
      },
      'u-1',
      NOW,
    );
    expect(updateData(db)).toMatchObject({
      planId: 'p-pro',
      pricePaise: 300_000,
      currentPeriodStart: NOW,
    });
    expect(lastLog(db).action).toBe('UPGRADED');
  });

  it('schedules a downgrade for the renewal and does not credit or reprice', async () => {
    const { db, billing, service } = setup(
      sub({ plan: PRO, pricePaise: 300_000 }),
    );
    db.subscriptionPlan.findFirst.mockResolvedValue(BASIC);
    await service.change(
      CALLER,
      { planCode: 'BASIC', interval: 'MONTHLY' } as never,
      NOW,
    );
    expect(billing.creditUnusedIn).not.toHaveBeenCalled();
    expect(updateData(db)).toEqual({
      pendingPlanId: 'p-basic',
      pendingInterval: 'MONTHLY',
    });
    expect(lastLog(db).action).toBe('DOWNGRADE_SCHEDULED');
  });

  it('refuses to schedule the same downgrade twice', async () => {
    const { db, service } = setup(
      sub({ plan: PRO, pendingPlan: BASIC, pendingInterval: 'MONTHLY' }),
    );
    db.subscriptionPlan.findFirst.mockResolvedValue(BASIC);
    await expect(
      service.change(
        CALLER,
        { planCode: 'BASIC', interval: 'MONTHLY' } as never,
        NOW,
      ),
    ).rejects.toThrow(/already scheduled/);
  });

  it('treats a different interval on the same plan as a change at renewal', async () => {
    const { db, service } = setup();
    db.subscriptionPlan.findFirst.mockResolvedValue(BASIC);
    await service.change(
      CALLER,
      { planCode: 'BASIC', interval: 'YEARLY' } as never,
      NOW,
    );
    expect(lastLog(db).action).toBe('DOWNGRADE_SCHEDULED');
  });
});

describe('SubscriptionsService.cancel, resume and renew', () => {
  it('ends a trial at once with the cancel time as its end', async () => {
    const { db, service } = setup(sub({ status: 'TRIALING' }));
    await service.cancel(CALLER, NOW);
    expect(updateData(db)).toMatchObject({
      status: 'CANCELLED',
      currentPeriodEnd: NOW,
    });
  });

  it('keeps the period end when the trial period starts after now', async () => {
    const { db, service } = setup(
      sub({
        status: 'TRIALING',
        currentPeriodStart: new Date('2026-11-20T00:00:00Z'),
      }),
    );
    await service.cancel(CALLER, NOW);
    expect(updateData(db)).toMatchObject({ currentPeriodEnd: END });
  });

  it.each([
    [sub({ status: 'EXPIRED' }), /no subscription to cancel/],
    [sub({ cancelAtPeriodEnd: true }), /already set to end/],
  ])('refuses a cancel that makes no sense', async (row, text) => {
    const { service } = setup(row);
    await expect(service.cancel(CALLER, NOW)).rejects.toThrow(text);
  });

  it('schedules a paid cancel for the period end and can be withdrawn', async () => {
    const a = setup();
    await a.service.cancel(CALLER, NOW);
    expect(lastLog(a.db).action).toBe('CANCEL_SCHEDULED');
    const b = setup(sub({ cancelAtPeriodEnd: true, cancelledAt: NOW }));
    await b.service.resume(CALLER, NOW);
    expect(lastLog(b.db).action).toBe('RESUMED');
  });

  it('refuses to resume when nothing is cancelled', async () => {
    const { service } = setup();
    await expect(service.resume(CALLER, NOW)).rejects.toThrow(
      /no cancellation/,
    );
    const b = setup(sub({ status: 'EXPIRED', cancelAtPeriodEnd: true }));
    await expect(b.service.resume(CALLER, NOW)).rejects.toThrow(
      ConflictException,
    );
  });

  it('refuses a renew that is not active, cancelling or too early', async () => {
    await expect(
      setup(sub({ status: 'EXPIRED' })).service.renew(CALLER, NOW),
    ).rejects.toThrow(/no active subscription/);
    await expect(
      setup(sub({ cancelAtPeriodEnd: true })).service.renew(CALLER, NOW),
    ).rejects.toThrow(/Withdraw the cancellation/);
    await expect(
      setup(
        sub({ currentPeriodEnd: new Date('2027-01-15T00:00:00Z') }),
      ).service.renew(CALLER, NOW),
    ).rejects.toThrow(/last \d+ days/);
  });

  it('renews in the last days: next period starts at the old end, on the pending plan', async () => {
    const { db, service } = setup(
      sub({
        currentPeriodEnd: new Date('2026-11-15T00:00:00Z'),
        pendingPlan: PRO,
        pendingInterval: 'YEARLY',
      }),
    );
    await service.renew(CALLER, NOW);
    const data = updateData(db);
    expect(data).toMatchObject({
      planId: 'p-pro',
      interval: 'YEARLY',
      pricePaise: 3_000_000,
      pendingPlanId: null,
    });
    expect((data.currentPeriodStart as Date).toISOString()).toBe(
      '2026-11-15T00:00:00.000Z',
    );
    expect((data.currentPeriodEnd as Date).toISOString()).toBe(
      '2027-11-15T00:00:00.000Z',
    );
    expect(lastLog(db)).toMatchObject({
      action: 'RENEWED',
      changedById: 'u-1',
    });
  });
});

describe('SubscriptionsService.changes', () => {
  it('words each change as from to to, and names the actor or none', async () => {
    const { db, service } = setup();
    db.subscriptionChange.findMany.mockResolvedValue([
      {
        id: 'c1',
        action: 'UPGRADED',
        fromValue: { plan: 'Basic', interval: 'MONTHLY' },
        toValue: { plan: 'Pro', interval: 'YEARLY' },
        createdAt: NOW,
        changedBy: { name: 'Deepa' },
      },
      {
        id: 'c2',
        action: 'TRIAL_STARTED',
        fromValue: null,
        toValue: { plan: 'Basic', interval: 'MONTHLY' },
        createdAt: NOW,
        changedBy: null,
      },
      {
        id: 'c3',
        action: 'RESUMED',
        fromValue: { plan: 'Basic', interval: 'MONTHLY' },
        toValue: { plan: 'Basic', interval: 'MONTHLY' },
        createdAt: NOW,
        changedBy: null,
      },
      {
        id: 'c4',
        action: 'CANCELLED',
        fromValue: ['x'],
        toValue: { interval: 'MONTHLY' },
        createdAt: NOW,
        changedBy: null,
      },
      {
        id: 'c5',
        action: 'CANCELLED',
        fromValue: null,
        toValue: { plan: 'Basic', interval: 'WEEKLY' },
        createdAt: NOW,
        changedBy: null,
      },
    ]);
    db.subscriptionChange.count.mockResolvedValue(5);
    const page = await service.changes(CALLER, { page: 1, pageSize: 10 });
    expect(page.items[0]).toMatchObject({
      detail: 'Basic, monthly → Pro, yearly',
      changedByName: 'Deepa',
    });
    expect(page.items[1]!.detail).toBe('Basic, monthly');
    expect(page.items[1]!.changedByName).toBeNull();
    expect(page.items[2]!.detail).toBe('Basic, monthly');
    expect(page.items[3]!.detail).toBe('');
    expect(page.items[4]!.detail).toBe('Basic');
    expect(page.total).toBe(5);
  });
});

describe('SubscriptionsService.processDue', () => {
  function due(row: Record<string, unknown>) {
    const ctx = setup(row);
    ctx.db.agencySubscription.findMany.mockResolvedValue([
      { id: 'sub-1', agencyId: CALLER.agencyId },
    ]);
    return ctx;
  }

  it('expires a trial past its end', async () => {
    const { db, service } = due(
      sub({ status: 'TRIALING', currentPeriodEnd: START }),
    );
    await expect(service.processDue(NOW)).resolves.toEqual({
      expired: 1,
      renewed: 0,
      ended: 0,
    });
    expect(lastLog(db)).toMatchObject({
      action: 'TRIAL_EXPIRED',
      changedById: null,
    });
  });

  it('ends a paid period set to cancel', async () => {
    const { db, service } = due(
      sub({ cancelAtPeriodEnd: true, currentPeriodEnd: START }),
    );
    await expect(service.processDue(NOW)).resolves.toMatchObject({ ended: 1 });
    expect(lastLog(db).action).toBe('CANCELLED');
  });

  it('renews a paid period and then invoices the renewed agency after commit', async () => {
    const { billing, service } = due(sub({ currentPeriodEnd: START }));
    await expect(service.processDue(NOW)).resolves.toMatchObject({
      renewed: 1,
    });
    expect(billing.issueForPeriod).toHaveBeenCalledWith(
      CALLER.agencyId,
      null,
      NOW,
    );
  });

  it('keeps the renewal when the invoice cannot be issued', async () => {
    const { billing, service } = due(sub({ currentPeriodEnd: START }));
    billing.issueForPeriod.mockRejectedValue(new Error('boom'));
    await expect(service.processDue(NOW)).resolves.toMatchObject({
      renewed: 1,
    });
  });

  it('skips a row someone else settled under the lock (period no longer due, or another row)', async () => {
    const a = due(sub({ currentPeriodEnd: END }));
    await expect(a.service.processDue(NOW)).resolves.toEqual({
      expired: 0,
      renewed: 0,
      ended: 0,
    });
    const b = due(sub({ id: 'other', currentPeriodEnd: START }));
    await expect(b.service.processDue(NOW)).resolves.toMatchObject({
      renewed: 0,
    });
    expect(b.db.agencySubscription.update).not.toHaveBeenCalled();
  });

  it('ignores a row that is neither trialing nor active at the lock', async () => {
    const { db, service } = due(
      sub({ status: 'CANCELLED', currentPeriodEnd: START }),
    );
    await service.processDue(NOW);
    expect(db.agencySubscription.update).not.toHaveBeenCalled();
  });

  it('logs and carries on when one subscription fails', async () => {
    const { db, service } = due(
      sub({ status: 'TRIALING', currentPeriodEnd: START }),
    );
    db.agencySubscription.update.mockRejectedValue(new TypeError('db down'));
    await expect(service.processDue(NOW)).resolves.toEqual({
      expired: 0,
      renewed: 0,
      ended: 0,
    });
  });
});
