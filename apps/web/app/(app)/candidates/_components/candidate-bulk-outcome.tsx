"use client";

import {
  CONTACT_BULK_OUTCOMES,
  CONTACT_CHANNELS,
  CONTACT_CHANNEL_LABEL,
  CONTACT_NOTE_MAX,
  CONTACT_OUTCOME_LABEL,
  type ContactBulkOutcome,
  type ContactChannel,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { candidateCode } from "@/lib/codes";
import { bulkOutcomeRefusals, bulkOutcomeToast, bulkOutcomeTooMany, candidateCount, type OutcomeRefusal } from "./bulk-outcome";
import { useLogCandidateContacts, type Candidate } from "./queries";

/**
 * Log outcome on the ticked candidates of the list (T-2458, D-22458a): one channel, one outcome from
 * `CONTACT_BULK_OUTCOMES` (No response after a calling round, Not interested, ...) and one reason, logged for each through
 * `POST /candidate-contacts/bulk`. The API checks every candidate (scope, cool-down, live pipeline); the refused ones stay
 * in the dialog with the API's sentence and the rest are logged. `onLogged` gets the ones that went through, so the list
 * can drop them from its selection. The caller renders it only for roles that log contacts.
 */
export function CandidateBulkOutcome({
  candidates,
  onOpenChange,
  onLogged,
}: {
  candidates: readonly Candidate[] | null;
  onOpenChange: (open: boolean) => void;
  onLogged?: (done: readonly Candidate[]) => void;
}) {
  const open = candidates !== null && candidates.length > 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Log an outcome for {candidates ? candidateCount(candidates.length) : "candidates"}</DialogTitle>
          <DialogDescription>The same contact is logged for each. Any the API can&apos;t log are listed here with the reason; the others still go.</DialogDescription>
        </DialogHeader>
        {open && <BulkForm key={candidates.map((c) => c.id).join()} candidates={candidates} onClose={() => onOpenChange(false)} onLogged={onLogged} />}
      </DialogContent>
    </Dialog>
  );
}

function BulkForm({ candidates, onClose, onLogged }: { candidates: readonly Candidate[]; onClose: () => void; onLogged?: (done: readonly Candidate[]) => void }) {
  const log = useLogCandidateContacts();
  const [channel, setChannel] = useState<ContactChannel>("CALL");
  const [outcome, setOutcome] = useState<ContactBulkOutcome | "">("");
  const [note, setNote] = useState("");
  /** After a part-way result: the candidates the API refused, with their reasons; only they are sent again. */
  const [refused, setRefused] = useState<OutcomeRefusal<Candidate>[]>([]);
  const pending = refused.length > 0 ? refused.map((r) => r.item) : candidates;
  const tooMany = bulkOutcomeTooMany(pending.length);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!outcome || note.trim() === "" || tooMany) return;
    log.mutate(
      { candidateIds: pending.map((c) => c.id), channel, outcome, note },
      {
        onSuccess: (result) => {
          const left = bulkOutcomeRefusals(pending, result.results);
          if (result.logged > 0) {
            const leftIds = new Set(left.map((r) => r.item.id));
            onLogged?.(pending.filter((c) => !leftIds.has(c.id)));
            toast.success(bulkOutcomeToast(result.logged, outcome));
          }
          if (left.length === 0) onClose();
          else setRefused(left);
        },
      },
    );
  };

  return (
    <Form onSubmit={onSubmit} error={log.error} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {refused.length > 0 && <RefusedCandidates refused={refused} />}
      {tooMany && <ErrorNote tone="warning">{tooMany}</ErrorNote>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="bulk-outcome-channel" label="How you reached them" required>
          <Select value={channel} onValueChange={(v) => setChannel(CONTACT_CHANNELS.find((c) => c === v) ?? "CALL")}>
            <SelectTrigger id="bulk-outcome-channel" className="w-full">
              <SelectValue />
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
        <Field id="bulk-outcome-outcome" label="What came of it" required>
          <Select value={outcome} onValueChange={(v) => setOutcome(CONTACT_BULK_OUTCOMES.find((o) => o === v) ?? "")}>
            <SelectTrigger id="bulk-outcome-outcome" className="w-full">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {CONTACT_BULK_OUTCOMES.map((o) => (
                <SelectItem key={o} value={o}>
                  {CONTACT_OUTCOME_LABEL[o]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field id="bulk-outcome-note" label="Reason" required hint="Logged on each candidate, like rang twice, switched off.">
        <Textarea id="bulk-outcome-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={CONTACT_NOTE_MAX} rows={2} />
      </Field>
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {refused.length > 0 ? "Done" : "Cancel"}
        </Button>
        <Button type="submit" disabled={log.isPending || !outcome || note.trim() === "" || tooMany !== null}>
          {log.isPending ? "Logging…" : `Log for ${candidateCount(pending.length)}`}
        </Button>
      </DialogFooter>
    </Form>
  );
}

/** The candidates the API refused, each with its reason; the dialog stays open so they can be tried again. */
function RefusedCandidates({ refused }: { refused: readonly OutcomeRefusal<Candidate>[] }) {
  return (
    <section aria-labelledby="refused-outcome-heading" aria-live="polite" className="grid gap-2">
      <h3 id="refused-outcome-heading" className="text-sm font-medium">
        {candidateCount(refused.length)} not logged
      </h3>
      <ul className="grid max-h-48 gap-1.5 overflow-y-auto">
        {refused.map(({ item, message }) => (
          <li key={item.id} className="rounded-md border px-3 py-2 text-sm">
            <span className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="font-medium">{item.name}</span>
              <span className="font-mono text-xs text-muted-foreground">{candidateCode(item.code)}</span>
            </span>
            <span className="block text-danger">{message}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
