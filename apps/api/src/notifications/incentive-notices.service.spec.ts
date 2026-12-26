import { describe, expect, it, vi } from 'vitest';
import { replacementLines } from '../common/seat-invoice-line.js';
import { incentiveScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  IncentiveNoticesService,
  incentiveApprovedMessage,
  incentiveClientPaid,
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
  clientPaid: true,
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
  it('gives no overdue notice while the client has not paid: the earnings view counts it expected', () => {
    for (const status of ['PENDING', 'APPROVED'] as const) {
      expect(
        incentiveNotices(
          incentive({ status, clientPaid: false }),
          '2026-11-25',
        ),
      ).toEqual([]);
    }
  });
  it('still gives the overdue notice for a pending incentive the client paid for, once late', () => {
    expect(
      incentiveNotices(
        incentive({ status: 'PENDING', clientPaid: true }),
        '2026-11-21',
      ),
    ).toEqual([
      expect.objectContaining({
        kind: 'INCENTIVE_OVERDUE',
        key: incentiveOverdueKey('i1'),
      }),
    ]);
  });
  it('gives the overdue notice for a slab month (no joining) and a zero amount', () => {
    expect(
      incentiveNotices(
        incentive({ clientPaid: null, amountPaise: 0 }),
        '2026-11-21',
      ).map((n) => n.kind),
    ).toEqual(['INCENTIVE_OVERDUE']);
  });
  it('gives no due notice while the client has not paid: expected, from the lead time to the due day', () => {
    for (const day of ['2026-11-17', '2026-11-20']) {
      expect(incentiveNotices(incentive({ clientPaid: false }), day)).toEqual(
        [],
      );
    }
  });
  it('gives the due notice for a slab month and a receipt row (client paid) within the lead time', () => {
    for (const clientPaid of [null, true]) {
      expect(
        incentiveNotices(incentive({ clientPaid }), '2026-11-17').map(
          (n) => n.kind,
        ),
      ).toEqual(['INCENTIVE_DUE']);
    }
  });
  it('uses stable keys', () => {
    expect(incentiveDueKey('x')).toBe('incentive-due:x');
    expect(incentiveOverdueKey('x')).toBe('incentive-overdue:x');
  });
});

const line = (settledPaise: number, offsetPaise = 0) => ({
  invoice: { totalPaise: 100_000, settledPaise, offsetPaise },
});

describe('incentiveClientPaid (the earnings read)', () => {
  it('is true for a receipt row whatever the invoice', () => {
    expect(
      incentiveClientPaid({
        receiptOn: new Date('2026-11-10T00:00:00Z'),
        joining: { invoiceLines: [], submission: { invoiceLines: [] } },
      }),
    ).toBe(true);
  });
  it('is null for a slab row', () => {
    expect(incentiveClientPaid({ receiptOn: null, joining: null })).toBeNull();
  });
  it('is false when not invoiced, or invoiced and not paid in full', () => {
    expect(
      incentiveClientPaid({
        receiptOn: null,
        joining: { invoiceLines: [], submission: { invoiceLines: [] } },
      }),
    ).toBe(false);
    expect(
      incentiveClientPaid({
        receiptOn: null,
        joining: {
          invoiceLines: [line(99_999)],
          submission: { invoiceLines: [] },
        },
      }),
    ).toBe(false);
  });
  it('is false when credit notes cleared the invoice: nothing really owed was paid', () => {
    expect(
      incentiveClientPaid({
        receiptOn: null,
        joining: {
          invoiceLines: [line(100_000, 100_000)],
          submission: { invoiceLines: [] },
        },
      }),
    ).toBe(false);
  });
  it("is true when paid in full, on the joining's line or else the submission's", () => {
    expect(
      incentiveClientPaid({
        receiptOn: null,
        joining: {
          invoiceLines: [line(100_000)],
          submission: { invoiceLines: [] },
        },
      }),
    ).toBe(true);
    expect(
      incentiveClientPaid({
        receiptOn: null,
        joining: {
          invoiceLines: [],
          submission: { invoiceLines: [line(100_000)] },
        },
      }),
    ).toBe(true);
  });
  it('follows the invoice of the linked replacement when the dropped joiner was never billed (T-2533)', () => {
    const replacedBy = (settledPaise: number) => ({
      receiptOn: null,
      joining: {
        invoiceLines: [],
        submission: { invoiceLines: [] },
        replacementCases: [
          {
            replacementJoining: {
              invoiceLines: [line(settledPaise)],
              submission: { invoiceLines: [] },
            },
          },
        ],
      },
    });
    expect(incentiveClientPaid(replacedBy(100_000))).toBe(true);
    expect(incentiveClientPaid(replacedBy(99_999))).toBe(false);
  });
});

