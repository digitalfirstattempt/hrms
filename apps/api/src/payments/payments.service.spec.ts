import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { IncentiveRaiseService } from '../incentives/incentive-raise.service.js';
import { paymentScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PaymentsService } from './payments.service.js';

const { notified } = vi.hoisted(() => ({ notified: vi.fn() }));
vi.mock('./receipt-notices.js', () => ({ notifyReceiptPosted: notified }));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const INVOICE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const PAYMENT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const RECEIPT = '9d8c7b6a-5e4f-4d3c-8b2a-1f0e9d8c7b6a';
const CLIENT = '5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d';
const NOW = new Date('2026-10-13T06:00:00Z');
const ACCOUNTS = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'ACCOUNTS' as const,
};

const dto = {
  invoiceId: INVOICE,
  amountPaise: 1_000_000,
  receivedOn: '2026-10-13',
  method: 'UPI' as const,
};

/**
 * A prisma whose transaction runs its callback on a tx with the given invoice row locked. The tx
 * answers the receipt lock first, then the invoice lock, in the order `allocateReceipt` asks.
 */
function prismaWith(locked: object | undefined, extra: object = {}) {
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValueOnce([
        {
          code: 7,
          amountPaise: 9_000_000,
          allocatedPaise: 0,
          archivedAt: null,
        },
      ])
      .mockResolvedValueOnce(
        locked
          ? [
              {
                id: INVOICE,
                number: 'FA/26-27/0012',
                clientId: CLIENT,
                invoiceDate: new Date('2026-10-01T00:00:00.000Z'),
                ...locked,
              },
            ]
          : [],
      ),
    receipt: {
      create: vi.fn().mockResolvedValue({ id: RECEIPT }),
      update: vi.fn(),
    },
    payment: { create: vi.fn().mockResolvedValue({ id: PAYMENT }) },
    invoice: { update: vi.fn(), count: vi.fn().mockResolvedValue(1) },
    ...extra,
  };
  const prisma = {
    invoice: {
      findFirst: vi.fn().mockResolvedValue({ id: INVOICE, clientId: CLIENT }),
    },
    payment: {
      findMany: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
      findFirst: vi.fn(),
    },
    $transaction: vi.fn((arg: unknown[] | ((t: typeof tx) => unknown)) =>
      typeof arg === 'function' ? arg(tx) : Promise.all(arg),
    ),
  };
  return { prisma, tx };
}

function service(
  prisma: object,
  incentives = { raiseOnPayment: vi.fn().mockResolvedValue({}) },
) {
  return new PaymentsService(
    prisma as unknown as PrismaService,
    incentives as unknown as IncentiveRaiseService,
  );
}

