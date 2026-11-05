"use client";

import { CLIENT_ONBOARDING_INVITE_DAYS, CLIENT_ONBOARDING_INVITE_MAX_DAYS } from "@fa/shared";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCreateOnboardingInvite, type CreatedOnboardingInvite } from "./onboarding-queries";

/** The address a client opens. The token is the only secret in it and is shown once, here. */
function linkFor(token: string) {
  return `${window.location.origin}/onboard/${token}`;
}

/** New onboarding link (T-830): who it is for and how long it stays open, then the link to copy. */
export function OnboardingLinkDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <LinkForm onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function LinkForm({ onDone }: { onDone: () => void }) {
  const create = useCreateOnboardingInvite();
  const [created, setCreated] = useState<CreatedOnboardingInvite | null>(null);
  const [copied, setCopied] = useState(false);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const days = Number(form.get("days"));
    create.mutate(
      { companyHint: String(form.get("companyHint") ?? "").trim() || null, days: Number.isInteger(days) && days > 0 ? days : undefined },
      { onSuccess: setCreated },
    );
  };

  const copy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      toast.error("Could not copy. Select the link and copy it by hand.");
    }
  };

  if (created) {
    const link = linkFor(created.token);
    return (
      <>
        <DialogHeader>
          <DialogTitle>Link ready</DialogTitle>
          <DialogDescription>Send this to the client. It is shown only now: close this and you cannot see it again, but you can make another.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <label htmlFor="onboarding-link" className="text-sm font-medium">
            Onboarding link
          </label>
          <div className="flex gap-2">
            <Input id="onboarding-link" readOnly value={link} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <Button type="button" variant="outline" onClick={() => copy(link)} aria-label="Copy the link">
              {copied ? <Check /> : <Copy />}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" onClick={onDone}>
            Done
          </Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>New onboarding link</DialogTitle>
        <DialogDescription>The client opens it, fills in their company details and uploads documents. They see nothing else of yours.</DialogDescription>
      </DialogHeader>
      <Form error={create.error} onSubmit={onSubmit} aria-label="New onboarding link" className="grid gap-4">
        <Field id="companyHint" label="Who is it for" hint="Shown to the client as a greeting. Optional.">
          <Input id="companyHint" name="companyHint" maxLength={160} autoComplete="off" placeholder="Deepa Textiles" />
        </Field>
        <Field id="days" label="Days it stays open" hint={`Default ${CLIENT_ONBOARDING_INVITE_DAYS}, at most ${CLIENT_ONBOARDING_INVITE_MAX_DAYS}.`}>
          <Input id="days" name="days" type="number" min={1} max={CLIENT_ONBOARDING_INVITE_MAX_DAYS} defaultValue={CLIENT_ONBOARDING_INVITE_DAYS} inputMode="numeric" />
        </Field>
        <FormErrorNote />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create link"}
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}
