"use client";

import { isEmail, NOTIFICATION_EVENT_CC_MAX, NOTIFICATION_EVENT_RECIPIENTS_MAX, NOTIFICATION_REMINDER_MAX_HOURS, ROLE_LABEL, ROLES, type Role } from "@fa/shared";
import { X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AutomationPersonPicker } from "./automation-person-picker";
import { useSetNotificationEvent, type NotificationEvent } from "./notification-event-queries";

/** Edit one kind's delivery rule (T-2148, D-2148). `event` null = closed. */
export function NotificationEventDialog({ event, onOpenChange }: { event: NotificationEvent | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={event !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">{event && <RuleForm key={event.kind} event={event} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

/** A chosen person as the chip shows them: name and role label. */
type Person = { id: string; name: string; detail: string };

function RuleForm({ event, onDone }: { event: NotificationEvent; onDone: () => void }) {
  const save = useSetNotificationEvent();
  const [inApp, setInApp] = useState(event.inApp);
  const [email, setEmail] = useState(event.email);
  const [roles, setRoles] = useState<Role[]>(event.recipientRoles);
  const [people, setPeople] = useState<Person[]>(event.recipients.map((p) => ({ id: p.id, name: p.name, detail: ROLE_LABEL[p.role] })));
  const [cc, setCc] = useState(event.ccEmails.join("\n"));
  const [reminder, setReminder] = useState(event.reminderAfterHours === null ? "" : String(event.reminderAfterHours));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const toggleRole = (role: Role, on: boolean) => setRoles((list) => (on ? ROLES.filter((r) => r === role || list.includes(r)) : list.filter((r) => r !== role)));

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    const typed = reminder.trim();
    const hours = /^\d+$/.test(typed) ? Number(typed) : null;
    if (typed !== "" && hours === null) found.reminderAfterHours = "Enter the reminder as whole hours.";
    const ccEmails = cc
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => s !== "");
    // The shared email rule (T-2441a, D-22441a), for new addresses only: one already saved stays as it is, as the API does.
    const kept = new Set(event.ccEmails);
    if (ccEmails.some((a) => !kept.has(a.toLowerCase()) && !isEmail(a))) found.ccEmails = "Enter valid email addresses to copy.";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    save.mutate(
      {
        kind: event.kind,
        body: { inApp, email, recipientRoles: roles, recipientUserIds: people.map((p) => p.id), ccEmails, reminderAfterHours: hours },
      },
      {
        onSuccess: () => {
          toast.success(`${event.label} saved.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={save.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{event.label}</DialogTitle>
        <DialogDescription>Who gets this notification and how. People who are not Owner or Accounts, and every copied address, see amounts as hidden.</DialogDescription>
      </DialogHeader>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Channels</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={inApp || event.required} disabled={event.required} onChange={(e) => setInApp(e.target.checked)} />
          In-app bell{event.required && <span className="text-muted-foreground">(always on: required)</span>}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={email} onChange={(e) => setEmail(e.target.checked)} />
          Email
        </label>
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Also send to every</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {ROLES.map((role) => (
            <label key={role} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-primary" checked={roles.includes(role)} onChange={(e) => toggleRole(role, e.target.checked)} />
              {ROLE_LABEL[role]}
            </label>
          ))}
        </div>
      </fieldset>
      <Field id="event-people" label="Also send to these people" name="recipientUserIds" hint={`Up to ${NOTIFICATION_EVENT_RECIPIENTS_MAX} people.`}>
        <div className="grid gap-2">
          {people.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {people.map((p) => (
                <li key={p.id} className="flex items-center gap-1 rounded-full border px-2 py-0.5 text-sm">
                  {p.name} <span className="text-muted-foreground">· {p.detail}</span>
                  <Button type="button" variant="ghost" size="icon" className="size-6" aria-label={`Remove ${p.name}`} onClick={() => setPeople((list) => list.filter((x) => x.id !== p.id))}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {people.length < NOTIFICATION_EVENT_RECIPIENTS_MAX && (
            <AutomationPersonPicker
              id="event-people"
              label="Add a person"
              selected={null}
              onSelect={(option) => setPeople((list) => (list.some((x) => x.id === option.id) ? list : [...list, { id: option.id, name: option.title, detail: option.detail }]))}
            />
          )}
        </div>
      </Field>
      <Field id="event-cc" label="Copy these addresses on the email" name="ccEmails" error={errors.ccEmails ?? null} hint={`One per line, up to ${NOTIFICATION_EVENT_CC_MAX}. A copied email never shows amounts.`}>
        <Textarea id="event-cc" rows={2} value={cc} onChange={(e) => setCc(e.target.value)} placeholder="accounts@example.com" />
      </Field>
      <Field
        id="event-reminder"
        label="Remind after (hours)"
        name="reminderAfterHours"
        error={errors.reminderAfterHours}
        hint={`Emails an unread notice once more. Needs in-app and email on. Leave empty for no reminder; up to ${NOTIFICATION_REMINDER_MAX_HOURS}.`}
      >
        <Input id="event-reminder" inputMode="numeric" value={reminder} onChange={(e) => setReminder(e.target.value)} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
