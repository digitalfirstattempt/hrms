import { ConflictException, NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import {
  invoiceClientScope,
  invoiceScope,
  receiptScope,
} from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { allocateReceipt, receiptCode } from './receipt-allocation.js';
import { ReceiptsService } from './receipts.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const accounts = { agencyId: AGENCY, id: 'acc1', role: 'ACCOUNTS' as const };
const manager = { agencyId: AGENCY, id: 'mgr1', role: 'MANAGER' as const };
/** 13 Nov 2026 India. */
const NOW = new Date('2026-11-13T06:00:00Z');
const d = (day: string) => new Date(`${day}T00:00:00Z`);

function receiptRow(over: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    code: 3,
    amountPaise: 100_000,
    allocatedPaise: 40_000,
    receivedOn: d('2026-11-10'),
    method: 'BANK_TRANSFER',
    reference: 'UTR1',
    notes: null,
    createdAt: new Date('2026-11-10T09:00:00Z'),
    archivedAt: null as Date | null,
    voidReason: null as string | null,
    client: { id: 'c1', name: 'Acme' },
    recordedBy: { id: 'acc1', name: 'Deepa' },
    voidedBy: null as object | null,
    ...over,
  };
}

function invoice(over: Record<string, unknown> = {}) {
  return {
    id: 'inv1',
    number: 'FA/26-27/0001',
    clientId: 'c1',
    status: 'ISSUED',
    invoiceDate: d('2026-11-01'),
    totalPaise: 100_000,
    settledPaise: 0,
    ...over,
  };
}

function build() {
  const tx = {
    $queryRaw: vi.fn(),
    invoice: {
      count: vi.fn().mockResolvedValue(1),
      update: vi.fn().mockResolvedValue({}),
    },
    payment: { create: vi.fn().mockResolvedValue({ id: 'pay1' }) },
    receipt: {
      create: vi.fn().mockResolvedValue({ id: 'r1' }),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    client: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }) },
    receipt: {
      fields: { amountPaise: 'AMOUNT_FIELD' },
      findFirst: vi.fn().mockResolvedValue(receiptRow()),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({
        _sum: { amountPaise: null, allocatedPaise: null },
      }),
    },
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => unknown)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  };
  return {
    svc: new ReceiptsService(prisma as unknown as PrismaService),
    tx,
    prisma,
  };
}

/** First raw query is the receipt lock, second the invoice locks. */
function lockWith(
  tx: ReturnType<typeof build>['tx'],
  receipt: object | null,
  invoices: object[] = [invoice()],
) {
  tx.$queryRaw
    .mockResolvedValueOnce(receipt ? [receipt] : [])
    .mockResolvedValueOnce(invoices);
}

const query = { page: 1, pageSize: 20 };

