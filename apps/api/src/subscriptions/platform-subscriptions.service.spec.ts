import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import { PlatformSubscriptionsService } from './platform-subscriptions.service.js';
import { addDays } from './subscription-rules.js';

const NOW = new Date('2026-12-06T10:00:00.000Z');
const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const OPERATOR = {
  id: 'u1',
  role: 'BOSS' as const,
  agencyId: PLATFORM_AGENCY_ID,
  platformAdmin: true,
};
const NOT_PLATFORM = 'Only the platform owner can do this.';
const NOT_OPERATORS = [
  ['an Owner of another agency', { ...OPERATOR, agencyId: AGENCY }],
  ['an Owner without the admin flag', { ...OPERATOR, platformAdmin: false }],
  ['a platform Manager', { ...OPERATOR, role: 'MANAGER' as const }],
] as const;

type Sub = {
  id: string;
  status: 'TRIALING' | 'ACTIVE' | 'CANCELLED' | 'EXPIRED';
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  graceUntil: Date | null;
  interval: 'MONTHLY' | 'YEARLY';
  plan: { name: string };
  agency: { status: 'ACTIVE' | 'SUSPENDED' };
};

function sub(over: Partial<Sub> = {}): Sub {
  return {
    id: 's1',
    status: 'ACTIVE',
    currentPeriodEnd: addDays(NOW, 10),
    cancelAtPeriodEnd: false,
    graceUntil: null,
    interval: 'MONTHLY',
    plan: { name: 'Pro' },
    agency: { status: 'ACTIVE' },
    ...over,
  };
}

function make(lengths = { graceDays: 7, restrictedDays: 23 }) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    agencySubscription: {
      findUnique: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
    },
    agency: { update: vi.fn().mockResolvedValue({}) },
    subscriptionChange: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    agencySubscription: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    $transaction: vi.fn(async (arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg)
        : (arg as (t: typeof tx) => Promise<unknown>)(tx),
    ),
  };
  const settings = { lengths: vi.fn().mockResolvedValue(lengths) };
  const service = new PlatformSubscriptionsService(
    prisma as unknown as PrismaService,
    settings as unknown as PlatformAccessSettingsService,
  );
  return { service, prisma, tx, settings };
}

const logged = (tx: ReturnType<typeof make>['tx']) =>
  tx.subscriptionChange.create.mock.calls[0][0].data;

describe('PlatformSubscriptionsService roles', () => {
  it.each(NOT_OPERATORS)(
    'refuses %s on every method with no query',
    async (_n, caller) => {
      const { service, prisma, tx } = make();
      const calls = [
        () => service.list(caller, { page: 1, pageSize: 20 }, NOW),
        () => service.suspend(caller, AGENCY, { reason: 'x' }),
        () => service.reactivate(caller, AGENCY, {}, NOW),
        () => service.extendTrial(caller, AGENCY, { days: 3 }, NOW),
        () => service.grantComp(caller, AGENCY, { days: 3, reason: 'x' }, NOW),
      ];
      for (const call of calls) {
        const failure = await call().catch((e) => e);
        expect(failure).toBeInstanceOf(ForbiddenException);
        expect(failure.message).toBe(NOT_PLATFORM);
      }
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    },
  );
});

