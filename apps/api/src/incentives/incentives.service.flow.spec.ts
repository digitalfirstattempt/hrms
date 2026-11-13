import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { vi } from 'vitest';
import { incentiveScope } from '../common/data-scope.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { IncentivesService } from './incentives.service.js';
import { INCENTIVE_CHANGED } from './incentive-sync.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const owner = { agencyId: AGENCY, id: 'owner1', name: 'Boss', role: 'BOSS' as const };
const manager = { agencyId: AGENCY, id: 'mgr1', name: 'Meera', role: 'MANAGER' as const };
const accounts = { agencyId: AGENCY, id: 'acc1', name: 'Asha', role: 'ACCOUNTS' as const };
const recruiter = { agencyId: AGENCY, id: 'rec1', name: 'Deepa', role: 'RECRUITER' as const };
const NOW = new Date('2026-11-13T06:00:00Z');
const d = (day: string) => new Date(`${day}T00:00:00Z`);

function found(over: Record<string, unknown> = {}) {
  return {
    status: 'PENDING',
    recipientId: 'rec1',
    joiningId: 'j1',
    month: d('2026-10-01'),
    ruleName: 'Joining bonus',
    amountPaise: 150_000,
    approvedAt: null as Date | null,
    paidVia: null,
    ...over,
  };
}

function viewRow(over: Record<string, unknown> = {}) {
  return {
    id: 'i1',
    code: 4,
    ruleName: 'Joining bonus',
    kind: 'PER_JOINING',
    recipient: { id: 'rec1', name: 'Deepa' },
    joining: {
      submission: { candidate: { id: 'c1', code: 7, name: 'Deepa K' } },
    },
    month: d('2026-10-01'),
    basisPoints: null,
    ratePaise: 150_000,
    joiningCount: null,
    amountPaise: 150_000,
    dueOn: d('2026-11-10'),
    status: 'PENDING',
    approvedBy: null,
    reason: null,
    paidVia: null,
    paidOn: null,
    method: null,
    reference: null,
    payslip: null,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    ...over,
  };
}

function build(foundRow: ReturnType<typeof found> | null = found()) {
  const tx = {
    incentive: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      groupBy: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    incentiveEvent: { create: vi.fn().mockResolvedValue({}) },
    joining: { count: vi.fn().mockResolvedValue(1) },
    user: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: 'rec1', mutedNotificationKinds: [] }]),
    },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    incentive: { findFirst: vi.fn() },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  // first call = find(), later calls = findOne() re-read
  prisma.incentive.findFirst
    .mockResolvedValueOnce(foundRow)
    .mockResolvedValue(viewRow());
  // inside the transaction `move` reads the current status through tx.incentive.findFirst
  tx.incentive.findFirst.mockResolvedValue({ status: foundRow?.status ?? 'PENDING' });
  const raiser = { raise: vi.fn().mockResolvedValue({ raised: 2 }) };
  const svc = new IncentivesService(
    prisma as unknown as PrismaService,
    raiser as never,
  );
  return { svc, tx, prisma, raiser };
}

const query = { page: 1, pageSize: 20 };

