"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { candidateCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { useCancelReplacementCase, useLinkReplacement, useReplacementChoices, type ReplacementCase } from "./queries";

/** Longest cancel reason the API takes (`CancelReplacementCaseDto`). */
const MAX_REASON = 500;

/**
 * "Link replacement" (T-1699, FLOW-042): picks the Joined placement that replaces the dropped one. The API checks it is a
 * different joining at the same client, and starts the replacement's own period from its joining date.
 */
export function LinkReplacementDialog({ row, onOpenChange }: { row: ReplacementCase | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={row !== null} onOpenChange={onOpenChange}>
      <DialogContent>{row && <LinkForm key={row.id} row={row} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function LinkForm({ row, onDone }: { row: ReplacementCase; onDone: () => void }) {
  const link = useLinkReplacement();
  const search = useSettledSearch();
  const found = useReplacementChoices(row.client.id, search.q, true);
  const [picked, setPicked] = useState<PickerOption | null>(null);
  const [pickError, setPickError] = useState<string | undefined>(undefined);
  const options = found.data
    ?.filter((j) => j.id !== row.originalJoining.id)
    .map((j) => ({
      id: j.id,
      title: j.submission.candidate.name,
      detail: `${candidateCode(j.submission.candidate.code)} · ${j.submission.requirement.client.name} · joined ${formatBusinessDate(j.joiningDate)}`,
    }));

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!picked) {
      setPickError("Choose the candidate who replaces them.");
      return;
    }
    link.mutate(
      { id: row.id, replacementJoiningId: picked.id },
      {
        onSuccess: () => {
          toast.success(`${picked.title} replaces ${row.originalJoining.candidate.name}.`);
          onDone();
        },
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Link replacement</DialogTitle>
        <DialogDescription>
          For {row.originalJoining.candidate.name} at {row.client.name}. Choose a candidate who has joined the same client.
        </DialogDescription>
      </DialogHeader>
      <OptionPicker
        id="replacement-joining"
        label="Replacement"
        placeholder="Search by candidate, job or client"
        typed={search.typed}
        onType={search.setTyped}
        loadError={found.error}
        isPending={found.isPending}
        options={options}
        emptyHint="No joined candidate of this client is free to link."
        selected={picked}
        onSelect={(option) => {
          setPicked(option);
          setPickError(undefined);
        }}
        error={pickError}
      />
      {link.isError && <ErrorNote>{errorMessage(link.error)}</ErrorNote>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={link.isPending}>
          {link.isPending ? "Linking…" : "Link replacement"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Cancel case": calls an open case off with a required reason. */
export function CancelReplacementDialog({ row, onOpenChange }: { row: ReplacementCase | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={row !== null} onOpenChange={onOpenChange}>
      <DialogContent>{row && <CancelForm key={row.id} row={row} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function CancelForm({ row, onDone }: { row: ReplacementCase; onDone: () => void }) {
  const cancel = useCancelReplacementCase();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    cancel.mutate(
      { id: row.id, reason },
      {
        onSuccess: () => {
          toast.success("Replacement case cancelled.");
          onDone();
        },
      },
    );
  };
  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Cancel replacement case</DialogTitle>
        <DialogDescription>
          {row.originalJoining.candidate.name} at {row.client.name}. The client is no longer owed a replacement.
        </DialogDescription>
      </DialogHeader>
      <Field id="cancel-reason" label="Reason" required>
        <Textarea id="cancel-reason" name="reason" required maxLength={MAX_REASON} rows={3} placeholder="The client withdrew the opening." />
      </Field>
      {cancel.isError && <ErrorNote>{errorMessage(cancel.error)}</ErrorNote>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Keep it open
        </Button>
        <Button type="submit" variant="destructive" disabled={cancel.isPending}>
          {cancel.isPending ? "Cancelling…" : "Cancel case"}
        </Button>
      </DialogFooter>
    </form>
  );
}