describe('PlatformSubscriptionsService.accessCounts (T-2508, D-22508f)', () => {
  const row = (n: number, over: Record<string, unknown> = {}) => ({
    agencyId: `a${String(n).padStart(4, '0')}`,
    status: 'ACTIVE',
    currentPeriodEnd: addDays(NOW, 10),
    cancelAtPeriodEnd: false,
    graceUntil: null,
    interval: 'MONTHLY',
    plan: { name: 'Pro' },
    agency: { name: 'Deepa Agency', status: 'ACTIVE' },
    ...over,
  });
  const expired = (days: number) => ({
    status: 'EXPIRED',
    currentPeriodEnd: addDays(NOW, -days),
  });

  it('puts each agency in the state the list shows for it', async () => {
    const { service, prisma } = make();
    const rows = [
      row(1),
      row(2, expired(1)),
      row(3, expired(11)),
      row(4, expired(40)),
      row(5, { agency: { name: 'Deepa Two', status: 'SUSPENDED' } }),
    ];
    prisma.agencySubscription.findMany.mockResolvedValue(rows);
    const counts = await service.accessCounts(OPERATOR, NOW);
    expect(counts).toEqual({ FULL: 1, GRACE: 1, RESTRICTED: 1, SUSPENDED: 2 });
    const page = await service.list(OPERATOR, { page: 1, pageSize: 20 }, NOW);
    for (const [state, n] of Object.entries(counts)) {
      expect(page.items.filter((i) => i.access === state)).toHaveLength(n);
    }
  });

  it('reads on after a full batch, from the last agency, and never the platform', async () => {
    const { service, prisma } = make();
    prisma.agencySubscription.findMany
      .mockResolvedValueOnce(Array.from({ length: 500 }, (_, i) => row(i)))
      .mockResolvedValueOnce([row(500)]);
    expect((await service.accessCounts(OPERATOR, NOW)).FULL).toBe(501);
    const wheres = prisma.agencySubscription.findMany.mock.calls.map(
      ([a]) => a.where,
    );
    expect(wheres).toEqual([
      { agencyId: { not: PLATFORM_AGENCY_ID } },
      { agencyId: { not: PLATFORM_AGENCY_ID, gt: 'a0499' } },
    ]);
  });

  it('is zeros with no agency, and 403 for anyone but the platform', async () => {
    const { service, prisma } = make();
    expect(await service.accessCounts(OPERATOR, NOW)).toEqual({
      FULL: 0,
      GRACE: 0,
      RESTRICTED: 0,
      SUSPENDED: 0,
    });
    prisma.agencySubscription.findMany.mockClear();
    await expect(
      service.accessCounts({ ...OPERATOR, platformAdmin: false }, NOW),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.agencySubscription.findMany).not.toHaveBeenCalled();
  });
});

