import { StatCard } from "@/components/patterns/stat-card";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";

/** What the API sends as `totals` on a payout list (`VendorPayoutTotals`); every number is the API's. */
export type PayoutTotals = { dueCount: number; duePaise: number; paidCount: number; paidPaise: number; nextDueOn: string | null };

/**
 * Three tiles over a vendor's payouts (T-702, D-100): what is due, what is paid, and the next due day.
 * Used by the vendor's sheet on the Vendors page and by the vendor portal. No `totals` shows the
 * loading skeletons; `error` the "can't load" note.
 */
export function PayoutTiles({ totals, error }: { totals?: PayoutTotals; error?: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <StatCard label={totals ? `Due (${totals.dueCount})` : "Due"} value={totals && formatPaise(totals.duePaise)} error={error} />
      <StatCard label={totals ? `Paid (${totals.paidCount})` : "Paid"} value={totals && formatPaise(totals.paidPaise)} error={error} />
      <StatCard label="Next due on" value={totals && (totals.nextDueOn ? formatBusinessDate(totals.nextDueOn) : "—")} error={error} />
    </div>
  );
}
