import { NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import { invoiceScope } from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  disputeBase,
  disputesRecordedBetween,
  disputeTotals,
  invoiceBridge,
  LIVE_DISPUTE_WHERE,
  noteTotalsDatedBetween,
} from './dispute-totals.js';
import { InvoiceReconciliationService } from './invoice-reconciliation.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const accounts = { agencyId: AGENCY, id: 'acc1', role: 'ACCOUNTS' as const };
const d = (day: string) => new Date(`${day}T00:00:00Z`);

describe('dispute scope helpers', () => {
  it('a live dispute is an open one or one waiting for approval', () => {
    expect(LIVE_DISPUTE_WHERE).toEqual({
      billingDisputes: { some: { status: { in: ['OPEN', 'PENDING_APPROVAL'] } } },
    });
  });

  it('reads disputes under the invoice scope and adds the invoice and search filters only when given', () => {
    expect(disputeBase(accounts, {})).toEqual({ AND: [{ invoice: invoiceScope(accounts) }] });
    const contains = { contains: 'late', mode: 'insensitive' };
    expect(disputeBase(accounts, { invoiceId: 'inv1', q: 'late' })).toEqual({
      AND: [
        { invoice: invoiceScope(accounts) },
        { invoiceId: 'inv1' },
        { OR: [{ description: contains }, { invoice: { OR: [{ clientName: contains }, { number: contains }] } }] },
      ],
    });
  });

  it('counts a dispute under the India days it was recorded in, both days included', () => {
    expect(disputesRecordedBetween('2026-10-01', '2026-10-31')).toEqual({
      createdAt: { gte: new Date('2026-09-30T18:30:00Z'), lt: new Date('2026-10-31T18:30:00Z') },
    });
  });
});

describe('disputeTotals', () => {
  const agg = (count: number | null, sum: number | null) => ({
    _count: { _all: count ?? 0 },
    _sum: { amountPaise: sum, subtotalPaise: sum },
  });

  it('adds contested, open, pending, credited, debited and upheld figures, each from its own filter', async () => {
    const db = {
      billingDispute: {
        aggregate: vi
          .fn()
          .mockResolvedValueOnce(agg(5, 900))
          .mockResolvedValueOnce(agg(2, 400))
          .mockResolvedValueOnce(agg(0, 300)),
        count: vi.fn().mockResolvedValue(1),
      },
      invoiceNote: {
        aggregate: vi.fn().mockResolvedValueOnce(agg(0, 250)).mockResolvedValueOnce(agg(0, 40)),
      },
    };
    const base = { AND: [] };
    const out = await disputeTotals(db as unknown as Prisma.TransactionClient, base);
    expect(out).toEqual({
      count: 5,
      contestedPaise: 900,
      openCount: 2,
      openPaise: 400,
      pendingApprovalCount: 1,
      creditedPaise: 250,
      debitedPaise: 40,
      upheldPaise: 300,
    });
    const counted = { AND: [base, { status: { not: 'WITHDRAWN' } }] };
    expect(db.billingDispute.aggregate.mock.calls[0]![0]).toMatchObject({ where: counted });
    expect(db.billingDispute.aggregate.mock.calls[1]![0]).toMatchObject({
      where: { AND: [base, { status: { in: ['OPEN', 'PENDING_APPROVAL'] }, invoice: { status: 'ISSUED' } }] },
    });
    expect(db.billingDispute.count).toHaveBeenCalledWith({
      where: { AND: [base, { status: 'PENDING_APPROVAL', invoice: { status: 'ISSUED' } }] },
    });
    expect(db.invoiceNote.aggregate.mock.calls[0]![0]).toMatchObject({
      where: { kind: 'CREDIT', dispute: { is: counted } },
    });
    expect(db.billingDispute.aggregate.mock.calls[2]![0]).toMatchObject({
      where: { AND: [base, { status: 'UPHELD' }] },
    });
  });

  it('shows zeros when there are no disputes and no sums', async () => {
    const empty = agg(0, null);
    const db = {
      billingDispute: { aggregate: vi.fn().mockResolvedValue(empty), count: vi.fn().mockResolvedValue(0) },
      invoiceNote: { aggregate: vi.fn().mockResolvedValue(empty) },
    };
    const out = await disputeTotals(db as unknown as Prisma.TransactionClient, {});
    expect(Object.values(out).every((v) => v === 0)).toBe(true);
  });
});

describe('noteTotalsDatedBetween', () => {
  it('sums credit and debit notes dated in the window, never of a withdrawn dispute', async () => {
    const db = {
      invoiceNote: {
        aggregate: vi
          .fn()
          .mockResolvedValueOnce({ _sum: { subtotalPaise: 700 } })
          .mockResolvedValueOnce({ _sum: { subtotalPaise: null } }),
      },
    };
    const out = await noteTotalsDatedBetween(db as unknown as Prisma.TransactionClient, {}, '2026-10-01', '2026-10-31');
    expect(out).toEqual({ creditedPaise: 700, debitedPaise: 0 });
    expect(db.invoiceNote.aggregate).toHaveBeenCalledWith({
      where: {
        kind: 'CREDIT',
        noteDate: { gte: d('2026-10-01'), lte: d('2026-10-31') },
        dispute: { is: { AND: [{}, { status: { not: 'WITHDRAWN' } }] } },
      },
      _sum: { subtotalPaise: true },
    });
  });
});

