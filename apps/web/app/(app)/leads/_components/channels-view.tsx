"use client";

import { LEAD_SOURCE_LABEL, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { BarChart3, Lock } from "lucide-react";
import Link from "next/link";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useListParams } from "@/lib/list-params";
import { useCurrentUser } from "@/lib/session";
import { formatPercent } from "./format";
import { useLeadChannels } from "./queries";
import { LeadsViewSwitch } from "./view-switch";

/**
 * Sourcing channels (T-771, D-102): one read-only row per lead source with the leads added, the
 * candidates made, and the submissions and joinings of those candidates in a window. The API counts
 * every number with the Reports code and the caller's data scope; this page only prints them. The
 * window lives in the URL (`from`, `to`; empty = this month so far).
 */
export function ChannelsView() {
  const me = useCurrentUser();
  const item = findNavItem("leads", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <ChannelsTable />;
}

/** The body, rendered only for roles that may open Leads, so a refused role never calls the API. */
function ChannelsTable() {
  const { searchParams, setParams } = useListParams();
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const { data, isPending, error, isFetching } = useLeadChannels({ from: from || undefined, to: to || undefined });

  return (
    <>
      <PageHeader
        title="Sourcing channels"
        description="Which job portals, social channels and routes bring in people who get put forward and join."
        actions={<LeadsViewSwitch current="channels" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <DateRangeFilter
            label="Period"
            fromLabel="From date"
            toLabel="To date"
            from={from || data?.from || ""}
            to={to || data?.to || ""}
            onFrom={(value) => setParams({ from: value })}
            onTo={(value) => setParams({ to: value })}
          />
        </div>

        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.totals.leads === 0 && data.totals.submissions === 0 && data.totals.joinings === 0 ? (
          <EmptyState icon={BarChart3} title="Nothing in these dates" hint="Leads you add, convert and put forward show up here by channel. Try a wider period." />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Channel</TableHead>
                  <TableHead className="text-overline text-right uppercase">Leads</TableHead>
                  <TableHead className="text-overline text-right uppercase">Candidates added</TableHead>
                  <TableHead className="text-overline text-right uppercase">Submissions</TableHead>
                  <TableHead className="text-overline text-right uppercase">Joinings</TableHead>
                  <TableHead className="text-overline text-right uppercase">Success %</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.source}>
                    <TableCell className="font-medium whitespace-nowrap">
                      <Link href={`/leads?source=${row.source}`} className="rounded-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                        {LEAD_SOURCE_LABEL[row.source]}
                      </Link>
                    </TableCell>
                    <TableCell className="tabular text-right">{row.leads}</TableCell>
                    <TableCell className="tabular text-right">{row.candidates}</TableCell>
                    <TableCell className="tabular text-right">{row.submissions}</TableCell>
                    <TableCell className="tabular text-right">{row.joinings}</TableCell>
                    <TableCell className="tabular text-right">{formatPercent(row.successPercent)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-semibold">Total</TableCell>
                  <TableCell className="tabular text-right font-semibold">{data.totals.leads}</TableCell>
                  <TableCell className="tabular text-right font-semibold">{data.totals.candidates}</TableCell>
                  <TableCell className="tabular text-right font-semibold">{data.totals.submissions}</TableCell>
                  <TableCell className="tabular text-right font-semibold">{data.totals.joinings}</TableCell>
                  <TableCell className="tabular text-right font-semibold">{formatPercent(data.totals.successPercent)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
        <div className="grid gap-1 text-xs text-muted-foreground">
          <p>Leads are those added in the period; candidates added are leads converted in it. Submissions and joinings are counted as on Reports (a joining counts on its joining date while the candidate is at Joined), for candidates that came from a lead.</p>
          <p>Success % is joinings divided by submissions in the period, so it can pass 100. Only leads and candidates in your scope count.</p>
        </div>
      </div>
    </>
  );
}