describe('PlatformSubscriptionsService.list', () => {
  const listRow = (over: Record<string, unknown> = {}) => ({
    agencyId: AGENCY,
    status: 'ACTIVE',
    interval: 'MONTHLY',
    currentPeriodEnd: addDays(NOW, 10),
    cancelAtPeriodEnd: false,
    graceUntil: null,
    plan: { name: 'Pro' },
    agency: { name: 'Deepa Agency', status: 'ACTIVE' },
    ...over,
  });

  it('leaves out the platform agency and pages by agency name', async () => {
    const { service, prisma } = make();
    prisma.agencySubscription.count.mockResolvedValue(4);
    const out = await service.list(OPERATOR, { page: 3, pageSize: 2 }, NOW);
    expect(prisma.agencySubscription.findMany).toHaveBeenCalledWith({
      where: { agencyId: { not: PLATFORM_AGENCY_ID } },
      select: expect.anything(),
      orderBy: [{ agency: { name: 'asc' } }, { agencyId: 'asc' }],
      skip: 4,
      take: 2,
    });
    expect(prisma.agencySubscription.count).toHaveBeenCalledWith({
      where: { agencyId: { not: PLATFORM_AGENCY_ID } },
    });
    expect(out).toEqual({ items: [], total: 4, page: 3, pageSize: 2 });
  });

  it('filters by agency name, case-insensitively, in both queries', async () => {
    const { service, prisma } = make();
    await service.list(OPERATOR, { page: 1, pageSize: 20, q: 'Deepa' }, NOW);
    const where = {
      agencyId: { not: PLATFORM_AGENCY_ID },
      agency: { name: { contains: 'Deepa', mode: 'insensitive' } },
    };
    expect(prisma.agencySubscription.findMany.mock.calls[0][0].where).toEqual(
      where,
    );
    expect(prisma.agencySubscription.count).toHaveBeenCalledWith({ where });
  });

  it('adds no name filter for an empty search', async () => {
    const { service, prisma } = make();
    await service.list(OPERATOR, { page: 1, pageSize: 20, q: '' }, NOW);
    expect(prisma.agencySubscription.findMany.mock.calls[0][0].where).toEqual({
      agencyId: { not: PLATFORM_AGENCY_ID },
    });
  });

  it('asks for overdue invoices of no agency when the page is empty', async () => {
    const { service, prisma } = make();
    await service.list(OPERATOR, { page: 1, pageSize: 20 }, NOW);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('maps access and the platform suspension per row', async () => {
    const { service, prisma } = make();
    prisma.agencySubscription.findMany.mockResolvedValue([
      listRow(),
      listRow({
        agencyId: 'a2',
        agency: { name: 'Other', status: 'SUSPENDED' },
      }),
    ]);
    const out = await service.list(OPERATOR, { page: 1, pageSize: 20 }, NOW);
    expect(out.items[0]).toEqual({
      agencyId: AGENCY,
      agencyName: 'Deepa Agency',
      status: 'ACTIVE',
      planName: 'Pro',
      interval: 'MONTHLY',
      currentPeriodEnd: addDays(NOW, 10).toISOString(),
      access: 'FULL',
      suspendedByPlatform: false,
    });
    expect(out.items[1]).toMatchObject({
      access: 'SUSPENDED',
      suspendedByPlatform: true,
    });
  });

  it('uses the platform lengths and an overdue invoice to place the access state', async () => {
    const { service, prisma, settings } = make({
      graceDays: 7,
      restrictedDays: 23,
    });
    prisma.agencySubscription.findMany.mockResolvedValue([listRow()]);
    // Due 20 Nov: overdue from the India start of 21 Nov, so grace ended 28 Nov and read only runs to 21 Dec.
    prisma.$queryRaw.mockResolvedValue([
      { agencyId: AGENCY, dueDate: new Date('2026-11-20T00:00:00.000Z') },
    ]);
    const out = await service.list(OPERATOR, { page: 1, pageSize: 20 }, NOW);
    expect(settings.lengths).toHaveBeenCalled();
    expect(out.items[0].access).toBe('RESTRICTED');
  });

  it('marks a lapsed trial inside grace as GRACE', async () => {
    const { service, prisma } = make();
    prisma.agencySubscription.findMany.mockResolvedValue([
      listRow({ status: 'EXPIRED', currentPeriodEnd: addDays(NOW, -2) }),
    ]);
    const out = await service.list(OPERATOR, { page: 1, pageSize: 20 }, NOW);
    expect(out.items[0].access).toBe('GRACE');
  });
});

describe('PlatformSubscriptionsService.suspend', () => {
  it('refuses the platform agency before locking anything', async () => {
    const { service, prisma, tx } = make();
    const failure = await service
      .suspend(OPERATOR, PLATFORM_AGENCY_ID, { reason: 'x' })
      .catch((e) => e);
    expect(failure).toBeInstanceOf(BadRequestException);
    expect(failure.message).toBe('The platform agency cannot be suspended.');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown agency', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(null);
    const failure = await service
      .suspend(OPERATOR, AGENCY, { reason: 'x' })
      .catch((e) => e);
    expect(failure).toBeInstanceOf(NotFoundException);
    expect(failure.message).toBe('Agency not found.');
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.agency.update).not.toHaveBeenCalled();
  });

  it('answers 409 for an agency that is already suspended', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(
      sub({ agency: { status: 'SUSPENDED' } }),
    );
    const failure = await service
      .suspend(OPERATOR, AGENCY, { reason: 'x' })
      .catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe('This agency is already suspended.');
    expect(tx.agency.update).not.toHaveBeenCalled();
    expect(tx.subscriptionChange.create).not.toHaveBeenCalled();
  });

  it('suspends the agency and logs the reason and the person', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(sub());
    await service.suspend(OPERATOR, AGENCY, { reason: 'Unpaid' });
    expect(tx.agencySubscription.findUnique).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
      select: expect.anything(),
    });
    expect(tx.$queryRaw.mock.calls[0][1]).toBe(AGENCY);
    expect(tx.$queryRaw.mock.calls[0][0].join('?')).toContain('FOR UPDATE');
    expect(tx.agency.update).toHaveBeenCalledWith({
      where: { id: AGENCY },
      data: { status: 'SUSPENDED' },
    });
    expect(logged(tx)).toEqual({
      subscriptionId: 's1',
      action: 'SUSPENDED',
      fromValue: Prisma.DbNull,
      toValue: {
        plan: 'Pro',
        interval: 'MONTHLY',
        status: 'ACTIVE',
        reason: 'Unpaid',
      },
      changedById: 'u1',
    });
  });
});

