"use client";

import { CLIENT_CUSTOM_FIELD_LABEL_MAX, CLIENT_CUSTOM_FIELD_OPTION_MAX, CLIENT_CUSTOM_FIELD_OPTIONS_MAX, CLIENT_CUSTOM_FIELD_TYPE_LABEL, CLIENT_CUSTOM_FIELD_TYPES, type ClientCustomFieldType } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { useCreateClientCustomField, useUpdateClientCustomField, type ClientCustomField } from "@/components/patterns/client-custom-field-queries";

/** The choices typed one per line: trimmed, blanks and repeats dropped. */
export function parseOptions(text: string): string[] {
  const seen = new Set<string>();
  for (const line of text.split("\n")) {
    const option = line.trim();
    if (option) seen.add(option);
  }
  return [...seen];
}

/** The first problem with the dialog's values, by field, before anything is sent. */
export function fieldFormErrors(label: string, type: ClientCustomFieldType, options: string[]): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!label.trim()) errors.label = "Enter a name for the field.";
  if (type === "CHOICE") {
    if (options.length === 0) errors.options = "Give a choice field at least one option.";
    else if (options.length > CLIENT_CUSTOM_FIELD_OPTIONS_MAX) errors.options = `Give at most ${CLIENT_CUSTOM_FIELD_OPTIONS_MAX} options.`;
    else if (options.some((o) => o.length > CLIENT_CUSTOM_FIELD_OPTION_MAX)) errors.options = `Keep each option to ${CLIENT_CUSTOM_FIELD_OPTION_MAX} characters.`;
  }
  return errors;
}

/**
 * Add or edit one of a client's submission fields (T-2457, D-22457). `field` null with `open` = add. `onSaved` gets the saved
 * field after the toast (T-2460: an inline "Add question" puts it into the open put-forward form at once).
 */
export function ClientCustomFieldDialog({
  clientId,
  open,
  field,
  onOpenChange,
  onSaved,
}: {
  clientId: string;
  open: boolean;
  field: ClientCustomField | null;
  onOpenChange: (open: boolean) => void;
  onSaved?: (field: ClientCustomField) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <FieldForm key={field?.id ?? "new"} clientId={clientId} field={field} onSaved={onSaved} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function FieldForm({ clientId, field, onSaved, onDone }: { clientId: string; field: ClientCustomField | null; onSaved?: (field: ClientCustomField) => void; onDone: () => void }) {
  const create = useCreateClientCustomField(clientId);
  const update = useUpdateClientCustomField(clientId);
  const mutation = field ? update : create;
  const [label, setLabel] = useState(field?.label ?? "");
  const [type, setType] = useState<ClientCustomFieldType>(field?.type ?? "TEXT");
  const [optionsText, setOptionsText] = useState(field?.options.join("\n") ?? "");
  const [required, setRequired] = useState(field?.required ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The dialog is portalled, but React events still bubble to the form it was opened from (T-2460): keep the submit here.
    event.stopPropagation();
    const options = parseOptions(optionsText);
    const found = fieldFormErrors(label, type, options);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const body = { label: label.trim(), type, options: type === "CHOICE" ? options : [], required };
    const done = (saved: ClientCustomField) => {
      toast.success(field ? "Field saved." : "Field added.");
      onSaved?.(saved);
      onDone();
    };
    // The sentence also shows in the form; the toast makes a refusal (403, or 404 outside the caller's clients) plain at once.
    const failed = (err: Error) => toast.error(errorMessage(err));
    if (field) update.mutate({ id: field.id, body }, { onSuccess: done, onError: failed });
    else create.mutate(body, { onSuccess: done, onError: failed });
  };

  return (
    <Form
      error={mutation.error}
      className="grid gap-4"
      onSubmit={onSubmit}
      // Enter here must not reach an inline form's Enter handler around the button that opened the dialog (T-2460).
      onKeyDown={(event) => event.key === "Enter" && event.stopPropagation()}
    >
      <DialogHeader>
        <DialogTitle>{field ? "Edit submission field" : "Add submission field"}</DialogTitle>
        <DialogDescription>Staff answer it when they put a candidate forward to one of this client&apos;s jobs.</DialogDescription>
      </DialogHeader>
      <Field id="client-field-label" label="Name" required error={errors.label}>
        <Input id="client-field-label" value={label} maxLength={CLIENT_CUSTOM_FIELD_LABEL_MAX} onChange={(event) => setLabel(event.target.value)} placeholder="Willing to work night shifts" />
      </Field>
      <Field id="client-field-type" label="Type">
        <Select value={type} onValueChange={(value) => setType(value as ClientCustomFieldType)}>
          <SelectTrigger id="client-field-type" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CLIENT_CUSTOM_FIELD_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {CLIENT_CUSTOM_FIELD_TYPE_LABEL[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {type === "CHOICE" && (
        <Field id="client-field-options" label="Options" required error={errors.options} hint="One per line.">
          <Textarea id="client-field-options" rows={4} value={optionsText} onChange={(event) => setOptionsText(event.target.value)} placeholder={"Day\nNight"} />
        </Field>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={required} onChange={(event) => setRequired(event.target.checked)} />
        Required to put a candidate forward
      </label>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
