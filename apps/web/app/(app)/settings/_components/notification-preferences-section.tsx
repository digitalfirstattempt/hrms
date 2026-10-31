"use client";

import { NOTIFICATION_KINDS, NOTIFICATION_KIND_LABEL, requiredNotificationReason, type NotificationKind } from "@fa/shared";
import { toast } from "sonner";
import { LoadError } from "@/components/patterns/load-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useNotificationPreferences, useSaveNotificationPreferences } from "@/lib/notifications";

/**
 * "Notifications" (T-788, D-124): which bell kinds the signed-in person gets. A ticked box means they get it. Each tick
 * saves at once. The kinds that ask someone to act or tell them a decision are required: the box is ticked and disabled,
 * with the reason beside it. Which kinds are required is `@fa/shared`'s; the API refuses a mute for one.
 */
export function NotificationPreferencesSection() {
  const { data, error, isPending, refetch } = useNotificationPreferences();
  const save = useSaveNotificationPreferences();

  const toggle = (kind: NotificationKind, receive: boolean) => {
    if (!data) return;
    const muted = receive ? data.muted.filter((k) => k !== kind) : [...data.muted, kind];
    save.mutate(muted, { onError: (e) => toast.error(e.message) });
  };

  return (
    <section aria-labelledby="notifications-heading" className="grid gap-4">
      <div>
        <h2 id="notifications-heading" className="text-xl font-semibold tracking-tight">
          Notifications
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Choose what appears in your bell. Untick a kind to stop getting it. This applies to you only, and only from now on.</p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : (
        <ul className="grid max-w-2xl divide-y rounded-xl border bg-card">
          {NOTIFICATION_KINDS.map((kind) => {
            const reason = requiredNotificationReason(kind);
            const required = reason !== null;
            const id = `notification-kind-${kind}`;
            return (
              <li key={kind}>
                <label htmlFor={id} className={`flex items-start gap-3 p-3 ${required ? "" : "cursor-pointer"}`}>
                  <input
                    id={id}
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:ring-2 focus-visible:ring-ring"
                    checked={required || !data.muted.includes(kind)}
                    disabled={required || save.isPending}
                    aria-describedby={reason ? `${id}-reason` : undefined}
                    onChange={(event) => toggle(kind, event.target.checked)}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{NOTIFICATION_KIND_LABEL[kind]}</span>
                    {reason ? (
                      <span id={`${id}-reason`} className="block text-sm text-muted-foreground">
                        Always on. {reason}
                      </span>
                    ) : null}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
