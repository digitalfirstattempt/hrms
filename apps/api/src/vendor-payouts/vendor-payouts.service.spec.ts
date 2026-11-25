import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { VendorPayoutKind } from '@fa/shared';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LEFT_JOINED_REASON, PAYOUT_CHANGED } from './payout-sync.js';
import { releasedOf, VendorPayoutsService } from './vendor-payouts.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PAYOUT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const NOW = new Date('2026-10-13T06:00:00Z');
const ACCOUNTS = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'ACCOUNTS' as const,
};
const dto = { paidOn: '2026-10-13', method: 'UPI' as const };

/** The row `lockPayout` reads: ₹49,980 owed, nothing paid. */
const LOCKED = {
  status: 'DUE',
  amountPaise: 4_998_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  dueOn: new Date('2026-10-31T00:00:00.000Z'),
  approvedAt: new Date('2026-10-12T06:00:00Z') as Date | null,
  heldAt: null as Date | null,
};

/** What the eligibility re-read under the lock answers: due, no replacement period, client paid, no open liability. */
const ELIGIBLE_FACTS = {
  status: 'DUE',
  dueOn: new Date('2026-10-01T00:00:00.000Z'),
  replacementEndsOn: null,
  seatEligibleOn: null,
  needsClientPaid: true,
  liabilities: [],
  // The release read (T-1711): no client invoice line, so no pro-rata cap applies.
  kind: 'FLAT',
  basisPoints: null,
  joining: {
    _count: { invoiceLines: 1 },
    invoiceLines: [] as object[],
    submission: { _count: { invoiceLines: 0 }, invoiceLines: [] },
  },
};

/** A prisma whose `findFirst` answers `payout` and whose transaction runs on `tx`. */
function prismaWith(payout: object | null, tx: object = {}) {
  return {
    vendorPayout: { findFirst: vi.fn().mockResolvedValue(payout) },
    invoice: { fields: {} },
    $transaction: vi.fn((run: (t: object) => unknown) => run(tx)),
  };
}

function service(prisma: object) {
  return new VendorPayoutsService(prisma as unknown as PrismaService);
}

/** A due payout of ₹49,980 for a candidate who joined on 1 Oct 2026. */
const DUE = {
  status: 'DUE',
  code: 12,
  vendorId: 'vendor-1',
  joining: {
    joiningDate: new Date('2026-10-01T00:00:00.000Z'),
    submission: { candidate: { name: 'Deepa' } },
  },
};

