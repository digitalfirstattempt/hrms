import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceScope, vendorPayoutScope } from '../common/data-scope.js';
import {
  fromDbDate,
  indiaDay,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { standingOf } from '../invoices/gst.js';
import { formatRupees } from '../payments/rupees.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListVendorPayoutsQuery } from './dto/list-vendor-payouts.query.js';
import type { MarkPayoutPaidDto } from './dto/mark-payout-paid.dto.js';
import type {
  VendorPayoutInvoice,
  VendorPayoutPage,
  VendorPayoutResponse,
} from './dto/vendor-payout.response.js';
import { LEFT_JOINED_REASON, PAYOUT_CHANGED } from './payout-sync.js';
import { payoutTotals } from './payout-totals.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

const NOT_FOUND = 'This vendor payout was not found.';

/** The client invoice line in force for a placement, if its invoice is one the caller may read. */
function invoiceLineSelect(caller: Caller) {
  return {
    where: { archivedAt: null, invoice: invoiceScope(caller) },
    select: {
      invoice: {
        select: {
          id: true,
          number: true,
          status: true,
          dueDate: true,
          totalPaise: true,
          settledPaise: true,
        },
      },
    },
    take: 1,
  } satisfies Prisma.Joining$invoiceLinesArgs;
}

/**
 * The fields of `VendorPayoutResponse`. The client invoice is looked up for the caller: a joining
 * line (client billed per joining) or a selection line on the same submission (per selection).
 */
function payoutSelect(caller: Caller) {
  const lines = invoiceLineSelect(caller);
  return {
    id: true,
    code: true,
    vendor: { select: { id: true, code: true, name: true } },
    joining: {
      select: {
        joiningDate: true,
        invoiceLines: lines,
        submission: {
          select: {
            candidate: { select: { id: true, code: true, name: true } },
            invoiceLines: lines,
          },
        },
      },
    },
    kind: true,
    basisPoints: true,
    flatPaise: true,
    ctcPaise: true,
    amountPaise: true,
    dueOn: true,
    status: true,
    paidOn: true,
    method: true,
    reference: true,
    tdsPaise: true,
    vendorInvoiceNo: true,
    paidBy: { select: PERSON_SELECT },
    cancelledReason: true,
    createdAt: true,
  } satisfies Prisma.VendorPayoutSelect;
}

type PayoutRow = Prisma.VendorPayoutGetPayload<{
  select: ReturnType<typeof payoutSelect>;
}>;

function toResponse(row: PayoutRow, today: string): VendorPayoutResponse {
  const { joining, dueOn, paidOn, createdAt, ...fields } = row;
  const line = joining.invoiceLines[0] ?? joining.submission.invoiceLines[0];
  let invoice: VendorPayoutInvoice | null = null;
  if (line) {
    const { id, number, dueDate } = line.invoice;
    invoice = {
      id,
      number,
      standing: standingOf(
        { ...line.invoice, dueDate: fromDbDate(dueDate) },
        today,
      ),
    };
  }
  return {
    ...fields,
    candidate: joining.submission.candidate,
    joiningDate: fromDbDate(joining.joiningDate),
    dueOn: fromDbDate(dueOn),
    paidOn: fromDbDate(paidOn),
    invoice,
    createdAt: createdAt.toISOString(),
  };
}

/**
 * Vendor payouts as staff read and settle them (T-702, T-514, D-100): the Owner and Accounts
 * every payout, a Manager those of the vendors they manage (`vendorPayoutScope`). The rows are
 * raised and cancelled by `payout-sync.ts` when a candidate moves to or from Joined; the Owner and
 * Accounts mark one paid, reverse a payment and cancel a due one by hand here. Every status change is a guarded update on
 * the old status plus one `vendor_payout_events` row, in one transaction.
 */
@Injectable()
export class VendorPayoutsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Payouts in the caller's scope, latest due day first, with what is owed and paid over every match. */
  async list(
    caller: Caller,
    query: ListVendorPayoutsQuery,
    now: Date = new Date(),
  ): Promise<VendorPayoutPage> {
    const filters: Prisma.VendorPayoutWhereInput[] = [
      vendorPayoutScope(caller),
    ];
    if (query.vendorId) filters.push({ vendorId: query.vendorId });
    if (query.status) filters.push({ status: query.status });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { vendor: { name: contains } },
          { joining: { submission: { candidate: { name: contains } } } },
        ],
      });
    }
    const where: Prisma.VendorPayoutWhereInput = { AND: filters };
    const [rows, total, totals] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.vendorPayout.findMany({
            where,
            select: payoutSelect(caller),
            orderBy: [{ dueOn: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.vendorPayout.count({ where }),
          payoutTotals(tx, where),
        ]),
      READ_TRANSACTION,
    );
    const today = indiaDay(now);
    return {
      items: rows.map((row) => toResponse(row, today)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totals,
    };
  }

  /**
   * Records the payment of a `DUE` payout: its whole amount, on `paidOn`, with the TDS withheld.
   * 404 outside the caller's scope, 400 for a date in the future or before the joining date or
   * TDS above the amount, 409 when it is already paid or cancelled (also when that happened a
   * moment ago). Paying takes it off what is owed to the vendor (the `DUE` sum).
   */
  async markPaid(
    caller: Caller,
    id: string,
    dto: MarkPayoutPaidDto,
    now: Date = new Date(),
  ): Promise<VendorPayoutResponse> {
    const today = indiaDay(now);
    if (dto.paidOn > today) {
      throw new BadRequestException("The date paid can't be in the future.");
    }
    const payout = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id }, vendorPayoutScope(caller)] },
      select: {
        status: true,
        amountPaise: true,
        joining: { select: { joiningDate: true } },
      },
    });
    if (!payout) throw new NotFoundException(NOT_FOUND);
    if (payout.status === 'PAID') {
      throw new ConflictException('This payout is already paid.');
    }
    if (payout.status === 'CANCELLED') {
      throw new ConflictException(
        "This payout is cancelled, so it can't be paid.",
      );
    }
    const joiningDay = fromDbDate(payout.joining.joiningDate);
    if (dto.paidOn < joiningDay) {
      throw new BadRequestException(
        `The date paid can't be before the joining date (${sentenceDay(joiningDay)}).`,
      );
    }
    const tdsPaise = dto.tdsPaise ?? 0;
    if (tdsPaise > payout.amountPaise) {
      throw new BadRequestException(
        `The TDS can't be more than the payout of ${formatRupees(payout.amountPaise)}.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      // Only a payout still due changes, so a second payment or a cancel racing this one is a 409.
      const { count } = await tx.vendorPayout.updateMany({
        where: { id, status: 'DUE' },
        data: {
          status: 'PAID',
          paidOn: toDbDate(dto.paidOn),
          method: dto.method,
          reference: dto.reference ?? null,
          tdsPaise,
          vendorInvoiceNo: dto.vendorInvoiceNo ?? null,
          paidById: caller.id,
        },
      });
      if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: id,
          kind: 'PAID',
          fromStatus: 'DUE',
          toStatus: 'PAID',
          byId: caller.id,
        },
        select: { id: true },
      });
    });
    return this.findOne(caller, id, today);
  }

  /**
   * Reverses a recorded payment (D-100: a mistake is reversed and recorded again): the payout is
   * `DUE` again, its payment columns cleared, and a REVERSED event keeps the reason. When the
   * candidate is no longer at Joined (they left after the payment), the payout is cancelled
   * instead of owed, as leaving Joined does to a payout still due. The submission row is locked
   * first, so a stage move at the same moment either is seen here or sees the payout due again.
   * 404 outside the caller's scope, 409 when it is not paid (also when reversed a moment ago).
   */
  async reverse(
    caller: Caller,
    id: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<VendorPayoutResponse> {
    const payout = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id }, vendorPayoutScope(caller)] },
      select: {
        status: true,
        joiningId: true,
        joining: { select: { submissionId: true } },
      },
    });
    if (!payout) throw new NotFoundException(NOT_FOUND);
    if (payout.status !== 'PAID') {
      throw new ConflictException(
        'This payout is not paid, so there is no payment to reverse.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. A stage move updates the same row.
      await tx.$queryRaw`
        SELECT "id" FROM "submissions"
        WHERE "id" = ${payout.joining.submissionId} FOR UPDATE`;
      const { count } = await tx.vendorPayout.updateMany({
        where: { id, status: 'PAID' },
        data: {
          status: 'DUE',
          paidOn: null,
          method: null,
          reference: null,
          tdsPaise: null,
          vendorInvoiceNo: null,
          paidById: null,
        },
      });
      if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: id,
          kind: 'REVERSED',
          fromStatus: 'PAID',
          toStatus: 'DUE',
          note: reason,
          byId: caller.id,
        },
        select: { id: true },
      });
      const stillJoined = await tx.joining.count({
        where: { AND: [{ id: payout.joiningId }, JOINED_JOINING] },
      });
      if (stillJoined > 0) return;
      await tx.vendorPayout.update({
        where: { id },
        data: { status: 'CANCELLED', cancelledReason: LEFT_JOINED_REASON },
        select: { id: true },
      });
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: id,
          kind: 'CANCELLED',
          fromStatus: 'DUE',
          toStatus: 'CANCELLED',
          note: LEFT_JOINED_REASON,
          byId: caller.id,
        },
        select: { id: true },
      });
    });
    return this.findOne(caller, id, indiaDay(now));
  }

  /**
   * Cancels a `DUE` payout by hand (T-765, D-100: an early leaver still at Joined): it is no longer
   * owed, keeps the reason, and a CANCELLED event records who and why. A paid payout is never
   * cancelled (recovery happens outside the system); reverse the payment first if it was a mistake.
   * 404 outside the caller's scope, 409 when it is paid or cancelled (also when that happened a
   * moment ago: a payment, a cancel or a stage move racing this one).
   */
  async cancel(
    caller: Caller,
    id: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<VendorPayoutResponse> {
    const payout = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id }, vendorPayoutScope(caller)] },
      select: { status: true },
    });
    if (!payout) throw new NotFoundException(NOT_FOUND);
    if (payout.status === 'PAID') {
      throw new ConflictException(
        "This payout is paid, so it can't be cancelled.",
      );
    }
    if (payout.status === 'CANCELLED') {
      throw new ConflictException('This payout is already cancelled.');
    }
    await this.prisma.$transaction(async (tx) => {
      // Only a payout still due changes, so a payment or a second cancel racing this one is a 409.
      const { count } = await tx.vendorPayout.updateMany({
        where: { id, status: 'DUE' },
        data: { status: 'CANCELLED', cancelledReason: reason },
      });
      if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: id,
          kind: 'CANCELLED',
          fromStatus: 'DUE',
          toStatus: 'CANCELLED',
          note: reason,
          byId: caller.id,
        },
        select: { id: true },
      });
    });
    return this.findOne(caller, id, indiaDay(now));
  }

  /** A payout in the caller's scope, or 404; the re-read after a write. */
  private async findOne(
    caller: Caller,
    id: string,
    today: string,
  ): Promise<VendorPayoutResponse> {
    const row = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id }, vendorPayoutScope(caller)] },
      select: payoutSelect(caller),
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row, today);
  }
}
