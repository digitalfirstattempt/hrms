import { BILLING_DISPUTE_LIVE_STATUSES, type InvoiceStatus } from '@fa/shared';
import { invoiceScope } from '../common/data-scope.js';
import { indiaDayRange, toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * The one definition of the dispute reconciliation (T-909, D-380; T-1170, D-530). `GET /billing-disputes`, the Billing disputes
 * report and the accounting export all read it, so their numbers cannot drift. Every figure is taxable paise.
 */
export type DisputeTotals = {
  /** Disputes that count: every one but WITHDRAWN. */
  count: number;
  /** Contested paise of those disputes, whatever came of them. */
  contestedPaise: number;
  /** Disputes still OPEN or PENDING_APPROVAL on an ISSUED invoice. */
  openCount: number;
  openPaise: number;
  pendingApprovalCount: number;
  /** Taxable value of the credit and debit notes disputes raised. */
  creditedPaise: number;
  debitedPaise: number;
  /** Contested paise of UPHELD disputes. */
  upheldPaise: number;
};

/**
 * Invoices with a live dispute, OPEN or waiting for approval (T-1174, D-935): collections pauses them, so no overdue
 * notice, reminder or escalation goes out until the dispute ends (resolved, upheld or withdrawn).
 */
export const LIVE_DISPUTE_WHERE: Prisma.InvoiceWhereInput = {
  billingDisputes: {
    some: { status: { in: [...BILLING_DISPUTE_LIVE_STATUSES] } },
  },
};

/** The disputes a caller may read, narrowed by an invoice and a search over client, invoice number and description. */
export function disputeBase(
  caller: Parameters<typeof invoiceScope>[0],
  filter: { invoiceId?: string; q?: string },
): Prisma.BillingDisputeWhereInput {
  const filters: Prisma.BillingDisputeWhereInput[] = [
    { invoice: invoiceScope(caller) },
  ];
  if (filter.invoiceId) filters.push({ invoiceId: filter.invoiceId });
  if (filter.q) {
    const contains = { contains: filter.q, mode: 'insensitive' } as const;
    filters.push({
      OR: [
        { description: contains },
        { invoice: { OR: [{ clientName: contains }, { number: contains }] } },
      ],
    });
  }
  return { AND: filters };
}

/** The totals over every dispute in `base` (a status or kind filter is never part of it). */
export async function disputeTotals(
  db: Prisma.TransactionClient,
  base: Prisma.BillingDisputeWhereInput,
): Promise<DisputeTotals> {
  const live = [...BILLING_DISPUTE_LIVE_STATUSES];
  const counted: Prisma.BillingDisputeWhereInput = {
    AND: [base, { status: { not: 'WITHDRAWN' } }],
  };
  const [contested, open, pending, credited, debited, upheld] =
    await Promise.all([
      db.billingDispute.aggregate({
        where: counted,
        _count: { _all: true },
        _sum: { amountPaise: true },
      }),
      db.billingDispute.aggregate({
        where: {
          AND: [base, { status: { in: live }, invoice: { status: 'ISSUED' } }],
        },
        _count: { _all: true },
        _sum: { amountPaise: true },
      }),
      db.billingDispute.count({
        where: {
          AND: [
            base,
            { status: 'PENDING_APPROVAL', invoice: { status: 'ISSUED' } },
          ],
        },
      }),
      db.invoiceNote.aggregate({
        where: { kind: 'CREDIT', dispute: { is: counted } },
        _sum: { subtotalPaise: true },
      }),
      db.invoiceNote.aggregate({
        where: { kind: 'DEBIT', dispute: { is: counted } },
        _sum: { subtotalPaise: true },
      }),
      db.billingDispute.aggregate({
        where: { AND: [base, { status: 'UPHELD' }] },
        _sum: { amountPaise: true },
      }),
    ]);
  return {
    count: contested._count._all,
    contestedPaise: contested._sum.amountPaise ?? 0,
    openCount: open._count._all,
    openPaise: open._sum.amountPaise ?? 0,
    pendingApprovalCount: pending,
    creditedPaise: credited._sum.subtotalPaise ?? 0,
    debitedPaise: debited._sum.subtotalPaise ?? 0,
    upheldPaise: upheld._sum.amountPaise ?? 0,
  };
}

/** Disputes recorded in the India days `from` to `to`, both included. A dispute belongs to the month it was recorded in, with its note and outcome (D-530). */
export function disputesRecordedBetween(
  from: string,
  to: string,
): Prisma.BillingDisputeWhereInput {
  return {
    createdAt: { gte: indiaDayRange(from).gte, lt: indiaDayRange(to).lt },
  };
}

/**
 * Taxable value of the credit and debit notes dated (`noteDate`) from `from` to `to`, both included, that disputes in `base` raised
 * (T-1430, D-867). A withdrawn dispute has no note, so it counts nowhere, as in `disputeTotals`.
 */
export async function noteTotalsDatedBetween(
  db: Prisma.TransactionClient,
  base: Prisma.BillingDisputeWhereInput,
  from: string,
  to: string,
): Promise<{ creditedPaise: number; debitedPaise: number }> {
  const dispute: Prisma.BillingDisputeWhereInput = {
    AND: [base, { status: { not: 'WITHDRAWN' } }],
  };
  const noteDate = { gte: toDbDate(from), lte: toDbDate(to) };
  const [credited, debited] = await Promise.all([
    db.invoiceNote.aggregate({
      where: { kind: 'CREDIT', noteDate, dispute: { is: dispute } },
      _sum: { subtotalPaise: true },
    }),
    db.invoiceNote.aggregate({
      where: { kind: 'DEBIT', noteDate, dispute: { is: dispute } },
      _sum: { subtotalPaise: true },
    }),
  ]);
  return {
    creditedPaise: credited._sum.subtotalPaise ?? 0,
    debitedPaise: debited._sum.subtotalPaise ?? 0,
  };
}

/**
 * What one invoice owes, broken down (T-1171, D-590). Gross paise, GST included, because that is what a client pays.
 * `billed - credited - paid - voided = owed` always holds, and `owed` is `outstandingOf` (D-039):
 * - `credited`: what the credit notes settled on the invoice, their totals less any excess held or refunded (D-286, D-981);
 * - `paid`: the rest of `settledPaise`, payments, TDS withheld, write-offs and deposit offsets;
 * - `voided`: what a void invoice no longer asks for, so a void invoice still adds up to 0.
 * A debit note changes nothing on the invoice (D-286), so it stays out of this sum.
 */
export type InvoiceBridge = {
  billedPaise: number;
  creditedPaise: number;
  paidPaise: number;
  voidedPaise: number;
  owedPaise: number;
};

export function invoiceBridge(
  invoice: { status: InvoiceStatus; totalPaise: number; settledPaise: number },
  creditSettledPaise: number,
): InvoiceBridge {
  const voided = invoice.status === 'VOID';
  return {
    billedPaise: invoice.totalPaise,
    creditedPaise: creditSettledPaise,
    paidPaise: invoice.settledPaise - creditSettledPaise,
    voidedPaise: voided ? invoice.totalPaise - invoice.settledPaise : 0,
    owedPaise: voided ? 0 : invoice.totalPaise - invoice.settledPaise,
  };
}
