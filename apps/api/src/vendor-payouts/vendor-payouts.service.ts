import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorPayoutScope } from '../common/data-scope.js';
import { fromDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListVendorPayoutsQuery } from './dto/list-vendor-payouts.query.js';
import type {
  VendorPayoutPage,
  VendorPayoutResponse,
} from './dto/vendor-payout.response.js';
import { payoutTotals } from './payout-totals.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

/** The fields of `VendorPayoutResponse`. */
const PAYOUT_SELECT = {
  id: true,
  code: true,
  vendor: { select: { id: true, code: true, name: true } },
  joining: {
    select: {
      joiningDate: true,
      submission: {
        select: { candidate: { select: { id: true, code: true, name: true } } },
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

type PayoutRow = Prisma.VendorPayoutGetPayload<{
  select: typeof PAYOUT_SELECT;
}>;

function toResponse(row: PayoutRow): VendorPayoutResponse {
  const { joining, dueOn, paidOn, createdAt, ...fields } = row;
  return {
    ...fields,
    candidate: joining.submission.candidate,
    joiningDate: fromDbDate(joining.joiningDate),
    dueOn: fromDbDate(dueOn),
    paidOn: fromDbDate(paidOn),
    createdAt: createdAt.toISOString(),
  };
}

/**
 * Vendor payouts as staff read them (T-702, D-100): the Owner and Accounts every payout, a Manager
 * those of the vendors they manage (`vendorPayoutScope`). The rows are raised and cancelled by
 * `payout-sync.ts` when a candidate moves to or from Joined; recording a payment is T-514.
 */
@Injectable()
export class VendorPayoutsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Payouts in the caller's scope, latest due day first, with what is owed and paid over every match. */
  async list(
    caller: Caller,
    query: ListVendorPayoutsQuery,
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
            select: PAYOUT_SELECT,
            orderBy: [{ dueOn: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.vendorPayout.count({ where }),
          payoutTotals(tx, where),
        ]),
      READ_TRANSACTION,
    );
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totals,
    };
  }
}
