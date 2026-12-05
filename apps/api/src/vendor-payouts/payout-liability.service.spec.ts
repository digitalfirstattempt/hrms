import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { vendorPayoutScope } from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { notifyLiabilityClawback } from './payout-liability-notices.js';
import {
  DROP_RULE_RELEASE_NOTE,
  FULL_RULE_OWES_NOTHING,
  NOTHING_LEFT,
  PayoutLiabilityService,
  manualLiabilityRule,
  recordLiability,
} from './payout-liability.service.js';
import { DROP_HOLD_REASON, DROP_RULE_NOTE } from './payout-sync.js';

vi.mock('./payout-liability-notices.js', () => ({
  notifyLiabilityClawback: vi.fn().mockResolvedValue(undefined),
}));
// The response mapping has its own spec; here the row is handed back as read.
vi.mock('./payout-liability.js', () => ({
  LIABILITY_SELECT: { id: true },
  liabilityResponse: (row: unknown) => row,
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const NOW = new Date('2026-11-26T06:00:00.000Z');
const ACCOUNTS = { id: 'acc', role: 'ACCOUNTS' as const, agencyId: AGENCY };
const BOSS = { id: 'boss', role: 'BOSS' as const, agencyId: AGENCY };
const MANAGER = { id: 'mgr', role: 'MANAGER' as const, agencyId: AGENCY };

type Locked = {
  status: 'DUE' | 'PAID' | 'CANCELLED';
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
  dueOn: Date;
  approvedAt: Date | null;
  heldAt: Date | null;
};

const locked = (over: Partial<Locked> = {}): Locked => ({
  status: 'DUE',
  amountPaise: 900_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  dueOn: day('2026-12-01'),
  approvedAt: null,
  heldAt: null,
  ...over,
});

function fakeTx(row: Locked = locked()) {
  const raw = {
    $queryRaw: vi.fn().mockResolvedValue([row]),
    vendorPayoutLiability: {
      create: vi.fn().mockResolvedValue({ id: 'l1' }),
      findUnique: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    vendorPayoutEvent: { create: vi.fn().mockResolvedValue({ id: 'e1' }) },
    vendorPayoutAdjustment: {
      create: vi.fn().mockResolvedValue({ id: 'adj1' }),
    },
    vendorPayout: {
      update: vi.fn().mockResolvedValue({ id: 'p1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    vendorPayoutPayment: { findFirst: vi.fn(), aggregate: vi.fn() },
  };
  return { tx: raw as unknown as Prisma.TransactionClient, raw };
}

const INPUT = {
  payoutId: 'p1',
  reason: 'DROPOUT' as const,
  rule: 'PRO_RATA' as const,
  droppedOn: '2026-11-20',
  daysServed: 30,
  periodDays: 90,
  note: DROP_RULE_NOTE,
  recordedBy: { id: 'mover', agencyId: AGENCY },
};

beforeEach(() => {
  vi.mocked(notifyLiabilityClawback).mockClear();
});

describe('manualLiabilityRule (T-2367)', () => {
  it("a dropout follows the client's rule; a replacement is always the whole payout", () => {
    expect(manualLiabilityRule('DROPOUT', 'PRO_RATA')).toBe('PRO_RATA');
    expect(manualLiabilityRule('DROPOUT', 'ZERO')).toBe('FULL');
    expect(manualLiabilityRule('DROPOUT', 'FULL')).toBeNull();
    for (const rule of ['ZERO', 'PRO_RATA', 'FULL'] as const) {
      expect(manualLiabilityRule('REPLACED', rule)).toBe('FULL');
    }
  });
});

describe('recordLiability (T-2367: the one writer)', () => {
  it('locks the payout, works the pro-rata amount out on the locked row and writes the row, the event and the notice', async () => {
    const { tx, raw } = fakeTx();
    expect(await recordLiability(tx, INPUT)).toBe('l1');
    expect(raw.$queryRaw).toHaveBeenCalledTimes(1);
    // 9,000 rupees, 60 of 90 days not served: 6,000.
    expect(raw.vendorPayoutLiability.create).toHaveBeenCalledWith({
      data: {
        payoutId: 'p1',
        reason: 'DROPOUT',
        rule: 'PRO_RATA',
        droppedOn: day('2026-11-20'),
        daysServed: 30,
        periodDays: 90,
        amountPaise: 600_000,
        note: DROP_RULE_NOTE,
        recordedById: 'mover',
      },
      select: { id: true },
    });
    expect(raw.vendorPayoutEvent.create.mock.calls[0]?.[0].data).toMatchObject({
      payoutId: 'p1',
      kind: 'LIABILITY_RECORDED',
      fromStatus: 'DUE',
      toStatus: 'DUE',
      byId: 'mover',
    });
    expect(raw.vendorPayoutEvent.create.mock.calls[0]?.[0].data.note).toContain(
      'on day 30 of 90',
    );
    expect(notifyLiabilityClawback).toHaveBeenCalledWith(
      tx,
      INPUT.recordedBy,
      'l1',
      'PROPOSED',
      600_000,
    );
  });

  it('the whole payout for a FULL rule, capped at what the payout stands at after adjustments', async () => {
    const { tx, raw } = fakeTx(locked({ adjustmentPaise: -100_000 }));
    await recordLiability(tx, { ...INPUT, rule: 'FULL' });
    expect(
      raw.vendorPayoutLiability.create.mock.calls[0]?.[0].data.amountPaise,
    ).toBe(800_000);
  });

  it('rounds half up in paise at the boundaries (day 0 is the whole payout)', async () => {
    const a = fakeTx(locked({ amountPaise: 100 }));
    await recordLiability(a.tx, { ...INPUT, daysServed: 1, periodDays: 3 });
    expect(
      a.raw.vendorPayoutLiability.create.mock.calls[0]?.[0].data.amountPaise,
    ).toBe(67);
    const b = fakeTx();
    await recordLiability(b.tx, { ...INPUT, daysServed: 0 });
    expect(
      b.raw.vendorPayoutLiability.create.mock.calls[0]?.[0].data.amountPaise,
    ).toBe(900_000);
  });

  it('refuses a liability of nothing (400) and a cancelled payout (409), writing nothing', async () => {
    const zero = fakeTx(locked({ adjustmentPaise: -900_000 }));
    await expect(recordLiability(zero.tx, INPUT)).rejects.toThrow(
      new BadRequestException(NOTHING_LEFT),
    );
    expect(zero.raw.vendorPayoutLiability.create).not.toHaveBeenCalled();
    const cancelled = fakeTx(locked({ status: 'CANCELLED' }));
    await expect(recordLiability(cancelled.tx, INPUT)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(cancelled.raw.vendorPayoutLiability.create).not.toHaveBeenCalled();
  });
});

describe('PayoutLiabilityService', () => {
  let tx: ReturnType<typeof fakeTx>;
  let prisma: {
    vendorPayout: { findFirst: ReturnType<typeof vi.fn> };
    vendorPayoutLiability: {
      findFirst: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: PayoutLiabilityService;

  const payout = (rule: 'ZERO' | 'PRO_RATA' | 'FULL' = 'PRO_RATA') => ({
    status: 'DUE',
    amountPaise: 900_000,
    adjustmentPaise: 0,
    replacementEndsOn: day('2027-01-30'),
    joining: {
      joiningDate: day('2026-11-01'),
      submission: {
        requirement: { client: { dropPayoutRule: rule } },
      },
    },
  });

  beforeEach(() => {
    tx = fakeTx();
    prisma = {
      vendorPayout: { findFirst: vi.fn().mockResolvedValue(payout()) },
      vendorPayoutLiability: {
        findFirst: vi.fn().mockResolvedValue(null),
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'l1' }),
      },
      $transaction: vi.fn((fn: (t: Prisma.TransactionClient) => unknown) =>
        fn(tx.tx),
      ),
    };
    service = new PayoutLiabilityService(prisma as unknown as PrismaService);
  });

  describe("record: the rule comes from the client's drop payout rule (T-2367)", () => {
    const dto = { reason: 'DROPOUT' as const, droppedOn: '2026-11-20' };

    it('reads the payout in the caller payout scope; outside it is a 404', async () => {
      prisma.vendorPayout.findFirst.mockResolvedValue(null);
      await expect(
        service.record(MANAGER, 'p1', dto, NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.vendorPayout.findFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [{ id: 'p1' }, vendorPayoutScope(MANAGER)],
      });
    });

    it('a dropout on a Pro rata client (every existing client) is pro rata, as before', async () => {
      await service.record(ACCOUNTS, 'p1', dto, NOW);
      expect(
        tx.raw.vendorPayoutLiability.create.mock.calls[0]?.[0].data,
      ).toMatchObject({ rule: 'PRO_RATA', daysServed: 19, periodDays: 90 });
    });

    it('a dropout on a Zero client is the whole payout', async () => {
      prisma.vendorPayout.findFirst.mockResolvedValue(payout('ZERO'));
      await service.record(ACCOUNTS, 'p1', dto, NOW);
      expect(
        tx.raw.vendorPayoutLiability.create.mock.calls[0]?.[0].data,
      ).toMatchObject({ rule: 'FULL', amountPaise: 900_000 });
    });

    it('a dropout on a Full client owes nothing (400); a replacement there is still the whole payout', async () => {
      prisma.vendorPayout.findFirst.mockResolvedValue(payout('FULL'));
      await expect(service.record(ACCOUNTS, 'p1', dto, NOW)).rejects.toThrow(
        new BadRequestException(FULL_RULE_OWES_NOTHING),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      await service.record(ACCOUNTS, 'p1', { ...dto, reason: 'REPLACED' }, NOW);
      expect(
        tx.raw.vendorPayoutLiability.create.mock.calls[0]?.[0].data.rule,
      ).toBe('FULL');
    });

    describe('at the end of the stored period, 30 Jan 2027 (T-2439, D-22439)', () => {
      const LATER = new Date('2027-02-15T06:00:00.000Z');

      it('a dropout the day before the end day is recorded', async () => {
        await service.record(
          ACCOUNTS,
          'p1',
          { ...dto, droppedOn: '2027-01-29' },
          LATER,
        );
        expect(
          tx.raw.vendorPayoutLiability.create.mock.calls[0]?.[0].data,
        ).toMatchObject({ daysServed: 89, periodDays: 90 });
      });

      it('a dropout on the end day is inside the period: recorded on a Zero client', async () => {
        prisma.vendorPayout.findFirst.mockResolvedValue(payout('ZERO'));
        await service.record(
          ACCOUNTS,
          'p1',
          { ...dto, droppedOn: '2027-01-30' },
          LATER,
        );
        expect(
          tx.raw.vendorPayoutLiability.create.mock.calls[0]?.[0].data,
        ).toMatchObject({
          rule: 'FULL',
          daysServed: 90,
          periodDays: 90,
          amountPaise: 900_000,
        });
      });

      it('a dropout the day after the end day is a 400 naming the end day as the last day', async () => {
        await expect(
          service.record(
            ACCOUNTS,
            'p1',
            { ...dto, droppedOn: '2027-01-31' },
            LATER,
          ),
        ).rejects.toThrow(
          new BadRequestException(
            'They left after the replacement period, which ended on 30 Jan 2027, so the vendor owes nothing back.',
          ),
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });
    });

    it('a second live liability is a 409', async () => {
      prisma.vendorPayoutLiability.findFirst.mockResolvedValue({ id: 'old' });
      await expect(
        service.record(ACCOUNTS, 'p1', dto, NOW),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('approve: a drop-rule liability lifts the drop hold (T-2367)', () => {
    const liability = (note: string | null) => ({
      status: 'PROPOSED',
      amountPaise: 600_000,
      reason: 'DROPOUT',
      recordedById: 'mover',
      note,
    });

    beforeEach(() => {
      prisma.vendorPayoutLiability.findFirst.mockResolvedValue({
        payoutId: 'p1',
      });
    });

    it('holds back the unpaid part and lifts the hold the drop put on the payout, with its own event', async () => {
      tx = fakeTx(locked({ heldAt: NOW }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        liability(DROP_RULE_NOTE),
      );
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(
        tx.raw.vendorPayoutAdjustment.create.mock.calls[0]?.[0].data
          .amountPaise,
      ).toBe(-600_000);
      expect(tx.raw.vendorPayout.updateMany).toHaveBeenCalledWith({
        where: { id: 'p1', status: 'DUE', holdReason: DROP_HOLD_REASON },
        data: { heldAt: null, heldById: null, holdReason: null },
      });
      const kinds = tx.raw.vendorPayoutEvent.create.mock.calls.map(
        (c) => c[0].data.kind,
      );
      expect(kinds).toContain('RELEASED');
      const released = tx.raw.vendorPayoutEvent.create.mock.calls.find(
        (c) => c[0].data.kind === 'RELEASED',
      );
      expect(released?.[0].data.note).toBe(DROP_RULE_RELEASE_NOTE);
    });

    it("a liability recorded by hand keeps the drop's hold", async () => {
      tx = fakeTx(locked({ heldAt: NOW }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        liability('Recorded by Accounts.'),
      );
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(tx.raw.vendorPayout.updateMany).not.toHaveBeenCalled();
    });

    it('Zero on an unpaid payout cancels it, and a cancelled payout has no hold to lift', async () => {
      tx = fakeTx(locked({ heldAt: NOW }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue({
        ...liability(DROP_RULE_NOTE),
        amountPaise: 900_000,
      });
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(tx.raw.vendorPayout.update.mock.calls[0]?.[0].data.status).toBe(
        'CANCELLED',
      );
      expect(tx.raw.vendorPayout.updateMany).not.toHaveBeenCalled();
    });

    it('an already paid payout takes the existing claw-back path: nothing held back, the whole amount to recover', async () => {
      tx = fakeTx(locked({ status: 'PAID', paidPaise: 900_000 }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        liability(DROP_RULE_NOTE),
      );
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(tx.raw.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
      expect(
        tx.raw.vendorPayoutLiability.updateMany.mock.calls[0]?.[0].data,
      ).toMatchObject({
        status: 'APPROVED',
        reducedPaise: 0,
        clawbackPaise: 600_000,
      });
      expect(tx.raw.vendorPayout.updateMany).not.toHaveBeenCalled();
      expect(notifyLiabilityClawback).toHaveBeenCalledWith(
        tx.tx,
        BOSS,
        'l1',
        'APPROVED',
        600_000,
      );
    });

    it('nobody but the Owner decides a liability they recorded: the mover, if a Manager, cannot approve it', async () => {
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue({
        ...liability(DROP_RULE_NOTE),
        recordedById: MANAGER.id,
      });
      await expect(
        service.approve(MANAGER, 'l1', {}, NOW),
      ).rejects.toMatchObject({ status: 403 });
    });
  });
});
