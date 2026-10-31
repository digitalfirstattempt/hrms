"use client";

import { POLICY_BODY_MAX, POLICY_TITLE_MAX } from "@fa/shared";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { usePublishPolicy, useRevisePolicy, type Policy } from "./queries";

/**
 * Publish a new policy, or revise one (`policy` set): a revision publishes the next version, so everyone is asked
 * to acknowledge again (D-107). Text only; there is no file field.
 */
export function PolicyFormSheet({ open, policy, onOpenChange }: { open: boolean; policy: Policy | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{policy ? `Revise ${policy.title}` : "Publish policy"}</SheetTitle>
          <SheetDescription>
            {policy
              ? `Saving publishes version ${policy.version + 1}. Everyone has to read it and confirm again.`
              : "Everyone in the company is asked to read it and confirm."}
          </SheetDescription>
        </SheetHeader>
        {open && <PolicyForm key={policy ? `${policy.id}-${policy.version}` : "new"} policy={policy} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function PolicyForm({ policy, onDone }: { policy: Policy | null; onDone: () => void }) {
  const publish = usePublishPolicy();
  const revise = useRevisePolicy(policy?.id ?? "");
  const mutation = policy ? revise : publish;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields = { title: String(form.get("title") ?? ""), body: String(form.get("body") ?? "") };
    const onSuccess = () => {
      toast.success(policy ? `Version ${policy.version + 1} published.` : "Policy published.");
      onDone();
    };
    if (policy) revise.mutate({ ...fields, version: policy.version }, { onSuccess });
    else publish.mutate(fields, { onSuccess });
  };

  return (
    <Form error={mutation.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="title" label="Title" required>
          <Input id="title" name="title" required maxLength={POLICY_TITLE_MAX} autoComplete="off" defaultValue={policy?.title} placeholder="e.g. Leave policy" />
        </Field>
        <Field id="body" label="Policy" required hint="Plain text. Line breaks are kept.">
          <Textarea id="body" name="body" required maxLength={POLICY_BODY_MAX} rows={14} defaultValue={policy?.body} />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : policy ? `Publish version ${policy.version + 1}` : "Publish policy"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
