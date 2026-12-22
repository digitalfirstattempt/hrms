import { StatCard } from "@/components/patterns/stat-card";
import type { components } from "@/lib/api/schema";
import { formatPaise } from "@/lib/money";

export type EarningsSummary = components["schemas"]["EarningsSummaryResponse"];

/**
 * Six tiles over one's own money, tied to the client's receipts (T-2155, Excel FLOW-049): expected (the client has not
 * paid yet, or a vendor payout is inside its replacement period, T-2508), due, overdue, held, received and Adjusted (T-2304: approved adjustments, claw-backs and reversals, signed, so it can be negative). The vendor portal's Payouts and a recruiter's own incentives use it. Every
 * number is the API's; no `summary` shows the loading skeletons and `error` the "can't load" note.
 */
export function EarningsTiles({ summary, error }: { summary?: EarningsSummary; error?: boolean }) {
  const tile = (label: string, paise: number | undefined) => <StatCard label={label} value={paise === undefined ? undefined : formatPaise(paise)} error={error} />;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-6" aria-label="Your money, by where it stands">
      {tile("Expected", summary?.expectedPaise)}
      {tile("Due", summary?.duePaise)}
      {tile("Overdue", summary?.overduePaise)}
      {tile("Held", summary?.heldPaise)}
      {tile("Received", summary?.receivedPaise)}
      {tile("Adjusted", summary?.adjustedPaise)}
    </div>
  );
}
