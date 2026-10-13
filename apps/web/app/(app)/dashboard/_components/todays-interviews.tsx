"use client";

import { canAccess, findNavItem } from "@fa/shared";
import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { InterviewStatusBadge } from "@/app/(app)/interviews/_components/interview-status-badge";
import { useInterviews } from "@/app/(app)/interviews/_components/queries";
import { ErrorNote } from "@/components/patterns/error-note";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatTime } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";

/** Most interviews listed on the dashboard; the Interviews page has the rest. */
const SHOWN = 5;

/** The "today" view of interviews (T-305): rounds scheduled for today in India time, soonest first. */
export function TodaysInterviews() {
  const me = useCurrentUser();
  const item = findNavItem("interviews", me.role);
  const allowed = item !== undefined && canAccess(me.role, item);
  const { data, isPending, error } = useInterviews("TODAY", 1, SHOWN, allowed);

  if (!allowed) return null;
  return (
    <section aria-labelledby="todays-interviews" className="mb-6 rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="todays-interviews" className="flex items-center gap-2 text-base font-semibold">
          <CalendarDays className="size-4 text-primary" /> Interviews today
        </h2>
        <Link href="/interviews?when=TODAY" className="text-sm text-primary hover:underline">
          View all
        </Link>
      </div>
      {error ? (
        <ErrorNote variant="plain">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-10" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No interviews today.</p>
      ) : (
        <ul className="grid gap-2">
          {data.items.map((interview) => (
            <li key={interview.id} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="tabular mr-2 font-medium">{formatTime(interview.scheduledAt)}</span>
                <span>{interview.submission.candidate.name}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · Round {interview.round} · {interview.submission.requirement.title}
                </span>
              </span>
              <InterviewStatusBadge status={interview.status} />
            </li>
          ))}
          {data.total > SHOWN && <li className="text-xs text-muted-foreground">and {data.total - SHOWN} more</li>}
        </ul>
      )}
    </section>
  );
}
