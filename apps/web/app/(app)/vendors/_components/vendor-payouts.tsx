"use client";

import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { PayoutTiles } from "@/components/patterns/payout-tiles";
import { Pager } from "@/components/patterns/pager";
import { VendorLiabilityBadge } from "@/components/patterns/vendor-liability-badge";
import { VendorPayoutStatusBadge } from "@/components/patterns/vendor-payout-status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { vendorPayoutCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { describePayoutTerms } from "@/lib/vendor-payouts";
import { useVendorPayouts } from "./queries";

/**
 * What the vendor is owed and has been paid, one row per placement (T-702, D-100), in the vendor's
 * sheet. Read-only here: a payout is raised when the vendor's candidate is marked Joined, and what
 * it comes to is the API's, worked out from the terms it was raised under.
 */
export function VendorPayouts({ vendorId }: { vendorId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useVendorPayouts(vendorId, page);
  useClampPage(data, setPage);

  return (
    <section aria-labelledby="vendor-payouts-heading" className="grid gap-3">
      <h3 id="vendor-payouts-heading" className="text-overline text-muted-foreground uppercase">
        Payouts
      </h3>
      <PayoutTiles totals={data?.totals} error={Boolean(error)} />
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground">
          No payouts yet. One is raised when a candidate this vendor sent is marked Joined.
        </p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((payout) => (
              <li key={payout.id} className="grid gap-1 rounded-md border px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{payout.candidate.name}</span>
                  <VendorPayoutStatusBadge status={payout.status} />
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="tabular text-base font-semibold">{formatPaise(payout.amountPaise + payout.adjustmentPaise)}</span>
                  <span className="text-xs text-muted-foreground">
                    {payout.status === "PAID" && payout.paidOn ? `Paid ${formatBusinessDate(payout.paidOn)}` : `Due ${formatBusinessDate(payout.dueOn)}`}
                  </span>
                </div>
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
                {payout.cancelledReason && <p className="text-xs text-muted-foreground">{payout.cancelledReason}</p>}
              </li>
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </section>
  );
}