describe('ReceiptsService.list', () => {
  it('hides voided receipts by default, under the receipt scope', async () => {
    const { svc, prisma } = build();
    await svc.list(manager, query);
    const where = (
      prisma.receipt.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }
    ).where;
    expect(where.AND).toEqual([receiptScope(manager), { archivedAt: null }]);
  });

  it('adds every filter in order', async () => {
    const { svc, prisma } = build();
    await svc.list(accounts, {
      ...query,
      includeVoided: true,
      clientId: 'c1',
      from: '2026-11-01',
      to: '2026-11-30',
      unallocated: true,
      q: 'rct-0012',
    });
    const where = (
      prisma.receipt.findMany.mock.calls[0]![0] as { where: { AND: unknown[] } }
    ).where;
    const contains = { contains: 'rct-0012', mode: 'insensitive' };
    expect(where.AND).toEqual([
      receiptScope(accounts),
      { clientId: 'c1' },
      { receivedOn: { gte: d('2026-11-01') } },
      { receivedOn: { lte: d('2026-11-30') } },
      { archivedAt: null, allocatedPaise: { lt: 'AMOUNT_FIELD' } },
      { OR: [{ reference: contains }, { client: { name: contains } }, { code: 12 }] },
    ]);
  });

  it.each([
    ['RCT-0007', 7],
    ['rct 8', 8],
    ['42', 42],
  ])('reads %s as receipt code %i', async (q, code) => {
    const { svc, prisma } = build();
    await svc.list(accounts, { ...query, q });
    const where = (
      prisma.receipt.findMany.mock.calls[0]![0] as { where: { AND: { OR?: unknown[] }[] } }
    ).where;
    expect(where.AND.at(-1)?.OR).toContainEqual({ code });
  });

  it.each(['Acme', 'RCT-', '1234567890'])('does not read %s as a code', async (q) => {
    const { svc, prisma } = build();
    await svc.list(accounts, { ...query, q });
    const where = (
      prisma.receipt.findMany.mock.calls[0]![0] as { where: { AND: { OR?: unknown[] }[] } }
    ).where;
    expect(where.AND.at(-1)?.OR).toHaveLength(2);
  });

  it('totals only receipts in force, even when voided ones are listed, and sums the unallocated rest', async () => {
    const { svc, prisma } = build();
    prisma.receipt.aggregate.mockResolvedValue({
      _sum: { amountPaise: 300_000, allocatedPaise: 120_000 },
    });
    prisma.receipt.findMany.mockResolvedValue([receiptRow()]);
    prisma.receipt.count.mockResolvedValue(1);
    const page = await svc.list(accounts, { ...query, includeVoided: true });
    const where = (
      prisma.receipt.findMany.mock.calls[0]![0] as { where: unknown }
    ).where;
    expect(prisma.receipt.aggregate).toHaveBeenCalledWith({
      where: { AND: [where, { archivedAt: null }] },
      _sum: { amountPaise: true, allocatedPaise: true },
    });
    expect(page.totalAmountPaise).toBe(300_000);
    expect(page.totalUnallocatedPaise).toBe(180_000);
    expect(page.items[0]).toMatchObject({
      unallocatedPaise: 60_000,
      receivedOn: '2026-11-10',
      voided: null,
    });
  });

  it('shows zero totals when nothing matches', async () => {
    const { svc } = build();
    const page = await svc.list(accounts, query);
    expect(page.totalAmountPaise).toBe(0);
    expect(page.totalUnallocatedPaise).toBe(0);
  });
});

describe('ReceiptsService.findOne', () => {
  it('answers 404 outside the scope', async () => {
    const { svc, prisma } = build();
    prisma.receipt.findFirst.mockResolvedValue(null);
    await expect(svc.findOne(manager, 'r1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.receipt.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: 'r1' }, receiptScope(manager)] },
      }),
    );
  });

  it('shows a voided receipt with who and why and nothing allocated or free', async () => {
    const { svc, prisma } = build();
    prisma.receipt.findFirst.mockResolvedValue(
      receiptRow({
        archivedAt: new Date('2026-11-11T05:00:00Z'),
        voidReason: 'Bounced',
        voidedBy: { id: 'owner1', name: 'Boss' },
      }),
    );
    const r = await svc.findOne(accounts, 'r1');
    expect(r.allocatedPaise).toBe(0);
    expect(r.unallocatedPaise).toBe(0);
    expect(r.voided).toEqual({
      reason: 'Bounced',
      voidedBy: { id: 'owner1', name: 'Boss' },
      voidedAt: '2026-11-11T05:00:00.000Z',
    });
  });

  it('shows an empty reason when a voided row has none stored', async () => {
    const { svc, prisma } = build();
    prisma.receipt.findFirst.mockResolvedValue(
      receiptRow({
        archivedAt: new Date('2026-11-11T05:00:00Z'),
        voidedBy: { id: 'owner1', name: 'Boss' },
      }),
    );
    expect((await svc.findOne(accounts, 'r1')).voided?.reason).toBe('');
  });

  it('treats an archived row with no voider as in force', async () => {
    const { svc, prisma } = build();
    prisma.receipt.findFirst.mockResolvedValue(
      receiptRow({ archivedAt: new Date('2026-11-11T05:00:00Z') }),
    );
    const r = await svc.findOne(accounts, 'r1');
    expect(r.voided).toBeNull();
    expect(r.allocatedPaise).toBe(40_000);
  });
});

