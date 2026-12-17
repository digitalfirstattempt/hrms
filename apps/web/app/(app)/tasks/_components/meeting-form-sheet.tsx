"use client";

import { MAX_PAGE_SIZE, ROLE_LABEL } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { isoToKolkataLocal, kolkataLocalToIso, todayInIndia } from "@/lib/datetime";
import { useAssignees, useCreateMeeting, useUpdateMeeting, type Meeting } from "./queries";

/** Schedule (no `meeting`) or edit form, in a dialog. Times are Asia/Kolkata. Each new invitee is notified. */
export function MeetingFormSheet({
  open,
  onOpenChange,
  meeting,
  meId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meeting?: Meeting;
  meId: string;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>{meeting ? "Edit meeting" : "Schedule meeting"}</SheetTitle>
          <SheetDescription>Times are India time. Everyone you invite gets a notification.</SheetDescription>
        </SheetHeader>
        {open && <MeetingForm key={meeting?.id ?? "new"} meeting={meeting} meId={meId} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function MeetingForm({ meeting, meId, onDone }: { meeting?: Meeting; meId: string; onDone: () => void }) {
  const create = useCreateMeeting();
  const update = useUpdateMeeting();
  const mutation = meeting ? update : create;
  const [search, setSearch] = useState("");
  const [invited, setInvited] = useState<Set<string>>(() => new Set(meeting?.attendees.map((a) => a.id) ?? []));
  const people = useAssignees(search, MAX_PAGE_SIZE);
  const others = (people.data?.items ?? []).filter((p) => p.id !== meId);
  // Invitees a search hides stay listed, so they can be removed.
  const hidden = (meeting?.attendees ?? []).filter((a) => invited.has(a.id) && !others.some((p) => p.id === a.id));
  const searchable = search !== "" || (people.data !== undefined && people.data.total > people.data.items.length);

  const start = meeting ? isoToKolkataLocal(meeting.startsAt) : "";
  const end = meeting ? isoToKolkataLocal(meeting.endsAt) : "";

  const toggle = (id: string, on: boolean) =>
    setInvited((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const date = text("date");
    const fields = {
      title: text("title"),
      startsAt: kolkataLocalToIso(`${date}T${text("startTime")}`),
      endsAt: kolkataLocalToIso(`${date}T${text("endTime")}`),
      location: text("location") || null,
      notes: text("notes") || null,
      attendeeIds: [...invited],
    };
    const onSuccess = () => {
      toast.success(meeting ? "Meeting updated." : "Meeting scheduled. Invitations sent.");
      onDone();
    };
    if (meeting) update.mutate({ id: meeting.id, body: fields }, { onSuccess });
    else create.mutate(fields, { onSuccess });
  };

  return (
    <Form error={mutation.error} className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit} aria-describedby={mutation.isError ? "meeting-error" : undefined}>
      <SheetBody className="gap-4">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="meetingTitle" name="title" label="Title" required>
            <Input id="meetingTitle" name="title" defaultValue={meeting?.title} autoComplete="off" required maxLength={200} placeholder="Weekly team review" />
          </Field>
          <Field id="date" label="Date" required>
            <Input id="date" name="date" type="date" required defaultValue={start.slice(0, 10) || todayInIndia()} />
          </Field>
          <div className="grid grid-cols-2 gap-4 sm:col-span-2">
            <Field id="startTime" name="startsAt" label="Starts" required>
              <Input id="startTime" name="startTime" type="time" required defaultValue={start.slice(11) || "10:00"} />
            </Field>
            <Field id="endTime" name="endsAt" label="Ends" required>
              <Input id="endTime" name="endTime" type="time" required defaultValue={end.slice(11) || "10:30"} />
            </Field>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <Field id="location" label="Place or link">
              <Input id="location" name="location" defaultValue={meeting?.location ?? ""} maxLength={500} placeholder="Conference room or video link" />
            </Field>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <Field id="meetingNotes" name="notes" label="Agenda">
              <Textarea id="meetingNotes" name="notes" defaultValue={meeting?.notes ?? ""} maxLength={2000} rows={3} />
            </Field>
          </div>
          <fieldset className="grid min-w-0 gap-2 sm:col-span-2">
            <legend className="mb-2 flex items-center gap-2 text-sm font-medium">
              Invite
              <span className="text-danger" aria-hidden>
                *
              </span>
              <span className="font-normal text-muted-foreground tabular">({invited.size} chosen)</span>
            </legend>
            {searchable && (
              <Input aria-label="Search people" placeholder="Search people by name" value={search} onChange={(e) => setSearch(e.target.value)} />
            )}
            <div className="max-h-56 overflow-y-auto rounded-md border">
              {people.isPending ? (
                <p className="px-3 py-2 text-sm text-muted-foreground">Loading people…</p>
              ) : others.length + hidden.length === 0 ? (
                <p className="px-3 py-2 text-sm text-muted-foreground">No one in your team to invite.</p>
              ) : (
                [...hidden.map((a) => ({ ...a, designation: null })), ...others].map((person) => (
                  <label key={person.id} className="flex cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm last:border-b-0 hover:bg-muted">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={invited.has(person.id)}
                      onChange={(e) => toggle(person.id, e.target.checked)}
                    />
                    <span className="min-w-0 flex-1 truncate">{person.name}</span>
                    <span className="text-xs text-muted-foreground">{ROLE_LABEL[person.role]}</span>
                  </label>
                ))
              )}
            </div>
          </fieldset>
        </div>
        <FormErrorNote id="meeting-error" />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending || invited.size === 0}>
          {mutation.isPending ? "Saving…" : meeting ? "Save changes" : "Schedule meeting"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
