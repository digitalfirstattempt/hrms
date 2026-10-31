"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useChangePassword } from "@/lib/session";

/**
 * "Change password" (T-787, D-122): the signed-in person's own password, checked against the current one.
 * Every other device is signed out; this one stays signed in. The new-password rule is the API's (8 or more
 * characters, like the one the Owner sets when adding a person); the field only repeats it as a hint.
 */
export function PasswordSection() {
  const change = useChangePassword();
  const formRef = useRef<HTMLFormElement>(null);
  const [mismatch, setMismatch] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get("newPassword") ?? "");
    if (newPassword !== String(form.get("confirm") ?? "")) {
      setMismatch("The two new passwords do not match.");
      return;
    }
    setMismatch(null);
    change.mutate(
      { currentPassword: String(form.get("currentPassword") ?? ""), newPassword },
      {
        onSuccess: () => {
          toast.success("Password changed. Other devices are signed out.");
          formRef.current?.reset();
        },
      },
    );
  };

  return (
    <section aria-labelledby="password-heading" className="grid gap-4">
      <div>
        <h2 id="password-heading" className="text-xl font-semibold tracking-tight">
          Change password
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">You stay signed in here. Anyone else signed in with your login is signed out.</p>
      </div>
      <Form ref={formRef} error={change.error} className="grid max-w-md gap-4 rounded-xl border bg-card p-4" onSubmit={onSubmit}>
        <Field id="currentPassword" label="Current password" required>
          <Input id="currentPassword" name="currentPassword" type="password" autoComplete="current-password" required maxLength={256} />
        </Field>
        <Field id="newPassword" label="New password" required hint="At least 8 characters.">
          <Input id="newPassword" name="newPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={256} />
        </Field>
        <Field id="confirm" label="Repeat new password" required error={mismatch}>
          <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required maxLength={256} aria-invalid={mismatch ? true : undefined} />
        </Field>
        <FormErrorNote />
        <div>
          <Button type="submit" disabled={change.isPending}>
            {change.isPending ? "Saving…" : "Change password"}
          </Button>
        </div>
      </Form>
    </section>
  );
}