describe('PaymentsService.record', () => {
  it('refuses a date in the future before touching the database', async () => {
    const { prisma } = prismaWith(undefined);
    await expect(
      service(prisma).record(
        ACCOUNTS,
        { ...dto, receivedOn: '2026-10-14' },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException("The date received can't be in the future."),
    );
    expect(prisma.invoice.findFirst).not.toHaveBeenCalled();
  });

  it('refuses a date received before the invoice date', async () => {
    const { prisma, tx } = prismaWith({
      status: 'ISSUED',
      totalPaise: 4_248_000,
      settledPaise: 0,
    });
    await expect(
      service(prisma).record(
        ACCOUNTS,
        { ...dto, receivedOn: '2026-09-30' },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        "The date received can't be before the invoice date (1 Oct 2026).",
      ),
    );
    expect(tx.payment.create).not.toHaveBeenCalled();
    expect(tx.invoice.update).not.toHaveBeenCalled();
  });

  it('keeps a void invoice a 409 even when the date is before the invoice date', async () => {
    const { prisma } = prismaWith({
      status: 'VOID',
      totalPaise: 4_248_000,
      settledPaise: 0,
    });
    await expect(
      service(prisma).record(
        ACCOUNTS,
        { ...dto, receivedOn: '2026-09-30' },
        NOW,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('allows a payment dated on the invoice date', async () => {
    const { prisma, tx } = prismaWith({
      status: 'ISSUED',
      totalPaise: 4_248_000,
      settledPaise: 0,
    });
    const svc = service(prisma);
    vi.spyOn(svc, 'findOne').mockResolvedValue({} as never);
    await svc.record(ACCOUNTS, { ...dto, receivedOn: '2026-10-01' }, NOW);
    expect(tx.payment.create).toHaveBeenCalledTimes(1);
  });

  it('raises the receipts-basis incentives of the invoice once the payment commits, and not when it fails (T-2222a)', async () => {
    notified.mockClear();
    const { prisma, tx } = prismaWith({
      status: 'ISSUED',
      totalPaise: 4_248_000,
      settledPaise: 0,
    });
    const incentives = { raiseOnPayment: vi.fn().mockResolvedValue({}) };
    const svc = service(prisma, incentives);
    vi.spyOn(svc, 'findOne').mockResolvedValue({} as never);
    await svc.record(ACCOUNTS, dto, NOW);
    expect(tx.payment.create).toHaveBeenCalledTimes(1);
    // The receipt notice is written in the same transaction (T-2334, FLOW-050).
    expect(notified).toHaveBeenCalledTimes(1);
    expect(incentives.raiseOnPayment).toHaveBeenCalledWith(
      ACCOUNTS.agencyId,
      [INVOICE],
      NOW,
    );

    const { prisma: paid } = prismaWith({
      status: 'ISSUED',
      totalPaise: 4_248_000,
      settledPaise: 4_248_000,
    });
    const after = { raiseOnPayment: vi.fn() };
    await expect(
      service(paid, after).record(ACCOUNTS, dto, NOW),
    ).rejects.toThrow(BadRequestException);
    expect(after.raiseOnPayment).not.toHaveBeenCalled();
    // A refused payment raised no second notice.
    expect(notified).toHaveBeenCalledTimes(1);
  });

  it('is 404 for an invoice outside the caller scope, with the scope in the query', async () => {
    const { prisma } = prismaWith(undefined);
    prisma.invoice.findFirst.mockResolvedValue(null);
    await expect(
      service(prisma).record(
        {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          role: 'MANAGER',
        },
        dto,
        NOW,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.invoice.findFirst.mock.calls[0]?.[0].where.AND[1]).toEqual({
      client: { managerId: ME },
    });
  });

  it('refuses a void invoice with 409', async () => {
    const { prisma } = prismaWith({
      status: 'VOID',
      totalPaise: 4_248_000,
      settledPaise: 0,
    });
    await expect(service(prisma).record(ACCOUNTS, dto, NOW)).rejects.toThrow(
      new ConflictException(
        "FA/26-27/0012 is void. A payment can't be recorded against it.",
      ),
    );
  });

  it('refuses an invoice that is paid in full', async () => {
    const { prisma } = prismaWith({
      status: 'ISSUED',
      totalPaise: 4_248_000,
      settledPaise: 4_248_000,
    });
    await expect(service(prisma).record(ACCOUNTS, dto, NOW)).rejects.toThrow(
      new BadRequestException('FA/26-27/0012 is already paid in full.'),
    );
  });

  it('counts TDS against what is due and names the amount still due', async () => {
    const { prisma, tx } = prismaWith({
      status: 'ISSUED',
      totalPaise: 4_248_000,
      settledPaise: 4_000_000,
    });
    // 248,000 is due; 200,000 cash + 48,001 TDS is one paisa over.
    await expect(
      service(prisma).record(
        ACCOUNTS,
        { ...dto, amountPaise: 200_000, tdsPaise: 48_001 },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'This is more than the ₹2,480 still due on FA/26-27/0012. The payment and TDS together can be at most that.',
      ),
    );
    expect(tx.payment.create).not.toHaveBeenCalled();
    expect(tx.invoice.update).not.toHaveBeenCalled();
  });

  it('writes the payment and raises settledPaise by cash plus TDS in the same transaction', async () => {
    const { prisma, tx } = prismaWith({
      status: 'ISSUED',
      totalPaise: 4_248_000,
      settledPaise: 0,
    });
    const svc = service(prisma);
    vi.spyOn(svc, 'findOne').mockResolvedValue({} as never);
    await svc.record(
      ACCOUNTS,
      { ...dto, amountPaise: 3_000_000, tdsPaise: 248_000, reference: 'UTR 1' },
      NOW,
    );
    expect(tx.receipt.create.mock.calls[0]?.[0].data).toMatchObject({
      clientId: CLIENT,
      amountPaise: 3_000_000,
      reference: 'UTR 1',
      recordedById: ME,
    });
    expect(tx.payment.create.mock.calls[0]?.[0].data).toMatchObject({
      invoiceId: INVOICE,
      receiptId: RECEIPT,
      amountPaise: 3_000_000,
      tdsPaise: 248_000,
      reference: 'UTR 1',
      notes: null,
      recordedById: ME,
    });
    expect(tx.invoice.update.mock.calls[0]?.[0].data).toEqual({
      settledPaise: { increment: 3_248_000 },
    });
    expect(tx.receipt.update.mock.calls[0]?.[0].data).toEqual({
      allocatedPaise: { increment: 3_000_000 },
    });
  });

  it('refuses an overpayment where amountPaise alone exceeds balance due', async () => {
    const { prisma, tx } = prismaWith({
      status: 'ISSUED',
      totalPaise: 500_000,
      settledPaise: 300_000, // 200,000 due
    });
    // Request amountPaise is 250,000 without TDS (50,000 over balance)
    await expect(
      service(prisma).record(
        ACCOUNTS,
        { ...dto, amountPaise: 250_000, tdsPaise: 0 },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'This is more than the ₹2,000 still due on FA/26-27/0012. The payment and TDS together can be at most that.',
      ),
    );
    expect(tx.payment.create).not.toHaveBeenCalled();
    expect(tx.invoice.update).not.toHaveBeenCalled();
  });

  it('refuses with 404 if locked invoice row is not found in transaction', async () => {
    const { prisma } = prismaWith(undefined);
    await expect(service(prisma).record(ACCOUNTS, dto, NOW)).rejects.toThrow(
      new NotFoundException('This invoice was not found.'),
    );
  });
});

describe('PaymentsService.reverse', () => {
  it('refuses with 404 when payment is outside caller scope or not found', async () => {
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    await expect(
      service(prisma).reverse(ACCOUNTS, 'missing-payment', 'Mistake'),
    ).rejects.toThrow(NotFoundException);
  });

  it('refuses a payment that is already reversed with 409', async () => {
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue({
          archivedAt: NOW,
          invoiceId: INVOICE,
          receiptId: RECEIPT,
          amountPaise: 1,
          tdsPaise: 0,
        }),
      },
    };
    await expect(
      service(prisma).reverse(ACCOUNTS, PAYMENT, 'Oops.'),
    ).rejects.toThrow(
      new ConflictException('This payment is already reversed.'),
    );
  });

  it('takes cash and TDS back off the invoice and writes the audit row', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      payment: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      invoice: { update: vi.fn() },
      receipt: { update: vi.fn() },
      paymentReversal: { create: vi.fn() },
    };
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue({
          archivedAt: null,
          invoiceId: INVOICE,
          receiptId: RECEIPT,
          amountPaise: 2_000_000,
          tdsPaise: 100_000,
        }),
      },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const svc = service(prisma);
    vi.spyOn(svc, 'findOne').mockResolvedValue({} as never);
    await svc.reverse(ACCOUNTS, PAYMENT, 'Cheque bounced.');
    expect(tx.invoice.update.mock.calls[0]?.[0].data).toEqual({
      settledPaise: { decrement: 2_100_000 },
    });
    expect(tx.receipt.update.mock.calls[0]?.[0].data).toEqual({
      allocatedPaise: { decrement: 2_000_000 },
    });
    expect(tx.paymentReversal.create.mock.calls[0]?.[0].data).toMatchObject({
      paymentId: PAYMENT,
      reason: 'Cheque bounced.',
      reversedById: ME,
    });
  });

  it('handles partial allocation reversal, balance recalculation, and audit trail', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      payment: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      invoice: { update: vi.fn() },
      receipt: { update: vi.fn() },
      paymentReversal: { create: vi.fn() },
    };
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue({
          archivedAt: null,
          invoiceId: INVOICE,
          receiptId: RECEIPT,
          amountPaise: 500_000, // partial payment of ₹5,000
          tdsPaise: 50_000, // partial TDS of ₹500
        }),
      },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const svc = service(prisma);
    vi.spyOn(svc, 'findOne').mockResolvedValue({} as never);

    await svc.reverse(
      ACCOUNTS,
      PAYMENT,
      'Partial payment reallocated to INV-0015',
    );

    // Balance recalculation: invoice settledPaise decremented by exact partial amount + TDS
    expect(tx.invoice.update).toHaveBeenCalledWith({
      where: { id: INVOICE },
      data: { settledPaise: { decrement: 550_000 } },
      select: { id: true },
    });

    // Audit trail entry
    expect(tx.paymentReversal.create).toHaveBeenCalledWith({
      data: {
        paymentId: PAYMENT,
        reason: 'Partial payment reallocated to INV-0015',
        reversedById: ME,
        createdAt: expect.any(Date),
      },
      select: { id: true },
    });
  });

  it('is 409 and writes nothing when another reversal got there first', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      payment: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      invoice: { update: vi.fn() },
      receipt: { update: vi.fn() },
      paymentReversal: { create: vi.fn() },
    };
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue({
          archivedAt: null,
          invoiceId: INVOICE,
          receiptId: RECEIPT,
          amountPaise: 5,
          tdsPaise: 0,
        }),
      },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    await expect(
      service(prisma).reverse(ACCOUNTS, PAYMENT, 'Twice.'),
    ).rejects.toThrow(ConflictException);
    expect(tx.invoice.update).not.toHaveBeenCalled();
    expect(tx.paymentReversal.create).not.toHaveBeenCalled();
  });
});

