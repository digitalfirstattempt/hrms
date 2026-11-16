"use client";

import { QUICK_ACTION_LABEL, QUICK_ACTION_PARAM, QUICK_ACTION_SLUG, quickActionsForRole, type QuickAction } from "@fa/shared";
import { Building2, CalendarPlus, ClipboardPlus, FilePlus2, UserPlus, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useCurrentUser } from "@/lib/session";
import { DashboardCard } from "./dashboard-card";

const ACTION_ICON: Record<QuickAction, LucideIcon> = {
  ADD_REQUIREMENT: ClipboardPlus,
  ADD_CANDIDATE: UserPlus,
  SCHEDULE_INTERVIEW: CalendarPlus,
  RAISE_INVOICE: FilePlus2,
  ADD_VENDOR: Building2,
};

/**
 * One-click create buttons for the signed-in role (T-777, F-015), as the Figma quick action tiles. Each goes to the
 * module's page with `?new=1`, where the page's own create form opens. Which buttons show comes from
 * `quickActionsForRole`; the API still checks the create.
 */
export function QuickActions() {
  const me = useCurrentUser();
  const actions = quickActionsForRole(me.role);
  if (actions.length === 0) return null;
  return (
    <DashboardCard id="quick-actions-heading" title="Quick actions">
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-3">
        {actions.map((action) => {
          const Icon = ACTION_ICON[action];
          return (
            <li key={action}>
              <Link
                href={`/${QUICK_ACTION_SLUG[action]}?${QUICK_ACTION_PARAM}=1`}
                className="flex h-full flex-col items-center justify-center gap-2 rounded-lg border bg-muted/40 px-2 py-4 text-center text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary-soft text-primary">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                {QUICK_ACTION_LABEL[action]}
              </Link>
            </li>
          );
        })}
      </ul>
    </DashboardCard>
  );
}
