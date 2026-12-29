"use client";

import { VENDOR_TREND_PERIODS, type VendorTrendPeriod } from "@fa/shared";
import { BarChart3, ListChecks } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMonth, shortMonth } from "@/lib/datetime";
import type { SetParams } from "@/lib/list-params";
import { cn } from "@/lib/utils";
import type { useVendorTrends, VendorTrends } from "./queries";
import { stageRows, trendPeriod, trendPeriodLabel } from "./vendor-trends";

const BARS = [
  { key: "submissions", label: "Submissions", className: "bg-primary" },
  { key: "joined", label: "Joined", className: "bg-chart-2" },
] as const;

/**
 * The dashboard's two charts (T-2375d, D-22427, spec PT-15): submissions and joinings by month, and where the period's
 * candidates are now. One API read feeds both; the period is `?months`. The CSS bars, like the staff dashboard's
 * `TrendChart`, are a picture of the figures printed with them and are `aria-hidden`.
 */
export function VendorTrendCharts({ query, months, setParams }: { query: ReturnType<typeof useVendorTrends>; months: VendorTrendPeriod; setParams: SetParams }) {
  const { data, error, isPlaceholderData } = query;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2" aria-busy={isPlaceholderData}>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
            By month
            <Select value={String(months)} onValueChange={(value) => setParams({ months: trendPeriod(value) === trendPeriod("") ? null : value })}>
              <SelectTrigger size="sm" className="w-40" aria-label="Period of the charts">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VENDOR_TREND_PERIODS.map((period) => (
                  <SelectItem key={period} value={String(period)}>
                    {trendPeriodLabel(period)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </CardTitle>
          <CardDescription>Candidates you added, and the ones who joined by their joining day.</CardDescription>
        </CardHeader>
        <CardContent>{error ? <LoadError error={error} compact /> : !data ? <Skeleton className="h-56" /> : <MonthChart months={data.months} />}</CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Where they are now</CardTitle>
          <CardDescription>The candidates you added in the {trendPeriodLabel(months).toLowerCase()}, by stage.</CardDescription>
        </CardHeader>
        <CardContent>{error ? <LoadError error={error} compact /> : !data ? <Skeleton className="h-56" /> : <StageBreakdown stages={data.stages} />}</CardContent>
      </Card>
    </div>
  );
}

function MonthChart({ months }: { months: VendorTrends["months"] }) {
  const highest = Math.max(...months.flatMap((m) => [m.submissions, m.joined]));
  if (highest === 0) {
    return <EmptyState compact icon={BarChart3} title="Nothing in this period" hint="Candidates you submit and candidates who join show here by month." />;
  }
  return (
    <div>
      <ul className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
        {BARS.map((bar) => (
          <li key={bar.key} className="flex items-center gap-1.5">
            <span className={cn("size-2 rounded-sm", bar.className)} aria-hidden="true" />
            {bar.label}
          </li>
        ))}
      </ul>
      {/* Twelve months do not fit a phone: the chart scrolls sideways with its figures. */}
      <div className="overflow-x-auto">
        <div className={cn(months.length > 6 && "min-w-120")}>
          <div className="flex h-44 items-end gap-1 border-b sm:gap-2" aria-hidden="true">
            {months.map((m, i) => (
              <div key={m.month} className="flex h-full min-w-0 flex-1 items-end justify-center gap-0.5 sm:gap-1">
                {BARS.map((bar) => (
                  <div
                    key={bar.key}
                    className={cn("w-full max-w-6 rounded-t-sm", bar.className, i < months.length - 1 && "opacity-40")}
                    style={{ height: `${(m[bar.key] / highest) * 100}%`, minHeight: m[bar.key] > 0 ? 2 : 0 }}
                    title={`${formatMonth(m.month)}, ${bar.label}: ${m[bar.key]}`}
                  />
                ))}
              </div>
            ))}
          </div>
          <ul className="mt-2 flex gap-1 text-center sm:gap-2" aria-label="Figures by month">
            {months.map((m) => (
              <li key={m.month} className="min-w-0 flex-1">
                <span className="block text-xs text-muted-foreground" title={formatMonth(m.month)}>
                  {shortMonth(m.month)}
                </span>
                {BARS.map((bar) => (
                  <span key={bar.key} className="tabular flex items-center justify-center gap-1 text-xs font-medium" title={`${bar.label}: ${m[bar.key]}`}>
                    <span className={cn("size-1.5 shrink-0 rounded-full max-sm:hidden", bar.className)} aria-hidden="true" />
                    <span className="sr-only">{bar.label}</span>
                    {m[bar.key]}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function StageBreakdown({ stages }: { stages: VendorTrends["stages"] }) {
  if (stages.length === 0) {
    return <EmptyState compact icon={ListChecks} title="No candidates in this period" hint="Candidates you submit show here by the stage each one is at." />;
  }
  return (
    <ul className="grid gap-3" aria-label="Candidates by stage">
      {stageRows(stages).map((row) => (
        <li key={row.key} className="grid gap-1">
          <span className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 break-words">{row.label}</span>
            <span className="tabular font-semibold">{row.count}</span>
          </span>
          <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <span className="block h-full rounded-full bg-primary" style={{ width: `${row.percent}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