describe('PlatformSubscriptionsService.reactivate', () => {
  it('answers 404 for an unknown agency', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(null);
    await expect(service.reactivate(OPERATOR, AGENCY, {}, NOW)).rejects.toThrow(
      'Agency not found.',
    );
  });

  it.each([
    ['full access', sub()],
    ['grace', sub({ status: 'EXPIRED', currentPeriodEnd: addDays(NOW, -2) })],
  ])('refuses an unsuspended agency in %s', async (_n, stored) => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(stored);
    const failure = await service
      .reactivate(OPERATOR, AGENCY, {}, NOW)
      .catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe(
      'This agency has full access. There is nothing to reactivate.',
    );
    expect(tx.agency.update).not.toHaveBeenCalled();
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
    expect(tx.subscriptionChange.create).not.toHaveBeenCalled();
  });

  it('restores a suspended agency with a running period and gives no grace', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(
      sub({ agency: { status: 'SUSPENDED' } }),
    );
    await service.reactivate(OPERATOR, AGENCY, {}, NOW);
    expect(tx.agency.update).toHaveBeenCalledWith({
      where: { id: AGENCY },
      data: { status: 'ACTIVE' },
    });
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
    expect(logged(tx)).toEqual({
      subscriptionId: 's1',
      action: 'REACTIVATED',
      fromValue: Prisma.DbNull,
      toValue: { plan: 'Pro', interval: 'MONTHLY', status: 'ACTIVE' },
      changedById: 'u1',
    });
  });

  it('sets grace from the platform length for a lapsed, unsuspended agency', async () => {
    const { service, tx } = make({ graceDays: 10, restrictedDays: 5 });
    tx.agencySubscription.findUnique.mockResolvedValue(
      sub({ status: 'EXPIRED', currentPeriodEnd: addDays(NOW, -40) }),
    );
    await service.reactivate(OPERATOR, AGENCY, {}, NOW);
    const grace = addDays(NOW, 10);
    expect(tx.agency.update).not.toHaveBeenCalled();
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { graceUntil: grace },
    });
    expect(logged(tx).toValue).toEqual({
      plan: 'Pro',
      interval: 'MONTHLY',
      status: 'EXPIRED',
      graceUntil: grace.toISOString(),
    });
  });

  it('restores status and grace together for a suspended, lapsed agency', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(
      sub({
        status: 'CANCELLED',
        currentPeriodEnd: addDays(NOW, -90),
        agency: { status: 'SUSPENDED' },
      }),
    );
    await service.reactivate(OPERATOR, AGENCY, { note: 'Paid by bank' }, NOW);
    expect(tx.agency.update).toHaveBeenCalledWith({
      where: { id: AGENCY },
      data: { status: 'ACTIVE' },
    });
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { graceUntil: addDays(NOW, 7) },
    });
    expect(logged(tx).toValue).toMatchObject({
      reason: 'Paid by bank',
      graceUntil: addDays(NOW, 7).toISOString(),
    });
  });

  it('keeps the note as the reason only when given', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(
      sub({ agency: { status: 'SUSPENDED' } }),
    );
    await service.reactivate(OPERATOR, AGENCY, { note: 'Paid' }, NOW);
    expect(logged(tx).toValue.reason).toBe('Paid');
    tx.subscriptionChange.create.mockClear();
    await service.reactivate(OPERATOR, AGENCY, {}, NOW);
    expect(logged(tx).toValue).not.toHaveProperty('reason');
  });

  it('grants a fresh grace when an overdue invoice is what lapsed the agency', async () => {
    const { service, tx } = make();
    tx.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { agencyId: AGENCY, dueDate: new Date('2026-10-01T00:00:00.000Z') },
      ]);
    tx.agencySubscription.findUnique.mockResolvedValue(
      sub({ agency: { status: 'SUSPENDED' } }),
    );
    await service.reactivate(OPERATOR, AGENCY, {}, NOW);
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { graceUntil: addDays(NOW, 7) },
    });
  });
});

