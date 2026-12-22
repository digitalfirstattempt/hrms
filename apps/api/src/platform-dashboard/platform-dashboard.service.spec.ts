import { ForbiddenException } from '@nestjs/common';
import { PLATFORM_AGENCY_ID, SUBSCRIPTION_STATUSES } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PlatformSubscriptionsService } from '../subscriptions/platform-subscriptions.service.js';
import {
  EXPIRY_WINDOW_DAYS,
  PlatformDashboardService,
} from './platform-dashboard.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-06T10:00:00.000Z');
const operator = {
  id: 'u1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};

const plans = [
  { id: 'p1', code: 'STARTER', name: 'Starter', monthlyPaise: 49_900 },
  { id: 'p2', code: 'PRO', name: 'Pro', monthlyPaise: 99_900 },
];

describe('PlatformDashboardService', () => {
  type Fn = ReturnType<typeof vi.fn>;
  let prisma: {
    agency: { count: Fn };
    agencyRegistration: { count: Fn };
    agencySubscription: Record<'groupBy' | 'count' | 'findMany', Fn>;
    subscriptionPlan: { findMany: Fn };
  };
  let subscriptions: { accessCounts: Fn };
  let service: PlatformDashboardService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    prisma = {
      agency: { count: vi.fn().mockResolvedValue(0) },
      agencyRegistration: { count: vi.fn().mockResolvedValue(0) },
      agencySubscription: {
        groupBy: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
      },
      subscriptionPlan: { findMany: vi.fn().mockResolvedValue(plans) },
    };
    subscriptions = {
      accessCounts: vi
        .fn()
        .mockResolvedValue({ FULL: 0, GRACE: 0, RESTRICTED: 0, SUSPENDED: 0 }),
    };
    service = new PlatformDashboardService(
      prisma as unknown as PrismaService,
      subscriptions as unknown as PlatformSubscriptionsService,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** `agency.count` is called for all customers and for the new ones, told apart by `where`. */
  const agencies = (total: number, recent = 0) =>
    prisma.agency.count.mockImplementation(
      (args: { where: { createdAt?: unknown } }) =>
        Promise.resolve(args.where.createdAt ? recent : total),
    );
  /** `agencySubscription.groupBy` is called twice: by status, then by plan, interval and status. */
  const groups = (byStatus: object[], byPlan: object[]) =>
    prisma.agencySubscription.groupBy.mockImplementation(
      (args: { by: string[] }) =>
        Promise.resolve(args.by.length === 1 ? byStatus : byPlan),
    );
  /** `agencySubscription.count` is called for trials, cancelling, ending and expired, told apart by `where`. */
  const counts = (by: {
    trials?: number;
    cancelling?: number;
    ending?: number;
    expired?: number;
  }) =>
    prisma.agencySubscription.count.mockImplementation(
      (args: { where: { status?: unknown; cancelAtPeriodEnd?: boolean } }) => {
        const { status, cancelAtPeriodEnd } = args.where;
        if (cancelAtPeriodEnd) return Promise.resolve(by.cancelling ?? 0);
        if (status === 'EXPIRED') return Promise.resolve(by.expired ?? 0);
        if (status === 'TRIALING') return Promise.resolve(by.trials ?? 0);
        return Promise.resolve(by.ending ?? 0);
      },
    );

  it.each([
    ['a non-platform Owner', { ...operator, agencyId: 'other-agency' }],
    [
      'a platform Owner without the flag',
      { ...operator, platformAdmin: false },
    ],
    ['a platform Manager', { ...operator, role: 'MANAGER' as const }],
  ])('is 403 for %s, before any query', async (_n, caller) => {
    await expect(service.get(caller)).rejects.toThrow(
      new ForbiddenException(
        'Only the Owner of the platform agency sees the platform dashboard.',
      ),
    );
    expect(subscriptions.accessCounts).not.toHaveBeenCalled();
    expect(prisma.agency.count).not.toHaveBeenCalled();
    expect(prisma.agencySubscription.groupBy).not.toHaveBeenCalled();
    expect(prisma.subscriptionPlan.findMany).not.toHaveBeenCalled();
  });

  it('leaves the platform agency out of every customer count', async () => {
    await service.get(operator);
    const customers = { agencyId: { not: PLATFORM_AGENCY_ID } };
    expect(prisma.agency.count).toHaveBeenCalledTimes(2);
    for (const [args] of prisma.agency.count.mock.calls) {
      expect(args.where.id).toEqual({ not: PLATFORM_AGENCY_ID });
    }
    for (const [args] of [
      ...prisma.agencySubscription.groupBy.mock.calls,
      ...prisma.agencySubscription.count.mock.calls,
      ...prisma.agencySubscription.findMany.mock.calls,
    ]) {
      expect(args.where).toMatchObject(customers);
    }
  });

  it('counts agencies by the access state of the Subscription page, not by their own status (T-2508)', async () => {
    agencies(6);
    subscriptions.accessCounts.mockResolvedValue({
      FULL: 2,
      GRACE: 1,
      RESTRICTED: 2,
      SUSPENDED: 1,
    });
    prisma.agencyRegistration.count.mockResolvedValue(4);
    const res = await service.get(operator);
    expect(res.agencies).toEqual({
      total: 6,
      fullAccess: 2,
      grace: 1,
      readOnly: 2,
      suspended: 1,
      newLast30Days: 0,
      waitingApproval: 4,
    });
    expect(subscriptions.accessCounts).toHaveBeenCalledWith(operator, NOW);
  });

  it('counts registrations waiting for approval', async () => {
    await service.get(operator);
    expect(prisma.agencyRegistration.count).toHaveBeenCalledWith({
      where: { status: 'PENDING_APPROVAL' },
    });
  });

  it('counts new agencies from exactly 30 days before now', async () => {
    agencies(9, 5);
    const res = await service.get(operator);
    expect(res.agencies.newLast30Days).toBe(5);
    expect(prisma.agency.count).toHaveBeenCalledWith({
      where: {
        id: { not: PLATFORM_AGENCY_ID },
        createdAt: { gte: new Date(NOW.getTime() - 30 * DAY_MS) },
      },
    });
  });

  it('reports now as asOf', async () => {
    expect((await service.get(operator)).asOf).toBe(NOW.toISOString());
  });

  it('lists every subscription status, 0 when absent, and clamps the agencies without one at 0', async () => {
    agencies(5);
    groups([{ status: 'ACTIVE', _count: { _all: 2 } }], []);
    const res = await service.get(operator);
    expect(res.health.byStatus.map((s) => s.status)).toEqual([
      ...SUBSCRIPTION_STATUSES,
    ]);
    expect(res.health.byStatus.find((s) => s.status === 'ACTIVE')?.count).toBe(
      2,
    );
    expect(
      res.health.byStatus
        .filter((s) => s.status !== 'ACTIVE')
        .map((s) => s.count),
    ).toEqual([0, 0, 0]);
    expect(res.health.withoutSubscription).toBe(3);

    // More subscriptions than agencies never goes below zero.
    agencies(2);
    groups([{ status: 'ACTIVE', _count: { _all: 5 } }], []);
    expect((await service.get(operator)).health.withoutSubscription).toBe(0);
  });

  it('counts trials ending within 7 days and ACTIVE subscriptions that cancel at period end', async () => {
    counts({ trials: 3, cancelling: 2 });
    const res = await service.get(operator);
    expect(res.health).toMatchObject({ trialsEndingSoon: 3, cancelling: 2 });
    expect(prisma.agencySubscription.count).toHaveBeenCalledWith({
      where: {
        agencyId: { not: PLATFORM_AGENCY_ID },
        status: 'TRIALING',
        currentPeriodEnd: {
          gte: NOW,
          lte: new Date(NOW.getTime() + 7 * DAY_MS),
        },
      },
    });
    expect(prisma.agencySubscription.count).toHaveBeenCalledWith({
      where: {
        agencyId: { not: PLATFORM_AGENCY_ID },
        status: 'ACTIVE',
        cancelAtPeriodEnd: true,
      },
    });
  });

  describe('revenue', () => {
    it('adds a trial at the plan monthly price, not the subscription price, and no MRR', async () => {
      groups(
        [],
        [
          {
            planId: 'p1',
            interval: 'MONTHLY',
            status: 'TRIALING',
            _count: { _all: 4 },
            _sum: { pricePaise: 999_900 },
          },
        ],
      );
      const { revenue } = await service.get(operator);
      expect(revenue).toMatchObject({
        mrrPaise: 0,
        arrPaise: 0,
        payingAgencies: 0,
        arpaPaise: null,
        trialPipelinePaise: 4 * 49_900,
        collectedPaise: null,
      });
      expect(revenue.byPlan[0]).toEqual({
        code: 'STARTER',
        name: 'Starter',
        trialing: 4,
        active: 0,
        mrrPaise: 0,
      });
    });

    it('spreads a yearly price over 12 months and counts every paying agency', async () => {
      groups(
        [],
        [
          {
            planId: 'p2',
            interval: 'YEARLY',
            status: 'ACTIVE',
            _count: { _all: 2 },
            _sum: { pricePaise: 1_200_000 },
          },
          {
            planId: 'p1',
            interval: 'MONTHLY',
            status: 'ACTIVE',
            _count: { _all: 3 },
            _sum: { pricePaise: 149_700 },
          },
        ],
      );
      const { revenue } = await service.get(operator);
      expect(revenue.mrrPaise).toBe(100_000 + 149_700);
      expect(revenue.arrPaise).toBe((100_000 + 149_700) * 12);
      expect(revenue.payingAgencies).toBe(5);
      expect(revenue.byPlan.map((p) => [p.code, p.active, p.mrrPaise])).toEqual(
        [
          ['STARTER', 3, 149_700],
          ['PRO', 2, 100_000],
        ],
      );
      expect(revenue.arpaPaise).toBe(Math.round(249_700 / 5));
    });

    it('rounds the average per paying agency half up', async () => {
      groups(
        [],
        [
          {
            planId: 'p2',
            interval: 'YEARLY',
            status: 'ACTIVE',
            _count: { _all: 2 },
            _sum: { pricePaise: 1_200_012 },
          },
        ],
      );
      const { revenue } = await service.get(operator);
      expect(revenue.mrrPaise).toBe(100_001);
      expect(revenue.arpaPaise).toBe(50_001);
    });

    it('reads a missing summed price as zero', async () => {
      groups(
        [],
        [
          {
            planId: 'p1',
            interval: 'MONTHLY',
            status: 'ACTIVE',
            _count: { _all: 1 },
            _sum: { pricePaise: null },
          },
        ],
      );
      const { revenue } = await service.get(operator);
      expect(revenue).toMatchObject({
        mrrPaise: 0,
        payingAgencies: 1,
        arpaPaise: 0,
      });
    });

    it('skips a group whose plan is not in the plan list', async () => {
      groups(
        [],
        [
          {
            planId: 'gone',
            interval: 'MONTHLY',
            status: 'ACTIVE',
            _count: { _all: 9 },
            _sum: { pricePaise: 900_000 },
          },
          {
            planId: 'gone',
            interval: 'MONTHLY',
            status: 'TRIALING',
            _count: { _all: 2 },
            _sum: { pricePaise: 100_000 },
          },
        ],
      );
      const { revenue } = await service.get(operator);
      expect(revenue).toMatchObject({
        mrrPaise: 0,
        payingAgencies: 0,
        trialPipelinePaise: 0,
        arpaPaise: null,
      });
      expect(
        revenue.byPlan.every((p) => p.active === 0 && p.trialing === 0),
      ).toBe(true);
    });

    it('groups only running subscriptions', async () => {
      await service.get(operator);
      expect(
        prisma.agencySubscription.groupBy.mock.calls.find(
          ([a]) => a.by.length === 3,
        )?.[0],
      ).toEqual({
        by: ['planId', 'interval', 'status'],
        where: {
          agencyId: { not: PLATFORM_AGENCY_ID },
          status: { in: ['TRIALING', 'ACTIVE'] },
        },
        _count: { _all: true },
        _sum: { pricePaise: true },
      });
      expect(prisma.subscriptionPlan.findMany).toHaveBeenCalledWith({
        orderBy: { sortOrder: 'asc' },
        select: { id: true, code: true, name: true, monthlyPaise: true },
      });
    });
  });

  describe('expiry', () => {
    it('lists the running subscriptions that end within 14 days, soonest first, at most 20', async () => {
      counts({ ending: 25, expired: 4 });
      prisma.agencySubscription.findMany.mockResolvedValue([
        {
          agencyId: 'a1',
          status: 'TRIALING',
          interval: 'MONTHLY',
          pricePaise: 49_900,
          currentPeriodEnd: new Date('2026-12-08T00:00:00.000Z'),
          cancelAtPeriodEnd: false,
          plan: { name: 'Starter' },
          agency: { code: 7, name: 'Acme Staffing' },
        },
        {
          agencyId: 'a2',
          status: 'ACTIVE',
          interval: 'YEARLY',
          pricePaise: 1_200_000,
          currentPeriodEnd: new Date('2026-12-09T00:00:00.000Z'),
          cancelAtPeriodEnd: true,
          plan: { name: 'Pro' },
          agency: { code: 1234, name: 'Beta Hires' },
        },
      ]);
      const { expiry } = await service.get(operator);
      const ending = {
        agencyId: { not: PLATFORM_AGENCY_ID },
        status: { in: ['TRIALING', 'ACTIVE'] },
        currentPeriodEnd: {
          gte: NOW,
          lte: new Date(NOW.getTime() + EXPIRY_WINDOW_DAYS * DAY_MS),
        },
      };
      expect(EXPIRY_WINDOW_DAYS).toBe(14);
      expect(prisma.agencySubscription.findMany).toHaveBeenCalledWith({
        where: ending,
        orderBy: [{ currentPeriodEnd: 'asc' }, { id: 'asc' }],
        take: 20,
        select: expect.any(Object),
      });
      expect(prisma.agencySubscription.count).toHaveBeenCalledWith({
        where: ending,
      });
      expect(expiry).toEqual({
        windowDays: 14,
        total: 25,
        expired: 4,
        items: [
          {
            agencyId: 'a1',
            agencyCode: 'AGY-0007',
            agencyName: 'Acme Staffing',
            planName: 'Starter',
            status: 'TRIALING',
            interval: 'MONTHLY',
            pricePaise: 49_900,
            currentPeriodEnd: '2026-12-08T00:00:00.000Z',
            cancelAtPeriodEnd: false,
          },
          {
            agencyId: 'a2',
            agencyCode: 'AGY-1234',
            agencyName: 'Beta Hires',
            planName: 'Pro',
            status: 'ACTIVE',
            interval: 'YEARLY',
            pricePaise: 1_200_000,
            currentPeriodEnd: '2026-12-09T00:00:00.000Z',
            cancelAtPeriodEnd: true,
          },
        ],
      });
    });

    it('counts expired subscriptions of customers only', async () => {
      counts({ expired: 6 });
      const { expiry } = await service.get(operator);
      expect(expiry.expired).toBe(6);
      expect(prisma.agencySubscription.count).toHaveBeenCalledWith({
        where: { agencyId: { not: PLATFORM_AGENCY_ID }, status: 'EXPIRED' },
      });
    });
  });
});
