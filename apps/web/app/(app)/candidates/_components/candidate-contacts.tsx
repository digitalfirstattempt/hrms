"use client";

import {
  CONTACT_CHANNELS,
  CONTACT_CHANNEL_LABEL,
  CONTACT_NOTE_MAX,
  CONTACT_OUTCOMES,
  CONTACT_OUTCOME_LABEL,
  PIPELINE_GATE_OUTCOME,
  contactNeedsReason,
  type ContactChannel,
  type ContactOutcome,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { AddSubmissionSheet } from "../pipeline/_components/add-submission-sheet";
import { useCandidateContacts, useLogCandidateContact, useReverseCandidateContact, type CandidateContact } from "./queries";

/**
 * The candidate's contact log, newest first, with a form to record a new contact (T-843, F-110, D-183); `onLogged` lets a dialog close itself. Nothing is sent from
 * the app: the person calls or messages, then logs how and what came of it. The API refuses a contact inside the cool-down.
 * Logging Interested opens Add to requirement for this candidate (T-2356, D-22356); `onLogged` then waits until that sheet closes.
 */
export function CandidateContacts({
  candidateId,
  candidateName,
  canAdd,
  onLogged,
}: {
  candidateId: string;
  candidateName: string;
  canAdd: boolean;
  onLogged?: () => void;
}) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useCandidateContacts(candidateId, page);
  const me = useCurrentUser();
  const [reversing, setReversing] = useState<CandidateContact | null>(null);
  const [adding, setAdding] = useState(false);
  const allowed = canAdd && (data?.canContact ?? false);
  const doneAdding = () => {
    setAdding(false);
    onLogged?.();
  };

  return (
    <section aria-labelledby="candidate-contacts-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="candidate-contacts-heading" className="sr-only">
        Contact log
      </h3>
      {data && !data.canContact && <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">{data.blockedReason}</p>}
      {allowed && <LogContact
          candidateId={candidateId}
          onLogged={(outcome) => {
            setPage(1);
            if (outcome === PIPELINE_GATE_OUTCOME) setAdding(true);
            else onLogged?.();
          }}
        />}
      <AddSubmissionSheet
        open={adding}
        candidate={{ id: candidateId, name: candidateName }}
        onOpenChange={(open) => !open && doneAdding()}
        onSaved={doneAdding}
      />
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
                  {contact.reversedAt ? ` · Reversed ${formatDateTimeWithYear(contact.reversedAt)}` : ""}
                </span>
                {me.role === "BOSS" && contact.outcome === "DO_NOT_CONTACT" && !contact.reversedAt && (
                  <Button type="button" variant="outline" size="sm" className="mt-1 w-fit" onClick={() => setReversing(contact)}>
                    Reverse do not contact
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
      <ReverseDialog candidateId={candidateId} contact={reversing} onOpenChange={(open) => !open && setReversing(null)} />
    </section>
  );
}

/** The Owner's reversal of a do-not-contact: a reason, then the candidate can be listed again. The contact row stays in the log. */
function ReverseDialog({ candidateId, contact, onOpenChange }: { candidateId: string; contact: CandidateContact | null; onOpenChange: (open: boolean) => void }) {
  const reverse = useReverseCandidateContact();
  const [reason, setReason] = useState("");
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!contact) return;
    reverse.mutate(
      { id: candidateId, contactId: contact.id, reason },
      {
        onSuccess: () => {
          setReason("");
          onOpenChange(false);
          toast.success("Do not contact reversed.");
        },
      },
    );
  };
  return (
    <Dialog open={contact !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <Form onSubmit={onSubmit} error={reverse.error} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Reverse do not contact?</DialogTitle>
            <DialogDescription>The candidate can be contacted and listed again. The original contact stays in the log.</DialogDescription>
          </DialogHeader>
          <Field id="reverse-reason" label="Reason" required>
            <Textarea id="reverse-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={CONTACT_NOTE_MAX} rows={3} />
          </Field>
          <FormErrorNote />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button type="submit" disabled={reverse.isPending || reason.trim() === ""}>
              {reverse.isPending ? "Reversing…" : "Reverse"}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function LogContact({ candidateId, onLogged }: { candidateId: string; onLogged: (outcome: ContactOutcome) => void }) {
  const log = useLogCandidateContact();
  const [channel, setChannel] = useState<ContactChannel | "">("");
  const [outcome, setOutcome] = useState<ContactOutcome | "">("");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);

  const needsReason = outcome !== "" && contactNeedsReason(outcome);

  const send = () => {
    if (!channel || !outcome) return;
    if (contactNeedsReason(outcome) && note.trim() === "") return;
    log.mutate(
      { id: candidateId, channel, outcome, note },
      {
        onSuccess: () => {
          setConfirming(false);
          setChannel("");
          setOutcome("");
          setNote("");
          onLogged(outcome);
          toast.success(outcome === PIPELINE_GATE_OUTCOME ? "Contact logged. Now pick the client and requirement." : "Contact logged.");
        },
        onError: () => setConfirming(false),
      },
    );
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (outcome === "DO_NOT_CONTACT") setConfirming(true);
    else send();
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
      <Field
        id="contact-note"
        label={needsReason ? "Reason" : "Note"}
        required={needsReason}
        hint={
          outcome === "DO_NOT_CONTACT"
            ? "Say why. Do not contact removes them from this list. Only the Owner can reverse it."
            : needsReason
              ? "Say why, like switched off, wrong number or not looking for a change."
              : "Optional."
        }
      >
        <Textarea id="contact-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={CONTACT_NOTE_MAX} rows={2} placeholder="What they said, what to do next" />
      </Field>
      <FormErrorNote />
      <Button type="submit" size="sm" className="w-fit" disabled={log.isPending || !channel || !outcome || (needsReason && note.trim() === "")}>
        {log.isPending ? "Logging…" : "Log contact"}
      </Button>
      <ArchiveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Mark this candidate do not contact?"
        description="They leave the re-engagement list and nobody can log another contact. Only the Owner can reverse it."
        confirmLabel="Mark do not contact"
        pending={log.isPending}
        onConfirm={send}
      />
    </Form>
  );
}
