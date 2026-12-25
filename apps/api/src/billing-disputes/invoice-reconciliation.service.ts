import { Injectable, NotFoundException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceScope } from '../common/data-scope.js';
import { fromDbDate } from '../common/date-only.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { UNPAID_DEBIT_NOTE } from '../invoice-notes/unpaid-debit-note.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { disputeBase, disputeTotals, invoiceBridge } from './dispute-totals.js';
import type { InvoiceReconciliationResponse } from './dto/invoice-reconciliation.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

/** Most disputes and notes listed; the figures cover all of them. An invoice rarely has more than a handful. */
const ROWS_SHOWN = 50;

/**
 * One invoice's reconciliation (T-1171, D-590). The invoice is read under `invoiceScope` (404 outside it, like
 * `GET /invoices/:id`); the dispute figures are `disputeTotals` over `disputeBase(caller, { invoiceId })`, the
 * function behind the Disputes tab, the report and the export (D-530), and the owed bridge is `invoiceBridge`. All
 * reads share one repeatable-read snapshot, so the figures and the rows beside them agree.
 */
@Injectable()
export class InvoiceReconciliationService {
  constructor(private readonly prisma: PrismaService) {}

  async get(
    caller: Caller,
    invoiceId: string,
  ): Promise<InvoiceReconciliationResponse> {
    return this.prisma.$transaction(async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { AND: [{ id: invoiceId }, invoiceScope(caller)] },
        select: {
          id: true,
          number: true,
          status: true,
          totalPaise: true,
          settledPaise: true,
        },
      });
      if (!invoice) throw new NotFoundException('This invoice was not found.');

      const noteTotal = (kind: 'CREDIT' | 'DEBIT') =>
        tx.invoiceNote.aggregate({
          where: { invoiceId, kind },
          _sum: { totalPaise: true, excessPaise: true },
        });
      const [
        totals,
        disputes,
        disputesTotal,
        notes,
        notesTotal,
        credit,
        debit,
        debitUnpaid,
        held,
      ] = await Promise.all([
        disputeTotals(tx, disputeBase(caller, { invoiceId })),
        tx.billingDispute.findMany({
          where: { invoiceId },
          select: {
            id: true,
            kind: true,
            reason: true,
            amountPaise: true,
            description: true,
            status: true,
            createdAt: true,
            note: { select: { number: true } },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: ROWS_SHOWN,
        }),
        tx.billingDispute.count({ where: { invoiceId } }),
        tx.invoiceNote.findMany({
          where: { invoiceId },
          select: {
            id: true,
            number: true,
            kind: true,
            reason: true,
            noteDate: true,
            subtotalPaise: true,
            totalPaise: true,
            excessPaise: true,
            excessMode: true,
            paidAt: true,
            dispute: { select: { id: true } },
            invoiceLine: { select: { candidateName: true } },
            carriedLines: {
              where: { archivedAt: null },
              select: { invoice: { select: { number: true } } },
              take: 1,
            },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: ROWS_SHOWN,
        }),
        tx.invoiceNote.count({ where: { invoiceId } }),
        noteTotal('CREDIT'),
        noteTotal('DEBIT'),
        tx.invoiceNote.aggregate({
          where: { invoiceId, ...UNPAID_DEBIT_NOTE },
          _sum: { totalPaise: true },
        }),
        tx.invoiceNote.aggregate({
          where: { invoiceId, kind: 'CREDIT', excessMode: 'HELD' },
          _sum: { excessPaise: true },
        }),
      ]);

      return {
        invoiceId: invoice.id,
        number: invoice.number,
        status: invoice.status,
        // The part of a credit note over what was owed is held or refunded, never settled here (D-981).
        ...invoiceBridge(
          invoice,
          (credit._sum.totalPaise ?? 0) - (credit._sum.excessPaise ?? 0),
        ),
        creditHeldPaise: held._sum.excessPaise ?? 0,
        creditRefundedPaise:
          (credit._sum.excessPaise ?? 0) - (held._sum.excessPaise ?? 0),
        debitNotesPaise: debit._sum.totalPaise ?? 0,
        debitOwedPaise: debitUnpaid._sum.totalPaise ?? 0,
        disputeCount: totals.count,
        contestedPaise: totals.contestedPaise,
        openCount: totals.openCount,
        openPaise: totals.openPaise,
        pendingApprovalCount: totals.pendingApprovalCount,
        disputeCreditedPaise: totals.creditedPaise,
        disputeDebitedPaise: totals.debitedPaise,
        upheldPaise: totals.upheldPaise,
        disputes: disputes.map(({ note, createdAt, ...rest }) => ({
          ...rest,
          createdAt: createdAt.toISOString(),
          noteNumber: note?.number ?? null,
        })),
        disputesTotal,
        notes: notes.map(
          ({
            dispute,
            carriedLines,
            invoiceLine,
            noteDate,
            paidAt,
            ...rest
          }) => ({
            ...rest,
            candidateName: invoiceLine?.candidateName ?? null,
            paidAt: paidAt?.toISOString() ?? null,
            noteDate: fromDbDate(noteDate),
            disputeId: dispute?.id ?? null,
            carriedOnNumber: carriedLines[0]?.invoice.number ?? null,
          }),
        ),
        notesTotal,
      };
    }, READ_TRANSACTION);
  }
}
