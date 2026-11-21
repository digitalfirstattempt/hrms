import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  PAYOUT_NOTICE_PAGE,
  VendorPayoutNoticesService,
  payoutNotices,
  payoutDueKey,
  type NoticePayout,
} from './vendor-payout-notices.service.js';

const payout = (over: Partial<NoticePayout> = {}): NoticePayout => ({
  id: 'p1',
  code: 7,
  vendorName: 'Deepa Staffing',
  kind: 'FLAT',
  basisPoints: null,
  amountPaise: 5_000_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  invoice: {
    totalPaise: 1_000_000,
    offsetPaise: 0,
    receipts: [
      { receivedOn: '2026-11-10', paise: 500_000 },
      { receivedOn: '2026-11-15', paise: 500_000 },
    ],
  },
  ...over,
});

describe('payoutNotices (T-1711, T-2064)', () => {
  it('gives one notice per receipt whose part falls due today or later', () => {
    expect(payoutNotices(payout(), '2026-11-17')).toEqual([
      {
        kind: 'VENDOR_PAYOUT_DUE',
        key: payoutDueKey('p1', '2026-11-10'),
        message:
          '₹25,000 of VPY-0007 to Deepa Staffing falls due on 17 Nov 2026: the client paid on 10 Nov 2026.',
      },
      {
        kind: 'VENDOR_PAYOUT_DUE',
        key: 'payout-due:p1:2026-11-15',
        message:
          '₹25,000 of VPY-0007 to Deepa Staffing falls due on 22 Nov 2026: the client paid on 15 Nov 2026.',
      },
    ]);
  });
  it('gives an overdue notice instead once the due day has passed and the part is unpaid', () => {
    expect(payoutNotices(payout(), '2026-11-18')).toEqual([
      {
        kind: 'VENDOR_PAYOUT_OVERDUE',
        key: 'payout-overdue:p1:2026-11-10',
        message:
          '₹25,000 of VPY-0007 to Deepa Staffing is overdue: it fell due on 17 Nov 2026 (the client paid on 10 Nov 2026).',
      },
      expect.objectContaining({
        kind: 'VENDOR_PAYOUT_DUE',
        key: 'payout-due:p1:2026-11-15',
      }),
    ]);
  });
  it('gives none for a part already paid', () => {
    expect(
      payoutNotices(payout({ paidPaise: 2_500_000 }), '2026-11-17').map(
        (n) => n.key,
      ),
    ).toEqual(['payout-due:p1:2026-11-15']);
    expect(
      payoutNotices(payout({ paidPaise: 2_500_000 }), '2026-11-30').map(
        (n) => n.key,
      ),
    ).toEqual(['payout-overdue:p1:2026-11-15']);
    expect(
      payoutNotices(payout({ paidPaise: 5_000_000 }), '2026-11-30'),
    ).toEqual([]);
  });
});

