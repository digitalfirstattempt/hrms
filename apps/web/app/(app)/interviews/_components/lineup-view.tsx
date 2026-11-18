"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { ClipboardList } from "lucide-react";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isDay, todayInIndia } from "@/lib/datetime";
import { useLineupCounts, useLineupSheet, type Lineup } from "@/lib/interviews";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { InterviewTable, LineupCounts } from "./interview-table";
import type { Interview } from "./queries";

const KINDS: readonly Lineup[] = ["FRESH", "RESCHEDULED"];
const KIND_LABEL: Record<Lineup, string> = { FRESH: "Fresh", RESCHEDULED: "Rescheduled" };
const KIND_EMPTY: Record<Lineup, string> = {
  FRESH: "No fresh line-ups in these days.",
  RESCHEDULED: "No rescheduled line-ups in these days.",
};

/**
 * The Line-up tab (T-1714, Excel FLOW-032, FLOW-035): Fresh, Rescheduled and Total for an India day range (today by
 * default) above the sheet of the chosen kind. The counts and the sheet read the same filters, so the sheet's total is
 * its count. Only the agency's line-up statuses count (D-1764). `?from=&to=` hold the range, `?lineup=RESCHEDULED` the kind.
 */
export function LineupView({ enabled, onEdit }: { enabled: boolean; onEdit: (interview: Interview) => void }) {
  const { searchParams, page, setParams } = useListParams();
  const today = todayInIndia();
  const rawFrom = searchParams.get("from") ?? "";
  const rawTo = searchParams.get("to") ?? "";
  const from = isDay(rawFrom) ? rawFrom : today;
  const to = isDay(rawTo) && rawTo >= from ? rawTo : from;
  const kind = KINDS.find((k) => k === searchParams.get("lineup")) ?? "FRESH";
  const counts = useLineupCounts({ from, to }, enabled);
  const { data, isPending, error, isFetching } = useLineupSheet(kind, from, to, page, DEFAULT_PAGE_SIZE, enabled);
  const go = (nextPage: number) => setParams({ page: nextPage > 1 ? String(nextPage) : null });
  useClampPage(data, go);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <DateRangeFilter
        label="Days"
        fromLabel="First day"
        toLabel="Last day"
        from={from}
        to={to}
        onFrom={(value) => setParams({ from: value && value !== today ? value : null, page: null })}
        onTo={(value) => setParams({ to: value && value !== from ? value : null, page: null })}
      />
      {counts.error ? <LoadError error={counts.error} /> : counts.data ? <LineupCounts counts={counts.data} /> : <Skeleton className="h-5 w-64" />}
      <Tabs value={kind} onValueChange={(v) => setParams({ lineup: v === "RESCHEDULED" ? v : null, page: null })}>
        <TabsList aria-label="Line-up kind">
          {KINDS.map((k) => (
            <TabsTrigger key={k} value={k}>
              {KIND_LABEL[k]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={ClipboardList} title={KIND_EMPTY[kind]} hint="Interviews with a line-up status in these days show here." />
      ) : (
        <InterviewTable data={data} isFetching={isFetching} onPage={go} onEdit={onEdit} />
      )}
    </div>
  );
}
