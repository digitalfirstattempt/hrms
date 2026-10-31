"use client";

import { QUICK_ACTION_LABEL, QUICK_ACTION_PARAM, QUICK_ACTION_SLUG, quickActionsForRole } from "@fa/shared";
import { Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useCurrentUser } from "@/lib/session";

/**
 * One-click create buttons for the signed-in role (T-777, F-015). Each goes to the module's page with
 * `?new=1`, where the page's own create form opens. Which buttons show comes from `quickActionsForRole`;
 * the API still checks the create.
 */
export function QuickActions() {
  const me = useCurrentUser();
  const actions = quickActionsForRole(me.role);
  if (actions.length === 0) return null;
  return (
    <section aria-label="Quick actions" className="mb-6 flex flex-wrap gap-2">
      {actions.map((action) => (
        <Button key={action} variant="outline" asChild>
          <Link href={`/${QUICK_ACTION_SLUG[action]}?${QUICK_ACTION_PARAM}=1`}>
            <Plus /> {QUICK_ACTION_LABEL[action]}
          </Link>
        </Button>
      ))}
    </section>
  );
}
