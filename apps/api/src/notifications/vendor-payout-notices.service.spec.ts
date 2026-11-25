import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  PAYOUT_NOTICE_PAGE,
  VendorPayoutNoticesService,
  payoutNotices,
  payoutDueKey,
  vendorPayoutDueKey,
  vendorPayoutNotices,
  type NoticePayout,
} from './vendor-payout-notices.service.js';

const payout = (over: Partial<NoticePayout> = {}): NoticePayout => ({
  id: 'p1',
  code: 7,
  vendorId: 'v1',
  vendorName: 'Deepa Staffing',
  candidateName: 'Deepa',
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

describe('vendorPayoutNotices (T-2342)', () => {
  it('gives the vendor one reminder per unpaid part once its due day comes: amount, due day, code and its candidate', () => {
    expect(vendorPayoutNotices(payout(), '2026-11-17')).toEqual([
      {
        vendorId: 'v1',
        kind: 'VENDOR_PORTAL_PAYOUT_DUE',
        documentKey: vendorPayoutDueKey('p1', '2026-11-10'),
        message:
          'A payout of ₹25,000 for Deepa (VPY-0007) is due: its due day is 17 Nov 2026.',
      },
    ]);
  });
  it('gives nothing before the due day, still tells a late part, and none for a paid part', () => {
    // On the receipt days and the days after, before either part falls due: nothing yet.
    expect(vendorPayoutNotices(payout(), '2026-11-10')).toEqual([]);
    expect(vendorPayoutNotices(payout(), '2026-11-16')).toEqual([]);
    // Both parts past due when first seen (a backdated receipt, a missed sweep): both told, same keys.
    expect(
      vendorPayoutNotices(payout(), '2026-11-30').map((n) => n.documentKey),
    ).toEqual([
      'vendor-payout-due:p1:2026-11-10',
      'vendor-payout-due:p1:2026-11-15',
    ]);
    expect(
      vendorPayoutNotices(payout({ paidPaise: 2_500_000 }), '2026-11-30').map(
        (n) => n.documentKey,
      ),
    ).toEqual(['vendor-payout-due:p1:2026-11-15']);
    expect(
      vendorPayoutNotices(payout({ paidPaise: 5_000_000 }), '2026-11-30'),
    ).toEqual([]);
  });
  it('never names the client or its receipt', () => {
    for (const n of vendorPayoutNotices(payout(), '2026-11-30')) {
      expect(n.message).not.toMatch(/client|Staffing|paid on/i);
    }
  });
});

describe('VendorPayoutNoticesService.raiseFor (T-2109)', () => {
  /** A due payout row as the query returns it, with one live receipt of the whole invoice on 10 Nov. */
  const row = (n: number) => ({
    id: `p${String(n).padStart(4, '0')}`,
    code: n,
    vendorId: 'v1',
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
      submission: { invoiceLines: [], candidate: { name: 'Deepa' } },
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
        createManyAndReturn: vi.fn().mockResolvedValue([]),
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
    const written = prisma.notification.createManyAndReturn.mock.calls.flatMap(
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
          createManyAndReturn: vi.fn().mockResolvedValue([]),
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
      prisma.notification.createManyAndReturn.mock.calls.flatMap(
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
        expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
      },
    );
  });

  describe('raiseDue, the runner sweep (T-2342)', () => {
    function build(people: { id: string; role: string; agencyId: string }[]) {
      const prisma = {
        vendorPayout: {
          findFirst: vi.fn().mockResolvedValue({ id: 'p0001' }),
          findMany: vi.fn().mockResolvedValue([row(1)]),
        },
        notification: {
          findMany: vi.fn().mockResolvedValue([]),
          createManyAndReturn: vi
            .fn()
            .mockImplementation(({ data }: { data: unknown[] }) =>
              Promise.resolve(data),
            ),
        },
        user: { findMany: vi.fn().mockResolvedValue(people) },
        vendor: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'v1',
              agencyId: 'a',
              archivedAt: null,
              logins: [{ id: 'main' }],
            },
          ]),
        },
        vendorNotification: {
          createManyAndReturn: vi
            .fn()
            .mockImplementation(({ data }: { data: unknown[] }) =>
              Promise.resolve(data),
            ),
        },
        notificationEmail: { createMany: vi.fn() },
        platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
        notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      };
      const service = new VendorPayoutNoticesService(
        prisma as unknown as PrismaService,
      );
      return { prisma, service };
    }

    it('tells the vendor and each Owner, Accounts and Manager, with no bell throttle', async () => {
      const { prisma, service } = build([
        { id: 'u1', role: 'BOSS', agencyId: 'a' },
        { id: 'u2', role: 'ACCOUNTS', agencyId: 'a' },
      ]);
      // The 10 Nov receipt's part falls due on 17 Nov: the vendor is told on that day.
      const now = new Date('2026-11-17T06:00:00Z');
      await service.raiseFor({ id: 'u1', agencyId: 'a', role: 'BOSS' }, now);
      prisma.notification.createManyAndReturn.mockClear();
      prisma.user.findMany.mockClear();
      const written = await service.raiseDue(now);
      const vendorRows = prisma.vendorNotification.createManyAndReturn.mock
        .calls[0]![0] as {
        data: { kind: string; documentKey: string }[];
        skipDuplicates: boolean;
      };
      expect(vendorRows.skipDuplicates).toBe(true);
      expect(vendorRows.data).toEqual([
        expect.objectContaining({
          kind: 'VENDOR_PORTAL_PAYOUT_DUE',
          documentKey: vendorPayoutDueKey('p0001', '2026-11-10'),
        }),
      ]);
      const staff = prisma.notification.createManyAndReturn.mock.calls.flatMap(
        (call) => (call[0] as { data: { userId: string }[] }).data,
      );
      expect(staff.map((n) => n.userId).sort()).toEqual(['u1', 'u2']);
      expect(written).toBe(3);
      // Popup kinds are emailed with no rule (T-2343): the vendor main login and the staff.
      expect(prisma.notificationEmail.createMany).toHaveBeenCalled();
      const whereUsers = prisma.user.findMany.mock.calls[0]![0].where as {
        role: { in: string[] };
      };
      expect(whereUsers.role.in.sort()).toEqual([
        'ACCOUNTS',
        'BOSS',
        'MANAGER',
      ]);
    });

    it('reads nothing more when no payout is due and unheld', async () => {
      const { prisma, service } = build([]);
      prisma.vendorPayout.findFirst.mockResolvedValue(null);
      expect(await service.raiseDue()).toBe(0);
      expect(prisma.vendorPayout.findMany).not.toHaveBeenCalled();
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('narrows the vendor sweep to the vendors named', async () => {
      const { prisma, service } = build([]);
      await service.raiseVendors(new Date('2026-11-12T06:00:00Z'), ['v1']);
      const where = prisma.vendorPayout.findMany.mock.calls[0]![0].where as {
        AND: unknown[];
      };
      expect(where.AND[0]).toEqual({ vendorId: { in: ['v1'] } });
    });
  });
});
