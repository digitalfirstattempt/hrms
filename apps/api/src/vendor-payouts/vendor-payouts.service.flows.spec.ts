import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { vi } from 'vitest';
import { vendorPayoutScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LEFT_JOINED_REASON, PAYOUT_CHANGED } from './payout-sync.js';
import { LIABILITY_TO_RECORD_WHERE } from './payout-liability.js';
import { VendorPayoutsService } from './vendor-payouts.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const owner = { agencyId: AGENCY, id: 'owner1', role: 'BOSS' as const };
const accounts = { agencyId: AGENCY, id: 'acc1', role: 'ACCOUNTS' as const };
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const };
/** 13 Oct 2026 India. */
const NOW = new Date('2026-10-13T06:00:00Z');
const d = (day: string) => new Date(`${day}T00:00:00Z`);

type Locked = {
  status: string;
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
  dueOn: Date;
  approvedAt: Date | null;
  heldAt: Date | null;
};
const LOCKED: Locked = {
  status: 'DUE',
  amountPaise: 100_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  dueOn: d('2026-10-01'),
  approvedAt: new Date('2026-10-12T06:00:00Z'),
  heldAt: null,
};

/** Eligibility facts: due long ago, no replacement period, client invoice paid, no open liability. */
const FACTS = (clientPaid = true, liabilities: object[] = []) => ({
  status: 'DUE',
  dueOn: d('2026-10-01'),
  replacementEndsOn: null,
  seatEligibleOn: null,
  needsClientPaid: true,
  liabilities,
  joining: {
    _count: { invoiceLines: clientPaid ? 1 : 0 },
    submission: { _count: { invoiceLines: 0 } },
  },
});

function payoutRow(over: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    code: 12,
    vendor: { id: 'v1', code: 5, name: 'Acme' },
    joining: {
      joiningDate: d('2026-09-01'),
      invoiceLines: [] as object[],
      _count: { invoiceLines: 1 },
      submission: {
        candidate: { id: 'c1', code: 7, name: 'Deepa' },
        invoiceLines: [] as object[],
        _count: { invoiceLines: 0 },
      },
    },
    agreement: null as { version: number } | null,
    kind: 'FLAT',
    basisPoints: null,
    flatPaise: 100_000,
    ctcPaise: null,
    amountPaise: 100_000,
    adjustmentPaise: 0,
    paidPaise: 0,
    dueOn: d('2026-10-01'),
    replacementEndsOn: null,
    seatEligibleOn: null,
    needsClientPaid: true,
    droppedInPeriodOn: null,
    status: 'DUE',
    paidOn: null,
    method: null,
    reference: null,
    tdsPaise: null,
    vendorInvoiceNo: null,
    paidBy: null,
    cancelledReason: null,
    liabilities: [] as object[],
    _count: { liabilities: 0 },
    approvedAt: null as Date | null,
    approvedBy: null,
    heldAt: null as Date | null,
    heldBy: null,
    holdReason: null,
    createdAt: new Date('2026-09-02T00:00:00Z'),
    ...over,
  };
}