describe('VendorPayoutsService.markPaid', () => {
  it('refuses a date in the future before touching the database', async () => {
    const prisma = prismaWith(DUE);
    await expect(
      service(prisma).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, paidOn: '2026-10-14' },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException("The date paid can't be in the future."),
    );
    expect(prisma.vendorPayout.findFirst).not.toHaveBeenCalled();
  });

  it('is a 404 outside the scope and a 409 for a paid or cancelled payout', async () => {
    await expect(
      service(prismaWith(null)).markPaid(ACCOUNTS, PAYOUT, dto, NOW),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service(prismaWith({ ...DUE, status: 'PAID' })).markPaid(
        ACCOUNTS,
        PAYOUT,
        dto,
        NOW,
      ),
    ).rejects.toThrow(new ConflictException('This payout is already paid.'));
    await expect(
      service(prismaWith({ ...DUE, status: 'CANCELLED' })).markPaid(
        ACCOUNTS,
        PAYOUT,
        dto,
        NOW,
      ),
    ).rejects.toThrow(
      new ConflictException("This payout is cancelled, so it can't be paid."),
    );
  });

  it('refuses a date before the joining', async () => {
    await expect(
      service(prismaWith(DUE)).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, paidOn: '2026-09-30' },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        "The date paid can't be before the joining date (1 Oct 2026).",
      ),
    );
  });

  /** A transaction whose payout row lock answers `locked`. */
  function lockedTx(locked: object) {
    return {
      $queryRaw: vi.fn().mockResolvedValue([locked]),
      // The vendor is approved unless a test says so (T-846, D-295).
      vendor: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ verificationStatus: 'APPROVED' }),
        // The vendor's paid notice (T-2342): the main login gets it.
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'vendor-1',
            agencyId: ACCOUNTS.agencyId,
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
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEmail: { createMany: vi.fn() },
      invoice: { fields: {} },
      vendorPayout: {
        update: vi.fn(),
        updateMany: vi.fn(),
        findUniqueOrThrow: vi.fn().mockResolvedValue(ELIGIBLE_FACTS),
      },
      vendorPayoutPayment: {
        create: vi.fn().mockResolvedValue({ id: 'payment-1' }),
        aggregate: vi.fn().mockResolvedValue({ _sum: { tdsPaise: 0 } }),
      },
      vendorPayoutEvent: { create: vi.fn() },
    };
  }

  it('tells the vendor of each payment in the transaction: amount, day, code, candidate, no reference (T-2342)', async () => {
    const tx = lockedTx(LOCKED);
    const prisma = prismaWith(DUE, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce(DUE)
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, amountPaise: 1_000_000, reference: 'UTR-77' },
        NOW,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorNotification.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(tx.vendorNotification.createManyAndReturn).toHaveBeenCalledWith({
      data: [
        {
          vendorId: 'vendor-1',
          kind: 'VENDOR_PORTAL_PAYOUT_PAID',
          documentKey: 'vendor-payout-paid:payment-1',
          message: '₹10,000 of VPY-0012 for Deepa was paid on 13 Oct 2026.',
          hidden: false,
        },
      ],
      select: { vendorId: true, kind: true, message: true },
      skipDuplicates: true,
    });
  });

  it('refuses to pay a vendor that is not approved, before anything is written (T-846, D-295)', async () => {
    const tx = lockedTx(LOCKED);
    tx.vendor.findUnique.mockResolvedValue({
      verificationStatus: 'IN_VERIFICATION',
    });
    await expect(
      service(prismaWith(DUE, tx)).markPaid(ACCOUNTS, PAYOUT, dto, NOW),
    ).rejects.toThrow('This vendor has not been approved yet.');
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
  });

  it('refuses to pay a payout on hold, before anything is written (T-1729)', async () => {
    const tx = lockedTx({ ...LOCKED, heldAt: NOW });
    await expect(
      service(prismaWith(DUE, tx)).markPaid(ACCOUNTS, PAYOUT, dto, NOW),
    ).rejects.toThrow(
      'This payout is on hold. Release the hold before paying it.',
    );
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
  });

  it('refuses TDS above the payment and an amount above what is owed, naming them', async () => {
    await expect(
      service(prismaWith(DUE, lockedTx(LOCKED))).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, amountPaise: 1_000_000, tdsPaise: 1_000_001 },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        "The TDS can't be more than the payment of ₹10,000.",
      ),
    );
    await expect(
      service(
        prismaWith(DUE, lockedTx({ ...LOCKED, paidPaise: 1_000_000 })),
      ).markPaid(ACCOUNTS, PAYOUT, { ...dto, amountPaise: 3_998_001 }, NOW),
    ).rejects.toThrow(
      new BadRequestException(
        "The payment can't be more than the ₹39,980 still owed on this payout.",
      ),
    );
  });

  it('a part payment keeps the payout due and writes a PART_PAID event', async () => {
    const tx = lockedTx(LOCKED);
    const prisma = prismaWith(DUE, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce(DUE)
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, amountPaise: 1_000_000 },
        NOW,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: PAYOUT },
      data: { paidPaise: 1_000_000 },
      select: { id: true },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'PART_PAID', toStatus: 'DUE' }),
      }),
    );
  });

  /** A client invoice in force that has collected half: ₹49,980 owed releases ₹24,990 (T-1711). */
  function halfCollected(tx: ReturnType<typeof lockedTx>) {
    tx.vendorPayout.findUniqueOrThrow.mockResolvedValue({
      ...ELIGIBLE_FACTS,
      joining: {
        ...ELIGIBLE_FACTS.joining,
        invoiceLines: [
          {
            invoice: {
              totalPaise: 1_000_000,
              settledPaise: 500_000,
              offsetPaise: 0,
            },
          },
        ],
      },
    });
  }

  it('refuses a payment above what the receipts release, before anything is written (T-1711)', async () => {
    const tx = lockedTx(LOCKED);
    halfCollected(tx);
    await expect(
      service(prismaWith(DUE, tx)).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, amountPaise: 2_499_001 },
        NOW,
      ),
    ).rejects.toThrow(
      "This payout can't be paid beyond what the client has paid for: ₹24,990 is released so far.",
    );
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
  });

  it('pays the released share by default, and lets only the Owner go past it with a reason (T-1711)', async () => {
    const tx = lockedTx(LOCKED);
    halfCollected(tx);
    const prisma = prismaWith(DUE, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce(DUE)
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).markPaid(ACCOUNTS, PAYOUT, dto, NOW),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { paidPaise: 2_499_000 } }),
    );
    const again = lockedTx(LOCKED);
    halfCollected(again);
    await expect(
      service(prismaWith(DUE, again)).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, amountPaise: 4_998_000, overrideReason: 'Client confirmed.' },
        NOW,
      ),
    ).rejects.toThrow(ForbiddenException);
    const owner = lockedTx(LOCKED);
    halfCollected(owner);
    const ownerPrisma = prismaWith(DUE, owner);
    ownerPrisma.vendorPayout.findFirst
      .mockResolvedValueOnce(DUE)
      .mockResolvedValueOnce(null);
    await expect(
      service(ownerPrisma).markPaid(
        { ...ACCOUNTS, role: 'BOSS' as const },
        PAYOUT,
        { ...dto, amountPaise: 4_998_000, overrideReason: 'Client confirmed.' },
        NOW,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(owner.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'PAID',
          note: 'Release override: Client confirmed.',
        }),
      }),
    );
  });

  it('the payment that covers what is owed marks the payout paid', async () => {
    const tx = lockedTx({ ...LOCKED, paidPaise: 1_000_000 });
    tx.vendorPayoutPayment.aggregate.mockResolvedValue({
      _sum: { tdsPaise: 40_000 },
    });
    const prisma = prismaWith(DUE, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce(DUE)
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).markPaid(ACCOUNTS, PAYOUT, dto, NOW),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PAID',
          paidPaise: 4_998_000,
          tdsPaise: 40_000,
        }),
      }),
    );
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'PAID', toStatus: 'PAID' }),
      }),
    );
  });

  it('writes nothing when the payout is no longer due under the lock', async () => {
    const tx = lockedTx({ ...LOCKED, status: 'CANCELLED' });
    await expect(
      service(prismaWith(DUE, tx)).markPaid(ACCOUNTS, PAYOUT, dto, NOW),
    ).rejects.toThrow(new ConflictException(PAYOUT_CHANGED));
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });
});

