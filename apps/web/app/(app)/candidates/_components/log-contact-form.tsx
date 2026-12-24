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
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useLogCandidateContact } from "./queries";

/**
 * Records one contact with a candidate (T-843; moved out of the contact log for the list's Log call, T-2458): how they were
 * reached, what came of it (`CONTACT_OUTCOMES`) and the reason every outcome but Interested needs. Do not contact asks to
 * confirm first. The API refuses a contact it does not allow; its sentence shows in the form. `outcomes` narrows the choice to
 * what the API allows now (T-2520). `onLogged` gets the outcome.
 */
export function LogContactForm({
  candidateId,
  onLogged,
  idPrefix = "contact",
  outcomes = CONTACT_OUTCOMES,
}: {
  candidateId: string;
  onLogged: (outcome: ContactOutcome) => void;
  idPrefix?: string;
  outcomes?: readonly ContactOutcome[];
}) {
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
        <Field id={`${idPrefix}-channel`} label="How you reached them" required>
          <Select value={channel} onValueChange={(v) => setChannel(v as ContactChannel)}>
            <SelectTrigger id={`${idPrefix}-channel`} className="w-full">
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
        <Field id={`${idPrefix}-outcome`} label="What came of it" required>
          <Select value={outcome} onValueChange={(v) => setOutcome(v as ContactOutcome)}>
            <SelectTrigger id={`${idPrefix}-outcome`} className="w-full">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {outcomes.map((o) => (
                <SelectItem key={o} value={o}>
                  {CONTACT_OUTCOME_LABEL[o]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field
        id={`${idPrefix}-note`}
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
        <Textarea id={`${idPrefix}-note`} value={note} onChange={(event) => setNote(event.target.value)} maxLength={CONTACT_NOTE_MAX} rows={2} placeholder="What they said, what to do next" />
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
