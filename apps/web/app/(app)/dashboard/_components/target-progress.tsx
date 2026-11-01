"use client";

import { Target } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMonth } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { useDashboard, type Dashboard } from "./queries";
import { barPercent } from "./revenue-format";

type Targets = NonNullable<Dashboard["targets"]>;

/**
 * This month's targets against what was achieved (T-808, F-007), for the recruiting roles: a Recruiter's (and, while team
 * leads have targets, a Team Lead's) own, or for the Owner and Managers the sum over the recruiters they set targets for. The API
 * counts both sides with the Performance page's definitions (`targets` in `GET /dashboard`); a target of 0 means none is set.
 */
export function TargetProgress() {
  const { data, isPending } = useDashboard();
  const targets = data?.targets;

  // Accounts, and a Team Lead with no targets, get none; an error shows once, in the dashboard's own banner.
  if (!isPending && !targets) return null;

  return (
    <section aria-labelledby="targets-heading" className="my-6">
      <h2 id="targets-heading" className="mb-3 text-sm font-semibold">
        Targets this month
      </h2>
      {!targets ? <Skeleton className="h-36 rounded-xl" /> : <Progress targets={targets} />}
    </section>
  );
}

function Progress({ targets }: { targets: Targets }) {
  const own = targets.scope === "OWN";
  const href = own ? "/my-performance" : "/performance";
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
    <div className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <p className="text-xs text-muted-foreground">
        {formatMonth(targets.month)}
        {own ? ", your numbers" : ", all your recruiters together"}
      </p>
      {rows.map((row) => (
        <div key={row.key}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
            <span className="font-medium">{row.label}</span>
            <span className="tabular text-muted-foreground">{row.target === 0 ? `${row.done}, no target` : `${row.done} of ${row.target}`}</span>
          </div>
          {row.target > 0 && (
            <div
              role="progressbar"
              aria-label={`${row.label} against the target`}
              aria-valuemin={0}
              aria-valuemax={row.target}
              aria-valuenow={Math.min(row.done, row.target)}
              aria-valuetext={`${row.done} of ${row.target}`}
              className="h-2.5 overflow-hidden rounded-full bg-muted"
            >
              <div className={cn("h-full rounded-full", row.done >= row.target ? "bg-success" : "bg-chart-1")} style={{ width: `${barPercent(row.done, row.target)}%` }} />
            </div>
          )}
        </div>
      ))}
      <Link href={href} className="inline-block text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
        {own ? "Open My performance" : "Open Performance"}
      </Link>
    </div>
  );
}
