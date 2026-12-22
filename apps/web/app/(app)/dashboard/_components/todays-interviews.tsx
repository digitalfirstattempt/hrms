"use client";

import { canAccess, findNavItem, todaysInterviewsHref } from "@fa/shared";
import { CalendarDays } from "lucide-react";
import { ErrorNote } from "@/components/patterns/error-note";
import { InterviewStatusBadge } from "@/components/patterns/interview-status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatTime } from "@/lib/datetime";
import { useInterviews } from "@/lib/interviews";
import { useCurrentUser } from "@/lib/session";
import { DashboardCard } from "./dashboard-card";

/** Most interviews listed on the dashboard; the Interviews page has the rest. */
const SHOWN = 5;

/** The "today" view of interviews (T-305): today's rounds in India time that were not cancelled, soonest first: the rounds the Interviews today tile counts (T-2507). */
export function TodaysInterviews() {
  const me = useCurrentUser();
  const item = findNavItem("interviews", me.role);
  const allowed = item !== undefined && canAccess(me.role, item);
  const { data, isPending, error } = useInterviews("TODAY", 1, SHOWN, allowed, { outcome: "ALL" });

  if (!allowed) return null;
  return (
    <DashboardCard id="todays-interviews" title="Today's schedule" icon={CalendarDays} action={{ href: todaysInterviewsHref(), label: "View all" }}>
      {error ? (
        <ErrorNote variant="plain">{errorMessage(error)}</ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-24" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No interviews today.</p>
      ) : (
        <ol className="grid">
          {data.items.map((interview, i) => (
            <li key={interview.id} className="grid grid-cols-[4.5rem_auto_minmax(0,1fr)] gap-x-3 text-sm">
              <span className="tabular pt-0.5 text-xs text-muted-foreground">{interview.timeSet ? formatTime(interview.scheduledAt) : "No time"}</span>
              <span aria-hidden="true" className="flex flex-col items-center">
                <span className="mt-1.5 size-2.5 shrink-0 rounded-full border-2 border-success bg-card" />
                {i < data.items.length - 1 && <span className="w-px flex-1 bg-border" />}
              </span>
              <span className="min-w-0 pb-4">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">Interview, {interview.submission.candidate.name}</span>
                  <InterviewStatusBadge status={interview.status} rescheduleCount={interview.rescheduleCount} />
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {interview.submission.requirement.title} · Round {interview.round}
                </span>
              </span>
            </li>
          ))}
          {data.total > SHOWN && <li className="text-xs text-muted-foreground">and {data.total - SHOWN} more</li>}
        </ol>
      )}
    </DashboardCard>
  );
}
