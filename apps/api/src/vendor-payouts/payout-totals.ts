import type { Prisma } from '../generated/prisma/client.js';
import { fromDbDate } from '../common/date-only.js';
import type { VendorPayoutTotals } from './dto/vendor-payout.response.js';

type Db = Pick<Prisma.TransactionClient, 'vendorPayout'>;

/**
 * What is owed and what has been paid over the payouts `where` matches (T-702, D-100): the `DUE`
 * rows' count and sum (the one definition of "owed to a vendor"), the `PAID` rows' count and sum,
 * and the earliest due day of the `DUE` ones. A cancelled payout counts in neither. Database
 * sums, never added up from a page.
 */
export async function payoutTotals(
  db: Db,
  where: Prisma.VendorPayoutWhereInput,
): Promise<VendorPayoutTotals> {
  const groups = await db.vendorPayout.groupBy({
    by: ['status'],
    where,
    _count: { _all: true },
    _sum: { amountPaise: true },
    _min: { dueOn: true },
  });
  const due = groups.find((g) => g.status === 'DUE');
  const paid = groups.find((g) => g.status === 'PAID');
  return {
    dueCount: due?._count._all ?? 0,
    duePaise: due?._sum.amountPaise ?? 0,
    paidCount: paid?._count._all ?? 0,
    paidPaise: paid?._sum.amountPaise ?? 0,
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
    _sum: { amountPaise: true },
  });
  for (const group of groups) {
    const entry = totals.get(group.vendorId) ?? {
      dueCount: 0,
      duePaise: 0,
      paidCount: 0,
      paidPaise: 0,
    };
    const paise = group._sum.amountPaise ?? 0;
    if (group.status === 'DUE') {
      entry.dueCount = group._count._all;
      entry.duePaise = paise;
    } else {
      entry.paidCount = group._count._all;
      entry.paidPaise = paise;
    }
    totals.set(group.vendorId, entry);
  }
  return totals;
}
