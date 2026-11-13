import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { vi } from 'vitest';
import { vendorPayoutScope } from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PayoutLiabilityService } from './payout-liability.service.js';
import { PAYOUT_CHANGED } from './payout-sync.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const OWNER = { agencyId: AGENCY, id: 'owner1', role: 'BOSS' as const };
const ACCOUNTS = { agencyId: AGENCY, id: 'acc1', role: 'ACCOUNTS' as const };
const MANAGER = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const };
const NOW = new Date('2026-10-13T06:00:00Z');

/** Joined 1 Jul 2026, replacement period runs to 29 Sep 2026 (90 days). */
const PAYOUT = {
  status: 'DUE',
  amountPaise: 100_000,
  adjustmentPaise: 0,
  replacementEndsOn: new Date('2026-09-29T00:00:00.000Z'),
  joining: { joiningDate: new Date('2026-07-01T00:00:00.000Z') },
};

type Locked = {
  status: string;
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
  approvedAt: Date | null;
};
const LOCKED: Locked = {
  status: 'DUE',
  amountPaise: 100_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  approvedAt: null,
};

function build(locked: Partial<Locked> = {}) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ ...LOCKED, ...locked }]),
    vendorPayoutLiability: {
      create: vi.fn().mockResolvedValue({ id: 'liab1' }),
      findUnique: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    vendorPayoutEvent: { create: vi.fn().mockResolvedValue({}) },
    vendorPayoutAdjustment: {
      create: vi.fn().mockResolvedValue({ id: 'adj1' }),
    },
    vendorPayoutPayment: {
      findFirst: vi.fn(),
      aggregate: vi.fn().mockResolvedValue({ _sum: { tdsPaise: 500 } }),
    },
    vendorPayout: { update: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    vendorPayout: {
      findFirst: vi.fn().mockResolvedValue(PAYOUT),
      findUniqueOrThrow: vi.fn(),
    },
    vendorPayoutLiability: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        id: 'liab1',
        reason: 'DROPOUT',
        rule: 'PRO_RATA',
        droppedOn: new Date('2026-08-15T00:00:00.000Z'),
        daysServed: 45,
        periodDays: 90,
        amountPaise: 50_000,
        status: 'PROPOSED',
        note: null,
        recordedBy: { id: 'acc1', name: 'Deepa' },
        createdAt: NOW,
        decidedBy: null,
        decidedAt: null,
        decisionNote: null,
        reducedPaise: 0,
        clawbackPaise: 0,
        recoveredAt: null,
        recoveredBy: null,
        recoveryNote: null,
        nettedAdjustment: null,
      }),
    },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const svc = new PayoutLiabilityService(prisma as unknown as PrismaService);
  return { svc, tx, prisma };
}

/** The liability row `find` reads inside the scope. */
function found(prisma: ReturnType<typeof build>['prisma']) {
  prisma.vendorPayoutLiability.findFirst.mockResolvedValue({
    payoutId: 'pay1',
  });
}

const dropout = { reason: 'DROPOUT' as const, droppedOn: '2026-08-15' };

