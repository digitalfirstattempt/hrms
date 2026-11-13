import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SettlementPaymentsService } from './settlement-payments.service.js';

const CALLER = {
  id: 'acc-1',
  role: 'ACCOUNTS' as const,
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const day = (text: string) => new Date(`${text}T00:00:00Z`);

function paymentRow(over: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    settlementId: 's1',
    status: 'PAID',
    amountPaise: 500_000,
    reference: 'UTR1',
    paidOn: day('2020-02-05'),
    failureReason: null,
    reverseReason: null,
    reversedAt: null,
    createdAt: new Date('2026-11-13T01:00:00Z'),
    recordedBy: { id: 'acc-1', name: 'Priya' },
    reversedBy: null,
    ...over,
  };
}

function settlementListRow(over: Record<string, unknown> = {}) {
  return {
    id: 's1',
    deploymentId: 'dep-1',
    month: day('2020-01-01'),
    lastWorkingDay: day('2020-01-20'),
    netPaise: 500_000,
    approvedAt: new Date('2020-01-25T00:00:00Z'),
    user: { id: 'u1', name: 'Deepa' },
    disbursements: [paymentRow()],
    ...over,
  };
}

function setup() {
  const db = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue([
        { status: 'APPROVED', netPaise: 500_000, month: day('2020-01-01') },
      ]),
    $transaction: vi.fn(),
    deploymentSettlement: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
      findFirst: vi.fn().mockResolvedValue({ id: 's1' }),
    },
    settlementDisbursement: {
      aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
      groupBy: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(paymentRow()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue(
          paymentRow({
            status: 'REVERSED',
            reversedAt: new Date('2026-11-13T02:00:00Z'),
          }),
        ),
    },
    settlementDisbursementEvent: { create: vi.fn() },
  };
  db.$transaction.mockImplementation(
    async (arg: ((tx: typeof db) => unknown) | Promise<unknown>[]) =>
      typeof arg === 'function' ? arg(db) : Promise.all(arg),
  );
  return {
    db,
    service: new SettlementPaymentsService(db as unknown as PrismaService),
  };
}

const PAY = {
  settlementId: 's1',
  outcome: 'PAID',
  reference: 'UTR1',
  paidOn: '2020-02-05',
} as never;

describe('SettlementPaymentsService.list', () => {
  it('shows each approved settlement with its state and counts from every payment', async () => {
    const { db, service } = setup();
    db.deploymentSettlement.findMany.mockResolvedValue([
      settlementListRow(),
      settlementListRow({ id: 's2', disbursements: [] }),
    ]);
    db.deploymentSettlement.count
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);
    db.deploymentSettlement.aggregate.mockResolvedValue({
      _sum: { netPaise: 1_000_000 },
    });
    db.settlementDisbursement.aggregate.mockResolvedValue({
      _sum: { amountPaise: 500_000 },
    });
    db.settlementDisbursement.groupBy.mockResolvedValue([
      { settlementId: 's1', status: 'PAID', _count: { _all: 1 } },
      { settlementId: 's1', status: 'FAILED', _count: { _all: 2 } },
      { settlementId: 's1', status: 'REVERSED', _count: { _all: 1 } },
    ]);
    const page = await service.list(CALLER, {
      month: '2020-01',
      page: 1,
      pageSize: 10,
    } as never);
    expect(page.items[0]).toMatchObject({
      settlementId: 's1',
      month: '2020-01',
      state: 'PAID',
      failedCount: 2,
      reversedCount: 1,
      lastWorkingDay: '2020-01-20',
    });
    expect(page.items[1]).toMatchObject({
      state: 'UNPAID',
      failedCount: 0,
      reversedCount: 0,
    });
    expect(page.totals).toEqual({
      approvedPaise: 1_000_000,
      paidPaise: 500_000,
      unpaidPaise: 500_000,
      unpaidCount: 1,
    });
  });

  it('reads empty sums as zero and an unapproved-free month as an empty page', async () => {
    const { service } = setup();
    const page = await service.list(CALLER, {
      month: '2020-01',
      page: 1,
      pageSize: 10,
    } as never);
    expect(page.items).toEqual([]);
    expect(page.totals).toEqual({
      approvedPaise: 0,
      paidPaise: 0,
      unpaidPaise: 0,
      unpaidCount: 0,
    });
  });

  it('filters by search text and by paid or unpaid state', async () => {
    const paid = setup();
    await paid.service.list(CALLER, {
      month: '2020-01',
      page: 1,
      pageSize: 10,
      q: 'dee',
      state: 'PAID',
    } as never);
    const paidWhere = (
      paid.db.deploymentSettlement.findMany.mock.calls[0]![0] as {
        where: { AND: { AND?: unknown[] }[] };
      }
    ).where;
    expect(JSON.stringify(paidWhere)).toContain(
      '"disbursements":{"some":{"status":"PAID"}}',
    );
    expect(JSON.stringify(paidWhere)).toContain('insensitive');
    const unpaid = setup();
    await unpaid.service.list(CALLER, {
      month: '2020-01',
      page: 1,
      pageSize: 10,
      state: 'UNPAID',
    } as never);
    expect(
      JSON.stringify(unpaid.db.deploymentSettlement.findMany.mock.calls[0]![0]),
    ).toContain('"NOT"');
  });
});

