import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PAYOUT_CHANGED } from './payout-sync.js';
import { VendorPayoutsService } from './vendor-payouts.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PAYOUT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const NOW = new Date('2026-10-13T06:00:00Z');
const MANAGER = { id: ME, role: 'MANAGER' as const };
const REASON = { reason: 'Client has not confirmed the joining.' };

/** The row `lockPayout` reads for a due payout whose due day (1 Oct) has come. */
const LOCKED = {
  status: 'DUE',
  amountPaise: 4_998_000,
  adjustmentPaise: 0,
  paidPaise: 0,
  dueOn: new Date('2026-10-01T00:00:00.000Z'),
  approvedAt: null as Date | null,
  heldAt: null as Date | null,
};

function setup(read: object | null, locked: object = LOCKED) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([locked]),
    vendorPayout: { update: vi.fn() },
    vendorPayoutEvent: { create: vi.fn() },
  };
  const prisma = {
    vendorPayout: {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce(read)
        // The re-read after the write is not under test: a 404 ends the call.
        .mockResolvedValue(null),
    },
    invoice: { fields: {} },
    $transaction: vi.fn((run: (t: object) => unknown) => run(tx)),
  };
  const service = new VendorPayoutsService(prisma as unknown as PrismaService);
  return { tx, service };
}

/** Runs the step and swallows the 404 of the re-read, so the transaction's writes can be inspected. */
async function settle(step: Promise<unknown>) {
  await expect(step).rejects.toThrow(NotFoundException);
}

describe('VendorPayoutsService approval steps', () => {
  it('is a 404 outside the scope and a 409 for a paid or cancelled payout', async () => {
    await expect(
      setup(null).service.approve(MANAGER, PAYOUT, NOW),
    ).rejects.toThrow(NotFoundException);
    await expect(
      setup({ status: 'PAID' }).service.approve(MANAGER, PAYOUT, NOW),
    ).rejects.toThrow(
      new ConflictException('This payout is paid, so it needs no approval.'),
    );
    await expect(
      setup({ status: 'CANCELLED' }).service.hold(MANAGER, PAYOUT, REASON, NOW),
    ).rejects.toThrow(
      new ConflictException(
        'This payout is cancelled, so it needs no approval.',
      ),
    );
  });

  it('approves a payout past its due day and writes an APPROVED event', async () => {
    const { tx, service } = setup({ status: 'DUE' });
    await settle(service.approve(MANAGER, PAYOUT, NOW));
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: PAYOUT },
      data: { approvedAt: NOW, approvedById: ME },
      select: { id: true },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith({
      data: {
        payoutId: PAYOUT,
        kind: 'APPROVED',
        fromStatus: 'DUE',
        toStatus: 'DUE',
        note: null,
        byId: ME,
      },
      select: { id: true },
    });
  });

  it('refuses to approve before the due day, twice, or while held', async () => {
    const early = { ...LOCKED, dueOn: new Date('2026-10-14T00:00:00.000Z') };
    await expect(
      setup({ status: 'DUE' }, early).service.approve(MANAGER, PAYOUT, NOW),
    ).rejects.toThrow('falls due on 14 Oct 2026');
    const approved = { ...LOCKED, approvedAt: NOW };
    await expect(
      setup({ status: 'DUE' }, approved).service.approve(MANAGER, PAYOUT, NOW),
    ).rejects.toThrow(
      new ConflictException('This payout is already approved.'),
    );
    const held = { ...LOCKED, heldAt: NOW };
    await expect(
      setup({ status: 'DUE' }, held).service.approve(MANAGER, PAYOUT, NOW),
    ).rejects.toThrow('on hold');
  });

  it('writes nothing when the payout is no longer due under the lock', async () => {
    const { tx, service } = setup(
      { status: 'DUE' },
      { ...LOCKED, status: 'PAID' },
    );
    await expect(service.approve(MANAGER, PAYOUT, NOW)).rejects.toThrow(
      new ConflictException(PAYOUT_CHANGED),
    );
    expect(tx.vendorPayoutEvent.create).not.toHaveBeenCalled();
  });

  it('takes an approval back with the reason, and refuses when there is none', async () => {
    const { tx, service } = setup(
      { status: 'DUE' },
      { ...LOCKED, approvedAt: NOW },
    );
    await settle(service.revokeApproval(MANAGER, PAYOUT, REASON, NOW));
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: PAYOUT },
      data: { approvedAt: null, approvedById: null },
      select: { id: true },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'APPROVAL_REVOKED',
          note: REASON.reason,
        }),
      }),
    );
    await expect(
      setup({ status: 'DUE' }).service.revokeApproval(
        MANAGER,
        PAYOUT,
        REASON,
        NOW,
      ),
    ).rejects.toThrow(new ConflictException('This payout is not approved.'));
  });

  it('holds a payout, clearing its approval, and refuses a second hold', async () => {
    const { tx, service } = setup(
      { status: 'DUE' },
      { ...LOCKED, approvedAt: NOW },
    );
    await settle(service.hold(MANAGER, PAYOUT, REASON, NOW));
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: PAYOUT },
      data: {
        approvedAt: null,
        approvedById: null,
        heldAt: NOW,
        heldById: ME,
        holdReason: REASON.reason,
      },
      select: { id: true },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'HELD', note: REASON.reason }),
      }),
    );
    await expect(
      setup({ status: 'DUE' }, { ...LOCKED, heldAt: NOW }).service.hold(
        MANAGER,
        PAYOUT,
        REASON,
        NOW,
      ),
    ).rejects.toThrow(new ConflictException('This payout is already on hold.'));
  });

  it('releases a hold without approving, and refuses when none is set', async () => {
    const { tx, service } = setup(
      { status: 'DUE' },
      { ...LOCKED, heldAt: NOW },
    );
    await settle(service.release(MANAGER, PAYOUT, NOW));
    expect(tx.vendorPayout.update).toHaveBeenCalledWith({
      where: { id: PAYOUT },
      data: { heldAt: null, heldById: null, holdReason: null },
      select: { id: true },
    });
    expect(tx.vendorPayoutEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'RELEASED', note: null }),
      }),
    );
    await expect(
      setup({ status: 'DUE' }).service.release(MANAGER, PAYOUT, NOW),
    ).rejects.toThrow(new ConflictException('This payout is not on hold.'));
  });
});

describe('VendorPayoutsService.markPaid approval gate', () => {
  const dto = { paidOn: '2026-10-13', method: 'UPI' as const };
  const read = {
    status: 'DUE',
    vendorId: 'vendor-1',
    joining: { joiningDate: new Date('2026-10-01T00:00:00.000Z') },
  };

  it('refuses to pay an unapproved payout and one on hold', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([LOCKED]),
      vendorPayoutPayment: { create: vi.fn() },
      vendor: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ verificationStatus: 'APPROVED' }),
      },
    };
    const prisma = {
      vendorPayout: { findFirst: vi.fn().mockResolvedValue(read) },
      invoice: { fields: {} },
      $transaction: vi.fn((run: (t: object) => unknown) => run(tx)),
    };
    const service = new VendorPayoutsService(
      prisma as unknown as PrismaService,
    );
    await expect(
      service.markPaid({ id: ME, role: 'ACCOUNTS' }, PAYOUT, dto, NOW),
    ).rejects.toThrow('not approved yet');
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
    tx.$queryRaw.mockResolvedValue([{ ...LOCKED, heldAt: NOW }]);
    await expect(
      service.markPaid({ id: ME, role: 'ACCOUNTS' }, PAYOUT, dto, NOW),
    ).rejects.toThrow('on hold');
  });
});
