"use client";

import { canManage, isOwner } from "@fa/shared";
import { IndianRupee, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMonth } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { DashboardCard } from "./dashboard-card";
import { barPercent, changeLabel, chartScale, formatPaiseCompact, shortMonth } from "./revenue-format";
import { useRevenueChart, type RevenueChart as Revenue } from "./revenue-queries";

/**
 * Revenue for the Owner and Managers (T-780, F-012): the last months as bars (the Owner's `dashboard.revenueChartMonths`, 6 by default), this month against last month and, for the
 * Owner, progress to the monthly target. Revenue is Reports' Invoiced (issued invoices by invoice date, GST included); the
 * API counts every number and a Manager's are their own clients' only. The bars are a picture of the list under them.
 */
export function RevenueChart() {
  const me = useCurrentUser();
  const invoices = useCan("invoices", "view");
  const allowed = canManage(me.role) && invoices;
  const { data, isPending } = useRevenueChart(allowed);

  if (!allowed) return null;
  // An error shows once, in the dashboard's own banner.
  if (!isPending && !data) return null;

  return (
    <DashboardCard id="revenue-heading" title="Revenue overview" action={{ href: "/reports?report=CLIENT_BILLING", label: "View report" }}>
      {!data ? <Skeleton className="h-64 rounded-lg" /> : <Chart data={data} owner={isOwner(me.role)} />}
    </DashboardCard>
  );
}

function Chart({ data, owner }: { data: Revenue; owner: boolean }) {
  const { months, changePercent, targetPaise, progressPercent } = data;
  const thisMonth = months[months.length - 1];
  const lastMonth = months.length > 1 ? months[months.length - 2] : undefined;

  if (months.every((m) => m.revenuePaise === 0) && targetPaise === null) {
    return (
      <EmptyState
        compact
        icon={IndianRupee}
        title="No revenue yet"
        hint="Revenue is the total of invoices raised, GST included. It appears here once an invoice is raised."
      />
    );
  }

  const scale = chartScale(
    months.map((m) => m.revenuePaise),
    targetPaise,
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="space-y-3">
        <div>
          <p className="text-xs text-muted-foreground">{formatMonth(thisMonth.month)}</p>
          <p className="tabular text-2xl font-bold tracking-tight">{formatPaise(thisMonth.revenuePaise)}</p>
          <p className={cn("mt-1 flex items-center gap-1 text-sm", changePercent !== null && changePercent < 0 ? "text-danger" : "text-muted-foreground")}>
            {changePercent !== null && changePercent !== 0 && (changePercent > 0 ? <TrendingUp className="size-4 text-success" aria-hidden="true" /> : <TrendingDown className="size-4" aria-hidden="true" />)}
            {changeLabel(changePercent)}
          </p>
        </div>
        {lastMonth && (
          <div className="rounded-lg bg-muted/60 px-3 py-2">
            <p className="text-xs text-muted-foreground">Last month ({shortMonth(lastMonth.month)})</p>
            <p className="tabular text-sm font-semibold">{formatPaise(lastMonth.revenuePaise)}</p>
          </div>
        )}
        {owner && <TargetProgress targetPaise={targetPaise} progressPercent={progressPercent} />}
      </div>

      {/* More than six months keep a readable column width and scroll sideways on a phone. */}
      <div className="overflow-x-auto pt-5">
        <div className={cn(months.length > 6 && "min-w-[33rem]")}>
          <div className="relative flex h-44 items-end gap-2 border-b" aria-hidden="true">
            {targetPaise !== null && (
              <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-warning" style={{ bottom: `${barPercent(targetPaise, scale)}%` }}>
                <span className="absolute -top-5 right-0 text-xs text-muted-foreground">Target</span>
              </div>
            )}
            {months.map((m, i) => (
              <div key={m.month} className="flex h-full flex-1 items-end">
                <div
                  className={cn("w-full rounded-t-sm", i === months.length - 1 ? "bg-primary" : "bg-primary-soft")}
                  style={{ height: `${barPercent(m.revenuePaise, scale)}%`, minHeight: m.revenuePaise > 0 ? 2 : 0 }}
                  title={`${formatMonth(m.month)}: ${formatPaise(m.revenuePaise)}`}
                />
              </div>
            ))}
          </div>
          <ul className="mt-2 flex gap-2 text-center" aria-label="Revenue by month">
            {months.map((m) => (
              <li key={m.month} className="min-w-0 flex-1">
                <span className="block text-xs text-muted-foreground" title={formatMonth(m.month)}>
                  {shortMonth(m.month)}
                </span>
                <span className="tabular block text-xs font-medium" title={formatPaise(m.revenuePaise)}>
                  {formatPaiseCompact(m.revenuePaise)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function TargetProgress({ targetPaise, progressPercent }: { targetPaise: number | null; progressPercent: number | null }) {
  if (targetPaise === null || progressPercent === null) {
    return (
      <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
        No monthly target set. The Owner sets one in <Link href="/settings?section=configuration" className="underline underline-offset-2">Settings, Configuration</Link>.
      </p>
    );
  }
  const filled = Math.min(100, progressPercent);
  return (
    <div className="rounded-lg bg-primary-soft/60 px-3 py-2">
      <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-primary">Monthly target</span>
        <span className="tabular text-muted-foreground">{formatPaise(targetPaise)}</span>
      </div>
      <div
        role="progressbar"
        aria-label="Progress to the monthly revenue target"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={filled}
        aria-valuetext={`${progressPercent}% of the monthly target`}
        className="h-2 overflow-hidden rounded-full bg-card"
      >
        <div className={cn("h-full rounded-full", progressPercent >= 100 ? "bg-success" : "bg-chart-1")} style={{ width: `${filled}%` }} />
      </div>
      <p className="tabular mt-1 text-xs text-muted-foreground">{progressPercent}% of the target this month</p>
    </div>
  );
}
