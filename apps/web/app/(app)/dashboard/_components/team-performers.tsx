"use client";

import { isTeamLead } from "@fa/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, Trophy } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { DASHBOARD_KEY } from "@/lib/query-keys";
import { useCurrentUser } from "@/lib/session";

type TeamPerformer = components["schemas"]["TeamPerformer"];

/** `GET /dashboard/team-performers` (Team Lead only). Under `DASHBOARD_KEY`, so a write marks it stale like the tiles. */
function useTeamPerformers(enabled: boolean) {
  return useQuery({
    queryKey: [...DASHBOARD_KEY, "team-performers"],
    queryFn: () => unwrap(api.GET("/dashboard/team-performers")),
    enabled,
  });
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/**
 * The top and the lowest recruiter of the Team Lead's team this month (T-781, F-082, D-115). The API picks both
 * with the Performance leaderboard's ranking over the team lead's own recruiters; this only shows them. Nothing
 * renders for other roles, and an error shows once, in the dashboard's own banner.
 */
export function TeamPerformers() {
  const me = useCurrentUser();
  const mayRead = isTeamLead(me.role);
  const { data, isPending } = useTeamPerformers(mayRead);

  if (!mayRead || (!isPending && !data)) return null;

  return (
    <section aria-labelledby="team-performers-heading" className="my-6">
      <h2 id="team-performers-heading" className="mb-3 text-sm font-semibold">
        Your team this month
      </h2>
      {!data ? (
        <Skeleton className="h-28 rounded-xl" />
      ) : data.teamSize === 0 ? (
        <Note>No recruiters report to you yet.</Note>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <PerformerCard
            title="Top recruiter"
            icon={<Trophy className="size-4 text-success" />}
            performer={data.top}
            empty="No submissions or joinings yet this month."
          />
          <PerformerCard
            title="Lowest performer"
            icon={<ArrowDownRight className="size-4 text-warning" />}
            performer={data.lowest}
            empty={data.top ? (data.teamSize === 1 ? "You have one recruiter, so there is no one to compare with." : "Everyone on your team is level.") : "No submissions or joinings yet this month."}
          />
        </div>
      )}
    </section>
  );
}

function PerformerCard({ title, icon, performer, empty }: { title: string; icon: ReactNode; performer: TeamPerformer | null; empty: string }) {
  return (
    <Card className="gap-0 py-0">
      <CardContent className="p-4">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          {icon}
          {title}
        </p>
        {performer ? (
          <>
            <p className="mt-1 truncate text-lg font-semibold tracking-tight">{performer.name}</p>
            <p className="tabular mt-0.5 text-sm text-muted-foreground">
              {count(performer.joinings, "joining")} · {count(performer.submissions, "submission")}
            </p>
            {performer.tiedWith > 0 && <p className="mt-1 text-xs text-muted-foreground">Level with {count(performer.tiedWith, "other recruiter")}.</p>}
            <Link href="/performance" className="mt-2 inline-block text-xs font-medium text-primary hover:underline">
              Open Performance
            </Link>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">{empty}</p>
        )}
      </CardContent>
    </Card>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed bg-card px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}
