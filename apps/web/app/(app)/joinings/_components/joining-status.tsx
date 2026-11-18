"use client";

import { JOINING_STATUS_LABEL, MAX_PAGE_SIZE, canWriteReplacementCases, type JoiningStatus } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { JoiningStatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatBusinessDate, todayInIndia } from "@/lib/datetime";
import { useRejectionReasons } from "@/app/(app)/settings/_components/rejection-reason-queries";
import { ErrorNote } from "@/components/patterns/error-note";
import { errorMessage } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";
import { useMoveJoining, useMoveJoiningStage, useOpenReplacementCase, type Joining } from "./queries";

/** The statuses a joining can be set to from each status (T-2061, D-2190). Active back to Joined clears the active date. */
export const NEXT_STATUS: Record<JoiningStatus, readonly JoiningStatus[]> = {
  SCHEDULED: ["JOINED", "DROPPED"],
  JOINED: ["ACTIVE", "DROPPED"],
  ACTIVE: ["JOINED", "DROPPED"],
  DROPPED: ["JOINED"],
};

/** The select value for "no reason"; a real reason is a uuid. */
const NO_REASON = "none";

/**
 * The joining's status on its sheet (T-2061, FLOW-038, D-2190), and the form to change it. Joined and Dropped are the
 * pipeline move (`POST /submissions/:id/move`, with the drop day and reason); Active is the joining's `activeSince`.
 */
export function JoiningStatusSection({ joining, onDone }: { joining: Joining; onDone: () => void }) {
  const status = joining.status;
  const options = NEXT_STATUS[status];
  const [to, setTo] = useState<JoiningStatus>(options[0]);
  const [reasonId, setReasonId] = useState(NO_REASON);
  const move = useMoveJoiningStage();
  const patch = useMoveJoining();
  const reasons = useRejectionReasons(1, MAX_PAGE_SIZE, to === "DROPPED");
  const pending = move.isPending || patch.isPending;
  const today = todayInIndia();
  const name = joining.submission.candidate.name;

  const done = () => {
    toast.success(`${name} is now ${JOINING_STATUS_LABEL[to]}.`);
    onDone();
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const note = text("statusNote") || null;
    if (to === "ACTIVE" || (to === "JOINED" && status === "ACTIVE")) {
      const activeSince = to === "ACTIVE" ? text("activeSince") : null;
      patch.mutate({ id: joining.id, body: { joiningDate: joining.joiningDate, activeSince } }, { onSuccess: done });
      return;
    }
    // Scheduled is never a choice (`NEXT_STATUS`); what is left is a move to Joined or Dropped.
    const stage = to === "DROPPED" ? "DROPPED" : "JOINED";
    const dropping = stage === "DROPPED";
    move.mutate(
      {
        submissionId: joining.submission.id,
        body: {
          stage,
          note,
          ...(dropping ? { droppedOn: text("droppedOn"), rejectionReasonId: reasonId === NO_REASON ? null : reasonId } : {}),
        },
      },
      { onSuccess: done },
    );
  };

  return (
    <section aria-labelledby="joining-status-title" className="grid gap-3 border-b px-4 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="joining-status-title" className="text-sm font-medium">
          Status
        </h3>
        <JoiningStatusBadge status={status} />
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        {joining.activeSince && (
          <>
            <dt className="text-muted-foreground">Active since</dt>
            <dd className="tabular">{formatBusinessDate(joining.activeSince)}</dd>
          </>
        )}
        {joining.droppedOn && (
          <>
            <dt className="text-muted-foreground">Dropped on</dt>
            <dd className="tabular">{formatBusinessDate(joining.droppedOn)}</dd>
          </>
        )}
        {status === "DROPPED" && (
          <>
            <dt className="text-muted-foreground">Drop reason</dt>
            <dd>{joining.dropReason ?? "No reason given"}</dd>
          </>
        )}
      </dl>
      {joining.droppedAfterJoining && <OpenReplacement joining={joining} onDone={onDone} />}
      <Form error={move.error ?? patch.error} className="grid gap-3" onSubmit={onSubmit} aria-describedby={move.isError || patch.isError ? "status-error" : undefined}>
        <Field id="joining-status" label="Change status to">
          <Select value={to} onValueChange={(v) => setTo(options.find((s) => s === v) ?? to)}>
            <SelectTrigger id="joining-status" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((s) => (
                <SelectItem key={s} value={s}>
                  {JOINING_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {to === "ACTIVE" && (
          <Field id="activeSince" label="Active since" required hint="The day you confirmed they are working. Not before the joining date.">
            <Input id="activeSince" name="activeSince" type="date" required min={joining.joiningDate} max={today} defaultValue={today < joining.joiningDate ? joining.joiningDate : today} />
          </Field>
        )}
        {to === "DROPPED" && (
          <>
            <Field id="droppedOn" label="Drop date" required hint="A replacement case checks this day against the replacement days.">
              <Input id="droppedOn" name="droppedOn" type="date" required max={today} defaultValue={today} />
            </Field>
            <Field id="drop-reason" name="rejectionReasonId" label="Drop reason">
              <Select value={reasonId} onValueChange={setReasonId}>
                <SelectTrigger id="drop-reason" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_REASON}>No reason given</SelectItem>
                  {reasons.data?.items.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </>
        )}
        {to !== "ACTIVE" && !(to === "JOINED" && status === "ACTIVE") && (
          <Field id="statusNote" name="note" label="Note" hint="Kept in the candidate's stage history.">
            <Input id="statusNote" name="statusNote" maxLength={500} autoComplete="off" />
          </Field>
        )}
        <FormErrorNote id="status-error" />
        <div className="flex justify-end">
          <Button type="submit" variant="outline" disabled={pending}>
            {pending ? "Saving…" : "Update status"}
          </Button>
        </div>
      </Form>
    </section>
  );
}

/**
 * "Open replacement case" for a placement dropped after joining (T-1699, T-2062): the API checks the drop day is inside
 * the replacement days and the client has deadline days, and answers with the sentence shown here when it is not.
 */
function OpenReplacement({ joining, onDone }: { joining: Joining; onDone: () => void }) {
  const me = useCurrentUser();
  const open = useOpenReplacementCase();
  if (!canWriteReplacementCases(me.role)) return null;
  const onClick = () =>
    open.mutate(joining.id, {
      onSuccess: (saved) => {
        toast.success(`Replacement case opened. Replace by ${formatBusinessDate(saved.deadlineOn)}.`);
        onDone();
      },
    });
  return (
    <div className="grid gap-2">
      <div>
        <Button type="button" variant="outline" size="sm" disabled={open.isPending} onClick={onClick}>
          {open.isPending ? "Opening…" : "Open replacement case"}
        </Button>
      </div>
      {open.isError && <ErrorNote size="xs">{errorMessage(open.error)}</ErrorNote>}
    </div>
  );
}