describe('VendorPayoutsService.reverse', () => {
  const PAID = {
    status: 'PAID',
    paidPaise: 4_998_000,
    joiningId: 'j',
    joining: { submissionId: 's' },
  };

  /** The submission lock first, then the payout lock (the order a stage move takes). */
  function txWith(stillJoined: number, locked: object, payments = 1) {
    return {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([locked]),
      invoice: { fields: {} },
      vendorPayout: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn(),
        findUniqueOrThrow: vi.fn().mockResolvedValue(ELIGIBLE_FACTS),
      },
      vendorPayoutLiability: { findFirst: vi.fn().mockResolvedValue(null) },
      vendorPayoutPayment: {
        findFirst: vi
          .fn()
          .mockResolvedValue(
            payments
              ? { id: 'pay', amountPaise: 4_998_000, reversedAt: null }
              : null,
          ),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      vendorPayoutEvent: { create: vi.fn() },
      joining: { count: vi.fn().mockResolvedValue(stillJoined) },
    };
  }

  const LOCKED_PAID = { ...LOCKED, status: 'PAID', paidPaise: 4_998_000 };

  it('is a 409 for a payout with nothing paid', async () => {
    await expect(
      service(prismaWith({ ...PAID, status: 'DUE', paidPaise: 0 })).reverse(
        ACCOUNTS,
        PAYOUT,
        'Wrong account.',
        NOW,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('cancels the payout when its candidate is no longer at Joined', async () => {
    const tx = txWith(0, LOCKED_PAID);
    // The re-read after the write is the second findFirst; stop there.
    const prisma = prismaWith(PAID, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce(PAID)
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).reverse(ACCOUNTS, PAYOUT, 'Wrong account.', NOW),
    ).rejects.toThrow(NotFoundException);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'CANCELLED', cancelledReason: LEFT_JOINED_REASON },
      }),
    );
    expect(tx.vendorPayoutEvent.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'REVERSED' }),
      }),
    );
    expect(tx.vendorPayoutEvent.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'APPROVAL_REVOKED' }),
      }),
    );
    expect(tx.vendorPayoutEvent.create).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'CANCELLED' }),
      }),
    );
  });

  it('leaves the payout due when its candidate is still at Joined', async () => {
    const tx = txWith(1, LOCKED_PAID);
    const prisma = prismaWith(PAID, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce(PAID)
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).reverse(ACCOUNTS, PAYOUT, 'Wrong account.', NOW),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
    expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ approvedAt: null, approvedById: null }),
      }),
    );
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledTimes(2);
    expect(tx.vendorPayoutEvent.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'APPROVAL_REVOKED' }),
      }),
    );
  });

  it('reversing one of two payments is a PART_REVERSED and never cancels', async () => {
    const tx = txWith(0, {
      ...LOCKED_PAID,
      paidPaise: 6_000_000,
      amountPaise: 6_000_000,
    });
    tx.vendorPayoutPayment.findFirst.mockResolvedValue({
      id: 'pay',
      amountPaise: 1_000_000,
      reversedAt: null,
    });
    const prisma = prismaWith({ ...PAID, paidPaise: 6_000_000 }, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce({ ...PAID, paidPaise: 6_000_000 })
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).reverse(ACCOUNTS, PAYOUT, 'Wrong account.', NOW),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ paidPaise: 5_000_000, status: 'DUE' }),
      }),
    );
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'PART_REVERSED',
          fromStatus: 'PAID',
          toStatus: 'DUE',
        }),
      }),
    );
  });

  it('is a 404 for a payment of another payout', async () => {
    const tx = txWith(1, LOCKED_PAID, 0);
    await expect(
      service(prismaWith(PAID, tx)).reverse(
        ACCOUNTS,
        PAYOUT,
        'Wrong account.',
        NOW,
        '3b7f0c1e-9a2d-4e6b-8d1f-5a4c3b2e1d0f',
      ),
    ).rejects.toThrow(new NotFoundException('This payment was not found.'));
  });
});

