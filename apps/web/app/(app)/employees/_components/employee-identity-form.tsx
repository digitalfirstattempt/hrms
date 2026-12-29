"use client";

import { IDENTITY_FIELD_LABEL, type IdentitySecretField } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { taxNumberProblems } from "@/lib/contact-fields";
import { useUpdateEmployeeIdentity, type EmployeeIdentity, type UpdateEmployeeIdentityBody } from "./queries";

/** The secret inputs: the request key, the form id, and what the API's pattern allows. */
const SECRETS = [
  { field: "AADHAAR", key: "aadhaar", placeholder: "12 digits", hint: "Optional. Only add it when you need it.", inputMode: "numeric" },
  { field: "PAN", key: "pan", placeholder: "ABCDE1234F", hint: "5 letters, 4 digits, 1 letter.", inputMode: "text" },
  { field: "BANK_ACCOUNT", key: "bankAccount", placeholder: "9 to 18 digits", hint: "Digits only.", inputMode: "numeric" },
  { field: "UAN", key: "uan", placeholder: "12 digits", hint: "For the PF filing. Digits only.", inputMode: "numeric" },
  { field: "ESIC_NUMBER", key: "esicNumber", placeholder: "10 or 17 digits", hint: "For the ESIC filing. Digits only.", inputMode: "numeric" },
] as const satisfies readonly {
  field: IdentitySecretField;
  key: "aadhaar" | "pan" | "bankAccount" | "uan" | "esicNumber";
  placeholder: string;
  hint: string;
  inputMode: "numeric" | "text";
}[];

/**
 * Edit form for the identity and bank details, inline in the employee sheet (D-096). A secret input
 * starts empty (the stored value is never sent to the browser): leave it empty to keep it, type to
 * replace it, "Remove" to clear it. The plain fields start with their saved text; emptying one clears it.
 */
export function EmployeeIdentityForm({
  employeeId,
  employeeName,
  identity,
  onDone,
}: {
  employeeId: string;
  employeeName: string;
  identity: EmployeeIdentity;
  onDone: () => void;
}) {
  const update = useUpdateEmployeeIdentity();
  const [removed, setRemoved] = useState<ReadonlySet<IdentitySecretField>>(new Set());

  const [problems, setProblems] = useState<ReturnType<typeof taxNumberProblems>>({});

  const toggleRemoved = (field: IdentitySecretField) =>
    setRemoved((prev) => {
      const next = new Set(prev);
      if (!next.delete(field)) next.add(field);
      return next;
    });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const body: UpdateEmployeeIdentityBody = {
      bankName: text("bankName") || null,
      ifsc: text("ifsc") || null,
      accountHolderName: text("accountHolderName") || null,
    };
    for (const { field, key } of SECRETS) {
      if (removed.has(field)) body[key] = null;
      else if (text(key)) body[key] = text(key);
    }
    const found = taxNumberProblems(body);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    update.mutate(
      { employeeId, body },
      {
        onSuccess: () => {
          toast.success(`Details saved for ${employeeName}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={update.error} className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-lg bg-muted/50 p-3" onSubmit={onSubmit}>
      {SECRETS.map(({ field, key, placeholder, hint, inputMode }) => {
        const label = IDENTITY_FIELD_LABEL[field];
        const current = identity[key];
        const isRemoved = removed.has(field);
        const problem = !isRemoved && (key === "pan") ? problems[key] : undefined;
        return (
          <div key={field} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
            <Field
              id={`identity-${key}`}
              name={key}
              label={label}
              hint={isRemoved ? `${label} will be removed when you save.` : current ? `Saved as ${current}. Leave empty to keep it. ${hint}` : hint}
              error={problem}
            >
              <Input
                id={`identity-${key}`}
                name={key}
                inputMode={inputMode}
                autoComplete="off"
                spellCheck={false}
                placeholder={placeholder}
                disabled={isRemoved}
                className="font-mono"
              />
            </Field>
            {current && (
              <Button type="button" variant="ghost" size="sm" className="w-fit" aria-label={`${isRemoved ? "Keep" : "Remove"} ${label}`} onClick={() => toggleRemoved(field)}>
                {isRemoved ? "Keep it" : "Remove saved value"}
              </Button>
            )}
          </div>
        );
      })}
      <Field id="identity-bankName" name="bankName" label={IDENTITY_FIELD_LABEL.BANK_NAME}>
        <Input id="identity-bankName" name="bankName" defaultValue={identity.bankName ?? ""} maxLength={80} autoComplete="off" />
      </Field>
      <Field id="identity-ifsc" name="ifsc" label={IDENTITY_FIELD_LABEL.IFSC} hint="4 letters, a zero, then 6 letters or digits.">
        <Input id="identity-ifsc" name="ifsc" defaultValue={identity.ifsc ?? ""} maxLength={11} autoComplete="off" spellCheck={false} className="font-mono" />
      </Field>
      <Field id="identity-accountHolderName" name="accountHolderName" label={IDENTITY_FIELD_LABEL.ACCOUNT_HOLDER_NAME}>
        <Input id="identity-accountHolderName" name="accountHolderName" defaultValue={identity.accountHolderName ?? ""} maxLength={120} autoComplete="off" />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save details"}
        </Button>
      </div>
    </Form>
  );
}
