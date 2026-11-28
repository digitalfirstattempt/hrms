"use client";

import { CANDIDATE_FIELD_HIDEABLE_ROLES, CANDIDATE_FIELD_HINT_MAX, CANDIDATE_FIELD_LABEL_MAX, CANDIDATE_FIELD_OPTIONS_MAX, CUSTOM_FIELD_TYPES, CUSTOM_FIELD_TYPE_LABEL, type CandidateFieldHideableRole, type CustomFieldType, isChoiceFieldType, ROLE_LABEL } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { CandidateField } from "@/lib/candidate-fields";
import { optionsFromText } from "./candidate-field-options";
import { useCreateCandidateField, useUpdateCandidateField } from "./candidate-field-queries";

/** Add or edit a custom candidate field (T-845, F-112). `field` null with `open` = add; the type is fixed after adding. */
export function CandidateFieldDialog({ open, field, onOpenChange }: { open: boolean; field: CandidateField | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <FieldForm key={field?.id ?? "new"} field={field} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function FieldForm({ field, onDone }: { field: CandidateField | null; onDone: () => void }) {
  const create = useCreateCandidateField();
  const update = useUpdateCandidateField();
  const mutation = field ? update : create;
  const [label, setLabel] = useState(field?.label ?? "");
  const [type, setType] = useState<CustomFieldType>(field?.type ?? "TEXT");
  const [options, setOptions] = useState(field?.options.join("\n") ?? "");
  const [hint, setHint] = useState(field?.hint ?? "");
  const [hidden, setHidden] = useState<CandidateFieldHideableRole[]>(field?.hiddenFromRoles ?? []);
  const [required, setRequired] = useState(field?.requiredAtSubmission ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!label.trim()) found.label = "Enter a name for the field.";
    const list = optionsFromText(options);
    if (isChoiceFieldType(type) && list.length === 0) found.options = "Give at least one option.";
    if (required && hidden.length > 0) found.hidden = "A field that is required at submission cannot be hidden from anyone.";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const shared = { label: label.trim(), hint: hint.trim() || null, hiddenFromRoles: hidden, requiredAtSubmission: required, ...(isChoiceFieldType(type) ? { options: list } : {}) };
    const done = () => {
      toast.success(field ? "Field saved." : "Field added.");
      onDone();
    };
    if (field) update.mutate({ id: field.id, body: shared }, { onSuccess: done });
    else create.mutate({ ...shared, type }, { onSuccess: done });
  };

  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{field ? "Edit custom field" : "Add custom field"}</DialogTitle>
        <DialogDescription>It appears on every candidate form and sheet. Staff fill it in per candidate. You can require it before a candidate is submitted, or hide it from some roles.</DialogDescription>
      </DialogHeader>
      <Field id="field-label" name="label" label="Name" required error={errors.label}>
        <Input id="field-label" value={label} maxLength={CANDIDATE_FIELD_LABEL_MAX} onChange={(e) => {
            setLabel(e.target.value);
            if (mutation.error) mutation.reset();
          }} placeholder="Preferred shift" />
      </Field>
      <Field id="field-type" name="type" label="Type" hint={field ? "The type cannot change once the field is added." : undefined}>
        <select
          id="field-type"
          value={type}
          disabled={field !== null}
          onChange={(e) => setType(e.target.value as CustomFieldType)}
          className="h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
        >
          {CUSTOM_FIELD_TYPES.map((t) => (
            <option key={t} value={t}>
              {CUSTOM_FIELD_TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </Field>
      {isChoiceFieldType(type) && (
        <Field id="field-options" name="options" label="Options" required error={errors.options} hint={`One per line, up to ${CANDIDATE_FIELD_OPTIONS_MAX}. Removing an option keeps it on candidates that already have it.`}>
          <Textarea id="field-options" rows={4} value={options} onChange={(e) => setOptions(e.target.value)} placeholder={"Day\nNight"} />
        </Field>
      )}
      <Field id="field-hint" name="hint" label="Hint" hint="A grey line under the input.">
        <Input id="field-hint" value={hint} maxLength={CANDIDATE_FIELD_HINT_MAX} onChange={(e) => setHint(e.target.value)} />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">Hide from</legend>
        <div className="flex flex-wrap gap-4">
          {CANDIDATE_FIELD_HIDEABLE_ROLES.map((role) => (
            <label key={role} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name={`hide-${role}`}
                className="size-4 accent-primary"
                checked={hidden.includes(role)}
                onChange={(e) => setHidden((now) => (e.target.checked ? [...now, role] : now.filter((r) => r !== role)))}
              />
              {ROLE_LABEL[role]}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">People in a hidden role neither see nor fill in this field. The Owner always does.</p>
        {errors.hidden && (
          <p role="alert" className="text-xs text-destructive">
            {errors.hidden}
          </p>
        )}
      </fieldset>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="requiredAtSubmission" className="mt-0.5 size-4 accent-primary" checked={required} onChange={(e) => setRequired(e.target.checked)} />
        <span>
          Required before a candidate is submitted
          <span className="block text-xs text-muted-foreground">Submitting to a job is refused until this field has a value.</span>
        </span>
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