function build(
  locked: Partial<Locked> = {},
  facts: object = FACTS(),
  first: object | null = { status: 'DUE' },
) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ ...LOCKED, ...locked }]),
    vendor: {
      findUnique: vi.fn().mockResolvedValue({ verificationStatus: 'APPROVED' }),
    },
    invoice: { fields: {} },
    joining: { count: vi.fn().mockResolvedValue(1) },
    vendorPayout: {
      findUniqueOrThrow: vi.fn().mockResolvedValue(facts),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
      aggregate: vi.fn().mockResolvedValue({
        _count: { _all: 0 },
        _sum: { amountPaise: null, adjustmentPaise: null, paidPaise: null },
      }),
    },
    vendorPayoutPayment: {
      create: vi.fn().mockResolvedValue({ id: 'pay1' }),
      aggregate: vi.fn().mockResolvedValue({ _sum: { tdsPaise: 0 } }),
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    vendorPayoutEvent: { create: vi.fn().mockResolvedValue({}) },
    vendorPayoutAdjustment: { create: vi.fn().mockResolvedValue({}) },
    vendorPayoutLiability: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const prisma = {
    invoice: { fields: {} },
    vendorPayout: { findFirst: vi.fn() },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  prisma.vendorPayout.findFirst
    .mockResolvedValueOnce(first)
    .mockResolvedValue(payoutRow());
  return {
    svc: new VendorPayoutsService(prisma as unknown as PrismaService),
    tx,
    prisma,
  };
}

const kinds = (tx: ReturnType<typeof build>['tx']) =>
  tx.vendorPayoutEvent.create.mock.calls.map(
    (c) => (c[0] as { data: { kind: string } }).data.kind,
  );

describe('VendorPayoutsService.list', () => {
  const query = { page: 1, pageSize: 20 };

  it('applies the scope and every filter, and reads the page and four totals in one snapshot', async () => {
    const { svc, tx, prisma } = build();
    await svc.list(
      manager,
      {
        ...query,
        vendorId: 'v1',
        eligibility: 'ELIGIBLE',
        approval: 'APPROVED',
        status: 'DUE',
        liabilityToRecord: true,
        q: 'dee',
      },
      NOW,
    );
    const where = (
      tx.vendorPayout.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }
    ).where;
    const contains = { contains: 'dee', mode: 'insensitive' };
    expect(where.AND[0]).toEqual(vendorPayoutScope(manager));
    expect(where.AND[1]).toEqual({ vendorId: 'v1' });
    expect(where.AND).toHaveLength(7);
    expect(where.AND[4]).toEqual({ status: 'DUE' });
    expect(where.AND[5]).toBe(LIABILITY_TO_RECORD_WHERE);
    expect(where.AND[6]).toEqual({
      OR: [
        { vendor: { name: contains } },
        { joining: { submission: { candidate: { name: contains } } } },
        { payments: { some: { reference: contains, reversedAt: null } } },
      ],
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: 'RepeatableRead' }),
    );
    expect(tx.vendorPayout.count).toHaveBeenCalledWith({ where });
  });

  it('adds only the scope when no filter is given', async () => {
    const { svc, tx } = build();
    await svc.list(owner, query, NOW);
    const where = (
      tx.vendorPayout.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }
    ).where;
    expect(where.AND).toHaveLength(1);
  });

  it('shows a due payout with the client invoice from the joining line, eligible and not yet approved', async () => {
    const { svc, tx } = build();
    tx.vendorPayout.findMany.mockResolvedValue([
      payoutRow({
        agreement: { version: 3 },
        joining: {
          joiningDate: d('2026-09-01'),
          invoiceLines: [
            {
              invoice: {
                id: 'inv1',
                number: 'FA/26-27/0001',
                status: 'ISSUED',
                dueDate: d('2026-10-05'),
                totalPaise: 100_000,
                settledPaise: 0,
              },
            },
          ],
          _count: { invoiceLines: 1 },
          submission: {
            candidate: { id: 'c1', code: 7, name: 'Deepa' },
            invoiceLines: [],
            _count: { invoiceLines: 0 },
          },
        },
      }),
    ]);
    const page = await svc.list(accounts, query, NOW);
    const row = page.items[0];
    expect(row).toMatchObject({
      agreementVersion: 3,
      joiningDate: '2026-09-01',
      dueOn: '2026-10-01',
      replacementEndsOn: null,
      outstandingPaise: 100_000,
      eligibility: 'ELIGIBLE',
      approvedAt: null,
      heldAt: null,
      createdAt: '2026-09-02T00:00:00.000Z',
      liabilityToRecord: false,
      liability: null,
    });
    expect(row?.invoice).toMatchObject({ id: 'inv1', number: 'FA/26-27/0001' });
    expect(row?.invoice?.standing).toBe('OVERDUE');
  });

  it('takes the invoice from the selection line when the joining has none', async () => {
    const { svc, tx } = build();
    tx.vendorPayout.findMany.mockResolvedValue([
      payoutRow({
        joining: {
          joiningDate: d('2026-09-01'),
          invoiceLines: [],
          _count: { invoiceLines: 0 },
          submission: {
            candidate: { id: 'c1', code: 7, name: 'Deepa' },
            invoiceLines: [
              {
                invoice: {
                  id: 'inv2',
                  number: 'FA/26-27/0002',
                  status: 'ISSUED',
                  dueDate: d('2026-12-01'),
                  totalPaise: 100,
                  settledPaise: 100,
                },
              },
            ],
            _count: { invoiceLines: 1 },
          },
        },
      }),
    ]);
    const page = await svc.list(accounts, query, NOW);
    expect(page.items[0]?.invoice).toMatchObject({ id: 'inv2', standing: 'PAID' });
  });

  it('is blocked while the client has not paid, and shows no outstanding for a cancelled payout', async () => {
    const { svc, tx } = build();
    const unpaid = {
      joiningDate: d('2026-09-01'),
      invoiceLines: [],
      _count: { invoiceLines: 0 },
      submission: {
        candidate: { id: 'c1', code: 7, name: 'Deepa' },
        invoiceLines: [],
        _count: { invoiceLines: 0 },
      },
    };
    tx.vendorPayout.findMany.mockResolvedValue([
      payoutRow({ joining: unpaid }),
      payoutRow({ id: 'p2', status: 'CANCELLED', joining: unpaid }),
    ]);
    const page = await svc.list(accounts, query, NOW);
    expect(page.items[0]?.eligibility).toBe('BLOCKED');
    expect(page.items[0]?.blockedBy).toContain('CLIENT_NOT_PAID');
    expect(page.items[1]?.outstandingPaise).toBe(0);
  });

  it('shows the live liability with its open claw-back, and flags a drop with no liability to record', async () => {
    const { svc, tx } = build();
    tx.vendorPayout.findMany.mockResolvedValue([
      payoutRow({
        liabilities: [
          {
            id: 'l1',
            reason: 'DROPOUT',
            status: 'APPROVED',
            amountPaise: 40_000,
            clawbackPaise: 15_000,
            recoveredAt: null,
          },
        ],
        _count: { liabilities: 1 },
      }),
      payoutRow({
        id: 'p2',
        liabilities: [
          {
            id: 'l2',
            reason: 'REPLACED',
            status: 'PROPOSED',
            amountPaise: 10_000,
            clawbackPaise: null,
            recoveredAt: new Date('2026-10-02T00:00:00Z'),
          },
        ],
        _count: { liabilities: 1 },
      }),
      payoutRow({ id: 'p3', droppedInPeriodOn: d('2026-10-05') }),
      payoutRow({ id: 'p4', droppedInPeriodOn: d('2026-10-05'), status: 'CANCELLED' }),
    ]);
    const page = await svc.list(accounts, query, NOW);
    expect(page.items[0]?.liability).toEqual({
      id: 'l1',
      reason: 'DROPOUT',
      status: 'APPROVED',
      amountPaise: 40_000,
      clawbackOpenPaise: 15_000,
    });
    expect(page.items[1]?.liability?.clawbackOpenPaise).toBe(0);
    // a proposed liability blocks the commission
    expect(page.items[1]?.blockedBy).toContain('LIABILITY_OPEN');
    expect(page.items.map((i) => i.liabilityToRecord)).toEqual([false, false, true, false]);
    expect(page.items[2]?.droppedInPeriodOn).toBe('2026-10-05');
  });
});

