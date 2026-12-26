"use client";

import { JOINING_STATUS_LABEL, MAX_PAGE_SIZE, canWriteReplacementCases, type JoiningStatus } from "@fa/shared";
import { useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { DetailList } from "@/components/patterns/detail-list";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { JoiningStatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatBusinessDate, formatDateTimeWithYear, todayInIndia } from "@/lib/datetime";
import { useRejectionReasons } from "@/app/(app)/settings/_components/rejection-reason-queries";
import { ErrorNote } from "@/components/patterns/error-note";
import { errorMessage } from "@/lib/api/errors";
import { useCurrentUser } from "@/lib/session";
import { useMoveJoining, useMoveJoiningStage, useOpenReplacementCase, type Joining } from "./queries";

/**
 * The statuses a joining can be set to from each status (T-2061, D-2190; T-2157): from Pending the onboarding person
 * records Joined confirmed or Not joined. Active back to Joined clears the active date. Not joined and Dropped are both
 * the move to Dropped; the API tells them apart by whether the candidate ever joined.
 */
export const NEXT_STATUS: Record<JoiningStatus, readonly JoiningStatus[]> = {
  SCHEDULED: ["JOINED", "NOT_JOINED"],
  JOINED: ["ACTIVE", "DROPPED"],
  ACTIVE: ["JOINED", "DROPPED"],
  NOT_JOINED: ["JOINED"],
  DROPPED: ["JOINED"],
};

/** Pending and Not joined: the statuses whose next move confirms the joining's outcome. */
const decidesFrom = (status: JoiningStatus) => status === "SCHEDULED" || status === "NOT_JOINED";

/**
 * The statuses this caller may set from `status`. Joined from Pending or Not joined is confirmed only by the onboarding
 * owner or the Owner (`confirmsJoined`, T-2363, D-22363); anyone else asks from the pipeline's Move stage. Not joined
 * stays with the onboarding person, the client's Manager and the Owner (`decidesOutcome`, T-2240, D-22240). A drop after
 * joining is the client's Manager's and the Owner's (`decidesStage`, T-2516, D-22516), and its correction back to Joined
 * belongs to the people who decide the joining (`decidesOutcome`, T-2541, D-22541). The API
 * refuses anyone else, so the form offers only what the caller may do; empty = no form.
 */
export function statusChoices(status: JoiningStatus, joining: Pick<Joining, "confirmsJoined" | "decidesOutcome" | "decidesStage">): JoiningStatus[] {
  if (status === "DROPPED" && !joining.decidesOutcome) return [];
  if (!decidesFrom(status)) return NEXT_STATUS[status].filter((s) => s !== "DROPPED" || joining.decidesStage);
  if (!joining.decidesOutcome) return [];
  return NEXT_STATUS[status].filter((s) => s !== "JOINED" || joining.confirmsJoined);
}

/** True for a status that is the move to Dropped. */
const isDrop = (status: JoiningStatus) => status === "DROPPED" || status === "NOT_JOINED";

/** The select value for "no reason"; a real reason is a uuid. */
const NO_REASON = "none";

/**
 * The joining's status on its sheet (T-2061, FLOW-038, D-2190), and the form to change it. Joined and Dropped are the
 * pipeline move (`POST /submissions/:id/move`, with the drop day and reason); Active is the joining's `activeSince`.
 */
export function JoiningStatusSection({ joining, onDone }: { joining: Joining; onDone: () => void }) {
  const status = joining.status;
  const deciding = decidesFrom(status);
  const options = statusChoices(status, joining);
  const mayChange = options.length > 0;
  const [to, setTo] = useState<JoiningStatus>(options[0] ?? NEXT_STATUS[status][0]);
  const [reasonId, setReasonId] = useState(NO_REASON);
  const move = useMoveJoiningStage();
  const patch = useMoveJoining();
  const reasons = useRejectionReasons(1, MAX_PAGE_SIZE, isDrop(to));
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
    const stage = isDrop(to) ? "DROPPED" : "JOINED";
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
    <section aria-labelledby="joining-status-title" className="grid gap-3 border-b pb-4">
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
        {isDrop(status) && (
          <>
            <dt className="text-muted-foreground">Drop reason</dt>
            <dd>{joining.dropReason ?? "No reason given"}</dd>
          </>
        )}
      </dl>
      {joining.droppedAfterJoining && <OpenReplacement joining={joining} onDone={onDone} />}
      {deciding && !joining.confirmsJoined && (
        <p className="text-sm text-muted-foreground">
          The onboarding owner or the Owner confirms Joined. Use Move stage in the pipeline to send it to them.
          {!joining.decidesOutcome && " The onboarding owner, the client's Manager or the Owner confirms Not joined."}
        </p>
      )}
      {NEXT_STATUS[status].includes("DROPPED") && !joining.decidesStage && (
        <p className="text-sm text-muted-foreground">The client&apos;s Manager or the Owner drops someone who joined. Use Move stage in the pipeline to ask them.</p>
      )}
      {status === "DROPPED" && !joining.decidesOutcome && (
        <p className="text-sm text-muted-foreground">
          The onboarding owner, the client&apos;s Manager or the Owner moves someone who dropped back to Joined. Use Move stage in the pipeline to ask them.
        </p>
      )}
      {mayChange && (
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
          {isDrop(to) && (
            <>
              <Field id="droppedOn" label={to === "NOT_JOINED" ? "Day they did not join" : "Drop date"} required hint="A replacement case checks this day against the replacement days.">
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
      )}
    </section>
  );
}

/**
 * The remarks on a joining (T-2157, Excel FLOW-036, D-22157b): the recruiter's preliminary remark is the note of the move
 * to Selected (edited from the candidate's stage history), and the onboarding person writes the final remark here.
 */
export function JoiningRemarksSection({ joining, onDone }: { joining: Joining; onDone: () => void }) {
  const patch = useMoveJoining();
  const [text, setText] = useState(joining.finalRemark ?? "");
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    patch.mutate(
      { id: joining.id, body: { joiningDate: joining.joiningDate, finalRemark: text.trim() || null } },
      {
        onSuccess: () => {
          toast.success("Final remark saved.");
          onDone();
        },
      },
    );
  };
  return (
    <section aria-labelledby="joining-remarks-title" className="grid gap-3 border-b pb-4">
      <h3 id="joining-remarks-title" className="text-sm font-medium">
        Remarks
      </h3>
      <DetailList
        items={[
          {
            label: "Preliminary",
            value: joining.preliminaryRemark ?? <span className="font-normal text-muted-foreground">None from the recruiter</span>,
            wide: true,
          },
          joining.finalRemark && joining.finalRemarkAt
            ? {
                label: "Final",
                value: (
                  <>
                    {joining.finalRemark}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {joining.finalRemarkBy ? `${joining.finalRemarkBy.name}, ` : ""}
                      {formatDateTimeWithYear(joining.finalRemarkAt)}
                    </span>
                  </>
                ),
                wide: true,
              }
            : null,
        ]}
      />
      {joining.decidesOutcome && (
        <Form error={patch.error} className="grid gap-3" onSubmit={onSubmit} aria-describedby={patch.isError ? "remark-error" : undefined}>
          <Field id="finalRemark" label="Final remark" hint="The joining outcome in your words. Leave empty to clear it.">
            <Textarea id="finalRemark" name="finalRemark" rows={2} maxLength={2000} value={text} onChange={(event) => setText(event.target.value)} />
          </Field>
          <FormErrorNote id="remark-error" />
          <div className="flex justify-end">
            <Button type="submit" variant="outline" disabled={patch.isPending || text.trim() === (joining.finalRemark ?? "")}>
              {patch.isPending ? "Saving…" : "Save remark"}
            </Button>
          </div>
        </Form>
      )}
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
