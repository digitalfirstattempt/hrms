"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarClock, Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Button } from "@/components/ui/button";
import { useAgencyAccess, type AgencyAccess } from "@/lib/agency-access";
import { formatBusinessDate, kolkataDay } from "@/lib/datetime";
import { cn } from "@/lib/utils";

/** Pages that stay open while the agency is suspended: the way back and the way to ask for help. */
const OPEN_WHEN_SUSPENDED = ["/subscription", "/support"];

const day = (iso: string) => formatBusinessDate(kolkataDay(iso));

/** The sentence of the banner for a state that is not suspended, or null when there is nothing to say. */
function bannerText(a: AgencyAccess): string | null {
  if (a.notice === "TRIAL_ENDING" && a.periodEnd) return `Your free trial ends on ${day(a.periodEnd)}.`;
  if (a.notice === "PLAN_ENDING" && a.periodEnd) return `Your plan ends on ${day(a.periodEnd)}.`;
  if (a.state === "GRACE" && a.periodEnd) {
    const until = a.nextStateAt ? ` The workspace becomes read only on ${day(a.nextStateAt)}.` : "";
    return `Your plan ended on ${day(a.periodEnd)}. Everything still works for now.${until}`;
  }
  if (a.state === "RESTRICTED") {
    const until = a.nextStateAt ? ` It is suspended on ${day(a.nextStateAt)}.` : "";
    return `Your plan has ended, so the workspace is read only. You can look at everything but not change it.${until}`;
  }
  return null;
}

/**
 * The agency's access state in the staff shell (T-826, F-093, D-750). Ending, grace and read-only states show a banner
 * above the page; a suspended agency sees a full message in place of every page except Subscription and Support. The
 * Owner gets the link to renew. This only shows the state: the API refuses the blocked calls (403 `AGENCY_RESTRICTED`
 * or `AGENCY_SUSPENDED`).
 *
 * The page keeps one place in the tree before and after the state loads. A second `return children` would mount it
 * again when the state arrives and lose what the person opened or typed in that time (T-2507c).
 */
export function AgencyAccessGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { data } = useAgencyAccess();
  if (data?.state === "SUSPENDED" && !OPEN_WHEN_SUSPENDED.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    const byPlatform = data.notice === "SUSPENDED_BY_PLATFORM";
    return (
      <EmptyState
        icon={Lock}
        title="Your agency is suspended"
        hint={
          byPlatform
            ? "The platform has suspended this agency. Contact support to have it reactivated."
            : data.canManageSubscription
              ? "Your plan ended and the grace period is over. Choose a plan to reactivate the workspace."
              : "Your plan ended and the grace period is over. Ask your Owner to choose a plan."
        }
        action={
          <div className="flex flex-wrap justify-center gap-2">
            {data.canManageSubscription && !byPlatform && (
              <Button asChild>
                <Link href="/subscription">Choose a plan</Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href="/support">Contact support</Link>
            </Button>
          </div>
        }
      />
    );
  }

  const text = data?.state === "SUSPENDED" ? "Your agency is suspended. Only Subscription and Support are open." : data ? bannerText(data) : null;
  return (
    <>
      {data && text && (
        <div
          role="status"
          className={cn(
            "mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-3 text-sm",
            data.state === "RESTRICTED" || data.state === "SUSPENDED" ? "border-danger/30 bg-danger-soft text-danger" : "border-warning/30 bg-warning-soft text-warning",
          )}
        >
          <CalendarClock className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{text}</span>
          {data.canManageSubscription && (
            <Button asChild size="sm" variant="outline">
              <Link href="/subscription">{data.state === "FULL" ? "Choose a plan" : "Renew"}</Link>
            </Button>
          )}
        </div>
      )}
      {children}
    </>
  );
}