describe('VendorPayoutsService.markPaid guards under the lock', () => {
  const dto = { paidOn: '2026-10-13', method: 'UPI' as const };
  const joiningRow = {
    status: 'DUE',
    vendorId: 'v1',
    joining: { joiningDate: d('2026-10-01') },
  };

  it('refuses a payout on hold', async () => {
    const { svc, tx } = build({ heldAt: new Date() }, FACTS(), joiningRow);
    await expect(svc.markPaid(accounts, 'p1', dto, NOW)).rejects.toThrow(
      'on hold',
    );
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
  });

  it('refuses a payout that is not approved yet', async () => {
    const { svc } = build({ approvedAt: null }, FACTS(), joiningRow);
    await expect(svc.markPaid(accounts, 'p1', dto, NOW)).rejects.toThrow(
      'not approved yet',
    );
  });

  it('refuses a payout that is not eligible and names why, when no override reason is given', async () => {
    const { svc } = build({}, FACTS(false), joiningRow);
    await expect(svc.markPaid(accounts, 'p1', dto, NOW)).rejects.toThrow(
      /can't be paid yet: .*client/i,
    );
  });

  it('refuses a not-yet-due payout with the due-day sentence', async () => {
    const { svc } = build(
      { dueOn: d('2026-12-01') },
      { ...FACTS(), dueOn: d('2026-12-01') },
      joiningRow,
    );
    await expect(svc.markPaid(accounts, 'p1', dto, NOW)).rejects.toThrow(
      'its due day or replacement period has not ended',
    );
  });

  it('refuses an override from anyone but the Owner with 403', async () => {
    const { svc } = build({}, FACTS(false), joiningRow);
    await expect(
      svc.markPaid(accounts, 'p1', { ...dto, overrideReason: 'Agreed' }, NOW),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets the Owner pay an ineligible payout with the override reason on the PAID event', async () => {
    const { svc, tx } = build({}, FACTS(false), joiningRow);
    await svc.markPaid(owner, 'p1', { ...dto, overrideReason: 'Agreed' }, NOW);
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'PAID',
        note: 'Eligibility override: Agreed',
      }),
      select: { id: true },
    });
  });

  it('ignores an override reason on an eligible payout', async () => {
    const { svc, tx } = build({}, FACTS(), joiningRow);
    await svc.markPaid(accounts, 'p1', { ...dto, overrideReason: 'x' }, NOW);
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'PAID', note: null }),
      select: { id: true },
    });
  });

  it('refuses when nothing is owed any more', async () => {
    const { svc } = build({ paidPaise: 100_000 }, FACTS(), joiningRow);
    await expect(svc.markPaid(accounts, 'p1', dto, NOW)).rejects.toThrow(
      'Nothing is owed on this payout.',
    );
  });

  it('writes a part payment note with the reference and the override, adding the TDS total only when settled', async () => {
    const { svc, tx } = build({}, FACTS(false), joiningRow);
    await svc.markPaid(
      owner,
      'p1',
      {
        ...dto,
        amountPaise: 40_000,
        tdsPaise: 4_000,
        reference: 'UTR7',
        overrideReason: 'Agreed',
      },
      NOW,
    );
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { paidPaise: 40_000 },
      select: { id: true },
    });
    expect(tx.vendorPayoutPayment.aggregate).not.toHaveBeenCalled();
    const note = (
      tx.vendorPayoutEvent.create.mock.calls[0]![0] as { data: { note: string; kind: string } }
    ).data;
    expect(note.kind).toBe('PART_PAID');
    expect(note.note).toContain(', ref UTR7');
    expect(note.note).toContain('. Eligibility override: Agreed');
  });

  it('sums the TDS of every live payment onto the payout when the last payment settles it', async () => {
    const { svc, tx } = build({ paidPaise: 60_000 }, FACTS(), joiningRow);
    tx.vendorPayoutPayment.aggregate.mockResolvedValue({ _sum: { tdsPaise: null } });
    await svc.markPaid(
      accounts,
      'p1',
      { ...dto, vendorInvoiceNo: 'V-9', reference: 'R' },
      NOW,
    );
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: {
        paidPaise: 100_000,
        status: 'PAID',
        paidOn: d('2026-10-13'),
        method: 'UPI',
        reference: 'R',
        tdsPaise: 0,
        vendorInvoiceNo: 'V-9',
        paidById: 'acc1',
      },
      select: { id: true },
    });
  });
});

