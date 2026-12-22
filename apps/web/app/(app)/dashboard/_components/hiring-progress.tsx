"use client";

import { canManage } from "@fa/shared";
import { Briefcase } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { formatPercent } from "@/lib/percent";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser } from "@/lib/session";
import { DashboardCard } from "./dashboard-card";
import { useClientProgress } from "./manager-queries";
import { namedRows, shownText } from "./partner-format";

/**
 * Hiring progress per client (Figma, Owner and Manager): the Clients report's own Success % and Joinings, one bar per
 * client with the most joinings first, read by column key from `GET /reports/CLIENT`. The API counts and scopes; this prints. A client with no submissions this month has no rate and shows a dash, as in the report (T-2507).
 */
export function HiringProgress() {
  const me = useCurrentUser();
  const allowed = canManage(me.role);
  const { data, isPending } = useClientProgress(allowed);
  if (!allowed || (!isPending && !data)) return null;

  const at = (key: string) => data?.columns.findIndex((column) => column.key === key) ?? -1;
  const rows = namedRows(data?.items ?? []);
  const [name, success, joinings] = [at("client"), at("success"), at("joinings")];

  return (
    <DashboardCard id="hiring-progress-heading" title="Hiring progress this month" action={{ href: "/reports?report=CLIENT", label: "View all" }}>
      {!data ? (
        <Skeleton className="h-40 rounded-lg" />
      ) : rows.length === 0 ? (
        <EmptyState compact icon={Briefcase} title="No clients yet" hint="Each client's success rate and joinings appear here once it has candidates." />
      ) : (
        <>
          <p className="mb-3 text-xs text-muted-foreground">{shownText(rows.length, data.total, "client")} The bar is joinings divided by submissions.</p>
          <ul className="grid gap-3">
            {rows.map((row) => {
              const percent = typeof row.cells[success] === "number" ? (row.cells[success] as number) : null;
              const joined = typeof row.cells[joinings] === "number" ? (row.cells[joinings] as number) : 0;
              const label = String(row.cells[name] ?? "");
              return (
                <li key={row.id} className="grid grid-cols-[2rem_minmax(0,8rem)_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm">
                  <span aria-hidden="true" className="flex size-7 items-center justify-center rounded-md bg-muted text-xs font-medium text-muted-foreground">
                    {label.charAt(0)}
                  </span>
                  <span className="truncate font-medium">{label}</span>
                  <span
                    role="progressbar"
                    aria-label={`${label} success rate`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent === null ? undefined : Math.min(100, Math.round(percent))}
                    aria-valuetext={percent === null ? "No submissions" : undefined}
                    className="h-2 overflow-hidden rounded-full bg-muted"
                  >
                    <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Math.max(0, percent ?? 0))}%` }} />
                  </span>
                  <span className="tabular text-right text-xs">
                    <span className="block font-semibold">{formatPercent(percent)}</span>
                    <span className="block text-muted-foreground">{joined} joined</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </DashboardCard>
  );
}
