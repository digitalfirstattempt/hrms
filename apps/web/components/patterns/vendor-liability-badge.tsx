import { VENDOR_LIABILITY_STATUS_LABEL, type VendorLiabilityStatus } from "@fa/shared";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { formatPaise } from "@/lib/money";

const TONE: Record<VendorLiabilityStatus, Tone> = { PROPOSED: "warning", APPROVED: "danger", REJECTED: "neutral" };

/** A payout's live replacement liability (T-851): the state and amount, plus any claw-back still to recover. Prints the API's numbers. */
export function VendorLiabilityBadge({ liability }: { liability: { status: VendorLiabilityStatus; amountPaise: number; clawbackOpenPaise: number } }) {
  return (
    <span className="grid gap-1">
      <span>
        <StatusBadge tone={TONE[liability.status]}>
          Liability {formatPaise(liability.amountPaise)}: {VENDOR_LIABILITY_STATUS_LABEL[liability.status].toLowerCase()}
        </StatusBadge>
      </span>
      {liability.clawbackOpenPaise > 0 && <span className="text-xs text-muted-foreground tabular">{formatPaise(liability.clawbackOpenPaise)} to recover from the vendor</span>}
    </span>
  );
}
