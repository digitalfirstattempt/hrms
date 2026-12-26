import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MAX_PAYOUT_PAISE, type VendorPayoutKind } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LEFT_JOINED_REASON, PAYOUT_CHANGED } from './payout-sync.js';
import { vendorPayoutScope } from '../common/data-scope.js';
import {
  approvalWhere,
  clientOwesNothingWhere,
  eligibilityWhere,
  SEAT_DECIDES_WHERE,
} from './commission-engine.js';
import { liabilityToRecordWhere } from './payout-liability.js';
import { ApprovePayoutDto } from './dto/approve-payout.dto.js';
import {
  lockPayout,
  releasedOf,
  VendorPayoutsService,
  vendorPayoutPaidKey,
  vendorPayoutPaidMessage,
} from './vendor-payouts.service.js';

vi.mock('./payout-totals.js', () => ({
  payoutTotals: vi.fn().mockResolvedValue({ dueCount: 7 }),
  commissionTotals: vi.fn().mockResolvedValue({ eligible: 3 }),
  approvalTotals: vi.fn().mockResolvedValue({ pending: 2 }),
}));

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

/** The seat's client line on an invoice of ₹2,000 that collected `settled`. */
const clientLine = (id: string, settled = 200_000, offset = 0) => ({
  id,
  invoice: {
    status: 'ISSUED',
    totalPaise: 200_000,
    settledPaise: settled,
    offsetPaise: offset,
    payments: [],
  },
});

/** What the eligibility re-read under the lock answers: due, no replacement period, client paid, no open liability. */
const ELIGIBLE_FACTS = {
  id: PAYOUT,
  status: 'DUE',
  dueOn: new Date('2026-10-01T00:00:00.000Z'),
  replacementEndsOn: null,
  seatEligibleOn: null,
  needsClientPaid: true,
  events: [],
  liabilities: [] as { status: string }[],
  kind: 'FLAT',
  basisPoints: null,
  joining: {
    // Paid in full, so it releases all of the payout (T-1711).
    invoiceLines: [clientLine('line-own')],
    submission: { invoiceLines: [] as object[] },
  },
};

/** The same payout with no client line on its seat. */
const NOT_BILLED = {
  ...ELIGIBLE_FACTS,
  joining: { invoiceLines: [], submission: { invoiceLines: [] } },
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
      invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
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
      // By its terms it does not wait for the whole invoice, but it is still paid as the client pays.
      needsClientPaid: false,
      joining: {
        ...ELIGIBLE_FACTS.joining,
        invoiceLines: [clientLine('line-half', 100_000)],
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
      invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
      vendorPayout: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn(),
        findUniqueOrThrow: vi.fn().mockResolvedValue(ELIGIBLE_FACTS),
        // `notifyVendorPayoutChange` (T-2508): a payout that is gone tells nobody.
        findUnique: vi.fn().mockResolvedValue(null),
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
      vendorPayoutEvent: { create: vi.fn().mockResolvedValue({ id: 'ev-1' }) },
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
      invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
      vendorPayout: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(NOT_BILLED),
      },
      vendorPayoutPayment: { create: vi.fn() },
    };
    await expect(
      service(prismaWith(DUE, tx)).markPaid(ACCOUNTS, PAYOUT, dto, NOW),
    ).rejects.toThrow("can't be paid yet: client invoice not paid in full");
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
  });
});

