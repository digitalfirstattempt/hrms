"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/errors";
import { Field } from "@/components/patterns/field";
import { useCreateContact, useUpdateContact, type ClientContact } from "./queries";

/**
 * Add (`contact` null) or edit a contact, inline in the client sheet so a second sheet never
 * stacks on the first. Marking it primary clears the client's other primary contact (D-016).
 */
export function ContactForm({ clientId, contact, onDone }: { clientId: string; contact: ClientContact | null; onDone: () => void }) {
  const create = useCreateContact(clientId);
  const update = useUpdateContact(clientId);
  const save = contact ? update : create;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const body = {
      name: text("name"),
      designation: text("designation") || null,
      email: text("email") || null,
      phone: text("phone") || null,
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
    <form onSubmit={onSubmit} aria-label={contact ? `Edit ${contact.name}` : "Add contact"} className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field id="contact-name" label="Name" required>
          <Input id="contact-name" name="name" required maxLength={120} defaultValue={contact?.name} placeholder="Deepa" autoComplete="off" />
        </Field>
        <Field id="contact-designation" label="Designation">
          <Input id="contact-designation" name="designation" maxLength={80} defaultValue={contact?.designation ?? ""} placeholder="HR manager" />
        </Field>
        <Field id="contact-phone" label="Phone">
          <Input id="contact-phone" name="phone" type="tel" maxLength={20} defaultValue={contact?.phone ?? ""} placeholder="+91 98765 43210" />
        </Field>
        <Field id="contact-email" label="Email">
          <Input id="contact-email" name="email" type="email" maxLength={254} defaultValue={contact?.email ?? ""} placeholder="deepa@example.test" />
        </Field>
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" name="isPrimary" className="size-4 accent-primary" defaultChecked={contact?.isPrimary ?? false} />
        Primary contact
      </label>
      {save.isError && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {errorMessage(save.error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? "Saving…" : contact ? "Save contact" : "Add contact"}
        </Button>
      </div>
    </form>
  );
}