describe('PaymentsService.findOne', () => {
  const paymentRow = {
    id: PAYMENT,
    code: 1,
    amountPaise: 1_000_000,
    tdsPaise: 50_000,
    receivedOn: new Date('2026-10-10T00:00:00.000Z'),
    method: 'BANK_TRANSFER' as const,
    reference: 'NEFT12345',
    notes: 'Advance installment',
    createdAt: new Date('2026-10-10T12:00:00.000Z'),
    recordedBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: ME,
      name: 'Deepa',
      role: 'ACCOUNTS' as const,
    },
    invoice: {
      id: INVOICE,
      code: 12,
      number: 'FA/26-27/0012',
      clientId: 'client-1',
      clientName: 'Acme Corp',
      totalPaise: 5_000_000,
      settledPaise: 1_050_000,
      status: 'ISSUED' as const,
    },
    reversal: null,
  };

  it('returns payment with formatted fields and calculated outstanding balance', async () => {
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue(paymentRow),
      },
    };

    const res = await service(prisma).findOne(ACCOUNTS, PAYMENT);

    expect(res).toMatchObject({
      id: PAYMENT,
      code: 1,
      amountPaise: 1_000_000,
      tdsPaise: 50_000,
      receivedOn: '2026-10-10',
      createdAt: '2026-10-10T12:00:00.000Z',
      method: 'BANK_TRANSFER',
      reference: 'NEFT12345',
      notes: 'Advance installment',
      invoice: {
        id: INVOICE,
        code: 12,
        number: 'FA/26-27/0012',
        client: { id: 'client-1', name: 'Acme Corp' },
        totalPaise: 5_000_000,
        outstandingPaise: 3_950_000,
      },
      reversed: null,
    });
  });

  it('includes reversal audit information when payment was reversed', async () => {
    const reversedRow = {
      ...paymentRow,
      reversal: {
        reason: 'Cheque bounced at bank',
        createdAt: new Date('2026-10-12T14:00:00.000Z'),
        reversedBy: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: 'boss-1',
          name: 'Boss',
          role: 'BOSS' as const,
        },
      },
    };
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue(reversedRow),
      },
    };

    const res = await service(prisma).findOne(ACCOUNTS, PAYMENT);

    expect(res.reversed).toEqual({
      reason: 'Cheque bounced at bank',
      reversedBy: {
        agencyId: '00000000-0000-4000-8000-000000000001',
        id: 'boss-1',
        name: 'Boss',
        role: 'BOSS',
      },
      reversedAt: '2026-10-12T14:00:00.000Z',
    });
  });

  it('throws NotFoundException when payment is not found in scope (404)', async () => {
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };

    await expect(service(prisma).findOne(ACCOUNTS, 'v-none')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('PaymentsService.list', () => {
  const paymentRow = {
    id: PAYMENT,
    code: 42,
    amountPaise: 2_000_000,
    tdsPaise: 100_000,
    receivedOn: new Date('2026-10-11T00:00:00.000Z'),
    method: 'UPI' as const,
    reference: 'UPI/REF/999',
    notes: null,
    createdAt: new Date('2026-10-11T10:00:00.000Z'),
    recordedBy: {
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: ME,
      name: 'Deepa',
      role: 'ACCOUNTS' as const,
    },
    invoice: {
      id: INVOICE,
      code: 10,
      number: 'FA/26-27/0010',
      clientId: 'client-1',
      clientName: 'Beta Tech',
      totalPaise: 3_000_000,
      settledPaise: 2_100_000,
      status: 'ISSUED' as const,
    },
    reversal: null,
  };

  it('lists payments with pagination and live totals', async () => {
    const prisma = {
      payment: {
        findMany: vi.fn().mockResolvedValue([paymentRow]),
        count: vi.fn().mockResolvedValue(1),
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amountPaise: 2_000_000, tdsPaise: 100_000 },
        }),
      },
      $transaction: vi.fn((promises) => Promise.all(promises)),
    };

    const res = await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
    });

    expect(res.total).toBe(1);
    expect(res.items).toHaveLength(1);
    expect(res.totalAmountPaise).toBe(2_000_000);
    expect(res.totalTdsPaise).toBe(100_000);
    expect(prisma.payment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: expect.arrayContaining([{ archivedAt: null }]),
        },
      }),
    );
  });

  it('filters by invoiceId, clientId, method, date bounds, and includeReversed', async () => {
    const prisma = {
      payment: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amountPaise: null, tdsPaise: null },
        }),
      },
      $transaction: vi.fn((promises) => Promise.all(promises)),
    };

    const res = await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 10,
      includeReversed: true,
      invoiceId: INVOICE,
      clientId: 'client-1',
      method: 'CHEQUE',
      from: '2026-10-01',
      to: '2026-10-31',
    });

    expect(res.totalAmountPaise).toBe(0);
    expect(res.totalTdsPaise).toBe(0);

    const where = prisma.payment.findMany.mock.calls[0][0].where.AND;
    expect(where).not.toContainEqual({ archivedAt: null });
    expect(where).toContainEqual({ invoiceId: INVOICE });
    expect(where).toContainEqual({ invoice: { clientId: 'client-1' } });
    expect(where).toContainEqual({ method: 'CHEQUE' });
  });

  it('supports searching by payment code (PMT-0042), invoice code (INV-0010), bare digits, and text', async () => {
    const prisma = {
      payment: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amountPaise: null, tdsPaise: null },
        }),
      },
      $transaction: vi.fn((promises) => Promise.all(promises)),
    };

    // 1. Payment code search: PMT-0042
    await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
      q: 'PMT-0042',
    });
    const or1 = prisma.payment.findMany.mock.calls[0][0].where.AND.at(-1).OR;
    expect(or1).toContainEqual({ code: 42 });

    // 2. Invoice code search: INV-0010
    await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
      q: 'INV-0010',
    });
    const or2 = prisma.payment.findMany.mock.calls[1][0].where.AND.at(-1).OR;
    expect(or2).toContainEqual({ invoice: { code: 10 } });

    // 3. Bare digits search: 42
    await service(prisma).list(ACCOUNTS, { page: 1, pageSize: 20, q: '42' });
    const or3 = prisma.payment.findMany.mock.calls[2][0].where.AND.at(-1).OR;
    expect(or3).toContainEqual({ code: 42 });
    expect(or3).toContainEqual({ invoice: { code: 42 } });

    // 4. Statutory number search: matched as text, besides the internal code
    await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
      q: 'FA/26-27/0010',
    });
    const orNumber =
      prisma.payment.findMany.mock.calls[3][0].where.AND.at(-1).OR;
    expect(orNumber).toContainEqual({
      invoice: { number: { contains: 'FA/26-27/0010', mode: 'insensitive' } },
    });

    // 5. Free text search
    await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
      q: 'Beta Tech',
    });
    const or4 = prisma.payment.findMany.mock.calls[4][0].where.AND.at(-1).OR;
    expect(or4).toContainEqual({
      invoice: { clientName: { contains: 'Beta Tech', mode: 'insensitive' } },
    });
  });
});

