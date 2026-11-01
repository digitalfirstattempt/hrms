"use client";

import { BarChart3 } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMonth } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { cn } from "@/lib/utils";
import { barPercent, chartScale, formatPaiseCompact, shortMonth } from "./revenue-format";
import { useDashboardTrends, type DashboardTrends } from "./trend-queries";

type Month = DashboardTrends["months"][number];

/**
 * The last six months (T-808, F-008, F-010, F-014) on every role's dashboard: submissions and joinings in the caller's own
 * scope as paired bars, or for Accounts, who have no pipeline, the invoiced revenue. The API counts every number (the
 * dashboard tiles' definitions); the CSS bars are a picture of the figures printed under them and are `aria-hidden`.
 */
export function TrendChart() {
  const { data, isPending } = useDashboardTrends();

  // An error shows once, in the dashboard's own banner.
  if (!isPending && !data) return null;

  return (
    <section aria-labelledby="trend-heading" className="my-6">
      <h2 id="trend-heading" className="mb-3 text-sm font-semibold">
        Last 6 months
      </h2>
      {!data ? <Skeleton className="h-64 rounded-xl" /> : <Chart months={data.months} />}
    </section>
  );
}

function Chart({ months }: { months: Month[] }) {
  const revenue = months.some((m) => m.revenuePaise !== undefined);
  const values = months.flatMap((m) => (revenue ? [m.revenuePaise ?? 0] : [m.submissions ?? 0, m.joinings ?? 0]));

  if (values.every((v) => v === 0)) {
    return revenue ? (
      <EmptyState compact icon={BarChart3} title="No revenue yet" hint="Invoiced revenue by month appears here once an invoice is raised." />
    ) : (
      <EmptyState compact icon={BarChart3} title="Nothing in the last 6 months" hint="Submissions and joinings by month appear here once candidates are put forward." />
    );
  }

  const scale = chartScale(values, null);
  const bars: { key: string; label: string; className: string; value: (m: Month) => number; show: (n: number) => string }[] = revenue
    ? [{ key: "revenue", label: "Invoiced", className: "bg-chart-1", value: (m) => m.revenuePaise ?? 0, show: formatPaiseCompact }]
    : [
        { key: "submissions", label: "Submissions", className: "bg-chart-1", value: (m) => m.submissions ?? 0, show: String },
        { key: "joinings", label: "Joinings", className: "bg-chart-2", value: (m) => m.joinings ?? 0, show: String },
      ];

  return (
    <div className="rounded-xl border bg-card p-4 sm:p-6">
      <ul className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
        {bars.map((bar) => (
          <li key={bar.key} className="flex items-center gap-1.5">
            <span className={cn("size-2 rounded-sm", bar.className)} aria-hidden="true" />
            {bar.label}
          </li>
        ))}
      </ul>
      <div className="flex h-44 items-end gap-2 border-b" aria-hidden="true">
        {months.map((m, i) => (
          <div key={m.month} className="flex h-full flex-1 items-end justify-center gap-1">
            {bars.map((bar) => (
              <div
                key={bar.key}
                className={cn("w-full max-w-6 rounded-t-sm", bar.className, i < months.length - 1 && "opacity-60")}
                style={{ height: `${barPercent(bar.value(m), scale)}%`, minHeight: bar.value(m) > 0 ? 2 : 0 }}
                title={`${formatMonth(m.month)}, ${bar.label}: ${revenue ? formatPaise(bar.value(m)) : bar.value(m)}`}
              />
            ))}
          </div>
        ))}
      </div>
      <ul className="mt-2 flex gap-2 text-center" aria-label="Figures by month">
        {months.map((m) => (
          <li key={m.month} className="min-w-0 flex-1">
            <span className="block text-xs text-muted-foreground" title={formatMonth(m.month)}>
              {shortMonth(m.month)}
            </span>
            {bars.map((bar) => (
              <span key={bar.key} className="tabular flex items-center justify-center gap-1 text-xs font-medium" title={`${bar.label}: ${revenue ? formatPaise(bar.value(m)) : bar.value(m)}`}>
                <span className={cn("size-1.5 shrink-0 rounded-full", bar.className)} aria-hidden="true" />
                <span className="sr-only">{bar.label}</span>
                {bar.show(bar.value(m))}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}