describe('VendorPayoutNoticesService.raiseFor (T-2109)', () => {
  /** A due payout row as the query returns it, with one live receipt of the whole invoice on 10 Nov. */
  const row = (n: number) => ({
    id: `p${String(n).padStart(4, '0')}`,
    code: n,
    vendor: { name: 'Deepa Staffing' },
    kind: 'FLAT',
    basisPoints: null,
    amountPaise: 5_000_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    joining: {
      invoiceLines: [
        {
          invoice: {
            totalPaise: 1_000_000,
            offsetPaise: 0,
            payments: [
              {
                receivedOn: new Date('2026-11-10T00:00:00Z'),
                amountPaise: 1_000_000,
                tdsPaise: 0,
              },
            ],
          },
        },
      ],
      submission: { invoiceLines: [] },
    },
  });

  it('reads every page of the payouts, so a person with more than one page gets every notice', async () => {
    const first = Array.from({ length: PAYOUT_NOTICE_PAGE }, (_, i) => row(i));
    const second = [row(PAYOUT_NOTICE_PAGE)];
    const prisma = {
      vendorPayout: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce(first)
          .mockResolvedValueOnce(second),
      },
      notification: {
        findMany: vi.fn().mockResolvedValue([]),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const service = new VendorPayoutNoticesService(
      prisma as unknown as PrismaService,
    );
    await service.raiseFor(
      { id: 'owner', agencyId: 'a', role: 'BOSS' },
      new Date('2026-11-12T06:00:00Z'),
    );
    const reads = prisma.vendorPayout.findMany.mock.calls;
    expect(reads).toHaveLength(2);
    expect(reads[0]![0]).not.toHaveProperty('cursor');
    expect(reads[1]![0]).toMatchObject({
      cursor: { id: first[first.length - 1]!.id },
      skip: 1,
      take: PAYOUT_NOTICE_PAGE,
    });
    const written = prisma.notification.createMany.mock.calls.flatMap(
      (call) => (call[0] as { data: { documentKey: string }[] }).data,
    );
    expect(written).toHaveLength(PAYOUT_NOTICE_PAGE + 1);
    expect(written.map((n) => n.documentKey)).toContain(
      payoutDueKey(row(PAYOUT_NOTICE_PAGE).id, '2026-11-10'),
    );
  });

  describe('who is told (T-2311, T-2108: the Owner is told by design)', () => {
    function build() {
      const prisma = {
        vendorPayout: { findMany: vi.fn().mockResolvedValue([row(1)]) },
        notification: {
          findMany: vi.fn().mockResolvedValue([]),
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        user: { findMany: vi.fn().mockResolvedValue([]) },
        platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
        notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      };
      const service = new VendorPayoutNoticesService(
        prisma as unknown as PrismaService,
      );
      return { prisma, service };
    }
    const written = (prisma: ReturnType<typeof build>['prisma']) =>
      prisma.notification.createMany.mock.calls.flatMap(
        (call) =>
          (call[0] as { data: { kind: string; userId: string }[] }).data,
      );

    // The row has a receipt on 10 Nov, so its part falls due on 17 Nov.
    it.each(['BOSS', 'ACCOUNTS', 'MANAGER'] as const)(
      'tells a %s of a due payout, and of an overdue one once its day passed',
      async (role) => {
        const { prisma, service } = build();
        await service.raiseFor(
          { id: 'u1', agencyId: 'a', role },
          new Date('2026-11-12T06:00:00Z'),
        );
        expect(written(prisma).map((n) => n.kind)).toEqual([
          'VENDOR_PAYOUT_DUE',
        ]);
        const later = build();
        await later.service.raiseFor(
          { id: 'u1', agencyId: 'a', role },
          new Date('2026-11-20T06:00:00Z'),
        );
        expect(written(later.prisma).map((n) => n.kind)).toEqual([
          'VENDOR_PAYOUT_OVERDUE',
        ]);
      },
    );

    it("reads the Owner's and Accounts' payouts agency-wide and a Manager's through their own vendors", async () => {
      for (const [role, expected] of [
        ['BOSS', { vendor: { agencyId: 'a' } }],
        ['ACCOUNTS', { vendor: { agencyId: 'a' } }],
        ['MANAGER', { vendor: { ownerId: 'u1' } }],
      ] as const) {
        const { prisma, service } = build();
        await service.raiseFor(
          { id: 'u1', agencyId: 'a', role },
          new Date('2026-11-12T06:00:00Z'),
        );
        const where = prisma.vendorPayout.findMany.mock.calls[0]![0].where as {
          AND: unknown[];
        };
        expect(where.AND[0]).toEqual(expected);
      }
    });

    it.each(['TL', 'RECRUITER'] as const)(
      'tells a %s nothing and reads nothing',
      async (role) => {
        const { prisma, service } = build();
        await service.raiseFor(
          { id: 'u1', agencyId: 'a', role },
          new Date('2026-11-20T06:00:00Z'),
        );
        expect(prisma.vendorPayout.findMany).not.toHaveBeenCalled();
        expect(prisma.notification.createMany).not.toHaveBeenCalled();
      },
    );
  });
});