describe('IncentivesService.list', () => {
  it('raises what has matured first for an approver (Owner, Manager) only', async () => {
    const a = build();
    await a.svc.list(owner, query, NOW);
    expect(a.raiser.raise).toHaveBeenCalledWith(NOW);
    const b = build();
    await b.svc.list(manager, query, NOW);
    expect(b.raiser.raise).toHaveBeenCalledOnce();
    const c = build();
    await c.svc.list(recruiter, query, NOW);
    expect(c.raiser.raise).not.toHaveBeenCalled();
    const e = build();
    await e.svc.list(accounts, query, NOW);
    expect(e.raiser.raise).not.toHaveBeenCalled();
  });

  it('puts the scope, month, status, recipient and search in one AND', async () => {
    const { svc, tx } = build();
    await svc.list(
      recruiter,
      { ...query, month: '2026-10', status: 'PAID', recipientId: 'rec1', q: 'dee' },
      NOW,
    );
    const where = (
      tx.incentive.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }
    ).where;
    const contains = { contains: 'dee', mode: 'insensitive' };
    expect(where.AND).toEqual([
      incentiveScope(recruiter),
      { month: d('2026-10-01') },
      { status: 'PAID' },
      { recipientId: 'rec1' },
      {
        OR: [
          { recipient: { name: contains } },
          { ruleName: contains },
          { joining: { submission: { candidate: { name: contains } } } },
        ],
      },
    ]);
    expect(tx.incentive.count).toHaveBeenCalledWith({ where });
  });

  it('adds only the scope when no filter is given, and asks totals for open statuses', async () => {
    const { svc, tx } = build();
    await svc.list(recruiter, query, NOW);
    const where = (
      tx.incentive.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }
    ).where;
    expect(where.AND).toHaveLength(1);
    expect(tx.incentive.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [where, { status: { in: ['PENDING', 'APPROVED', 'PAID'] } }],
        },
      }),
    );
  });

  it('sums pending, approved and paid separately and ignores other statuses', async () => {
    const { svc, tx } = build();
    tx.incentive.findMany.mockResolvedValue([viewRow()]);
    tx.incentive.count.mockResolvedValue(1);
    tx.incentive.groupBy.mockResolvedValue([
      { status: 'PENDING', _sum: { amountPaise: 100 }, _count: { _all: 1 } },
      { status: 'APPROVED', _sum: { amountPaise: null }, _count: { _all: 2 } },
      { status: 'PAID', _sum: { amountPaise: 300 }, _count: { _all: 3 } },
      { status: 'REJECTED', _sum: { amountPaise: 999 }, _count: { _all: 9 } },
    ]);
    const page = await svc.list(recruiter, query, NOW);
    expect(page.totals).toEqual({
      pendingCount: 1,
      pendingPaise: 100,
      approvedCount: 2,
      approvedPaise: 0,
      paidCount: 3,
      paidPaise: 300,
    });
    expect(page.items[0]).toMatchObject({
      month: '2026-10',
      dueOn: '2026-11-10',
      paidOn: null,
      feePaise: null,
      candidate: { id: 'c1', code: 7, name: 'Deepa K' },
      createdAt: '2026-11-01T00:00:00.000Z',
    });
  });

  it('shows a slab incentive with no candidate and the fee only to a fee-reading role', async () => {
    const { svc, tx } = build();
    tx.incentive.findMany.mockResolvedValue([
      viewRow({ joining: null, feePaise: 80_000, paidOn: d('2026-11-12') }),
    ]);
    const page = await svc.list(owner, query, NOW);
    expect(page.items[0]?.candidate).toBeNull();
    expect(page.items[0]?.feePaise).toBe(80_000);
    expect(page.items[0]?.paidOn).toBe('2026-11-12');
    const select = (
      tx.incentive.findMany.mock.calls[0]![0] as { select: object }
    ).select;
    expect(select).toHaveProperty('feePaise', true);
    const other = build();
    await other.svc.list(recruiter, query, NOW);
    const recruiterSelect = (
      other.tx.incentive.findMany.mock.calls[0]![0] as { select: object }
    ).select;
    expect(recruiterSelect).not.toHaveProperty('feePaise');
  });
});

describe('IncentivesService.refresh', () => {
  it('runs the same sweep and returns its answer', async () => {
    const { svc, raiser } = build();
    await expect(svc.refresh(NOW)).resolves.toEqual({ raised: 2 });
    expect(raiser.raise).toHaveBeenCalledWith(NOW);
  });
});

