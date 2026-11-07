import { ADOPTION_MODULE_LABEL } from "@fa/shared";
import { StatCard } from "@/components/patterns/stat-card";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { components } from "@/lib/api/schema";
import { formatStorage } from "@/lib/file-size";

export type UsageAnalytics = components["schemas"]["UsageAnalyticsResponse"];

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `2026-11` as "Nov 2026". */
function monthLabel(month: string): string {
  const [year, m] = month.split("-");
  return `${MONTH_NAMES[Number(m) - 1] ?? m} ${year}`;
}

const count = (n: number) => n.toLocaleString("en-IN");

function ofLimit(used: string, limit: number | null, format: (n: number) => string) {
  return `${used} of ${limit === null ? "no limit" : format(limit)}`;
}

/** Bars of one monthly counter. The figure is printed under each bar; the bar is only a picture. */
function MonthBars({ label, rows, pick }: { label: string; rows: UsageAnalytics["history"]; pick: (row: UsageAnalytics["history"][number]) => number }) {
  const max = Math.max(1, ...rows.map(pick));
  return (
    <div className="grid gap-2">
      <h3 className="text-sm font-medium">{label}</h3>
      <ul className="grid grid-cols-6 items-end gap-2" aria-label={label}>
        {rows.map((row) => {
          const value = pick(row);
          return (
            <li key={row.month} className="grid justify-items-center gap-1 text-xs">
              <span className="tabular text-muted-foreground">{count(value)}</span>
              <div className="flex h-24 w-full items-end rounded bg-muted">
                <div className="w-full rounded bg-primary" style={{ height: `${Math.round((value / max) * 100)}%` }} />
              </div>
              <span className="text-muted-foreground" title={monthLabel(row.month)}>{monthLabel(row.month).slice(0, 3)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Seats at each month's end as plain-div bars, the figure printed over each bar. */
function SeatTrend({ rows }: { rows: UsageAnalytics["trends"] }) {
  const max = Math.max(1, ...rows.map((r) => r.seats));
  return (
    <ul className="grid grid-cols-6 items-end gap-2 sm:grid-cols-12" aria-label="Seats by month">
      {rows.map((row) => (
        <li key={row.month} className="grid justify-items-center gap-1 text-xs">
          <span className="tabular text-muted-foreground">{count(row.seats)}</span>
          <div className="flex h-24 w-full items-end rounded bg-muted">
            <div className="w-full rounded bg-primary" style={{ height: `${Math.round((row.seats / max) * 100)}%` }} />
          </div>
          <span className="text-muted-foreground" title={monthLabel(row.month)}>{monthLabel(row.month).slice(0, 3)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * One agency's usage analytics (T-829, F-096, D-760): seats and storage against the plan, AI and API calls by month,
 * and which modules were used in the window. Shown to the agency's Owner and, per agency, to the platform operator.
 * Every figure is as the API sends it.
 */
export function UsageAnalyticsPanel({ data }: { data: UsageAnalytics }) {
  const { usage, limits, people, adoption } = data;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <section aria-labelledby="ua-plan" className="grid gap-3">
        <h2 id="ua-plan" className="text-overline uppercase text-muted-foreground">
          Plan use {data.planCode && <span className="ml-2 font-mono normal-case">{data.planCode}</span>}
        </h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Seats" value={ofLimit(count(usage.seats), limits.seats, count)} />
          <StatCard label="Branches" value={ofLimit(count(usage.branches), limits.branches, count)} />
          <StatCard label="Storage" value={ofLimit(formatStorage(usage.storageBytes), limits.storageBytes, formatStorage)} />
          <StatCard label={`Active in ${adoption.days} days`} value={`${count(people.activeInWindow)} of ${count(people.seats)}`} />
        </div>
      </section>

      <section aria-labelledby="ua-calls" className="grid gap-4">
        <h2 id="ua-calls" className="text-overline uppercase text-muted-foreground">
          AI and API calls by month
        </h2>
        <div className="grid gap-6 sm:grid-cols-2">
          <MonthBars label={`AI requests (${ofLimit(count(usage.aiCalls), limits.aiCalls, count)} this month)`} rows={data.history} pick={(r) => r.aiCalls} />
          <MonthBars label={`API calls (${ofLimit(count(usage.apiCalls), limits.apiCalls, count)} this month)`} rows={data.history} pick={(r) => r.apiCalls} />
        </div>
      </section>

      <section aria-labelledby="ua-trends" className="grid gap-3">
        <h2 id="ua-trends" className="text-overline uppercase text-muted-foreground">
          Seats and adoption, last 12 months
        </h2>
        <p className="text-sm text-muted-foreground">
          Seats are the live people at the end of each month. A module counts as used in a month when it created a record.
        </p>
        <SeatTrend rows={data.trends} />
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Month</TableHead>
                <TableHead className="text-right text-overline uppercase">Seats</TableHead>
                <TableHead className="text-right text-overline uppercase">Modules used</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...data.trends].reverse().map((row) => (
                <TableRow key={row.month}>
                  <TableCell className="font-medium">{monthLabel(row.month)}</TableCell>
                  <TableCell className="tabular text-right">{count(row.seats)}</TableCell>
                  <TableCell className="tabular text-right">{row.modulesInUse} of {row.modules.length}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <section aria-labelledby="ua-adoption" className="grid gap-3">
        <h2 id="ua-adoption" className="text-overline uppercase text-muted-foreground">
          Feature adoption, last {adoption.days} days
        </h2>
        <p className="text-sm text-muted-foreground">
          {adoption.modulesInUse} of {adoption.modulesTotal} modules used. A module counts as used when it created a record in the window.
        </p>
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Module</TableHead>
                <TableHead className="text-right text-overline uppercase">Records</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {adoption.modules.map((row) => (
                <TableRow key={row.module}>
                  <TableCell className="font-medium">{ADOPTION_MODULE_LABEL[row.module]}</TableCell>
                  <TableCell className="tabular text-right">{count(row.count)}</TableCell>
                  <TableCell>{row.count > 0 ? <StatusBadge tone="success">In use</StatusBadge> : <StatusBadge tone="neutral">Not used</StatusBadge>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  );
}
