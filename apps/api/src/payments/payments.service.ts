import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { InvoiceStanding } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  invoiceScope,
  paymentScope,
  vendorPayoutScope,
} from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { outstandingOf } from '../invoices/gst.js';
import {
  invoiceTotals,
  owingWhere,
  standingWhere,
} from '../invoices/invoice-totals.js';
import { IncentiveRaiseService } from '../incentives/incentive-raise.service.js';
import { notifyReceiptPosted } from './receipt-notices.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  HELD_WHERE,
  PENDING_APPROVAL_WHERE,
  RELEASED_WHERE,
  expectedWhere,
  payablePayoutIds,
} from '../vendor-payouts/payout-buckets.js';
import { payoutTotals } from '../vendor-payouts/payout-totals.js';
import type { PaymentOverviewResponse } from './dto/payment-overview.response.js';
import type { ListPaymentsQuery } from './dto/list-payments.query.js';
import type { PaymentPage, PaymentResponse } from './dto/payment.response.js';
import type { RecordPaymentDto } from './dto/record-payment.dto.js';
import { allocateReceipt, lockReceipt } from './receipt-allocation.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This payment was not found.';

/**
 * `INV-0001` → an invoice code, `PMT-0001` → a payment code, bare digits → either; anything else
 * → `null`. An invoice's statutory number (`FA/26-27/0001`) is matched as text, not here (D-097).
 */
function codesFromSearch(
  q: string,
): { invoice: number | null; payment: number | null } | null {
  const match = /^(?:(INV|PMT)[-\s]?)?(\d{1,9})$/i.exec(q);
  if (!match?.[2]) return null;
  const code = Number(match[2]);
  const kind = match[1]?.toUpperCase();
  return {
    invoice: kind === 'PMT' ? null : code,
    payment: kind === 'INV' ? null : code,
  };
}

const PAYMENT_SELECT = {
  id: true,
  code: true,
  amountPaise: true,
  tdsPaise: true,
  receivedOn: true,
  method: true,
  reference: true,
  notes: true,
  createdAt: true,
  recordedBy: { select: PERSON_SELECT },
  receipt: { select: { id: true, code: true } },
  invoice: {
    select: {
      id: true,
      code: true,
      number: true,
      clientId: true,
      clientName: true,
      totalPaise: true,
      settledPaise: true,
      status: true,
    },
  },
  reversal: {
    select: {
      reason: true,
      createdAt: true,
      reversedBy: { select: PERSON_SELECT },
    },
  },
} satisfies Prisma.PaymentSelect;

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof PAYMENT_SELECT }>;

function toResponse(row: PaymentRow): PaymentResponse {
  const { invoice, reversal, receivedOn, createdAt, ...fields } = row;
  return {
    ...fields,
    receivedOn: fromDbDate(receivedOn) as string,
    createdAt: createdAt.toISOString(),
    invoice: {
      id: invoice.id,
      code: invoice.code,
      number: invoice.number,
      client: { id: invoice.clientId, name: invoice.clientName },
      totalPaise: invoice.totalPaise,
      outstandingPaise: outstandingOf(invoice),
    },
    reversed: reversal
      ? {
          reason: reversal.reason,
          reversedBy: reversal.reversedBy,
          reversedAt: reversal.createdAt.toISOString(),
        }
      : null,
  };
}

