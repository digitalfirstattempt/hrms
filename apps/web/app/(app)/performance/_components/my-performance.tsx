"use client";

import { LoadError } from "@/components/patterns/load-error";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useMyPerformance } from "./queries";
import { rankText } from "./format";
import { TargetMeter } from "./target-meter";

/**
 * A recruiter's own month (T-405, D-049): submissions and joinings against their targets, and where they stand among
 * the recruiters of their team lead. Colleagues' names and numbers never reach the page.
 */
export function MyPerformance({ month }: { month: string }) {
  const { data, isPending, error } = useMyPerformance(month);

  if (error) return <LoadError error={error} />;
  if (isPending) {
    return (
      <div className="grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Card className="gap-0 py-0">
        <CardContent className="grid gap-2 p-4">
          <p className="text-xs font-medium text-muted-foreground">Submissions</p>
          <TargetMeter label="Submissions" actual={data.submissions} target={data.submissionsTarget} className="[&>span]:text-2xl [&>span]:font-semibold" />
          <p className="text-xs text-muted-foreground">{data.submissionsTarget > 0 ? "Candidates put forward, against your target." : "Candidates put forward. No target set."}</p>
        </CardContent>
      </Card>
      <Card className="gap-0 py-0">
        <CardContent className="grid gap-2 p-4">
          <p className="text-xs font-medium text-muted-foreground">Joinings</p>
          <TargetMeter label="Joinings" actual={data.joinings} target={data.joiningsTarget} className="[&>span]:text-2xl [&>span]:font-semibold" />
          <p className="text-xs text-muted-foreground">{data.joiningsTarget > 0 ? "Candidates who joined, against your target." : "Candidates who joined. No target set."}</p>
        </CardContent>
      </Card>
      <Card className="gap-0 py-0">
        <CardContent className="grid gap-2 p-4">
          <p className="text-xs font-medium text-muted-foreground">Your rank</p>
          <p className="tabular text-2xl font-semibold tracking-tight">{rankText(data.rank, data.outOf)}</p>
          <p className="text-xs text-muted-foreground">Among the recruiters who report to your team lead, by joinings then submissions.</p>
        </CardContent>
      </Card>
    </div>
  );
}