describe('IncentivesService.approve', () => {
  it('answers 404 outside the scope', async () => {
    const { svc, prisma } = build(null);
    await expect(svc.approve(manager, 'i1', NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.incentive.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: 'i1' }, incentiveScope(manager)] },
      }),
    );
  });

  it.each(['APPROVED', 'PAID', 'REJECTED', 'CANCELLED'])(
    'refuses an incentive that is %s with 409 naming the status',
    async (status) => {
      const { svc } = build(found({ status }));
      await expect(svc.approve(manager, 'i1', NOW)).rejects.toThrow(
        `This incentive is ${status.toLowerCase()}, so it can't be approved.`,
      );
    },
  );

  it("refuses when the candidate is no longer at Joined", async () => {
    const { svc, tx } = build();
    tx.joining.count.mockResolvedValue(0);
    await expect(svc.approve(manager, 'i1', NOW)).rejects.toThrow(
      'no longer at Joined',
    );
    expect(tx.joining.count).toHaveBeenCalledWith({
      where: { AND: [{ id: 'j1' }, JOINED_JOINING] },
    });
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
  });

  it('skips the Joined check for a slab incentive with no joining', async () => {
    const { svc, tx } = build(found({ joiningId: null }));
    await svc.approve(manager, 'i1', NOW);
    expect(tx.joining.count).not.toHaveBeenCalled();
  });

  it('approves under a guard on the old status, logs the event and tells the recipient', async () => {
    const { svc, tx } = build();
    const out = await svc.approve(manager, 'i1', NOW);
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'i1', status: { in: ['PENDING'] } },
      data: { status: 'APPROVED', approvedById: 'mgr1', approvedAt: NOW },
    });
    expect(tx.incentiveEvent.create).toHaveBeenCalledWith({
      data: {
        incentiveId: 'i1',
        kind: 'APPROVED',
        fromStatus: 'PENDING',
        toStatus: 'APPROVED',
        note: null,
        byId: 'mgr1',
      },
      select: { id: true },
    });
    const sent = (
      tx.notification.createMany.mock.calls[0]![0] as {
        data: { userId: string; kind: string; message: string }[];
      }
    ).data[0];
    expect(sent).toMatchObject({
      userId: 'rec1',
      kind: 'INCENTIVE_APPROVED',
    });
    expect(sent?.message).toContain('Meera approved your incentive of');
    expect(sent?.message).toContain('Joining bonus');
    expect(sent?.message).toContain('October 2026');
    expect(out.id).toBe('i1');
  });

  it('answers 409 when another approver already moved it (lost race)', async () => {
    const { svc, tx } = build();
    tx.incentive.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.approve(manager, 'i1', NOW)).rejects.toThrow(
      INCENTIVE_CHANGED,
    );
    expect(tx.incentiveEvent.create).not.toHaveBeenCalled();
  });

  it('answers 409 when the row is gone by the time the guarded update runs', async () => {
    const { svc, tx } = build();
    tx.incentive.findFirst.mockResolvedValue(null);
    await expect(svc.approve(manager, 'i1', NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('answers 404 when the re-read after the write finds nothing in scope', async () => {
    const { svc, prisma } = build();
    prisma.incentive.findFirst.mockReset();
    prisma.incentive.findFirst
      .mockResolvedValueOnce(found())
      .mockResolvedValueOnce(null);
    await expect(svc.approve(manager, 'i1', NOW)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('IncentivesService.reject and cancel', () => {
  it('rejects a pending incentive keeping the reason on the row and the event', async () => {
    const { svc, tx } = build();
    await svc.reject(manager, 'i1', 'Candidate left');
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'i1', status: { in: ['PENDING'] } },
      data: { status: 'REJECTED', reason: 'Candidate left' },
    });
    expect(tx.incentiveEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'REJECTED',
        toStatus: 'REJECTED',
        note: 'Candidate left',
      }),
      select: { id: true },
    });
  });

  it('refuses to reject an incentive that is not pending', async () => {
    const { svc } = build(found({ status: 'APPROVED' }));
    await expect(svc.reject(manager, 'i1', 'x')).rejects.toThrow(
      "can't be rejected",
    );
  });

  it('cancels a pending or approved incentive from the status it is in', async () => {
    const { svc, tx } = build(found({ status: 'APPROVED' }));
    await svc.cancel(manager, 'i1', 'Left early');
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'i1', status: { in: ['PENDING', 'APPROVED'] } },
      data: { status: 'CANCELLED', reason: 'Left early' },
    });
    expect(tx.incentiveEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'CANCELLED',
        fromStatus: 'APPROVED',
      }),
      select: { id: true },
    });
  });

  it('leaves a paid incentive paid: cancel is 409', async () => {
    const { svc } = build(found({ status: 'PAID' }));
    await expect(svc.cancel(manager, 'i1', 'x')).rejects.toThrow(
      "This incentive is paid, so it can't be cancelled.",
    );
  });

  it("refuses a manager rejecting their own incentive", async () => {
    const { svc } = build(found({ recipientId: 'mgr1' }));
    await expect(svc.reject(manager, 'i1', 'x')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

describe('IncentivesService.pay', () => {
  const dto = { paidOn: '2026-11-12', method: 'BANK_TRANSFER' as const, reference: 'UTR9' };
  const approved = found({
    status: 'APPROVED',
    approvedAt: new Date('2026-11-10T08:00:00Z'),
  });

  it('refuses a payment date after today in India before reading anything', async () => {
    const { svc, prisma } = build(approved);
    await expect(
      svc.pay(accounts, 'i1', { ...dto, paidOn: '2026-11-14' }, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.incentive.findFirst).not.toHaveBeenCalled();
  });

  it('refuses an incentive that is not approved', async () => {
    const { svc } = build(found({ status: 'PENDING' }));
    await expect(svc.pay(accounts, 'i1', dto, NOW)).rejects.toThrow(
      "can't be paid",
    );
  });

  it('refuses a payment date before the India day it was approved', async () => {
    const { svc } = build(approved);
    await expect(
      svc.pay(accounts, 'i1', { ...dto, paidOn: '2026-11-09' }, NOW),
    ).rejects.toThrow("before the day it was approved");
  });

  it('counts approval at 20:00 UTC as the next India day', async () => {
    const late = found({
      status: 'APPROVED',
      approvedAt: new Date('2026-11-10T20:00:00Z'),
    });
    const { svc } = build(late);
    // approved on 11 Nov India time, so paying on 10 Nov is before it
    await expect(
      svc.pay(accounts, 'i1', { ...dto, paidOn: '2026-11-10' }, NOW),
    ).rejects.toThrow('before the day it was approved');
  });

  it('records a hand payment with method, reference and payer, outside payroll', async () => {
    const { svc, tx } = build(approved);
    await svc.pay(accounts, 'i1', dto, NOW);
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'i1', status: { in: ['APPROVED'] } },
      data: {
        status: 'PAID',
        paidVia: 'DIRECT',
        paidOn: d('2026-11-12'),
        method: 'BANK_TRANSFER',
        reference: 'UTR9',
        paidById: 'acc1',
      },
    });
    expect(tx.incentiveEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'PAID', fromStatus: 'APPROVED' }),
      select: { id: true },
    });
  });

  it('stores a null reference when none is given and tolerates an approval with no stamp', async () => {
    const { svc, tx } = build(found({ status: 'APPROVED', approvedAt: null }));
    await svc.pay(
      accounts,
      'i1',
      { paidOn: '2026-01-01', method: 'CASH' as never },
      NOW,
    );
    expect(tx.incentive.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reference: null }),
      }),
    );
  });

  it('refuses to pay when the candidate left Joined', async () => {
    const { svc, tx } = build(approved);
    tx.joining.count.mockResolvedValue(0);
    await expect(svc.pay(accounts, 'i1', dto, NOW)).rejects.toThrow(
      'no longer at Joined',
    );
  });
});

