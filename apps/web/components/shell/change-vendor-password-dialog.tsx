"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useChangeVendorPassword } from "@/lib/vendor-session";

/**
 * "Change password" in the vendor portal (T-706, D-080): the vendor's own password, checked against
 * the current one. Every other open session of this login ends; this device stays signed in.
 */
export function ChangeVendorPasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <ChangeForm onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function ChangeForm({ onDone }: { onDone: () => void }) {
  const change = useChangeVendorPassword();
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
          onDone();
        },
      },
    );
  };

  return (
    <Form error={change.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>Change password</DialogTitle>
        <DialogDescription>Anyone else signed in with this login is signed out. Do not share the login: each agency has one.</DialogDescription>
      </DialogHeader>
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
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={change.isPending}>
          {change.isPending ? "Saving…" : "Change password"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
