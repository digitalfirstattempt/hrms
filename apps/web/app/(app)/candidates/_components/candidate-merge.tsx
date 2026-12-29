"use client";

import { CANDIDATE_MERGE_KINDS, CANDIDATE_MERGE_KIND_LABEL, CANDIDATE_MERGE_REASON_MAX, canUndoCandidateMerge } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, pagedPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { candidateCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { useCandidateMerges, useMergeCandidateOptions, useMergeCandidates, useMergePreview, useUndoMerge, type CandidateMerge as MergeItem } from "./queries";

/** Merge a duplicate into this record, and the merges this record took part in (T-841, F-108). The API decides what moves and what blocks it; the Owner can take a merge back (T-1290). */
export function CandidateMerge({ candidateId, name, archived }: { candidateId: string; name: string; archived: boolean }) {
  const canMerge = useCan("candidate_merge", "create");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      {!canMerge ? null : archived ? (
        <p className="text-sm text-muted-foreground">An archived candidate cannot be merged into or out of.</p>
      ) : (
        <MergeForm candidateId={candidateId} name={name} />
      )}
      <MergeHistory candidateId={candidateId} />
    </div>
  );
}

function MergeForm({ candidateId, name }: { candidateId: string; name: string }) {
  const search = useSettledSearch();
  const matches = pagedPicker(useMergeCandidateOptions(search.q));
  const [picked, setPicked] = useState<PickerOption | null>(null);
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const preview = useMergePreview(candidateId, picked?.id ?? null);
  const merge = useMergeCandidates();

  const options = matches.items
    ?.filter((c) => c.id !== candidateId)
    .map((c) => ({ id: c.id, title: `${c.name} · ${candidateCode(c.code)}`, detail: [c.phone, c.email].filter(Boolean).join(" · ") }));

  const blockers = preview.data?.blockers ?? [];
  const moves = preview.data ? CANDIDATE_MERGE_KINDS.filter((k) => preview.data.counts[k] > 0) : [];
  const ready = picked !== null && preview.data !== undefined && blockers.length === 0 && reason.trim() !== "";

  const onConfirm = () => {
    if (!picked) return;
    merge.mutate(
      { id: candidateId, loserId: picked.id, reason },
      {
        onSuccess: (saved) => {
          setConfirming(false);
          setPicked(null);
          setReason("");
          toast.success(`${saved.loser.name} merged into ${name}.`);
        },
        onError: (e) => {
          setConfirming(false);
          toast.error(errorMessage(e));
        },
      },
    );
  };

  return (
    <section aria-labelledby="merge-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="merge-heading" className="text-sm font-medium">
        Merge a duplicate into {name}
      </h3>
      <p className="text-xs text-muted-foreground">
        The duplicate’s submissions, notes, contacts, consent records, follow-ups and vendor tickets move here. The duplicate is archived, not deleted, and its phone and email stay taken.
      </p>
      <Form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) setConfirming(true);
        }}
        error={merge.error}
        className="grid gap-3"
      >
        <OptionPicker
          {...matches.props}
          id="merge-duplicate"
          label="Duplicate record"
          placeholder="Search by name, phone, email or code"
          selected={picked}
          onSelect={setPicked}
          typed={search.typed}
          onType={search.setTyped}
          options={options}
          emptyHint="No candidate matches."
        />
        {picked &&
          (preview.error ? (
            <ErrorNote variant="plain" size="xs">
              {errorMessage(preview.error)}
            </ErrorNote>
          ) : preview.isPending ? (
            <Skeleton className="h-16" />
          ) : (
            <div className="grid gap-2 rounded-md border px-3 py-2 text-sm" aria-live="polite">
              <span className="font-medium">
                {preview.data.loser.name} ({candidateCode(preview.data.loser.code)}) would move here
              </span>
              {moves.length === 0 ? (
                <span className="text-xs text-muted-foreground">Nothing is linked to it yet.</span>
              ) : (
                <ul className="grid gap-0.5 text-xs">
                  {moves.map((k) => (
                    <li key={k} className="flex justify-between gap-2">
                      <span>{CANDIDATE_MERGE_KIND_LABEL[k]}</span>
                      <span className="tabular">{preview.data.counts[k]}</span>
                    </li>
                  ))}
                </ul>
              )}
              {preview.data.adoptsCustomFields > 0 && (
                <span className="text-xs text-muted-foreground">
                  This record takes {preview.data.adoptsCustomFields} custom {preview.data.adoptsCustomFields === 1 ? "value" : "values"} it has none of; its own values stay.
                </span>
              )}
              {preview.data.adoptsVendor && <span className="text-xs text-muted-foreground">This record also takes the duplicate’s vendor.</span>}
              {blockers.map((b) => (
                <ErrorNote key={b} tone="warning" variant="plain" size="xs">
                  {b}
                </ErrorNote>
              ))}
            </div>
          ))}
        <Field id="merge-reason" label="Reason" required hint={`Up to ${CANDIDATE_MERGE_REASON_MAX} characters. It is kept with the merge.`}>
          <Textarea id="merge-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={CANDIDATE_MERGE_REASON_MAX} />
        </Field>
        <FormErrorNote />
        <div>
          <Button type="submit" disabled={!ready || merge.isPending}>
            Merge…
          </Button>
        </div>
      </Form>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Merge {picked?.title.split(" · ")[0]} into {name}?</DialogTitle>
            <DialogDescription>
              The duplicate is archived and everything linked to it moves to {name}. The merge is logged with your reason, and the log lists what moved.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={merge.isPending} onClick={onConfirm}>
              {merge.isPending ? "Merging…" : "Merge records"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function MergeHistory({ candidateId }: { candidateId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useCandidateMerges(candidateId, page);
  return (
    <section aria-labelledby="merge-history-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="merge-history-heading" className="text-sm font-medium">
        Merge history
      </h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Never merged.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((m) => (
              <MergeRow key={m.id} merge={m} candidateId={candidateId} />
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}

function MergeRow({ merge, candidateId }: { merge: MergeItem; candidateId: string }) {
  const me = useCurrentUser();
  const moved = CANDIDATE_MERGE_KINDS.filter((k) => merge.counts[k] > 0).map((k) => `${merge.counts[k]} ${CANDIDATE_MERGE_KIND_LABEL[k].toLowerCase()}`);
  const asDuplicate = merge.loser.id === candidateId;
  const undone = merge.undoneAt !== null && merge.undoneBy !== null;
  return (
    <li className="grid gap-0.5 rounded-md border px-3 py-2 text-sm">
      <span className="break-words">
        {asDuplicate
          ? `Merged into ${merge.survivor.name} (${candidateCode(merge.survivor.code)})`
          : `${merge.loser.name} (${candidateCode(merge.loser.code)}) merged in`}
      </span>
      <span className="break-words text-xs">{merge.reason}</span>
      {moved.length > 0 && !undone && <span className="text-xs text-muted-foreground">Moved: {moved.join(", ")}</span>}
      <span className="text-xs text-muted-foreground">
        {merge.mergedBy.name} · {formatDateTimeWithYear(merge.createdAt)}
      </span>
      {merge.undoneAt && merge.undoneBy && (
        <span className="mt-1 grid gap-0.5 border-t pt-1 text-xs">
          <span className="font-medium">Undone</span>
          <span className="break-words">{merge.undoneReason}</span>
          <span className="text-muted-foreground">
            {merge.undoneBy.name} · {formatDateTimeWithYear(merge.undoneAt)}
          </span>
        </span>
      )}
      {canUndoCandidateMerge(me.role) && <UndoMerge merge={merge} candidateId={candidateId} standing={!undone} />}
    </li>
  );
}

/**
 * The Owner's "Undo merge" on a standing merge: a reason, then a confirm. A 409 stays in the dialog so the Owner reads why and keeps the reason.
 * It stays mounted when the merge turns out to be undone (a refusal reloads the history), so that sentence is not lost with the button.
 */
function UndoMerge({ merge, candidateId, standing }: { merge: MergeItem; candidateId: string; standing: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const undo = useUndoMerge();
  const { reset } = undo;

  const close = () => {
    setOpen(false);
    setReason("");
    reset();
  };

  const onOpenChange = (next: boolean) => {
    if (next) setOpen(true);
    // A close while the request runs would drop its answer, a 409 sentence included.
    else if (!undo.isPending) close();
  };

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (reason.trim() === "") return;
    undo.mutate(
      { id: candidateId, mergeId: merge.id, reason },
      {
        onSuccess: () => {
          close();
          toast.success(`Merge of ${merge.loser.name} into ${merge.survivor.name} undone.`);
        },
      },
    );
  };

  return (
    <div className={standing ? "mt-1" : undefined}>
      {standing && (
        <Button type="button" variant="outline" size="sm" aria-label={`Undo the merge of ${merge.loser.name} into ${merge.survivor.name}`} onClick={() => setOpen(true)}>
          Undo merge…
        </Button>
      )}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <Form onSubmit={onSubmit} error={undo.error} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>
                Undo the merge of {merge.loser.name} into {merge.survivor.name}?
              </DialogTitle>
              <DialogDescription>
                {merge.loser.name} ({candidateCode(merge.loser.code)}) is restored and everything the merge moved goes back to it. The undo is logged with your reason. If either record or a moved item changed since the merge, nothing is undone.
              </DialogDescription>
            </DialogHeader>
            <Field id="undo-reason" name="reason" label="Reason" required hint={`Up to ${CANDIDATE_MERGE_REASON_MAX} characters. It is kept with the merge.`}>
              <Textarea id="undo-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={CANDIDATE_MERGE_REASON_MAX} />
            </Field>
            <FormErrorNote />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={undo.isPending} onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={reason.trim() === "" || undo.isPending}>
                {undo.isPending ? "Undoing…" : "Undo merge"}
              </Button>
            </DialogFooter>
          </Form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