describe('ReceiptsService.create', () => {
  const dto = {
    clientId: 'c1',
    amountPaise: 100_000,
    receivedOn: '2026-11-10',
    method: 'BANK_TRANSFER' as const,
  };

  it('refuses a date after today in India', async () => {
    const { svc, prisma } = build();
    await expect(
      svc.create(accounts, { ...dto, receivedOn: '2026-11-14' }, NOW),
    ).rejects.toThrow("can't be in the future");
    expect(prisma.client.findFirst).not.toHaveBeenCalled();
  });

  it('accepts today as the India day when UTC is still the day before', async () => {
    const { svc } = build();
    await expect(
      svc.create(
        accounts,
        { ...dto, receivedOn: '2026-11-14' },
        new Date('2026-11-13T19:00:00Z'),
      ),
    ).resolves.toBeDefined();
  });

  it('answers 404 for a client outside the invoice client scope', async () => {
    const { svc, prisma } = build();
    prisma.client.findFirst.mockResolvedValue(null);
    await expect(svc.create(manager, dto, NOW)).rejects.toThrow(
      'This client was not found.',
    );
    expect(prisma.client.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 'c1' }, invoiceClientScope(manager)] },
      select: { id: true },
    });
  });

  it('records the receipt with the caller as recorder and no allocation when none is named', async () => {
    const { svc, tx } = build();
    await svc.create(accounts, { ...dto, reference: 'UTR9', notes: 'part' }, NOW);
    expect(tx.receipt.create).toHaveBeenCalledWith({
      data: {
        clientId: 'c1',
        amountPaise: 100_000,
        receivedOn: d('2026-11-10'),
        method: 'BANK_TRANSFER',
        reference: 'UTR9',
        notes: 'part',
        recordedById: 'acc1',
      },
      select: { id: true },
    });
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('stores null reference and notes when left out', async () => {
    const { svc, tx } = build();
    await svc.create(accounts, dto, NOW);
    expect(tx.receipt.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reference: null, notes: null }),
      }),
    );
  });

  it('allocates in the same transaction, defaulting TDS to zero', async () => {
    const { svc, tx } = build();
    lockWith(tx, { code: 3, amountPaise: 100_000, allocatedPaise: 0, archivedAt: null });
    await svc.create(
      accounts,
      {
        ...dto,
        allocations: [{ invoiceId: 'inv1', amountPaise: 60_000 }],
      },
      NOW,
    );
    expect(tx.payment.create).toHaveBeenCalledWith({
      data: {
        invoiceId: 'inv1',
        receiptId: 'r1',
        amountPaise: 60_000,
        tdsPaise: 0,
        receivedOn: d('2026-11-10'),
        method: 'BANK_TRANSFER',
        reference: null,
        notes: null,
        recordedById: 'acc1',
      },
      select: { id: true },
    });
    expect(tx.receipt.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: { allocatedPaise: { increment: 60_000 } },
      select: { id: true },
    });
  });

  it('does not allocate for an empty allocations list', async () => {
    const { svc, tx } = build();
    await svc.create(accounts, { ...dto, allocations: [] }, NOW);
    expect(tx.invoice.count).not.toHaveBeenCalled();
  });
});

