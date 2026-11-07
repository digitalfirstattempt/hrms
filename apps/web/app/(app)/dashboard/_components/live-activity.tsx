"use client";

import { ACTIVITY, canManage } from "@fa/shared";
import { Activity } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser } from "@/lib/session";
import { useStageName } from "@/lib/pipeline-config";
import { activityDetail, activityHref, activityTime } from "./activity-format";
import { useActivityFeed } from "./activity-queries";

/**
 * Live activity for the Owner and Managers (T-792, F-016): the newest 20 things that happened (stage moves, candidates
 * added, interviews, joinings, offer letters), each opening its candidate. The API reads the existing logs in the caller's data
 * scope, so a Manager sees their own clients' events only; this asks again every 30 seconds and shows the list as it comes.
 * An error shows once, in the dashboard's own banner.
 */
export function LiveActivity() {
  const stageLabel = useStageName();
  const me = useCurrentUser();
  const allowed = canManage(me.role);
  const { data, isPending } = useActivityFeed(allowed);

  if (!allowed || (!isPending && !data)) return null;

  return (
    <section aria-labelledby="live-activity-heading" className="my-6">
      <h2 id="live-activity-heading" className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <Activity className="size-4 text-primary" aria-hidden="true" /> Live activity
      </h2>
      {!data ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : data.items.length === 0 ? (
        <EmptyState compact icon={Activity} title="No activity yet" hint="Stage moves, new candidates, interviews, joinings and offer letters appear here as they happen." />
      ) : (
        <ul className="max-h-96 divide-y overflow-y-auto rounded-xl border bg-card">
          {data.items.map((event) => {
            const detail = activityDetail(event, stageLabel);
            return (
              <li key={event.id}>
                <Link href={activityHref(event)} className="flex items-start justify-between gap-3 px-4 py-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="min-w-0">
                    <span className="block">
                      <span className="font-medium">{event.actorName}</span> {ACTIVITY[event.kind].verb} <span className="font-medium">{event.candidateName}</span>
                    </span>
                    {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
                  </span>
                  <span className="tabular shrink-0 text-xs text-muted-foreground">{activityTime(event.at)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
