import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  IncentiveNoticesService,
  incentiveDueKey,
  incentiveNotices,
  incentiveOverdueKey,
  type NoticeIncentive,
} from './incentive-notices.service.js';

const incentive = (over: Partial<NoticeIncentive> = {}): NoticeIncentive => ({
  id: 'i1',
  code: 7,
  recipientName: 'Deepa',
  ruleName: 'Per joining',
  month: '2026-11',
  amountPaise: 500_000,
  dueOn: '2026-11-20',
  status: 'APPROVED',
  held: false,
  ...over,
});

describe('incentiveNotices (T-2313)', () => {
  it('gives nothing before the lead time', () => {
    expect(incentiveNotices(incentive(), '2026-11-16')).toEqual([]);
  });
  it('gives the due notice from three days before the due day up to it', () => {
    for (const day of ['2026-11-17', '2026-11-20']) {
      expect(incentiveNotices(incentive(), day)).toEqual([
        {
          kind: 'INCENTIVE_DUE',
          key: incentiveDueKey('i1'),
          message:
            'Incentive INC-0007 for Deepa (₹5,000, Per joining, November 2026) falls due on 20 Nov 2026.',
        },
      ]);
    }
  });
  it('gives the overdue notice the day after', () => {
    expect(incentiveNotices(incentive(), '2026-11-21')).toEqual([
      {
        kind: 'INCENTIVE_OVERDUE',
        key: incentiveOverdueKey('i1'),
        message:
          'Incentive INC-0007 for Deepa (₹5,000, Per joining, November 2026) is overdue: it fell due on 20 Nov 2026.',
      },
    ]);
  });
  it('gives nothing for a held, paid, rejected, cancelled or lapsed incentive', () => {
    expect(incentiveNotices(incentive({ held: true }), '2026-11-25')).toEqual(
      [],
    );
    for (const status of ['PAID', 'REJECTED', 'CANCELLED', 'LAPSED'] as const) {
      expect(incentiveNotices(incentive({ status }), '2026-11-25')).toEqual([]);
    }
  });
  it('uses stable keys', () => {
    expect(incentiveDueKey('x')).toBe('incentive-due:x');
    expect(incentiveOverdueKey('x')).toBe('incentive-overdue:x');
  });
});

describe('IncentiveNoticesService.raiseFor (T-2313)', () => {
  const row = {
    id: 'i1',
    code: 7,
    recipient: { name: 'Deepa' },
    ruleName: 'Per joining',
    month: new Date('2026-11-01T00:00:00Z'),
    amountPaise: 500_000,
    dueOn: new Date('2026-11-20T00:00:00Z'),
    status: 'APPROVED',
    heldAt: null,
  };
  function build() {
    const prisma = {
      incentive: { findMany: vi.fn().mockResolvedValue([row]) },
      notification: {
        findMany: vi.fn().mockResolvedValue([]),
        createManyAndReturn: vi.fn().mockResolvedValue([]),
      },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    };
    return {
      prisma,
      service: new IncentiveNoticesService(prisma as unknown as PrismaService),
    };
  }
  const NOW = new Date('2026-11-19T06:00:00Z');

  it.each(['BOSS', 'ACCOUNTS', 'MANAGER'] as const)(
    'tells a %s',
    async (role) => {
      const { prisma, service } = build();
      await service.raiseFor({ id: 'u1', agencyId: 'a', role }, NOW);
      const written =
        prisma.notification.createManyAndReturn.mock.calls.flatMap(
          (call) => (call[0] as { data: { kind: string }[] }).data,
        );
      expect(written.map((n) => n.kind)).toEqual(['INCENTIVE_DUE']);
    },
  );

  it.each(['TL', 'RECRUITER'] as const)(
    'writes nothing for a %s',
    async (role) => {
      const { prisma, service } = build();
      await service.raiseFor({ id: 'u1', agencyId: 'a', role }, NOW);
      expect(prisma.incentive.findMany).not.toHaveBeenCalled();
      expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
    },
  );

  it("never reads the caller's own incentives", async () => {
    const { prisma, service } = build();
    await service.raiseFor({ id: 'u1', agencyId: 'a', role: 'BOSS' }, NOW);
    const where = JSON.stringify(
      prisma.incentive.findMany.mock.calls[0]![0].where,
    );
    expect(where).toContain('"recipientId":{"not":"u1"}');
  });

  it('checks a person at most once a minute', async () => {
    const { prisma, service } = build();
    const caller = { id: 'u1', agencyId: 'a', role: 'BOSS' } as const;
    await service.raiseFor(caller, NOW);
    await service.raiseFor(caller, new Date(NOW.getTime() + 30_000));
    expect(prisma.incentive.findMany).toHaveBeenCalledTimes(1);
    await service.raiseFor(caller, new Date(NOW.getTime() + 61_000));
    expect(prisma.incentive.findMany).toHaveBeenCalledTimes(2);
  });
});
