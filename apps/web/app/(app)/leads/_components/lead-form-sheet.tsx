"use client";

import { LEAD_SOURCE_LABEL, LEAD_SOURCES, type LeadSource } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { contactChanges, contactFieldProblems } from "@/lib/contact-fields";
import { experienceInputToMonths, monthsToExperienceInput } from "./format";
import { useCreateLead, useUpdateLead, type Lead } from "./queries";

/** Add lead (`lead` null) or edit an open lead, in a right-hand sheet. */
export function LeadFormSheet({
  lead,
  open,
  onOpenChange,
  onSaved,
}: {
  lead: Lead | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (lead: Lead) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{lead ? "Edit lead" : "Add lead"}</SheetTitle>
          <SheetDescription>{lead ? lead.name : "Someone sourced from a job portal, referral or walk-in. Convert them into a candidate once screened."}</SheetDescription>
        </SheetHeader>
        {open && <LeadForm key={lead?.id ?? "new"} lead={lead} onCancel={() => onOpenChange(false)} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

function LeadForm({ lead, onCancel, onSaved }: { lead: Lead | null; onCancel: () => void; onSaved: (lead: Lead) => void }) {
  const create = useCreateLead();
  const update = useUpdateLead();
  const save = lead ? update : create;

  const [source, setSource] = useState<LeadSource | "">(lead?.source ?? "");
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [experienceError, setExperienceError] = useState<string | null>(null);
  const [problems, setProblems] = useState<{ phone?: string; email?: string }>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    setSourceError(source === "" ? "Choose where the lead came from." : null);
    const experienceMonths = experienceInputToMonths(text("experience"));
    setExperienceError(experienceMonths === undefined ? "Enter the years of experience, like 2 or 2.5 (0 for a fresher)." : null);
    // The shared Indian mobile and email rules the API checks (T-2441a, D-22441); on edit an unchanged value is neither
    // checked nor sent, so a value saved before the rule never blocks the save.
    const values = { phone: text("phone"), email: text("email") };
    const saved = lead ? { phone: lead.phone, email: lead.email } : undefined;
    const found = contactFieldProblems(values, saved);
    setProblems(found);
    if (source === "" || experienceMonths === undefined || found.phone || found.email) return;

    const fields = {
      name: text("name"),
      source,
      skills: text("skills") || null,
      experienceMonths,
      location: text("location") || null,
      notes: text("notes") || null,
    };
    const onSuccess = (saved: Lead) => {
      toast.success(lead ? `${saved.name} updated.` : `${saved.name} added to leads.`);
      onSaved(saved);
    };
    if (lead) {
      const changed = contactChanges(values, saved);
      const body = { ...fields, ...(changed.phone !== undefined && { phone: values.phone }), ...(changed.email !== undefined && { email: changed.email }) };
      update.mutate({ id: lead.id, body }, { onSuccess });
    } else create.mutate({ ...fields, phone: values.phone, email: values.email || null }, { onSuccess });
  };

  return (
    <Form error={save.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="name" label="Full name" required>
          <Input id="name" name="name" required maxLength={120} defaultValue={lead?.name} placeholder="Deepa" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="phone" label="Mobile number" required error={problems.phone ?? null}>
            <Input id="phone" name="phone" type="tel" required maxLength={20} defaultValue={lead?.phone} placeholder="98765 43210" autoComplete="off" className="font-mono" />
          </Field>
          <Field id="source" label="Source" required error={sourceError}>
            <Select value={source} onValueChange={(v) => setSource(LEAD_SOURCES.find((s) => s === v) ?? "")}>
              <SelectTrigger id="source" className="w-full" {...invalidProps("source", sourceError)}>
                <SelectValue placeholder="Where they came from" />
              </SelectTrigger>
              <SelectContent>
                {LEAD_SOURCES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {LEAD_SOURCE_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <Field id="email" label="Email" error={problems.email ?? null}>
          <Input id="email" name="email" type="email" maxLength={254} defaultValue={lead?.email ?? ""} placeholder="deepa@example.com" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="experience" name="experienceMonths" label="Experience (years)" error={experienceError}>
            <Input
              id="experience"
              name="experience"
              inputMode="decimal"
              defaultValue={monthsToExperienceInput(lead?.experienceMonths ?? null)}
              placeholder="2.5"
              autoComplete="off"
              className="tabular"
              {...invalidProps("experience", experienceError)}
            />
          </Field>
          <Field id="location" label="Location">
            <Input id="location" name="location" maxLength={80} defaultValue={lead?.location ?? ""} placeholder="Pune" />
          </Field>
        </div>
        <Field id="skills" label="Skills">
          <Input id="skills" name="skills" maxLength={200} defaultValue={lead?.skills ?? ""} placeholder="Field sales, BFSI" autoComplete="off" />
        </Field>
        <Field id="notes" label="Notes">
          <Textarea id="notes" name="notes" maxLength={5000} rows={4} defaultValue={lead?.notes ?? ""} placeholder="What they are looking for, when to call" />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : lead ? "Save changes" : "Add lead"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
