import type { VendorPayoutBucket } from '@fa/shared';
import { toDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * The dashboard card's four payout counts (T-2311, FLOW-050; `VENDOR_PAYOUT_BUCKETS`, each also the `bucket` filter of
 * `GET /vendor-payouts`). The `where` of one bucket on `today` (`YYYY-MM-DD`), the one definition behind the overview counts and the list
 * filter, so a count drills down to exactly its rows. Pending approval: `DUE`, not approved, not held (the approval
 * states `PENDING` and `ELIGIBLE`). Due: `DUE`, not held, due day today or later. Overdue: `DUE`, not held, due day
 * passed (the payout's own due day, the day `VENDOR_PAYOUT_OVERDUE` waits for). Released: `PAID`.
 */
export function payoutBucketWhere(
  bucket: VendorPayoutBucket,
  today: string,
): Prisma.VendorPayoutWhereInput {
  const day = toDbDate(today);
  switch (bucket) {
    case 'PENDING_APPROVAL':
      return { status: 'DUE', approvedAt: null, heldAt: null };
    case 'DUE':
      return { status: 'DUE', heldAt: null, dueOn: { gte: day } };
    case 'OVERDUE':
      return { status: 'DUE', heldAt: null, dueOn: { lt: day } };
    case 'RELEASED':
      return { status: 'PAID' };
  }
}
