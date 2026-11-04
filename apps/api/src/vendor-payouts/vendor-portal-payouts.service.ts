import { Injectable } from '@nestjs/common';
import type { VendorSession } from '../auth/vendor-session.js';
import { vendorPayoutPortalScope } from '../common/data-scope.js';
import { fromDbDate } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  PortalPayoutPage,
  PortalPayoutResponse,
} from './dto/vendor-payout.response.js';
import { payoutTotals } from './payout-totals.js';

/**
 * What the portal sends a vendor about one payout: its own candidate's name, the rate, what it
 * comes to and when, and the payment once made. Never the offered CTC, the client or the job, the
 * staff who recorded it, or why a payout was cancelled.
 */
const PORTAL_SELECT = {
  id: true,
  code: true,
  joining: {
    select: {
      joiningDate: true,
      submission: { select: { candidate: { select: { name: true } } } },
    },
  },
  kind: true,
  basisPoints: true,
  flatPaise: true,
  amountPaise: true,
  adjustmentPaise: true,
  paidPaise: true,
  dueOn: true,
  status: true,
  paidOn: true,
  method: true,
  reference: true,
  tdsPaise: true,
  vendorInvoiceNo: true,
} satisfies Prisma.VendorPayoutSelect;

type PortalRow = Prisma.VendorPayoutGetPayload<{
  select: typeof PORTAL_SELECT;
}>;

function toResponse(row: PortalRow): PortalPayoutResponse {
  const { joining, dueOn, paidOn, ...fields } = row;
  return {
    ...fields,
    candidateName: joining.submission.candidate.name,
    joiningDate: fromDbDate(joining.joiningDate),
    dueOn: fromDbDate(dueOn),
    paidOn: fromDbDate(paidOn),
  };
}

/** The signed-in vendor's own payouts (T-702, D-100), read through `vendorPayoutPortalScope`. */
@Injectable()
export class VendorPortalPayoutsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Latest due day first; the totals cover all the vendor's payouts, whatever page is shown. */
  async list(
    vendor: Pick<VendorSession, 'id'>,
    query: PaginationQuery,
  ): Promise<PortalPayoutPage> {
    const where = vendorPayoutPortalScope(vendor.id);
    const [rows, total, totals] = await this.prisma.$transaction(
      async (tx) =>
        Promise.all([
          tx.vendorPayout.findMany({
            where,
            select: PORTAL_SELECT,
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
