import { Injectable, NotFoundException } from '@nestjs/common';
import { VENDOR_LIABILITY_REASON_LABEL } from '@fa/shared';
import type { VendorSession } from '../auth/vendor-session.js';
import { vendorPayoutPortalScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  PortalPayoutPage,
  PortalPayoutResponse,
} from './dto/vendor-payout.response.js';
import { payoutTotals } from './payout-totals.js';
import { VendorAgreementFileService } from '../vendors/vendor-agreement-file.service.js';

/**
 * What the portal sends a vendor about one payout: its own candidate's name, the rate, what it
 * comes to and when, and the payment once made. Never the offered CTC, the client or the job, the
 * staff who recorded it, or why a payout was cancelled. An approved liability shows its vendor-safe reason and
 * amounts only (T-1083, D-510).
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
  // Only whether it is on hold, never the reason or who held it (T-1720 follow-up).
  heldAt: true,
  paidOn: true,
  method: true,
  reference: true,
  tdsPaise: true,
  vendorInvoiceNo: true,
  // Only the version number and whether a PDF exists: never the version's terms note, void reason or staff (T-1006, D-961).
  agreement: { select: { version: true, pdfKey: true } },
  // The one approved liability, if any (one live per payout). No note, person or decision text (T-1083, D-510).
  liabilities: {
    where: { status: 'APPROVED' },
    take: 1,
    select: {
      reason: true,
      droppedOn: true,
      amountPaise: true,
      reducedPaise: true,
      clawbackPaise: true,
      recoveredAt: true,
    },
  },
} satisfies Prisma.VendorPayoutSelect;

type PortalRow = Prisma.VendorPayoutGetPayload<{
  select: typeof PORTAL_SELECT;
}>;

function toResponse(row: PortalRow): PortalPayoutResponse {
  const { joining, dueOn, paidOn, liabilities, agreement, heldAt, ...fields } =
    row;
  const liability = liabilities[0];
  return {
    ...fields,
    onHold: heldAt !== null && fields.status === 'DUE',
    agreementVersion: agreement?.version ?? null,
    hasAgreementPdf: Boolean(agreement?.pdfKey),
    candidateName: joining.submission.candidate.name,
    joiningDate: fromDbDate(joining.joiningDate),
    dueOn: fromDbDate(dueOn),
    paidOn: fromDbDate(paidOn),
    liability: liability
      ? {
          reason: liability.reason,
          reasonLabel: VENDOR_LIABILITY_REASON_LABEL[liability.reason],
          droppedOn: fromDbDate(liability.droppedOn) as string,
          amountPaise: liability.amountPaise,
          heldBackPaise: liability.reducedPaise ?? 0,
          clawbackPaise: liability.clawbackPaise ?? 0,
          clawbackOpenPaise: liability.recoveredAt
            ? 0
            : (liability.clawbackPaise ?? 0),
          recoveredOn: liability.recoveredAt
            ? indiaDay(liability.recoveredAt)
            : null,
        }
      : null,
  };
}

/** The signed-in vendor's own payouts (T-702, D-100), read through `vendorPayoutPortalScope`. */
@Injectable()
export class VendorPortalPayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: VendorAgreementFileService,
  ) {}

  /** The signed PDF of the version one of the vendor's own payouts was raised under (T-1006, D-961). */
  async agreementPdf(vendor: Pick<VendorSession, 'id'>, payoutId: string) {
    const payout = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id: payoutId }, vendorPayoutPortalScope(vendor.id)] },
      select: {
        agreement: {
          select: { pdfKey: true, pdfFileName: true, pdfMimeType: true },
        },
      },
    });
    if (!payout) throw new NotFoundException('This payout was not found.');
    if (!payout.agreement) {
      throw new NotFoundException('This payout has no agreement version.');
    }
    return this.files.open(payout.agreement);
  }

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
