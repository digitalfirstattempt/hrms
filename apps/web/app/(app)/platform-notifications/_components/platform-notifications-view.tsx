"use client";

import { ROLE_LABEL, canManageAgencyRegistrations, findNavItem } from "@fa/shared";
import { Lock, Settings } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser } from "@/lib/session";
import { usePlatformNotificationEvents, useSetPlatformNotificationEvent } from "./queries";

/**
 * Notification events (T-1633, D-1180) for a platform admin: one switch per bell kind for every agency. Required kinds
 * are locked on. The page only hides things; the API checks who may read or change.
 */
export function PlatformNotificationsView() {
  const me = useCurrentUser();
  const item = findNavItem("platform-notifications", me.role);
  if (!item) return null;
  if (!canManageAgencyRegistrations(me)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Only a platform admin can.`} />;
  }
  return (
    <>
      <PageHeader title={item.title} description={item.purpose} />
      <Events />
    </>
  );
}

function Events() {
  const { data, error, refetch } = usePlatformNotificationEvents();
  const set = useSetPlatformNotificationEvent();
  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (!data) return <Skeleton className="h-64" />;
  if (data.items.length === 0) return <EmptyState icon={Settings} compact title="No notification kinds" />;
  return (
    <ul className="grid gap-2">
      {data.items.map((e) => (
        <li key={e.kind} className="flex items-center justify-between gap-3 rounded-xl border bg-card px-3 py-2 text-sm">
          <label htmlFor={`ev-${e.kind}`} className="grid min-w-0 gap-0.5">
            <span className="font-medium">{e.label}</span>
            {e.required && (
              <Badge variant="outline" className="w-fit">
                Required
              </Badge>
            )}
          </label>
          <input
            id={`ev-${e.kind}`}
            type="checkbox"
            className="size-4 shrink-0 accent-primary"
            checked={e.enabled}
            disabled={e.required || set.isPending}
            onChange={(ev) => {
              const enabled = ev.target.checked;
              set.mutate(
                { kind: e.kind, enabled },
                {
                  onSuccess: () => toast.success(`${e.label} is ${enabled ? "on" : "off"}.`),
                  onError: (err) => toast.error(err.message),
                },
              );
            }}
          />
        </li>
      ))}
    </ul>
  );
}