describe('VendorPayoutsService.markPaid after a replacement (T-2533, D-22533)', () => {
  type Line = ReturnType<typeof clientLine>;
  /** The seat of a dropped joining: the lines of itself and of everyone who followed it, in order. */
  const seat = (own: Line | null, ...later: (Line | null)[]): object => ({
    invoiceLines: own ? [own] : [],
    submission: { invoiceLines: [] },
    replacementCases:
      later.length === 0
        ? []
        : [{ replacementJoining: seat(later[0], ...later.slice(1)) }],
  });
  const factsOf = (joining: object, over: object = {}) => ({
    ...ELIGIBLE_FACTS,
    ...over,
    joining,
  });
  const outcome = async (
    facts: object,
    over: { creditedLines?: object[]; waived?: boolean } = {},
  ) => {
    const tx = {
      invoiceLine: {
        findMany: vi.fn().mockResolvedValue(over.creditedLines ?? []),
      },
      $queryRaw: vi.fn().mockResolvedValue([LOCKED]),
      vendor: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ verificationStatus: 'APPROVED' }),
      },
      invoice: { fields: {} },
      vendorPayout: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(facts),
        findMany: vi
          .fn()
          .mockResolvedValue(over.waived ? [{ id: PAYOUT }] : []),
      },
      vendorPayoutPayment: { create: vi.fn() },
    };
    const error: unknown = await service(prismaWith(DUE, tx))
      .markPaid(ACCOUNTS, PAYOUT, dto, NOW)
      .catch((e: unknown) => e);
    return { error: String(error), tx };
  };

  it('pays once the replacement invoice is paid, though the dropped joiner was never billed', async () => {
    const { error, tx } = await outcome(
      factsOf(seat(null, clientLine('line-c'))),
    );
    expect(error).not.toContain('client invoice not paid in full');
    expect(tx.vendorPayoutPayment.create).toHaveBeenCalled();
  });

  it('still waits while neither is paid, or no replacement is linked', async () => {
    for (const facts of [
      factsOf(seat(null, clientLine('line-c', 0))),
      factsOf(seat(null)),
      // The latest billed joining decides, however well an earlier one was paid (T-2545).
      factsOf(seat(clientLine('line-a'), clientLine('line-c', 0))),
    ]) {
      const { error, tx } = await outcome(facts);
      expect(error).toContain('client invoice not paid in full');
      expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
    }
  });

  it('refuses while the paid fee was given back by a replacement credit note, held or refunded, so the offset stays 0 (T-2545)', async () => {
    const noted = (id: string, feePaise: number) => ({
      id,
      feePaise,
      invoice: {
        creditDebitNotes: [
          { invoiceLineId: 'line-own', subtotalPaise: 100_000 },
        ],
        lines: [{ id: 'line-own', feePaise: 100_000 }],
      },
    });
    const own = seat(clientLine('line-own'));
    const paid = await outcome(factsOf(own));
    expect(paid.error).not.toContain('client invoice not paid in full');
    const back = await outcome(factsOf(own), {
      creditedLines: [noted('line-own', 100_000)],
    });
    expect(back.error).toContain('client invoice not paid in full');
    expect(back.tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
    // The note names another line of the same paid invoice: this one is still paid for.
    const shared = await outcome(factsOf(seat(clientLine('line-b'))), {
      creditedLines: [noted('line-b', 100_000)],
    });
    expect(shared.error).not.toContain('client invoice not paid in full');
  });

  it('follows the line of the third joiner of the seat (T-2545)', async () => {
    const { tx } = await outcome(
      factsOf(
        seat(
          null,
          clientLine('line-c', 200_000, 200_000),
          clientLine('line-d'),
        ),
      ),
    );
    expect(tx.vendorPayoutPayment.create).toHaveBeenCalled();
  });

  describe('a payout on a replacement who is not billed (T-2545)', () => {
    const replacing = (before: Line, own: Line | null = null) => ({
      ...seat(own),
      replacementFor: { originalJoining: seat(before) },
    });

    it('is paid once the client paid for the candidate it replaced', async () => {
      const paid = await outcome(factsOf(replacing(clientLine('line-a'))));
      expect(paid.tx.vendorPayoutPayment.create).toHaveBeenCalled();
      const unpaid = await outcome(factsOf(replacing(clientLine('line-a', 0))));
      expect(unpaid.error).toContain('client invoice not paid in full');
    });

    it('waits for its own invoice once it is billed', async () => {
      const { error } = await outcome(
        factsOf(replacing(clientLine('line-a'), clientLine('line-c', 0))),
      );
      expect(error).toContain('client invoice not paid in full');
    });

    it('still waits after it dropped and was settled, while the first invoice is in force and unpaid', async () => {
      const { error, tx } = await outcome(
        factsOf(replacing(clientLine('line-a', 0)), {
          liabilities: [{ status: 'APPROVED' }],
        }),
        { waived: true },
      );
      expect(error).toContain('client invoice not paid in full');
      expect(tx.vendorPayout.findMany).not.toHaveBeenCalled();
    });
  });

  it("never releases on the other candidates' payments of a shared invoice whose note credits this one (T-2545)", async () => {
    // ₹2,000 for two; ₹1,000 of it credited for this candidate, the rest paid by the client for the other one.
    const own = clientLine('line-own', 200_000, 100_000);
    const creditedLines = [
      {
        id: 'line-own',
        feePaise: 100_000,
        invoice: {
          creditDebitNotes: [
            { invoiceLineId: 'line-own', subtotalPaise: 100_000 },
          ],
          lines: [{ id: 'line-own', feePaise: 100_000 }],
        },
      },
    ];
    const alone = await outcome(factsOf(seat(own)), { creditedLines });
    expect(alone.error).toContain('client invoice not paid in full');
    const unpaid = await outcome(factsOf(seat(own, clientLine('line-c', 0))), {
      creditedLines,
    });
    expect(unpaid.error).toContain('client invoice not paid in full');
    const paid = await outcome(factsOf(seat(own, clientLine('line-c'))), {
      creditedLines,
    });
    expect(paid.tx.vendorPayoutPayment.create).toHaveBeenCalled();
  });

  describe('a share the client will never pay for (T-2545, D-22545)', () => {
    const settled = { liabilities: [{ status: 'APPROVED' }] };

    it('is paid in full without the client, once its liability is approved and no fee is owed', async () => {
      const { tx } = await outcome(factsOf(seat(null), settled), {
        waived: true,
      });
      expect(tx.vendorPayoutPayment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ amountPaise: 4_998_000 }),
        }),
      );
    });

    it('is not capped by its fully credited invoice when its terms do not wait for the client', async () => {
      const facts = factsOf(seat(clientLine('line-a', 200_000, 200_000)), {
        ...settled,
        needsClientPaid: false,
      });
      const free = await outcome(facts, { waived: true });
      expect(free.tx.vendorPayoutPayment.create).toHaveBeenCalled();
      // With a fee still owed for the seat it keeps the invoice's cap.
      const owed = await outcome(facts);
      expect(owed.error).toContain('ConflictException');
      expect(owed.tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
    });

    it('waits again once a fee is owed for the seat, or a replacement is billed', async () => {
      const owed = await outcome(factsOf(seat(null), settled));
      expect(owed.error).toContain('client invoice not paid in full');
      const billed = await outcome(
        factsOf(seat(null, clientLine('line-c', 0)), settled),
        { waived: true },
      );
      expect(billed.error).toContain('client invoice not paid in full');
      expect(billed.tx.vendorPayout.findMany).not.toHaveBeenCalled();
    });

    it('still waits for its due day', async () => {
      const { error } = await outcome(
        factsOf(seat(null), { ...settled, dueOn: new Date('2026-10-14') }),
        { waived: true },
      );
      expect(error).toContain('due day or replacement period has not ended');
    });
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
  it('releases a percent payout in the share of the fee paid, as a flat one (T-1756)', () => {
    expect(
      releasedOf(
        { ...base, kind: 'PERCENT_OF_CTC', basisPoints: 1000 },
        invoice,
      ),
    ).toBe(4000);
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

describe('vendor payout notice helpers', () => {
  it('keys the notice by payment and words it without reference, TDS or staff', () => {
    expect(vendorPayoutPaidKey('pay-1')).toBe('vendor-payout-paid:pay-1');
    expect(vendorPayoutPaidMessage(1_234_500, '2026-12-01', 7, 'Deepa')).toBe(
      '₹12,345 of VPY-0007 for Deepa was paid on 1 Dec 2026.',
    );
  });
});

describe('lockPayout', () => {
  it('is a 404 when the row does not exist and returns the row when it does', async () => {
    const none = { $queryRaw: vi.fn().mockResolvedValue([]) };
    await expect(
      lockPayout(none as unknown as Parameters<typeof lockPayout>[0], PAYOUT),
    ).rejects.toThrow(
      new NotFoundException('This vendor payout was not found.'),
    );
    const some = { $queryRaw: vi.fn().mockResolvedValue([LOCKED]) };
    await expect(
      lockPayout(some as unknown as Parameters<typeof lockPayout>[0], PAYOUT),
    ).resolves.toBe(LOCKED);
  });
});

describe('releasedOf (more)', () => {
  const full = { totalPaise: 200_000, settledPaise: 200_000, offsetPaise: 0 };
  const base = {
    status: 'DUE',
    heldAt: null as Date | null,
    kind: 'FLAT' as VendorPayoutKind,
    basisPoints: null as number | null,
    amountPaise: 100_000,
    adjustmentPaise: 0,
    paidPaise: 0,
  };
  it('holds a part-paid payout at what is paid, however much is collected', () => {
    expect(releasedOf({ ...base, heldAt: NOW, paidPaise: 40_000 }, full)).toBe(
      40_000,
    );
  });
  it('releases the owed amount (with the adjustment) of a fully collected invoice', () => {
    expect(releasedOf({ ...base, adjustmentPaise: -10_000 }, full)).toBe(
      90_000,
    );
  });
  it('never returns less than what is paid even when little is releasable', () => {
    expect(
      releasedOf(
        { ...base, paidPaise: 95_000 },
        { totalPaise: 200_000, settledPaise: 100_000, offsetPaise: 0 },
      ),
    ).toBe(95_000);
  });
  it('ignores what is paid for a cancelled payout', () => {
    expect(
      releasedOf({ ...base, status: 'CANCELLED', paidPaise: 5_000 }, full),
    ).toBe(0);
  });
});

/** A full row as `payoutSelect` returns it, for a payout of ₹1,000 due on 1 Oct 2026. */
function payoutRow(over: Record<string, unknown> = {}) {
  return {
    id: 'p-1',
    code: 12,
    vendor: { id: 'vendor-1', code: 'VEN-1', name: 'Deepa Staffing' },
    joining: {
      joiningDate: new Date('2026-09-01T00:00:00.000Z'),
      invoiceLines: [] as object[],
      submission: {
        candidate: { id: 'c-1', code: 'CAND-1', name: 'Deepa' },
        requirement: { client: { dropPayoutRule: 'PRO_RATA' } },
        invoiceLines: [] as object[],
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
    dueOn: new Date('2026-10-01T00:00:00.000Z'),
    replacementEndsOn: null,
    seatEligibleOn: null,
    needsClientPaid: true,
    droppedInPeriodOn: null as Date | null,
    status: 'DUE',
    paidOn: null,
    method: null,
    reference: null,
    tdsPaise: null,
    vendorInvoiceNo: null,
    paidBy: null,
    cancelledReason: null,
    events: [],
    liabilities: [] as object[],
    _count: { liabilities: 0 },
    approvedAt: null as Date | null,
    approvedBy: null,
    heldAt: null as Date | null,
    heldBy: null,
    holdReason: null,
    createdAt: new Date('2026-09-01T06:00:00.000Z'),
    ...over,
  };
}

const PAYOUT_FIELDS = {
  replacementEndsOn: 'replacementEndsOn',
} as unknown as Prisma.VendorPayoutFieldRefs;

describe('VendorPayoutsService.list', () => {
  const OWNER = { ...ACCOUNTS, role: 'BOSS' as const };
  const QUERY = { page: 1, pageSize: 20 };

  function listSetup(
    rows: object[],
    total = rows.length,
    liabilities: object[] = [],
  ) {
    const tx = {
      invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
      vendorPayout: {
        // The payouts their seat decides are read first (`seatPaidPayoutIds`); none unless a test says so.
        findMany: vi.fn().mockResolvedValueOnce([]).mockResolvedValue(rows),
        count: vi.fn().mockResolvedValue(total),
      },
    };
    const prisma = {
      invoice: { fields: {} },
      vendorPayout: { fields: PAYOUT_FIELDS },
      $transaction: vi.fn((run: (t: object) => unknown) => run(tx)),
      vendorPayoutLiability: {
        findMany: vi.fn().mockResolvedValue(liabilities),
      },
    };
    return { tx, prisma, service: service(prisma) };
  }

  it('ANDs the scope with every filter and pages the same where for rows and count', async () => {
    const { tx, service: svc } = listSetup([]);
    const q = {
      page: 3,
      pageSize: 10,
      vendorId: 'vendor-1',
      joiningId: 'j-1',
      candidateId: 'c-1',
      eligibility: 'ELIGIBLE' as const,
      approval: 'PENDING' as const,
      bucket: 'OVERDUE' as const,
      status: 'DUE' as const,
      liabilityToRecord: true,
      q: 'Deepa',
    };
    const page = await svc.list(OWNER, q, NOW);
    const contains = { contains: 'Deepa', mode: 'insensitive' };
    const expected = {
      AND: [
        vendorPayoutScope(OWNER),
        { vendorId: 'vendor-1' },
        { joiningId: 'j-1' },
        { joining: { submission: { candidateId: 'c-1' } } },
        { status: 'DUE' },
        liabilityToRecordWhere(PAYOUT_FIELDS),
        {
          OR: [
            { vendor: { name: contains } },
            { joining: { submission: { candidate: { name: contains } } } },
            { payments: { some: { reference: contains, reversedAt: null } } },
          ],
        },
        eligibilityWhere('ELIGIBLE', '2026-10-13', {} as never, []),
        approvalWhere('PENDING', '2026-10-13', {} as never, []),
        // The overdue payouts were read first, under the caller's scope; none here.
        { id: { in: [] } },
      ],
    };
    expect(tx.vendorPayout.findMany.mock.calls[0][0].where).toEqual({
      AND: [vendorPayoutScope(OWNER), SEAT_DECIDES_WHERE],
    });
    expect(tx.vendorPayout.findMany.mock.calls[1][0].where.AND[0]).toEqual(
      vendorPayoutScope(OWNER),
    );
    const call = tx.vendorPayout.findMany.mock.calls[2][0];
    expect(call.where).toEqual(expected);
    expect(call.orderBy).toEqual([{ dueOn: 'desc' }, { id: 'asc' }]);
    expect(call.skip).toBe(20);
    expect(call.take).toBe(10);
    expect(tx.vendorPayout.count).toHaveBeenCalledWith({ where: expected });
    expect(page).toMatchObject({
      items: [],
      total: 0,
      page: 3,
      pageSize: 10,
      totals: { dueCount: 7 },
      commission: { eligible: 3 },
      approvals: { pending: 2 },
    });
  });

  it('adds nothing but the scope when no filter is given', async () => {
    const { tx, service: svc } = listSetup([]);
    await svc.list(OWNER, QUERY, NOW);
    expect(tx.vendorPayout.findMany.mock.calls[1][0].where).toEqual({
      AND: [{ vendor: { agencyId: ACCOUNTS.agencyId } }],
    });
  });

  it('scopes a Manager to the vendors they own and a TL or Recruiter to nothing', async () => {
    const manager = listSetup([]);
    await manager.service.list(
      { ...ACCOUNTS, role: 'MANAGER' as const },
      QUERY,
      NOW,
    );
    expect(
      manager.tx.vendorPayout.findMany.mock.calls[0][0].where.AND[0],
    ).toEqual({ vendor: { ownerId: ME } });
    for (const role of ['TL', 'RECRUITER'] as const) {
      const none = listSetup([]);
      const page = await none.service.list({ ...ACCOUNTS, role }, QUERY, NOW);
      expect(
        none.tx.vendorPayout.findMany.mock.calls[0][0].where.AND[0],
      ).toEqual({ id: { in: [] } });
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
    }
  });

  it('returns an empty page but the full total for a page past the end', async () => {
    const { service: svc } = listSetup([], 25);
    const page = await svc.list(OWNER, { page: 9, pageSize: 20 }, NOW);
    expect(page).toMatchObject({ items: [], total: 25, page: 9, pageSize: 20 });
    expect(page.totals).toEqual({ dueCount: 7 });
  });

  it('reads open claw-backs only for DUE rows, in scope, and offers them to DUE rows only', async () => {
    const liability = {
      id: 'l-1',
      payoutId: 'p-old',
      clawbackPaise: 50_000,
      recoveredAt: null,
      offsets: [{ offsetPaise: 20_000 }],
      payout: { vendorId: 'vendor-1' },
    };
    const { prisma, service: svc } = listSetup(
      [payoutRow({ id: 'p-due' }), payoutRow({ id: 'p-paid', status: 'PAID' })],
      2,
      [liability],
    );
    const manager = { ...ACCOUNTS, role: 'MANAGER' as const };
    const page = await svc.list(manager, QUERY, NOW);
    expect(prisma.vendorPayoutLiability.findMany).toHaveBeenCalledTimes(1);
    const call = prisma.vendorPayoutLiability.findMany.mock.calls[0][0];
    expect(call.where).toEqual({
      status: 'APPROVED',
      recoveredAt: null,
      clawbackPaise: { gt: 0 },
      payout: {
        AND: [{ vendorId: { in: ['vendor-1'] } }, { vendor: { ownerId: ME } }],
      },
    });
    expect(call.orderBy).toEqual([{ decidedAt: 'asc' }, { id: 'asc' }]);
    const [due, paid] = page.items;
    expect(due.vendorOpenClawbackPaise).toBe(30_000);
    expect(due.openClawbackLiabilityId).toBe('l-1');
    expect(paid.vendorOpenClawbackPaise).toBeNull();
    expect(paid.openClawbackLiabilityId).toBeNull();
  });

  it('does not read claw-backs when no row is due', async () => {
    const { prisma, service: svc } = listSetup([
      payoutRow({ status: 'PAID' }),
      payoutRow({ status: 'CANCELLED' }),
    ]);
    await svc.list(OWNER, QUERY, NOW);
    expect(prisma.vendorPayoutLiability.findMany).not.toHaveBeenCalled();
  });

  it('flags liabilityToRecord only for a dropped, not cancelled row with no liability at all', async () => {
    const dropped = new Date('2026-10-05T00:00:00.000Z');
    const inside = {
      droppedInPeriodOn: dropped,
      replacementEndsOn: new Date('2026-10-06T00:00:00.000Z'),
    };
    const { service: svc } = listSetup([
      payoutRow(inside),
      payoutRow({ ...inside, status: 'CANCELLED' }),
      payoutRow({ ...inside, _count: { liabilities: 1 } }),
      payoutRow({ droppedInPeriodOn: null }),
      // The last day of the period: Pro rata takes nothing off (T-2546b).
      payoutRow({ ...inside, replacementEndsOn: dropped }),
    ]);
    const page = await svc.list(OWNER, QUERY, NOW);
    expect(page.items.map((i) => i.liabilityToRecord)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(page.items[0].droppedInPeriodOn).toBe('2026-10-05');
    expect(page.items[3].droppedInPeriodOn).toBeNull();
  });

  it('owes zero on a cancelled payout, else amount plus adjustment less paid', async () => {
    const { service: svc } = listSetup([
      payoutRow({ adjustmentPaise: -10_000, paidPaise: 20_000 }),
      payoutRow({ status: 'CANCELLED', paidPaise: 0 }),
    ]);
    const page = await svc.list(OWNER, QUERY, NOW);
    expect(page.items.map((i) => i.outstandingPaise)).toEqual([70_000, 0]);
  });

  it('has no invoice, release or receipt day when the placement has no client invoice line', async () => {
    const { service: svc } = listSetup([payoutRow()]);
    const [item] = (await svc.list(OWNER, QUERY, NOW)).items;
    expect(item.invoice).toBeNull();
    expect(item.releasedPaise).toBeNull();
    expect(item.receiptDueOn).toBeNull();
  });

  it('shows the invoice standing, the released share and the receipt day plus 7 days (T-1651)', async () => {
    const line = {
      invoice: {
        id: 'inv-1',
        number: 'INV-1',
        status: 'ISSUED',
        dueDate: new Date('2026-11-30T00:00:00.000Z'),
        totalPaise: 200_000,
        settledPaise: 100_000,
        offsetPaise: 0,
        payments: [
          {
            receivedOn: new Date('2026-11-20T00:00:00.000Z'),
            amountPaise: 100_000,
            tdsPaise: 0,
          },
        ],
      },
    };
    const base = payoutRow();
    const { service: svc } = listSetup([
      payoutRow({ joining: { ...base.joining, invoiceLines: [line] } }),
    ]);
    const [item] = (
      await svc.list(OWNER, QUERY, new Date('2026-11-25T06:00:00Z'))
    ).items;
    expect(item.invoice).toEqual({
      id: 'inv-1',
      number: 'INV-1',
      standing: 'PART_PAID',
    });
    expect(item.releasedPaise).toBe(50_000);
    expect(item.receiptDueOn).toBe('2026-11-27');
    // The vendor's own Payouts page says the same (T-2507): due by the receipt, not by the stored day of 1 Oct.
    expect(item).toMatchObject({ bucket: 'DUE', payableOn: '2026-11-27' });
  });

  it('gives each row the status the vendor sees (T-2507)', async () => {
    const { tx, service: svc } = listSetup([
      payoutRow({ id: 'p-wait', needsClientPaid: true }),
      payoutRow({ id: 'p-held', heldAt: NOW }),
      payoutRow({ id: 'p-gone', status: 'CANCELLED' }),
    ]);
    const page = await svc.list(OWNER, QUERY, NOW);
    expect(page.items.map((p) => [p.bucket, p.payableOn])).toEqual([
      ['EXPECTED', null],
      ['HELD', null],
      [null, null],
    ]);
    expect(tx.vendorPayout.findMany.mock.calls[2][0].where).toEqual({
      AND: [
        vendorPayoutScope(OWNER),
        { id: { in: ['p-wait', 'p-held', 'p-gone'] } },
      ],
    });
  });

  it('falls back to the selection line of the submission when the joining has none', async () => {
    const line = {
      invoice: {
        id: 'inv-s',
        number: 'INV-S',
        status: 'ISSUED',
        dueDate: new Date('2026-10-01T00:00:00.000Z'),
        totalPaise: 100,
        settledPaise: 0,
        offsetPaise: 0,
        payments: [],
      },
    };
    const base = payoutRow();
    const { service: svc } = listSetup([
      payoutRow({
        joining: {
          ...base.joining,
          submission: { ...base.joining.submission, invoiceLines: [line] },
        },
      }),
    ]);
    const [item] = (await svc.list(OWNER, QUERY, NOW)).items;
    expect(item.invoice).toMatchObject({ id: 'inv-s', standing: 'OVERDUE' });
    expect(item.receiptDueOn).toBeNull();
  });

  it('releases a share the client will never pay for on the row, as the filter does (T-2545, D-22545)', async () => {
    const approved = {
      id: 'l-1',
      reason: 'DROPOUT',
      status: 'APPROVED',
      amountPaise: 60_000,
      clawbackPaise: 0,
      recoveredAt: null,
      offsets: [],
    };
    const { tx, service: svc } = listSetup([]);
    const rows = [
      payoutRow({ id: 'p-free', liabilities: [approved] }),
      payoutRow({ id: 'p-owed', liabilities: [approved] }),
    ];
    const free = [{ id: 'p-free' }];
    tx.vendorPayout.findMany
      .mockReset()
      .mockResolvedValueOnce(rows) // the payouts their seat decides
      .mockResolvedValueOnce(free) // of them, a seat with no client fee owed
      .mockResolvedValueOnce(rows) // the page
      .mockResolvedValueOnce(rows) // its seats
      .mockResolvedValueOnce(free);
    const page = await svc.list(
      OWNER,
      { ...QUERY, eligibility: 'ELIGIBLE' },
      NOW,
    );
    expect(
      page.items.map((i) => [i.eligibility, i.blockedBy, i.bucket]),
    ).toEqual([
      ['ELIGIBLE', [], 'OVERDUE'],
      ['BLOCKED', ['CLIENT_NOT_PAID'], 'EXPECTED'],
    ]);
    const calls = tx.vendorPayout.findMany.mock.calls.map((c) => c[0].where);
    expect(calls[1]).toEqual({
      AND: [{ id: { in: ['p-free', 'p-owed'] } }, clientOwesNothingWhere(0)],
    });
    // The filter releases the same one.
    expect(calls[2].AND).toContainEqual(
      eligibilityWhere('ELIGIBLE', '2026-10-13', {} as never, ['p-free']),
    );
  });

  it('derives eligibility, blockers and approval from the row', async () => {
    const proposed = {
      id: 'l-9',
      reason: 'DROPPED',
      status: 'PROPOSED',
      amountPaise: 30_000,
      clawbackPaise: null,
      recoveredAt: null,
      offsets: [],
    };
    const billed = {
      ...payoutRow().joining,
      invoiceLines: [clientLine('line-1')],
    };
    const { service: svc } = listSetup(
      [
        { dueOn: new Date('2026-12-01T00:00:00.000Z') },
        { liabilities: [proposed] },
        {},
        { approvedAt: NOW },
        { approvedAt: NOW, heldAt: NOW },
        { status: 'PAID' },
      ].map((over, i) => payoutRow({ id: `p-${i}`, joining: billed, ...over })),
    );
    const page = await svc.list(OWNER, QUERY, NOW);
    expect(page.items.map((i) => [i.eligibility, i.approval])).toEqual([
      ['NOT_YET_DUE', 'PENDING'],
      ['BLOCKED', 'PENDING'],
      ['ELIGIBLE', 'ELIGIBLE'],
      ['ELIGIBLE', 'APPROVED'],
      ['ELIGIBLE', 'HELD'],
      ['SETTLED', 'PAID'],
    ]);
    expect(page.items[1].blockedBy).toEqual(['LIABILITY_OPEN']);
    expect(page.items[1].liability).toEqual({
      id: 'l-9',
      reason: 'DROPPED',
      status: 'PROPOSED',
      amountPaise: 30_000,
      clawbackOpenPaise: 0,
    });
    expect(page.items[2].liability).toBeNull();
    expect(page.items[3].approvedAt).toBe(NOW.toISOString());
    expect(page.items[2].approvedAt).toBeNull();
  });
});

/** A transaction for `markPaid`: the payout lock answers `locked`, the eligibility and release reads `facts`. */
function payTx(locked: object, facts: object = ELIGIBLE_FACTS) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([locked]),
    vendor: {
      findUnique: vi.fn().mockResolvedValue({ verificationStatus: 'APPROVED' }),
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
    invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
    vendorPayout: {
      update: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue(facts),
    },
    vendorPayoutPayment: {
      create: vi.fn().mockResolvedValue({ id: 'payment-1' }),
      aggregate: vi.fn().mockResolvedValue({ _sum: { tdsPaise: 0 } }),
    },
    vendorPayoutEvent: { create: vi.fn() },
  };
}

/** Runs `markPaid` to the end of the transaction; the re-read is a 404, which the caller asserts. */
async function pay(
  tx: ReturnType<typeof payTx>,
  body: object,
  caller: {
    agencyId: string;
    id: string;
    role: 'ACCOUNTS' | 'BOSS';
  } = ACCOUNTS,
) {
  const prisma = prismaWith(DUE, tx);
  prisma.vendorPayout.findFirst
    .mockResolvedValueOnce(DUE)
    .mockResolvedValueOnce(null);
  await expect(
    service(prisma).markPaid(caller, PAYOUT, { ...dto, ...body }, NOW),
  ).rejects.toThrow(NotFoundException);
}

/** The client invoice in force that has collected `settled` of ₹2,000, as the release read returns it. */
function collected(settled: number) {
  return {
    ...ELIGIBLE_FACTS,
    needsClientPaid: false,
    joining: {
      ...ELIGIBLE_FACTS.joining,
      invoiceLines: [clientLine('line-own', settled)],
    },
  };
}

describe('VendorPayoutsService.markPaid (money and notes)', () => {
  const OWNER = { ...ACCOUNTS, role: 'BOSS' as const };
  /** ₹1,000 owed, nothing paid, approved, due 1 Oct. */
  const OWED = { ...LOCKED, amountPaise: 100_000 };

  it('accepts a payment of exactly what is owed and TDS of exactly the payment, and marks it paid', async () => {
    const tx = payTx(OWED);
    tx.vendorPayoutPayment.aggregate.mockResolvedValue({
      _sum: { tdsPaise: 100_000 },
    });
    await pay(tx, { amountPaise: 100_000, tdsPaise: 100_000 });
    expect(tx.vendorPayoutPayment.create).toHaveBeenCalledWith({
      data: {
        payoutId: PAYOUT,
        amountPaise: 100_000,
        tdsPaise: 100_000,
        paidOn: new Date('2026-10-13T00:00:00.000Z'),
        method: 'UPI',
        reference: null,
        vendorInvoiceNo: null,
        paidById: ME,
      },
      select: { id: true },
    });
    expect(tx.vendorPayout.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PAID', paidPaise: 100_000 }),
      }),
    );
  });

  it('refuses an amount one paisa above what is owed and TDS one paisa above the payment', async () => {
    const tx = payTx(OWED);
    await expect(
      service(prismaWith(DUE, tx)).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, amountPaise: 100_001 },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        "The payment can't be more than the ₹1,000 still owed on this payout.",
      ),
    );
    await expect(
      service(prismaWith(DUE, tx)).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, amountPaise: 5_000, tdsPaise: 5_001 },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException("The TDS can't be more than the payment of ₹50."),
    );
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
  });

  it('refuses a payout with nothing owed', async () => {
    const tx = payTx({ ...OWED, paidPaise: 100_000 });
    await expect(
      service(prismaWith(DUE, tx)).markPaid(ACCOUNTS, PAYOUT, dto, NOW),
    ).rejects.toThrow(
      new BadRequestException('Nothing is owed on this payout.'),
    );
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
  });

  it('a part payment writes only paidPaise, a PART_PAID event with amount and reference, and the vendor notice', async () => {
    const tx = payTx(OWED);
    await pay(tx, { amountPaise: 30_000, reference: 'UTR1' });
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: PAYOUT },
      data: { paidPaise: 30_000 },
      select: { id: true },
    });
    expect(tx.vendorPayoutPayment.aggregate).not.toHaveBeenCalled();
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: {
        payoutId: PAYOUT,
        kind: 'PART_PAID',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: '₹300, ref UTR1',
        byId: ME,
      },
      select: { id: true },
    });
  });

  it('a part payment without a reference has an amount-only note', async () => {
    const tx = payTx(OWED);
    await pay(tx, { amountPaise: 30_000 });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ note: '₹300' }),
      }),
    );
  });

  it('a second payment is a second notice under its own key', async () => {
    const tx = payTx({ ...OWED, paidPaise: 30_000 });
    tx.vendorPayoutPayment.create.mockResolvedValue({ id: 'payment-2' });
    await pay(tx, { amountPaise: 20_000 });
    expect(tx.vendorNotification.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            documentKey: 'vendor-payout-paid:payment-2',
            message: '₹200 of VPY-0012 for Deepa was paid on 13 Oct 2026.',
          }),
        ],
      }),
    );
  });

  it('the last payment copies the payment onto the payout and sums the TDS of every payment in force', async () => {
    const tx = payTx({ ...OWED, paidPaise: 60_000 });
    tx.vendorPayoutPayment.aggregate.mockResolvedValue({
      _sum: { tdsPaise: 9_000 },
    });
    await pay(tx, {
      amountPaise: 40_000,
      tdsPaise: 4_000,
      reference: 'UTR9',
      vendorInvoiceNo: 'INV-5',
    });
    expect(tx.vendorPayoutPayment.aggregate).toHaveBeenCalledWith({
      where: { payoutId: PAYOUT, reversedAt: null },
      _sum: { tdsPaise: true },
    });
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: PAYOUT },
      data: {
        paidPaise: 100_000,
        status: 'PAID',
        paidOn: new Date('2026-10-13T00:00:00.000Z'),
        method: 'UPI',
        reference: 'UTR9',
        tdsPaise: 9_000,
        vendorInvoiceNo: 'INV-5',
        paidById: ME,
      },
      select: { id: true },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: {
        payoutId: PAYOUT,
        kind: 'PAID',
        fromStatus: 'DUE',
        toStatus: 'PAID',
        note: null,
        byId: ME,
      },
      select: { id: true },
    });
  });

  it('writes a zero TDS total when no payment carried TDS', async () => {
    const tx = payTx(OWED);
    tx.vendorPayoutPayment.aggregate.mockResolvedValue({
      _sum: { tdsPaise: null },
    });
    await pay(tx, {});
    expect(tx.vendorPayout.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ tdsPaise: 0 }),
      }),
    );
  });

  it('pays the released share by default: ₹1,000 owed, ₹100 paid, receipts release ₹500 gives ₹400', async () => {
    const tx = payTx({ ...OWED, paidPaise: 10_000 }, collected(100_000));
    await pay(tx, {});
    expect(tx.vendorPayoutPayment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ amountPaise: 40_000 }),
      }),
    );
    expect(tx.vendorPayout.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { paidPaise: 50_000 } }),
    );
  });

  it('names the released amount when a payment goes past it, and the Owner may with a reason', async () => {
    const facts = collected(100_000);
    const refused = payTx({ ...OWED, paidPaise: 10_000 }, facts);
    await expect(
      service(prismaWith(DUE, refused)).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, amountPaise: 60_000 },
        NOW,
      ),
    ).rejects.toThrow(
      new ConflictException(
        "This payout can't be paid beyond what the client has paid for: ₹400 is released so far.",
      ),
    );
    const manager = payTx({ ...OWED, paidPaise: 10_000 }, facts);
    await expect(
      service(prismaWith(DUE, manager)).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, amountPaise: 60_000, overrideReason: 'Client agreed.' },
        NOW,
      ),
    ).rejects.toThrow(
      new ForbiddenException(
        'Only the Owner can pay beyond what the client has paid for.',
      ),
    );
    expect(manager.vendorPayoutPayment.create).not.toHaveBeenCalled();
    const owner = payTx({ ...OWED, paidPaise: 10_000 }, facts);
    await pay(
      owner,
      { amountPaise: 60_000, overrideReason: 'Client agreed.' },
      OWNER,
    );
    expect(owner.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'PART_PAID',
          note: '₹600. Release override: Client agreed.',
        }),
      }),
    );
  });

  it('says the receipts release nothing more when the whole released share is paid', async () => {
    // ₹100 paid and the receipts release exactly ₹100 (₹1,000 x 10,000 / 200,000 is ₹50, so the paid amount holds).
    const tx = payTx({ ...OWED, paidPaise: 10_000 }, collected(20_000));
    await expect(
      service(prismaWith(DUE, tx)).markPaid(ACCOUNTS, PAYOUT, dto, NOW),
    ).rejects.toThrow(
      new ConflictException(
        "This payout can't be paid yet: the client's receipts so far release nothing more of it.",
      ),
    );
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
  });

  it('pays what is owed by default and sets no cap when the placement has no client invoice', async () => {
    const tx = payTx(OWED, { ...NOT_BILLED, needsClientPaid: false });
    await pay(tx, {});
    expect(tx.vendorPayoutPayment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ amountPaise: 100_000 }),
      }),
    );
    expect(tx.vendorPayout.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PAID' }),
      }),
    );
  });

  it('lets only the Owner pay a payout that is not eligible, with a reason, and records it', async () => {
    const blocked = NOT_BILLED;
    const accounts = payTx(OWED, blocked);
    await expect(
      service(prismaWith(DUE, accounts)).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, overrideReason: 'Client is slow.' },
        NOW,
      ),
    ).rejects.toThrow(
      new ForbiddenException(
        'Only the Owner can override the eligibility check.',
      ),
    );
    const owner = payTx(OWED, blocked);
    await pay(owner, { overrideReason: 'Client is slow.' }, OWNER);
    expect(owner.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'PAID',
          note: 'Eligibility override: Client is slow.',
        }),
      }),
    );
  });
});

