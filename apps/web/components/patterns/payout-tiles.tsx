import { StatCard } from "@/components/patterns/stat-card";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";

/** What the API sends as `totals` on a payout list (`VendorPayoutTotals`); every number is the API's. */
export type PayoutTotals = { dueCount: number; duePaise: number; paidCount: number; paidPaise: number; nextDueOn: string | null };

/**
 * Three tiles over a vendor's payouts (T-702, D-100): what is due, what is paid, and the next due day.
 * Used by the vendor's sheet on the Vendors page and by the vendor portal. No `totals` shows the
 * loading skeletons; `error` the "can't load" note. With `today` (the portal's earnings `asOf`, T-2412) an
 * earliest due day already passed reads "Due since", like the rows, never "Next due on" a past day.
 */
export function PayoutTiles({ totals, error, today }: { totals?: PayoutTotals; error?: boolean; today?: string }) {
  const passed = today !== undefined && totals?.nextDueOn != null && totals.nextDueOn < today;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <StatCard label={totals ? `Due (${totals.dueCount})` : "Due"} value={totals && formatPaise(totals.duePaise)} error={error} />
      <StatCard label={totals ? `Paid (${totals.paidCount})` : "Paid"} value={totals && formatPaise(totals.paidPaise)} error={error} />
      <StatCard label={passed ? "Due since" : "Next due on"} value={totals && (totals.nextDueOn ? formatBusinessDate(totals.nextDueOn) : "—")} error={error} />
    </div>
  );
}