describe('ReceiptsService.allocate', () => {
  it('answers 404 outside the scope', async () => {
    const { svc, prisma } = build();
    prisma.receipt.findFirst.mockResolvedValue(null);
    await expect(
      svc.allocate(manager, 'r1', {
        allocations: [{ invoiceId: 'inv1', amountPaise: 1 }],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('allocates cash and TDS together against the invoice open balance', async () => {
    const { svc, tx, prisma } = build();
    prisma.receipt.findFirst
      .mockResolvedValueOnce({
        id: 'r1',
        clientId: 'c1',
        receivedOn: d('2026-11-10'),
        method: 'BANK_TRANSFER',
        reference: null,
        notes: null,
      })
      .mockResolvedValue(receiptRow());
    lockWith(tx, { code: 3, amountPaise: 100_000, allocatedPaise: 40_000, archivedAt: null });
    await svc.allocate(accounts, 'r1', {
      allocations: [{ invoiceId: 'inv1', amountPaise: 50_000, tdsPaise: 5_000 }],
    });
    expect(tx.invoice.update).toHaveBeenCalledWith({
      where: { id: 'inv1' },
      data: { settledPaise: { increment: 55_000 } },
      select: { id: true },
    });
    // only the cash leaves the receipt, TDS is not money received
    expect(tx.receipt.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: { allocatedPaise: { increment: 50_000 } },
      select: { id: true },
    });
  });
});

describe('allocateReceipt rules', () => {
  const head = {
    id: 'r1',
    clientId: 'c1',
    receivedOn: '2026-11-10',
    method: 'BANK_TRANSFER' as const,
    reference: null,
    notes: null,
  };
  const free = { code: 3, amountPaise: 100_000, allocatedPaise: 0, archivedAt: null };
  const run = (
    tx: ReturnType<typeof build>['tx'],
    items: { invoiceId: string; amountPaise: number; tdsPaise: number }[],
    receipt = head,
  ) => allocateReceipt(tx as never, accounts, receipt, items);
  const item = (amountPaise: number, tdsPaise = 0, invoiceId = 'inv1') => ({
    invoiceId,
    amountPaise,
    tdsPaise,
  });

  it('formats the receipt code with four digits', () => {
    expect(receiptCode(7)).toBe('RCT-0007');
    expect(receiptCode(12345)).toBe('RCT-12345');
  });

  it('refuses the same invoice twice with 400', async () => {
    const { tx } = build();
    await expect(run(tx, [item(1), item(1)])).rejects.toThrow(
      'Name each invoice only once.',
    );
  });

  it('answers 404 when an invoice is outside the invoice scope', async () => {
    const { tx } = build();
    tx.invoice.count.mockResolvedValue(0);
    await expect(run(tx, [item(1)])).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.invoice.count).toHaveBeenCalledWith({
      where: { AND: [{ id: { in: ['inv1'] } }, invoiceScope(accounts)] },
    });
  });

  it('answers 404 when the receipt is gone under the lock', async () => {
    const { tx } = build();
    lockWith(tx, null);
    await expect(run(tx, [item(1)])).rejects.toThrow('receipt was not found');
  });

  it('refuses a voided receipt with 409, naming its code', async () => {
    const { tx } = build();
    lockWith(tx, { ...free, archivedAt: new Date() });
    await expect(run(tx, [item(1)])).rejects.toThrow(
      "RCT-0003 is voided. It can't be allocated.",
    );
  });

  it('answers 404 when the locked invoice list lacks a named invoice', async () => {
    const { tx } = build();
    lockWith(tx, free, []);
    await expect(run(tx, [item(1)])).rejects.toBeInstanceOf(NotFoundException);
  });

  it("refuses another client's invoice with 400", async () => {
    const { tx } = build();
    lockWith(tx, free, [invoice({ clientId: 'c2' })]);
    await expect(run(tx, [item(1)])).rejects.toThrow(
      'FA/26-27/0001 belongs to a different client than this receipt.',
    );
  });

  it('refuses a void invoice with 409', async () => {
    const { tx } = build();
    lockWith(tx, free, [invoice({ status: 'VOID' })]);
    await expect(run(tx, [item(1)])).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses a receipt dated before the invoice, naming the invoice day', async () => {
    const { tx } = build();
    lockWith(tx, free, [invoice({ invoiceDate: d('2026-11-11') })]);
    await expect(run(tx, [item(1)])).rejects.toThrow(
      "before the invoice date (11 Nov 2026)",
    );
  });

  it('accepts a receipt dated on the invoice day', async () => {
    const { tx } = build();
    lockWith(tx, free, [invoice({ invoiceDate: d('2026-11-10') })]);
    await expect(run(tx, [item(1)])).resolves.toEqual(['pay1']);
  });

  it('refuses an invoice already paid in full', async () => {
    const { tx } = build();
    lockWith(tx, free, [invoice({ settledPaise: 100_000 })]);
    await expect(run(tx, [item(1)])).rejects.toThrow('already paid in full');
  });

  it('refuses cash plus TDS above what is due and names the amount due', async () => {
    const { tx } = build();
    lockWith(tx, free, [invoice({ settledPaise: 90_000 })]);
    await expect(run(tx, [item(8_000, 2_001)])).rejects.toThrow(
      /more than the ₹100 still due/,
    );
  });

  it('allows cash plus TDS equal to what is due', async () => {
    const { tx } = build();
    lockWith(tx, free, [invoice({ settledPaise: 90_000 })]);
    await expect(run(tx, [item(8_000, 2_000)])).resolves.toBeDefined();
  });

  it('refuses cash above the receipt unallocated balance, but TDS does not count against it', async () => {
    const { tx } = build();
    lockWith(tx, { ...free, allocatedPaise: 95_000 }, [invoice()]);
    await expect(run(tx, [item(5_001)])).rejects.toThrow(
      /more than the ₹50 still unallocated on RCT-0003/,
    );
    const again = build();
    lockWith(again.tx, { ...free, allocatedPaise: 95_000 }, [invoice()]);
    await expect(run(again.tx, [item(5_000, 10_000)])).resolves.toBeDefined();
  });

  it('writes one payment per item and raises each invoice, then the receipt by the cash only', async () => {
    const { tx } = build();
    tx.payment.create
      .mockResolvedValueOnce({ id: 'p1' })
      .mockResolvedValueOnce({ id: 'p2' });
    tx.invoice.count.mockResolvedValue(2);
    lockWith(tx, free, [
      invoice({ id: 'inv1' }),
      invoice({ id: 'inv2', number: 'FA/26-27/0002' }),
    ]);
    const ids = await run(tx, [
      item(30_000, 1_000, 'inv1'),
      item(20_000, 0, 'inv2'),
    ]);
    expect(ids).toEqual(['p1', 'p2']);
    expect(tx.invoice.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'inv1' },
      data: { settledPaise: { increment: 31_000 } },
      select: { id: true },
    });
    expect(tx.receipt.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: { allocatedPaise: { increment: 50_000 } },
      select: { id: true },
    });
  });
});

