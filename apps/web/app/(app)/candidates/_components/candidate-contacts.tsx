"use client";

import { CONTACT_CHANNELS, CONTACT_CHANNEL_LABEL, CONTACT_NOTE_MAX, CONTACT_OUTCOMES, CONTACT_OUTCOME_LABEL, type ContactChannel, type ContactOutcome } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useCandidateContacts, useLogCandidateContact } from "./queries";

/**
 * The candidate's contact log, newest first, with a form to record a new contact (T-843, F-110, D-183); `onLogged` lets a dialog close itself. Nothing is sent from
 * the app: the person calls or messages, then logs how and what came of it. The API refuses a contact inside the cool-down.
 */
export function CandidateContacts({ candidateId, canAdd, onLogged }: { candidateId: string; canAdd: boolean; onLogged?: () => void }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useCandidateContacts(candidateId, page);
  const me = useCurrentUser();

  return (
    <section aria-labelledby="candidate-contacts-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="candidate-contacts-heading" className="sr-only">
        Contact log
      </h3>
      {canAdd && <LogContact
          candidateId={candidateId}
          onLogged={() => {
            setPage(1);
            onLogged?.();
          }}
        />}
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Not contacted yet.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((contact) => (
              <li key={contact.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-sm">
                <span className="font-medium">
                  {CONTACT_CHANNEL_LABEL[contact.channel]} · {CONTACT_OUTCOME_LABEL[contact.outcome]}
                </span>
                {contact.note && <span className="break-words whitespace-pre-line">{contact.note}</span>}
                <span className="text-xs text-muted-foreground">
                  {contact.contactedBy.id === me.id ? "You" : contact.contactedBy.name} · {formatDateTimeWithYear(contact.createdAt)}
                </span>
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}

function LogContact({ candidateId, onLogged }: { candidateId: string; onLogged: () => void }) {
  const log = useLogCandidateContact();
  const [channel, setChannel] = useState<ContactChannel | "">("");
  const [outcome, setOutcome] = useState<ContactOutcome | "">("");
  const [note, setNote] = useState("");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!channel || !outcome) return;
    log.mutate(
      { id: candidateId, channel, outcome, note },
      {
        onSuccess: () => {
          setChannel("");
          setOutcome("");
          setNote("");
          onLogged();
          toast.success("Contact logged.");
        },
      },
    );
  };

  return (
    <Form onSubmit={onSubmit} error={log.error} className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="contact-channel" label="How you reached them" required>
          <Select value={channel} onValueChange={(v) => setChannel(v as ContactChannel)}>
            <SelectTrigger id="contact-channel" className="w-full">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {CONTACT_CHANNELS.map((c) => (
                <SelectItem key={c} value={c}>
                  {CONTACT_CHANNEL_LABEL[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="contact-outcome" label="What came of it" required>
          <Select value={outcome} onValueChange={(v) => setOutcome(v as ContactOutcome)}>
            <SelectTrigger id="contact-outcome" className="w-full">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {CONTACT_OUTCOMES.map((o) => (
                <SelectItem key={o} value={o}>
                  {CONTACT_OUTCOME_LABEL[o]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field id="contact-note" label="Note" hint={outcome === "DO_NOT_CONTACT" ? "Do not contact removes them from this list for good." : "Optional."}>
        <Textarea id="contact-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={CONTACT_NOTE_MAX} rows={2} placeholder="What they said, what to do next" />
      </Field>
      <FormErrorNote />
      <Button type="submit" size="sm" className="w-fit" disabled={log.isPending || !channel || !outcome}>
        {log.isPending ? "Logging…" : "Log contact"}
      </Button>
    </Form>
  );
}
