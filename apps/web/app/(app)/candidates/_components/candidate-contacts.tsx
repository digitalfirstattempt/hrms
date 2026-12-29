"use client";

import { CONTACT_CHANNEL_LABEL, CONTACT_NOTE_MAX, CONTACT_OUTCOME_LABEL, PIPELINE_GATE_OUTCOME } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { AddSubmissionSheet } from "../pipeline/_components/add-submission-sheet";
import { LogContactForm } from "./log-contact-form";
import { useCandidateContacts, useReverseCandidateContact, type CandidateContact } from "./queries";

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
  const mayLog = useCan("reengagement", "create");
  const allowed = canAdd && mayLog && (data?.canContact ?? false);
  const doneAdding = () => {
    setAdding(false);
    onLogged?.();
  };

  return (
    <section aria-labelledby="candidate-contacts-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="candidate-contacts-heading" className="sr-only">
        Contact log
      </h3>
      {data?.blockedReason && <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">{data.blockedReason}</p>}
      {allowed && <LogContactForm
          candidateId={candidateId}
          outcomes={data?.allowedOutcomes}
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
