"use client";

import { CONTACT_CHANNELS, CONTACT_CHANNEL_LABEL, CONTACT_NOTE_MAX, PIPELINE_GATE_OUTCOME, type ContactChannel, type Role } from "@fa/shared";
import { ThumbsUp } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { AddSubmissionSheet } from "../pipeline/_components/add-submission-sheet";
import { mayAddToRequirement } from "../pipeline/_components/interested-flow";
import { useLogCandidateContact } from "./queries";

/**
 * Whether the row shows Mark interested (T-2443): the roles that may add to the pipeline, on a candidate that is not archived,
 * not a partner agency's, who is approached through the vendor (T-2520), one the caller may change (`canEdit`, T-2529) and one
 * the API lets them contact now (`canContact`, T-2548). A hint only; the API checks each.
 */
export function markInterestedShown(role: Role, candidate: { archivedAt: string | null; vendor: unknown; canEdit?: boolean; canContact?: boolean }): boolean {
  return candidate.canEdit !== false && candidate.canContact !== false && !candidate.vendor && mayAddToRequirement(role, candidate.archivedAt !== null);
}

/**
 * Mark interested from a candidate list row (T-2443, D-22443): logs an Interested contact (`POST /candidates/:id/contacts`, the
 * same route as the contact log) and then opens Add to requirement for the candidate, the flow the contact log opens (T-2356).
 * Once logged, the row can no longer be contacted, so only the button hides then: the open step stays (T-2548).
 * No new endpoint; the API refuses a contact inside someone else's cool-down or on a do-not-contact candidate, shown as a toast.
 */
export function MarkInterestedAction({ candidate }: { candidate: { id: string; name: string; archivedAt: string | null; vendor: { id: string } | null; canEdit?: boolean; canContact?: boolean } }) {
  const me = useCurrentUser();
  const log = useLogCandidateContact();
  const [asking, setAsking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [channel, setChannel] = useState<ContactChannel | "">("");
  const [note, setNote] = useState("");
  const mayLog = useCan("reengagement", "create");
  const shown = mayLog && markInterestedShown(me.role, candidate);
  if (!shown && !asking && !adding) return null;

  const close = (open: boolean) => {
    setAsking(open);
    if (!open) {
      setChannel("");
      setNote("");
    }
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!channel) return;
    log.mutate(
      { id: candidate.id, channel, outcome: PIPELINE_GATE_OUTCOME, note },
      {
        onSuccess: () => {
          close(false);
          setAdding(true);
          toast.success(`${candidate.name} marked interested. Now pick the client and requirement.`);
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };

  return (
    <>
      {shown && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="ml-1 align-middle text-muted-foreground"
          aria-label={`Mark ${candidate.name} interested`}
          title="Mark interested"
          onClick={() => setAsking(true)}
        >
          <ThumbsUp />
        </Button>
      )}
      <Dialog open={asking} onOpenChange={close}>
        <DialogContent>
          <form onSubmit={onSubmit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Mark {candidate.name} interested</DialogTitle>
              <DialogDescription>Log how you reached them. Then pick the client and requirement to add them to the pipeline.</DialogDescription>
            </DialogHeader>
            <Field id={`interested-channel-${candidate.id}`} label="How you reached them" required>
              <Select value={channel} onValueChange={(v) => setChannel(v as ContactChannel)}>
                <SelectTrigger id={`interested-channel-${candidate.id}`} className="w-full">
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
            <Field id={`interested-note-${candidate.id}`} label="Note" hint="Optional.">
              <Textarea
                id={`interested-note-${candidate.id}`}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={CONTACT_NOTE_MAX}
                rows={2}
                placeholder="What they said, what to do next"
              />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={log.isPending || !channel}>
                {log.isPending ? "Saving…" : "Mark interested"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AddSubmissionSheet open={adding} candidate={{ id: candidate.id, name: candidate.name }} onOpenChange={setAdding} onSaved={() => setAdding(false)} />
    </>
  );
}