describe('PlatformSubscriptionsService.extendTrial', () => {
  it('refuses a subscription that is not a trial', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(sub());
    const failure = await service
      .extendTrial(OPERATOR, AGENCY, { days: 5 }, NOW)
      .catch((e) => e);
    expect(failure).toBeInstanceOf(ConflictException);
    expect(failure.message).toBe('This agency is not on a trial.');
    expect(tx.agencySubscription.update).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown agency', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(null);
    await expect(
      service.extendTrial(OPERATOR, AGENCY, { days: 5 }, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('adds days to a trial that has not ended', async () => {
    const { service, tx } = make();
    const from = addDays(NOW, 3);
    tx.agencySubscription.findUnique.mockResolvedValue(
      sub({ status: 'TRIALING', currentPeriodEnd: from }),
    );
    await service.extendTrial(OPERATOR, AGENCY, { days: 5 }, NOW);
    const end = addDays(from, 5);
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { trialEndsAt: end, currentPeriodEnd: end },
    });
    expect(logged(tx)).toEqual({
      subscriptionId: 's1',
      action: 'TRIAL_EXTENDED',
      fromValue: { trialEndsAt: from.toISOString() },
      toValue: {
        plan: 'Pro',
        interval: 'MONTHLY',
        status: 'TRIALING',
        trialEndsAt: end.toISOString(),
        days: 5,
      },
      changedById: 'u1',
    });
  });

  it.each([
    ['in the past', addDays(NOW, -4)],
    ['exactly now', NOW],
  ])('counts from now when the trial end is %s', async (_n, from) => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(
      sub({ status: 'TRIALING', currentPeriodEnd: from }),
    );
    await service.extendTrial(OPERATOR, AGENCY, { days: 2 }, NOW);
    expect(
      tx.agencySubscription.update.mock.calls[0][0].data.currentPeriodEnd,
    ).toEqual(addDays(NOW, 2));
    expect(logged(tx).fromValue).toEqual({ trialEndsAt: from.toISOString() });
  });

  it('keeps the note as the reason only when given', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(
      sub({ status: 'TRIALING' }),
    );
    await service.extendTrial(
      OPERATOR,
      AGENCY,
      { days: 1, note: 'Demo delayed' },
      NOW,
    );
    expect(logged(tx).toValue.reason).toBe('Demo delayed');
  });
});

describe('PlatformSubscriptionsService.grantComp', () => {
  it.each(['TRIALING', 'CANCELLED', 'EXPIRED'] as const)(
    'refuses a %s subscription',
    async (status) => {
      const { service, tx } = make();
      tx.agencySubscription.findUnique.mockResolvedValue(sub({ status }));
      const failure = await service
        .grantComp(OPERATOR, AGENCY, { days: 5, reason: 'x' }, NOW)
        .catch((e) => e);
      expect(failure).toBeInstanceOf(ConflictException);
      expect(failure.message).toBe(
        'Free days can only be added to an active subscription.',
      );
      expect(tx.agencySubscription.update).not.toHaveBeenCalled();
    },
  );

  it('adds free days to a future period end and changes no price', async () => {
    const { service, tx } = make();
    const from = addDays(NOW, 10);
    tx.agencySubscription.findUnique.mockResolvedValue(
      sub({ currentPeriodEnd: from }),
    );
    await service.grantComp(
      OPERATOR,
      AGENCY,
      { days: 30, reason: 'Outage' },
      NOW,
    );
    const end = addDays(from, 30);
    expect(tx.agencySubscription.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { currentPeriodEnd: end },
    });
    expect(logged(tx)).toEqual({
      subscriptionId: 's1',
      action: 'COMP_GRANTED',
      fromValue: { currentPeriodEnd: from.toISOString() },
      toValue: {
        plan: 'Pro',
        interval: 'MONTHLY',
        status: 'ACTIVE',
        currentPeriodEnd: end.toISOString(),
        days: 30,
        reason: 'Outage',
      },
      changedById: 'u1',
    });
  });

  it('counts from now when the period has already ended', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(
      sub({ currentPeriodEnd: addDays(NOW, -3) }),
    );
    await service.grantComp(OPERATOR, AGENCY, { days: 1, reason: 'x' }, NOW);
    expect(
      tx.agencySubscription.update.mock.calls[0][0].data.currentPeriodEnd,
    ).toEqual(addDays(NOW, 1));
  });

  it('answers 404 for an unknown agency', async () => {
    const { service, tx } = make();
    tx.agencySubscription.findUnique.mockResolvedValue(null);
    await expect(
      service.grantComp(OPERATOR, AGENCY, { days: 1, reason: 'x' }, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