describe('IncentivesService.reverse', () => {
  it('refuses an incentive that is not paid', async () => {
    const { svc } = build(found({ status: 'APPROVED' }));
    await expect(svc.reverse(accounts, 'i1', 'oops')).rejects.toThrow(
      "can't be reversed",
    );
  });

  it('sends a payslip payment to the payslip void instead', async () => {
    const { svc, tx } = build(found({ status: 'PAID', paidVia: 'PAYSLIP' }));
    await expect(svc.reverse(accounts, 'i1', 'oops')).rejects.toThrow(
      'Void that payslip',
    );
    expect(tx.incentive.updateMany).not.toHaveBeenCalled();
  });

  it('takes a hand payment back to approved, clearing every payment column', async () => {
    const { svc, tx } = build(found({ status: 'PAID', paidVia: 'DIRECT' }));
    await svc.reverse(accounts, 'i1', 'Wrong amount');
    expect(tx.incentive.updateMany).toHaveBeenCalledWith({
      where: { id: 'i1', status: { in: ['PAID'] } },
      data: {
        status: 'APPROVED',
        paidVia: null,
        paidOn: null,
        method: null,
        reference: null,
        paidById: null,
      },
    });
    expect(tx.incentiveEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        kind: 'REVERSED',
        fromStatus: 'PAID',
        toStatus: 'APPROVED',
        note: 'Wrong amount',
      }),
      select: { id: true },
    });
  });
});
