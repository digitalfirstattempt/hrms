"use client";

import { DATA_LOG_REMARK_MAX, DATA_LOG_STATUS_LABEL, DATA_LOG_STATUSES, LEAD_SOURCE_LABEL, LEAD_SOURCES, type DataLogStatus, type LeadSource } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useCreateDataLogEntry, useUpdateDataLogEntry, type DataLogEntry } from "./queries";

/** Add a row (`entry` null) or edit one, in a right-hand sheet. */
export function DataLogFormSheet({ entry, open, onOpenChange }: { entry: DataLogEntry | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{entry ? "Edit row" : "Add to data log"}</SheetTitle>
          <SheetDescription>{entry ? entry.name : "Someone you are tracking. Only you and the managers above you can see your data log."}</SheetDescription>
        </SheetHeader>
        {open && <DataLogForm key={entry?.id ?? "new"} entry={entry} onCancel={() => onOpenChange(false)} onSaved={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function DataLogForm({ entry, onCancel, onSaved }: { entry: DataLogEntry | null; onCancel: () => void; onSaved: () => void }) {
  const create = useCreateDataLogEntry();
  const update = useUpdateDataLogEntry();
  const save = entry ? update : create;

  const [source, setSource] = useState<LeadSource | "">(entry?.source ?? "");
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [status, setStatus] = useState<DataLogStatus>(entry?.status ?? "NEW");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    setSourceError(source === "" ? "Choose where the person came from." : null);
    if (source === "") return;

    const fields = {
      name: text("name"),
      phone: text("phone"),
      source,
      status,
      nextFollowUpOn: text("nextFollowUpOn") || null,
      remark: text("remark") || null,
    };
    const onSuccess = (saved: DataLogEntry) => {
      toast.success(entry ? `${saved.name} updated.` : `${saved.name} added to your data log.`);
      onSaved();
    };
    if (entry) update.mutate({ id: entry.id, body: fields }, { onSuccess });
    else create.mutate(fields, { onSuccess });
  };

  return (
    <Form error={save.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="name" label="Full name" required>
          <Input id="name" name="name" required maxLength={120} defaultValue={entry?.name} placeholder="Deepa" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="phone" label="Mobile number" required>
            <Input id="phone" name="phone" type="tel" required maxLength={20} defaultValue={entry?.phone} placeholder="98765 43210" autoComplete="off" className="font-mono" />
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
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="status" label="Status" required>
            <Select value={status} onValueChange={(v) => setStatus(DATA_LOG_STATUSES.find((s) => s === v) ?? "NEW")}>
              <SelectTrigger id="status" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DATA_LOG_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {DATA_LOG_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="nextFollowUpOn" label="Next follow-up">
            <Input id="nextFollowUpOn" name="nextFollowUpOn" type="date" defaultValue={entry?.nextFollowUpOn ?? ""} />
          </Field>
        </div>
        <Field id="remark" label="Remark">
          <Textarea id="remark" name="remark" maxLength={DATA_LOG_REMARK_MAX} rows={4} defaultValue={entry?.remark ?? ""} placeholder="What they said, when to call" />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : entry ? "Save changes" : "Add to data log"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
