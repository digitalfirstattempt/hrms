"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/errors";
import { useResetMfa } from "@/lib/mfa";

/**
 * The Owner clears a person's two-step verification (T-866, F-133, D-329): a lost phone with no recovery codes. Their devices
 * are signed out and they set it up again at the next sign-in. Shown to the Owner only; the API refuses everyone else.
 */
export function EmployeeMfaReset({ employeeId, employeeName }: { employeeId: string; employeeName: string }) {
  const [open, setOpen] = useState(false);
  const reset = useResetMfa();
  return (
    <section aria-labelledby={`mfa-reset-${employeeId}`} className="grid gap-2">
      <h3 id={`mfa-reset-${employeeId}`} className="text-sm font-semibold">
        Two-step verification
      </h3>
      <p className="text-xs text-muted-foreground">If {employeeName} lost their phone and their recovery codes, reset it. They sign in with a password and set it up again.</p>
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
          Reset two-step verification
        </Button>
      </div>
      <ArchiveDialog
        open={open}
        onOpenChange={setOpen}
        title="Reset two-step verification?"
        description={`${employeeName} is signed out on every device and must set up an authenticator app again. This is logged.`}
        confirmLabel="Reset"
        pendingLabel="Resetting…"
        pending={reset.isPending}
        onConfirm={() =>
          reset.mutate(employeeId, {
            onSuccess: () => {
              toast.success("Two-step verification reset.");
              setOpen(false);
            },
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </section>
  );
}