describe('invoiceBridge', () => {
  it('splits what was settled into credit notes and payments, and what is owed', () => {
    expect(invoiceBridge({ status: 'ISSUED', totalPaise: 118_000, settledPaise: 30_000 }, 10_000)).toEqual({
      billedPaise: 118_000,
      creditedPaise: 10_000,
      paidPaise: 20_000,
      voidedPaise: 0,
      owedPaise: 88_000,
    });
  });

  it('shows a void invoice as nothing owed, the unsettled rest as voided', () => {
    expect(invoiceBridge({ status: 'VOID', totalPaise: 100, settledPaise: 0 }, 0)).toEqual({
      billedPaise: 100,
      creditedPaise: 0,
      paidPaise: 0,
      voidedPaise: 100,
      owedPaise: 0,
    });
  });
});

describe('InvoiceReconciliationService', () => {
  function build(invoice: object | null = { id: 'inv1', number: 'FA/26-27/0001', status: 'ISSUED', totalPaise: 118_000, settledPaise: 18_000 }) {
    const tx = {
      invoice: { findFirst: vi.fn().mockResolvedValue(invoice) },
      invoiceNote: {
        aggregate: vi.fn().mockResolvedValue({ _sum: { totalPaise: null, subtotalPaise: null } }),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      billingDispute: {
        aggregate: vi.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: { amountPaise: null } }),
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const prisma = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
    return { svc: new InvoiceReconciliationService(prisma as unknown as PrismaService), tx };
  }

  it('answers 404 for an invoice outside the invoice scope', async () => {
    const { svc, tx } = build(null);
    await expect(svc.get(accounts, 'inv1')).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.invoice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { AND: [{ id: 'inv1' }, invoiceScope(accounts)] } }),
    );
    expect(tx.billingDispute.findMany).not.toHaveBeenCalled();
  });

  it('shows an invoice with nothing disputed: the owed bridge and zero dispute figures', async () => {
    const { svc } = build();
    const out = await svc.get(accounts, 'inv1');
    expect(out).toMatchObject({
      invoiceId: 'inv1',
      number: 'FA/26-27/0001',
      billedPaise: 118_000,
      creditedPaise: 0,
      paidPaise: 18_000,
      owedPaise: 100_000,
      debitNotesPaise: 0,
      debitOwedPaise: 0,
      disputeCount: 0,
      disputes: [],
      notes: [],
    });
  });

  it('lists at most 50 disputes and notes newest first, with note numbers, ISO times and unpaid debit notes', async () => {
    const { svc, tx } = build();
    tx.billingDispute.findMany.mockResolvedValue([
      { id: 'd1', kind: 'CREDIT', reason: 'X', amountPaise: 500, description: 'late', status: 'RESOLVED', createdAt: new Date('2026-10-01T05:00:00Z'), note: { number: 'CN/26-27/0001' } },
      { id: 'd2', kind: 'DEBIT', reason: 'Y', amountPaise: 1, description: 'x', status: 'OPEN', createdAt: new Date('2026-10-02T05:00:00Z'), note: null },
    ]);
    tx.billingDispute.count.mockResolvedValue(2);
    tx.invoiceNote.findMany.mockResolvedValue([
      { id: 'n1', number: 'CN/26-27/0001', kind: 'CREDIT', reason: 'R', noteDate: d('2026-10-03'), subtotalPaise: 500, totalPaise: 590, paidAt: new Date('2026-10-04T00:00:00Z'), dispute: { id: 'd1' } },
      { id: 'n2', number: 'DN/26-27/0001', kind: 'DEBIT', reason: 'R', noteDate: d('2026-10-05'), subtotalPaise: 1, totalPaise: 1, paidAt: null, dispute: null },
    ]);
    tx.invoiceNote.count.mockResolvedValue(2);
    tx.invoiceNote.aggregate
      .mockResolvedValueOnce({ _sum: { subtotalPaise: null } })
      .mockResolvedValueOnce({ _sum: { subtotalPaise: null } })
      .mockResolvedValueOnce({ _sum: { totalPaise: 590 } })
      .mockResolvedValueOnce({ _sum: { totalPaise: 1 } })
      .mockResolvedValueOnce({ _sum: { totalPaise: 1 } });
    const out = await svc.get(accounts, 'inv1');
    expect(out.disputes.map((x) => [x.createdAt, x.noteNumber])).toEqual([
      ['2026-10-01T05:00:00.000Z', 'CN/26-27/0001'],
      ['2026-10-02T05:00:00.000Z', null],
    ]);
    expect(out.notes.map((n) => [n.noteDate, n.paidAt, n.disputeId])).toEqual([
      ['2026-10-03', '2026-10-04T00:00:00.000Z', 'd1'],
      ['2026-10-05', null, null],
    ]);
    expect(out).toMatchObject({ disputesTotal: 2, notesTotal: 2, creditedPaise: 590, debitNotesPaise: 1, debitOwedPaise: 1 });
    expect(tx.billingDispute.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { invoiceId: 'inv1' }, take: 50 }),
    );
    expect(tx.invoiceNote.aggregate).toHaveBeenCalledWith({
      where: { invoiceId: 'inv1', kind: 'DEBIT', paidAt: null },
      _sum: { totalPaise: true },
    });
  });
});
