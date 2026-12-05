"use client";

import { ROLE_LABEL } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { candidateCode } from "@/lib/codes";
import { assignStopped, type Refusal } from "@/app/(app)/leads/_components/assign-each";
import { useBulkReassignCandidates, useReassignOptions, type Candidate } from "./queries";

/** `1 candidate` / `3 candidates`. */
const candidateCount = (count: number) => `${count} ${count === 1 ? "candidate" : "candidates"}`;

/**
 * Bulk reassign on the candidates list (T-2446b, D-22446a): one dialog picks the new owner, then each ticked candidate
 * goes through the single-row reassign in turn. The picker is fed by the first ticked candidate's `reassign-options`;
 * a ticked candidate the API refuses (already owned by that person, out of scope, moved meanwhile) stays in the dialog
 * with the API's sentence and the rest still go. `onReassigned` gets the ones that went through, so the list can drop
 * them from its selection. The caller renders it only for `canReassignCandidate` roles; the API checks again.
 */
export function CandidateBulkReassign({
  candidates,
  onOpenChange,
  onReassigned,
}: {
  candidates: readonly Candidate[] | null;
  onOpenChange: (open: boolean) => void;
  onReassigned?: (done: readonly Candidate[]) => void;
}) {
  const open = candidates !== null && candidates.length > 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reassign {candidates ? candidateCount(candidates.length) : "candidates"}</DialogTitle>
          <DialogDescription>The new owner works them from here on; each change is logged. Any the API can&apos;t move are listed here with the reason; the others still go.</DialogDescription>
        </DialogHeader>
        {open && <BulkForm key={candidates.map((c) => c.id).join()} candidates={candidates} onClose={() => onOpenChange(false)} onReassigned={onReassigned} />}
      </DialogContent>
    </Dialog>
  );
}

function BulkForm({ candidates, onClose, onReassigned }: { candidates: readonly Candidate[]; onClose: () => void; onReassigned?: (done: readonly Candidate[]) => void }) {
  const search = useSettledSearch();
  const [first] = candidates;
  const options = useReassignOptions(first.id, search.q, true);
  const reassign = useBulkReassignCandidates();
  const [picked, setPicked] = useState<PickerOption | null>(null);
  /** After a part-way result: the candidates the API refused, with their reasons. */
  const [refused, setRefused] = useState<Refusal<Candidate>[]>([]);
  /** After a part-way result: the candidates still to send (refused, or never tried after a stop). */
  const [left, setLeft] = useState<readonly Candidate[] | null>(null);
  const pending = left ?? candidates;

  const items = options.data?.items.map((p) => ({ id: p.id, title: p.name, detail: ROLE_LABEL[p.role] }));

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!picked) return;
    reassign.mutate(
      { candidates: pending, ownerId: picked.id },
      {
        onSuccess: (outcome) => {
          if (outcome.assigned.length > 0) {
            const refusedIds = new Set(outcome.refused.map((r) => r.item.id));
            onReassigned?.(pending.filter((c) => !refusedIds.has(c.id)));
            toast.success(`${candidateCount(outcome.assigned.length)} reassigned to ${picked.title}.`);
          }
          if (outcome.refused.length === 0) onClose();
          else {
            setRefused(outcome.refused);
            setLeft(outcome.refused.map((r) => r.item));
          }
        },
        onError: (failure) => {
          // The loop stopped part-way: the ones before it went through. Keep the rest to send again.
          const stopped = assignStopped<Candidate>(failure);
          if (!stopped) return;
          const unsent = new Set([...stopped.outcome.refused.map((r) => r.item.id), ...stopped.remaining.map((c) => c.id)]);
          const went = pending.filter((c) => !unsent.has(c.id));
          if (went.length > 0) onReassigned?.(went);
          setRefused(stopped.outcome.refused);
          setLeft([...stopped.outcome.refused.map((r) => r.item), ...stopped.remaining]);
        },
      },
    );
  };

  return (
    <Form onSubmit={onSubmit} error={reassign.error} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {refused.length > 0 && <RefusedCandidates refused={refused} />}
      <OptionPicker
        id="bulk-reassign-owner"
        label="New owner"
        placeholder="Search by name"
        selected={picked}
        onSelect={setPicked}
        typed={search.typed}
        onType={search.setTyped}
        loadError={options.error}
        isPending={options.isPending}
        options={items}
        emptyHint="No one you can hand these candidates to matches."
      />
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {refused.length > 0 ? "Done" : "Cancel"}
        </Button>
        <Button type="submit" disabled={picked === null || reassign.isPending}>
          {reassign.isPending ? "Reassigning…" : `Reassign ${candidateCount(pending.length)}`}
        </Button>
      </DialogFooter>
    </Form>
  );
}

/** The candidates the API refused, each with its reason; the dialog stays open so another person can be tried. */
function RefusedCandidates({ refused }: { refused: readonly Refusal<Candidate>[] }) {
  return (
    <section aria-labelledby="refused-candidates-heading" aria-live="polite" className="grid gap-2">
      <h3 id="refused-candidates-heading" className="text-sm font-medium">
        {candidateCount(refused.length)} not reassigned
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
