"use client";

import { DEFAULT_PAGE_SIZE, POST_INTERVIEW_STATUSES, POST_INTERVIEW_STATUS_LABEL } from "@fa/shared";
import { ClipboardList } from "lucide-react";
import { usePathname } from "next/navigation";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isDay, mondayOf, shiftDay, todayInIndia } from "@/lib/datetime";
import { useLineupCounts, useLineupSheet, type Lineup } from "@/lib/interviews";
import { listParamsUrl, useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { InterviewTable } from "./interview-table";
import { LineupRangeKpis } from "./lineup-range-kpis";
import { LineupSettings } from "./lineup-settings";
import { BREAKDOWN_BY, LineupBreakdown } from "./lineup-breakdown";
import type { Interview } from "./queries";

const KINDS: readonly Lineup[] = ["FRESH", "RESCHEDULED"];
const KIND_LABEL: Record<Lineup, string> = { FRESH: "Fresh", RESCHEDULED: "Rescheduled" };
/** The post-interview filter's "no filter" choice (a Select item needs a non-empty value). */
const ALL_OUTCOMES = "ALL";
const KIND_EMPTY: Record<Lineup, string> = {
  FRESH: "No fresh line-ups in these days.",
  RESCHEDULED: "No rescheduled line-ups in these days.",
};

/**
 * The Line-up tab (T-1714, Excel FLOW-032, FLOW-035): a KPI strip of Total, Fresh, Rescheduled, Selected and No show
 * for an India day range (today by default) with the change against the range before (T-2462), above the sheet of the
 * chosen kind; the Fresh and Rescheduled cards open their tab. The counts and the sheet read the same filters, so the sheet's total is
 * its count. Only the agency's line-up statuses count (D-1764). `?from=&to=` hold the range, `?lineup=RESCHEDULED` the kind.
 * Below the sheet, the line-up report (T-2060) groups the same range by day, week, recruiter, client or job (`?by=`);
 * Today and This week set the range for the daily and weekly report.
 * `?postInterview=` narrows the sheet to one post-interview outcome (T-2469, D-22469) until the Lineups page (T-2471)
 * takes it over; the KPI strip and the report stay the whole range. The filter reads "Now: Selected", the candidate's
 * outcome today, and the card "Result: selected", the round's own result: two facts, so two names (T-2508, D-22508d).
 */
export function LineupView({ enabled, onEdit }: { enabled: boolean; onEdit?: (interview: Interview) => void }) {
  const pathname = usePathname();
  const { searchParams, page, setParams } = useListParams();
  const today = todayInIndia();
  const rawFrom = searchParams.get("from") ?? "";
  const rawTo = searchParams.get("to") ?? "";
  const from = isDay(rawFrom) ? rawFrom : today;
  const to = isDay(rawTo) && rawTo >= from ? rawTo : from;
  const kind = KINDS.find((k) => k === searchParams.get("lineup")) ?? "FRESH";
  const by = BREAKDOWN_BY.find((b) => b === searchParams.get("by")) ?? "DAY";
  const postInterview = POST_INTERVIEW_STATUSES.find((s) => s === searchParams.get("postInterview"));
  const monday = mondayOf(today);
  const setRange = (first: string, last: string) => setParams({ from: first === today ? null : first, to: last === first ? null : last, page: null });
  const counts = useLineupCounts({ from, to }, enabled);
  const { data, isPending, error, isFetching } = useLineupSheet(kind, from, to, page, DEFAULT_PAGE_SIZE, enabled, postInterview);
  const go = (nextPage: number) => setParams({ page: nextPage > 1 ? String(nextPage) : null });
  useClampPage(data, go);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <DateRangeFilter
          label="Days"
          fromLabel="First day"
          toLabel="Last day"
          from={from}
          to={to}
          onFrom={(value) => setParams({ from: value && value !== today ? value : null, page: null })}
          onTo={(value) => setParams({ to: value && value !== from ? value : null, page: null })}
        />
        <Button variant="outline" size="sm" aria-pressed={from === today && to === today} onClick={() => setRange(today, today)}>
          Today
        </Button>
        <Button variant="outline" size="sm" aria-pressed={from === monday && to === shiftDay(monday, 6)} onClick={() => setRange(monday, shiftDay(monday, 6))}>
          This week
        </Button>
        <Select value={postInterview ?? ALL_OUTCOMES} onValueChange={(v) => setParams({ postInterview: v === ALL_OUTCOMES ? null : v, page: null })}>
          <SelectTrigger aria-label="Post-interview status" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_OUTCOMES}>Any outcome now</SelectItem>
            {POST_INTERVIEW_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                Now: {POST_INTERVIEW_STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <LineupSettings />
      <LineupRangeKpis
        counts={counts.data}
        failed={counts.isError}
        from={from}
        to={to}
        hrefFor={(k) => listParamsUrl(pathname, searchParams, { lineup: k === "RESCHEDULED" ? k : null, page: null })}
      />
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
        <EmptyState
          icon={ClipboardList}
          title={postInterview ? `No ${KIND_LABEL[kind].toLowerCase()} line-ups at ${POST_INTERVIEW_STATUS_LABEL[postInterview]} in these days.` : KIND_EMPTY[kind]}
          hint="Interviews with a line-up status in these days show here."
        />
      ) : (
        <InterviewTable data={data} isFetching={isFetching} onPage={go} onEdit={onEdit} />
      )}
      <LineupBreakdown by={by} onBy={(next) => setParams({ by: next === "DAY" ? null : next })} from={from} to={to} enabled={enabled} />
    </div>
  );
}
