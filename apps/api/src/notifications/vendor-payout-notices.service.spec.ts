import { describe, expect, it, vi } from 'vitest';
import { invoiceScope, vendorPayoutScope } from '../common/data-scope.js';
import { releaseSchedule } from '../vendor-payouts/payout-release.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { MAY_BE_PAYABLE } from '../vendor-payouts/payout-buckets.js';
import {
  PAYOUT_NOTICE_PAGE,
  VendorPayoutNoticesService,
  payoutNotices,
  payoutDueKey,
  vendorPayoutDueKey,
  vendorPayoutNotices,
  type NoticePayout,
} from './vendor-payout-notices.service.js';

/** The person sees the invoice of every line asked for, except `hidden`; no credit note is on any. */
const linesSeen = (...hidden: string[]) => ({
  findMany: vi
    .fn()
    .mockImplementation(({ where }: { where: { id?: { in: string[] } } }) =>
      Promise.resolve(
        (where.id?.in ?? [])
          .filter((id) => !hidden.includes(id))
          .map((id) => ({ id })),
      ),
    ),
});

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
  dueOn: '2026-11-01',
  seatEligibleOn: null,
  replacementEndsOn: null,
  liabilityOpen: false,
  needsClientPaid: true,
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

describe('the due day of the pages (T-2508, D-22508c)', () => {
  const guarded = payout({ replacementEndsOn: '2026-11-25' });

  it('tells nobody while the replacement period runs, on its last day too', () => {
    for (const today of ['2026-11-18', '2026-11-25']) {
      expect(payoutNotices(guarded, today)).toEqual([]);
      expect(vendorPayoutNotices(guarded, today)).toEqual([]);
    }
  });

  it('names the day the period is over as the due day, and is late only after it', () => {
    expect(payoutNotices(guarded, '2026-11-26').map((n) => n.message)).toEqual([
      '₹25,000 of VPY-0007 to Deepa Staffing falls due on 26 Nov 2026: the client paid on 10 Nov 2026.',
      '₹25,000 of VPY-0007 to Deepa Staffing falls due on 26 Nov 2026: the client paid on 15 Nov 2026.',
    ]);
    expect(vendorPayoutNotices(guarded, '2026-11-26')[0]!.message).toBe(
      'A payout of ₹25,000 for Deepa (VPY-0007) is due: its due day is 26 Nov 2026.',
    );
    expect(payoutNotices(guarded, '2026-11-27').map((n) => n.kind)).toEqual([
      'VENDOR_PAYOUT_OVERDUE',
      'VENDOR_PAYOUT_OVERDUE',
    ]);
  });

  it('tells nobody while a liability is undecided', () => {
    const review = payout({ liabilityOpen: true });
    expect(payoutNotices(review, '2026-11-30')).toEqual([]);
    expect(vendorPayoutNotices(review, '2026-11-30')).toEqual([]);
  });

  it("waits for the payout's own later day", () => {
    const later = payout({ dueOn: '2026-12-10' });
    expect(vendorPayoutNotices(later, '2026-12-09')).toEqual([]);
    expect(vendorPayoutNotices(later, '2026-12-10')).toHaveLength(2);
  });
});

describe('a payout that waits for no client payment (T-2545, D-22545)', () => {
  const own = payout({ invoice: null, needsClientPaid: false });

  it('is one part, due on its own day and overdue after it, and told to nobody before', () => {
    expect(payoutNotices(own, '2026-10-31')).toEqual([]);
    expect(vendorPayoutNotices(own, '2026-10-31')).toEqual([]);
    expect(payoutNotices(own, '2026-11-01')).toEqual([
      {
        kind: 'VENDOR_PAYOUT_DUE',
        key: 'payout-due:p1:own-day',
        message:
          '₹50,000 of VPY-0007 to Deepa Staffing falls due on 1 Nov 2026: it does not wait for the client.',
      },
    ]);
    expect(payoutNotices(own, '2026-11-02')[0]).toMatchObject({
      kind: 'VENDOR_PAYOUT_OVERDUE',
      key: 'payout-overdue:p1:own-day',
    });
    expect(vendorPayoutNotices(own, '2026-11-01')).toEqual([
      expect.objectContaining({
        documentKey: 'vendor-payout-due:p1:own-day',
        message:
          'A payout of ₹50,000 for Deepa (VPY-0007) is due: its due day is 1 Nov 2026.',
      }),
    ]);
  });

  it('tells only what is still owed, and nothing once it is paid', () => {
    expect(
      payoutNotices({ ...own, paidPaise: 1_000_000 }, '2026-11-02')[0]!.message,
    ).toContain('₹40,000 of');
    expect(
      payoutNotices({ ...own, paidPaise: 5_000_000 }, '2026-11-02'),
    ).toEqual([]);
  });

  it('gives nothing while it waits for a client not invoiced yet, or for a decision', () => {
    expect(
      payoutNotices({ ...own, needsClientPaid: true }, '2026-11-30'),
    ).toEqual([]);
    expect(
      payoutNotices({ ...own, liabilityOpen: true }, '2026-11-30'),
    ).toEqual([]);
  });
});

