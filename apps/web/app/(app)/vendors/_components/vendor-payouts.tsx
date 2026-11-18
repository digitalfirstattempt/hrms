"use client";

import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { PayoutTiles } from "@/components/patterns/payout-tiles";
import { Pager } from "@/components/patterns/pager";
import { VendorPayoutRow } from "@/components/patterns/vendor-payout-row";
import { Skeleton } from "@/components/ui/skeleton";
import { useClampPage } from "@/lib/pagination";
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
              <VendorPayoutRow key={payout.id} payout={payout} title={payout.candidate.name} />
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </section>
  );
}
