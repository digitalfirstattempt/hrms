"use client";

import { Target } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMonth } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { DashboardCard } from "./dashboard-card";
import { useDashboard, type Dashboard } from "./queries";
import { barPercent } from "./revenue-format";

type Targets = NonNullable<Dashboard["targets"]>;

/**
 * This month's targets against what was achieved (T-808, F-007), for the recruiting roles: a Recruiter's (and, while team
 * leads have targets, a Team Lead's) own, or for the Owner and Managers the sum over the recruiters they set targets for. The API
 * counts both sides with the Performance page's definitions (`targets` in `GET /dashboard`); a target of 0 means none is set.
 * Shown as the Figma "My performance" boxes: "6 / 15" with a thin bar.
 */
export function TargetProgress() {
  const { data, isPending } = useDashboard();
  const targets = data?.targets;

  // Accounts, and a Team Lead with no targets, get none; an error shows once, in the dashboard's own banner.
  if (!isPending && !targets) return null;

  const own = targets?.scope === "OWN";
  return (
    <DashboardCard
      id="targets-heading"
      title={own ? "My performance this month" : "Team targets this month"}
      action={targets && { href: own ? "/my-performance" : "/performance", label: "Details" }}
    >
      {!targets ? <Skeleton className="h-28 rounded-lg" /> : <Progress targets={targets} own={own} />}
    </DashboardCard>
  );
}

function Progress({ targets, own }: { targets: Targets; own: boolean }) {
  const rows = [
    { key: "submissions", label: "Submissions", done: targets.submissions, target: targets.submissionsTarget },
    { key: "joinings", label: "Joinings", done: targets.joinings, target: targets.joiningsTarget },
  ];

  if (rows.every((r) => r.target === 0)) {
    return (
      <EmptyState
        compact
        icon={Target}
        title="No target set for this month"
        hint={own ? "Your Team Lead or Manager sets your monthly targets." : "Set a monthly target for each recruiter on the Performance page."}
        action={
          !own && (
            <Link href="/performance" className="text-sm underline underline-offset-2">
              Open Performance
            </Link>
          )
        }
      />
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {formatMonth(targets.month)}
        {own ? ", your numbers" : `, your ${targets.includesTeamLeads ? "recruiters and team leads" : "recruiters"} together. Work by anyone else is not counted here.`}
      </p>
      <ul className="grid grid-cols-2 gap-3">
        {rows.map((row) => (
          <li key={row.key} className="rounded-lg bg-muted/60 p-3">
            <p className="text-xs text-muted-foreground">{row.label}</p>
            <p className="tabular mt-0.5 text-lg font-semibold">{row.target === 0 ? row.done : `${row.done} / ${row.target}`}</p>
            {row.target === 0 ? (
              <p className="text-xs text-muted-foreground">No target</p>
            ) : (
              <div
                role="progressbar"
                aria-label={`${row.label} against the target`}
                aria-valuemin={0}
                aria-valuemax={row.target}
                aria-valuenow={Math.min(row.done, row.target)}
                aria-valuetext={`${row.done} of ${row.target}`}
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-card"
              >
                <div className={cn("h-full rounded-full", row.done >= row.target ? "bg-success" : "bg-primary")} style={{ width: `${barPercent(row.done, row.target)}%` }} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
