import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LEFT_JOINED_REASON, PAYOUT_CHANGED } from './payout-sync.js';
import { VendorPayoutsService } from './vendor-payouts.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PAYOUT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const NOW = new Date('2026-10-13T06:00:00Z');
const ACCOUNTS = { id: ME, role: 'ACCOUNTS' as const };
const dto = { paidOn: '2026-10-13', method: 'UPI' as const };

/** A prisma whose `findFirst` answers `payout` and whose transaction runs on `tx`. */
function prismaWith(payout: object | null, tx: object = {}) {
  return {
    vendorPayout: { findFirst: vi.fn().mockResolvedValue(payout) },
    $transaction: vi.fn((run: (t: object) => unknown) => run(tx)),
  };
}

function service(prisma: object) {
  return new VendorPayoutsService(prisma as unknown as PrismaService);
}

/** A due payout of ₹49,980 for a candidate who joined on 1 Oct 2026. */
const DUE = {
  status: 'DUE',
  amountPaise: 4_998_000,
  joining: { joiningDate: new Date('2026-10-01T00:00:00.000Z') },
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

  it('refuses a date before the joining and TDS above the amount, naming them', async () => {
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
    await expect(
      service(prismaWith(DUE)).markPaid(
        ACCOUNTS,
        PAYOUT,
        { ...dto, tdsPaise: 4_998_001 },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        "The TDS can't be more than the payout of ₹49,980.",
      ),
    );
  });

  it('writes no audit row when the payout changed after it was read', async () => {
    const tx = {
      vendorPayout: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      vendorPayoutEvent: { create: vi.fn() },
    };
    await expect(
      service(prismaWith(DUE, tx)).markPaid(ACCOUNTS, PAYOUT, dto, NOW),
    ).rejects.toThrow(new ConflictException(PAYOUT_CHANGED));
    expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: PAYOUT, status: 'DUE' } }),
    );
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });
});

describe('VendorPayoutsService.reverse', () => {
  const PAID = {
    status: 'PAID',
    joiningId: 'j',
    joining: { submissionId: 's' },
  };

  function txWith(stillJoined: number) {
    return {
      $queryRaw: vi.fn().mockResolvedValue([]),
      vendorPayout: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn(),
      },
      vendorPayoutEvent: { create: vi.fn() },
      joining: { count: vi.fn().mockResolvedValue(stillJoined) },
    };
  }

  it('is a 409 for a payout that is not paid', async () => {
    await expect(
      service(prismaWith({ ...PAID, status: 'DUE' })).reverse(
        ACCOUNTS,
        PAYOUT,
        'Wrong account.',
        NOW,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('cancels the payout when its candidate is no longer at Joined', async () => {
    const tx = txWith(0);
    // The re-read after the write is the second findFirst; stop there.
    const prisma = prismaWith(PAID, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce(PAID)
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).reverse(ACCOUNTS, PAYOUT, 'Wrong account.', NOW),
    ).rejects.toThrow(NotFoundException);
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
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
        data: expect.objectContaining({ kind: 'CANCELLED' }),
      }),
    );
  });

  it('leaves the payout due when its candidate is still at Joined', async () => {
    const tx = txWith(1);
    const prisma = prismaWith(PAID, tx);
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce(PAID)
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).reverse(ACCOUNTS, PAYOUT, 'Wrong account.', NOW),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayout.update).not.toHaveBeenCalled();
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledOnce();
  });
});

describe('VendorPayoutsService.cancel', () => {
  const REASON = 'Left in the first week.';

  it('is a 404 outside the scope and a 409 for a paid or cancelled payout', async () => {
    await expect(
      service(prismaWith(null)).cancel(ACCOUNTS, PAYOUT, REASON, NOW),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service(prismaWith({ status: 'PAID' })).cancel(
        ACCOUNTS,
        PAYOUT,
        REASON,
        NOW,
      ),
    ).rejects.toThrow(
      new ConflictException("This payout is paid, so it can't be cancelled."),
    );
    await expect(
      service(prismaWith({ status: 'CANCELLED' })).cancel(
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
    const prisma = prismaWith({ status: 'DUE' }, tx);
    // The re-read after the write is the second findFirst; stop there.
    prisma.vendorPayout.findFirst
      .mockResolvedValueOnce({ status: 'DUE' })
      .mockResolvedValueOnce(null);
    await expect(
      service(prisma).cancel(ACCOUNTS, PAYOUT, REASON, NOW),
    ).rejects.toThrow(NotFoundException);
    expect(tx.vendorPayout.updateMany).toHaveBeenCalledWith({
      where: { id: PAYOUT, status: 'DUE' },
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
      service(prismaWith({ status: 'DUE' }, tx)).cancel(
        ACCOUNTS,
        PAYOUT,
        REASON,
        NOW,
      ),
    ).rejects.toThrow(new ConflictException(PAYOUT_CHANGED));
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });
});
