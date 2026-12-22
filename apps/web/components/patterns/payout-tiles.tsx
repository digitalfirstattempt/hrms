import { StatCard } from "@/components/patterns/stat-card";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";

/** What the API sends as `totals` on a payout list (`VendorPayoutTotals`); every number is the API's. */
export type PayoutTotals = { dueCount: number; duePaise: number; paidCount: number; paidPaise: number; nextDueOn: string | null };

/**
 * Three tiles over a vendor's payouts (T-702, D-100): what is not paid yet, what is paid, and the earliest due day by the
 * terms. Used by staff's vendor, candidate and Payments pages and by the vendor portal. The open amount is "Unpaid", not
 * "Due": it includes payouts that wait for the client or are on hold (T-2507; each row's `bucket` says which). "Paid so far"
 * counts part payments, so only its hint counts payouts, those paid in full (T-2508). No `totals` shows the loading skeletons; `error` the "can't load" note.
 */
export function PayoutTiles({ totals, error }: { totals?: PayoutTotals; error?: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <StatCard label={totals ? `Unpaid (${totals.dueCount})` : "Unpaid"} value={totals && formatPaise(totals.duePaise)} error={error} />
      <StatCard label="Paid so far" value={totals && formatPaise(totals.paidPaise)} hint={totals && `${totals.paidCount} ${totals.paidCount === 1 ? "payout" : "payouts"} paid in full`} error={error} />
      <StatCard label="Earliest day by terms" value={totals && formatBusinessDate(totals.nextDueOn)} error={error} />
    </div>
  );
}