describe('VendorPayoutsService.reverse extras', () => {
  const head = {
    status: 'PAID',
    paidPaise: 100_000,
    joiningId: 'j1',
    joining: { submissionId: 's1' },
  };
  const payment = { id: 'pay1', amountPaise: 100_000, reversedAt: null };

  it('refuses while a claw-back is still to recover', async () => {
    const { svc, tx } = build({ status: 'PAID', paidPaise: 100_000 }, FACTS(), head);
    tx.vendorPayoutPayment.findFirst.mockResolvedValue(payment);
    tx.vendorPayoutLiability.findFirst.mockResolvedValue({ id: 'l1' });
    await expect(svc.reverse(accounts, 'p1', 'oops', NOW)).rejects.toThrow(
      'claw-back still to recover',
    );
    expect(tx.vendorPayoutPayment.updateMany).not.toHaveBeenCalled();
  });

  it('is a 409 "changed" when no payment is in force and none was named', async () => {
    const { svc, tx } = build({ status: 'PAID', paidPaise: 100_000 }, FACTS(), head);
    tx.vendorPayoutPayment.findFirst.mockResolvedValue(null);
    await expect(svc.reverse(accounts, 'p1', 'oops', NOW)).rejects.toThrow(
      PAYOUT_CHANGED,
    );
  });

  it('refuses a named payment that is already reversed', async () => {
    const { svc, tx } = build({ status: 'PAID', paidPaise: 100_000 }, FACTS(), head);
    tx.vendorPayoutPayment.findFirst.mockResolvedValue({
      ...payment,
      reversedAt: new Date(),
    });
    await expect(
      svc.reverse(accounts, 'p1', 'oops', NOW, 'pay1'),
    ).rejects.toThrow('already reversed');
    expect(tx.vendorPayoutPayment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'pay1', payoutId: 'p1' } }),
    );
  });

  it('is a 409 when the payment was reversed by someone else a moment ago', async () => {
    const { svc, tx } = build({ status: 'PAID', paidPaise: 100_000 }, FACTS(), head);
    tx.vendorPayoutPayment.findFirst.mockResolvedValue(payment);
    tx.vendorPayoutPayment.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.reverse(accounts, 'p1', 'oops', NOW)).rejects.toThrow(
      PAYOUT_CHANGED,
    );
  });

  it('is a 409 when the payout moved while its payment was being reversed', async () => {
    const { svc, tx } = build({ status: 'PAID', paidPaise: 100_000 }, FACTS(), head);
    tx.vendorPayoutPayment.findFirst.mockResolvedValue(payment);
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.reverse(accounts, 'p1', 'oops', NOW)).rejects.toThrow(
      PAYOUT_CHANGED,
    );
  });

  it('takes the approval back when a paid, approved payout comes back to due, then cancels it if the candidate left Joined', async () => {
    const { svc, tx } = build(
      { status: 'PAID', paidPaise: 100_000, approvedAt: new Date('2026-10-12T00:00:00Z') },
      FACTS(),
      head,
    );
    tx.vendorPayoutPayment.findFirst.mockResolvedValue(payment);
    tx.joining.count.mockResolvedValue(0);
    await svc.reverse(accounts, 'p1', 'Wrong account', NOW);
    expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', status: 'PAID', paidPaise: 100_000 },
      data: expect.objectContaining({
        paidPaise: 0,
        status: 'DUE',
        approvedAt: null,
        approvedById: null,
      }),
    });
    expect(kinds(tx)).toEqual(['REVERSED', 'APPROVAL_REVOKED', 'CANCELLED']);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { status: 'CANCELLED', cancelledReason: LEFT_JOINED_REASON },
      select: { id: true },
    });
  });

  it('keeps the approval of a part-paid payout (status already due) when one payment is reversed', async () => {
    const { svc, tx } = build(
      { status: 'DUE', paidPaise: 100_000, approvedAt: new Date() },
      FACTS(),
      { ...head, status: 'DUE' },
    );
    tx.vendorPayoutPayment.findFirst.mockResolvedValue({ ...payment, amountPaise: 40_000 });
    await svc.reverse(accounts, 'p1', 'x', NOW);
    const data = (
      tx.vendorPayout.updateMany.mock.calls[0]![0] as { data: Record<string, unknown> }
    ).data;
    expect(data).not.toHaveProperty('approvedAt');
    expect(kinds(tx)).toEqual(['PART_REVERSED']);
    expect(tx.joining.count).not.toHaveBeenCalled();
  });
});

