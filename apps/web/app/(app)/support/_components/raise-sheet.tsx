"use client";

import { useState } from "react";
import {
  SUPPORT_REQUEST_CATEGORIES,
  SUPPORT_REQUEST_CATEGORY_LABEL,
  SUPPORT_REQUEST_DESCRIPTION_MAX,
  SUPPORT_REQUEST_SUBJECT_MAX,
  type SupportRequestCategory,
} from "@fa/shared";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useRaiseSupportRequest, type SupportRequest } from "./queries";

/** Ask the platform for help (T-828, D-700). The agency and the person come from the session, never the form. */
export function RaiseSheet({ open, onOpenChange, onRaised }: { open: boolean; onOpenChange: (open: boolean) => void; onRaised: (request: SupportRequest) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>New support request</SheetTitle>
          <SheetDescription>Tell the platform team what you need. Answers show up here.</SheetDescription>
        </SheetHeader>
        {open && <RaiseForm onRaised={onRaised} onCancel={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function RaiseForm({ onRaised, onCancel }: { onRaised: (request: SupportRequest) => void; onCancel: () => void }) {
  const raise = useRaiseSupportRequest();
  const [category, setCategory] = useState<SupportRequestCategory>("QUESTION");
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    raise.mutate(
      { category, subject: String(data.get("subject") ?? "").trim(), description: String(data.get("description") ?? "").trim() },
      {
        onSuccess: (request) => {
          toast.success("Request sent.");
          onRaised(request);
          onCancel();
        },
      },
    );
  };
  return (
    <Form error={raise.error} onSubmit={onSubmit} aria-label="New support request" className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="gap-4">
        <Field id="support-category" label="About" required>
          <Select value={category} onValueChange={(v) => setCategory(v as SupportRequestCategory)}>
            <SelectTrigger id="support-category" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SUPPORT_REQUEST_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {SUPPORT_REQUEST_CATEGORY_LABEL[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="support-subject" name="subject" label="Subject" required>
          <Input id="support-subject" name="subject" required maxLength={SUPPORT_REQUEST_SUBJECT_MAX} placeholder="Change our plan to yearly" />
        </Field>
        <Field id="support-description" name="description" label="What do you need" required>
          <Textarea id="support-description" name="description" required rows={5} maxLength={SUPPORT_REQUEST_DESCRIPTION_MAX} placeholder="We would like to move to the yearly plan from next month." />
        </Field>
        <FormErrorNote />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={raise.isPending}>
          {raise.isPending ? "Sending…" : "Send request"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
