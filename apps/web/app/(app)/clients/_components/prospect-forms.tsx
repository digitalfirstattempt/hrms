"use client";

import { CLIENT_PROSPECT_TEXT_MAX, INQUIRY_SOURCE_LABEL, INQUIRY_SOURCES, type InquirySource } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useCreateInquiry, useCreateProspect, useUpdateProspect, type ClientInquiry, type ClientProspect } from "./prospect-queries";

function SourceSelect({ value, onChange }: { value: InquirySource; onChange: (source: InquirySource) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(INQUIRY_SOURCES.find((s) => s === v) ?? "MANUAL")}>
      <SelectTrigger id="source" className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {INQUIRY_SOURCES.map((s) => (
          <SelectItem key={s} value={s}>
            {INQUIRY_SOURCE_LABEL[s]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function text(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

/** Add a prospect (`prospect` null) or edit one, in a right-hand sheet. */
export function ProspectFormSheet({ prospect, open, onOpenChange }: { prospect: ClientProspect | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{prospect ? "Edit prospect" : "Add prospect"}</SheetTitle>
          <SheetDescription>{prospect ? prospect.company : "A company you hope to win as a client."}</SheetDescription>
        </SheetHeader>
        {open && <ProspectForm key={prospect?.id ?? "new"} prospect={prospect} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function ProspectForm({ prospect, onDone }: { prospect: ClientProspect | null; onDone: () => void }) {
  const create = useCreateProspect();
  const update = useUpdateProspect();
  const save = prospect ? update : create;
  const [source, setSource] = useState<InquirySource>(prospect?.source ?? "MANUAL");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      company: text(form, "company"),
      contactName: text(form, "contactName") || null,
      email: text(form, "email") || null,
      phone: text(form, "phone") || null,
      industry: text(form, "industry") || null,
      location: text(form, "location") || null,
      source,
      notes: text(form, "notes") || null,
    };
    const onSuccess = (saved: ClientProspect) => {
      toast.success(prospect ? `${saved.company} updated.` : `${saved.company} added.`);
      onDone();
    };
    if (prospect) update.mutate({ id: prospect.id, body }, { onSuccess });
    else create.mutate(body, { onSuccess });
  };

  return (
    <Form error={save.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="company" label="Company" required>
          <Input id="company" name="company" required maxLength={160} defaultValue={prospect?.company} placeholder="Deepa Textiles Pvt Ltd" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="contactName" label="Contact person">
            <Input id="contactName" name="contactName" maxLength={120} defaultValue={prospect?.contactName ?? ""} placeholder="Deepa" autoComplete="off" />
          </Field>
          <Field id="source" label="Source" required>
            <SourceSelect value={source} onChange={setSource} />
          </Field>
          <Field id="email" label="Email">
            <Input id="email" name="email" type="email" maxLength={254} defaultValue={prospect?.email ?? ""} autoComplete="off" />
          </Field>
          <Field id="phone" label="Mobile number">
            <Input id="phone" name="phone" type="tel" maxLength={20} defaultValue={prospect?.phone ?? ""} placeholder="98765 43210" autoComplete="off" className="font-mono" />
          </Field>
          <Field id="industry" label="Industry">
            <Input id="industry" name="industry" maxLength={80} defaultValue={prospect?.industry ?? ""} placeholder="BFSI" autoComplete="off" />
          </Field>
          <Field id="location" label="Location">
            <Input id="location" name="location" maxLength={80} defaultValue={prospect?.location ?? ""} placeholder="Pune" autoComplete="off" />
          </Field>
        </div>
        <Field id="notes" label="Notes">
          <Textarea id="notes" name="notes" maxLength={CLIENT_PROSPECT_TEXT_MAX} rows={4} defaultValue={prospect?.notes ?? ""} />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : prospect ? "Save changes" : "Add prospect"}
        </Button>
      </SheetFooter>
    </Form>
  );
}

/** Log a client inquiry as received; the API routes it by its source's rule and opens a prospect. */
export function InquiryFormSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Log inquiry</SheetTitle>
          <SheetDescription>It goes to the person set for its source and starts a prospect.</SheetDescription>
        </SheetHeader>
        {open && <InquiryForm onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function InquiryForm({ onDone }: { onDone: () => void }) {
  const create = useCreateInquiry();
  const [source, setSource] = useState<InquirySource>("WEBSITE");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate(
      {
        source,
        name: text(form, "name"),
        company: text(form, "company") || null,
        email: text(form, "email") || null,
        phone: text(form, "phone") || null,
        message: text(form, "message"),
      },
      {
        onSuccess: (saved: ClientInquiry) => {
          toast.success(`Inquiry routed to ${saved.assignee.name}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={create.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="source" label="Source" required>
          <SourceSelect value={source} onChange={setSource} />
        </Field>
        <Field id="name" label="Name" required>
          <Input id="name" name="name" required maxLength={120} placeholder="Deepa" autoComplete="off" />
        </Field>
        <Field id="company" label="Company">
          <Input id="company" name="company" maxLength={160} autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="email" label="Email">
            <Input id="email" name="email" type="email" maxLength={254} autoComplete="off" />
          </Field>
          <Field id="phone" label="Mobile number">
            <Input id="phone" name="phone" type="tel" maxLength={20} autoComplete="off" className="font-mono" />
          </Field>
        </div>
        <Field id="message" label="Message" required>
          <Textarea id="message" name="message" required maxLength={CLIENT_PROSPECT_TEXT_MAX} rows={5} />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Saving…" : "Log inquiry"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