/**
 * Payments: the allocations of receipts to invoices (T-502, D-039; T-859, D-243). The Owner and
 * Accounts record and reverse; a Manager reads their own clients' (`paymentScope`). Every write
 * locks the receipt, then the invoice rows, and moves `invoices.settledPaise` and
 * `receipts.allocatedPaise` in the same transaction, so two allocations at once can never settle
 * more than an invoice's total or allocate more than a receipt holds. Once a write commits, the
 * receipts-basis incentives it earned are raised (`raiseOnPayment`, T-2222a).
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly incentives: IncentiveRaiseService,
  ) {}

  /**
   * The pending amount split in two (T-778, D-103), plus the payout counts (T-2311, T-2508: expected, due, overdue and held add up to unpaid): what clients still owe (`invoiceTotals` over
   * `invoiceScope` and `owingWhere`, as the Outstanding tab) and what vendors are still owed
   * (`payoutTotals` over `vendorPayoutScope`, as the Vendor payments tab), read in one
   * transaction so the parts and their sum are one moment. No second sum.
   */
  async overview(
    caller: Caller,
    now: Date = new Date(),
  ): Promise<PaymentOverviewResponse> {
    const today = indiaDay(now);
    const payoutCount = (
      tx: Prisma.TransactionClient,
      where: Prisma.VendorPayoutWhereInput,
    ) =>
      tx.vendorPayout.count({
        where: { AND: [vendorPayoutScope(caller), where] },
      });
    // One standing's count and totals, over the caller's scope: the same `where` the invoice list
    // applies for `?standing=`, so a card's number and its list's total cannot differ (T-2314).
    const clientStanding = async (
      tx: Prisma.TransactionClient,
      standing: InvoiceStanding,
    ) => {
      const where: Prisma.InvoiceWhereInput = {
        AND: [
          invoiceScope(caller),
          standingWhere(standing, today, this.prisma.invoice.fields),
        ],
      };
      const [totals, count] = await Promise.all([
        invoiceTotals(tx, where),
        tx.invoice.count({ where }),
      ]);
      return { ...totals, count };
    };
    const [
      client,
      pendingClient,
      partial,
      paidClient,
      overdueClient,
      allIssued,
      vendor,
      pending,
      payable,
      held,
      released,
      cash,
    ] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          invoiceTotals(tx, {
            AND: [invoiceScope(caller), owingWhere(this.prisma.invoice.fields)],
          }),
          clientStanding(tx, 'OPEN'),
          clientStanding(tx, 'PART_PAID'),
          clientStanding(tx, 'PAID'),
          clientStanding(tx, 'OVERDUE'),
          invoiceTotals(tx, invoiceScope(caller)),
          payoutTotals(tx, vendorPayoutScope(caller)),
          payoutCount(tx, PENDING_APPROVAL_WHERE),
          payablePayoutIds(tx, vendorPayoutScope(caller), today).then(
            async (ids) => ({
              ...ids,
              expected: await payoutCount(tx, expectedWhere(ids)),
            }),
          ),
          payoutCount(tx, HELD_WHERE),
          payoutCount(tx, RELEASED_WHERE),
          // The unfiltered `list()` total, so the dashboard card and the list it opens agree (T-2507).
          tx.payment.aggregate({
            where: { AND: [paymentScope(caller), { archivedAt: null }] },
            _count: { _all: true },
            _sum: { amountPaise: true },
          }),
        ]),
      READ_TRANSACTION,
    );
    return {
      clientOutstandingPaise: client.outstandingPaise,
      clientPendingCount: pendingClient.count,
      clientPendingPaise: pendingClient.outstandingPaise,
      clientPartialCount: partial.count,
      clientPartialPaise: partial.outstandingPaise,
      clientPaidCount: paidClient.count,
      clientPaidPaise: paidClient.invoicedPaise,
      clientOverdueCount: overdueClient.count,
      clientOverduePaise: overdueClient.outstandingPaise,
      clientReceivedPaise: allIssued.invoicedPaise - allIssued.outstandingPaise,
      clientPaymentCount: cash._count._all,
      clientPaymentPaise: cash._sum.amountPaise ?? 0,
      vendorPayoutsDuePaise: vendor.duePaise,
      totalPendingPaise: client.outstandingPaise + vendor.duePaise,
      payoutUnpaidCount: vendor.dueCount,
      payoutPendingApprovalCount: pending,
      payoutExpectedCount: payable.expected,
      payoutDueCount: payable.DUE.length,
      payoutOverdueCount: payable.OVERDUE.length,
      payoutHeldCount: held,
      payoutReleasedCount: released,
    };
  }

  async list(caller: Caller, query: ListPaymentsQuery): Promise<PaymentPage> {
    const filters: Prisma.PaymentWhereInput[] = [paymentScope(caller)];
    if (!query.includeReversed) filters.push({ archivedAt: null });
    if (query.invoiceId) filters.push({ invoiceId: query.invoiceId });
    if (query.receiptId) filters.push({ receiptId: query.receiptId });
    if (query.clientId) filters.push({ invoice: { clientId: query.clientId } });
    if (query.method) filters.push({ method: query.method });
    if (query.from) filters.push({ receivedOn: { gte: toDbDate(query.from) } });
    if (query.to) filters.push({ receivedOn: { lte: toDbDate(query.to) } });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      const codes = codesFromSearch(query.q);
      filters.push({
        OR: [
          { reference: contains },
          { invoice: { clientName: contains } },
          { invoice: { number: contains } },
          ...(codes?.payment == null ? [] : [{ code: codes.payment }]),
          ...(codes?.invoice == null
            ? []
            : [{ invoice: { code: codes.invoice } }]),
        ],
      });
    }
    const where: Prisma.PaymentWhereInput = { AND: filters };
    // Totals count only payments in force, even when reversed ones are listed.
    const live: Prisma.PaymentWhereInput = {
      AND: [where, { archivedAt: null }],
    };
    const [rows, total, sum] = await this.prisma.$transaction([
      this.prisma.payment.findMany({
        where,
        select: PAYMENT_SELECT,
        orderBy: [{ receivedOn: 'desc' }, { code: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.payment.count({ where }),
      this.prisma.payment.aggregate({
        where: live,
        _sum: { amountPaise: true, tdsPaise: true },
      }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalAmountPaise: sum._sum.amountPaise ?? 0,
      totalTdsPaise: sum._sum.tdsPaise ?? 0,
    };
  }

  /** A payment in the caller's scope, reversed ones included, or 404. */
  async findOne(caller: Caller, id: string): Promise<PaymentResponse> {
    const row = await this.prisma.payment.findFirst({
      where: { AND: [{ id }, paymentScope(caller)] },
      select: PAYMENT_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row);
  }

  /**
   * Records a payment (and TDS) against an issued invoice: a receipt for the cash and one full
   * allocation of it to the invoice (T-859, D-243), so the quick form keeps working. 404 outside the
   * caller's scope, 400 for a date in the future or before the invoice date or an amount over what
   * is still due, 409 for a void invoice. All in one transaction under the allocation locks; then
   * the receipts-basis incentives the payment earned are raised (T-2222a, D-22222a).
   */
  async record(
    caller: Caller,
    dto: RecordPaymentDto,
    now: Date = new Date(),
  ): Promise<PaymentResponse> {
    if (dto.receivedOn > indiaDay(now)) {
      throw new BadRequestException(
        "The date received can't be in the future.",
      );
    }
    const invoice = await this.prisma.invoice.findFirst({
      where: { AND: [{ id: dto.invoiceId }, invoiceScope(caller)] },
      select: { id: true, clientId: true },
    });
    if (!invoice) throw new NotFoundException('This invoice was not found.');

    const id = await this.prisma.$transaction(async (tx) => {
      const receipt = await tx.receipt.create({
        data: {
          clientId: invoice.clientId,
          amountPaise: dto.amountPaise,
          receivedOn: toDbDate(dto.receivedOn),
          method: dto.method,
          reference: dto.reference ?? null,
          notes: dto.notes ?? null,
          recordedById: caller.id,
        },
        select: { id: true },
      });
      const [paymentId] = await allocateReceipt(
        tx,
        caller,
        {
          id: receipt.id,
          clientId: invoice.clientId,
          receivedOn: dto.receivedOn,
          method: dto.method,
          reference: dto.reference ?? null,
          notes: dto.notes ?? null,
        },
        [
          {
            invoiceId: invoice.id,
            amountPaise: dto.amountPaise,
            tdsPaise: dto.tdsPaise ?? 0,
          },
        ],
      );
      await notifyReceiptPosted(tx, caller, receipt.id);
      return paymentId as string;
    });
    await this.incentives.raiseOnPayment(caller.agencyId, [invoice.id], now);
    return this.findOne(caller, id);
  }

  /**
   * Reverses a payment, an allocation (D-039, D-243): archives it, takes its cash and TDS back off the
   * invoice, returns the cash to its receipt's unallocated balance and writes the audit row, in one
   * transaction under the receipt's then the invoice's row lock. 404 outside the caller's scope,
   * 409 when it is already reversed (also when two people reverse it at once).
   */
  async reverse(
    caller: Caller,
    id: string,
    reason: string,
  ): Promise<PaymentResponse> {
    const payment = await this.prisma.payment.findFirst({
      where: { AND: [{ id }, paymentScope(caller)] },
      select: {
        archivedAt: true,
        invoiceId: true,
        receiptId: true,
        amountPaise: true,
        tdsPaise: true,
      },
    });
    if (!payment) throw new NotFoundException(NOT_FOUND);
    if (payment.archivedAt) {
      throw new ConflictException('This payment is already reversed.');
    }
    await this.prisma.$transaction(async (tx) => {
      await lockReceipt(tx, payment.receiptId);
      await tx.$queryRaw`
        SELECT "id" FROM "invoices" WHERE "id" = ${payment.invoiceId} FOR UPDATE`;
      const at = new Date();
      // Only a payment still in force changes, so a second reversal racing this one gets 409.
      const { count } = await tx.payment.updateMany({
        where: { id, archivedAt: null },
        data: { archivedAt: at },
      });
      if (count === 0) {
        throw new ConflictException(
          'Someone else just reversed this payment. Refresh to see it.',
        );
      }
      await tx.invoice.update({
        where: { id: payment.invoiceId },
        data: {
          settledPaise: { decrement: payment.amountPaise + payment.tdsPaise },
        },
        select: { id: true },
      });
      await tx.receipt.update({
        where: { id: payment.receiptId },
        data: { allocatedPaise: { decrement: payment.amountPaise } },
        select: { id: true },
      });
      await tx.paymentReversal.create({
        data: { paymentId: id, reason, reversedById: caller.id, createdAt: at },
        select: { id: true },
      });
    });
    return this.findOne(caller, id);
  }
}
