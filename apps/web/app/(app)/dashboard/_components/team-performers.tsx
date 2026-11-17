"use client";

import { isTeamLead } from "@fa/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, Trophy, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { DASHBOARD_KEY } from "@/lib/query-keys";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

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
 * The top and the lowest recruiter of the Team Lead's team this month (T-781, F-082, D-117). The API picks both
 * with the Performance leaderboard's ranking over the team lead's own recruiters; this only shows them. Nothing
 * renders for other roles, and an error shows once, in the dashboard's own banner.
 */
export function TeamPerformers() {
  const me = useCurrentUser();
  const mayRead = isTeamLead(me.role);
  const { data, isPending } = useTeamPerformers(mayRead);

  if (!mayRead || (!isPending && !data)) return null;

  return (
    <section aria-labelledby="team-performers-heading">
      <h2 id="team-performers-heading" className="sr-only">
        Your team this month
      </h2>
      {!data ? (
        <Skeleton className="h-36 rounded-xl" />
      ) : data.teamSize === 0 ? (
        <Note>No recruiters report to you yet.</Note>
      ) : (
        <div className="grid h-full grid-cols-1 gap-4 sm:grid-cols-2">
          <PerformerCard
            id="top-recruiter-heading"
            title="Top recruiter (this month)"
            icon={Trophy}
            tone="success"
            performer={data.top}
            empty="No submissions or joinings yet this month."
          />
          <PerformerCard
            id="lowest-performer-heading"
            title="Lowest performer (this month)"
            icon={ArrowDownRight}
            tone="danger"
            performer={data.lowest}
            empty={data.top ? (data.teamSize === 1 ? "You have one recruiter, so there is no one to compare with." : "Everyone on your team is level.") : "No submissions or joinings yet this month."}
          />
        </div>
      )}
    </section>
  );
}

const PERFORMER_TONE = {
  success: { box: "bg-success-soft/60", avatar: "bg-card text-success", icon: "text-success" },
  danger: { box: "bg-danger-soft/60", avatar: "bg-card text-danger", icon: "text-danger" },
} as const;

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function PerformerCard({
  id,
  title,
  icon: Icon,
  tone,
  performer,
  empty,
}: {
  id: string;
  title: string;
  icon: LucideIcon;
  tone: keyof typeof PERFORMER_TONE;
  performer: TeamPerformer | null;
  empty: string;
}) {
  const style = PERFORMER_TONE[tone];
  return (
    <section aria-labelledby={id} className="flex h-full flex-col rounded-xl border bg-card p-4 sm:p-5">
      <h3 id={id} className="mb-3 flex items-center gap-2 text-base font-semibold">
        <Icon className={cn("size-4 shrink-0", style.icon)} aria-hidden="true" />
        {title}
      </h3>
      {performer ? (
        <div className={cn("flex flex-1 items-center gap-3 rounded-lg p-3", style.box)}>
          <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold", style.avatar)} aria-hidden="true">
            {initials(performer.name)}
          </span>
          <span className="min-w-0">
            <span className="block truncate font-semibold">{performer.name}</span>
            <span className="tabular block text-xs text-muted-foreground">
              {count(performer.joinings, "joining")} · {count(performer.submissions, "submission")}
            </span>
            {performer.tiedWith > 0 && <span className="block text-xs text-muted-foreground">Level with {count(performer.tiedWith, "other recruiter")}.</span>}
            <Link href="/performance" className="mt-1 inline-block text-xs font-medium text-primary hover:underline">
              Open Performance
            </Link>
          </span>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed bg-card px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}
