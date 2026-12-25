import { NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import { invoiceScope } from '../common/data-scope.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { disputeBase, disputeTotals } from './dispute-totals.js';
import { InvoiceReconciliationService } from './invoice-reconciliation.service.js';

vi.mock('./dispute-totals.js', async (original) => ({
  ...(await original<typeof import('./dispute-totals.js')>()),
  disputeTotals: vi.fn(),
}));

const INVOICE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const as = (role: Role) => ({
  id: 'u-1',
  role,
  agencyId: '00000000-0000-4000-8000-000000000001',
});

const TOTALS = {
  count: 2,
  contestedPaise: 150_000,
  openCount: 1,
  openPaise: 90_000,
  pendingApprovalCount: 1,
  creditedPaise: 20_000,
  debitedPaise: 5_000,
  upheldPaise: 7_000,
};

function setup(
  over: {
    invoice?: Record<string, unknown> | null;
    credit?: number | null;
    creditExcess?: number | null;
    creditHeld?: number;
    debit?: number | null;
    debitUnpaid?: number | null;
  } = {},
) {
  const invoice =
    over.invoice === undefined
      ? {
          id: INVOICE,
          number: 'INV-0042',
          status: 'ISSUED',
          totalPaise: 118_000,
          settledPaise: 53_000,
        }
      : over.invoice;
  const pick = (key: 'credit' | 'debit' | 'debitUnpaid', fallback: number) => ({
    _sum: {
      totalPaise: key in over ? over[key] : fallback,
      excessPaise: key === 'credit' ? (over.creditExcess ?? null) : null,
    },
  });
  const tx = {
    invoice: { findFirst: vi.fn().mockResolvedValue(invoice) },
    billingDispute: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    invoiceNote: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn(
        (args: {
          where: { kind: string; paidAt?: null; excessMode?: string };
        }) =>
          Promise.resolve(
            args.where.excessMode === 'HELD'
              ? {
                  _sum: {
                    totalPaise: null,
                    excessPaise: over.creditHeld ?? null,
                  },
                }
              : args.where.paidAt === null
                ? pick('debitUnpaid', 0)
                : args.where.kind === 'CREDIT'
                  ? pick('credit', 23_600)
                  : pick('debit', 0),
          ),
      ),
    },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  vi.mocked(disputeTotals).mockResolvedValue(TOTALS);
  return {
    service: new InvoiceReconciliationService(
      prisma as unknown as PrismaService,
    ),
    tx,
    prisma,
  };
}

describe('InvoiceReconciliationService.get', () => {
  beforeEach(() => vi.mocked(disputeTotals).mockReset());

  it.each<Role>(['MANAGER', 'RECRUITER'])(
    'is 404 for a %s when the invoice is outside the scope, and reads nothing else',
    async (role) => {
      const { service, tx } = setup({ invoice: null });
      const caller = as(role);
      await expect(service.get(caller, INVOICE)).rejects.toThrow(
        new NotFoundException('This invoice was not found.'),
      );
      expect(tx.invoice.findFirst.mock.calls[0]?.[0].where).toEqual({
        AND: [{ id: INVOICE }, invoiceScope(caller)],
      });
      expect(tx.billingDispute.findMany).not.toHaveBeenCalled();
      expect(tx.invoiceNote.aggregate).not.toHaveBeenCalled();
      expect(disputeTotals).not.toHaveBeenCalled();
    },
  );

  it('reads everything in one read transaction, with the totals scoped to the invoice', async () => {
    const { service, tx, prisma } = setup();
    const caller = as('BOSS');
    await service.get(caller, INVOICE);
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      READ_TRANSACTION,
    );
    expect(disputeTotals).toHaveBeenCalledWith(
      tx,
      disputeBase(caller, { invoiceId: INVOICE }),
    );
  });

  it('builds the bridge with credit notes by total and null sums as zero', async () => {
    const { service } = setup({ credit: null, debit: null, debitUnpaid: null });
    const result = await service.get(as('BOSS'), INVOICE);
    expect(result).toMatchObject({
      invoiceId: INVOICE,
      number: 'INV-0042',
      status: 'ISSUED',
      billedPaise: 118_000,
      creditedPaise: 0,
      paidPaise: 53_000,
      voidedPaise: 0,
      owedPaise: 65_000,
      debitNotesPaise: 0,
      debitOwedPaise: 0,
    });
  });

  it('says how much of the credit notes is held for the client and how much was refunded (T-2508)', async () => {
    const { service, tx } = setup({
      credit: 118_001,
      creditExcess: 118_001,
      creditHeld: 100_000,
    });
    const result = await service.get(as('ACCOUNTS'), INVOICE);
    expect(result).toMatchObject({
      creditedPaise: 0,
      creditHeldPaise: 100_000,
      creditRefundedPaise: 18_001,
    });
    expect(tx.invoiceNote.aggregate).toHaveBeenCalledWith({
      where: { invoiceId: INVOICE, kind: 'CREDIT', excessMode: 'HELD' },
      _sum: { excessPaise: true },
    });
  });

  it('holds and refunds nothing when every credit note fits', async () => {
    const { service } = setup();
    expect(await service.get(as('BOSS'), INVOICE)).toMatchObject({
      creditHeldPaise: 0,
      creditRefundedPaise: 0,
    });
  });

  it('leaves the held or refunded part of a credit note out of what it settled (T-2507)', async () => {
    const { service } = setup({
      invoice: {
        id: INVOICE,
        number: 'INV-0042',
        status: 'ISSUED',
        totalPaise: 118_000,
        settledPaise: 118_000,
      },
      credit: 11_800,
      creditExcess: 10_000,
    });
    expect(await service.get(as('BOSS'), INVOICE)).toMatchObject({
      creditedPaise: 1_800,
      paidPaise: 116_200,
      owedPaise: 0,
    });
  });

  it('sums unpaid debit notes separately from all debit notes', async () => {
    const { service, tx } = setup({ debit: 11_800, debitUnpaid: 5_900 });
    const result = await service.get(as('BOSS'), INVOICE);
    expect(tx.invoiceNote.aggregate).toHaveBeenCalledWith({
      where: {
        invoiceId: INVOICE,
        kind: 'DEBIT',
        paidAt: null,
        carriedLines: { none: { archivedAt: null } },
      },
      _sum: { totalPaise: true },
    });
    expect(tx.invoiceNote.aggregate).toHaveBeenCalledWith({
      where: { invoiceId: INVOICE, kind: 'DEBIT' },
      _sum: { totalPaise: true, excessPaise: true },
    });
    expect(result.debitNotesPaise).toBe(11_800);
    expect(result.debitOwedPaise).toBe(5_900);
  });

  it('shows a void invoice as owing nothing, with what it stopped asking for', async () => {
    const { service } = setup({
      invoice: {
        id: INVOICE,
        number: 'INV-0042',
        status: 'VOID',
        totalPaise: 50_000,
        settledPaise: 10_000,
      },
      credit: 0,
    });
    const r = await service.get(as('BOSS'), INVOICE);
    expect(r.status).toBe('VOID');
    expect(r.owedPaise).toBe(0);
    expect(r.voidedPaise).toBe(40_000);
    expect(r.billedPaise - r.creditedPaise - r.paidPaise - r.voidedPaise).toBe(
      0,
    );
  });

  it('passes the dispute totals through under their response names', async () => {
    const { service } = setup();
    const r = await service.get(as('BOSS'), INVOICE);
    expect(r).toMatchObject({
      disputeCount: 2,
      contestedPaise: 150_000,
      openCount: 1,
      openPaise: 90_000,
      pendingApprovalCount: 1,
      disputeCreditedPaise: 20_000,
      disputeDebitedPaise: 5_000,
      upheldPaise: 7_000,
    });
  });

  it('lists disputes and notes newest first, capped at 50, with the full counts', async () => {
    const { service, tx } = setup();
    tx.billingDispute.findMany.mockResolvedValue(
      Array.from({ length: 50 }, (_, i) => ({
        id: `d${i}`,
        kind: 'DISPUTE',
        reason: 'RATE',
        amountPaise: 1,
        description: 'x',
        status: 'OPEN',
        createdAt: new Date('2026-10-10T04:00:00.000Z'),
        note: null,
      })),
    );
    tx.billingDispute.count.mockResolvedValue(73);
    tx.invoiceNote.findMany.mockResolvedValue(
      Array.from({ length: 50 }, (_, i) => ({
        id: `n${i}`,
        number: `CN-${i}`,
        kind: 'CREDIT',
        reason: 'CORRECTION',
        noteDate: new Date('2026-04-30T00:00:00.000Z'),
        subtotalPaise: 1,
        totalPaise: 1,
        paidAt: null,
        dispute: null,
        carriedLines: [],
      })),
    );
    tx.invoiceNote.count.mockResolvedValue(51);
    const r = await service.get(as('BOSS'), INVOICE);
    expect(tx.billingDispute.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { invoiceId: INVOICE },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 50,
      }),
    );
    expect(tx.invoiceNote.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { invoiceId: INVOICE },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 50,
      }),
    );
    expect(r.disputes).toHaveLength(50);
    expect(r.disputesTotal).toBe(73);
    expect(r.notes).toHaveLength(50);
    expect(r.notesTotal).toBe(51);
  });

  it('keeps the figure count apart from the listed total (withdrawn disputes are listed, not counted)', async () => {
    const { service, tx } = setup();
    vi.mocked(disputeTotals).mockResolvedValue({ ...TOTALS, count: 2 });
    tx.billingDispute.count.mockResolvedValue(3);
    const r = await service.get(as('BOSS'), INVOICE);
    expect(r.disputeCount).toBe(2);
    expect(r.disputesTotal).toBe(3);
  });

  it('maps disputes with the note number and an ISO date, and notes with a day, paidAt and the dispute id', async () => {
    const { service, tx } = setup();
    tx.billingDispute.findMany.mockResolvedValue([
      {
        id: 'd1',
        kind: 'DISPUTE',
        reason: 'RATE',
        amountPaise: 100,
        description: 'x',
        status: 'RESOLVED',
        createdAt: new Date('2026-10-10T04:00:00.000Z'),
        note: { number: 'DN-0003' },
      },
      {
        id: 'd2',
        kind: 'DISPUTE',
        reason: 'RATE',
        amountPaise: 100,
        description: 'x',
        status: 'OPEN',
        createdAt: new Date('2026-10-11T04:00:00.000Z'),
        note: null,
      },
    ]);
    tx.invoiceNote.findMany.mockResolvedValue([
      {
        id: 'n1',
        number: 'DN-0003',
        kind: 'DEBIT',
        reason: 'CORRECTION',
        noteDate: new Date('2026-04-30T00:00:00.000Z'),
        subtotalPaise: 10,
        totalPaise: 12,
        paidAt: new Date('2026-05-02T06:00:00.000Z'),
        dispute: { id: 'd1' },
        carriedLines: [],
      },
      {
        id: 'n2',
        number: 'CN-0001',
        kind: 'CREDIT',
        reason: 'CORRECTION',
        noteDate: new Date('2026-05-01T00:00:00.000Z'),
        subtotalPaise: 10,
        totalPaise: 12,
        paidAt: null,
        dispute: null,
        invoiceLine: { candidateName: 'Deepa' },
        carriedLines: [{ invoice: { number: 'SI/26-27/0011' } }],
      },
    ]);
    const r = await service.get(as('BOSS'), INVOICE);
    expect(r.disputes[0]).toMatchObject({
      id: 'd1',
      noteNumber: 'DN-0003',
      createdAt: '2026-10-10T04:00:00.000Z',
    });
    expect(r.disputes[0]).not.toHaveProperty('note');
    expect(r.disputes[1]?.noteNumber).toBeNull();
    expect(r.notes[0]).toMatchObject({
      noteDate: '2026-04-30',
      paidAt: '2026-05-02T06:00:00.000Z',
      disputeId: 'd1',
    });
    expect(r.notes[0]?.carriedOnNumber).toBeNull();
    expect(r.notes[1]?.carriedOnNumber).toBe('SI/26-27/0011');
    expect(r.notes.map((n) => n.candidateName)).toEqual([null, 'Deepa']);
    expect(r.notes[0]).not.toHaveProperty('dispute');
    expect(r.notes[1]).toMatchObject({
      noteDate: '2026-05-01',
      paidAt: null,
      disputeId: null,
    });
  });
});
