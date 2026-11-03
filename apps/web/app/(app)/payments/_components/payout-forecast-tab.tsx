"use client";

import { DEFAULT_PAGE_SIZE, VENDOR_PAYOUT_FORECAST_NOTE } from "@fa/shared";
import { Hourglass, Info } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { useListParams, type SetParams } from "@/lib/list-params";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { describePayoutTerms } from "@/lib/vendor-payouts";
import { usePayoutForecast } from "./queries";

/**
 * "Payout forecast" on the Payments page (T-891, F-158, D-216 to D-218): what vendors may be paid once
 * their selected candidates join, earliest expected due day first. It is an estimate, labelled "Not yet
 * payable" in the banner and on every row, and has no payment buttons. Every amount, day and total is the
 * API's; a percent payout with no CTC yet shows "Needs CTC" and is left out of the total.
 */
export function PayoutForecastTab({ setParams }: { setParams: SetParams }) {
  const { searchParams, page } = useListParams();
  const q = searchParams.get("q") ?? "";
  const { data, isPending, error, isFetching } = usePayoutForecast({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const totals = data?.totals;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div role="note" className="flex items-start gap-2 rounded-xl border bg-warning-soft p-3 text-sm text-warning">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>{VENDOR_PAYOUT_FORECAST_NOTE}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label={totals ? `Expected (${totals.count})` : "Expected"} value={totals && formatPaise(totals.expectedPaise)} error={Boolean(error)} />
        <StatCard label="Needs CTC" value={totals && String(totals.unpricedCount)} error={Boolean(error)} />
        <StatCard label="Earliest due on" value={totals && (totals.nextDueOn ? formatBusinessDate(totals.nextDueOn) : "—")} error={Boolean(error)} />
      </div>
      <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search vendor or candidate" label="Search the payout forecast" />

      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Hourglass}
          title={q ? "No placements match this search" : "Nothing to forecast yet"}
          hint={q ? "Try another name." : "A selected candidate a vendor sent appears here while the vendor has payout terms and the candidate has not joined."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Vendor</TableHead>
                <TableHead className="text-overline uppercase">Terms</TableHead>
                <TableHead className="text-overline uppercase">Joining</TableHead>
                <TableHead className="text-overline uppercase">Expected due</TableHead>
                <TableHead className="text-overline text-right uppercase">Expected amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="min-w-48 max-w-72">
                    <span className="block font-medium whitespace-normal">{item.vendor.name}</span>
                    <span className="block text-xs whitespace-normal text-muted-foreground">
                      <span className="font-mono">{candidateCode(item.candidate.code)}</span> · {item.candidate.name}
                    </span>
                  </TableCell>
                  <TableCell className="min-w-40 whitespace-normal text-sm">{describePayoutTerms({ kind: item.kind, basisPoints: item.basisPoints, flatPaise: item.flatPaise, days: null })}</TableCell>
                  <TableCell className="whitespace-nowrap">{item.joiningDate ? formatBusinessDate(item.joiningDate) : <span className="text-muted-foreground">Not scheduled</span>}</TableCell>
                  <TableCell className="whitespace-nowrap">{item.expectedDueOn ? formatBusinessDate(item.expectedDueOn) : "—"}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {item.expectedPaise === null ? <span className="block text-sm text-muted-foreground">Needs CTC</span> : <span className="block font-medium tabular">{formatPaise(item.expectedPaise)}</span>}
                    <Badge variant="outline" className="mt-1">
                      Not yet payable
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
          </div>
        </div>
      )}
    </div>
  );
}