describe('VendorPayoutsService.markPaid eligibility', () => {
  it('refuses to pay an approved payout whose client invoice is no longer paid', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([LOCKED]),
      vendor: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ verificationStatus: 'APPROVED' }),
      },
      invoice: { fields: {} },
      vendorPayout: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          ...ELIGIBLE_FACTS,
          joining: {
            _count: { invoiceLines: 0 },
            submission: { _count: { invoiceLines: 0 } },
          },
        }),
      },
      vendorPayoutPayment: { create: vi.fn() },
    };
    await expect(
      service(prismaWith(DUE, tx)).markPaid(ACCOUNTS, PAYOUT, dto, NOW),
    ).rejects.toThrow("can't be paid yet: client invoice not paid in full");
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
  });
});

describe('VendorPayoutsService.adjust', () => {
  const adjustTx = (locked: object) => ({
    $queryRaw: vi.fn().mockResolvedValue([locked]),
    vendorPayout: { update: vi.fn() },
    vendorPayoutAdjustment: { create: vi.fn() },
    vendorPayoutEvent: { create: vi.fn() },
  });

  it('is a 404 outside the scope and a 409 for a paid or cancelled payout', async () => {
    const body = { amountPaise: -100, reason: 'Held back.' };
    await expect(
      service(prismaWith(null)).adjust(ACCOUNTS, PAYOUT, body, NOW),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service(prismaWith({ status: 'PAID' })).adjust(
        ACCOUNTS,
        PAYOUT,
        body,
        NOW,
      ),
    ).rejects.toThrow(ConflictException);
    await expect(
      service(prismaWith({ status: 'CANCELLED' })).adjust(
        ACCOUNTS,
        PAYOUT,
        body,
        NOW,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('refuses an adjustment that takes what is owed down to what is paid', async () => {
    const tx = adjustTx({ ...LOCKED, paidPaise: 1_000_000 });
    await expect(
      service(prismaWith({ status: 'DUE' }, tx)).adjust(
        ACCOUNTS,
        PAYOUT,
        { amountPaise: -3_998_000, reason: 'Held back.' },
        NOW,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(tx.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
  });

  it('adds the adjustment, moves the sum and writes an ADJUSTED event', async () => {
    const tx = adjustTx(LOCKED);
    const prisma = prismaWith({ status: 'DUE' }, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce({ status: 'DUE' })
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).adjust(
        ACCOUNTS,
        PAYOUT,
        { amountPaise: -50_000, reason: 'Held back.' },
        NOW,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: PAYOUT },
      data: { adjustmentPaise: -50_000, approvedAt: null, approvedById: null },
      select: { id: true },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'ADJUSTED' }),
      }),
    );
  });
});

describe('VendorPayoutsService.cancel', () => {
  const REASON = 'Left in the first week.';

  it('is a 404 outside the scope and a 409 for a paid or cancelled payout', async () => {
    await expect(
      service(prismaWith(null)).cancel(ACCOUNTS, PAYOUT, REASON, NOW),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service(prismaWith({ status: 'PAID', paidPaise: 100 })).cancel(
        ACCOUNTS,
        PAYOUT,
        REASON,
        NOW,
      ),
    ).rejects.toThrow(
      new ConflictException(
        "This payout has a payment, so it can't be cancelled. Reverse the payments first.",
      ),
    );
    await expect(
      service(prismaWith({ status: 'CANCELLED', paidPaise: 0 })).cancel(
        ACCOUNTS,
        PAYOUT,
        REASON,
        NOW,
      ),
    ).rejects.toThrow(
      new ConflictException('This payout is already cancelled.'),
    );
  });

  it('cancels only a payout still due, with the reason on the row and the event', async () => {
    const tx = {
      vendorPayout: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      vendorPayoutEvent: { create: vi.fn() },
    };
    const prisma = prismaWith({ status: 'DUE', paidPaise: 0 }, tx);
    // The re-read after the write is the second findFirst; stop there.
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce({ status: 'DUE', paidPaise: 0 })
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).cancel(ACCOUNTS, PAYOUT, REASON, NOW),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith({
      where: { id: PAYOUT, status: 'DUE', paidPaise: 0 },
      data: { status: 'CANCELLED', cancelledReason: REASON },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          payoutId: PAYOUT,
          kind: 'CANCELLED',
          fromStatus: 'DUE',
          toStatus: 'CANCELLED',
          note: REASON,
          byId: ME,
        },
      }),
    );
  });

  it('writes no audit row when the payout changed after it was read', async () => {
    const tx = {
      vendorPayout: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      vendorPayoutEvent: { create: vi.fn() },
    };
    await expect(
      service(prismaWith({ status: 'DUE', paidPaise: 0 }, tx)).cancel(
        ACCOUNTS,
        PAYOUT,
        REASON,
        NOW,
      ),
    ).rejects.toThrow(new ConflictException(PAYOUT_CHANGED));
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });
});