describe('PaymentsService.overview', () => {
  /** A prisma whose invoice sum and vendor payout groups are fixed. */
  /** `n` unpaid payouts that wait for no client receipt, due on `dueOn`. */
  const payable = (n: number, dueOn: string) =>
    Array.from({ length: n }, (_, i) => ({
      id: `${dueOn}-${i}`,
      status: 'DUE',
      heldAt: null,
      kind: 'FIXED',
      basisPoints: null,
      amountPaise: 100_000,
      adjustmentPaise: 0,
      paidPaise: 0,
      dueOn: new Date(`${dueOn}T00:00:00.000Z`),
      seatEligibleOn: null,
      replacementEndsOn: null,
      needsClientPaid: false,
      events: [],
      liabilities: [],
      joining: { invoiceLines: [], submission: { invoiceLines: [] } },
    }));

  const EXPECTED = 7;
  const HELD = 8;

  function overviewPrisma(
    invoiceSum: object,
    groups: object[],
    counts: number[] = [0, 0, 0, 0],
    cash: { count: number; paise: number | null } = { count: 0, paise: null },
  ) {
    const totalPaise = { ref: 'totalPaise' };
    const prisma = {
      invoice: {
        fields: { totalPaise },
        aggregate: vi.fn().mockResolvedValue({ _sum: invoiceSum }),
        // pending, part paid, paid, overdue: called in that order.
        count: vi
          .fn()
          .mockResolvedValueOnce(1)
          .mockResolvedValueOnce(2)
          .mockResolvedValueOnce(3)
          .mockResolvedValueOnce(4),
      },
      payment: {
        aggregate: vi.fn().mockResolvedValue({
          _count: { _all: cash.count },
          _sum: { amountPaise: cash.paise },
        }),
      },
      vendorPayout: {
        groupBy: vi.fn().mockResolvedValue(groups),
        // Each count by its `where`: pending approval, expected (the rest of the unpaid), held, released.
        count: vi.fn(({ where }: { where: { AND: object[] } }) => {
          const own = where.AND[1] as Record<string, unknown>;
          if (own.status === 'PAID') return Promise.resolve(counts[3]);
          if ('approvedAt' in own) return Promise.resolve(counts[0]);
          if ('id' in own) return Promise.resolve(EXPECTED);
          return Promise.resolve(HELD);
        }),
        // Released, unpaid payouts: `counts[1]` due far ahead, `counts[2]` long past.
        findMany: vi
          .fn()
          .mockResolvedValue([
            ...payable(counts[1], '2099-01-01'),
            ...payable(counts[2], '2020-01-01'),
          ]),
      },
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    return prisma;
  }

  const DUE = {
    status: 'DUE',
    _count: { _all: 2 },
    _sum: { amountPaise: 700_000 },
    _min: { dueOn: new Date('2026-10-20T00:00:00.000Z') },
  };
  const PAID = {
    status: 'PAID',
    _count: { _all: 1 },
    _sum: { amountPaise: 900_000 },
    _min: { dueOn: new Date('2026-10-01T00:00:00.000Z') },
  };

  it('adds what clients owe (total less settled) to what vendors are owed (DUE only)', async () => {
    const prisma = overviewPrisma(
      { totalPaise: 5_000_000, settledPaise: 1_000_000 },
      [DUE, PAID],
      [3, 4, 5, 6],
      { count: 2, paise: 900_000 },
    );
    await expect(service(prisma).overview(ACCOUNTS)).resolves.toEqual({
      clientOutstandingPaise: 4_000_000,
      // The mock returns one sum for every aggregate, so each split reads the same 5M total, 1M settled.
      clientPendingCount: 1,
      clientPendingPaise: 4_000_000,
      clientPartialCount: 2,
      clientPartialPaise: 4_000_000,
      clientPaidCount: 3,
      clientPaidPaise: 5_000_000,
      clientOverdueCount: 4,
      clientOverduePaise: 4_000_000,
      clientReceivedPaise: 1_000_000,
      // Cash of live payments only: less than what is settled when TDS, a write-off or a credit note settled the rest.
      clientPaymentCount: 2,
      clientPaymentPaise: 900_000,
      vendorPayoutsDuePaise: 700_000,
      totalPendingPaise: 4_700_000,
      payoutUnpaidCount: 2,
      payoutPendingApprovalCount: 3,
      payoutExpectedCount: EXPECTED,
      payoutDueCount: 4,
      payoutOverdueCount: 5,
      payoutHeldCount: HELD,
      payoutReleasedCount: 6,
    });
  });

  it('is zero in every part when nothing is pending', async () => {
    const prisma = overviewPrisma({ totalPaise: null, settledPaise: null }, []);
    await expect(service(prisma).overview(ACCOUNTS)).resolves.toEqual({
      clientOutstandingPaise: 0,
      clientPendingCount: 1,
      clientPendingPaise: 0,
      clientPartialCount: 2,
      clientPartialPaise: 0,
      clientPaidCount: 3,
      clientPaidPaise: 0,
      clientOverdueCount: 4,
      clientOverduePaise: 0,
      clientReceivedPaise: 0,
      clientPaymentCount: 0,
      clientPaymentPaise: 0,
      vendorPayoutsDuePaise: 0,
      totalPendingPaise: 0,
      payoutUnpaidCount: 0,
      payoutPendingApprovalCount: 0,
      payoutExpectedCount: EXPECTED,
      payoutDueCount: 0,
      payoutOverdueCount: 0,
      payoutHeldCount: HELD,
      payoutReleasedCount: 0,
    });
  });

  it('sums payments with the same where as the unfiltered payments list, so the card and the list agree (T-2507)', async () => {
    const prisma = overviewPrisma({ totalPaise: 0, settledPaise: 0 }, []);
    await service(prisma).overview(ACCOUNTS);
    expect(prisma.payment.aggregate).toHaveBeenCalledWith({
      where: { AND: [paymentScope(ACCOUNTS), { archivedAt: null }] },
      _count: { _all: true },
      _sum: { amountPaise: true },
    });
  });

  it("reads both parts under the caller's scope: a Manager gets their clients and their own vendors", async () => {
    const prisma = overviewPrisma({ totalPaise: 0, settledPaise: 0 }, []);
    await service(prisma).overview({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: ME,
      role: 'MANAGER',
    });
    // All six client sums (owing, four standings, received) and the four standing counts are over the caller's scope.
    expect(prisma.invoice.aggregate).toHaveBeenCalledTimes(6);
    for (const call of prisma.invoice.aggregate.mock.calls) {
      expect(JSON.stringify(call[0])).toContain(ME);
    }
    expect(prisma.invoice.count).toHaveBeenCalledTimes(4);
    for (const call of prisma.invoice.count.mock.calls) {
      expect(JSON.stringify(call[0])).toContain(ME);
    }
    expect(
      JSON.stringify(prisma.vendorPayout.groupBy.mock.calls[0]?.[0]),
    ).toContain(ME);
    // Every payout count is over the same payout scope (T-2311).
    expect(prisma.vendorPayout.count).toHaveBeenCalledTimes(4);
    expect(prisma.vendorPayout.findMany).toHaveBeenCalledTimes(1);
    for (const call of [
      ...prisma.vendorPayout.count.mock.calls,
      ...prisma.vendorPayout.findMany.mock.calls,
    ]) {
      expect(JSON.stringify(call[0])).toContain(ME);
    }
  });

  it('counts due and overdue on India today: overdue is before today, due is today or later (T-2507c)', async () => {
    const prisma = overviewPrisma({ totalPaise: 0, settledPaise: 0 }, []);
    prisma.vendorPayout.findMany.mockResolvedValue([
      ...payable(1, '2026-11-21'),
      ...payable(2, '2026-11-22'),
    ]);
    // 2026-11-21 19:00 UTC is already 22 Nov in India.
    const result = await service(prisma).overview(
      ACCOUNTS,
      new Date('2026-11-21T19:00:00.000Z'),
    );
    expect(result).toMatchObject({ payoutDueCount: 2, payoutOverdueCount: 1 });
    const wheres = prisma.vendorPayout.count.mock.calls.map((c) =>
      JSON.stringify(c[0]),
    );
    expect(wheres.some((w) => w.includes('"approvedAt":null'))).toBe(true);
    expect(wheres.some((w) => w.includes('"status":"PAID"'))).toBe(true);
  });

  it('counts expected as the unpaid payouts that are not payable and not held, so the cards add up to unpaid (T-2508)', async () => {
    const prisma = overviewPrisma(
      { totalPaise: 0, settledPaise: 0 },
      [DUE],
      [0, 1, 1, 0],
    );
    await service(prisma).overview(ACCOUNTS);
    const own = prisma.vendorPayout.count.mock.calls.map(
      ([args]) => args.where.AND[1],
    );
    expect(own).toContainEqual({
      status: 'DUE',
      heldAt: null,
      id: { notIn: ['2099-01-01-0', '2020-01-01-0'] },
    });
    expect(own).toContainEqual({ status: 'DUE', heldAt: { not: null } });
  });
});