describe('VendorPayoutsService.adjust extras', () => {
  it('refuses an adjustment that makes the payout larger than the limit', async () => {
    const { svc } = build();
    await expect(
      svc.adjust(accounts, 'p1', { amountPaise: 2_147_400_000, reason: 'x' }, NOW),
    ).rejects.toThrow('too large');
  });

  it('writes an APPROVAL_REVOKED event first when an approved payout is adjusted, and signs the ADJUSTED note', async () => {
    const { svc, tx } = build({ approvedAt: new Date() });
    await svc.adjust(accounts, 'p1', { amountPaise: -2_500, reason: 'Short' }, NOW);
    expect(kinds(tx)).toEqual(['APPROVAL_REVOKED', 'ADJUSTED']);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { adjustmentPaise: -2_500, approvedAt: null, approvedById: null },
      select: { id: true },
    });
    const note = (
      tx.vendorPayoutEvent.create.mock.calls[1]![0] as { data: { note: string } }
    ).data.note;
    expect(note).toMatch(/^-.*25.*: Short$/);
  });

  it('prefixes a positive adjustment with a plus and writes no revoke event for an unapproved payout', async () => {
    const { svc, tx } = build({ approvedAt: null });
    await svc.adjust(accounts, 'p1', { amountPaise: 500, reason: 'Bonus' }, NOW);
    expect(kinds(tx)).toEqual(['ADJUSTED']);
    expect(
      (tx.vendorPayoutEvent.create.mock.calls[0]![0] as { data: { note: string } }).data.note,
    ).toMatch(/^\+/);
  });

  it('is a 409 when the payout stopped being due under the lock', async () => {
    const { svc } = build({ status: 'PAID' });
    await expect(
      svc.adjust(accounts, 'p1', { amountPaise: 1, reason: 'x' }, NOW),
    ).rejects.toThrow(PAYOUT_CHANGED);
  });
});

