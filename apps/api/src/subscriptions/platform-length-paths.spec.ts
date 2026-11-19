import { describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import { PlatformSubscriptionsService } from './platform-subscriptions.service.js';
import { SubscriptionNoticesService } from './subscription-notices.service.js';
import { addDays } from './subscription-rules.js';

const NOW = new Date('2026-11-11T00:00:00Z');
const settings = (graceDays: number, restrictedDays: number) =>
  ({
    lengths: async () => ({ graceDays, restrictedDays }),
  }) as unknown as PlatformAccessSettingsService;

describe('reactivate uses the platform grace length (T-1591)', () => {
  it('sets graceUntil to now plus the custom grace days', async () => {
    const subUpdate = vi.fn();
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      agencySubscription: {
        findUnique: vi.fn().mockResolvedValue({
          id: 's1',
          status: 'EXPIRED',
          currentPeriodEnd: addDays(NOW, -40),
          cancelAtPeriodEnd: false,
          graceUntil: null,
          interval: 'MONTHLY',
          plan: { name: 'Pro' },
          agency: { status: 'SUSPENDED' },
        }),
        update: subUpdate,
      },
      agency: { update: vi.fn() },
      invoice: { findMany: vi.fn().mockResolvedValue([]) },
      subscriptionChange: { create: vi.fn() },
    };
    const prisma = {
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    } as unknown as PrismaService;
    const service = new PlatformSubscriptionsService(prisma, settings(21, 5));
    const caller = {
      id: 'u1',
      role: 'BOSS',
      agencyId: PLATFORM_AGENCY_ID,
      platformAdmin: true,
    } as never;
    await service.reactivate(caller, 'a1', {}, NOW);
    expect(subUpdate).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { graceUntil: addDays(NOW, 21) },
    });
  });
});

describe('lapsed notice window uses the platform lengths (T-1591)', () => {
  it('queries the window grace + restricted and mails the grace days', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 's1',
          agencyId: 'a1',
          status: 'EXPIRED',
          currentPeriodEnd: addDays(NOW, -3),
          agency: { name: 'Deepa Agency' },
        },
      ]);
    const send = vi.fn();
    const prisma = {
      agencySubscription: { findMany },
      subscriptionNotice: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        deleteMany: vi.fn(),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'u1',
            role: 'BOSS',
            name: 'Deepa',
            email: 'deepa@example.com',
            mutedNotificationKinds: [],
          },
        ]),
      },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const service = new SubscriptionNoticesService(
      prisma,
      { send } as unknown as MailService,
      { getOrThrow: () => 'http://localhost:3000' } as unknown as ConfigService,
      settings(14, 6),
    );
    const out = await service.sendDue(NOW);
    expect(out.sent).toBe(1);
    expect(findMany.mock.calls[1][0].where.currentPeriodEnd).toEqual({
      lte: NOW,
      gt: addDays(NOW, -20),
    });
    expect(send.mock.calls[0][0].text).toContain('keeps working for 14 days');
  });
});
