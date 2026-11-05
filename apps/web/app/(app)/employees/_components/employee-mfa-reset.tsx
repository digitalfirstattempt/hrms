"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/errors";
import { useMfaStatus, useResetMfa } from "@/lib/mfa";

/**
 * The Owner clears a person's two-step verification (T-866, F-133, D-329): a lost phone with no recovery codes. Their devices
 * are signed out and they set it up again at the next sign-in. Shown to the Owner only; the API refuses everyone else. An Owner
 * who has two-step verification on proves it with a current code first (the API enforces this; the field only follows `enabled`).
 */
export function EmployeeMfaReset({ employeeId, employeeName }: { employeeId: string; employeeName: string }) {
  const [open, setOpen] = useState(false);
  const reset = useResetMfa();
  const status = useMfaStatus();
  const needsCode = status.data?.enabled ?? false;

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) reset.reset();
  }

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
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <Form
            error={reset.error}
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const code = String(new FormData(event.currentTarget).get("code") ?? "").trim();
              reset.mutate(
                { userId: employeeId, code: needsCode ? code : undefined },
                {
                  onSuccess: () => {
                    toast.success("Two-step verification reset.");
                    onOpenChange(false);
                  },
                  onError: (error) => toast.error(errorMessage(error)),
                },
              );
            }}
          >
            <DialogHeader>
              <DialogTitle>Reset two-step verification?</DialogTitle>
              <DialogDescription>{`${employeeName} is signed out on every device and must set up an authenticator app again. This is logged.`}</DialogDescription>
            </DialogHeader>
            {needsCode && (
              <Field id="code" label="Your authentication or recovery code" required hint="Your own code, to confirm it is you.">
                <Input id="code" name="code" autoComplete="one-time-code" required maxLength={32} />
              </Field>
            )}
            <FormErrorNote />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={reset.isPending}>
                {reset.isPending ? "Resetting…" : "Reset"}
              </Button>
            </DialogFooter>
          </Form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
