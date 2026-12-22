import { VendorLiabilityBadge } from "@/components/patterns/vendor-liability-badge";
import { VendorPayoutStatusBadge } from "@/components/patterns/vendor-payout-status-badge";
import type { components } from "@/lib/api/schema";
import { vendorPayoutCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { describePayoutTerms, payoutDueText, payoutSplitText } from "@/lib/vendor-payouts";

type VendorPayout = components["schemas"]["VendorPayoutResponse"];

/**
 * One vendor payout as a list row (T-702, D-100): status, what it comes to (the API's amount and adjustment), due or paid
 * day, the terms it was raised under and any replacement liability. Read-only. `title` names the row: the candidate in a
 * vendor's sheet, the vendor in a candidate's sheet (T-1655).
 */
export function VendorPayoutRow({ payout, title }: { payout: VendorPayout; title: string }) {
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{title}</span>
        <VendorPayoutStatusBadge status={payout.status} bucket={payout.bucket} />
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="tabular text-base font-semibold">{formatPaise(payout.amountPaise + payout.adjustmentPaise)}</span>
        <span className="text-xs text-muted-foreground">
          {payout.status === "PAID" && payout.paidOn ? `Paid ${formatBusinessDate(payout.paidOn)}` : payoutDueText(payout)}
        </span>
      </div>
      {payoutSplitText(payout) && <p className="text-xs text-muted-foreground tabular">{payoutSplitText(payout)}</p>}
      {(payout.adjustmentPaise !== 0 || (payout.status === "DUE" && payout.paidPaise > 0)) && (
        <p className="text-xs text-muted-foreground tabular">
          {payout.adjustmentPaise !== 0 && `${formatPaise(payout.amountPaise)} ${payout.adjustmentPaise < 0 ? "−" : "+"} ${formatPaise(Math.abs(payout.adjustmentPaise))} adjusted`}
          {payout.adjustmentPaise !== 0 && payout.status === "DUE" && payout.paidPaise > 0 && " · "}
          {payout.status === "DUE" && payout.paidPaise > 0 && `${formatPaise(payout.paidPaise)} paid so far`}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        <span className="font-mono">{vendorPayoutCode(payout.code)}</span> · Joined {formatBusinessDate(payout.joiningDate)} ·{" "}
        {describePayoutTerms({ kind: payout.kind, basisPoints: payout.basisPoints, flatPaise: payout.flatPaise, days: null })}
        {payout.kind === "PERCENT_OF_CTC" && payout.ctcPaise !== null && ` (CTC ${formatPaise(payout.ctcPaise)})`}
      </p>
      {payout.liability && payout.liability.status !== "REJECTED" && <VendorLiabilityBadge liability={payout.liability} />}
      {payout.bucket === "HELD" && payout.holdReason && <p className="text-xs text-muted-foreground">{payout.holdReason}</p>}
      {payout.cancelledReason && <p className="text-xs text-muted-foreground">{payout.cancelledReason}</p>}
    </li>
  );
}