describe('PayoutLiabilityService.record', () => {
  it('reads the payout inside the caller scope and answers 404 outside it', async () => {
    const { svc, prisma } = build();
    prisma.vendorPayout.findFirst.mockResolvedValue(null);
    await expect(
      svc.record(ACCOUNTS, 'pay1', dropout, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendorPayout.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: 'pay1' }, vendorPayoutScope(ACCOUNTS)] },
      }),
    );
  });

  it('refuses a cancelled payout with 409', async () => {
    const { svc, prisma } = build();
    prisma.vendorPayout.findFirst.mockResolvedValue({
      ...PAYOUT,
      status: 'CANCELLED',
    });
    await expect(svc.record(ACCOUNTS, 'pay1', dropout, NOW)).rejects.toThrow(
      'cancelled',
    );
  });

  it('refuses a payout raised with no replacement period with 400', async () => {
    const { svc, prisma } = build();
    prisma.vendorPayout.findFirst.mockResolvedValue({
      ...PAYOUT,
      replacementEndsOn: null,
    });
    await expect(
      svc.record(ACCOUNTS, 'pay1', dropout, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a day before the joining', async () => {
    const { svc } = build();
    await expect(
      svc.record(
        ACCOUNTS,
        'pay1',
        { ...dropout, droppedOn: '2026-06-30' },
        NOW,
      ),
    ).rejects.toThrow("can't be before the joining on 1 Jul 2026");
  });

  it('refuses a day in the future (India day)', async () => {
    const { svc } = build();
    await expect(
      svc.record(
        ACCOUNTS,
        'pay1',
        { ...dropout, droppedOn: '2026-10-14' },
        NOW,
      ),
    ).rejects.toThrow("can't be in the future");
  });

  it('treats 18:45 UTC on the 13th as already the 14th in India', async () => {
    const { svc } = build();
    const late = new Date('2026-10-13T18:45:00Z');
    // 14 Oct is today in India, so it is not "future"; it fails on the period instead.
    await expect(
      svc.record(ACCOUNTS, 'pay1', { ...dropout, droppedOn: '2026-10-14' }, late),
    ).rejects.toThrow('left after the replacement period');
  });

  it('refuses a drop after the period and names the last day of the period', async () => {
    const { svc } = build();
    await expect(
      svc.record(
        ACCOUNTS,
        'pay1',
        { ...dropout, droppedOn: '2026-09-29' },
        NOW,
      ),
    ).rejects.toThrow('ended on 28 Sept 2026');
  });

  it('refuses a second live liability on the payout with 409', async () => {
    const { svc, prisma } = build();
    prisma.vendorPayoutLiability.findFirst.mockResolvedValue({ id: 'x' });
    await expect(
      svc.record(ACCOUNTS, 'pay1', dropout, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('writes the pro-rata share of the unserved days, half up, with its event', async () => {
    const { svc, tx } = build();
    const out = await svc.record(
      ACCOUNTS,
      'pay1',
      { ...dropout, note: 'left early' },
      NOW,
    );
    expect(tx.vendorPayoutLiability.create).toHaveBeenCalledWith({
      data: {
        payoutId: 'pay1',
        reason: 'DROPOUT',
        rule: 'PRO_RATA',
        droppedOn: new Date('2026-08-15T00:00:00.000Z'),
        daysServed: 45,
        periodDays: 90,
        amountPaise: 50_000,
        note: 'left early',
        recordedById: 'acc1',
      },
      select: { id: true },
    });
    const event = tx.vendorPayoutEvent.create.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(event.data).toMatchObject({
      payoutId: 'pay1',
      kind: 'LIABILITY_RECORDED',
      fromStatus: 'DUE',
      toStatus: 'DUE',
      byId: 'acc1',
    });
    expect(event.data.note).toContain('on day 45 of 90');
    expect(out.id).toBe('liab1');
    expect(out.droppedOn).toBe('2026-08-15');
    expect(out.recordedAt).toBe(NOW.toISOString());
  });

  it('owes the whole payout for a replacement, whatever the days served', async () => {
    const { svc, tx } = build();
    await svc.record(
      ACCOUNTS,
      'pay1',
      { reason: 'REPLACED', droppedOn: '2026-09-20' },
      NOW,
    );
    expect(tx.vendorPayoutLiability.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          rule: 'FULL',
          amountPaise: 100_000,
          note: null,
        }),
      }),
    );
  });

  it('caps the amount at what the locked payout stands at after adjustments', async () => {
    const { svc, tx } = build({ adjustmentPaise: -70_000 });
    await svc.record(
      ACCOUNTS,
      'pay1',
      { reason: 'REPLACED', droppedOn: '2026-09-20' },
      NOW,
    );
    expect(tx.vendorPayoutLiability.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ amountPaise: 30_000 }),
      }),
    );
  });

  it('refuses when nothing is left on the payout to hold back', async () => {
    const { svc, tx } = build({ adjustmentPaise: -100_000 });
    await expect(
      svc.record(ACCOUNTS, 'pay1', dropout, NOW),
    ).rejects.toThrow('Nothing is left');
    expect(tx.vendorPayoutLiability.create).not.toHaveBeenCalled();
  });

  it('answers 409 when the payout was cancelled between the read and the lock', async () => {
    const { svc } = build({ status: 'CANCELLED' });
    await expect(svc.record(ACCOUNTS, 'pay1', dropout, NOW)).rejects.toThrow(
      PAYOUT_CHANGED,
    );
  });

  it('turns a lost race on the one-live-liability index into the same 409', async () => {
    const { svc, prisma } = build();
    prisma.$transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );
    await expect(svc.record(ACCOUNTS, 'pay1', dropout, NOW)).rejects.toThrow(
      'already has a replacement liability',
    );
  });

  it('rethrows any other database error untouched', async () => {
    const { svc, prisma } = build();
    prisma.$transaction.mockRejectedValue(new Error('boom'));
    await expect(svc.record(ACCOUNTS, 'pay1', dropout, NOW)).rejects.toThrow(
      'boom',
    );
  });
});