describe('VendorPayoutNoticesService.raiseFor (T-2109)', () => {
  /** A due payout row as the query returns it, with one live receipt of the whole invoice on 10 Nov. */
  const row = (n: number) => ({
    id: `p${String(n).padStart(4, '0')}`,
    code: n,
    vendorId: 'v1',
    vendor: { name: 'Deepa Staffing' },
    status: 'DUE',
    heldAt: null,
    needsClientPaid: true,
    kind: 'FLAT',
    basisPoints: null,
    amountPaise: 5_000_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    dueOn: new Date('2026-11-01T00:00:00Z'),
    seatEligibleOn: null as Date | null,
    replacementEndsOn: null as Date | null,
    events: [],
    liabilities: [] as { status: string }[],
    joining: {
      invoiceLines: [
        {
          id: 'line-1',
          invoice: {
            status: 'ISSUED',
            settledPaise: 0,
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
      invoiceLine: linesSeen(),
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

  it("reads each payout's own days and open liability (T-2508)", async () => {
    const createManyAndReturn = vi.fn().mockResolvedValue([]);
    const findMany = vi.fn().mockResolvedValue([
      {
        ...row(1),
        replacementEndsOn: new Date('2026-12-31T00:00:00Z'),
      },
      { ...row(2), liabilities: [{ status: 'PROPOSED' }] },
      { ...row(3), seatEligibleOn: new Date('2026-11-20T00:00:00Z') },
    ]);
    const service = new VendorPayoutNoticesService({
      vendorPayout: { findMany },
      invoiceLine: linesSeen(),
      notification: {
        findMany: vi.fn().mockResolvedValue([]),
        createManyAndReturn,
      },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaService);
    await service.raiseFor(
      { id: 'owner', agencyId: 'a', role: 'BOSS' },
      new Date('2026-11-18T06:00:00Z'),
    );
    expect(findMany.mock.calls[0]![0].select).toMatchObject({
      replacementEndsOn: true,
      liabilities: { where: { status: { not: 'REJECTED' } } },
    });
    const { data } = createManyAndReturn.mock.calls[0]![0] as {
      data: { kind: string; documentKey: string }[];
    };
    expect(data.map((n) => [n.kind, n.documentKey])).toEqual([
      ['VENDOR_PAYOUT_DUE', 'payout-due:p0003:2026-11-10'],
    ]);
  });

  describe('who is told (T-2311, T-2108: the Owner is told by design)', () => {
    function build() {
      const prisma = {
        vendorPayout: { findMany: vi.fn().mockResolvedValue([row(1)]) },
        invoiceLine: linesSeen(),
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
        invoiceLine: linesSeen(),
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
      // u2's notice is also copied to the Owner u1 (T-2450); the database drops it on the unique `(userId, documentKey)`
      // the Owner's own notice holds, which this mock does not enforce.
      expect(staff.map((n) => n.userId).sort()).toEqual(['u1', 'u1', 'u2']);
      expect(written).toBe(4);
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

describe('payoutNotices and vendorPayoutNotices, boundaries and money (T-1711, T-2064, T-2342)', () => {
  // The default payout has receipts on 10 and 15 Nov, so its parts fall due on 17 and 22 Nov.
  it('is due until the due day itself and overdue from the day after, for staff', () => {
    const kinds = (today: string) =>
      payoutNotices(payout(), today).map((n) => `${n.kind}:${n.key}`);
    expect(kinds('2026-11-16')[0]).toBe(
      'VENDOR_PAYOUT_DUE:payout-due:p1:2026-11-10',
    );
    expect(kinds('2026-11-17')[0]).toBe(
      'VENDOR_PAYOUT_DUE:payout-due:p1:2026-11-10',
    );
    expect(kinds('2026-11-18')[0]).toBe(
      'VENDOR_PAYOUT_OVERDUE:payout-overdue:p1:2026-11-10',
    );
  });

  it('tells the vendor on the due day and not the day before', () => {
    expect(vendorPayoutNotices(payout(), '2026-11-16')).toEqual([]);
    expect(vendorPayoutNotices(payout(), '2026-11-17')).toHaveLength(1);
  });

  it('gives nothing when nothing is owed after a negative adjustment', () => {
    const none = payout({ amountPaise: 1, adjustmentPaise: -1 });
    expect(payoutNotices(none, '2026-11-17')).toEqual([]);
    expect(vendorPayoutNotices(none, '2026-11-30')).toEqual([]);
    const below = payout({ amountPaise: 100, adjustmentPaise: -500 });
    expect(payoutNotices(below, '2026-11-17')).toEqual([]);
  });

  it('gives nothing for a receipt of 0 paise', () => {
    const zero = payout({
      invoice: {
        totalPaise: 1_000_000,
        offsetPaise: 0,
        receipts: [{ receivedOn: '2026-11-10', paise: 0 }],
      },
    });
    expect(payoutNotices(zero, '2026-11-17')).toEqual([]);
  });

  it('reduces the amount by a negative adjustment', () => {
    const reduced = payout({ adjustmentPaise: -1_000_000 });
    // Owed 4,000,000 paise, half released by each receipt.
    expect(payoutNotices(reduced, '2026-11-17').map((n) => n.message)).toEqual([
      expect.stringContaining('₹20,000 of VPY-0007'),
      expect.stringContaining('₹20,000 of VPY-0007'),
    ]);
  });

  it('keeps every paise when the owed amount does not split evenly, rounding down so the parts add up', () => {
    const odd = payout({ amountPaise: 333 });
    const parts = payoutNotices(odd, '2026-11-17').map((n) => n.message);
    expect(parts[0]).toContain('₹1.66 of');
    expect(parts[1]).toContain('₹1.67 of');
  });

  it('lets a vendor with an empty candidate name still be told', () => {
    const [notice] = vendorPayoutNotices(
      payout({ candidateName: '' }),
      '2026-11-17',
    );
    expect(notice!.message).toBe(
      'A payout of ₹25,000 for  (VPY-0007) is due: its due day is 17 Nov 2026.',
    );
    expect(notice!.message).not.toMatch(/client|paid on/i);
  });
});

describe('VendorPayoutNoticesService edge cases (T-2109, T-2342)', () => {
  const line = (receipts: { amount: number; tds?: number; on?: string }[]) => ({
    id: 'line-1',
    invoice: {
      status: 'ISSUED',
      settledPaise: 0,
      totalPaise: 1_000_000,
      offsetPaise: 0,
      payments: receipts.map((r) => ({
        receivedOn: new Date(`${r.on ?? '2026-11-10'}T00:00:00Z`),
        amountPaise: r.amount,
        tdsPaise: r.tds ?? 0,
      })),
    },
  });
  const row = (
    n: number,
    joining: {
      own?: ReturnType<typeof line>[];
      sub?: ReturnType<typeof line>[];
    } = {
      own: [line([{ amount: 1_000_000 }])],
    },
  ) => ({
    id: `p${String(n).padStart(4, '0')}`,
    code: n,
    vendorId: 'v1',
    vendor: { name: 'Deepa Staffing' },
    status: 'DUE',
    heldAt: null,
    needsClientPaid: true,
    kind: 'FLAT',
    basisPoints: null,
    amountPaise: 5_000_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    dueOn: new Date('2026-11-01T00:00:00Z'),
    seatEligibleOn: null,
    replacementEndsOn: null,
    events: [],
    liabilities: [],
    joining: {
      invoiceLines: joining.own ?? [],
      submission: {
        invoiceLines: joining.sub ?? [],
        candidate: { name: 'Deepa' },
      },
    },
  });

  function build(rows: ReturnType<typeof row>[] = [], people: unknown[] = []) {
    const prisma = {
      vendorPayout: {
        findFirst: vi.fn().mockResolvedValue({ id: 'p0001' }),
        findMany: vi.fn().mockResolvedValue(rows),
      },
      invoiceLine: linesSeen(),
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
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: 'v1', agencyId: 'a', archivedAt: null, logins: [] },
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
    return {
      prisma,
      service: new VendorPayoutNoticesService(
        prisma as unknown as PrismaService,
      ),
    };
  }
  const staff = (prisma: ReturnType<typeof build>['prisma']) =>
    prisma.notification.createManyAndReturn.mock.calls.flatMap(
      (call) =>
        (
          call[0] as {
            data: {
              userId: string;
              documentKey: string;
              message: string;
              kind: string;
            }[];
          }
        ).data,
    );
  const OWNER = { id: 'owner', agencyId: 'a', role: 'BOSS' } as const;
  const T1 = new Date('2026-11-12T06:00:00Z');

  describe('the bell throttle', () => {
    it('reads nothing for a second check inside 60 seconds', async () => {
      const { prisma, service } = build([row(1)]);
      await service.raiseFor(OWNER, new Date('2026-11-12T06:00:00Z'));
      await service.raiseFor(OWNER, new Date('2026-11-12T06:00:30Z'));
      expect(prisma.vendorPayout.findMany).toHaveBeenCalledTimes(1);
    });
    it('reads again after 60 seconds', async () => {
      const { prisma, service } = build([row(1)]);
      await service.raiseFor(OWNER, new Date('2026-11-12T06:00:00Z'));
      await service.raiseFor(OWNER, new Date('2026-11-12T06:01:01Z'));
      expect(prisma.vendorPayout.findMany).toHaveBeenCalledTimes(2);
    });
    it('keeps a separate clock for each person', async () => {
      const { prisma, service } = build([row(1)]);
      await service.raiseFor(OWNER, T1);
      await service.raiseFor({ ...OWNER, id: 'other' }, T1);
      expect(prisma.vendorPayout.findMany).toHaveBeenCalledTimes(2);
    });
    it('does not hold back raiseDue, which has no throttle', async () => {
      const { prisma, service } = build([row(1)], [{ ...OWNER }]);
      await service.raiseFor(OWNER, T1);
      prisma.vendorPayout.findMany.mockClear();
      await service.raiseDue(T1);
      // The vendor sweep and the Owner's own check both read.
      expect(prisma.vendorPayout.findMany).toHaveBeenCalledTimes(2);
    });
  });

  describe('raiseDue staff walk', () => {
    it('pages over 100 people with a cursor, and stops at a short page', async () => {
      const first = Array.from({ length: 100 }, (_, i) => ({
        id: `u${String(i).padStart(3, '0')}`,
        role: 'BOSS',
        agencyId: 'a',
      }));
      const { prisma, service } = build([]);
      prisma.user.findMany
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce([{ id: 'u999', role: 'BOSS', agencyId: 'a' }]);
      await service.raiseDue(T1);
      const calls = prisma.user.findMany.mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls[0]![0]).toMatchObject({ take: 100, orderBy: { id: 'asc' } });
      expect(calls[0]![0]).not.toHaveProperty('cursor');
      expect(calls[1]![0]).toMatchObject({
        take: 100,
        cursor: { id: 'u099' },
        skip: 1,
      });
      expect(calls[0]![0].where).toMatchObject({ archivedAt: null });
    });

    it('does not check a person whose role is not told', async () => {
      const { prisma, service } = build(
        [row(1)],
        [{ id: 'tl', role: 'TL', agencyId: 'a' }],
      );
      const written = await service.raiseDue(T1);
      // Only the vendor sweep ran: one vendor read of payouts, and nothing for the staff.
      expect(prisma.vendorPayout.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
      expect(written).toBe(0);
    });
  });

  describe('raiseVendors', () => {
    const LATE = new Date('2026-11-20T06:00:00Z');

    it('adds no vendor narrowing without vendorIds', async () => {
      const { prisma, service } = build([]);
      await service.raiseVendors(LATE);
      const where = prisma.vendorPayout.findMany.mock.calls[0]![0].where as {
        AND: unknown[];
      };
      expect(where.AND[0]).toEqual({});
      expect(where.AND[1]).toBe(MAY_BE_PAYABLE);
    });

    it('pages until a short page, with the last id as cursor', async () => {
      const first = Array.from({ length: PAYOUT_NOTICE_PAGE }, (_, i) =>
        row(i),
      );
      const { prisma, service } = build();
      prisma.vendorPayout.findMany
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce([row(500), row(501), row(502)]);
      const written = await service.raiseVendors(LATE);
      expect(prisma.vendorPayout.findMany).toHaveBeenCalledTimes(2);
      expect(prisma.vendorPayout.findMany.mock.calls[1]![0]).toMatchObject({
        cursor: { id: first[first.length - 1]!.id },
        skip: 1,
      });
      expect(written).toBe(PAYOUT_NOTICE_PAGE + 3);
    });

    it('stops after one short page', async () => {
      const { prisma, service } = build([row(1)]);
      await service.raiseVendors(LATE);
      expect(prisma.vendorPayout.findMany).toHaveBeenCalledTimes(1);
    });

    it('tells nothing before the due day', async () => {
      const { prisma, service } = build([row(1)]);
      expect(await service.raiseVendors(T1)).toBe(0);
      expect(
        prisma.vendorNotification.createManyAndReturn,
      ).not.toHaveBeenCalled();
    });
  });

  describe('which invoice line a payout reads', () => {
    it("uses the joining's invoice line before the submission's", async () => {
      const own = line([{ amount: 1_000_000, on: '2026-11-10' }]);
      const sub = line([{ amount: 1_000_000, on: '2026-11-01' }]);
      const { prisma, service } = build([row(1, { own: [own], sub: [sub] })]);
      await service.raiseFor(OWNER, T1);
      expect(staff(prisma).map((n) => n.documentKey)).toEqual([
        'payout-due:p0001:2026-11-10',
      ]);
    });
    it("falls back to the submission's line", async () => {
      const sub = line([{ amount: 1_000_000, on: '2026-11-08' }]);
      const { prisma, service } = build([row(1, { sub: [sub] })]);
      await service.raiseFor(OWNER, T1);
      expect(staff(prisma).map((n) => n.documentKey)).toEqual([
        'payout-due:p0001:2026-11-08',
      ]);
    });
    it('follows the line of the latest billed joiner of the seat (T-2545)', async () => {
      const own = line([{ amount: 1_000_000, on: '2026-11-08' }]);
      const later = line([{ amount: 1_000_000, on: '2026-11-10' }]);
      const first = row(1, { own: [own] });
      const { prisma, service } = build([
        {
          ...first,
          joining: {
            ...first.joining,
            replacementCases: [
              {
                replacementJoining: {
                  invoiceLines: [later],
                  submission: { invoiceLines: [] },
                },
              },
            ],
          },
        } as typeof first,
      ]);
      await service.raiseFor(OWNER, T1);
      expect(staff(prisma).map((n) => n.documentKey)).toEqual([
        'payout-due:p0001:2026-11-10',
      ]);
    });
    it('drops a payout with no live invoice line, and writes nothing', async () => {
      const { prisma, service } = build([row(1, {})]);
      await service.raiseFor(OWNER, T1);
      expect(prisma.notification.findMany).not.toHaveBeenCalled();
      expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
    });
    it('adds the TDS of a receipt to its cash', async () => {
      const own = line([{ amount: 900_000, tds: 100_000 }]);
      const { prisma, service } = build([row(1, { own: [own] })]);
      await service.raiseFor(OWNER, T1);
      // The invoice (1,000,000) is fully collected, so the whole ₹50,000 is released.
      expect(staff(prisma)[0]!.message).toContain('₹50,000 of VPY-0001');
    });
    it('joins several receipts on one day into one part', async () => {
      const own = line([
        { amount: 250_000, on: '2026-11-10' },
        { amount: 250_000, on: '2026-11-10' },
      ]);
      const { prisma, service } = build([row(1, { own: [own] })]);
      await service.raiseFor(OWNER, T1);
      const rows = staff(prisma);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.message).toContain('₹25,000 of VPY-0001');
    });
  });

  describe('a payout released without a client receipt (T-2545, D-22545)', () => {
    /** An approved cut on a candidate nobody replaced, whose invoice was credited in full; due on 1 Nov. */
    const cut = (needsClientPaid: boolean) => {
      const credited = line([]);
      credited.invoice.offsetPaise = 1_000_000;
      return {
        ...row(1, { own: [credited] }),
        needsClientPaid,
        adjustmentPaise: -4_000_000,
        liabilities: [{ status: 'APPROVED', clawbackPaise: 0 }],
      } as unknown as ReturnType<typeof row>;
    };

    it.each([true, false])(
      'tells staff and the vendor once its own day comes (terms wait for the client: %s)',
      async (needsClientPaid) => {
        const { prisma, service } = build([cut(needsClientPaid)]);
        await service.raiseFor(OWNER, T1);
        expect(staff(prisma)).toEqual([
          expect.objectContaining({
            kind: 'VENDOR_PAYOUT_OVERDUE',
            documentKey: 'payout-overdue:p0001:own-day',
            message:
              '₹10,000 of VPY-0001 to Deepa Staffing is overdue: it fell due on 1 Nov 2026 (it does not wait for the client).',
          }),
        ]);
        expect(await service.raiseVendors(T1)).toBe(1);
      },
    );

    it('tells nobody while the client still owes a fee for the seat', async () => {
      const { prisma, service } = build();
      // The payout page, then no waived id.
      prisma.vendorPayout.findMany
        .mockResolvedValueOnce([cut(true)])
        .mockResolvedValueOnce([]);
      await service.raiseFor(OWNER, T1);
      expect(staff(prisma)).toEqual([]);
    });

    it('tells of a free replacement by the receipt on the invoice of the candidate it replaced', async () => {
      const free = row(1, {});
      const { prisma, service } = build([
        {
          ...free,
          joining: {
            ...free.joining,
            replacementFor: {
              originalJoining: {
                invoiceLines: [line([{ amount: 1_000_000 }])],
                submission: { invoiceLines: [] },
              },
            },
          },
        } as typeof free,
      ]);
      await service.raiseFor(OWNER, T1);
      expect(staff(prisma).map((n) => n.documentKey)).toEqual([
        'payout-due:p0001:2026-11-10',
      ]);
    });
  });

  describe('the query', () => {
    it("scopes a Manager's payouts and their receipts through the builders", async () => {
      const manager = { id: 'm1', agencyId: 'a', role: 'MANAGER' } as const;
      const { prisma, service } = build([row(1)]);
      await service.raiseFor(manager, T1);
      const arg = prisma.vendorPayout.findMany.mock.calls[0]![0] as {
        where: { AND: unknown[] };
      };
      expect(arg.where.AND).toEqual([
        vendorPayoutScope(manager),
        MAY_BE_PAYABLE,
      ]);
      expect(prisma.invoiceLine.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['line-1'] }, invoice: invoiceScope(manager) },
        select: { id: true },
        take: 1,
      });
      expect(staff(prisma)).toHaveLength(1);
    });

    it("tells a Manager nothing of a client's payment on an invoice they may not see", async () => {
      const { prisma, service } = build([row(1)]);
      prisma.invoiceLine = linesSeen('line-1');
      await service.raiseFor({ id: 'm1', agencyId: 'a', role: 'MANAGER' }, T1);
      expect(staff(prisma)).toEqual([]);
    });

    it("asks nothing about who may see an invoice in the vendors' own sweep", async () => {
      const { prisma, service } = build([row(1)]);
      expect(await service.raiseVendors(new Date('2026-11-20T06:00:00Z'))).toBe(
        1,
      );
      // Only the seat's credit notes are read (T-2545).
      expect(prisma.invoiceLine.findMany).toHaveBeenCalledTimes(1);
      expect(
        prisma.invoiceLine.findMany.mock.calls[0]![0].where,
      ).not.toHaveProperty('invoice');
    });

    it('orders soonest due first and reads one page at a time', async () => {
      const { prisma, service } = build([row(1)]);
      await service.raiseFor(OWNER, T1);
      expect(prisma.vendorPayout.findMany.mock.calls[0]![0]).toMatchObject({
        orderBy: [{ dueOn: 'asc' }, { id: 'asc' }],
        take: PAYOUT_NOTICE_PAGE,
      });
    });
  });

  describe('tell', () => {
    it('writes nothing and reads no told notices when there is no due payout', async () => {
      const { prisma, service } = build([]);
      await service.raiseFor(OWNER, T1);
      expect(prisma.notification.findMany).not.toHaveBeenCalled();
      expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
    });

    it('skips a notice the person was already told, and checks only their own told rows', async () => {
      const own = line([
        { amount: 500_000, on: '2026-11-10' },
        { amount: 500_000, on: '2026-11-11' },
      ]);
      const { prisma, service } = build([row(1, { own: [own] })]);
      prisma.notification.findMany.mockResolvedValue([
        { documentKey: 'payout-due:p0001:2026-11-10' },
      ]);
      await service.raiseFor(OWNER, T1);
      expect(prisma.notification.findMany).toHaveBeenCalledWith({
        where: {
          userId: 'owner',
          documentKey: {
            in: ['payout-due:p0001:2026-11-10', 'payout-due:p0001:2026-11-11'],
          },
        },
        select: { documentKey: true },
      });
      expect(staff(prisma).map((n) => n.documentKey)).toEqual([
        'payout-due:p0001:2026-11-11',
      ]);
    });

    it('writes the kind and message of each notice with skipDuplicates', async () => {
      const { prisma, service } = build([row(1)]);
      await service.raiseFor(OWNER, T1);
      expect(
        prisma.notification.createManyAndReturn.mock.calls[0]![0],
      ).toMatchObject({
        skipDuplicates: true,
        data: [
          {
            userId: 'owner',
            kind: 'VENDOR_PAYOUT_DUE',
            documentKey: 'payout-due:p0001:2026-11-10',
            message:
              '₹50,000 of VPY-0001 to Deepa Staffing falls due on 17 Nov 2026: the client paid on 10 Nov 2026.',
          },
        ],
      });
    });

    it('writes nothing more for a payout whose notices were all told', async () => {
      const { prisma, service } = build([row(1)]);
      prisma.notification.findMany.mockResolvedValue([
        { documentKey: 'payout-due:p0001:2026-11-10' },
      ]);
      await service.raiseFor(OWNER, T1);
      expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
    });
  });
});

describe('payoutNotices money, gaps (r2-11)', () => {
  it('raises the owed amount and each part for a positive adjustment (a bonus)', () => {
    const bonus = payout({ adjustmentPaise: 500_000 });
    // Owed 5,500,000 paise, half released by each receipt.
    const messages = payoutNotices(bonus, '2026-11-17').map((n) => n.message);
    expect(messages).toHaveLength(2);
    for (const m of messages) expect(m).toContain('₹27,500 of VPY-0007');
    expect(vendorPayoutNotices(bonus, '2026-11-30')[0]!.message).toContain(
      '₹27,500',
    );
  });

  it('sizes a percent-of-CTC payout by the share of the fee paid, as a flat one (T-1756)', () => {
    const percent = payout({ kind: 'PERCENT_OF_CTC', basisPoints: 1000 });
    const expected = releaseSchedule(
      percent.amountPaise,
      percent.invoice!,
      percent.invoice!.receipts,
      percent,
    );
    // Half the invoice received releases half the payout; the full collection releases the rest.
    expect(expected.map((r) => r.releasedPaise)).toEqual([
      2_500_000, 2_500_000,
    ]);
    expect(payoutNotices(percent, '2026-11-17').map((n) => n.message)).toEqual(
      payoutNotices(payout(), '2026-11-17').map((n) => n.message),
    );
    expect(payoutNotices(percent, '2026-11-17')[0]!.message).toContain(
      '₹25,000',
    );
  });

  it('takes a credit note or write-off off both sides of the invoice', () => {
    const withOffset = payout({
      invoice: {
        totalPaise: 1_000_000,
        offsetPaise: 200_000,
        receipts: [
          { receivedOn: '2026-11-10', paise: 400_000 },
          { receivedOn: '2026-11-15', paise: 400_000 },
        ],
      },
    });
    // Due 800,000, collected 400,000 then 800,000: half of 5,000,000, then all of it.
    expect(
      payoutNotices(withOffset, '2026-11-17').map((n) => n.message),
    ).toEqual([
      expect.stringContaining('₹25,000 of VPY-0007'),
      expect.stringContaining('₹25,000 of VPY-0007'),
    ]);
    // Without the offset the first 400,000 of 1,000,000 releases only 40%.
    const noOffset = payout({
      invoice: { ...withOffset.invoice!, offsetPaise: 0 },
    });
    expect(payoutNotices(noOffset, '2026-11-17')[0]!.message).toContain(
      '₹20,000 of',
    );
  });

  it('writes paise with two decimals and grouping, and none for a whole rupee', () => {
    const whole = (owed: number) =>
      payout({
        amountPaise: owed,
        invoice: {
          totalPaise: 1_000_000,
          offsetPaise: 0,
          receipts: [{ receivedOn: '2026-11-10', paise: 1_000_000 }],
        },
      });
    expect(payoutNotices(whole(1_234_567), '2026-11-17')[0]!.message).toContain(
      '₹12,345.67 of',
    );
    expect(payoutNotices(whole(100), '2026-11-17')[0]!.message).toContain(
      '₹1 of',
    );
    expect(payoutNotices(whole(1), '2026-11-17')[0]!.message).toContain(
      '₹0.01 of',
    );
  });
});

describe('VendorPayoutNoticesService, paging and errors (r2-11)', () => {
  const dueRow = (n: number) => ({
    id: `p${String(n).padStart(4, '0')}`,
    code: n,
    vendorId: 'v1',
    vendor: { name: 'Deepa Staffing' },
    status: 'DUE',
    heldAt: null,
    needsClientPaid: true,
    kind: 'FLAT',
    basisPoints: null,
    amountPaise: 5_000_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    dueOn: new Date('2026-11-01T00:00:00Z'),
    seatEligibleOn: null,
    replacementEndsOn: null,
    events: [],
    liabilities: [],
    joining: {
      invoiceLines: [
        {
          id: 'line-1',
          invoice: {
            status: 'ISSUED',
            settledPaise: 0,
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
  const OWNER = { id: 'owner', agencyId: 'a', role: 'BOSS' } as const;
  const T1 = new Date('2026-11-12T06:00:00Z');
  const LATE = new Date('2026-11-20T06:00:00Z');

  function build(over: { vendorArchived?: boolean } = {}) {
    const prisma = {
      vendorPayout: {
        findFirst: vi.fn().mockResolvedValue({ id: 'p0001' }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      invoiceLine: linesSeen(),
      notification: {
        findMany: vi.fn().mockResolvedValue([]),
        createManyAndReturn: vi
          .fn()
          .mockImplementation(({ data }: { data: unknown[] }) =>
            Promise.resolve(data),
          ),
      },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      vendor: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'v1',
            agencyId: 'a',
            archivedAt: over.vendorArchived ? new Date('2026-11-01') : null,
            logins: [],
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
    return {
      prisma,
      service: new VendorPayoutNoticesService(
        prisma as unknown as PrismaService,
      ),
    };
  }

  it('stops at an empty page after a full one, and writes nothing for the empty page', async () => {
    const { prisma, service } = build();
    const full = Array.from({ length: PAYOUT_NOTICE_PAGE }, (_, i) =>
      dueRow(i),
    );
    prisma.vendorPayout.findMany
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce([]);
    await service.raiseFor(OWNER, T1);
    const reads = prisma.vendorPayout.findMany.mock.calls;
    expect(reads).toHaveLength(2);
    expect(reads[1]![0]).toMatchObject({
      cursor: { id: full[full.length - 1]!.id },
      skip: 1,
    });
    // One write for the first page; the empty page reads no told rows and writes nothing.
    expect(prisma.notification.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.notification.createManyAndReturn).toHaveBeenCalledTimes(1);
  });

  it('ends the staff walk cleanly when a full page of 100 people is followed by an empty one', async () => {
    const { prisma, service } = build();
    const people = Array.from({ length: 100 }, (_, i) => ({
      id: `u${String(i).padStart(3, '0')}`,
      role: 'TL',
      agencyId: 'a',
    }));
    prisma.user.findMany
      .mockResolvedValueOnce(people)
      .mockResolvedValueOnce([]);
    await expect(service.raiseDue(T1)).resolves.toBe(0);
    const calls = prisma.user.findMany.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1]![0]).toMatchObject({ cursor: { id: 'u099' }, skip: 1 });
  });

  it('lets a failing payout read reach the caller, and holds the retry back for the throttle window', async () => {
    const { prisma, service } = build();
    prisma.vendorPayout.findMany.mockRejectedValueOnce(new Error('db down'));
    await expect(service.raiseFor(OWNER, T1)).rejects.toThrow('db down');
    await service.raiseFor(OWNER, new Date('2026-11-12T06:00:10Z'));
    expect(prisma.vendorPayout.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('lets a failing write reach the caller of the sweep', async () => {
    const { prisma, service } = build();
    prisma.vendorPayout.findMany.mockResolvedValue([dueRow(1)]);
    prisma.vendorNotification.createManyAndReturn.mockRejectedValueOnce(
      new Error('write failed'),
    );
    await expect(service.raiseVendors(LATE)).rejects.toThrow('write failed');
  });

  it('writes no vendor reminder for an archived vendor', async () => {
    const { prisma, service } = build({ vendorArchived: true });
    prisma.vendorPayout.findMany.mockResolvedValue([dueRow(1)]);
    await expect(service.raiseVendors(LATE)).resolves.toBe(0);
    expect(
      prisma.vendorNotification.createManyAndReturn,
    ).not.toHaveBeenCalled();
  });

  it('writes a vendor reminder for an active vendor on the same row', async () => {
    const { prisma, service } = build();
    prisma.vendorPayout.findMany.mockResolvedValue([dueRow(1)]);
    await expect(service.raiseVendors(LATE)).resolves.toBe(1);
    expect(
      prisma.vendorNotification.createManyAndReturn.mock.calls[0]![0],
    ).toMatchObject({
      skipDuplicates: true,
      data: [
        {
          vendorId: 'v1',
          kind: 'VENDOR_PORTAL_PAYOUT_DUE',
          documentKey: 'vendor-payout-due:p0001:2026-11-10',
        },
      ],
    });
  });
});