describe('releasedOf (T-1729 wiring)', () => {
  const invoice = { totalPaise: 100000, settledPaise: 50000, offsetPaise: 0 };
  const base = {
    status: 'DUE',
    heldAt: null as Date | null,
    kind: 'FLAT' as VendorPayoutKind,
    basisPoints: null as number | null,
    amountPaise: 8000,
    adjustmentPaise: 0,
    paidPaise: 0,
  };
  it('scales a flat payout by the collected share', () => {
    expect(releasedOf(base, invoice)).toBe(4000);
  });
  it('releases a percent payout from the amount received', () => {
    expect(
      releasedOf(
        { ...base, kind: 'PERCENT_OF_CTC', basisPoints: 1000 },
        invoice,
      ),
    ).toBe(5000);
  });
  it('counts the adjustment in what is owed', () => {
    expect(releasedOf({ ...base, adjustmentPaise: 2000 }, invoice)).toBe(5000);
  });
  it('releases nothing for a cancelled payout', () => {
    expect(releasedOf({ ...base, status: 'CANCELLED' }, invoice)).toBe(0);
  });
  it('releases nothing new while on hold, keeping what is paid', () => {
    const held = { ...base, heldAt: NOW };
    expect(releasedOf(held, invoice)).toBe(0);
    expect(releasedOf({ ...held, paidPaise: 1500 }, invoice)).toBe(1500);
  });
  it('never drops below what is already paid', () => {
    expect(releasedOf({ ...base, paidPaise: 6000 }, invoice)).toBe(6000);
  });
});