describe('VendorPayoutsService.approve (override and cap)', () => {
  const OWNER = { ...ACCOUNTS, role: 'BOSS' as const };
  const MANAGER = { ...ACCOUNTS, role: 'MANAGER' as const };
  const LOCK = { ...LOCKED, approvedAt: null as Date | null };
  const NOT_PAID = NOT_BILLED;

  function approveSetup(locked: object, facts: object) {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([locked]),
      invoice: { fields: {} },
      invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
      vendorPayout: {
        update: vi.fn(),
        findUniqueOrThrow: vi.fn().mockResolvedValue(facts),
      },
      vendorPayoutEvent: { create: vi.fn() },
      user: { findMany: vi.fn().mockResolvedValue([] as object[]) },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
      notification: { createMany: vi.fn() },
    };
    const prisma = prismaWith({ status: 'DUE' }, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce({ status: 'DUE' })
      .mockResolvedValue(null);
    return { tx, service: service(prisma) };
  }

  const body = (overrideReason: string) =>
    Object.assign(new ApprovePayoutDto(), { overrideReason });

  it('names every blocker when the payout is not eligible and no reason is given', async () => {
    const { tx, service: svc } = approveSetup(LOCK, {
      ...NOT_PAID,
      liabilities: [{ status: 'PROPOSED' }],
    });
    await expect(svc.approve(OWNER, PAYOUT, NOW)).rejects.toThrow(
      "can't be approved yet: client invoice not paid in full and",
    );
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });

  it('is a 403 for a Manager with a reason and records the Owner override as the event note', async () => {
    const manager = approveSetup(LOCK, NOT_PAID);
    await expect(
      manager.service.approve(MANAGER, PAYOUT, NOW, body('Client confirmed.')),
    ).rejects.toThrow(
      new ForbiddenException(
        'Only the Owner can override the eligibility check.',
      ),
    );
    expect(manager.tx.vendorPayout.update).not.toHaveBeenCalled();
    const owner = approveSetup(LOCK, NOT_PAID);
    await expect(
      owner.service.approve(OWNER, PAYOUT, NOW, body('Client confirmed.')),
    ).rejects.toThrow(NotFoundException);
    expect(owner.tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: PAYOUT },
      data: { approvedAt: NOW, approvedById: ME },
      select: { id: true },
    });
    expect(owner.tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'APPROVED',
          note: 'Eligibility override: Client confirmed.',
        }),
      }),
    );
  });

  it('ignores a reason sent for an eligible payout', async () => {
    const { tx, service: svc } = approveSetup(LOCK, ELIGIBLE_FACTS);
    await expect(
      svc.approve(MANAGER, PAYOUT, NOW, body('Not needed.')),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'APPROVED', note: null }),
      }),
    );
  });

  it('refuses to approve while the receipts release nothing beyond what is paid', async () => {
    // ₹1,000 owed, ₹100 paid, ₹2,000 invoice with ₹100 collected: releases ₹50, below what is paid.
    const locked = { ...LOCK, amountPaise: 100_000, paidPaise: 10_000 };
    const refused = approveSetup(locked, collected(10_000));
    await expect(refused.service.approve(OWNER, PAYOUT, NOW)).rejects.toThrow(
      new ConflictException(
        "This payout can't be approved yet: the client's receipts so far release nothing more of it.",
      ),
    );
    const manager = approveSetup(locked, collected(10_000));
    await expect(
      manager.service.approve(MANAGER, PAYOUT, NOW, body('Go ahead.')),
    ).rejects.toThrow(
      new ForbiddenException(
        'Only the Owner can pay beyond what the client has paid for.',
      ),
    );
    const owner = approveSetup(locked, collected(10_000));
    await expect(
      owner.service.approve(OWNER, PAYOUT, NOW, body('Go ahead.')),
    ).rejects.toThrow(NotFoundException);
    expect(owner.tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ note: 'Release override: Go ahead.' }),
      }),
    );
  });

  it('approves when the receipts release more than is paid', async () => {
    const locked = { ...LOCK, amountPaise: 100_000, paidPaise: 10_000 };
    const { tx, service: svc } = approveSetup(locked, collected(120_000));
    await expect(svc.approve(OWNER, PAYOUT, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(tx.vendorPayout.update).toHaveBeenCalledTimes(1);
  });

  it('sends no notice when nobody pays vendors in the agency', async () => {
    const { tx, service: svc } = approveSetup(LOCK, ELIGIBLE_FACTS);
    await expect(svc.approve(OWNER, PAYOUT, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(tx.notification.createMany).not.toHaveBeenCalled();
  });
});

describe('VendorPayoutsService.reverse (rules)', () => {
  const PAID_ROW = {
    status: 'PAID',
    paidPaise: 4_998_000,
    joiningId: 'j',
    joining: { submissionId: 's' },
  };
  const LOCKED_PAID = { ...LOCKED, status: 'PAID', paidPaise: 4_998_000 };

  function txFor(locked: object, payment: object | null, over: object = {}) {
    return {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([locked]),
      vendorPayout: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn(),
        // `notifyVendorPayoutChange` (T-2508): the vendor's own candidate on a job shared with it or not.
        findUnique: vi.fn().mockResolvedValue(null),
      },
      vendorPayoutLiability: { findFirst: vi.fn().mockResolvedValue(null) },
      vendorPayoutPayment: {
        findFirst: vi.fn().mockResolvedValue(payment),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      vendorPayoutEvent: { create: vi.fn().mockResolvedValue({ id: 'ev-1' }) },
      joining: { count: vi.fn().mockResolvedValue(1) },
      ...over,
    };
  }
  const PAY = {
    id: 'pay',
    amountPaise: 4_998_000,
    reversedAt: null as Date | null,
  };

  async function run(
    tx: object,
    read: object | null = PAID_ROW,
    paymentId?: string,
  ) {
    const prisma = prismaWith(read, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce(read)
      .mockResolvedValueOnce(null);
    return service(prisma).reverse(
      ACCOUNTS,
      PAYOUT,
      'Wrong account.',
      NOW,
      paymentId,
    );
  }

  it.each([
    [1, 'The amount is owed to you again.'],
    [0, 'The payout is cancelled because the candidate is no longer joined.'],
  ])(
    'tells the vendor of the reversal in the same transaction, keyed on its event, never the staff reason (%i still joined; T-2508)',
    async (stillJoined, end) => {
      const createManyAndReturn = vi.fn().mockResolvedValue([]);
      const tx = txFor(LOCKED_PAID, PAY, {
        joining: { count: vi.fn().mockResolvedValue(stillJoined) },
        vendor: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              { id: 'v-1', agencyId: 'a', archivedAt: null, logins: [] },
            ]),
        },
        vendorNotification: { createManyAndReturn },
        vendorRequirement: { findMany: vi.fn().mockResolvedValue([]) },
        platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
        notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
        notificationEmail: { createMany: vi.fn() },
      });
      tx.vendorPayout.findUnique.mockResolvedValue({
        vendorId: 'v-1',
        joining: {
          submission: {
            candidate: { name: 'Deepa' },
            requirement: { id: 'r', title: 'Sales', publishedToVendors: false },
          },
        },
      });
      await expect(run(tx)).rejects.toThrow(NotFoundException);
      const { data } = createManyAndReturn.mock.calls[0][0];
      expect(data).toHaveLength(1);
      expect(data[0]).toMatchObject({
        vendorId: 'v-1',
        documentKey: 'vendor-payout-payment-reversed:ev-1',
        message: `The payment of ₹49,980 for Deepa was reversed, so it no longer counts as paid. ${end}`,
      });
      expect(data[0].message).not.toContain('Wrong account');
    },
  );

  it('is a 404 outside the scope, with the scope in the where', async () => {
    const prisma = prismaWith(null);
    await expect(
      service(prisma).reverse(ACCOUNTS, PAYOUT, 'r', NOW),
    ).rejects.toThrow(
      new NotFoundException('This vendor payout was not found.'),
    );
    expect(prisma.vendorPayout.findFirst.mock.calls[0][0].where).toEqual({
      AND: [{ id: PAYOUT }, vendorPayoutScope(ACCOUNTS)],
    });
  });

  it('is a 409 for a cancelled payout and for one with nothing paid', async () => {
    const msg = 'This payout is not paid, so there is no payment to reverse.';
    await expect(
      service(prismaWith({ ...PAID_ROW, status: 'CANCELLED' })).reverse(
        ACCOUNTS,
        PAYOUT,
        'r',
        NOW,
      ),
    ).rejects.toThrow(new ConflictException(msg));
    await expect(
      service(prismaWith({ ...PAID_ROW, status: 'DUE', paidPaise: 0 })).reverse(
        ACCOUNTS,
        PAYOUT,
        'r',
        NOW,
      ),
    ).rejects.toThrow(new ConflictException(msg));
  });

  it('is a 409 PAYOUT_CHANGED when no payment is in force and none was named', async () => {
    const tx = txFor(LOCKED_PAID, null);
    await expect(run(tx)).rejects.toThrow(
      new ConflictException(PAYOUT_CHANGED),
    );
    expect(tx.vendorPayoutPayment.findFirst.mock.calls[0][0].where).toEqual({
      payoutId: PAYOUT,
      reversedAt: null,
    });
  });

  it('looks the named payment up under this payout, and refuses one already reversed', async () => {
    const tx = txFor(LOCKED_PAID, { ...PAY, reversedAt: NOW });
    await expect(run(tx, PAID_ROW, 'pay')).rejects.toThrow(
      new ConflictException('This payment is already reversed.'),
    );
    expect(tx.vendorPayoutPayment.findFirst.mock.calls[0][0].where).toEqual({
      id: 'pay',
      payoutId: PAYOUT,
    });
    expect(tx.vendorPayoutPayment.updateMany).not.toHaveBeenCalled();
  });

  it('refuses while a claw-back is still to recover, before any write', async () => {
    const tx = txFor(LOCKED_PAID, PAY);
    tx.vendorPayoutLiability.findFirst.mockResolvedValue({ id: 'l-1' });
    await expect(run(tx)).rejects.toThrow(
      new ConflictException(
        'This payout has a claw-back still to recover. Mark it recovered before reversing a payment.',
      ),
    );
    expect(tx.vendorPayoutLiability.findFirst).toHaveBeenCalledWith({
      where: {
        payoutId: PAYOUT,
        status: 'APPROVED',
        recoveredAt: null,
        clawbackPaise: { gt: 0 },
      },
      select: { id: true },
    });
    expect(tx.vendorPayoutPayment.updateMany).not.toHaveBeenCalled();
    expect(tx.vendorPayout.updateMany).not.toHaveBeenCalled();
  });

  it('marks the payment reversed with who and why, and clears the paid summary', async () => {
    const tx = txFor(LOCKED_PAID, PAY);
    await expect(run(tx)).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayoutPayment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay', reversedAt: null },
      data: {
        reversedAt: expect.any(Date),
        reversedById: ME,
        reversalReason: 'Wrong account.',
      },
    });
    expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith({
      where: { id: PAYOUT, status: 'PAID', paidPaise: 4_998_000 },
      data: {
        paidPaise: 0,
        status: 'DUE',
        paidOn: null,
        method: null,
        reference: null,
        tdsPaise: null,
        vendorInvoiceNo: null,
        paidById: null,
        approvedAt: null,
        approvedById: null,
      },
    });
  });

  it('a payment reversed a moment ago, or a payout changed meanwhile, is a 409 with no event', async () => {
    const lost = txFor(LOCKED_PAID, PAY);
    lost.vendorPayoutPayment.updateMany.mockResolvedValue({ count: 0 });
    await expect(run(lost)).rejects.toThrow(
      new ConflictException(PAYOUT_CHANGED),
    );
    expect(lost.vendorPayoutEvent.create).not.toHaveBeenCalled();
    const moved = txFor(LOCKED_PAID, PAY);
    moved.vendorPayout.updateMany.mockResolvedValue({ count: 0 });
    await expect(run(moved)).rejects.toThrow(
      new ConflictException(PAYOUT_CHANGED),
    );
    expect(moved.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });

  it('keeps the approval of a part-paid DUE payout and writes one REVERSED event', async () => {
    const locked = { ...LOCKED, paidPaise: 1_000_000 };
    const tx = txFor(locked, { ...PAY, amountPaise: 1_000_000 });
    await expect(
      run(tx, { ...PAID_ROW, status: 'DUE', paidPaise: 1_000_000 }),
    ).rejects.toThrow(NotFoundException);
    const data = tx.vendorPayout.updateMany.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('approvedAt');
    expect(data.paidPaise).toBe(0);
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: {
        payoutId: PAYOUT,
        kind: 'REVERSED',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: 'Wrong account.',
        byId: ME,
      },
      select: { id: true },
    });
    // Nothing remains paid and the candidate is still Joined: the payout stays due.
    expect(tx.joining.count).toHaveBeenCalledTimes(1);
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
  });

  it('does not read the joining while part of the payout is still paid', async () => {
    const locked = {
      ...LOCKED_PAID,
      paidPaise: 6_000_000,
      amountPaise: 6_000_000,
    };
    const tx = txFor(locked, { ...PAY, amountPaise: 1_000_000 });
    await expect(run(tx)).rejects.toThrow(NotFoundException);
    expect(tx.joining.count).not.toHaveBeenCalled();
  });

  it('cancels with the left-joined reason and a CANCELLED event only when nothing is paid and the candidate left', async () => {
    const tx = txFor(LOCKED_PAID, PAY);
    tx.joining.count.mockResolvedValue(0);
    await expect(run(tx)).rejects.toThrow(NotFoundException);
    expect(tx.joining.count.mock.calls[0][0].where.AND[0]).toEqual({ id: 'j' });
    expect(tx.vendorPayoutEvent.create).toHaveBeenLastCalledWith({
      data: {
        payoutId: PAYOUT,
        kind: 'CANCELLED',
        fromStatus: 'DUE',
        toStatus: 'CANCELLED',
        note: LEFT_JOINED_REASON,
        byId: ME,
      },
      select: { id: true },
    });
  });
});

