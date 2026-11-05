import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PaymentsService } from './payments.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const INVOICE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const PAYMENT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const NOW = new Date('2026-10-13T06:00:00Z');
const ACCOUNTS = { id: ME, role: 'ACCOUNTS' as const };

const dto = {
  invoiceId: INVOICE,
  amountPaise: 1_000_000,
  receivedOn: '2026-10-13',
  method: 'UPI' as const,
};

/** A prisma whose transaction runs its callback on a tx with the given invoice row locked. */
function prismaWith(locked: object | undefined, extra: object = {}) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(locked ? [locked] : []),
    payment: { create: vi.fn().mockResolvedValue({ id: PAYMENT }) },
    invoice: { update: vi.fn() },
    ...extra,
  };
  const prisma = {
    invoice: {
      findFirst: vi.fn().mockResolvedValue({
        id: INVOICE,
        code: 12,
        invoiceDate: new Date('2026-10-01T00:00:00.000Z'),
      }),
    },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { prisma, tx };
}

function service(prisma: object) {
  return new PaymentsService(prisma as unknown as PrismaService);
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

  it('asks for the invoice date and refuses a date received before it', async () => {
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
    expect(prisma.invoice.findFirst.mock.calls[0]?.[0].select).toMatchObject({
      invoiceDate: true,
    });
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

  it('is 404 for an invoice outside the caller scope, with the scope in the query', async () => {
    const { prisma } = prismaWith(undefined);
    prisma.invoice.findFirst.mockResolvedValue(null);
    await expect(
      service(prisma).record({ id: ME, role: 'MANAGER' }, dto, NOW),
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
        "INV-0012 is void. A payment can't be recorded against it.",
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
      new BadRequestException('INV-0012 is already paid in full.'),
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
        'This is more than the ₹2,480 still due on INV-0012. The payment and TDS together can be at most that.',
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
    expect(tx.payment.create.mock.calls[0]?.[0].data).toMatchObject({
      invoiceId: INVOICE,
      amountPaise: 3_000_000,
      tdsPaise: 248_000,
      reference: 'UTR 1',
      notes: null,
      recordedById: ME,
    });
    expect(tx.invoice.update.mock.calls[0]?.[0].data).toEqual({
      settledPaise: { increment: 3_248_000 },
    });
  });
});

describe('PaymentsService.reverse', () => {
  it('refuses a payment that is already reversed with 409', async () => {
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue({
          archivedAt: NOW,
          invoiceId: INVOICE,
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
      $queryRaw: vi.fn(),
      payment: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      invoice: { update: vi.fn() },
      paymentReversal: { create: vi.fn() },
    };
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue({
          archivedAt: null,
          invoiceId: INVOICE,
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
    expect(tx.paymentReversal.create.mock.calls[0]?.[0].data).toMatchObject({
      paymentId: PAYMENT,
      reason: 'Cheque bounced.',
      reversedById: ME,
    });
  });

  it('is 409 and writes nothing when another reversal got there first', async () => {
    const tx = {
      $queryRaw: vi.fn(),
      payment: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      invoice: { update: vi.fn() },
      paymentReversal: { create: vi.fn() },
    };
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue({
          archivedAt: null,
          invoiceId: INVOICE,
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

describe('PaymentsService.list and findOne', () => {
  const samplePaymentRow = {
    id: PAYMENT,
    code: 1,
    amountPaise: 100000,
    tdsPaise: 10000,
    receivedOn: new Date('2026-10-10T00:00:00.000Z'),
    method: 'NEFT' as const,
    reference: 'UTR123',
    notes: 'First tranche',
    createdAt: new Date('2026-10-10T10:00:00.000Z'),
    recordedBy: { id: ME, name: 'Deepa' },
    archivedAt: null,
    invoice: {
      id: INVOICE,
      code: 5,
      clientId: 'client-1',
      clientName: 'Acme Corp',
      totalPaise: 200000,
      settledPaise: 110000,
      status: 'ISSUED' as const,
    },
    reversal: null,
  };

  it('lists payments with pagination and aggregate sums', async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockResolvedValue([
          [samplePaymentRow],
          1,
          { _sum: { amountPaise: 100000, tdsPaise: 10000 } },
        ]),
      payment: {
        findMany: vi.fn(),
        count: vi.fn(),
        aggregate: vi.fn(),
      },
    };

    const res = await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
    });

    expect(res.total).toBe(1);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.code).toBe(1);
    expect(res.totalAmountPaise).toBe(100000);
    expect(res.totalTdsPaise).toBe(10000);
  });

  it('filters payments by invoice, client, method, dates, includeReversed, and query string', async () => {
    const prisma = {
      $transaction: vi
        .fn()
        .mockResolvedValue([
          [],
          0,
          { _sum: { amountPaise: null, tdsPaise: null } },
        ]),
      payment: {
        findMany: vi.fn(),
        count: vi.fn(),
        aggregate: vi.fn(),
      },
    };

    const res = await service(prisma).list(ACCOUNTS, {
      page: 2,
      pageSize: 10,
      includeReversed: true,
      invoiceId: INVOICE,
      clientId: 'client-1',
      method: 'UPI',
      from: '2026-10-01',
      to: '2026-10-31',
      q: 'PAY-1',
    });

    expect(res.total).toBe(0);
    expect(res.items).toEqual([]);
    expect(res.totalAmountPaise).toBe(0);
    expect(res.totalTdsPaise).toBe(0);
  });

  it('findOne returns the mapped payment when found', async () => {
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue(samplePaymentRow),
      },
    };

    const res = await service(prisma).findOne(ACCOUNTS, PAYMENT);
    expect(res.id).toBe(PAYMENT);
    expect(res.invoice.client.name).toBe('Acme Corp');
    expect(res.reversed).toBeNull();
  });

  it('findOne throws NotFoundException when missing', async () => {
    const prisma = {
      payment: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };

    await expect(service(prisma).findOne(ACCOUNTS, PAYMENT)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('PaymentsService.record: locked invoice and optional fields', () => {
  it('is 404 and writes nothing when the invoice row is gone under the lock', async () => {
    const { prisma, tx } = prismaWith(undefined);
    await expect(service(prisma).record(ACCOUNTS, dto, NOW)).rejects.toThrow(
      new NotFoundException('This invoice was not found.'),
    );
    expect(tx.payment.create).not.toHaveBeenCalled();
    expect(tx.invoice.update).not.toHaveBeenCalled();
  });

  it('stores the reference and notes, and treats missing TDS as zero', async () => {
    const { prisma, tx } = prismaWith({
      status: 'ISSUED',
      totalPaise: 4_248_000,
      settledPaise: 0,
    });
    const svc = service(prisma);
    vi.spyOn(svc, 'findOne').mockResolvedValue({} as never);
    await svc.record(
      ACCOUNTS,
      { ...dto, reference: 'UTR999', notes: 'Second tranche' },
      NOW,
    );
    expect(tx.payment.create.mock.calls[0]?.[0].data).toMatchObject({
      tdsPaise: 0,
      reference: 'UTR999',
      notes: 'Second tranche',
      recordedById: ME,
    });
    expect(tx.invoice.update.mock.calls[0]?.[0].data).toEqual({
      settledPaise: { increment: 1_000_000 },
    });
  });

  it('accepts a payment and TDS that together clear exactly what is due', async () => {
    const { prisma, tx } = prismaWith({
      status: 'ISSUED',
      totalPaise: 1_000_000,
      settledPaise: 0,
    });
    const svc = service(prisma);
    vi.spyOn(svc, 'findOne').mockResolvedValue({} as never);
    await svc.record(
      ACCOUNTS,
      { ...dto, amountPaise: 950_000, tdsPaise: 50_000 },
      NOW,
    );
    expect(tx.invoice.update.mock.calls[0]?.[0].data).toEqual({
      settledPaise: { increment: 1_000_000 },
    });
  });

  it('refuses a payment and TDS that together go past what is due, naming the due amount', async () => {
    const { prisma, tx } = prismaWith({
      status: 'ISSUED',
      totalPaise: 1_000_000,
      settledPaise: 0,
    });
    await expect(
      service(prisma).record(
        ACCOUNTS,
        { ...dto, amountPaise: 950_000, tdsPaise: 50_001 },
        NOW,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'This is more than the ₹10,000 still due on INV-0012. The payment and TDS together can be at most that.',
      ),
    );
    expect(tx.payment.create).not.toHaveBeenCalled();
  });
});

describe('PaymentsService.reverse: missing payment', () => {
  it('is 404 and opens no transaction for a payment outside the scope', async () => {
    const prisma = {
      payment: { findFirst: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn(),
    };
    await expect(
      service(prisma).reverse({ id: ME, role: 'MANAGER' }, PAYMENT, 'Oops.'),
    ).rejects.toThrow(new NotFoundException('This payment was not found.'));
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.payment.findFirst.mock.calls[0]?.[0].where.AND[1]).toEqual({
      invoice: { client: { managerId: ME } },
    });
  });
});

describe('PaymentsService.list: search, filters and reversed rows', () => {
  const reversedRow = {
    id: PAYMENT,
    code: 7,
    amountPaise: 300_000,
    tdsPaise: 0,
    receivedOn: new Date('2026-10-10T00:00:00.000Z'),
    method: 'UPI' as const,
    reference: null,
    notes: null,
    createdAt: new Date('2026-10-10T10:00:00.000Z'),
    recordedBy: { id: ME, name: 'Deepa' },
    archivedAt: new Date('2026-10-12T00:00:00.000Z'),
    invoice: {
      id: INVOICE,
      code: 5,
      clientId: 'client-1',
      clientName: 'Acme Corp',
      totalPaise: 500_000,
      settledPaise: 200_000,
      status: 'ISSUED' as const,
    },
    reversal: {
      reason: 'Cheque bounced.',
      createdAt: new Date('2026-10-12T00:00:00.000Z'),
      reversedBy: { id: ME, name: 'Deepa' },
    },
  };

  function listPrisma() {
    return {
      $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      payment: {
        findMany: vi.fn().mockResolvedValue([reversedRow]),
        count: vi.fn().mockResolvedValue(1),
        aggregate: vi.fn().mockResolvedValue({
          _sum: { amountPaise: 0, tdsPaise: 0 },
        }),
      },
    };
  }

  it('maps a reversed payment with its reason, reverser and reversal time', async () => {
    const prisma = listPrisma();
    const res = await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
      includeReversed: true,
    });
    expect(res.items[0]).toMatchObject({
      receivedOn: '2026-10-10',
      invoice: {
        code: 5,
        client: { id: 'client-1', name: 'Acme Corp' },
        totalPaise: 500_000,
        outstandingPaise: 300_000,
      },
      reversed: {
        reason: 'Cheque bounced.',
        reversedBy: { id: ME, name: 'Deepa' },
        reversedAt: '2026-10-12T00:00:00.000Z',
      },
    });
    expect(res.totalAmountPaise).toBe(0);
  });

  it('hides reversed payments from the list unless asked, and sums only live ones', async () => {
    const prisma = listPrisma();
    await service(prisma).list(ACCOUNTS, { page: 1, pageSize: 20 });
    const { where } = prisma.payment.findMany.mock.calls[0][0];
    expect(where.AND).toContainEqual({ archivedAt: null });
    expect(prisma.payment.aggregate.mock.calls[0][0].where).toEqual({
      AND: [where, { archivedAt: null }],
    });
  });

  it('filters by client, method and the received-on bounds', async () => {
    const prisma = listPrisma();
    await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
      includeReversed: true,
      clientId: 'client-1',
      method: 'BANK_TRANSFER',
      from: '2026-10-01',
      to: '2026-10-31',
    });
    expect(prisma.payment.findMany.mock.calls[0][0].where.AND).toEqual([
      expect.any(Object),
      { invoice: { clientId: 'client-1' } },
      { method: 'BANK_TRANSFER' },
      { receivedOn: { gte: new Date('2026-10-01T00:00:00.000Z') } },
      { receivedOn: { lte: new Date('2026-10-31T00:00:00.000Z') } },
    ]);
  });

  it('searches by a payment code and by an invoice code, with the text fields', async () => {
    const prisma = listPrisma();
    await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
      includeReversed: true,
      q: 'INV-0005',
    });
    const search = prisma.payment.findMany.mock.calls[0][0].where.AND[1];
    const contains = { contains: 'INV-0005', mode: 'insensitive' };
    expect(search).toEqual({
      OR: [
        { reference: contains },
        { invoice: { clientName: contains } },
        { invoice: { code: 5 } },
      ],
    });
  });

  it('searches by a payment code when the text is PMT-prefixed', async () => {
    const prisma = listPrisma();
    await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
      includeReversed: true,
      q: 'pmt 12',
    });
    const search = prisma.payment.findMany.mock.calls[0][0].where.AND[1];
    expect(search.OR).toContainEqual({ code: 12 });
    expect(search.OR).not.toContainEqual({ invoice: { code: 12 } });
  });

  it('matches a bare number as both a payment code and an invoice code', async () => {
    const prisma = listPrisma();
    await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
      includeReversed: true,
      q: '42',
    });
    const search = prisma.payment.findMany.mock.calls[0][0].where.AND[1];
    expect(search.OR).toContainEqual({ code: 42 });
    expect(search.OR).toContainEqual({ invoice: { code: 42 } });
  });

  it('keeps the text search to the text fields when the text is no code', async () => {
    const prisma = listPrisma();
    await service(prisma).list(ACCOUNTS, {
      page: 1,
      pageSize: 20,
      includeReversed: true,
      q: 'UTR-A',
    });
    const search = prisma.payment.findMany.mock.calls[0][0].where.AND[1];
    expect(search.OR).toHaveLength(2);
  });
});
