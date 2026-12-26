import type { Prisma } from '../generated/prisma/client.js';
import { fromDbDate } from '../common/date-only.js';
import { approvalWhere, eligibilityWhere } from './commission-engine.js';
import type {
  VendorPayoutApprovals,
  VendorPayoutCommission,
  VendorPayoutTotals,
} from './dto/vendor-payout.response.js';

type Sums = {
  amountPaise: number | null;
  adjustmentPaise: number | null;
  paidPaise: number | null;
};

/** Owed over a group of payouts: amounts plus adjustments less payments. */
function owedOf(sum: Sums): number {
  return (
    (sum.amountPaise ?? 0) + (sum.adjustmentPaise ?? 0) - (sum.paidPaise ?? 0)
  );
}

type Db = Pick<Prisma.TransactionClient, 'vendorPayout'>;

/**
 * What is owed and what has been paid over the payouts `where` matches (T-702, D-100, T-852, D-255):
 * the `DUE` rows' count and what is still owed on them (amount plus adjustments less payments, the one
 * definition of "owed to a vendor"), the count of `PAID` rows, the payments in force on `DUE` and `PAID`
 * rows (gross, before TDS), and the earliest due day of the `DUE` ones. A cancelled payout counts in
 * none. Database sums, never added up from a page.
 */
export async function payoutTotals(
  db: Db,
  where: Prisma.VendorPayoutWhereInput,
): Promise<VendorPayoutTotals> {
  const groups = await db.vendorPayout.groupBy({
    by: ['status'],
    where,
    _count: { _all: true },
    _sum: { amountPaise: true, adjustmentPaise: true, paidPaise: true },
    _min: { dueOn: true },
  });
  const due = groups.find((g) => g.status === 'DUE');
  const paid = groups.find((g) => g.status === 'PAID');
  return {
    dueCount: due?._count._all ?? 0,
    duePaise: due ? owedOf(due._sum) : 0,
    paidCount: paid?._count._all ?? 0,
    paidPaise: (due?._sum.paidPaise ?? 0) + (paid?._sum.paidPaise ?? 0),
    nextDueOn: due?._min.dueOn ? fromDbDate(due._min.dueOn) : null,
  };
}

/** Owed and paid for each of some vendors, for the vendors list; a vendor with no payout has no entry. */
export async function payoutTotalsByVendor(
  db: Db,
  vendorIds: string[],
): Promise<Map<string, Omit<VendorPayoutTotals, 'nextDueOn'>>> {
  const totals = new Map<string, Omit<VendorPayoutTotals, 'nextDueOn'>>();
  if (vendorIds.length === 0) return totals;
  const groups = await db.vendorPayout.groupBy({
    by: ['vendorId', 'status'],
    where: { vendorId: { in: vendorIds }, status: { in: ['DUE', 'PAID'] } },
    _count: { _all: true },
    _sum: { amountPaise: true, adjustmentPaise: true, paidPaise: true },
  });
  for (const group of groups) {
    const entry = totals.get(group.vendorId) ?? {
      dueCount: 0,
      duePaise: 0,
      paidCount: 0,
      paidPaise: 0,
    };
    if (group.status === 'DUE') {
      entry.dueCount = group._count._all;
      entry.duePaise = owedOf(group._sum);
    } else {
      entry.paidCount = group._count._all;
    }
    entry.paidPaise += group._sum.paidPaise ?? 0;
    totals.set(group.vendorId, entry);
  }
  return totals;
}

/**
 * What the `DUE` payouts `where` matches can be paid now, what is coming and what is blocked (T-849, D-297; T-995,
 * D-390), each with what is still owed on it. Database sums over the same `eligibilityWhere` the list filter uses, so
 * the tiles, the filter and `eligibilityOf` cannot differ.
 */
export async function commissionTotals(
  db: Db,
  where: Prisma.VendorPayoutWhereInput,
  today: string,
  fields: Prisma.InvoiceFieldRefs,
  seatPaid: readonly string[],
): Promise<VendorPayoutCommission> {
  const [eligible, upcoming, blocked] = await Promise.all(
    (['ELIGIBLE', 'NOT_YET_DUE', 'BLOCKED'] as const).map((state) =>
      db.vendorPayout.aggregate({
        where: {
          AND: [where, eligibilityWhere(state, today, fields, seatPaid)],
        },
        _count: { _all: true },
        _sum: { amountPaise: true, adjustmentPaise: true, paidPaise: true },
      }),
    ),
  );
  return {
    eligibleCount: eligible._count._all,
    eligiblePaise: owedOf(eligible._sum),
    upcomingCount: upcoming._count._all,
    upcomingPaise: owedOf(upcoming._sum),
    blockedCount: blocked._count._all,
    blockedPaise: owedOf(blocked._sum),
  };
}

/**
 * What the payouts `where` matches come to by approval state (T-850, D-325): count and still owed for each of
 * pending, eligible, approved and held. Database sums over the same matches as the list.
 */
export async function approvalTotals(
  db: Db,
  where: Prisma.VendorPayoutWhereInput,
  today: string,
  fields: Prisma.InvoiceFieldRefs,
  seatPaid: readonly string[],
): Promise<VendorPayoutApprovals> {
  const [pending, eligible, approved, held] = await Promise.all(
    (['PENDING', 'ELIGIBLE', 'APPROVED', 'HELD'] as const).map((state) =>
      db.vendorPayout.aggregate({
        where: { AND: [where, approvalWhere(state, today, fields, seatPaid)] },
        _count: { _all: true },
        _sum: { amountPaise: true, adjustmentPaise: true, paidPaise: true },
      }),
    ),
  );
  return {
    pendingCount: pending._count._all,
    pendingPaise: owedOf(pending._sum),
    eligibleCount: eligible._count._all,
    eligiblePaise: owedOf(eligible._sum),
    approvedCount: approved._count._all,
    approvedPaise: owedOf(approved._sum),
    heldCount: held._count._all,
    heldPaise: owedOf(held._sum),
  };
}
