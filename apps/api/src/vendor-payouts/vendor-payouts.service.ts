import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertVendorApproved } from '../vendors/vendor-verification.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { createVendorNotifications } from '../common/create-vendor-notifications.js';
import { invoiceScope, vendorPayoutScope } from '../common/data-scope.js';
import { audienceIds } from '../common/notification-audience.js';
import {
  fromDbDate,
  indiaDay,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import { JOINED_JOINING } from '../common/joined-joining.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { replacementLines, seatLine } from '../common/seat-invoice-line.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  MAX_PAYOUT_PAISE,
  payoutOutstandingPaise,
  VENDOR_PAYOUT_WRITE_ROLES,
  VENDOR_COMMISSION_BLOCKER_LABEL,
  type VendorPayoutKind,
} from '@fa/shared';
import { standingOf } from '../invoices/gst.js';
import { formatRupees } from '../payments/rupees.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListVendorPayoutsQuery } from './dto/list-vendor-payouts.query.js';
import type { AdjustPayoutDto } from './dto/adjust-payout.dto.js';
import { ApprovePayoutDto } from './dto/approve-payout.dto.js';
import type { MarkPayoutPaidDto } from './dto/mark-payout-paid.dto.js';
import type {
  VendorPayoutInvoice,
  VendorPayoutLedgerResponse,
  VendorPayoutPage,
  VendorPayoutResponse,
} from './dto/vendor-payout.response.js';
import {
  approvalOf,
  approvalWhere,
  type CommissionResult,
  eligibilityOf,
  eligibilityWhere,
  paidLineWhere,
  replacementOverFromOf,
} from './commission-engine.js';
import {
  LIABILITY_SELECT,
  LIABILITY_TO_RECORD_WHERE,
  liabilityResponse,
  vendorPayoutCode,
} from './payout-liability.js';
import {
  receiptDueOn,
  releasablePaise,
  releaseSchedule,
} from './payout-release.js';
import {
  openClawbackPaise,
  vendorOpenClawback,
  type VendorLiabilityBalanceRow,
} from './payout-clawback-offset.js';
import { LEFT_JOINED_REASON, PAYOUT_CHANGED } from './payout-sync.js';
import { notifyVendorPayoutChange } from './vendor-joined-notices.js';
import {
  approvalTotals,
  commissionTotals,
  payoutTotals,
} from './payout-totals.js';
import { payoutBucketWhere } from './payout-buckets.js';
import { NO_STANDING, type PayoutStanding } from './payout-earnings.js';
import { readPayoutStandings } from './payout-earnings-read.js';
import type { PayoutApprovalReasonDto } from './dto/payout-approval-reason.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This vendor payout was not found.';

/** The key of the vendor's paid notice (T-2342, D-22342): one per payment event, so a part payment and the rest are two. */
export function vendorPayoutPaidKey(paymentId: string): string {
  return `vendor-payout-paid:${paymentId}`;
}

/**
 * The vendor's paid sentence (T-2342, D-22342): the gross amount of this payment, the day paid, the payout's code and the
 * candidate the vendor submitted. Never the TDS, the reference, an override or cap note, a staff name or the client.
 */
export function vendorPayoutPaidMessage(
  amountPaise: number,
  paidOn: string,
  code: number,
  candidate: string,
): string {
  return `${formatRupees(amountPaise)} of ${vendorPayoutCode(code)} for ${candidate} was paid on ${sentenceDay(paidOn)}.`;
}

export type LockedPayout = {
  status: 'DUE' | 'PAID' | 'CANCELLED';
  amountPaise: number;
  adjustmentPaise: number;
  paidPaise: number;
  dueOn: Date;
  approvedAt: Date | null;
  heldAt: Date | null;
};

/**
 * Locks one payout row and reads its money (`FOR UPDATE`; Prisma can't express it). Every write of a
 * payout's payments, adjustments, `paidPaise` and `adjustmentPaise` goes through it, and only one
 * payout is ever locked, after the submission row where both are needed (`reverse`), the order
 * `syncVendorPayout` takes. The payout is read again here, so no decision rests on a stale read.
 */
