import { Injectable, NotFoundException } from '@nestjs/common';
import {
  VENDOR_LIABILITY_REASON_LABEL,
  type PayoutJoiningStatus,
} from '@fa/shared';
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
import { openClawbackPaise } from './payout-clawback-offset.js';
import { payoutTotals } from './payout-totals.js';
import { addPayout, emptyBuckets } from './payout-earnings.js';
import type { EarningsSummaryResponse } from '../common/earnings.response.js';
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
      // Only whether the person dropped and whether a replacement joined, never the case or the client (T-2334, FLOW-049).
      droppedOn: true,
      replacementCases: {
        where: { status: 'FULFILLED', replacementJoiningId: { not: null } },
        take: 1,
        select: { id: true },
      },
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
  replacementEndsOn: true,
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
      offsets: { select: { offsetPaise: true } },
    },
  },
} satisfies Prisma.VendorPayoutSelect;

/** Payouts read per batch by `earnings`. */
const EARNINGS_BATCH = 500;

/** The placement's live client invoice with its receipts, for the release (T-1711). */
const EARNINGS_LINE = {
  where: { archivedAt: null },
  select: {
    invoice: {
      select: {
        totalPaise: true,
        offsetPaise: true,
        payments: {
          where: { archivedAt: null },
          select: { receivedOn: true, amountPaise: true, tdsPaise: true },
          // Far more receipts than one invoice is paid in.
          take: 500,
        },
      },
    },
  },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

const EARNINGS_SELECT = {
  id: true,
  status: true,
  heldAt: true,
  kind: true,
  basisPoints: true,
  amountPaise: true,
  adjustmentPaise: true,
  paidPaise: true,
  dueOn: true,
  seatEligibleOn: true,
  needsClientPaid: true,
  // The approved liability's claw-back still to recover counts in `adjustedPaise` (T-2304).
  liabilities: {
    where: { status: 'APPROVED', recoveredAt: null },
    take: 1,
    select: { clawbackPaise: true },
  },
  joining: {
    select: {
      invoiceLines: EARNINGS_LINE,
      submission: { select: { invoiceLines: EARNINGS_LINE } },
    },
  },
} satisfies Prisma.VendorPayoutSelect;

type PortalRow = Prisma.VendorPayoutGetPayload<{
  select: typeof PORTAL_SELECT;
}>;

/** Replaced once a replacement joined, Dropped after a drop with none yet, else Active (T-2334, D-22334). */
export function joiningStatusOf(joining: {
  droppedOn: Date | null;
  replacementCases: readonly unknown[];
}): PayoutJoiningStatus {
  if (joining.replacementCases.length > 0) return 'REPLACED';
  return joining.droppedOn ? 'DROPPED' : 'ACTIVE';
}

function toResponse(row: PortalRow): PortalPayoutResponse {
  const {
    joining,
    dueOn,
    replacementEndsOn,
    paidOn,
    liabilities,
    agreement,
    heldAt,
    ...fields
  } = row;
  const liability = liabilities[0];
  return {
    ...fields,
    onHold: heldAt !== null && fields.status === 'DUE',
    agreementVersion: agreement?.version ?? null,
    hasAgreementPdf: Boolean(agreement?.pdfKey),
    candidateName: joining.submission.candidate.name,
    joiningDate: fromDbDate(joining.joiningDate),
    joiningStatus: joiningStatusOf(joining),
    dueOn: fromDbDate(dueOn),
    replacementEndsOn: fromDbDate(replacementEndsOn),
    paidOn: fromDbDate(paidOn),
    liability: liability
      ? {
          reason: liability.reason,
          reasonLabel: VENDOR_LIABILITY_REASON_LABEL[liability.reason],
          droppedOn: fromDbDate(liability.droppedOn) as string,
          amountPaise: liability.amountPaise,
          heldBackPaise: liability.reducedPaise ?? 0,
          clawbackPaise: liability.clawbackPaise ?? 0,
          clawbackOpenPaise: openClawbackPaise(liability),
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

  /**
   * The vendor's own payouts in five buckets tied to the client's receipts (T-2155, Excel FLOW-049, D-22155c): expected,
   * received, due, overdue, held (`addPayout`). Every live payout of the vendor is read, in id batches, so the sums never
   * depend on a page; the client invoice is read whoever is signed in, because release is a fact of the payout.
   */
  async earnings(
    vendor: Pick<VendorSession, 'id'>,
    now: Date = new Date(),
  ): Promise<EarningsSummaryResponse> {
    const today = indiaDay(now);
    const buckets = emptyBuckets();
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.prisma.vendorPayout.findMany({
        where: {
          AND: [
            vendorPayoutPortalScope(vendor.id),
            { status: { not: 'CANCELLED' } },
          ],
        },
        select: EARNINGS_SELECT,
        orderBy: { id: 'asc' },
        take: EARNINGS_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const row of rows) {
        const line =
          row.joining.invoiceLines[0] ?? row.joining.submission.invoiceLines[0];
        addPayout(
          buckets,
          {
            ...row,
            openClawbackPaise: row.liabilities[0]?.clawbackPaise ?? 0,
            dueOn: fromDbDate(row.dueOn),
            seatEligibleOn: row.seatEligibleOn
              ? fromDbDate(row.seatEligibleOn)
              : null,
            invoice: line
              ? {
                  totalPaise: line.invoice.totalPaise,
                  offsetPaise: line.invoice.offsetPaise,
                  receipts: line.invoice.payments.map((p) => ({
                    receivedOn: fromDbDate(p.receivedOn),
                    paise: p.amountPaise + p.tdsPaise,
                  })),
                }
              : null,
          },
          today,
        );
      }
      if (rows.length < EARNINGS_BATCH) break;
      cursor = rows[rows.length - 1]?.id;
    }
    return { ...buckets, asOf: today };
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
