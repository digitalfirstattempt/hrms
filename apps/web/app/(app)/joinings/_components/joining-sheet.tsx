"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { SubmissionPicker } from "@/components/patterns/submission-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatDayAndTime, todayInKolkata } from "@/lib/dates";
import { useJoiningChanges, useMoveJoining, useScheduleJoining, type Joining } from "./queries";

/** "Schedule joining" for a selected candidate (no `joining`), or move an existing joining date. */
export function JoiningSheet({ open, onOpenChange, joining }: { open: boolean; onOpenChange: (open: boolean) => void; joining?: Joining }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{joining ? `Joining: ${joining.submission.candidate.name}` : "Schedule joining"}</SheetTitle>
          <SheetDescription>
            {joining ? "Move the joining date. Every change is kept below." : "Only candidates at Selected can be given a joining date. Mark them Joined from the pipeline once they join."}
          </SheetDescription>
        </SheetHeader>
        {open && <JoiningForm joining={joining} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function JoiningForm({ joining, onDone }: { joining?: Joining; onDone: () => void }) {
  const schedule = useScheduleJoining();
  const move = useMoveJoining();
  const [submissionId, setSubmissionId] = useState("");
  const [pickError, setPickError] = useState<string | null>(null);
  const mutation = joining ? move : schedule;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const joiningDate = text("joiningDate");
    const note = text("note") || null;
    if (joining) {
      move.mutate(
        { id: joining.id, body: { joiningDate, note } },
        {
          onSuccess: () => {
            toast.success("Joining date changed.");
            onDone();
          },
        },
      );
      return;
    }
    if (!submissionId) {
      setPickError("Choose a candidate.");
      return;
    }
    schedule.mutate(
      { submissionId, joiningDate, note },
      {
        onSuccess: () => {
          toast.success("Joining scheduled.");
          onDone();
        },
      },
    );
  };

  return (
    <form className="flex flex-1 flex-col" onSubmit={onSubmit} aria-describedby={mutation.isError ? "joining-error" : undefined}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        {!joining && (
          <Field id="candidate-search" label="Selected candidate" required error={pickError}>
            <SubmissionPicker
              id="candidate-search"
              error={pickError}
              stage="SELECTED"
              value={submissionId}
              onChange={(id) => {
                setSubmissionId(id);
                setPickError(null);
              }}
            />
          </Field>
        )}
        <Field id="joiningDate" label="Joining date" required>
          <Input id="joiningDate" name="joiningDate" type="date" required defaultValue={joining?.joiningDate ?? todayInKolkata()} />
        </Field>
        <Field id="note" label={joining ? "Reason for the change" : "Note"}>
          <Input id="note" name="note" maxLength={500} autoComplete="off" />
        </Field>
        {mutation.isError && (
          <p id="joining-error" role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(mutation.error)}
          </p>
        )}
        {joining && <ChangeLog id={joining.id} />}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : joining ? "Save date" : "Schedule joining"}
        </Button>
      </SheetFooter>
    </form>
  );
}

/** Who set or moved this joining date, newest first. */
function ChangeLog({ id }: { id: string }) {
  const { data, isPending, error } = useJoiningChanges(id);
  return (
    <section aria-label="Change history" className="grid gap-2">
      <h3 className="text-overline uppercase text-muted-foreground">History</h3>
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {errorMessage(error)}
        </p>
      ) : isPending ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : (
        <ul className="grid gap-2">
          {data.items.map((change) => (
            <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
              <span className="tabular font-medium">
                {change.fromDate ? `${formatBusinessDate(change.fromDate)} → ` : ""}
                {formatBusinessDate(change.toDate)}
              </span>
              {change.note && <span>{change.note}</span>}
              <span className="text-muted-foreground">
                {change.changedBy.name} · {formatDayAndTime(change.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
