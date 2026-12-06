import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoiceScope } from '../common/data-scope.js';
import { sentenceDay, toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  allocateReceipt,
  lockReceipt,
  receiptCode,
  type AllocationInput,
  type ReceiptHead,
} from './receipt-allocation.js';
import { formatRupees } from './rupees.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const caller = {
  id: ME,
  role: 'ACCOUNTS' as const,
  agencyId: '00000000-0000-4000-8000-000000000001',
};
const head: ReceiptHead = {
  id: 'rct-1',
  clientId: CLIENT,
  receivedOn: '2026-04-10',
  method: 'BANK_TRANSFER',
  reference: 'UTR9',
  notes: 'Q1',
};
const item = (
  invoiceId: string,
  amountPaise: number,
  tdsPaise = 0,
): AllocationInput => ({ invoiceId, amountPaise, tdsPaise });

describe('receiptCode', () => {
  it.each([
    [0, 'RCT-0000'],
    [1, 'RCT-0001'],
    [9999, 'RCT-9999'],
    [10000, 'RCT-10000'],
    [12345, 'RCT-12345'],
  ])('writes %i as %s', (code, text) => {
    expect(receiptCode(code)).toBe(text);
  });
});

describe('allocation of a receipt', () => {
  const lockedReceipt = (extra: Record<string, unknown> = {}) => ({
    code: 1,
    amountPaise: 100000,
    allocatedPaise: 0,
    archivedAt: null,
    ...extra,
  });
  const lockedInvoice = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    number: `INV-${id}`,
    clientId: CLIENT,
    status: 'ISSUED',
    invoiceDate: toDbDate('2026-04-01'),
    totalPaise: 100000,
    settledPaise: 0,
    ...extra,
  });

  let tx: {
    $queryRaw: ReturnType<typeof vi.fn>;
    invoice: {
      count: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    payment: { create: ReturnType<typeof vi.fn> };
    receipt: { update: ReturnType<typeof vi.fn> };
  };
  const run = (items: AllocationInput[], receipt: ReceiptHead = head) =>
    allocateReceipt(
      tx as unknown as Prisma.TransactionClient,
      caller,
      receipt,
      items,
    );

  /** First `$queryRaw` is the receipt lock, the second the invoice lock. */
  const rows = (receipt: unknown[], invoices: unknown[] = []) => {
    tx.$queryRaw
      .mockReset()
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce(invoices);
  };

  beforeEach(() => {
    let n = 0;
    tx = {
      $queryRaw: vi.fn(),
      invoice: {
        count: vi.fn(
          async (args: { where: { AND: { id: { in: string[] } }[] } }) =>
            args.where.AND[0].id.in.length,
        ),
        update: vi.fn().mockResolvedValue({ id: 'x' }),
      },
      payment: { create: vi.fn(async () => ({ id: `pay-${++n}` })) },
      receipt: { update: vi.fn().mockResolvedValue({ id: 'rct-1' }) },
    };
    rows([lockedReceipt()], [lockedInvoice('A'), lockedInvoice('B')]);
  });

  it('refuses an invoice named twice before any read', async () => {
    await expect(run([item('A', 1), item('A', 2)])).rejects.toThrow(
      new BadRequestException('Name each invoice only once.'),
    );
    expect(tx.invoice.count).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('refuses an invoice the caller cannot see (404) and takes no lock', async () => {
    tx.invoice.count.mockResolvedValue(1);
    await expect(run([item('A', 1), item('B', 1)])).rejects.toThrow(
      new NotFoundException('This invoice was not found.'),
    );
    expect(tx.invoice.count).toHaveBeenCalledWith({
      where: { AND: [{ id: { in: ['A', 'B'] } }, invoiceScope(caller)] },
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('refuses a missing receipt (404)', async () => {
    rows([]);
    await expect(run([item('A', 1)])).rejects.toThrow(
      new NotFoundException('This receipt was not found.'),
    );
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('refuses a voided receipt (409) naming its code', async () => {
    rows([lockedReceipt({ code: 3, archivedAt: new Date() })]);
    await expect(run([item('A', 1)])).rejects.toThrow(
      new ConflictException("RCT-0003 is voided. It can't be allocated."),
    );
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('refuses an invoice of another client (400)', async () => {
    rows([lockedReceipt()], [lockedInvoice('A', { clientId: 'other' })]);
    await expect(run([item('A', 1)])).rejects.toThrow(
      new BadRequestException(
        'INV-A belongs to a different client than this receipt.',
      ),
    );
  });

  it('refuses a void invoice (409)', async () => {
    rows([lockedReceipt()], [lockedInvoice('A', { status: 'VOID' })]);
    await expect(run([item('A', 1)])).rejects.toThrow(
      new ConflictException(
        "INV-A is void. A payment can't be recorded against it.",
      ),
    );
  });

  it('refuses a locked invoice that is not in the lock result (404)', async () => {
    rows([lockedReceipt()], []);
    await expect(run([item('A', 1)])).rejects.toThrow(
      new NotFoundException('This invoice was not found.'),
    );
  });

  it('refuses a receipt dated before the invoice, naming the invoice day', async () => {
    rows(
      [lockedReceipt()],
      [lockedInvoice('A', { invoiceDate: toDbDate('2026-04-11') })],
    );
    await expect(run([item('A', 1)])).rejects.toThrow(
      new BadRequestException(
        `The date received can't be before the invoice date (${sentenceDay('2026-04-11')}).`,
      ),
    );
  });

  it('allows a receipt dated the same day as the invoice', async () => {
    rows(
      [lockedReceipt()],
      [lockedInvoice('A', { invoiceDate: toDbDate('2026-04-10') })],
    );
    await expect(run([item('A', 1)])).resolves.toHaveLength(1);
  });

  it('refuses an invoice already paid in full (400)', async () => {
    rows([lockedReceipt()], [lockedInvoice('A', { settledPaise: 100000 })]);
    await expect(run([item('A', 0, 0)])).rejects.toThrow(
      new BadRequestException('INV-A is already paid in full.'),
    );
  });

  it('allows cash plus TDS exactly equal to what is still due', async () => {
    rows([lockedReceipt()], [lockedInvoice('A', { settledPaise: 40000 })]);
    await expect(run([item('A', 55000, 5000)])).resolves.toHaveLength(1);
  });

  it('refuses one paisa over what is still due, with the due amount in rupees', async () => {
    rows([lockedReceipt()], [lockedInvoice('A', { settledPaise: 40000 })]);
    await expect(run([item('A', 55001, 5000)])).rejects.toThrow(
      new BadRequestException(
        `This is more than the ${formatRupees(60000)} still due on INV-A. The payment and TDS together can be at most that.`,
      ),
    );
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('does not count TDS against the receipt balance', async () => {
    rows(
      [lockedReceipt({ amountPaise: 100000, allocatedPaise: 70000 })],
      [lockedInvoice('A')],
    );
    await expect(run([item('A', 30000, 5000)])).resolves.toHaveLength(1);
    expect(tx.receipt.update).toHaveBeenCalledWith({
      where: { id: 'rct-1' },
      data: { allocatedPaise: { increment: 30000 } },
      select: { id: true },
    });
  });

  it('refuses cash above the receipt’s unallocated balance, naming the free amount and code', async () => {
    rows(
      [lockedReceipt({ amountPaise: 100000, allocatedPaise: 70000 })],
      [lockedInvoice('A')],
    );
    await expect(run([item('A', 30001)])).rejects.toThrow(
      new BadRequestException(
        `This is more than the ${formatRupees(30000)} still unallocated on RCT-0001.`,
      ),
    );
    expect(tx.payment.create).not.toHaveBeenCalled();
    expect(tx.receipt.update).not.toHaveBeenCalled();
  });

  it('sums cash across items before the receipt check', async () => {
    rows(
      [lockedReceipt({ amountPaise: 30000, allocatedPaise: 0 })],
      [lockedInvoice('A'), lockedInvoice('B')],
    );
    await expect(run([item('A', 20000), item('B', 15000)])).rejects.toThrow(
      new BadRequestException(
        `This is more than the ${formatRupees(30000)} still unallocated on RCT-0001.`,
      ),
    );
    rows(
      [lockedReceipt({ amountPaise: 30000, allocatedPaise: 0 })],
      [lockedInvoice('A'), lockedInvoice('B')],
    );
    await expect(run([item('A', 15000), item('B', 15000)])).resolves.toEqual([
      'pay-1',
      'pay-2',
    ]);
  });

  it('writes one payment per item with the receipt fields and the recorder, returning the ids in order', async () => {
    const ids = await run([item('A', 50000, 5000), item('B', 1000)]);
    expect(ids).toEqual(['pay-1', 'pay-2']);
    expect(tx.payment.create).toHaveBeenNthCalledWith(1, {
      data: {
        invoiceId: 'A',
        receiptId: 'rct-1',
        amountPaise: 50000,
        tdsPaise: 5000,
        receivedOn: toDbDate('2026-04-10'),
        method: 'BANK_TRANSFER',
        reference: 'UTR9',
        notes: 'Q1',
        recordedById: ME,
      },
      select: { id: true },
    });
    expect(tx.payment.create.mock.calls[1][0].data).toMatchObject({
      invoiceId: 'B',
      amountPaise: 1000,
      tdsPaise: 0,
    });
  });

  it('settles each invoice by cash plus TDS and the receipt by cash only, once', async () => {
    await run([item('A', 50000, 5000), item('B', 1000)]);
    expect(tx.invoice.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'A' },
      data: { settledPaise: { increment: 55000 } },
      select: { id: true },
    });
    expect(tx.invoice.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'B' },
      data: { settledPaise: { increment: 1000 } },
      select: { id: true },
    });
    expect(tx.receipt.update).toHaveBeenCalledTimes(1);
    expect(tx.receipt.update).toHaveBeenCalledWith({
      where: { id: 'rct-1' },
      data: { allocatedPaise: { increment: 51000 } },
      select: { id: true },
    });
  });

  it('allows zero cash with TDS only: invoice settled, receipt untouched in effect', async () => {
    rows([lockedReceipt()], [lockedInvoice('A', { totalPaise: 1000 })]);
    await expect(run([item('A', 0, 1000)])).resolves.toHaveLength(1);
    expect(tx.invoice.update.mock.calls[0][0].data).toEqual({
      settledPaise: { increment: 1000 },
    });
    expect(tx.receipt.update.mock.calls[0][0].data).toEqual({
      allocatedPaise: { increment: 0 },
    });
  });

  it('locks the invoices through the one raw read for all ids', async () => {
    await run([item('A', 1), item('B', 1)]);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
  });
});

describe('lockReceipt', () => {
  it('returns null for an unknown id and the first row when present', async () => {
    const queryRaw = vi.fn().mockResolvedValueOnce([]);
    const tx = { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient;
    await expect(lockReceipt(tx, 'nope')).resolves.toBeNull();
    const row = {
      code: 2,
      amountPaise: 1,
      allocatedPaise: 0,
      archivedAt: null,
    };
    queryRaw.mockResolvedValueOnce([row, { ...row, code: 9 }]);
    await expect(lockReceipt(tx, 'x')).resolves.toEqual(row);
  });
});
