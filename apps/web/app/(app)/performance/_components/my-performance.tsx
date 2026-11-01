"use client";

import { LoadError } from "@/components/patterns/load-error";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useMyPerformance } from "./queries";
import { ActivityBadges } from "./activity-badges";
import { countText, pointsText, rankText } from "./format";
import { TargetMeter } from "./target-meter";

/**
 * A recruiter's (or, with the Owner's setting on, a team lead's, T-431) own month (T-405, D-055): submissions and joinings against their targets, the
 * monthly score and badges (T-813, D-141), and where they stand among the recruiters of their team lead. Colleagues' names and numbers never reach the page.
 */
export function MyPerformance({ month, role }: { month: string; role: "RECRUITER" | "TL" }) {
  const { data, isPending, error } = useMyPerformance(month);

  if (error) return <LoadError error={error} />;
  if (isPending) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Card className="gap-0 py-0">
        <CardContent className="grid gap-2 p-4">
          <p className="text-xs font-medium text-muted-foreground">Your score</p>
          <p className="tabular text-2xl font-semibold tracking-tight" aria-label="Your score">
            {data.score}
          </p>
          <p className="text-xs text-muted-foreground">
            {countText(data.submissions, "submission")}, {countText(data.interviews, "interview")}, {countText(data.selections, "selection")}, {countText(data.joinings, "joining")}. {pointsText(data.points)}.
          </p>
          <ActivityBadges badges={data.badges} />
        </CardContent>
      </Card>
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
          <p className="text-xs font-medium text-muted-foreground">Today</p>
          <TargetMeter label="Submissions today" actual={data.todaySubmissions} target={data.dailySubmissionsTarget} className="[&>span]:text-lg [&>span]:font-semibold" />
          <TargetMeter label="Joinings today" actual={data.todayJoinings} target={data.dailyJoiningsTarget} className="[&>span]:text-lg [&>span]:font-semibold" />
          <p className="text-xs text-muted-foreground">
            Submissions then joinings today, against your daily goals{data.dailySubmissionsTarget + data.dailyJoiningsTarget > 0 ? "." : " (none set)."}
          </p>
        </CardContent>
      </Card>
      <Card className="gap-0 py-0">
        <CardContent className="grid gap-2 p-4">
          <p className="text-xs font-medium text-muted-foreground">Your rank</p>
          <p className="tabular text-2xl font-semibold tracking-tight">{rankText(data.rank, data.outOf)}</p>
          <p className="text-xs text-muted-foreground">{role === "TL" ? "Among the team leads who report to your manager" : "Among the recruiters who report to your team lead"}, by joinings then submissions.</p>
        </CardContent>
      </Card>
    </div>
  );
}
