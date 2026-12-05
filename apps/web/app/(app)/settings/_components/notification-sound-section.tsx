"use client";

import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { LoadError } from "@/components/patterns/load-error";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { errorMessage } from "@/lib/api/errors";
import { useNotificationPreferences, useSetNotificationPreferences } from "@/lib/notifications";

/**
 * "Notification sound" (T-2433, D-22433): the signed-in person's own switch for the short sound the bell plays when a new
 * notification arrives. It is saved on change and only mutes the sound: every notification still arrives. A browser may
 * keep the sound silent until the person has used the page, whatever this says.
 */
export function NotificationSoundSection() {
  const { data, error, isPending, refetch } = useNotificationPreferences();
  const save = useSetNotificationPreferences();

  const onChange = (on: boolean) =>
    save.mutate(
      { soundMuted: !on },
      {
        onSuccess: () => toast.success(on ? "Notification sound is on." : "Notification sound is off."),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <section aria-labelledby="notification-sound-heading" className="grid gap-4">
      <div>
        <h2 id="notification-sound-heading" className="text-xl font-semibold tracking-tight">
          Notification sound
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Play a short sound when a new notification arrives. Turning it off does not stop any notification.</p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-20 max-w-md rounded-xl" />
      ) : (
        <div className="grid max-w-md gap-4 rounded-xl border bg-card p-4">
          <Field id="notification-sound" label="Play a sound for new notifications" hint="Your browser may keep it silent until you have clicked or typed on the page.">
            <Switch id="notification-sound" checked={!data.soundMuted} disabled={save.isPending} onCheckedChange={onChange} />
          </Field>
        </div>
      )}
    </section>
  );
}
