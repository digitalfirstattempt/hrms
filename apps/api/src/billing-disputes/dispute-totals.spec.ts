import type { Prisma } from '../generated/prisma/client.js';
import { invoiceScope } from '../common/data-scope.js';
import {
  LIVE_DISPUTE_WHERE,
  disputeBase,
  disputeTotals,
  disputesRecordedBetween,
  invoiceBridge,
  noteTotalsDatedBetween,
} from './dispute-totals.js';

const adds = (b: ReturnType<typeof invoiceBridge>) =>
  b.billedPaise - b.creditedPaise - b.paidPaise - b.voidedPaise;

describe('invoiceBridge (T-1171, D-590)', () => {
  it('splits what settled into credit notes and the rest, and adds up to what is owed', () => {
    const b = invoiceBridge(
      { status: 'ISSUED', totalPaise: 118_000, settledPaise: 53_000 },
      23_600,
    );
    expect(b).toEqual({
      billedPaise: 118_000,
      creditedPaise: 23_600,
      paidPaise: 29_400,
      voidedPaise: 0,
      owedPaise: 65_000,
    });
    expect(adds(b)).toBe(b.owedPaise);
  });

  it('owes everything when nothing settled', () => {
    const b = invoiceBridge(
      { status: 'ISSUED', totalPaise: 50_000, settledPaise: 0 },
      0,
    );
    expect(b.owedPaise).toBe(50_000);
    expect(adds(b)).toBe(50_000);
  });

  it('owes nothing once settled in full', () => {
    const b = invoiceBridge(
      { status: 'ISSUED', totalPaise: 50_000, settledPaise: 50_000 },
      50_000,
    );
    expect(b.owedPaise).toBe(0);
    expect(adds(b)).toBe(0);
  });

  it('shows what a void invoice stopped asking for, so it still adds up to 0', () => {
    const b = invoiceBridge(
      { status: 'VOID', totalPaise: 50_000, settledPaise: 10_000 },
      0,
    );
    expect(b.voidedPaise).toBe(40_000);
    expect(b.owedPaise).toBe(0);
    expect(adds(b)).toBe(0);
  });
});

const caller = {
  id: 'u-1',
  role: 'RECRUITER' as const,
  agencyId: '00000000-0000-4000-8000-000000000001',
};

describe('invoiceBridge edge cases', () => {
  it('shows nothing voided when a void invoice was settled in full', () => {
    const b = invoiceBridge(
      { status: 'VOID', totalPaise: 50_000, settledPaise: 50_000 },
      0,
    );
    expect(b.voidedPaise).toBe(0);
    expect(b.owedPaise).toBe(0);
  });

  it('does not clamp: credit notes larger than what settled give a negative paid and still add up', () => {
    const b = invoiceBridge(
      { status: 'ISSUED', totalPaise: 100_000, settledPaise: 20_000 },
      30_000,
    );
    expect(b.paidPaise).toBe(-10_000);
    expect(b.owedPaise).toBe(80_000);
    expect(adds(b)).toBe(b.owedPaise);
  });
});

describe('LIVE_DISPUTE_WHERE', () => {
  it('matches the OPEN and PENDING_APPROVAL statuses only', () => {
    expect(LIVE_DISPUTE_WHERE).toEqual({
      billingDisputes: {
        some: { status: { in: ['OPEN', 'PENDING_APPROVAL'] } },
      },
    });
  });
});

describe('disputeBase', () => {
  it('is only the invoice scope with no filter, and ignores an empty search', () => {
    const only = { AND: [{ invoice: invoiceScope(caller) }] };
    expect(disputeBase(caller, {})).toEqual(only);
    expect(disputeBase(caller, { q: '' })).toEqual(only);
    expect(disputeBase(caller, { q: undefined })).toEqual(only);
  });

  it('narrows to an invoice when given', () => {
    expect(disputeBase(caller, { invoiceId: 'inv-1' })).toEqual({
      AND: [{ invoice: invoiceScope(caller) }, { invoiceId: 'inv-1' }],
    });
  });

  it('searches description, client name and invoice number, ignoring case', () => {
    const contains = { contains: 'acme', mode: 'insensitive' };
    expect(disputeBase(caller, { q: 'acme' })).toEqual({
      AND: [
        { invoice: invoiceScope(caller) },
        {
          OR: [
            { description: contains },
            {
              invoice: {
                OR: [{ clientName: contains }, { number: contains }],
              },
            },
          ],
        },
      ],
    });
  });

  it('keeps the scope first when the filters are combined', () => {
    const base = disputeBase(caller, { invoiceId: 'inv-1', q: 'x' });
    expect(base.AND).toHaveLength(3);
    expect((base.AND as unknown[])[0]).toEqual({
      invoice: invoiceScope(caller),
    });
  });
});

