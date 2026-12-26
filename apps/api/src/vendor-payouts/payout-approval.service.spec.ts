import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PAYOUT_CHANGED } from './payout-sync.js';
import { VendorPayoutsService } from './vendor-payouts.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const PAYOUT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const NOW = new Date('2026-10-13T06:00:00Z');
const MANAGER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'MANAGER' as const,
};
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

/** What the eligibility re-read under the lock answers, on the locked row's due day. */
function factsFor(locked: object, clientPaid = true) {
  return {
    id: PAYOUT,
    status: 'DUE',
    dueOn: (locked as { dueOn: Date }).dueOn,
    replacementEndsOn: null,
    seatEligibleOn: null,
    needsClientPaid: true,
    events: [],
    liabilities: [],
    kind: 'FLAT',
    basisPoints: null,
    joining: {
      invoiceLines: [
        {
          id: 'line-1',
          invoice: {
            status: 'ISSUED',
            totalPaise: 100_000,
            settledPaise: clientPaid ? 100_000 : 0,
            offsetPaise: 0,
            payments: [],
          },
        },
      ],
      submission: { invoiceLines: [] },
    },
  };
}

function setup(
  read: object | null,
  locked: object = LOCKED,
  clientPaid = true,
) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([locked]),
    invoice: { fields: {} },
    invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
    vendorPayout: {
      update: vi.fn(),
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue(factsFor(locked, clientPaid)),
    },
    vendorPayoutEvent: { create: vi.fn() },
    // The approval notice (T-2064): who pays vendors in the agency; none by default.
    user: { findMany: vi.fn().mockResolvedValue([] as object[]) },
    platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
    notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 0 }) },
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

  it('tells the Owners and Accounts who pay vendors, in the same transaction, never the approver (T-2064)', async () => {
    const { tx, service } = setup({ status: 'DUE' });
    tx.user.findMany.mockResolvedValue([{ id: 'acc-1' }]);
    tx.vendorPayout.findUniqueOrThrow
      .mockResolvedValueOnce(factsFor(LOCKED))
      .mockResolvedValueOnce({ code: 12, vendor: { name: 'Deepa Staffing' } });
    await settle(service.approve(MANAGER, PAYOUT, NOW));
    expect(tx.user.findMany.mock.calls[0][0].where.AND).toContainEqual({
      role: { in: ['BOSS', 'ACCOUNTS'] },
    });
    expect(tx.notification.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: 'acc-1',
          kind: 'VENDOR_PAYOUT_APPROVED',
          message:
            'VPY-0012 to Deepa Staffing was approved and waits for payment: ₹49,980 owed.',
        },
      ],
      skipDuplicates: undefined,
    });
  });

  it('refuses to approve before the due day, twice, or while held', async () => {
    const early = { ...LOCKED, dueOn: new Date('2026-10-14T00:00:00.000Z') };
    await expect(
      setup({ status: 'DUE' }, early).service.approve(MANAGER, PAYOUT, NOW),
    ).rejects.toThrow(
      "can't be approved yet: its due day or replacement period has not ended",
    );
    await expect(
      setup({ status: 'DUE' }, LOCKED, false).service.approve(
        MANAGER,
        PAYOUT,
        NOW,
      ),
    ).rejects.toThrow("can't be approved yet: client invoice not paid in full");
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
      invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn((run: (t: object) => unknown) => run(tx)),
    };
    const service = new VendorPayoutsService(
      prisma as unknown as PrismaService,
    );
    await expect(
      service.markPaid(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          role: 'ACCOUNTS',
        },
        PAYOUT,
        dto,
        NOW,
      ),
    ).rejects.toThrow('not approved yet');
    expect(tx.vendorPayoutPayment.create).not.toHaveBeenCalled();
    tx.$queryRaw.mockResolvedValue([{ ...LOCKED, heldAt: NOW }]);
    await expect(
      service.markPaid(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          role: 'ACCOUNTS',
        },
        PAYOUT,
        dto,
        NOW,
      ),
    ).rejects.toThrow('on hold');
  });
});

describe('VendorPayoutsService approval steps: the re-read after the write', () => {
  const row = {
    id: PAYOUT,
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
    agreement: null,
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
    droppedInPeriodOn: null,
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
    approvedAt: NOW,
    approvedBy: null,
    heldAt: null,
    heldBy: null,
    holdReason: null,
    createdAt: new Date('2026-09-01T06:00:00.000Z'),
  };

  it('answers with the payout as the caller reads it, found through the scope, after approving', async () => {
    const { tx } = setup({ status: 'DUE' });
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce({ status: 'DUE' })
      .mockResolvedValue(row);
    const prisma = {
      vendorPayout: { findFirst, findMany: vi.fn().mockResolvedValue([]) },
      vendorPayoutLiability: { findMany: vi.fn().mockResolvedValue([]) },
      invoice: { fields: {} },
      invoiceLine: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn((run: (t: object) => unknown) => run(tx)),
    };
    const service = new VendorPayoutsService(
      prisma as unknown as PrismaService,
    );
    const res = await service.approve(MANAGER, PAYOUT, NOW);
    expect(res).toMatchObject({
      id: PAYOUT,
      status: 'DUE',
      approvedAt: NOW.toISOString(),
      heldAt: null,
    });
    // Both reads go through the caller's payout scope, the second one for the response.
    expect(findFirst).toHaveBeenCalledTimes(2);
    expect(findFirst.mock.calls[1]?.[0].where.AND[0]).toEqual({ id: PAYOUT });
    expect(findFirst.mock.calls[1]?.[0].where).toEqual(
      findFirst.mock.calls[0]?.[0].where,
    );
  });
});
