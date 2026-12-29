"use client";

import { canManage } from "@fa/shared";
import { Trophy } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { currentMonthInIndia } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { useCan } from "@/lib/permissions";
import { DashboardCard } from "./dashboard-card";
import { useTopPerformers } from "./manager-queries";

type Tab = "RECRUITER" | "TL";
const TAB_LABEL: Record<Tab, string> = { RECRUITER: "Recruiters", TL: "Team leads" };

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

/**
 * Top performers this month (Figma, Owner and Manager): the Performance leaderboard's first five, ranked by
 * joinings, of recruiters only. The Team leads tab shows only while the Owner's setting ranks team leads (T-431). Rank, joinings and score are the API's; the bar is each score against the best of the five.
 */
export function TopPerformers() {
  const me = useCurrentUser();
  const seesTeam = useCan("performance", "view");
  const allowed = canManage(me.role) && seesTeam;
  const [tab, setTab] = useState<Tab>("RECRUITER");
  const month = currentMonthInIndia();
  // Every leaderboard page says whether team leads are ranked; without it their tab would only ever be refused (T-2508).
  const teamLeadsRanked = useTopPerformers(month, "RECRUITER", allowed).data?.teamLeadsRanked ?? false;
  const shown = teamLeadsRanked ? tab : "RECRUITER";
  const { data, isPending } = useTopPerformers(month, shown, allowed);
  if (!allowed) return null;

  return (
    <DashboardCard id="top-performers-heading" title="Top performers this month" icon={Trophy} action={{ href: "/performance", label: "View all" }}>
      <p className="mb-3 text-xs text-muted-foreground">{shown === "TL" ? "Team leads" : "Recruiters"} only, ranked by joinings, then submissions. The bar is the score.</p>
      {teamLeadsRanked && (
        <div role="tablist" aria-label="Who to rank" className="mb-3 flex gap-4 border-b">
          {(["RECRUITER", "TL"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={shown === value}
              onClick={() => setTab(value)}
              className={cn(
                "-mb-px border-b-2 px-1 pb-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring",
                shown === value ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {TAB_LABEL[value]}
            </button>
          ))}
        </div>
      )}
      {isPending ? (
        <Skeleton className="h-40 rounded-lg" />
      ) : !data || data.items.length === 0 ? (
        <EmptyState compact icon={Trophy} title="No ranking yet" hint="People appear here once they have submissions or joinings this month." />
      ) : (
        <ol className="grid gap-3">
          {data.items.map((row, _i, rows) => {
            const best = Math.max(1, ...rows.map((r) => r.score));
            return (
            <li key={row.userId} className="grid grid-cols-[1.25rem_2rem_minmax(0,1fr)_minmax(0,6rem)_2.75rem] items-center gap-3 text-sm">
              <span className="tabular text-xs text-muted-foreground">{row.rank}</span>
              <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">
                {initials(row.name)}
              </span>
              <span className="min-w-0">
                <span className="block truncate font-medium">{row.name}</span>
                <span className="block text-xs text-muted-foreground">{row.joinings} {row.joinings === 1 ? "joining" : "joinings"}</span>
              </span>
              <span
                role="progressbar"
                aria-label={`${row.name} score`}
                aria-valuemin={0}
                aria-valuemax={best}
                aria-valuenow={row.score}
                className="h-1.5 overflow-hidden rounded-full bg-muted"
              >
                <span className="block h-full rounded-full bg-success" style={{ width: `${Math.max(0, (row.score / best) * 100)}%` }} />
              </span>
              <span className="text-right text-xs">
                <span className="tabular block font-semibold text-success">{row.score}</span>
                <span className="block text-muted-foreground">score</span>
              </span>
            </li>
            );
          })}
        </ol>
      )}
    </DashboardCard>
  );
}
