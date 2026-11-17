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
import { DashboardCard } from "./dashboard-card";

/**
 * Live activity for the Owner and Managers (T-792, F-016): the newest 20 things that happened (stage moves, candidates
 * added, interviews, joinings, offer letters), each opening its candidate. The API reads the existing logs in the caller's data
 * scope, so a Manager sees their own clients' events only; this asks again every 30 seconds and shows the list as it comes.
 * An error shows once, in the dashboard's own banner. Rows follow the Figma timeline: a dot, the time, then who did what.
 */
export function LiveActivity() {
  const stageLabel = useStageName();
  const me = useCurrentUser();
  const allowed = canManage(me.role);
  const { data, isPending } = useActivityFeed(allowed);

  if (!allowed || (!isPending && !data)) return null;

  return (
    <DashboardCard id="live-activity-heading" title="Live activity">
      {!data ? (
        <Skeleton className="h-64 rounded-lg" />
      ) : data.items.length === 0 ? (
        <EmptyState compact icon={Activity} title="No activity yet" hint="Stage moves, new candidates, interviews, joinings and offer letters appear here as they happen." />
      ) : (
        <ul className="-mx-2 max-h-80 overflow-y-auto">
          {data.items.map((event) => {
            const detail = activityDetail(event, stageLabel);
            return (
              <li key={event.id}>
                <Link href={activityHref(event)} className="flex items-start gap-3 rounded-md px-2 py-2 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                  <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
                  <span className="tabular w-16 shrink-0 text-xs leading-5 text-muted-foreground">{activityTime(event.at)}</span>
                  <span className="min-w-0">
                    <span className="block">
                      <span className="font-medium">{event.actorName}</span> {ACTIVITY[event.kind].verb} <span className="font-medium">{event.candidateName}</span>
                    </span>
                    {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </DashboardCard>
  );
}
