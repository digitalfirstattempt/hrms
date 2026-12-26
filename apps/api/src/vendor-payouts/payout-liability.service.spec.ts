import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MAX_LIABILITY_NOTE } from '@fa/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { vendorPayoutScope } from '../common/data-scope.js';
import { Prisma as PrismaNs } from '../generated/prisma/client.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { notifyLiabilityClawback } from './payout-liability-notices.js';
import {
  DROP_RULE_RELEASE_NOTE,
  FULL_RULE_OWES_NOTHING,
  NOTHING_LEFT,
  NothingOwedBack,
  PayoutLiabilityService,
  manualLiabilityRule,
  recordLiability,
} from './payout-liability.service.js';
import {
  DROP_HOLD_REASON,
  DROP_RULE_NOTE,
  DROP_UNDONE_REASON,
  PAYOUT_CHANGED,
} from './payout-sync.js';

import { notifyVendorPayoutChange } from './vendor-joined-notices.js';

// The real split (`liabilitySplit`), so approve's settling is tested through it; only the notice is faked.
vi.mock('./payout-liability-notices.js', async (original) => ({
  ...(await original<typeof import('./payout-liability-notices.js')>()),
  notifyLiabilityClawback: vi.fn().mockResolvedValue(undefined),
}));
// The vendor's notices have their own spec; here only that the hold lift calls it (the payout audit).
vi.mock('./vendor-joined-notices.js', () => ({
  notifyVendorPayoutChange: vi.fn().mockResolvedValue(1),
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

/** `liabilityAdjustedPaise`: the sum of this payout's adjustments written by a liability (settled, netted, offset). */
function fakeTx(
  row: Locked = locked(),
  liabilityAdjustedPaise: number | null = null,
) {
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
      aggregate: vi
        .fn()
        .mockResolvedValue({ _sum: { amountPaise: liabilityAdjustedPaise } }),
    },
    // Nobody replaced the candidate, so the seat has nobody else to give the rest to (T-2545b).
    replacementCase: { findFirst: vi.fn().mockResolvedValue(null) },
    vendorPayout: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ joiningId: 'j1' }),
      update: vi.fn().mockResolvedValue({ id: 'p1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    vendorPayoutPayment: { findFirst: vi.fn(), aggregate: vi.fn() },
    vendorPayoutLiabilityOffset: {
      create: vi.fn().mockResolvedValue({ id: 'off1' }),
    },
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

  describe('the base is what the payout stands at, slab top-ups included (a liability write excluded)', () => {
    const amountOf = (raw: ReturnType<typeof fakeTx>['raw']) =>
      raw.vendorPayoutLiability.create.mock.calls[0]?.[0].data.amountPaise;
    // A 15,000 slab payout topped up by 5,000 when the month reached a higher tier stands at 20,000.
    const toppedUp = locked({
      amountPaise: 1_500_000,
      adjustmentPaise: 500_000,
    });

    it('pro rata counts the top-up: 1 of 60 days unserved is 333.33, 6 of 60 is 2,000', async () => {
      const a = fakeTx(toppedUp);
      await recordLiability(a.tx, { ...INPUT, daysServed: 59, periodDays: 60 });
      expect(amountOf(a.raw)).toBe(33_333);
      const b = fakeTx(toppedUp);
      await recordLiability(b.tx, { ...INPUT, daysServed: 54, periodDays: 60 });
      expect(amountOf(b.raw)).toBe(200_000);
    });

    it('reads only the adjustments a liability wrote on this payout, to leave them out', async () => {
      const { tx, raw } = fakeTx(toppedUp);
      await recordLiability(tx, INPUT);
      expect(raw.vendorPayoutAdjustment.aggregate).toHaveBeenCalledWith({
        where: {
          payoutId: 'p1',
          OR: [
            { liability: { isNot: null } },
            { nettedLiability: { isNot: null } },
            { offset: { isNot: null } },
            { reason: DROP_UNDONE_REASON },
          ],
        },
        _sum: { amountPaise: true },
      });
    });

    it('a Zero client (FULL rule) takes back the top-up too: the whole 20,000', async () => {
      const { tx, raw } = fakeTx(toppedUp);
      await recordLiability(tx, { ...INPUT, rule: 'FULL' });
      expect(amountOf(raw)).toBe(2_000_000);
    });

    it("a manager's negative adjustment lowers the base: 9,000 less 3,000, 60 of 90 unserved is 4,000", async () => {
      const { tx, raw } = fakeTx(locked({ adjustmentPaise: -300_000 }));
      await recordLiability(tx, INPUT);
      expect(amountOf(raw)).toBe(400_000);
    });

    it('no adjustments: unchanged, the amount alone (6,000 of 9,000)', async () => {
      const { tx, raw } = fakeTx(locked());
      await recordLiability(tx, INPUT);
      expect(amountOf(raw)).toBe(600_000);
    });

    it('rounds half up on the topped-up base: 150 paise, 3 of 4 days unserved is 112.5, so 113', async () => {
      const { tx, raw } = fakeTx(
        locked({ amountPaise: 100, adjustmentPaise: 50 }),
      );
      await recordLiability(tx, { ...INPUT, daysServed: 1, periodDays: 4 });
      expect(amountOf(raw)).toBe(113);
    });

    it('a claw-back of another payout netted here is not what this seat is worth, and the cap stays at what it stands at', async () => {
      // 15,000 + 5,000 top-up - 2,000 netted from another payout's liability: stands at 18,000, worth 20,000.
      const netted = locked({
        amountPaise: 1_500_000,
        adjustmentPaise: 300_000,
      });
      const a = fakeTx(netted, -200_000);
      await recordLiability(a.tx, { ...INPUT, daysServed: 59, periodDays: 60 });
      expect(amountOf(a.raw)).toBe(33_333);
      const b = fakeTx(netted, -200_000);
      await recordLiability(b.tx, { ...INPUT, rule: 'FULL' });
      expect(amountOf(b.raw)).toBe(1_800_000);
    });
  });

  it('says so when the rule itself takes nothing off a payout that stands (T-2546)', async () => {
    const whole = fakeTx(locked());
    await expect(
      recordLiability(whole.tx, { ...INPUT, daysServed: 90 }),
    ).rejects.toBeInstanceOf(NothingOwedBack);
    expect(whole.raw.vendorPayoutLiability.create).not.toHaveBeenCalled();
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
      // The vendor hears the hold is lifted, keyed on that event, in the same transaction.
      expect(notifyVendorPayoutChange).toHaveBeenCalledWith(tx.tx, 'p1', {
        kind: 'RELEASED',
        eventId: 'e1',
      });
    });

    it("a liability recorded by hand keeps the drop's hold, and the vendor hears nothing of a hold", async () => {
      vi.mocked(notifyVendorPayoutChange).mockClear();
      tx = fakeTx(locked({ heldAt: NOW }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        liability('Recorded by Accounts.'),
      );
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(tx.raw.vendorPayout.updateMany).not.toHaveBeenCalled();
      expect(notifyVendorPayoutChange).not.toHaveBeenCalled();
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

describe('PayoutLiabilityService (rules and scope)', () => {
  let tx: ReturnType<typeof fakeTx>;
  let prisma: {
    vendorPayout: {
      findFirst: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
    vendorPayoutLiability: {
      findFirst: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: PayoutLiabilityService;

  const payout = (over: Record<string, unknown> = {}) => ({
    status: 'DUE',
    amountPaise: 900_000,
    adjustmentPaise: 0,
    replacementEndsOn: day('2027-01-30'),
    joining: {
      joiningDate: day('2026-11-01'),
      submission: { requirement: { client: { dropPayoutRule: 'PRO_RATA' } } },
    },
    ...over,
  });
  const proposed = (over: Record<string, unknown> = {}) => ({
    status: 'PROPOSED',
    amountPaise: 600_000,
    reason: 'DROPOUT',
    recordedById: 'acc',
    note: null,
    ...over,
  });

  beforeEach(() => {
    tx = fakeTx();
    prisma = {
      vendorPayout: {
        findFirst: vi.fn().mockResolvedValue(payout()),
        findUniqueOrThrow: vi.fn(),
      },
      vendorPayoutLiability: {
        findFirst: vi.fn().mockResolvedValue({ payoutId: 'p1' }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'l1' }),
      },
      $transaction: vi.fn((fn: (t: Prisma.TransactionClient) => unknown) =>
        fn(tx.tx),
      ),
    };
    service = new PayoutLiabilityService(prisma as unknown as PrismaService);
  });

  describe('record: rejected input', () => {
    const dto = { reason: 'DROPOUT' as const, droppedOn: '2026-11-20' };

    beforeEach(() => {
      prisma.vendorPayoutLiability.findFirst.mockResolvedValue(null);
    });

    it('is a 409 for a cancelled payout and a 400 for one raised with no replacement period', async () => {
      prisma.vendorPayout.findFirst.mockResolvedValue(
        payout({ status: 'CANCELLED' }),
      );
      await expect(service.record(ACCOUNTS, 'p1', dto, NOW)).rejects.toThrow(
        new ConflictException(
          'This payout is cancelled, so it carries no liability.',
        ),
      );
      prisma.vendorPayout.findFirst.mockResolvedValue(
        payout({ replacementEndsOn: null }),
      );
      await expect(service.record(ACCOUNTS, 'p1', dto, NOW)).rejects.toThrow(
        new BadRequestException(
          'This payout was raised with no replacement period, so the vendor owes nothing back.',
        ),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a day before the joining and a day in the future (India day), before any write', async () => {
      await expect(
        service.record(
          ACCOUNTS,
          'p1',
          { ...dto, droppedOn: '2026-10-31' },
          NOW,
        ),
      ).rejects.toThrow(
        new BadRequestException(
          "The day they left can't be before the joining on 1 Nov 2026.",
        ),
      );
      // 2026-11-26T20:00Z is already 27 Nov in India: 27 Nov is today, 28 Nov is the future.
      const lateUtc = new Date('2026-11-26T20:00:00.000Z');
      await expect(
        service.record(
          ACCOUNTS,
          'p1',
          { ...dto, droppedOn: '2026-11-28' },
          lateUtc,
        ),
      ).rejects.toThrow(
        new BadRequestException("The day they left can't be in the future."),
      );
      await service.record(
        ACCOUNTS,
        'p1',
        { ...dto, droppedOn: '2026-11-27' },
        lateUtc,
      );
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('the joining day itself is accepted (day 0 serves nothing)', async () => {
      await service.record(
        ACCOUNTS,
        'p1',
        { ...dto, droppedOn: '2026-11-01' },
        NOW,
      );
      expect(
        tx.raw.vendorPayoutLiability.create.mock.calls[0]?.[0].data,
      ).toMatchObject({ daysServed: 0, amountPaise: 900_000 });
    });

    it('looks for a live liability of this payout only (REJECTED ones do not count)', async () => {
      await service.record(ACCOUNTS, 'p1', dto, NOW);
      expect(prisma.vendorPayoutLiability.findFirst).toHaveBeenCalledWith({
        where: { payoutId: 'p1', status: { not: 'REJECTED' } },
        select: { id: true },
      });
    });

    it('maps a unique violation on the write to the same 409 and rethrows anything else', async () => {
      prisma.$transaction.mockRejectedValueOnce(
        new PrismaNs.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(service.record(ACCOUNTS, 'p1', dto, NOW)).rejects.toThrow(
        new ConflictException(
          'This payout already has a replacement liability waiting or approved.',
        ),
      );
      const boom = new Error('db down');
      prisma.$transaction.mockRejectedValueOnce(boom);
      await expect(service.record(ACCOUNTS, 'p1', dto, NOW)).rejects.toBe(boom);
    });

    it('records the note (null when absent), the recorder and returns the re-read row', async () => {
      prisma.vendorPayoutLiability.findUniqueOrThrow.mockResolvedValue({
        id: 'l1',
        amountPaise: 600_000,
      });
      const res = await service.record(
        ACCOUNTS,
        'p1',
        { ...dto, note: 'Left on day 19' },
        NOW,
      );
      const data = tx.raw.vendorPayoutLiability.create.mock.calls[0]?.[0].data;
      expect(data).toMatchObject({
        note: 'Left on day 19',
        recordedById: 'acc',
        droppedOn: day('2026-11-20'),
      });
      expect(res).toEqual({ id: 'l1', amountPaise: 600_000 });
      expect(
        prisma.vendorPayoutLiability.findUniqueOrThrow,
      ).toHaveBeenCalledWith({ where: { id: 'l1' }, select: { id: true } });
    });
  });

  describe('find (scope of every decision)', () => {
    it('approve, reject, recover and net are a 404 for a liability outside the payout scope', async () => {
      prisma.vendorPayoutLiability.findFirst.mockResolvedValue(null);
      const calls = [
        () => service.approve(MANAGER, 'l1', {}, NOW),
        () => service.reject(MANAGER, 'l1', { note: 'No' }, NOW),
        () => service.recover(MANAGER, 'l1', {}, NOW),
        () => service.net(MANAGER, 'l1', { payoutId: 'p2' }, NOW),
      ];
      for (const call of calls) {
        await expect(call()).rejects.toThrow(
          new NotFoundException('This replacement liability was not found.'),
        );
      }
      expect(prisma.vendorPayoutLiability.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ id: 'l1' }, { payout: vendorPayoutScope(MANAGER) }] },
        select: { payoutId: true },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('approve: money and settling', () => {
    it('is a 409 when the liability is gone or no longer waiting, writing nothing', async () => {
      for (const found of [
        null,
        proposed({ status: 'APPROVED' }),
        proposed({ status: 'REJECTED' }),
      ]) {
        tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(found);
        await expect(
          service.approve(BOSS, 'l1', {}, NOW),
        ).rejects.toMatchObject({
          status: 409,
        });
      }
      expect(tx.raw.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
      expect(tx.raw.vendorPayoutLiability.updateMany).not.toHaveBeenCalled();
    });

    it('blocks a non-Owner recorder (Manager and Accounts) with a 403 and lets the Owner decide their own', async () => {
      for (const caller of [MANAGER, ACCOUNTS]) {
        tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
          proposed({ recordedById: caller.id }),
        );
        await expect(service.approve(caller, 'l1', {}, NOW)).rejects.toThrow(
          new ForbiddenException(
            'Someone else has to decide a liability you recorded.',
          ),
        );
      }
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        proposed({ recordedById: BOSS.id }),
      );
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(tx.raw.vendorPayoutLiability.updateMany).toHaveBeenCalledTimes(1);
    });

    it('is a 409 PAYOUT_CHANGED for a payout cancelled under the lock', async () => {
      tx = fakeTx(locked({ status: 'CANCELLED' }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(proposed());
      await expect(service.approve(BOSS, 'l1', {}, NOW)).rejects.toThrow(
        new ConflictException(PAYOUT_CHANGED),
      );
    });

    it('caps what is settled at what is owed now, and keeps that on the row and in the event', async () => {
      tx = fakeTx(locked({ amountPaise: 900_000, adjustmentPaise: -400_000 }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        proposed({ amountPaise: 800_000 }),
      );
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(
        tx.raw.vendorPayoutAdjustment.create.mock.calls[0]?.[0].data
          .amountPaise,
      ).toBe(-500_000);
      expect(
        tx.raw.vendorPayoutLiability.updateMany.mock.calls[0]?.[0].data,
      ).toMatchObject({
        amountPaise: 500_000,
        reducedPaise: 500_000,
        clawbackPaise: 0,
      });
      const note = tx.raw.vendorPayoutEvent.create.mock.calls.find(
        (c) => c[0].data.kind === 'LIABILITY_APPROVED',
      )?.[0].data.note;
      expect(note).toContain('₹5,000 of ₹8,000 recorded');
      expect(notifyLiabilityClawback).not.toHaveBeenCalled();
    });

    it('is a 409 when nothing is owed any more', async () => {
      tx = fakeTx(locked({ amountPaise: 900_000, adjustmentPaise: -900_000 }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(proposed());
      await expect(service.approve(BOSS, 'l1', {}, NOW)).rejects.toThrow(
        new ConflictException(
          'This liability changed while you were working. Reload and try again.',
        ),
      );
      expect(tx.raw.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    });

    it('an unpaid payout holds back the amount and stays due, with no claw-back and no notice', async () => {
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        proposed({ amountPaise: 500_000 }),
      );
      await service.approve(BOSS, 'l1', { note: 'Agreed' }, NOW);
      expect(
        tx.raw.vendorPayoutAdjustment.create.mock.calls[0]?.[0].data,
      ).toMatchObject({
        payoutId: 'p1',
        amountPaise: -500_000,
        byId: 'boss',
        reason: expect.stringMatching(/^Replacement liability: .*\.$/),
      });
      expect(tx.raw.vendorPayout.update).toHaveBeenCalledWith({
        where: { id: 'p1' },
        data: {
          adjustmentPaise: -500_000,
          approvedAt: null,
          approvedById: null,
        },
        select: { id: true },
      });
      expect(
        tx.raw.vendorPayoutLiability.updateMany.mock.calls[0]?.[0],
      ).toEqual({
        where: { id: 'l1', status: 'PROPOSED' },
        data: {
          status: 'APPROVED',
          decidedById: 'boss',
          decidedAt: NOW,
          decisionNote: 'Agreed',
          amountPaise: 500_000,
          adjustmentId: 'adj1',
          reducedPaise: 500_000,
          clawbackPaise: 0,
        },
      });
      expect(notifyLiabilityClawback).not.toHaveBeenCalled();
      const events = tx.raw.vendorPayoutEvent.create.mock.calls.map(
        (c) => c[0].data,
      );
      expect(events.map((e) => e.kind)).toEqual(['LIABILITY_APPROVED']);
      expect(events[0]).toMatchObject({
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: '₹5,000: ₹5,000 held back, ₹0 to recover. Agreed',
      });
    });

    it('a part-paid payout where the liability exceeds the unpaid part holds that back, owes only what is paid, settles PAID and keeps the rest as a claw-back', async () => {
      tx = fakeTx(locked({ paidPaise: 700_000 }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        proposed({ amountPaise: 500_000 }),
      );
      tx.raw.vendorPayoutPayment.findFirst.mockResolvedValue({
        paidOn: day('2026-11-10'),
        method: 'UPI',
        reference: 'UTR9',
        vendorInvoiceNo: null,
        paidById: 'acc',
      });
      tx.raw.vendorPayoutPayment.aggregate.mockResolvedValue({
        _sum: { tdsPaise: 7_000 },
      });
      await service.approve(BOSS, 'l1', {}, NOW);
      // owed 9,000, paid 7,000, unpaid 2,000: 2,000 held back, 3,000 to recover.
      expect(
        tx.raw.vendorPayoutAdjustment.create.mock.calls[0]?.[0].data
          .amountPaise,
      ).toBe(-200_000);
      expect(
        tx.raw.vendorPayoutLiability.updateMany.mock.calls[0]?.[0].data,
      ).toMatchObject({
        amountPaise: 500_000,
        reducedPaise: 200_000,
        clawbackPaise: 300_000,
      });
      expect(notifyLiabilityClawback).toHaveBeenCalledWith(
        tx.tx,
        BOSS,
        'l1',
        'APPROVED',
        300_000,
      );
      expect(tx.raw.vendorPayout.update.mock.calls[0]?.[0].data).toMatchObject({
        status: 'PAID',
        adjustmentPaise: -200_000,
      });
    });

    it('unpaid exactly equal to the amount leaves no claw-back', async () => {
      tx = fakeTx(locked({ paidPaise: 100_000 }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        proposed({ amountPaise: 800_000 }),
      );
      tx.raw.vendorPayoutPayment.findFirst.mockResolvedValue({
        paidOn: day('2026-11-10'),
        method: 'UPI',
        reference: null,
        vendorInvoiceNo: null,
        paidById: 'acc',
      });
      tx.raw.vendorPayoutPayment.aggregate.mockResolvedValue({
        _sum: { tdsPaise: null },
      });
      await service.approve(BOSS, 'l1', {}, NOW);
      const data =
        tx.raw.vendorPayoutLiability.updateMany.mock.calls[0]?.[0].data;
      expect(data).toMatchObject({ reducedPaise: 800_000, clawbackPaise: 0 });
      expect(data.decisionNote).toBeNull();
    });

    it('a fully paid payout has no adjustment and no payout update', async () => {
      tx = fakeTx(locked({ status: 'PAID', paidPaise: 900_000 }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        proposed({ amountPaise: 900_000 }),
      );
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(tx.raw.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
      expect(tx.raw.vendorPayout.update).not.toHaveBeenCalled();
      expect(
        tx.raw.vendorPayoutLiability.updateMany.mock.calls[0]?.[0].data,
      ).toMatchObject({
        adjustmentId: null,
        reducedPaise: 0,
        clawbackPaise: 900_000,
      });
    });

    it('cancels an unpaid payout when the liability takes everything, with the reason and a CANCELLED event', async () => {
      tx = fakeTx(locked({ approvedAt: NOW }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        proposed({ amountPaise: 900_000 }),
      );
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(tx.raw.vendorPayout.update.mock.calls[0]?.[0].data).toEqual({
        adjustmentPaise: -900_000,
        approvedAt: null,
        approvedById: null,
        status: 'CANCELLED',
        cancelledReason: 'Replacement liability: nothing is left to pay.',
      });
      const events = tx.raw.vendorPayoutEvent.create.mock.calls.map(
        (c) => c[0].data,
      );
      // The approval is taken back first, then the status change, then the decision itself.
      expect(events.map((e) => e.kind)).toEqual([
        'APPROVAL_REVOKED',
        'CANCELLED',
        'LIABILITY_APPROVED',
      ]);
      expect(events[1]).toMatchObject({
        fromStatus: 'DUE',
        toStatus: 'CANCELLED',
        note: 'Replacement liability settled what was owed.',
      });
      expect(events[2]).toMatchObject({
        fromStatus: 'DUE',
        toStatus: 'CANCELLED',
      });
    });

    it('marks a part-paid payout PAID when what is left unpaid is held back, copying the latest payment and the TDS total', async () => {
      tx = fakeTx(locked({ paidPaise: 700_000 }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        proposed({ amountPaise: 200_000 }),
      );
      tx.raw.vendorPayoutPayment.findFirst.mockResolvedValue({
        paidOn: day('2026-11-10'),
        method: 'UPI',
        reference: 'UTR9',
        vendorInvoiceNo: 'INV-1',
        paidById: 'acc',
      });
      tx.raw.vendorPayoutPayment.aggregate.mockResolvedValue({
        _sum: { tdsPaise: 7_000 },
      });
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(tx.raw.vendorPayoutPayment.findFirst).toHaveBeenCalledWith({
        where: { payoutId: 'p1', reversedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          paidOn: true,
          method: true,
          reference: true,
          vendorInvoiceNo: true,
          paidById: true,
        },
      });
      expect(tx.raw.vendorPayout.update.mock.calls[0]?.[0].data).toMatchObject({
        status: 'PAID',
        paidOn: day('2026-11-10'),
        method: 'UPI',
        reference: 'UTR9',
        vendorInvoiceNo: 'INV-1',
        paidById: 'acc',
        tdsPaise: 7_000,
      });
      expect(
        tx.raw.vendorPayoutEvent.create.mock.calls.map((c) => c[0].data.kind),
      ).toEqual(['PAID', 'LIABILITY_APPROVED']);
    });

    it('a PAID settle with no payment in force is a 409, and a null TDS sum is 0', async () => {
      tx = fakeTx(locked({ paidPaise: 700_000 }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        proposed({ amountPaise: 200_000 }),
      );
      tx.raw.vendorPayoutPayment.findFirst.mockResolvedValue(null);
      tx.raw.vendorPayoutPayment.aggregate.mockResolvedValue({
        _sum: { tdsPaise: null },
      });
      await expect(service.approve(BOSS, 'l1', {}, NOW)).rejects.toMatchObject({
        status: 409,
      });
      expect(tx.raw.vendorPayout.update).not.toHaveBeenCalled();
      tx.raw.vendorPayoutPayment.findFirst.mockResolvedValue({
        paidOn: day('2026-11-10'),
        method: 'UPI',
        reference: null,
        vendorInvoiceNo: null,
        paidById: 'acc',
      });
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(tx.raw.vendorPayout.update.mock.calls[0]?.[0].data.tdsPaise).toBe(
        0,
      );
    });

    it('revokes the approval of an approved payout before the adjustment lands, only when it was approved', async () => {
      tx = fakeTx(locked({ approvedAt: NOW }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(proposed());
      await service.approve(BOSS, 'l1', {}, NOW);
      expect(
        tx.raw.vendorPayoutEvent.create.mock.calls.map((c) => c[0].data.kind),
      ).toEqual(['APPROVAL_REVOKED', 'LIABILITY_APPROVED']);
    });

    it('is a 409 when the decision update matches nothing (the transaction rolls back)', async () => {
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(proposed());
      tx.raw.vendorPayoutLiability.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.approve(BOSS, 'l1', {}, NOW)).rejects.toMatchObject({
        status: 409,
      });
      expect(notifyLiabilityClawback).not.toHaveBeenCalled();
    });
  });

  describe('reject', () => {
    it('locks the payout, writes REJECTED with the note and leaves the payout alone', async () => {
      tx = fakeTx(locked({ status: 'PAID', paidPaise: 900_000 }));
      await service.reject(MANAGER, 'l1', { note: 'Not our dropout' }, NOW);
      expect(tx.raw.vendorPayoutLiability.updateMany).toHaveBeenCalledWith({
        where: { id: 'l1', status: 'PROPOSED' },
        data: {
          status: 'REJECTED',
          decidedById: 'mgr',
          decidedAt: NOW,
          decisionNote: 'Not our dropout',
        },
      });
      expect(tx.raw.vendorPayoutEvent.create).toHaveBeenCalledWith({
        data: {
          payoutId: 'p1',
          kind: 'LIABILITY_REJECTED',
          fromStatus: 'PAID',
          toStatus: 'PAID',
          note: 'Not our dropout',
          byId: 'mgr',
        },
        select: { id: true },
      });
      expect(tx.raw.vendorPayout.update).not.toHaveBeenCalled();
      expect(tx.raw.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    });

    it('is a 409 with no event when the liability is no longer waiting', async () => {
      tx.raw.vendorPayoutLiability.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.reject(BOSS, 'l1', { note: 'No' }, NOW),
      ).rejects.toMatchObject({ status: 409 });
      expect(tx.raw.vendorPayoutEvent.create).not.toHaveBeenCalled();
    });
  });

  describe('recover', () => {
    it('marks the claw-back received by hand, naming what was still open after the offsets', async () => {
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue({
        clawbackPaise: 500_000,
        offsets: [{ offsetPaise: 200_000 }],
      });
      await service.recover(ACCOUNTS, 'l1', { note: 'Cheque' }, NOW);
      expect(tx.raw.$queryRaw).toHaveBeenCalledTimes(2);
      expect(tx.raw.vendorPayoutLiability.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'l1',
          status: 'APPROVED',
          recoveredAt: null,
          clawbackPaise: { gt: 0 },
        },
        data: {
          recoveredAt: NOW,
          recoveredById: 'acc',
          recoveryNote: 'Cheque',
        },
      });
      expect(tx.raw.vendorPayoutEvent.create).toHaveBeenCalledWith({
        data: {
          payoutId: 'p1',
          kind: 'CLAWBACK_RECOVERED',
          fromStatus: 'DUE',
          toStatus: 'DUE',
          note: 'Recovered ₹3,000 by hand. Cheque',
          byId: 'acc',
        },
        select: { id: true },
      });
    });

    it('the full claw-back when nothing was netted, a null note, and no trailing sentence', async () => {
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue({
        clawbackPaise: 500_000,
        offsets: [],
      });
      await service.recover(ACCOUNTS, 'l1', {}, NOW);
      expect(
        tx.raw.vendorPayoutLiability.updateMany.mock.calls[0]?.[0].data
          .recoveryNote,
      ).toBeNull();
      expect(tx.raw.vendorPayoutEvent.create.mock.calls[0]?.[0].data.note).toBe(
        'Recovered ₹5,000 by hand',
      );
    });

    it('is a 409 with no event when there is no open claw-back', async () => {
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(null);
      tx.raw.vendorPayoutLiability.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.recover(ACCOUNTS, 'l1', {}, NOW)).rejects.toThrow(
        new ConflictException('There is no open claw-back on this liability.'),
      );
      expect(tx.raw.vendorPayoutEvent.create).not.toHaveBeenCalled();
    });
  });

  describe('net', () => {
    const liability = (over: Record<string, unknown> = {}) => ({
      status: 'APPROVED',
      clawbackPaise: 500_000,
      recoveredAt: null,
      offsets: [],
      ...over,
    });

    beforeEach(() => {
      prisma.vendorPayout.findUniqueOrThrow.mockResolvedValue({
        vendorId: 'v1',
        code: 7,
        status: 'PAID',
      });
      prisma.vendorPayout.findFirst.mockResolvedValue({
        id: 'p2',
        vendorId: 'v1',
        code: 12,
      });
      tx = fakeTx(locked({ amountPaise: 900_000 }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(liability());
    });

    it('is a 404 for a target outside the caller scope, reading it through the scope', async () => {
      prisma.vendorPayout.findFirst.mockResolvedValue(null);
      await expect(
        service.net(MANAGER, 'l1', { payoutId: 'p2' }, NOW),
      ).rejects.toThrow(
        new NotFoundException('This vendor payout was not found.'),
      );
      expect(prisma.vendorPayout.findFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [{ id: 'p2' }, vendorPayoutScope(MANAGER)],
      });
    });

    it('is a 400 for a target of another vendor or the source itself', async () => {
      const msg =
        'A claw-back is netted against another payout of the same vendor.';
      prisma.vendorPayout.findFirst.mockResolvedValue({
        id: 'p2',
        vendorId: 'v2',
        code: 12,
      });
      await expect(
        service.net(ACCOUNTS, 'l1', { payoutId: 'p2' }, NOW),
      ).rejects.toThrow(new BadRequestException(msg));
      prisma.vendorPayout.findFirst.mockResolvedValue({
        id: 'p1',
        vendorId: 'v1',
        code: 7,
      });
      await expect(
        service.net(ACCOUNTS, 'l1', { payoutId: 'p1' }, NOW),
      ).rejects.toThrow(new BadRequestException(msg));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('is a 409 for a target that is not due, before the liability is read', async () => {
      for (const status of ['PAID', 'CANCELLED'] as const) {
        tx = fakeTx(locked({ status }));
        await expect(
          service.net(ACCOUNTS, 'l1', { payoutId: 'p2' }, NOW),
        ).rejects.toThrow(
          new ConflictException(
            'Only a payout that is still due can take the claw-back.',
          ),
        );
        expect(tx.raw.vendorPayoutLiability.findUnique).not.toHaveBeenCalled();
      }
    });

    it('is a 409 when the liability has nothing open (missing, not approved, recovered, no claw-back, fully netted)', async () => {
      const cases = [
        null,
        liability({ status: 'PROPOSED' }),
        liability({ recoveredAt: NOW }),
        liability({ clawbackPaise: 0 }),
        liability({ clawbackPaise: null }),
        liability({ offsets: [{ offsetPaise: 500_000 }] }),
      ];
      for (const row of cases) {
        tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(row);
        await expect(
          service.net(ACCOUNTS, 'l1', { payoutId: 'p2' }, NOW),
        ).rejects.toThrow(
          new ConflictException(
            'There is no open claw-back on this liability.',
          ),
        );
      }
      expect(tx.raw.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    });

    it('locks the target payout, then the liability, before it reads the liability', async () => {
      await service.net(ACCOUNTS, 'l1', { payoutId: 'p2' }, NOW);
      expect(tx.raw.$queryRaw).toHaveBeenCalledTimes(2);
      expect(tx.raw.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
        tx.raw.vendorPayoutLiability.findUnique.mock.invocationCallOrder[0] ??
          0,
      );
    });

    it('is a 409 naming what is owed when the target has no room (owes one paisa above paid)', async () => {
      tx = fakeTx(locked({ amountPaise: 900_000, paidPaise: 899_999 }));
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(liability());
      await expect(
        service.net(ACCOUNTS, 'l1', { payoutId: 'p2' }, NOW),
      ).rejects.toThrow(
        new ConflictException(
          'This payout owes nothing more than it has been paid (₹0.01 still owed), so it cannot take any of the ₹5,000 claw-back. Pick another payout or mark it recovered by hand.',
        ),
      );
      expect(tx.raw.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
    });

    it('takes what fits, keeps the claw-back open with the balance, revokes an approval and logs three events', async () => {
      // owes 9,000, paid 6,000: room 2,999.99; remaining 5,000 -> takes 299,999 paise.
      tx = fakeTx(
        locked({ paidPaise: 600_000, adjustmentPaise: 0, approvedAt: NOW }),
      );
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(liability());
      await service.net(
        ACCOUNTS,
        'l1',
        { payoutId: 'p2', note: 'Offset' },
        NOW,
      );
      expect(tx.raw.vendorPayoutAdjustment.create).toHaveBeenCalledWith({
        data: {
          payoutId: 'p2',
          amountPaise: -299_999,
          reason: 'Claw-back netted from VPY-0007.',
          byId: 'acc',
        },
        select: { id: true },
      });
      expect(tx.raw.vendorPayoutLiabilityOffset.create).toHaveBeenCalledWith({
        data: {
          liabilityId: 'l1',
          payoutId: 'p2',
          adjustmentId: 'adj1',
          offsetPaise: 299_999,
          balanceAfterPaise: 200_001,
          byId: 'acc',
        },
        select: { id: true },
      });
      // The balance is not zero: the liability stays unrecovered.
      expect(tx.raw.vendorPayoutLiability.updateMany).not.toHaveBeenCalled();
      expect(tx.raw.vendorPayout.update).toHaveBeenCalledWith({
        where: { id: 'p2' },
        data: {
          adjustmentPaise: -299_999,
          approvedAt: null,
          approvedById: null,
        },
        select: { id: true },
      });
      const events = tx.raw.vendorPayoutEvent.create.mock.calls.map(
        (c) => c[0].data,
      );
      expect(events.map((e) => [e.payoutId, e.kind])).toEqual([
        ['p2', 'APPROVAL_REVOKED'],
        ['p2', 'ADJUSTED'],
        ['p1', 'CLAWBACK_OFFSET'],
      ]);
      expect(events[1].note).toBe('-₹2,999.99: claw-back netted from VPY-0007');
      expect(events[2]).toMatchObject({
        fromStatus: 'PAID',
        toStatus: 'PAID',
        note: '₹2,999.99 netted against VPY-0012, ₹2,000.01 still to recover. Offset',
      });
    });

    it('marks the claw-back recovered when the balance reaches zero, with the note cut to the limit', async () => {
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        liability({
          clawbackPaise: 300_000,
          offsets: [{ offsetPaise: 100_000 }],
        }),
      );
      const long = 'x'.repeat(MAX_LIABILITY_NOTE);
      await service.net(ACCOUNTS, 'l1', { payoutId: 'p2', note: long }, NOW);
      const claimed =
        tx.raw.vendorPayoutLiability.updateMany.mock.calls[0]?.[0];
      expect(claimed.where).toEqual({
        id: 'l1',
        status: 'APPROVED',
        recoveredAt: null,
      });
      expect(claimed.data).toMatchObject({
        recoveredAt: NOW,
        recoveredById: 'acc',
      });
      expect(claimed.data.recoveryNote).toHaveLength(MAX_LIABILITY_NOTE);
      expect(
        claimed.data.recoveryNote.startsWith(
          'Netted ₹2,000 against VPY-0012. ',
        ),
      ).toBe(true);
      // No approval to take back here.
      expect(
        tx.raw.vendorPayoutEvent.create.mock.calls.map((c) => c[0].data.kind),
      ).toEqual(['ADJUSTED', 'CLAWBACK_OFFSET']);
    });

    it('is a 409 when the zero-balance claim matches nothing', async () => {
      tx.raw.vendorPayoutLiability.updateMany.mockResolvedValue({ count: 0 });
      tx.raw.vendorPayoutLiability.findUnique.mockResolvedValue(
        liability({ clawbackPaise: 100_000 }),
      );
      await expect(
        service.net(ACCOUNTS, 'l1', { payoutId: 'p2' }, NOW),
      ).rejects.toMatchObject({ status: 409 });
      expect(tx.raw.vendorPayout.update).not.toHaveBeenCalled();
    });
  });
});