describe('SettlementPaymentsService.pay', () => {
  it('refuses a future day, a failure with no reason and a reason on a payment', async () => {
    const { db, service } = setup();
    await expect(
      service.pay(CALLER, {
        ...(PAY as object),
        paidOn: '2999-01-01',
      } as never),
    ).rejects.toThrow(/future/);
    await expect(
      service.pay(CALLER, { ...(PAY as object), outcome: 'FAILED' } as never),
    ).rejects.toThrow(/reason for the failure/);
    await expect(
      service.pay(CALLER, { ...(PAY as object), reason: 'x' } as never),
    ).rejects.toThrow(/only for a failed payment/);
    expect(db.deploymentSettlement.findFirst).not.toHaveBeenCalled();
  });

  it('is 404 outside the scope and when the locked row is gone', async () => {
    const a = setup();
    a.db.deploymentSettlement.findFirst.mockResolvedValue(null);
    await expect(a.service.pay(CALLER, PAY)).rejects.toThrow(NotFoundException);
    const b = setup();
    b.db.$queryRaw.mockResolvedValue([]);
    await expect(b.service.pay(CALLER, PAY)).rejects.toThrow(
      /settlement was not found/,
    );
  });

  it('only pays an approved settlement with something to pay, on a day within its month', async () => {
    const draft = setup();
    draft.db.$queryRaw.mockResolvedValue([
      { status: 'DRAFT', netPaise: 5, month: day('2020-01-01') },
    ]);
    await expect(draft.service.pay(CALLER, PAY)).rejects.toThrow(
      /Only an approved settlement/,
    );
    const zero = setup();
    zero.db.$queryRaw.mockResolvedValue([
      { status: 'APPROVED', netPaise: 0, month: day('2020-01-01') },
    ]);
    await expect(zero.service.pay(CALLER, PAY)).rejects.toThrow(
      /nothing to pay/,
    );
    const early = setup();
    await expect(
      early.service.pay(CALLER, {
        ...(PAY as object),
        paidOn: '2019-12-31',
      } as never),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses a second payment or a recorded failure while a paid one stands, with a sentence for each', async () => {
    const a = setup();
    a.db.settlementDisbursement.count.mockResolvedValueOnce(1);
    await expect(a.service.pay(CALLER, PAY)).rejects.toThrow(/already paid\./);
    const b = setup();
    b.db.settlementDisbursement.count.mockResolvedValueOnce(1);
    await expect(
      b.service.pay(CALLER, {
        ...(PAY as object),
        outcome: 'FAILED',
        reason: 'Closed',
      } as never),
    ).rejects.toThrow(/reverse the payment before recording a failure/);
  });

  it('refuses the same reference twice for the same outcome', async () => {
    const { db, service } = setup();
    db.settlementDisbursement.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(1);
    await expect(service.pay(CALLER, PAY)).rejects.toThrow(
      /reference is already recorded/,
    );
    expect(db.settlementDisbursement.create).not.toHaveBeenCalled();
  });

  it('pays the settlement net read under the lock, never an amount from the request', async () => {
    const { db, service } = setup();
    const out = await service.pay(CALLER, {
      ...(PAY as object),
      amountPaise: 1,
    } as never);
    expect(out).toMatchObject({
      amountPaise: 500_000,
      paidOn: '2020-02-05',
      reversedAt: null,
    });
    expect(db.settlementDisbursement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amountPaise: 500_000,
          failureReason: null,
          recordedById: 'acc-1',
          events: { create: { toStatus: 'PAID', note: null, byId: 'acc-1' } },
        }),
      }),
    );
  });

  it('records a refused payment with the bank reason', async () => {
    const { db, service } = setup();
    await service.pay(CALLER, {
      ...(PAY as object),
      outcome: 'FAILED',
      reason: 'Closed account',
    } as never);
    expect(db.settlementDisbursement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          failureReason: 'Closed account',
          events: {
            create: {
              toStatus: 'FAILED',
              note: 'Closed account',
              byId: 'acc-1',
            },
          },
        }),
      }),
    );
  });
});

describe('SettlementPaymentsService.reverse', () => {
  it('is 404 for a payment outside the scope', async () => {
    const { db, service } = setup();
    db.settlementDisbursement.findFirst.mockResolvedValue(null);
    await expect(
      service.reverse(CALLER, 'p1', { reason: 'r' } as never),
    ).rejects.toThrow(/payment was not found/);
  });

  it('reverses a paid payment with its reason and an audit event', async () => {
    const { db, service } = setup();
    db.settlementDisbursement.findFirst.mockResolvedValue({
      settlementId: 's1',
    });
    const out = await service.reverse(CALLER, 'p1', {
      reason: 'Bank returned',
    } as never);
    expect(out).toMatchObject({
      status: 'REVERSED',
      reversedAt: '2026-11-13T02:00:00.000Z',
    });
    expect(db.settlementDisbursement.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', status: 'PAID' },
      data: expect.objectContaining({
        status: 'REVERSED',
        reverseReason: 'Bank returned',
        reversedById: 'acc-1',
      }),
    });
    expect(db.settlementDisbursementEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          disbursementId: 'p1',
          toStatus: 'REVERSED',
          note: 'Bank returned',
          byId: 'acc-1',
        },
      }),
    );
  });

  it('is 409 for a payment that is not (or no longer) paid', async () => {
    const { db, service } = setup();
    db.settlementDisbursement.findFirst.mockResolvedValue({
      settlementId: 's1',
    });
    db.settlementDisbursement.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.reverse(CALLER, 'p1', { reason: 'r' } as never),
    ).rejects.toThrow(ConflictException);
    expect(db.settlementDisbursementEvent.create).not.toHaveBeenCalled();
  });
});