describe('VendorPayoutsService.adjust (rules)', () => {
  const adjustTx = (locked: object) => ({
    $queryRaw: vi.fn().mockResolvedValue([locked]),
    vendorPayout: { update: vi.fn() },
    vendorPayoutAdjustment: { create: vi.fn() },
    vendorPayoutEvent: { create: vi.fn() },
  });
  async function run(tx: object, amountPaise: number) {
    const prisma = prismaWith({ status: 'DUE' }, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce({ status: 'DUE' })
      .mockResolvedValueOnce(null);
    return service(prisma).adjust(
      ACCOUNTS,
      PAYOUT,
      { amountPaise, reason: 'Held back.' },
      NOW,
    );
  }

  it('words the 409 for a paid and for a cancelled payout, and scopes the read', async () => {
    const paid = prismaWith({ status: 'PAID' });
    await expect(
      service(paid).adjust(
        ACCOUNTS,
        PAYOUT,
        { amountPaise: 1, reason: 'r' },
        NOW,
      ),
    ).rejects.toThrow(
      new ConflictException(
        'This payout is paid, so it is not adjusted. Reverse the payment first.',
      ),
    );
    expect(paid.vendorPayout.findFirst.mock.calls[0][0].where).toEqual({
      AND: [{ id: PAYOUT }, vendorPayoutScope(ACCOUNTS)],
    });
    await expect(
      service(prismaWith({ status: 'CANCELLED' })).adjust(
        ACCOUNTS,
        PAYOUT,
        { amountPaise: 1, reason: 'r' },
        NOW,
      ),
    ).rejects.toThrow(
      new ConflictException(
        "This payout is cancelled, so it can't be adjusted.",
      ),
    );
  });

  it('is a 409 PAYOUT_CHANGED when the payout is no longer due under the lock', async () => {
    const tx = adjustTx({ ...LOCKED, status: 'PAID' });
    await expect(run(tx, -100)).rejects.toThrow(
      new ConflictException(PAYOUT_CHANGED),
    );
    expect(tx.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
  });

  it('refuses owed equal to paid, naming both, and a negative owed as ₹0', async () => {
    const equal = adjustTx({ ...LOCKED, paidPaise: 1_000_000 });
    await expect(run(equal, -3_998_000)).rejects.toThrow(
      new BadRequestException(
        'This adjustment would leave ₹10,000 owed, which is not more than the ₹10,000 already paid. Reverse a payment first.',
      ),
    );
    const negative = adjustTx(LOCKED);
    await expect(run(negative, -5_000_000)).rejects.toThrow(
      new BadRequestException(
        'This adjustment would leave ₹0 owed, which is not more than the ₹0 already paid. Reverse a payment first.',
      ),
    );
    expect(negative.vendorPayout.update).not.toHaveBeenCalled();
  });

  it('allows owed up to the limit and refuses one paisa more', async () => {
    const ok = adjustTx(LOCKED);
    await expect(run(ok, MAX_PAYOUT_PAISE - 4_998_000)).rejects.toThrow(
      NotFoundException,
    );
    expect(ok.vendorPayoutAdjustment.create).toHaveBeenCalledTimes(1);
    const over = adjustTx(LOCKED);
    await expect(run(over, MAX_PAYOUT_PAISE - 4_998_000 + 1)).rejects.toThrow(
      new BadRequestException('The payout would be too large.'),
    );
    expect(over.vendorPayoutAdjustment.create).not.toHaveBeenCalled();
  });

  it('writes the signed adjustment, takes back an approval and logs revoke then ADJUSTED with a + note', async () => {
    const tx = adjustTx({ ...LOCKED, adjustmentPaise: -1_000 });
    await expect(run(tx, 5_000)).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayoutAdjustment.create).toHaveBeenCalledWith({
      data: {
        payoutId: PAYOUT,
        amountPaise: 5_000,
        reason: 'Held back.',
        byId: ME,
      },
      select: { id: true },
    });
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: PAYOUT },
      data: { adjustmentPaise: 4_000, approvedAt: null, approvedById: null },
      select: { id: true },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenNthCalledWith(1, {
      data: {
        payoutId: PAYOUT,
        kind: 'APPROVAL_REVOKED',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: 'The amount owed changed by an adjustment.',
        byId: ME,
      },
      select: { id: true },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenNthCalledWith(2, {
      data: {
        payoutId: PAYOUT,
        kind: 'ADJUSTED',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: '+₹50: Held back.',
        byId: ME,
      },
      select: { id: true },
    });
  });

  it('logs no revoke for a payout that was not approved, and a - note for a cut', async () => {
    const tx = adjustTx({ ...LOCKED, approvedAt: null });
    await expect(run(tx, -5_000)).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'ADJUSTED',
          note: '-₹50: Held back.',
        }),
      }),
    );
  });
});