describe('ReceiptsService.void', () => {
  const lock = (tx: ReturnType<typeof build>['tx'], row: object | null) =>
    tx.$queryRaw.mockResolvedValueOnce(row ? [row] : []);

  it('answers 404 outside the scope before taking the lock', async () => {
    const { svc, prisma, tx } = build();
    prisma.receipt.findFirst.mockResolvedValueOnce(null);
    await expect(svc.void(manager, 'r1', 'x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('answers 404 when the row is gone under the lock', async () => {
    const { svc, prisma, tx } = build();
    prisma.receipt.findFirst.mockResolvedValueOnce({ id: 'r1' });
    lock(tx, null);
    await expect(svc.void(accounts, 'r1', 'x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses a receipt that is already voided', async () => {
    const { svc, prisma, tx } = build();
    prisma.receipt.findFirst.mockResolvedValueOnce({ id: 'r1' });
    lock(tx, { code: 3, amountPaise: 1, allocatedPaise: 0, archivedAt: new Date() });
    await expect(svc.void(accounts, 'r1', 'x')).rejects.toThrow(
      'RCT-0003 is already voided.',
    );
  });

  it('refuses a receipt that is still allocated and says to reverse the payments first', async () => {
    const { svc, prisma, tx } = build();
    prisma.receipt.findFirst.mockResolvedValueOnce({ id: 'r1' });
    lock(tx, { code: 3, amountPaise: 100, allocatedPaise: 1, archivedAt: null });
    await expect(svc.void(accounts, 'r1', 'x')).rejects.toThrow(
      'Reverse those payments first.',
    );
    expect(tx.receipt.update).not.toHaveBeenCalled();
  });

  it('voids an unallocated receipt with who, when and why', async () => {
    const { svc, prisma, tx } = build();
    prisma.receipt.findFirst.mockResolvedValueOnce({ id: 'r1' });
    lock(tx, { code: 3, amountPaise: 100, allocatedPaise: 0, archivedAt: null });
    await svc.void(accounts, 'r1', 'Cheque bounced');
    expect(tx.receipt.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: {
        archivedAt: expect.any(Date),
        voidReason: 'Cheque bounced',
        voidedById: 'acc1',
      },
      select: { id: true },
    });
  });
});