describe('incentiveApprovedMessage', () => {
  const base = {
    approverName: 'Deepa',
    code: 7,
    amountPaise: 500_000,
    ruleName: 'Per joining',
    month: '2026-11',
  };
  it('names the incentive, amount and candidate', () => {
    expect(
      incentiveApprovedMessage({
        ...base,
        candidate: { code: 12, name: 'Deepa K' },
      }),
    ).toBe(
      'Deepa approved your incentive INC-0007 of ₹5,000 for Deepa K (CAND-0012) (Per joining, November 2026).',
    );
  });
  it('reads apart for two candidates on the same rule and month', () => {
    const a = incentiveApprovedMessage({
      ...base,
      candidate: { code: 1, name: 'Deepa A' },
    });
    const b = incentiveApprovedMessage({
      ...base,
      code: 8,
      candidate: { code: 2, name: 'Deepa B' },
    });
    expect(a).not.toBe(b);
  });
  it('leaves the candidate out for a slab month', () => {
    expect(incentiveApprovedMessage({ ...base, candidate: null })).toBe(
      'Deepa approved your incentive INC-0007 of ₹5,000 (Per joining, November 2026).',
    );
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
    receiptOn: null,
    joining: null,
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

describe('IncentiveNoticesService.raiseDue (T-2435)', () => {
  const NOW = new Date('2026-11-19T06:00:00Z');
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'i1',
    code: 7,
    recipient: { name: 'Deepa' },
    ruleName: 'Per joining',
    month: new Date('2026-11-01T00:00:00Z'),
    amountPaise: 500_000,
    dueOn: new Date('2026-11-20T00:00:00Z'),
    status: 'APPROVED',
    heldAt: null,
    receiptOn: null,
    joining: null,
    ...over,
  });
  function build(
    over: {
      anyDue?: { id: string } | null;
      people?: { id: string; role: string; agencyId: string }[][];
      incentives?: ReturnType<typeof row>[];
      written?: number;
    } = {},
  ) {
    const pages = [
      ...(over.people ?? [[{ id: 'u1', role: 'BOSS', agencyId: 'a' }]]),
    ];
    const prisma = {
      incentive: {
        findFirst: vi
          .fn()
          .mockResolvedValue(
            over.anyDue === undefined ? { id: 'x' } : over.anyDue,
          ),
        findMany: vi.fn().mockResolvedValue(over.incentives ?? [row()]),
      },
      notification: {
        findMany: vi.fn().mockResolvedValue([]),
        createManyAndReturn: vi
          .fn()
          .mockImplementation(async (a: { data: unknown[] }) =>
            a.data.map((_, i) => ({ id: `n${i}` })),
          ),
      },
      user: {
        // The staff walk binds `role`; the delivery-rule lookup of `createNotifications` finds nobody extra.
        findMany: vi
          .fn()
          .mockImplementation(async (args: { where: { role?: unknown } }) =>
            args.where.role ? (pages.shift() ?? []) : [],
          ),
      },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    };
    return {
      prisma,
      service: new IncentiveNoticesService(prisma as unknown as PrismaService),
    };
  }
  const written = (prisma: ReturnType<typeof build>['prisma']) =>
    prisma.notification.createManyAndReturn.mock.calls.flatMap(
      (call) =>
        (
          call[0] as {
            data: { userId: string; kind: string; documentKey: string }[];
          }
        ).data,
    );

  it('reads nothing more when no incentive is due, and writes nothing', async () => {
    const { prisma, service } = build({ anyDue: null });
    expect(await service.raiseDue(NOW)).toBe(0);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.incentive.findMany).not.toHaveBeenCalled();
    expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('looks across agencies for a pending or approved, unheld incentive due within the lead time', async () => {
    const { prisma, service } = build({ anyDue: null });
    await service.raiseDue(NOW);
    expect(prisma.incentive.findFirst).toHaveBeenCalledWith({
      where: {
        status: { in: ['PENDING', 'APPROVED'] },
        heldAt: null,
        dueOn: { lte: new Date('2026-11-22T00:00:00Z') },
      },
      select: { id: true },
    });
  });

  it('pages active Owners, Accounts and Managers only, in id order', async () => {
    const { prisma, service } = build();
    await service.raiseDue(NOW);
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: {
        archivedAt: null,
        role: { in: ['BOSS', 'ACCOUNTS', 'MANAGER'] },
      },
      select: { id: true, role: true, agencyId: true },
      orderBy: { id: 'asc' },
      take: 100,
    });
  });

  it('walks every page of people with an id cursor and counts what it wrote', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({
      id: `u${String(i).padStart(3, '0')}`,
      role: 'MANAGER',
      agencyId: 'a',
    }));
    const { prisma, service } = build({
      people: [full, [{ id: 'z1', role: 'ACCOUNTS', agencyId: 'a' }]],
    });
    expect(await service.raiseDue(NOW)).toBe(101);
    const walks = prisma.user.findMany.mock.calls.filter(
      (call) => call[0].where.role,
    );
    expect(walks).toHaveLength(2);
    expect(walks[0]?.[0]).not.toHaveProperty('cursor');
    expect(walks[1]?.[0]).toMatchObject({ cursor: { id: 'u099' }, skip: 1 });
  });

  it('writes with no bell throttle: a second call inside a minute still runs', async () => {
    const { prisma, service } = build({
      people: [
        [{ id: 'u1', role: 'BOSS', agencyId: 'a' }],
        [{ id: 'u1', role: 'BOSS', agencyId: 'a' }],
      ],
    });
    await service.raiseDue(NOW);
    await service.raiseDue(new Date(NOW.getTime() + 5_000));
    expect(prisma.incentive.findMany).toHaveBeenCalledTimes(2);
  });

  it('does not use the bell throttle of raiseFor either way round', async () => {
    const { prisma, service } = build();
    await service.raiseFor({ id: 'u1', agencyId: 'a', role: 'BOSS' }, NOW);
    await service.raiseDue(NOW);
    expect(prisma.incentive.findMany).toHaveBeenCalledTimes(2);
  });

  it('runs each person through their own incentiveScope and never their own incentive', async () => {
    const person = { id: 'm1', role: 'MANAGER', agencyId: 'agency-1' } as const;
    const { prisma, service } = build({ people: [[person]] });
    await service.raiseDue(NOW);
    const where = prisma.incentive.findMany.mock.calls[0]?.[0].where;
    expect(where.AND[0]).toEqual(incentiveScope(person));
    expect(where.AND[1]).toEqual({ recipientId: { not: 'm1' } });
  });

  it('tells an Accounts person only about approved incentives of their agency, through incentiveScope', async () => {
    const person = {
      id: 'a1',
      role: 'ACCOUNTS',
      agencyId: 'agency-1',
    } as const;
    const { prisma, service } = build({ people: [[person]] });
    await service.raiseDue(NOW);
    const where = prisma.incentive.findMany.mock.calls[0]?.[0].where;
    expect(where.AND[0]).toEqual({
      recipient: { agencyId: 'agency-1' },
      status: { in: ['APPROVED', 'PAID'] },
    });
    // A pending incentive is outside the scope, so the unheld pending or approved filter leaves approved ones only.
    expect(where.AND[2]).toMatchObject({
      status: { in: ['PENDING', 'APPROVED'] },
      heldAt: null,
    });
  });

  it('writes each key once per person: skipDuplicates, and nobody is told twice of what they have', async () => {
    const boss = [{ id: 'u1', role: 'BOSS', agencyId: 'a' }];
    const { prisma, service } = build({ people: [boss, boss] });
    prisma.notification.findMany.mockResolvedValue([
      { documentKey: incentiveDueKey('i1') },
    ]);
    expect(await service.raiseDue(NOW)).toBe(0);
    prisma.notification.findMany.mockResolvedValue([]);
    expect(await service.raiseDue(NOW)).toBe(1);
    expect(
      prisma.notification.createManyAndReturn.mock.calls.at(-1)?.[0],
    ).toMatchObject({
      skipDuplicates: true,
    });
    expect(written(prisma)).toEqual([
      expect.objectContaining({
        userId: 'u1',
        kind: 'INCENTIVE_DUE',
        documentKey: incentiveDueKey('i1'),
      }),
    ]);
  });

  it('returns the count written across people', async () => {
    const { service } = build({
      people: [
        [
          { id: 'u1', role: 'BOSS', agencyId: 'a' },
          { id: 'u2', role: 'ACCOUNTS', agencyId: 'a' },
        ],
      ],
    });
    expect(await service.raiseDue(NOW)).toBe(2);
  });

  const lateDay = new Date('2026-11-25T06:00:00Z');
  const invoiced = (settledPaise: number) => ({
    invoiceLines: [
      { invoice: { totalPaise: 100_000, settledPaise, offsetPaise: 0 } },
    ],
    submission: { invoiceLines: [] },
  });

  it('reads the client invoice lines as the earnings view does, live issued lines only', async () => {
    const { prisma, service } = build();
    await service.raiseDue(NOW);
    const select = prisma.incentive.findMany.mock.calls[0]?.[0].select;
    const lineArgs = {
      where: { archivedAt: null, invoice: { status: 'ISSUED' as const } },
      select: {
        invoice: {
          select: { totalPaise: true, settledPaise: true, offsetPaise: true },
        },
      },
      take: 1,
    };
    expect(select.receiptOn).toBe(true);
    expect(select.joining).toEqual({
      select: {
        invoiceLines: lineArgs,
        submission: { select: { invoiceLines: lineArgs } },
        replacementCases: replacementLines(lineArgs),
      },
    });
  });

  it('writes no overdue notice for a past-due incentive whose client has not paid (expected)', async () => {
    for (const joining of [invoiced(50_000), invoiced(0)]) {
      const { prisma, service } = build({
        incentives: [row({ status: 'PENDING', joining })],
      });
      expect(await service.raiseDue(lateDay)).toBe(0);
      expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
    }
    const notInvoiced = build({
      incentives: [
        row({
          joining: { invoiceLines: [], submission: { invoiceLines: [] } },
        }),
      ],
    });
    expect(await notInvoiced.service.raiseDue(lateDay)).toBe(0);
  });

  it('writes the overdue notice once to the Owner when the client paid and the incentive is late', async () => {
    const { prisma, service } = build({
      incentives: [row({ status: 'PENDING', joining: invoiced(100_000) })],
    });
    expect(await service.raiseDue(lateDay)).toBe(1);
    expect(written(prisma)).toEqual([
      expect.objectContaining({
        userId: 'u1',
        kind: 'INCENTIVE_OVERDUE',
        documentKey: incentiveOverdueKey('i1'),
      }),
    ]);
    const again = build({
      incentives: [row({ status: 'PENDING', joining: invoiced(100_000) })],
    });
    again.prisma.notification.findMany.mockResolvedValue([
      { documentKey: incentiveOverdueKey('i1') },
    ]);
    expect(await again.service.raiseDue(lateDay)).toBe(0);
  });

  it('writes no due notice within the lead time while the client has not paid, and one once it has', async () => {
    const unpaid = build({ incentives: [row({ joining: invoiced(50_000) })] });
    expect(await unpaid.service.raiseDue(NOW)).toBe(0);
    expect(
      unpaid.prisma.notification.createManyAndReturn,
    ).not.toHaveBeenCalled();
    const paid = build({ incentives: [row({ joining: invoiced(100_000) })] });
    expect(await paid.service.raiseDue(NOW)).toBe(1);
    expect(written(paid.prisma)).toEqual([
      expect.objectContaining({
        userId: 'u1',
        kind: 'INCENTIVE_DUE',
        documentKey: incentiveDueKey('i1'),
      }),
    ]);
  });

  it('writes the overdue notice for a late receipt row whatever the invoice', async () => {
    const { prisma, service } = build({
      incentives: [
        row({
          receiptOn: new Date('2026-11-10T00:00:00Z'),
          joining: invoiced(10_000),
        }),
      ],
    });
    expect(await service.raiseDue(lateDay)).toBe(1);
    expect(written(prisma).map((n) => n.kind)).toEqual(['INCENTIVE_OVERDUE']);
  });

  it('gives nothing for a held incentive and skips a person whose role is not told', async () => {
    const held = build({ incentives: [row({ heldAt: new Date(NOW) })] });
    expect(await held.service.raiseDue(NOW)).toBe(0);
    const tl = build({ people: [[{ id: 't1', role: 'TL', agencyId: 'a' }]] });
    expect(await tl.service.raiseDue(NOW)).toBe(0);
    expect(tl.prisma.incentive.findMany).not.toHaveBeenCalled();
  });
});