describe('disputeTotals', () => {
  const base: Prisma.BillingDisputeWhereInput = { AND: [{ invoiceId: 'i' }] };
  const counted = { AND: [base, { status: { not: 'WITHDRAWN' } }] };

  function db(over: { sums?: Record<string, number | null> } = {}) {
    const sum = over.sums ?? {};
    const aggregate = vi
      .fn()
      .mockResolvedValueOnce({
        _count: { _all: 3 },
        _sum: { amountPaise: 'contested' in sum ? sum.contested : 150_000 },
      })
      .mockResolvedValueOnce({
        _count: { _all: 2 },
        _sum: { amountPaise: 'open' in sum ? sum.open : 80_000 },
      })
      .mockResolvedValueOnce({
        _sum: { amountPaise: 'upheld' in sum ? sum.upheld : 12_345 },
      });
    const noteAggregate = vi
      .fn()
      .mockResolvedValueOnce({
        _sum: { subtotalPaise: 'credit' in sum ? sum.credit : 20_000 },
      })
      .mockResolvedValueOnce({
        _sum: { subtotalPaise: 'debit' in sum ? sum.debit : null },
      });
    const count = vi.fn().mockResolvedValue(4);
    return {
      tx: {
        billingDispute: { aggregate, count },
        invoiceNote: { aggregate: noteAggregate },
      } as unknown as Prisma.TransactionClient,
      aggregate,
      noteAggregate,
      count,
    };
  }

  it('counts every dispute but the withdrawn for the contested figures', async () => {
    const { tx, aggregate } = db();
    const totals = await disputeTotals(tx, base);
    expect(aggregate.mock.calls[0]?.[0]).toEqual({
      where: counted,
      _count: { _all: true },
      _sum: { amountPaise: true },
    });
    expect(totals.count).toBe(3);
    expect(totals.contestedPaise).toBe(150_000);
  });

  it('counts open figures only on ISSUED invoices and only live statuses', async () => {
    const { tx, aggregate } = db();
    const totals = await disputeTotals(tx, base);
    expect(aggregate.mock.calls[1]?.[0].where).toEqual({
      AND: [
        base,
        {
          status: { in: ['OPEN', 'PENDING_APPROVAL'] },
          invoice: { status: 'ISSUED' },
        },
      ],
    });
    expect(totals.openCount).toBe(2);
    expect(totals.openPaise).toBe(80_000);
  });

  it('counts pending approvals on ISSUED invoices only', async () => {
    const { tx, count } = db();
    const totals = await disputeTotals(tx, base);
    expect(count).toHaveBeenCalledWith({
      where: {
        AND: [
          base,
          { status: 'PENDING_APPROVAL', invoice: { status: 'ISSUED' } },
        ],
      },
    });
    expect(totals.pendingApprovalCount).toBe(4);
  });

  it('sums the taxable subtotal (not the gross total) of the notes of counted disputes', async () => {
    const { tx, noteAggregate } = db();
    const totals = await disputeTotals(tx, base);
    expect(noteAggregate.mock.calls[0]?.[0]).toEqual({
      where: { kind: 'CREDIT', dispute: { is: counted } },
      _sum: { subtotalPaise: true },
    });
    expect(noteAggregate.mock.calls[1]?.[0]).toEqual({
      where: { kind: 'DEBIT', dispute: { is: counted } },
      _sum: { subtotalPaise: true },
    });
    expect(totals.creditedPaise).toBe(20_000);
    expect(totals.debitedPaise).toBe(0);
  });

  it('sums the contested amount of UPHELD disputes only', async () => {
    const { tx, aggregate } = db();
    const totals = await disputeTotals(tx, base);
    expect(aggregate.mock.calls[2]?.[0]).toEqual({
      where: { AND: [base, { status: 'UPHELD' }] },
      _sum: { amountPaise: true },
    });
    expect(totals.upheldPaise).toBe(12_345);
  });

  it('turns every empty sum into 0', async () => {
    const { tx } = db({
      sums: {
        contested: null,
        open: null,
        upheld: null,
        credit: null,
        debit: null,
      },
    });
    expect(await disputeTotals(tx, base)).toEqual({
      count: 3,
      contestedPaise: 0,
      openCount: 2,
      openPaise: 0,
      pendingApprovalCount: 4,
      creditedPaise: 0,
      debitedPaise: 0,
      upheldPaise: 0,
    });
  });
});