describe('VendorPayoutsService.cancel (more)', () => {
  it('is a 409 for a due payout that already has a payment', async () => {
    await expect(
      service(prismaWith({ status: 'DUE', paidPaise: 1 })).cancel(
        ACCOUNTS,
        PAYOUT,
        'r',
        NOW,
      ),
    ).rejects.toThrow(
      new ConflictException(
        "This payout has a payment, so it can't be cancelled. Reverse the payments first.",
      ),
    );
  });

  it('reads the payout through the caller scope', async () => {
    const prisma = prismaWith(null);
    await expect(
      service(prisma).cancel(
        { ...ACCOUNTS, role: 'MANAGER' },
        PAYOUT,
        'r',
        NOW,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.vendorPayout.findFirst.mock.calls[0][0].where).toEqual({
      AND: [{ id: PAYOUT }, { vendor: { ownerId: ME } }],
    });
  });
});

describe('VendorPayoutsService.ledger', () => {
  const receipt = {
    receivedOn: new Date('2026-10-05T00:00:00.000Z'),
    amountPaise: 90_000,
    tdsPaise: 10_000,
  };
  const line = {
    invoice: { totalPaise: 200_000, offsetPaise: 0, payments: [receipt] },
  };
  const payment = (over: object = {}) => ({
    id: 'pay-1',
    amountPaise: 40_000,
    tdsPaise: 0,
    paidOn: new Date('2026-10-10T00:00:00.000Z'),
    method: 'UPI',
    reference: 'UTR1',
    vendorInvoiceNo: null,
    paidBy: null,
    createdAt: new Date('2026-10-10T06:00:00.000Z'),
    reversedAt: null as Date | null,
    reversedBy: null,
    reversalReason: null,
    ...over,
  });
  const payoutOf = (over: object = {}) => ({
    status: 'DUE',
    kind: 'FLAT',
    basisPoints: null,
    amountPaise: 100_000,
    adjustmentPaise: -10_000,
    joining: {
      invoiceLines: [line],
      submission: { invoiceLines: [] as object[] },
    },
    payments: [
      payment(),
      payment({
        id: 'pay-2',
        reversedAt: new Date('2026-10-11T06:00:00.000Z'),
      }),
    ],
    events: [],
    liabilities: [] as object[],
    adjustments: [
      {
        id: 'adj-1',
        amountPaise: -10_000,
        reason: 'Held back.',
        by: null,
        createdAt: new Date('2026-10-09T06:00:00.000Z'),
      },
    ],
    ...over,
  });

  it('is a 404 outside the scope, reading under the caller scope', async () => {
    const prisma = prismaWith(null);
    await expect(
      service(prisma).ledger({ ...ACCOUNTS, role: 'MANAGER' }, PAYOUT),
    ).rejects.toThrow(
      new NotFoundException('This vendor payout was not found.'),
    );
    expect(prisma.vendorPayout.findFirst.mock.calls[0][0].where).toEqual({
      AND: [{ id: PAYOUT }, { vendor: { ownerId: ME } }],
    });
  });

  it('maps payments, adjustments and the release schedule with ISO times and India days', async () => {
    const ledger = await service(prismaWith(payoutOf())).ledger(
      ACCOUNTS,
      PAYOUT,
    );
    // ₹900 owed; the receipt day carries ₹1,000 of the ₹2,000 invoice: half of ₹900 released, due 7 days later.
    expect(ledger.releases).toEqual([
      {
        receivedOn: '2026-10-05',
        dueOn: '2026-10-12',
        releasedPaise: 45_000,
        cumulativePaise: 45_000,
      },
    ]);
    expect(ledger.payments.map((p) => [p.id, p.paidOn, p.reversedAt])).toEqual([
      ['pay-1', '2026-10-10', null],
      ['pay-2', '2026-10-10', '2026-10-11T06:00:00.000Z'],
    ]);
    expect(ledger.payments[0].createdAt).toBe('2026-10-10T06:00:00.000Z');
    expect(ledger.adjustments).toEqual([
      {
        id: 'adj-1',
        amountPaise: -10_000,
        reason: 'Held back.',
        by: null,
        createdAt: '2026-10-09T06:00:00.000Z',
      },
    ]);
    expect(ledger.liabilities).toEqual([]);
  });

  it('has no releases for a cancelled payout or one with no client invoice line', async () => {
    const cancelled = await service(
      prismaWith(payoutOf({ status: 'CANCELLED' })),
    ).ledger(ACCOUNTS, PAYOUT);
    expect(cancelled.releases).toEqual([]);
    const noLine = await service(
      prismaWith(
        payoutOf({
          joining: { invoiceLines: [], submission: { invoiceLines: [] } },
        }),
      ),
    ).ledger(ACCOUNTS, PAYOUT);
    expect(noLine.releases).toEqual([]);
  });

  it('falls back to the selection line of the submission', async () => {
    const ledger = await service(
      prismaWith(
        payoutOf({
          joining: { invoiceLines: [], submission: { invoiceLines: [line] } },
        }),
      ),
    ).ledger(ACCOUNTS, PAYOUT);
    expect(ledger.releases).toHaveLength(1);
  });
});