export async function lockPayout(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<LockedPayout> {
  const rows = await tx.$queryRaw<LockedPayout[]>`
    SELECT "status", "amountPaise", "adjustmentPaise", "paidPaise", "dueOn", "approvedAt", "heldAt"
    FROM "vendor_payouts" WHERE "id" = ${id} FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException(NOT_FOUND);
  return row;
}

type PaidCount = { _count: { invoiceLines: number } };
type PaidLines = PaidCount & { submission: PaidCount };

/** Whether the client has paid for the seat: a paid line of the placement or of its linked replacement (T-2533). */
function seatPaid(
  joining: PaidLines & {
    replacementCases?: { replacementJoining: PaidLines | null }[];
  },
): boolean {
  const replacement = joining.replacementCases?.[0]?.replacementJoining;
  return [joining, ...(replacement ? [replacement] : [])].some(
    (j) => j._count.invoiceLines + j.submission._count.invoiceLines > 0,
  );
}

/** The facts `eligibilityOf` reads, as one `select`, the same for the list rows and the re-check under a lock (T-995). */
function commissionFactsSelect(today: string, fields: Prisma.InvoiceFieldRefs) {
  const paid = {
    select: { invoiceLines: { where: paidLineWhere(today, fields) } },
  } as const;
  return {
    status: true,
    dueOn: true,
    replacementEndsOn: true,
    seatEligibleOn: true,
    needsClientPaid: true,
    liabilities: {
      where: { status: 'PROPOSED' },
      select: { id: true },
      take: 1,
    },
    joining: {
      select: {
        _count: paid,
        submission: { select: { _count: paid } },
        replacementCases: {
          where: { status: 'FULFILLED' },
          select: {
            replacementJoining: {
              select: {
                _count: paid,
                submission: { select: { _count: paid } },
              },
            },
          },
          take: 1,
        },
      },
    },
  } satisfies Prisma.VendorPayoutSelect;
}

/**
 * Where a payout stands on `today`, read fresh inside the caller's transaction: approving and paying call it under the
 * payout lock so a liability proposed or an invoice voided a moment ago is seen (T-995, D-391).
 */
async function eligibilityNow(
  tx: Prisma.TransactionClient,
  id: string,
  today: string,
): Promise<CommissionResult> {
  const row = await tx.vendorPayout.findUniqueOrThrow({
    where: { id },
    select: commissionFactsSelect(today, tx.invoice.fields),
  });
  return eligibilityOf(
    {
      status: row.status,
      dueOn: fromDbDate(row.dueOn),
      replacementEndsOn: fromDbDate(row.replacementEndsOn),
      seatEligibleOn: fromDbDate(row.seatEligibleOn),
      clientPaidRequired: row.needsClientPaid,
      clientPaid: seatPaid(row.joining),
      liabilityOpen: row.liabilities.length > 0,
    },
    today,
  );
}

/** The 409 for an action that needs `ELIGIBLE` on a payout that is not (T-995, D-391). */
function notEligible(
  action: string,
  result: CommissionResult,
): ConflictException {
  const why =
    result.eligibility === 'BLOCKED'
      ? result.blockedBy
          .map((b) => VENDOR_COMMISSION_BLOCKER_LABEL[b].toLowerCase())
          .join(' and ')
      : 'its due day or replacement period has not ended';
  return new ConflictException(`This payout can't be ${action} yet: ${why}.`);
}

/**
 * What to do about a payout that is not `ELIGIBLE` when the caller gives an override reason (T-1210, D-902): only the
 * Owner may pay or approve it anyway, and the reason lands on the payout's event row. Returns the event note, or null
 * when the payout is eligible (a reason sent then is ignored). Without a reason it is the usual 409.
 */
function overrideNote(
  caller: Caller,
  action: string,
  standing: CommissionResult,
  reason: string | null | undefined,
): string | null {
  if (standing.eligibility === 'ELIGIBLE') return null;
  if (!reason) throw notEligible(action, standing);
  if (caller.role !== 'BOSS') {
    throw new ForbiddenException(
      'Only the Owner can override the eligibility check.',
    );
  }
  return `Eligibility override: ${reason}`;
}

/** The money of a placement's client invoice, whoever asks: release is a fact of the payout, not of the caller's view. */
const COLLECTION_LINE = {
  where: { archivedAt: null },
  select: {
    invoice: {
      select: { totalPaise: true, settledPaise: true, offsetPaise: true },
    },
  },
  take: 1,
} as const satisfies Prisma.Joining$invoiceLinesArgs;

/**
 * What the client's receipts release of a payout now, read inside the caller's transaction after `lockPayout`
 * (T-1711, D-2221): `releasedOf` over the placement's client invoice in force. Null when the placement has no client
 * invoice, so there is nothing to pro-rate against (a payout that waits on the client is not eligible then anyway).
 */
async function releasedNow(
  tx: Prisma.TransactionClient,
  id: string,
  locked: LockedPayout,
): Promise<number | null> {
  const row = await tx.vendorPayout.findUniqueOrThrow({
    where: { id },
    select: {
      kind: true,
      basisPoints: true,
      joining: {
        select: {
          invoiceLines: COLLECTION_LINE,
          submission: { select: { invoiceLines: COLLECTION_LINE } },
          replacementCases: replacementLines(COLLECTION_LINE),
        },
      },
    },
  });
  const line = seatLine(row.joining);
  if (!line) return null;
  return releasedOf(
    { ...locked, kind: row.kind, basisPoints: row.basisPoints },
    line.invoice,
  );
}

/**
 * The pro-rata cap (T-1711, D-2221): a payment may not take what is paid past what the client's receipts release.
 * Returns the event note to add (an Owner's override), or null when the step is within the cap. A reason already
 * spent on the eligibility override covers the cap too; otherwise only the Owner may go past it, with a reason.
 */
function releaseCapNote(
  caller: Caller,
  action: string,
  capPaise: number,
  overLimit: boolean,
  reason: string | null | undefined,
  overridden: boolean,
): string | null {
  if (!overLimit || overridden) return null;
  if (!reason) {
    throw new ConflictException(
      capPaise > 0
        ? `This payout can't be ${action} beyond what the client has paid for: ${formatRupees(capPaise)} is released so far.`
        : `This payout can't be ${action} yet: the client's receipts so far release nothing more of it.`,
    );
  }
  if (caller.role !== 'BOSS') {
    throw new ForbiddenException(
      'Only the Owner can pay beyond what the client has paid for.',
    );
  }
  return `Release override: ${reason}`;
}

/**
 * Tells the people who pay vendors (the agency's active Owners and Accounts, `VENDOR_PAYOUT_WRITE_ROLES`) that a payout
 * was approved and waits for payment (T-2064, D-2223), in the approval's transaction, never the approver. Required:
 * it asks them to act. One notice per approval; an approval taken back and given again is a new event.
 */
async function notifyApproved(
  tx: Prisma.TransactionClient,
  caller: Caller,
  id: string,
  locked: LockedPayout,
): Promise<void> {
  const ids = await audienceIds(tx, caller, {
    role: { in: [...VENDOR_PAYOUT_WRITE_ROLES] },
  });
  if (ids.length === 0) return;
  const payout = await tx.vendorPayout.findUniqueOrThrow({
    where: { id },
    select: { code: true, vendor: { select: { name: true } } },
  });
  const message = `${vendorPayoutCode(payout.code)} to ${payout.vendor.name} was approved and waits for payment: ${formatRupees(payoutOutstandingPaise(locked))} owed.`;
  await createNotifications(
    tx,
    ids.map((userId) => ({
      userId,
      kind: 'VENDOR_PAYOUT_APPROVED' as const,
      message,
    })),
  );
}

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
          offsetPaise: true,
          // The latest live receipt: the payout falls due 7 days after it (T-1651).
          payments: {
            where: { archivedAt: null },
            orderBy: { receivedOn: 'desc' },
            select: { receivedOn: true },
            take: 1,
          },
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
function payoutSelect(
  caller: Caller,
  today: string,
  fields: Prisma.InvoiceFieldRefs,
) {
  // Whether the client has paid does not depend on who asks, so it is counted apart from the caller's invoice view (T-995).
  const paid = {
    select: { invoiceLines: { where: paidLineWhere(today, fields) } },
  } as const;
  const lines = invoiceLineSelect(caller);
  return {
    id: true,
    code: true,
    vendor: {
      select: { id: true, code: true, name: true },
    },
    joining: {
      select: {
        joiningDate: true,
        invoiceLines: lines,
        _count: paid,
        submission: {
          select: {
            candidate: { select: { id: true, code: true, name: true } },
            invoiceLines: lines,
            _count: paid,
          },
        },
        replacementCases: {
          where: { status: 'FULFILLED' },
          select: {
            replacementJoining: {
              select: {
                invoiceLines: lines,
                _count: paid,
                submission: { select: { invoiceLines: lines, _count: paid } },
              },
            },
          },
          take: 1,
        },
      },
    },
    agreement: { select: { version: true } },
    kind: true,
    basisPoints: true,
    flatPaise: true,
    ctcPaise: true,
    amountPaise: true,
    adjustmentPaise: true,
    paidPaise: true,
    dueOn: true,
    replacementEndsOn: true,
    seatEligibleOn: true,
    needsClientPaid: true,
    droppedInPeriodOn: true,
    status: true,
    paidOn: true,
    method: true,
    reference: true,
    tdsPaise: true,
    vendorInvoiceNo: true,
    paidBy: { select: PERSON_SELECT },
    cancelledReason: true,
    liabilities: {
      where: { status: { not: 'REJECTED' } },
      select: {
        id: true,
        reason: true,
        status: true,
        amountPaise: true,
        clawbackPaise: true,
        recoveredAt: true,
        offsets: { select: { offsetPaise: true } },
      },
      take: 1,
    },
    // Every liability, rejected or not: the row flag follows LIABILITY_TO_RECORD_WHERE (D-926).
    _count: { select: { liabilities: true } },
    approvedAt: true,
    approvedBy: { select: PERSON_SELECT },
    heldAt: true,
    heldBy: { select: PERSON_SELECT },
    holdReason: true,
    createdAt: true,
  } satisfies Prisma.VendorPayoutSelect;
}

type PayoutRow = Prisma.VendorPayoutGetPayload<{
  select: ReturnType<typeof payoutSelect>;
}>;

/**
 * What the client's receipts release of a live payout, never below what is already paid (T-1651). A cancelled payout
 * releases nothing and a payout on hold releases nothing new (T-1729): only what is already paid stays counted.
 */
export function releasedOf(
  fields: {
    status: string;
    heldAt: Date | null;
    kind: VendorPayoutKind;
    basisPoints: number | null;
    amountPaise: number;
    adjustmentPaise: number;
    paidPaise: number;
  },
  invoice: { totalPaise: number; settledPaise: number; offsetPaise: number },
): number {
  if (fields.status === 'CANCELLED') return 0;
  if (fields.heldAt) return fields.paidPaise;
  const owed = fields.amountPaise + fields.adjustmentPaise;
  return Math.max(fields.paidPaise, releasablePaise(owed, invoice, fields));
}

function toResponse(
  row: PayoutRow,
  today: string,
  balances: ReadonlyMap<string, VendorLiabilityBalanceRow[]>,
  standing: PayoutStanding | undefined,
): VendorPayoutResponse {
  const {
    joining,
    dueOn,
    replacementEndsOn,
    seatEligibleOn,
    needsClientPaid,
    droppedInPeriodOn,
    paidOn,
    createdAt,
    approvedAt,
    heldAt,
    vendor,
    agreement,
    liabilities,
    _count: counts,
    ...fields
  } = row;
  const joiningDate = fromDbDate(joining.joiningDate);
  const dueDay = fromDbDate(dueOn);
  const replacementEnd = fromDbDate(replacementEndsOn);
  const clientPaid = seatPaid(joining);
  const liabilityOpen = liabilities[0]?.status === 'PROPOSED';
  const commission = eligibilityOf(
    {
      status: fields.status,
      dueOn: dueDay,
      replacementEndsOn: replacementEnd,
      seatEligibleOn: fromDbDate(seatEligibleOn),
      clientPaidRequired: needsClientPaid,
      clientPaid,
      liabilityOpen,
    },
    today,
  );
  const line = seatLine(joining);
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
  // A new due payout is offered the vendor's open claw-back; nothing is taken until someone nets it (T-2320, D-22320).
  const offered =
    fields.status === 'DUE'
      ? vendorOpenClawback(balances.get(vendor.id) ?? [], fields.id)
      : { openPaise: 0, liabilityId: null };
  return {
    ...fields,
    ...(standing ?? NO_STANDING),
    vendor,
    vendorOpenClawbackPaise: offered.openPaise > 0 ? offered.openPaise : null,
    openClawbackLiabilityId: offered.openPaise > 0 ? offered.liabilityId : null,
    droppedInPeriodOn: fromDbDate(droppedInPeriodOn),
    liabilityToRecord:
      droppedInPeriodOn !== null &&
      fields.status !== 'CANCELLED' &&
      counts.liabilities === 0,
    liability: liabilities[0]
      ? {
          id: liabilities[0].id,
          reason: liabilities[0].reason,
          status: liabilities[0].status,
          amountPaise: liabilities[0].amountPaise,
          clawbackOpenPaise: openClawbackPaise(liabilities[0]),
        }
      : null,
    agreementVersion: agreement?.version ?? null,
    candidate: joining.submission.candidate,
    joiningDate,
    dueOn: dueDay,
    paidOn: fromDbDate(paidOn),
    invoice,
    outstandingPaise:
      fields.status === 'CANCELLED' ? 0 : payoutOutstandingPaise(fields),
    releasedPaise: line
      ? releasedOf({ ...fields, heldAt }, line.invoice)
      : null,
    receiptDueOn: line?.invoice.payments[0]
      ? receiptDueOn(fromDbDate(line.invoice.payments[0].receivedOn))
      : null,
    replacementEndsOn: replacementEnd,
    replacementOverFrom: replacementOverFromOf(replacementEnd),
    ...commission,
    approval: approvalOf(
      {
        status: fields.status,
        eligible: commission.eligibility === 'ELIGIBLE',
        approved: approvedAt !== null,
        held: heldAt !== null,
      },
      today,
    ),
    approvedAt: approvedAt?.toISOString() ?? null,
    heldAt: heldAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
  };
}

/**
 * The approved, unrecovered liabilities of the vendors of the `DUE` rows given, in the caller's payout scope (so a
 * claw-back the caller could not net is never offered), oldest first, keyed by vendor (T-2320, D-22320).
 */
async function openBalances(
  db: Pick<PrismaService, 'vendorPayoutLiability'>,
  caller: Caller,
  rows: readonly PayoutRow[],
): Promise<Map<string, VendorLiabilityBalanceRow[]>> {
  const vendorIds = [
    ...new Set(rows.filter((r) => r.status === 'DUE').map((r) => r.vendor.id)),
  ];
  const byVendor = new Map<string, VendorLiabilityBalanceRow[]>();
  if (vendorIds.length === 0) return byVendor;
  const found = await db.vendorPayoutLiability.findMany({
    where: {
      status: 'APPROVED',
      recoveredAt: null,
      clawbackPaise: { gt: 0 },
      payout: {
        AND: [{ vendorId: { in: vendorIds } }, vendorPayoutScope(caller)],
      },
    },
    select: {
      id: true,
      payoutId: true,
      clawbackPaise: true,
      recoveredAt: true,
      offsets: { select: { offsetPaise: true } },
      payout: { select: { vendorId: true } },
    },
    orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }],
    take: 500,
  });
  for (const { payout, ...row } of found) {
    const list = byVendor.get(payout.vendorId) ?? [];
    list.push(row);
    byVendor.set(payout.vendorId, list);
  }
  return byVendor;
}

