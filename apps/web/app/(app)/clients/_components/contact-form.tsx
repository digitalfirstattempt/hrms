"use client";

import { CLIENT_CONTACT_ESCALATION_LEVELS, CLIENT_CONTACT_FUNCTIONS, CLIENT_CONTACT_FUNCTION_LABEL, type ClientContactFunction } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { contactChanges, contactFieldProblems } from "@/lib/contact-fields";
import { useCreateContact, useUpdateContact, type ClientContact } from "./queries";

/**
 * Add (`contact` null) or edit a contact, inline in the client sheet so a second sheet never
 * stacks on the first. Marking it primary clears the client's other primary contact (D-016).
 */
export function ContactForm({ clientId, contact, onDone }: { clientId: string; contact: ClientContact | null; onDone: () => void }) {
  const create = useCreateContact(clientId);
  const update = useUpdateContact(clientId);
  const save = contact ? update : create;
  const [fn, setFn] = useState<ClientContactFunction>(contact?.function ?? "OTHER");
  const [level, setLevel] = useState(String(contact?.escalationLevel ?? 1));
  const [problems, setProblems] = useState<{ phone?: string; email?: string }>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    // The shared phone and email rules (T-2441); on edit an unchanged value is neither checked nor sent.
    const values = { phone: text("phone"), email: text("email") };
    const saved = contact ? { phone: contact.phone, email: contact.email } : undefined;
    const found = contactFieldProblems(values, saved);
    setProblems(found);
    if (found.phone || found.email) return;
    const body = {
      name: text("name"),
      designation: text("designation") || null,
      ...contactChanges(values, saved),
      function: fn,
      escalationLevel: Number(level),
      isPrimary: form.get("isPrimary") === "on",
    };
    const onSuccess = (saved: ClientContact) => {
      toast.success(contact ? `${saved.name} updated.` : `${saved.name} added.`);
      onDone();
    };
    if (contact) update.mutate({ id: contact.id, body }, { onSuccess });
    else create.mutate(body, { onSuccess });
  };

  return (
    <Form error={save.error} onSubmit={onSubmit} aria-label={contact ? `Edit ${contact.name}` : "Add contact"} className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field id="contact-name" name="name" label="Name" required>
          <Input id="contact-name" name="name" required maxLength={120} defaultValue={contact?.name} placeholder="Deepa" autoComplete="off" />
        </Field>
        <Field id="contact-designation" name="designation" label="Designation">
          <Input id="contact-designation" name="designation" maxLength={80} defaultValue={contact?.designation ?? ""} placeholder="HR manager" />
        </Field>
        <Field id="contact-phone" name="phone" label="Phone" error={problems.phone ?? null} hint="Indian mobile number, with or without +91.">
          <Input id="contact-phone" name="phone" type="tel" maxLength={20} {...invalidProps("contact-phone", problems.phone ?? null)} defaultValue={contact?.phone ?? ""} placeholder="+91 98765 43210" />
        </Field>
        <Field id="contact-email" name="email" label="Email" error={problems.email ?? null}>
          <Input id="contact-email" name="email" type="email" maxLength={254} {...invalidProps("contact-email", problems.email ?? null)} defaultValue={contact?.email ?? ""} placeholder="deepa@example.test" />
        </Field>
        <Field id="contact-function" name="function" label="Function">
          <Select value={fn} onValueChange={(v) => setFn(CLIENT_CONTACT_FUNCTIONS.find((f) => f === v) ?? "OTHER")}>
            <SelectTrigger id="contact-function" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CLIENT_CONTACT_FUNCTIONS.map((f) => (
                <SelectItem key={f} value={f}>
                  {CLIENT_CONTACT_FUNCTION_LABEL[f]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="contact-level" name="escalationLevel" label="Escalation level">
          <Select value={level} onValueChange={setLevel}>
            <SelectTrigger id="contact-level" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CLIENT_CONTACT_ESCALATION_LEVELS.map((l) => (
                <SelectItem key={l} value={String(l)}>
                  {`Level ${l}${l === 1 ? " (first call)" : l === 3 ? " (last resort)" : ""}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" name="isPrimary" className="size-4 accent-primary" defaultChecked={contact?.isPrimary ?? false} />
        Primary contact
      </label>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? "Saving…" : contact ? "Save contact" : "Add contact"}
        </Button>
      </div>
    </Form>
  );
}