describe('VendorPayoutsService approval steps', () => {
  it('answers 404 outside the scope', async () => {
    const { svc } = build({}, FACTS(), null);
    await expect(svc.release(manager, 'p1', NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each([
    ['PAID', 'is paid, so it needs no approval'],
    ['CANCELLED', 'is cancelled, so it needs no approval'],
  ])('refuses any step on a %s payout', async (status, text) => {
    const { svc } = build({}, FACTS(), { status });
    await expect(svc.hold(manager, 'p1', { reason: 'x' }, NOW)).rejects.toThrow(text);
  });

  it('is a 409 when the payout stopped being due under the lock', async () => {
    const { svc } = build({ status: 'PAID' });
    await expect(svc.release(manager, 'p1', NOW)).rejects.toThrow(PAYOUT_CHANGED);
  });

  it('approves an eligible payout with who and when and no note', async () => {
    const { svc, tx } = build({ approvedAt: null });
    await svc.approve(manager, 'p1', NOW);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { approvedAt: NOW, approvedById: 'mgr1' },
      select: { id: true },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: {
        payoutId: 'p1',
        kind: 'APPROVED',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: null,
        byId: 'mgr1',
      },
      select: { id: true },
    });
  });

  it('refuses to approve a payout on hold or already approved', async () => {
    const held = build({ heldAt: new Date(), approvedAt: null });
    await expect(held.svc.approve(manager, 'p1', NOW)).rejects.toThrow('on hold');
    const approved = build();
    await expect(approved.svc.approve(manager, 'p1', NOW)).rejects.toThrow(
      'already approved',
    );
  });

  it('refuses a Manager approving an ineligible payout, and lets the Owner with a reason', async () => {
    const blocked = build({ approvedAt: null }, FACTS(false));
    await expect(blocked.svc.approve(manager, 'p1', NOW)).rejects.toThrow(
      "can't be approved yet",
    );
    const withReason = build({ approvedAt: null }, FACTS(false));
    await expect(
      withReason.svc.approve(manager, 'p1', NOW, { overrideReason: 'ok' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const boss = build({ approvedAt: null }, FACTS(false));
    await boss.svc.approve(owner, 'p1', NOW, { overrideReason: 'Client agreed' });
    expect(boss.tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ note: 'Eligibility override: Client agreed' }),
      select: { id: true },
    });
  });

  it('revokes only an approval that exists, with the reason on the event', async () => {
    const none = build({ approvedAt: null });
    await expect(
      none.svc.revokeApproval(manager, 'p1', { reason: 'x' }, NOW),
    ).rejects.toThrow('not approved');
    const ok = build();
    await ok.svc.revokeApproval(manager, 'p1', { reason: 'Wrong amount' }, NOW);
    expect(ok.tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { approvedAt: null, approvedById: null },
      select: { id: true },
    });
    expect(ok.tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'APPROVAL_REVOKED', note: 'Wrong amount' }),
      select: { id: true },
    });
  });

  it('holds a payout, clearing its approval, once only', async () => {
    const twice = build({ heldAt: new Date() });
    await expect(
      twice.svc.hold(manager, 'p1', { reason: 'x' }, NOW),
    ).rejects.toThrow('already on hold');
    const ok = build();
    await ok.svc.hold(manager, 'p1', { reason: 'Dispute' }, NOW);
    expect(ok.tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: {
        approvedAt: null,
        approvedById: null,
        heldAt: NOW,
        heldById: 'mgr1',
        holdReason: 'Dispute',
      },
      select: { id: true },
    });
  });

  it('releases only a payout that is on hold and never approves it', async () => {
    const free = build();
    await expect(free.svc.release(manager, 'p1', NOW)).rejects.toThrow('not on hold');
    const ok = build({ heldAt: new Date() });
    await ok.svc.release(manager, 'p1', NOW);
    expect(ok.tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { heldAt: null, heldById: null, holdReason: null },
      select: { id: true },
    });
  });
});