function proposed(over: Record<string, unknown> = {}) {
  return {
    status: 'PROPOSED',
    amountPaise: 50_000,
    reason: 'DROPOUT',
    recordedById: 'acc1',
    ...over,
  };
}

describe('PayoutLiabilityService.approve', () => {
  it('answers 404 for a liability outside the payout scope', async () => {
    const { svc, prisma } = build();
    prisma.vendorPayoutLiability.findFirst.mockResolvedValue(null);
    await expect(
      svc.approve(MANAGER, 'liab1', {}, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.vendorPayoutLiability.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'liab1' }, { payout: vendorPayoutScope(MANAGER) }] },
      select: { payoutId: true },
    });
  });

  it('refuses a liability that is no longer waiting with 409', async () => {
    const { svc, prisma, tx } = build();
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(
      proposed({ status: 'APPROVED' }),
    );
    await expect(svc.approve(MANAGER, 'liab1', {}, NOW)).rejects.toThrow(
      'changed while you were working',
    );
  });

  it('refuses a missing liability row with 409', async () => {
    const { svc, prisma, tx } = build();
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(null);
    await expect(
      svc.approve(MANAGER, 'liab1', {}, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses a Manager deciding what they recorded themselves with 403', async () => {
    const { svc, prisma, tx } = build();
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(
      proposed({ recordedById: 'mgr1' }),
    );
    await expect(
      svc.approve(MANAGER, 'liab1', {}, NOW),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets the Owner decide their own record', async () => {
    const { svc, prisma, tx } = build();
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(
      proposed({ recordedById: 'owner1' }),
    );
    await expect(svc.approve(OWNER, 'liab1', {}, NOW)).resolves.toBeDefined();
  });

  it('refuses a cancelled payout with 409', async () => {
    const { svc, prisma, tx } = build({ status: 'CANCELLED' });
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(proposed());
    await expect(svc.approve(MANAGER, 'liab1', {}, NOW)).rejects.toThrow(
      PAYOUT_CHANGED,
    );
  });

  it('refuses when nothing is owed any more', async () => {
    const { svc, prisma, tx } = build({ adjustmentPaise: -100_000 });
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(proposed());
    await expect(
      svc.approve(MANAGER, 'liab1', {}, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('holds the whole amount back when nothing is paid yet, writing a negative adjustment and taking approval back', async () => {
    const approvedAt = new Date('2026-10-01T00:00:00Z');
    const { svc, prisma, tx } = build({ approvedAt });
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(proposed());
    await svc.approve(MANAGER, 'liab1', { note: 'agreed' }, NOW);
    expect(tx.vendorPayoutAdjustment.create).toHaveBeenCalledWith({
      data: {
        payoutId: 'pay1',
        amountPaise: -50_000,
        reason: 'Replacement liability: candidate dropped out.',
        byId: 'mgr1',
      },
      select: { id: true },
    });
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'pay1' },
      data: { adjustmentPaise: -50_000, approvedAt: null, approvedById: null },
      select: { id: true },
    });
    const kinds = tx.vendorPayoutEvent.create.mock.calls.map(
      (c) => (c[0] as { data: { kind: string } }).data.kind,
    );
    expect(kinds).toEqual(['APPROVAL_REVOKED', 'LIABILITY_APPROVED']);
    expect(tx.vendorPayoutLiability.updateMany).toHaveBeenCalledWith({
      where: { id: 'liab1', status: 'PROPOSED' },
      data: {
        status: 'APPROVED',
        decidedById: 'mgr1',
        decidedAt: NOW,
        decisionNote: 'agreed',
        amountPaise: 50_000,
        adjustmentId: 'adj1',
        reducedPaise: 50_000,
        clawbackPaise: 0,
      },
    });
  });

  it('splits into a held-back part and a claw-back when part of the payout is already paid', async () => {
    const { svc, prisma, tx } = build({
      amountPaise: 100_000,
      paidPaise: 70_000,
    });
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(
      proposed({ amountPaise: 50_000 }),
    );
    tx.vendorPayoutPayment.findFirst.mockResolvedValue({
      paidOn: new Date('2026-10-02T00:00:00Z'),
      method: 'UPI',
      reference: null,
      vendorInvoiceNo: null,
      paidById: 'acc1',
    });
    await svc.approve(MANAGER, 'liab1', {}, NOW);
    expect(tx.vendorPayoutLiability.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          reducedPaise: 30_000,
          clawbackPaise: 20_000,
          decisionNote: null,
        }),
      }),
    );
    const last = tx.vendorPayoutEvent.create.mock.calls.at(-1)![0] as {
      data: { note: string };
    };
    expect(last.data.note).toContain('to recover');
  });

  it('writes only a claw-back, no adjustment, when everything owed is already paid', async () => {
    const { svc, prisma, tx } = build({ paidPaise: 100_000, status: 'PAID' });
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(proposed());
    await svc.approve(MANAGER, 'liab1', {}, NOW);
    expect(tx.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
    expect(tx.vendorPayoutLiability.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          adjustmentId: null,
          reducedPaise: 0,
          clawbackPaise: 50_000,
        }),
      }),
    );
  });

  it('settles only what is owed when the payout shrank after the liability was recorded', async () => {
    const { svc, prisma, tx } = build({ adjustmentPaise: -80_000 });
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(
      proposed({ amountPaise: 50_000 }),
    );
    await svc.approve(MANAGER, 'liab1', {}, NOW);
    expect(tx.vendorPayoutLiability.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amountPaise: 20_000,
          reducedPaise: 20_000,
        }),
      }),
    );
    const last = tx.vendorPayoutEvent.create.mock.calls.at(-1)![0] as {
      data: { note: string };
    };
    expect(last.data.note).toContain('of ');
    expect(last.data.note).toContain('recorded');
  });

  it('cancels a due payout with no payment when the liability takes everything', async () => {
    const { svc, prisma, tx } = build();
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(
      proposed({ amountPaise: 100_000 }),
    );
    await svc.approve(MANAGER, 'liab1', {}, NOW);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'pay1' },
      data: expect.objectContaining({
        status: 'CANCELLED',
        cancelledReason: 'Replacement liability: nothing is left to pay.',
        adjustmentPaise: -100_000,
      }),
      select: { id: true },
    });
    const events = tx.vendorPayoutEvent.create.mock.calls.map(
      (c) => (c[0] as { data: { kind: string } }).data.kind,
    );
    expect(events).toEqual(['CANCELLED', 'LIABILITY_APPROVED']);
  });

  it('marks a payout paid, copying the latest payment, when what is left equals what was paid', async () => {
    const { svc, prisma, tx } = build({ paidPaise: 50_000 });
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(
      proposed({ amountPaise: 50_000 }),
    );
    tx.vendorPayoutPayment.findFirst.mockResolvedValue({
      paidOn: new Date('2026-10-02T00:00:00Z'),
      method: 'BANK_TRANSFER',
      reference: 'UTR1',
      vendorInvoiceNo: 'V-1',
      paidById: 'acc1',
    });
    await svc.approve(MANAGER, 'liab1', {}, NOW);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'pay1' },
      data: expect.objectContaining({
        status: 'PAID',
        method: 'BANK_TRANSFER',
        reference: 'UTR1',
        vendorInvoiceNo: 'V-1',
        paidById: 'acc1',
        tdsPaise: 500,
      }),
      select: { id: true },
    });
    const events = tx.vendorPayoutEvent.create.mock.calls.map(
      (c) => (c[0] as { data: { kind: string } }).data.kind,
    );
    expect(events).toEqual(['PAID', 'LIABILITY_APPROVED']);
  });

  it('writes a zero TDS when the live payments carry no TDS sum', async () => {
    const { svc, prisma, tx } = build({ paidPaise: 50_000 });
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(proposed());
    tx.vendorPayoutPayment.findFirst.mockResolvedValue({
      paidOn: new Date('2026-10-02T00:00:00Z'),
      method: 'UPI',
      reference: null,
      vendorInvoiceNo: null,
      paidById: 'acc1',
    });
    tx.vendorPayoutPayment.aggregate.mockResolvedValue({
      _sum: { tdsPaise: null },
    });
    await svc.approve(MANAGER, 'liab1', {}, NOW);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ tdsPaise: 0 }),
      }),
    );
  });

  it('refuses with 409 when the payout should become paid but has no live payment', async () => {
    const { svc, prisma, tx } = build({ paidPaise: 50_000 });
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(proposed());
    tx.vendorPayoutPayment.findFirst.mockResolvedValue(null);
    await expect(
      svc.approve(MANAGER, 'liab1', {}, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses with 409 when another decision won the guarded update', async () => {
    const { svc, prisma, tx } = build();
    found(prisma);
    tx.vendorPayoutLiability.findUnique.mockResolvedValue(proposed());
    tx.vendorPayoutLiability.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.approve(MANAGER, 'liab1', {}, NOW)).rejects.toThrow(
      'changed while you were working',
    );
  });
});

