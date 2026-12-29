"use client";

import { CUSTOM_FIELD_ENTITY_LABEL, CUSTOM_FIELD_HIDEABLE_ROLES, CUSTOM_FIELD_HINT_MAX, CUSTOM_FIELD_LABEL_MAX, CUSTOM_FIELD_OPTIONS_MAX, CUSTOM_FIELD_TYPES, CUSTOM_FIELD_TYPE_LABEL, type CustomFieldEntity, type CustomFieldHideableRole, type CustomFieldType, isChoiceFieldType, ROLE_LABEL } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { CustomFieldInputs } from "@/components/patterns/custom-field-inputs";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { CustomField } from "@/lib/custom-field-list";
import type { CustomTexts } from "@/lib/custom-fields";
import { optionsFromText } from "./custom-field-options";
import { useCreateCustomField, useUpdateCustomField } from "./custom-field-queries";

/** Add or edit a custom field of one record kind (T-845, T-2424). `field` null with `open` = add; the type is fixed after adding. */
export function CustomFieldDialog({ open, entity, field, onOpenChange }: { open: boolean; entity: CustomFieldEntity; field: CustomField | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">{open && <FieldForm key={field?.id ?? "new"} entity={entity} field={field} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function FieldForm({ entity, field, onDone }: { entity: CustomFieldEntity; field: CustomField | null; onDone: () => void }) {
  const create = useCreateCustomField();
  const update = useUpdateCustomField();
  const mutation = field ? update : create;
  const [label, setLabel] = useState(field?.label ?? "");
  const [type, setType] = useState<CustomFieldType>(field?.type ?? "TEXT");
  const [options, setOptions] = useState(field?.options.join("\n") ?? "");
  const [hint, setHint] = useState(field?.hint ?? "");
  const [hidden, setHidden] = useState<CustomFieldHideableRole[]>(field?.hiddenFromRoles ?? []);
  const [required, setRequired] = useState(field?.required ?? false);
  const [atSubmission, setAtSubmission] = useState(field?.requiredAtSubmission ?? false);
  const [onForms, setOnForms] = useState(field?.askOnApplicationForms ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [previewTexts, setPreviewTexts] = useState<CustomTexts>({});
  const candidate = entity === "CANDIDATE";
  const list = optionsFromText(options);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!label.trim()) found.label = "Enter a name for the field.";
    if (isChoiceFieldType(type) && list.length === 0) found.options = "Give at least one option.";
    if ((required || atSubmission) && hidden.length > 0) found.hidden = "A required field cannot be hidden from anyone.";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const shared = {
      label: label.trim(),
      hint: hint.trim() || null,
      hiddenFromRoles: hidden,
      required,
      ...(candidate ? { requiredAtSubmission: atSubmission, askOnApplicationForms: onForms } : {}),
      ...(isChoiceFieldType(type) ? { options: list } : {}),
    };
    const done = () => {
      toast.success(field ? "Field saved." : "Field added.");
      onDone();
    };
    if (field) update.mutate({ id: field.id, body: shared }, { onSuccess: done });
    else create.mutate({ ...shared, entity, type }, { onSuccess: done });
  };

  const noun = CUSTOM_FIELD_ENTITY_LABEL[entity].toLowerCase();
  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{field ? "Edit custom field" : "Add custom field"}</DialogTitle>
        <DialogDescription>
          It appears on every {noun} form and sheet. Do not use custom fields for sensitive data such as ID numbers, bank or health details.
        </DialogDescription>
      </DialogHeader>
      <Field id="field-label" name="label" label="Name" required error={errors.label}>
        <Input
          id="field-label"
          value={label}
          maxLength={CUSTOM_FIELD_LABEL_MAX}
          onChange={(e) => {
            setLabel(e.target.value);
            if (mutation.error) mutation.reset();
          }}
          placeholder="Preferred shift"
        />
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
        <Field id="field-options" name="options" label="Options" required error={errors.options} hint={`One per line, up to ${CUSTOM_FIELD_OPTIONS_MAX}. Removing an option keeps it on records that already have it.`}>
          <Textarea id="field-options" rows={4} value={options} onChange={(e) => setOptions(e.target.value)} placeholder={"Day\nNight"} />
        </Field>
      )}
      <Field id="field-hint" name="hint" label="Hint" hint="A grey line under the input.">
        <Input id="field-hint" value={hint} maxLength={CUSTOM_FIELD_HINT_MAX} onChange={(e) => setHint(e.target.value)} />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">Hide from</legend>
        <div className="flex flex-wrap gap-4">
          {CUSTOM_FIELD_HIDEABLE_ROLES.map((role) => (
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
        <input type="checkbox" name="required" className="mt-0.5 size-4 accent-primary" checked={required} onChange={(e) => setRequired(e.target.checked)} />
        <span>
          Required when saving
          <span className="block text-xs text-muted-foreground">A {noun.replace(/s$/, "")} cannot be saved until this field has a value.</span>
        </span>
      </label>
      {candidate && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="requiredAtSubmission" className="mt-0.5 size-4 accent-primary" checked={atSubmission} onChange={(e) => setAtSubmission(e.target.checked)} />
          <span>
            Required before a candidate is submitted
            <span className="block text-xs text-muted-foreground">Submitting to a job is refused until this field has a value.</span>
          </span>
        </label>
      )}
      {candidate && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="askOnApplicationForms" className="mt-0.5 size-4 accent-primary" checked={onForms} onChange={(e) => setOnForms(e.target.checked)} />
          <span>
            Ask on application forms
            <span className="block text-xs text-muted-foreground">
              Anyone with a public job link, and your vendors, see the name and options and can answer. They may leave it blank, even when it is required here. The hint stays with your team.
            </span>
          </span>
        </label>
      )}
      <div className="rounded-lg border bg-muted/30 p-3" data-testid="field-preview">
        <p className="mb-2 text-xs font-medium text-muted-foreground">Preview</p>
        <CustomFieldInputs
          fields={[{ id: "preview", label: label.trim() || "Field name", type, options: list, hint: hint.trim() || null, requiredAtSubmission: candidate && atSubmission, required }]}
          markRequired={!candidate}
          texts={previewTexts}
          errors={{}}
          onChange={(id, text) => setPreviewTexts((now) => ({ ...now, [id]: text }))}
        />
      </div>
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