/**
 * Vendor payouts as staff read and settle them (T-702, T-514, D-100; part payments and adjustments T-852, D-255): the Owner and Accounts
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
    const today = indiaDay(now);
    const fields = this.prisma.invoice.fields;
    const filters: Prisma.VendorPayoutWhereInput[] = [
      vendorPayoutScope(caller),
    ];
    if (query.vendorId) filters.push({ vendorId: query.vendorId });
    if (query.joiningId) filters.push({ joiningId: query.joiningId });
    if (query.candidateId) {
      filters.push({
        joining: { submission: { candidateId: query.candidateId } },
      });
    }
    if (query.eligibility) {
      filters.push(eligibilityWhere(query.eligibility, today, fields));
    }
    if (query.approval) {
      filters.push(approvalWhere(query.approval, today, fields));
    }
    if (query.status) filters.push({ status: query.status });
    if (query.liabilityToRecord) filters.push(LIABILITY_TO_RECORD_WHERE);
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { vendor: { name: contains } },
          { joining: { submission: { candidate: { name: contains } } } },
          { payments: { some: { reference: contains, reversedAt: null } } },
        ],
      });
    }
    const [rows, total, totals, commission, approvals, standings] =
      await this.prisma.$transaction(async (tx) => {
        if (query.bucket) {
          filters.push(
            await payoutBucketWhere(
              tx,
              vendorPayoutScope(caller),
              query.bucket,
              today,
            ),
          );
        }
        const where: Prisma.VendorPayoutWhereInput = { AND: filters };
        const [page, ...sums] = await Promise.all([
          tx.vendorPayout.findMany({
            where,
            select: payoutSelect(caller, today, fields),
            orderBy: [{ dueOn: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.vendorPayout.count({ where }),
          payoutTotals(tx, where),
          commissionTotals(tx, where, today, fields),
          approvalTotals(tx, where, today, fields),
        ]);
        const read = await readPayoutStandings(
          tx,
          vendorPayoutScope(caller),
          page.map((row) => row.id),
          today,
        );
        return [page, ...sums, read] as const;
      }, READ_TRANSACTION);
    const balances = await openBalances(this.prisma, caller, rows);
    return {
      items: rows.map((row) =>
        toResponse(row, today, balances, standings.get(row.id)),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totals,
      commission,
      approvals,
    };
  }

  /**
   * Records one payment against a `DUE` payout (T-514, T-852, D-255): by default what is still owed,
   * or `amountPaise` of it (a part payment; the payout stays `DUE`). The payout row is locked first,
   * so two payments at once can never pay more than is owed. The payment that makes the payments
   * equal what the payout owes marks it `PAID` and copies its date, method and reference onto the
   * payout, with the TDS of every payment added up.
   * 404 outside the caller's scope, 400 for a date in the future or before the joining date, an amount over
   * what is owed or TDS over the amount, 409 when it is paid or cancelled (also a moment ago).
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
        code: true,
        vendorId: true,
        joining: {
          select: {
            joiningDate: true,
            submission: { select: { candidate: { select: { name: true } } } },
          },
        },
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
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockPayout(tx, id);
      if (locked.status !== 'DUE') throw new ConflictException(PAYOUT_CHANGED);
      // No money goes to a vendor whose review is not approved (T-846, D-295).
      await assertVendorApproved(tx, payout.vendorId);
      // No payment without approval, and none on a hold (T-850, D-326).
      if (locked.heldAt) {
        throw new ConflictException(
          'This payout is on hold. Release the hold before paying it.',
        );
      }
      if (!locked.approvedAt) {
        throw new ConflictException(
          'This payout is not approved yet. Approve it before paying it.',
        );
      }
      // An approval does not outlive its grounds: a liability proposed or an invoice voided since is seen here (D-391).
      const standing = await eligibilityNow(tx, id, today);
      const override = overrideNote(
        caller,
        'paid',
        standing,
        dto.overrideReason,
      );
      const owed = payoutOutstandingPaise(locked);
      if (owed <= 0) {
        throw new BadRequestException('Nothing is owed on this payout.');
      }
      // Pro rata (T-1711, D-2221): no more than the client's receipts release, read under the lock.
      const released = await releasedNow(tx, id, locked);
      const capPaise =
        released === null
          ? owed
          : Math.min(owed, Math.max(0, released - locked.paidPaise));
      const amountPaise = dto.amountPaise ?? (capPaise > 0 ? capPaise : owed);
      if (amountPaise > owed) {
        throw new BadRequestException(
          `The payment can't be more than the ${formatRupees(owed)} still owed on this payout.`,
        );
      }
      const capNote = releaseCapNote(
        caller,
        'paid',
        capPaise,
        amountPaise > capPaise,
        dto.overrideReason,
        override !== null,
      );
      const tdsPaise = dto.tdsPaise ?? 0;
      if (tdsPaise > amountPaise) {
        throw new BadRequestException(
          `The TDS can't be more than the payment of ${formatRupees(amountPaise)}.`,
        );
      }
      const payment = await tx.vendorPayoutPayment.create({
        data: {
          payoutId: id,
          amountPaise,
          tdsPaise,
          paidOn: toDbDate(dto.paidOn),
          method: dto.method,
          reference: dto.reference ?? null,
          vendorInvoiceNo: dto.vendorInvoiceNo ?? null,
          paidById: caller.id,
        },
        select: { id: true },
      });
      // The vendor's portal notice of this payment (T-2342, D-22342): one per payment, never the reference or a note.
      await createVendorNotifications(tx, [
        {
          vendorId: payout.vendorId,
          kind: 'VENDOR_PORTAL_PAYOUT_PAID',
          documentKey: vendorPayoutPaidKey(payment.id),
          message: vendorPayoutPaidMessage(
            amountPaise,
            dto.paidOn,
            payout.code,
            payout.joining.submission.candidate.name,
          ),
        },
      ]);
      const paidPaise = locked.paidPaise + amountPaise;
      const settled = paidPaise === locked.amountPaise + locked.adjustmentPaise;
      let data: Prisma.VendorPayoutUncheckedUpdateInput = { paidPaise };
      if (settled) {
        const tds = await tx.vendorPayoutPayment.aggregate({
          where: { payoutId: id, reversedAt: null },
          _sum: { tdsPaise: true },
        });
        data = {
          paidPaise,
          status: 'PAID',
          paidOn: toDbDate(dto.paidOn),
          method: dto.method,
          reference: dto.reference ?? null,
          tdsPaise: tds._sum.tdsPaise ?? 0,
          vendorInvoiceNo: dto.vendorInvoiceNo ?? null,
          paidById: caller.id,
        };
      }
      // Only a payout still due changes, so a cancel racing this one is a 409.
      await tx.vendorPayout.update({
        where: { id },
        data,
        select: { id: true },
      });
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: id,
          kind: settled ? 'PAID' : 'PART_PAID',
          fromStatus: 'DUE',
          toStatus: settled ? 'PAID' : 'DUE',
          note: settled
            ? (override ?? capNote)
            : [
                `${formatRupees(amountPaise)}${dto.reference ? `, ref ${dto.reference}` : ''}`,
                override ?? capNote,
              ]
                .filter(Boolean)
                .join('. '),
          byId: caller.id,
        },
        select: { id: true },
      });
    });
    return this.findOne(caller, id, today);
  }

  /**
   * Reverses one payment (D-100: a mistake is reversed and recorded again; T-852, D-255): the latest
   * payment in force, or the one `paymentId` names. It stays on record with who and why and counts for
   * nothing. A `PAID` payout is `DUE` again with its summary cleared. When nothing remains paid and the
   * candidate is no longer at Joined (they left after the payment), the payout is cancelled instead
   * of owed, as leaving Joined does to a payout still due. The submission row is locked first, then
   * the payout row (the order a stage move takes), so a stage move at the same moment either is seen
   * here or sees the payout due again. The vendor gets one portal notice of the reversal (T-2508).
   * 404 outside the caller's scope or for another payout's payment, 409 when there is no payment in force
   * (also when reversed a moment ago).
   */
  async reverse(
    caller: Caller,
    id: string,
    reason: string,
    now: Date = new Date(),
    paymentId?: string | null,
  ): Promise<VendorPayoutResponse> {
    const payout = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id }, vendorPayoutScope(caller)] },
      select: {
        status: true,
        paidPaise: true,
        joiningId: true,
        joining: { select: { submissionId: true } },
      },
    });
    if (!payout) throw new NotFoundException(NOT_FOUND);
    if (payout.status === 'CANCELLED' || payout.paidPaise === 0) {
      throw new ConflictException(
        'This payout is not paid, so there is no payment to reverse.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. A stage move updates the same row.
      await tx.$queryRaw`
        SELECT "id" FROM "submissions"
        WHERE "id" = ${payout.joining.submissionId} FOR UPDATE`;
      const locked = await lockPayout(tx, id);
      const payment = await tx.vendorPayoutPayment.findFirst({
        where: paymentId
          ? { id: paymentId, payoutId: id }
          : { payoutId: id, reversedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, amountPaise: true, reversedAt: true },
      });
      if (!payment) {
        if (paymentId)
          throw new NotFoundException('This payment was not found.');
        throw new ConflictException(PAYOUT_CHANGED);
      }
      if (payment.reversedAt) {
        throw new ConflictException('This payment is already reversed.');
      }
      // A claw-back still to recover rests on money that was paid (T-851, D-352): reversing a payment would leave it
      // claiming money that never left, so recover or settle it first.
      const openClawback = await tx.vendorPayoutLiability.findFirst({
        where: {
          payoutId: id,
          status: 'APPROVED',
          recoveredAt: null,
          clawbackPaise: { gt: 0 },
        },
        select: { id: true },
      });
      if (openClawback) {
        throw new ConflictException(
          'This payout has a claw-back still to recover. Mark it recovered before reversing a payment.',
        );
      }
      const marked = await tx.vendorPayoutPayment.updateMany({
        where: { id: payment.id, reversedAt: null },
        data: {
          reversedAt: new Date(),
          reversedById: caller.id,
          reversalReason: reason,
        },
      });
      if (marked.count === 0) throw new ConflictException(PAYOUT_CHANGED);
      const paidPaise = locked.paidPaise - payment.amountPaise;
      // An approval covers one payment: a paid payout coming back to DUE needs a fresh approval (T-850, D-326).
      const revokeApproval = locked.status === 'PAID' && !!locked.approvedAt;
      const { count } = await tx.vendorPayout.updateMany({
        where: { id, status: locked.status, paidPaise: locked.paidPaise },
        data: {
          paidPaise,
          status: 'DUE',
          paidOn: null,
          method: null,
          reference: null,
          tdsPaise: null,
          vendorInvoiceNo: null,
          paidById: null,
          ...(revokeApproval ? { approvedAt: null, approvedById: null } : {}),
        },
      });
      if (count === 0) throw new ConflictException(PAYOUT_CHANGED);
      const reversal = await tx.vendorPayoutEvent.create({
        data: {
          payoutId: id,
          kind: paidPaise === 0 ? 'REVERSED' : 'PART_REVERSED',
          fromStatus: locked.status,
          toStatus: 'DUE',
          note: reason,
          byId: caller.id,
        },
        select: { id: true },
      });
      if (revokeApproval) {
        await tx.vendorPayoutEvent.create({
          data: {
            payoutId: id,
            kind: 'APPROVAL_REVOKED',
            fromStatus: 'DUE',
            toStatus: 'DUE',
            note: 'The payment was reversed, so its approval is used up.',
            byId: caller.id,
          },
          select: { id: true },
        });
      }
      const cancelled =
        paidPaise === 0 &&
        (await tx.joining.count({
          where: { AND: [{ id: payout.joiningId }, JOINED_JOINING] },
        })) === 0;
      // The vendor was told of the payment, so it is told of the reversal too, in the same transaction (T-2508); never the reason.
      await notifyVendorPayoutChange(tx, id, {
        kind: 'PAYMENT_REVERSED',
        eventId: reversal.id,
        amountPaise: payment.amountPaise,
        cancelled,
      });
      if (!cancelled) return;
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
   * Adds a signed adjustment to a `DUE` payout (T-852, F-119, D-255): what it owes becomes the amount plus
   * every adjustment. The payout row is locked first, and what is owed must stay above what is paid
   * (reverse a payment first to go lower). A paid payout is not adjusted: reverse its payment first.
   * 404 outside the caller's scope, 400 when owed would reach what is paid or pass the limit, 409 when
   * the payout is paid or cancelled.
   */
  async adjust(
    caller: Caller,
    id: string,
    dto: AdjustPayoutDto,
    now: Date = new Date(),
  ): Promise<VendorPayoutResponse> {
    const payout = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id }, vendorPayoutScope(caller)] },
      select: { status: true },
    });
    if (!payout) throw new NotFoundException(NOT_FOUND);
    if (payout.status !== 'DUE') {
      throw new ConflictException(
        payout.status === 'PAID'
          ? 'This payout is paid, so it is not adjusted. Reverse the payment first.'
          : "This payout is cancelled, so it can't be adjusted.",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockPayout(tx, id);
      if (locked.status !== 'DUE') throw new ConflictException(PAYOUT_CHANGED);
      const adjustmentPaise = locked.adjustmentPaise + dto.amountPaise;
      const owes = locked.amountPaise + adjustmentPaise;
      if (owes <= locked.paidPaise) {
        throw new BadRequestException(
          `This adjustment would leave ${formatRupees(Math.max(owes, 0))} owed, which is not more than the ${formatRupees(locked.paidPaise)} already paid. Reverse a payment first.`,
        );
      }
      if (owes > MAX_PAYOUT_PAISE) {
        throw new BadRequestException('The payout would be too large.');
      }
      await tx.vendorPayoutAdjustment.create({
        data: {
          payoutId: id,
          amountPaise: dto.amountPaise,
          reason: dto.reason,
          byId: caller.id,
        },
        select: { id: true },
      });
      // What was approved is not what is owed any more, so the approval is taken back (T-850, D-326).
      await tx.vendorPayout.update({
        where: { id },
        data: { adjustmentPaise, approvedAt: null, approvedById: null },
        select: { id: true },
      });
      if (locked.approvedAt) {
        await tx.vendorPayoutEvent.create({
          data: {
            payoutId: id,
            kind: 'APPROVAL_REVOKED',
            fromStatus: 'DUE',
            toStatus: 'DUE',
            note: 'The amount owed changed by an adjustment.',
            byId: caller.id,
          },
          select: { id: true },
        });
      }
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: id,
          kind: 'ADJUSTED',
          fromStatus: 'DUE',
          toStatus: 'DUE',
          note: `${dto.amountPaise < 0 ? '-' : '+'}${formatRupees(Math.abs(dto.amountPaise))}: ${dto.reason}`,
          byId: caller.id,
        },
        select: { id: true },
      });
    });
    return this.findOne(caller, id, indiaDay(now));
  }

  /** The payments and adjustments of one payout in the caller's scope, oldest first; 404 outside it. */
  async ledger(
    caller: Caller,
    id: string,
  ): Promise<VendorPayoutLedgerResponse> {
    const receiptLines = {
      where: { archivedAt: null, invoice: invoiceScope(caller) },
      select: {
        invoice: {
          select: {
            totalPaise: true,
            offsetPaise: true,
            payments: {
              where: { archivedAt: null },
              select: { receivedOn: true, amountPaise: true, tdsPaise: true },
            },
          },
        },
      },
      take: 1,
    } satisfies Prisma.Joining$invoiceLinesArgs;
    const payout = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id }, vendorPayoutScope(caller)] },
      select: {
        status: true,
        kind: true,
        basisPoints: true,
        amountPaise: true,
        adjustmentPaise: true,
        joining: {
          select: {
            invoiceLines: receiptLines,
            submission: { select: { invoiceLines: receiptLines } },
          },
        },
        payments: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            amountPaise: true,
            tdsPaise: true,
            paidOn: true,
            method: true,
            reference: true,
            vendorInvoiceNo: true,
            paidBy: { select: PERSON_SELECT },
            createdAt: true,
            reversedAt: true,
            reversedBy: { select: PERSON_SELECT },
            reversalReason: true,
          },
        },
        liabilities: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: LIABILITY_SELECT,
        },
        adjustments: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            amountPaise: true,
            reason: true,
            by: { select: PERSON_SELECT },
            createdAt: true,
          },
        },
      },
    });
    if (!payout) throw new NotFoundException(NOT_FOUND);
    const line =
      payout.joining.invoiceLines[0] ??
      payout.joining.submission.invoiceLines[0];
    return {
      releases:
        line && payout.status !== 'CANCELLED'
          ? releaseSchedule(
              payout.amountPaise + payout.adjustmentPaise,
              line.invoice,
              line.invoice.payments.map((p) => ({
                receivedOn: fromDbDate(p.receivedOn) as string,
                paise: p.amountPaise + p.tdsPaise,
              })),
              payout,
            )
          : [],
      liabilities: payout.liabilities.map(liabilityResponse),
      payments: payout.payments.map((p) => ({
        ...p,
        paidOn: fromDbDate(p.paidOn) as string,
        createdAt: p.createdAt.toISOString(),
        reversedAt: p.reversedAt?.toISOString() ?? null,
      })),
      adjustments: payout.adjustments.map((a) => ({
        ...a,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Cancels a `DUE` payout by hand (T-765, D-100: an early leaver still at Joined): it is no longer
   * owed, keeps the reason, and a CANCELLED event records who and why. A payout with a payment is never
   * cancelled (recovery happens outside the system); reverse its payments first if it was a mistake.
   * 404 outside the caller's scope, 409 when it is paid, part paid or cancelled (also when that happened
   * a moment ago: a payment, a cancel or a stage move racing this one).
   */
  async cancel(
    caller: Caller,
    id: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<VendorPayoutResponse> {
    const payout = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id }, vendorPayoutScope(caller)] },
      select: { status: true, paidPaise: true },
    });
    if (!payout) throw new NotFoundException(NOT_FOUND);
    if (payout.status === 'PAID' || payout.paidPaise > 0) {
      throw new ConflictException(
        "This payout has a payment, so it can't be cancelled. Reverse the payments first.",
      );
    }
    if (payout.status === 'CANCELLED') {
      throw new ConflictException('This payout is already cancelled.');
    }
    await this.prisma.$transaction(async (tx) => {
      // Only a payout still due and unpaid changes, so a payment or a second cancel racing this one is a 409.
      const { count } = await tx.vendorPayout.updateMany({
        where: { id, status: 'DUE', paidPaise: 0 },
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

  /** Approves a payout whose due day has come for payment (T-850, F-117, D-325, D-326). */
  approve(
    caller: Caller,
    id: string,
    now: Date = new Date(),
    dto: ApprovePayoutDto = new ApprovePayoutDto(),
  ) {
    return this.approvalStep(
      caller,
      id,
      'APPROVED',
      null,
      now,
      dto.overrideReason,
    );
  }

  /** Takes an approval back, with a reason (T-850). */
  revokeApproval(
    caller: Caller,
    id: string,
    dto: PayoutApprovalReasonDto,
    now: Date = new Date(),
  ) {
    return this.approvalStep(caller, id, 'APPROVAL_REVOKED', dto.reason, now);
  }

  /** Puts a payout on hold, with a reason; payment is refused until it is released and approved again (T-850). */
  hold(
    caller: Caller,
    id: string,
    dto: PayoutApprovalReasonDto,
    now: Date = new Date(),
  ) {
    return this.approvalStep(caller, id, 'HELD', dto.reason, now);
  }

  /** Lifts a hold; the payout is then eligible or pending again, never approved (T-850). */
  release(caller: Caller, id: string, now: Date = new Date()) {
    return this.approvalStep(caller, id, 'RELEASED', null, now);
  }

  /**
   * One approval step on a `DUE` payout (T-850, D-325): the payout row is locked, the rule for the step is checked on
   * what is locked, the approval or hold columns change and one `vendor_payout_events` row records who, when and why,
   * in one transaction. 404 outside the caller's scope, 409 for a paid or cancelled payout or a step the state does
   * not allow (also when it moved a moment ago).
   */
  private async approvalStep(
    caller: Caller,
    id: string,
    kind: 'APPROVED' | 'APPROVAL_REVOKED' | 'HELD' | 'RELEASED',
    reason: string | null,
    now: Date,
    overrideReason?: string | null,
  ): Promise<VendorPayoutResponse> {
    const today = indiaDay(now);
    const payout = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id }, vendorPayoutScope(caller)] },
      select: { status: true },
    });
    if (!payout) throw new NotFoundException(NOT_FOUND);
    if (payout.status !== 'DUE') {
      throw new ConflictException(
        payout.status === 'PAID'
          ? 'This payout is paid, so it needs no approval.'
          : 'This payout is cancelled, so it needs no approval.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockPayout(tx, id);
      if (locked.status !== 'DUE') throw new ConflictException(PAYOUT_CHANGED);
      let data: Prisma.VendorPayoutUncheckedUpdateInput;
      let note = reason;
      switch (kind) {
        case 'APPROVED': {
          if (locked.heldAt) {
            throw new ConflictException(
              'This payout is on hold. Release the hold first.',
            );
          }
          if (locked.approvedAt) {
            throw new ConflictException('This payout is already approved.');
          }
          const standing = await eligibilityNow(tx, id, today);
          note = overrideNote(caller, 'approved', standing, overrideReason);
          // Nothing to approve while the receipts release nothing beyond what is paid (T-1711, D-2221).
          const released = await releasedNow(tx, id, locked);
          note ??= releaseCapNote(
            caller,
            'approved',
            0,
            released !== null && released <= locked.paidPaise,
            overrideReason,
            false,
          );
          data = { approvedAt: now, approvedById: caller.id };
          break;
        }
        case 'APPROVAL_REVOKED':
          if (!locked.approvedAt) {
            throw new ConflictException('This payout is not approved.');
          }
          data = { approvedAt: null, approvedById: null };
          break;
        case 'HELD':
          if (locked.heldAt) {
            throw new ConflictException('This payout is already on hold.');
          }
          data = {
            approvedAt: null,
            approvedById: null,
            heldAt: now,
            heldById: caller.id,
            holdReason: reason,
          };
          break;
        case 'RELEASED':
          if (!locked.heldAt) {
            throw new ConflictException('This payout is not on hold.');
          }
          data = { heldAt: null, heldById: null, holdReason: null };
          break;
      }
      await tx.vendorPayout.update({
        where: { id },
        data,
        select: { id: true },
      });
      await tx.vendorPayoutEvent.create({
        data: {
          payoutId: id,
          kind,
          fromStatus: 'DUE',
          toStatus: 'DUE',
          note,
          byId: caller.id,
        },
        select: { id: true },
      });
      if (kind === 'APPROVED') await notifyApproved(tx, caller, id, locked);
    });
    return this.findOne(caller, id, today);
  }

  /** A payout in the caller's scope, or 404; the re-read after a write. */
  private async findOne(
    caller: Caller,
    id: string,
    today: string,
  ): Promise<VendorPayoutResponse> {
    const row = await this.prisma.vendorPayout.findFirst({
      where: { AND: [{ id }, vendorPayoutScope(caller)] },
      select: payoutSelect(caller, today, this.prisma.invoice.fields),
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const [balances, standings] = await Promise.all([
      openBalances(this.prisma, caller, [row]),
      readPayoutStandings(this.prisma, vendorPayoutScope(caller), [id], today),
    ]);
    return toResponse(row, today, balances, standings.get(id));
  }
}