describe('PayoutLiabilityService.reject', () => {
  it('records the rejection with its note and an event, leaving the payout alone', async () => {
    const { svc, prisma, tx } = build();
    found(prisma);
    await svc.reject(MANAGER, 'liab1', { note: 'Not a dropout' }, NOW);
    expect(tx.vendorPayoutLiability.updateMany).toHaveBeenCalledWith({
      where: { id: 'liab1', status: 'PROPOSED' },
      data: {
        status: 'REJECTED',
        decidedById: 'mgr1',
        decidedAt: NOW,
        decisionNote: 'Not a dropout',
      },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: {
        payoutId: 'pay1',
        kind: 'LIABILITY_REJECTED',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: 'Not a dropout',
        byId: 'mgr1',
      },
      select: { id: true },
    });
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
  });

  it('answers 409 when it was already decided', async () => {
    const { svc, prisma, tx } = build();
    found(prisma);
    tx.vendorPayoutLiability.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      svc.reject(MANAGER, 'liab1', { note: 'x' }, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });
});

describe('PayoutLiabilityService.recover', () => {
  it('marks only an approved, unrecovered claw-back above zero as received', async () => {
    const { svc, prisma, tx } = build();
    found(prisma);
    await svc.recover(ACCOUNTS, 'liab1', { note: 'cash' }, NOW);
    expect(tx.vendorPayoutLiability.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'liab1',
        status: 'APPROVED',
        recoveredAt: null,
        clawbackPaise: { gt: 0 },
      },
      data: { recoveredAt: NOW, recoveredById: 'acc1', recoveryNote: 'cash' },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'CLAWBACK_RECOVERED',
          note: 'cash',
        }),
      }),
    );
  });

  it('stores a null note when none is given', async () => {
    const { svc, prisma, tx } = build();
    found(prisma);
    await svc.recover(ACCOUNTS, 'liab1', {}, NOW);
    expect(tx.vendorPayoutLiability.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ recoveryNote: null }),
      }),
    );
  });

  it('answers 409 when there is no open claw-back', async () => {
    const { svc, prisma, tx } = build();
    found(prisma);
    tx.vendorPayoutLiability.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.recover(ACCOUNTS, 'liab1', {}, NOW)).rejects.toThrow(
      'no open claw-back',
    );
  });
});