describe('disputesRecordedBetween', () => {
  it('spans the India days from and to, both included', () => {
    const { createdAt } = disputesRecordedBetween(
      '2026-04-01',
      '2026-04-01',
    ) as {
      createdAt: { gte: Date; lt: Date };
    };
    expect(createdAt.gte.toISOString()).toBe('2026-03-31T18:30:00.000Z');
    expect(createdAt.lt.toISOString()).toBe('2026-04-01T18:30:00.000Z');
    const inside = (iso: string) => {
      const t = new Date(iso).getTime();
      return t >= createdAt.gte.getTime() && t < createdAt.lt.getTime();
    };
    expect(inside('2026-04-01T18:29:59.999Z')).toBe(true);
    expect(inside('2026-04-01T18:30:00.000Z')).toBe(false);
    // India midnight of 1 April belongs to April, not March.
    expect(inside('2026-03-31T18:30:00.000Z')).toBe(true);
    expect(inside('2026-03-31T18:29:59.999Z')).toBe(false);
  });

  it('ends a month range at India midnight of the next month', () => {
    const { createdAt } = disputesRecordedBetween(
      '2026-03-01',
      '2026-03-31',
    ) as {
      createdAt: { gte: Date; lt: Date };
    };
    expect(createdAt.gte.toISOString()).toBe('2026-02-28T18:30:00.000Z');
    expect(createdAt.lt.toISOString()).toBe('2026-03-31T18:30:00.000Z');
  });
});

describe('noteTotalsDatedBetween', () => {
  const base: Prisma.BillingDisputeWhereInput = { AND: [{ invoiceId: 'i' }] };
  const dispute = { AND: [base, { status: { not: 'WITHDRAWN' } }] };

  it('filters by note date, both ends included, over disputes that are not withdrawn', async () => {
    const aggregate = vi
      .fn()
      .mockResolvedValueOnce({ _sum: { subtotalPaise: 30_000 } })
      .mockResolvedValueOnce({ _sum: { subtotalPaise: 5_000 } });
    const tx = {
      invoiceNote: { aggregate },
    } as unknown as Prisma.TransactionClient;
    const result = await noteTotalsDatedBetween(
      tx,
      base,
      '2026-04-01',
      '2026-04-30',
    );
    const noteDate = {
      gte: new Date('2026-04-01T00:00:00.000Z'),
      lte: new Date('2026-04-30T00:00:00.000Z'),
    };
    expect(aggregate.mock.calls[0]?.[0]).toEqual({
      where: { kind: 'CREDIT', noteDate, dispute: { is: dispute } },
      _sum: { subtotalPaise: true },
    });
    expect(aggregate.mock.calls[1]?.[0]).toEqual({
      where: { kind: 'DEBIT', noteDate, dispute: { is: dispute } },
      _sum: { subtotalPaise: true },
    });
    expect(result).toEqual({ creditedPaise: 30_000, debitedPaise: 5_000 });
  });

  it('returns zeros when no note falls in the range', async () => {
    const aggregate = vi
      .fn()
      .mockResolvedValue({ _sum: { subtotalPaise: null } });
    const tx = {
      invoiceNote: { aggregate },
    } as unknown as Prisma.TransactionClient;
    expect(
      await noteTotalsDatedBetween(tx, base, '2026-02-28', '2026-02-28'),
    ).toEqual({ creditedPaise: 0, debitedPaise: 0 });
    const where = aggregate.mock.calls[0]?.[0].where;
    // A single-day range keeps the same day at both ends, so a note dated that day is in and 1 March is out.
    expect(where.noteDate.gte).toEqual(where.noteDate.lte);
  });
});
