import { ForbiddenException } from '@nestjs/common';
import { PLATFORM_AGENCY_ID, SUBSCRIPTION_STATUSES } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EXPIRY_WINDOW_DAYS, PlatformDashboardService } from './platform-dashboard.service.js';

const operator = { role: 'BOSS' as const, agencyId: PLATFORM_AGENCY_ID, platformAdmin: true };
const NOW = new Date('2026-11-13T06:00:00Z');
const DAY = 86_400_000;

function setup() {
  const prisma = {
    agency: { groupBy: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
    agencyRegistration: { count: vi.fn().mockResolvedValue(0) },
    agencySubscription: { groupBy: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]) },
    subscriptionPlan: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return { service: new PlatformDashboardService(prisma as unknown as PrismaService), prisma };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('access', () => {
  it.each([
    ['an Owner of another agency', { ...operator, agencyId: '00000000-0000-4000-8000-0000000000aa' }],
    ['the platform Owner without the admin flag', { ...operator, platformAdmin: false }],
    ['a Manager', { ...operator, role: 'MANAGER' as const }],
  ])('is 403 for %s, before any query', async (_n, caller) => {
    const { service, prisma } = setup();
    await expect(service.get(caller)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.agency.groupBy).not.toHaveBeenCalled();
  });
});

describe('get', () => {
  it('leaves the platform own agency out of every count', async () => {
    const { service, prisma } = setup();
    await service.get(operator);
    expect(prisma.agency.groupBy.mock.calls[0][0].where).toEqual({ id: { not: PLATFORM_AGENCY_ID } });
    expect(prisma.agency.count.mock.calls[0][0].where.id).toEqual({ not: PLATFORM_AGENCY_ID });
    expect(prisma.agency.count.mock.calls[0][0].where.createdAt.gte).toEqual(new Date(NOW.getTime() - 30 * DAY));
    for (const call of prisma.agencySubscription.groupBy.mock.calls) {
      expect(call[0].where.agencyId).toEqual({ not: PLATFORM_AGENCY_ID });
    }
    expect(prisma.agencyRegistration.count.mock.calls[0][0].where).toEqual({ status: 'PENDING_APPROVAL' });
  });

  it('answers empty figures with no revenue and no average when nothing is subscribed', async () => {
    const { service } = setup();
    const out = await service.get(operator);
    expect(out.agencies).toEqual({ total: 0, active: 0, suspended: 0, newLast30Days: 0, waitingApproval: 0 });
    expect(out.health.byStatus.map((s) => s.status)).toEqual([...SUBSCRIPTION_STATUSES]);
    expect(out.revenue).toMatchObject({ mrrPaise: 0, arrPaise: 0, payingAgencies: 0, arpaPaise: null, trialPipelinePaise: 0, collectedPaise: null });
    expect(out.expiry).toMatchObject({ windowDays: EXPIRY_WINDOW_DAYS, total: 0, items: [] });
    expect(out.asOf).toBe(NOW.toISOString());
  });

  it('counts active and suspended agencies, and subscriptions per status, with agencies that have no subscription', async () => {
    const { service, prisma } = setup();
    prisma.agency.groupBy.mockResolvedValue([{ status: 'ACTIVE', _count: { _all: 5 } }, { status: 'SUSPENDED', _count: { _all: 1 } }]);
    prisma.agencySubscription.groupBy
      .mockResolvedValueOnce([{ status: 'ACTIVE', _count: { _all: 3 } }, { status: 'TRIALING', _count: { _all: 1 } }])
      .mockResolvedValueOnce([]);
    const out = await service.get(operator);
    expect(out.agencies).toMatchObject({ total: 6, active: 5, suspended: 1 });
    expect(out.health.byStatus.find((s) => s.status === 'ACTIVE')?.count).toBe(3);
    expect(out.health.withoutSubscription).toBe(2);
  });

  it('never reports a negative count of agencies without a subscription', async () => {
    const { service, prisma } = setup();
    prisma.agencySubscription.groupBy.mockResolvedValueOnce([{ status: 'ACTIVE', _count: { _all: 3 } }]).mockResolvedValueOnce([]);
    expect((await service.get(operator)).health.withoutSubscription).toBe(0);
  });

  it('counts revenue only from paying subscriptions (a yearly price spread over 12 months) and the trial pipeline from the plan list price', async () => {
    const { service, prisma } = setup();
    prisma.subscriptionPlan.findMany.mockResolvedValue([
      { id: 'p1', code: 'BASIC', name: 'Basic', monthlyPaise: 100_000 },
      { id: 'p2', code: 'PRO', name: 'Pro', monthlyPaise: 300_000 },
    ]);
    prisma.agencySubscription.groupBy.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { planId: 'p1', interval: 'MONTHLY', status: 'ACTIVE', _count: { _all: 2 }, _sum: { pricePaise: 200_000 } },
      { planId: 'p2', interval: 'YEARLY', status: 'ACTIVE', _count: { _all: 1 }, _sum: { pricePaise: 3_600_000 } },
      { planId: 'p2', interval: 'MONTHLY', status: 'TRIALING', _count: { _all: 2 }, _sum: { pricePaise: null } },
      { planId: 'gone', interval: 'MONTHLY', status: 'ACTIVE', _count: { _all: 9 }, _sum: { pricePaise: 999 } },
    ]);
    const out = await service.get(operator);
    expect(out.revenue).toMatchObject({ mrrPaise: 500_000, arrPaise: 6_000_000, payingAgencies: 3, arpaPaise: 166_667, trialPipelinePaise: 600_000 });
    expect(out.revenue.byPlan).toEqual([
      { code: 'BASIC', name: 'Basic', trialing: 0, active: 2, mrrPaise: 200_000 },
      { code: 'PRO', name: 'Pro', trialing: 2, active: 1, mrrPaise: 300_000 },
    ]);
  });

  it('lists running subscriptions that end within the window, soonest first and capped at 20, with the expired count', async () => {
    const { service, prisma } = setup();
    const end = new Date(NOW.getTime() + 3 * DAY);
    prisma.agencySubscription.count.mockResolvedValue(4);
    prisma.agencySubscription.findMany.mockResolvedValue([
      { agencyId: 'a1', status: 'ACTIVE', interval: 'MONTHLY', pricePaise: 100_000, currentPeriodEnd: end, cancelAtPeriodEnd: true, plan: { name: 'Basic' }, agency: { code: 7, name: 'Acme' } },
    ]);
    const out = await service.get(operator);
    const q = prisma.agencySubscription.findMany.mock.calls[0][0];
    expect(q.take).toBe(20);
    expect(q.where).toMatchObject({ status: { in: ['TRIALING', 'ACTIVE'] }, currentPeriodEnd: { gte: NOW, lte: new Date(NOW.getTime() + EXPIRY_WINDOW_DAYS * DAY) } });
    expect(out.expiry.items[0]).toMatchObject({ agencyId: 'a1', agencyName: 'Acme', planName: 'Basic', currentPeriodEnd: end.toISOString(), cancelAtPeriodEnd: true });
    expect(out.expiry.items[0].agencyCode).toMatch(/^AGY-/);
    expect(out.expiry.total).toBe(4);
    expect(out.expiry.expired).toBe(4);
  });
});
