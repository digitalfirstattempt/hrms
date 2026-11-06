"use client";

import { VENDOR_VISIBILITY_TIER_LABEL } from "@fa/shared";
import { ListOrdered } from "lucide-react";
import { useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { vendorCode } from "@/lib/codes";
import { useClampPage } from "@/lib/pagination";
import { formatPercent } from "./format";
import { useVisibilityRanking } from "./queries";

/**
 * The vendors by success rate and the tier each has under the Owner's priority-access rule (T-883, F-150, D-360). Staff only
 * (Owner and Manager): a vendor never sees its tier or its rank. The tier shows even while the rule is off, as what turning it on would do.
 */
export function VisibilityRankingSheet() {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useVisibilityRanking(page, open);
  useClampPage(data, setPage);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <ListOrdered /> Priority ranking
        </Button>
      </SheetTrigger>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Priority ranking</SheetTitle>
          <SheetDescription>
            Vendors by success rate (placed divided by supplied, over all time). Only priority vendors get a head start on jobs published to every vendor.
          </SheetDescription>
        </SheetHeader>
        <div className="grid gap-3 px-4 pb-4">
          {error ? (
            <LoadError error={error} />
          ) : isPending ? (
            <Skeleton className="h-40" />
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {data.rule.enabled
                  ? `On: priority needs ${data.rule.minSupplied} or more supplied and a ${data.rule.minSuccessPercent}% success rate. Other vendors wait ${data.rule.headStartHours} hours.`
                  : `Off. The tiers show what turning it on would do (priority: ${data.rule.minSupplied} or more supplied, ${data.rule.minSuccessPercent}% success rate). The Owner sets the rule in Settings > Configuration.`}
              </p>
              {data.items.length === 0 ? (
                <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No vendors yet.</p>
              ) : (
                <ol className="grid gap-2">
                  {data.items.map((row) => (
                    <li key={row.id} className="flex items-center justify-between gap-3 rounded-xl border bg-card px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          <span className="tabular text-muted-foreground">{row.rank}.</span> {row.name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          <span className="font-mono">{vendorCode(row.code)}</span> · {row.placed} placed of {row.supplied} supplied · {formatPercent(row.successPercent)}
                        </p>
                      </div>
                      <Badge variant={row.tier === "PRIORITY" ? "default" : "outline"}>{VENDOR_VISIBILITY_TIER_LABEL[row.tier]}</Badge>
                    </li>
                  ))}
                </ol>
              )}
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