describe('PayoutLiabilityService.net', () => {
  const SOURCE = { vendorId: 'v1', code: 7, status: 'PAID' };
  const TARGET = { id: 'pay2', vendorId: 'v1', code: 12 };

  function netSetup(
    locked: Partial<Locked> = {},
    liability: Record<string, unknown> | null = {
      status: 'APPROVED',
      clawbackPaise: 20_000,
      recoveredAt: null,
    },
  ) {
    const b = build({ amountPaise: 100_000, ...locked });
    found(b.prisma);
    b.prisma.vendorPayout.findUniqueOrThrow.mockResolvedValue(SOURCE);
    b.prisma.vendorPayout.findFirst.mockResolvedValue(TARGET);
    b.tx.vendorPayoutLiability.findUnique.mockResolvedValue(liability);
    return b;
  }

  it('answers 404 when the target payout is outside the scope', async () => {
    const { svc, prisma } = netSetup();
    prisma.vendorPayout.findFirst.mockResolvedValue(null);
    await expect(
      svc.net(ACCOUNTS, 'liab1', { payoutId: 'pay2' }, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a payout of another vendor with 400', async () => {
    const { svc, prisma } = netSetup();
    prisma.vendorPayout.findFirst.mockResolvedValue({
      ...TARGET,
      vendorId: 'v2',
    });
    await expect(
      svc.net(ACCOUNTS, 'liab1', { payoutId: 'pay2' }, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses netting a claw-back against its own payout with 400', async () => {
    const { svc, prisma } = netSetup();
    prisma.vendorPayout.findFirst.mockResolvedValue({ ...TARGET, id: 'pay1' });
    await expect(
      svc.net(ACCOUNTS, 'liab1', { payoutId: 'pay1' }, NOW),
    ).rejects.toThrow('another payout of the same vendor');
  });

  it('refuses a target that is no longer due with 409', async () => {
    const { svc } = netSetup({ status: 'PAID' });
    await expect(
      svc.net(ACCOUNTS, 'liab1', { payoutId: 'pay2' }, NOW),
    ).rejects.toThrow('still due');
  });

  it.each([
    ['missing', null],
    ['not approved', { status: 'PROPOSED', clawbackPaise: 5, recoveredAt: null }],
    [
      'already recovered',
      { status: 'APPROVED', clawbackPaise: 5, recoveredAt: NOW },
    ],
    ['zero', { status: 'APPROVED', clawbackPaise: 0, recoveredAt: null }],
  ])('refuses when the claw-back is %s', async (_name, liability) => {
    const { svc } = netSetup({}, liability);
    await expect(
      svc.net(ACCOUNTS, 'liab1', { payoutId: 'pay2' }, NOW),
    ).rejects.toThrow('no open claw-back');
  });

  it('refuses a target whose remaining balance does not cover the claw-back, naming both amounts', async () => {
    const { svc } = netSetup({ paidPaise: 90_000 });
    await expect(
      svc.net(ACCOUNTS, 'liab1', { payoutId: 'pay2' }, NOW),
    ).rejects.toThrow(/still owes .*does not cover the .* claw-back/);
  });

  it('takes the claw-back off the target as a negative adjustment, once, with events on both payouts', async () => {
    const { svc, tx } = netSetup({ approvedAt: new Date('2026-10-01T00:00:00Z') });
    await svc.net(ACCOUNTS, 'liab1', { payoutId: 'pay2', note: 'ok' }, NOW);
    expect(tx.vendorPayoutAdjustment.create).toHaveBeenCalledWith({
      data: {
        payoutId: 'pay2',
        amountPaise: -20_000,
        reason: 'Claw-back netted from VPY-0007.',
        byId: 'acc1',
      },
      select: { id: true },
    });
    expect(tx.vendorPayoutLiability.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'liab1',
        status: 'APPROVED',
        recoveredAt: null,
        clawbackPaise: { gt: 0 },
      },
      data: {
        recoveredAt: NOW,
        recoveredById: 'acc1',
        recoveryNote: 'Netted against VPY-0012. ok',
        nettedAdjustmentId: 'adj1',
      },
    });
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: 'pay2' },
      data: { adjustmentPaise: -20_000, approvedAt: null, approvedById: null },
      select: { id: true },
    });
    const events = tx.vendorPayoutEvent.create.mock.calls.map(
      (c) => (c[0] as { data: { kind: string; payoutId: string } }).data,
    );
    expect(events.map((e) => [e.payoutId, e.kind])).toEqual([
      ['pay2', 'APPROVAL_REVOKED'],
      ['pay2', 'ADJUSTED'],
      ['pay1', 'CLAWBACK_RECOVERED'],
    ]);
  });

  it('writes no approval-revoked event when the target was not approved, and omits the note suffix', async () => {
    const { svc, tx } = netSetup();
    await svc.net(ACCOUNTS, 'liab1', { payoutId: 'pay2' }, NOW);
    const kinds = tx.vendorPayoutEvent.create.mock.calls.map(
      (c) => (c[0] as { data: { kind: string } }).data.kind,
    );
    expect(kinds).toEqual(['ADJUSTED', 'CLAWBACK_RECOVERED']);
    expect(tx.vendorPayoutLiability.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          recoveryNote: 'Netted against VPY-0012',
        }),
      }),
    );
  });

  it('answers 409 when a concurrent claim already recovered the claw-back', async () => {
    const { svc, tx } = netSetup();
    tx.vendorPayoutLiability.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      svc.net(ACCOUNTS, 'liab1', { payoutId: 'pay2' }, NOW),
    ).rejects.toThrow('changed while you were working');
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
  });
});