describe('VendorPayoutsService.ledger', () => {
  it('answers 404 outside the scope', async () => {
    const { svc } = build({}, FACTS(), null);
    await expect(svc.ledger(manager, 'p1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lists payments, adjustments and liabilities with ISO times and the pay day as a date', async () => {
    const { svc, prisma } = build();
    prisma.vendorPayout.findFirst.mockReset();
    prisma.vendorPayout.findFirst.mockResolvedValue({
      payments: [
        {
          id: 'pay1',
          amountPaise: 50_000,
          tdsPaise: 500,
          paidOn: d('2026-10-05'),
          method: 'UPI',
          reference: 'R',
          vendorInvoiceNo: null,
          paidBy: { id: 'acc1', name: 'A' },
          createdAt: new Date('2026-10-05T10:00:00Z'),
          reversedAt: null,
          reversedBy: null,
          reversalReason: null,
        },
        {
          id: 'pay2',
          amountPaise: 1,
          tdsPaise: 0,
          paidOn: d('2026-10-06'),
          method: 'UPI',
          reference: null,
          vendorInvoiceNo: null,
          paidBy: { id: 'acc1', name: 'A' },
          createdAt: new Date('2026-10-06T10:00:00Z'),
          reversedAt: new Date('2026-10-07T10:00:00Z'),
          reversedBy: { id: 'acc1', name: 'A' },
          reversalReason: 'Mistake',
        },
      ],
      adjustments: [
        {
          id: 'a1',
          amountPaise: -100,
          reason: 'Short',
          by: { id: 'acc1', name: 'A' },
          createdAt: new Date('2026-10-04T10:00:00Z'),
        },
      ],
      liabilities: [],
    });
    const out = await svc.ledger(accounts, 'p1');
    expect(out.payments.map((p) => [p.paidOn, p.createdAt, p.reversedAt])).toEqual([
      ['2026-10-05', '2026-10-05T10:00:00.000Z', null],
      ['2026-10-06', '2026-10-06T10:00:00.000Z', '2026-10-07T10:00:00.000Z'],
    ]);
    expect(out.adjustments[0]?.createdAt).toBe('2026-10-04T10:00:00.000Z');
    expect(out.liabilities).toEqual([]);
  });
});

describe('VendorPayoutsService.cancel races', () => {
  it('refuses a payout that was paid or cancelled in between', async () => {
    const { svc, tx } = build({}, FACTS(), { status: 'DUE', paidPaise: 0 });
    tx.vendorPayout.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.cancel(accounts, 'p1', 'x', NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('refuses to cancel a part-paid payout and says to reverse the payments first', async () => {
    const { svc } = build({}, FACTS(), { status: 'DUE', paidPaise: 10 });
    await expect(svc.cancel(accounts, 'p1', 'x', NOW)).rejects.toThrow(
      'Reverse the payments first',
    );
  });

  it('refuses amounts the payment form should not have let through', async () => {
    const { svc } = build({}, FACTS(), {
      status: 'DUE',
      vendorId: 'v1',
      joining: { joiningDate: d('2026-10-01') },
    });
    await expect(
      svc.markPaid(accounts, 'p1', { paidOn: '2026-10-13', method: 'UPI', amountPaise: 100_001 }, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
