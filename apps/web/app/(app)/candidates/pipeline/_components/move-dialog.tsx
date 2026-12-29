"use client";

import {
  DROPPED_CLIENT_FORM_MESSAGE,
  INTERVIEW_MODES,
  INTERVIEW_MODE_LABEL,
  INTERVIEW_STATUS_TRIGGER,
  MAX_PAGE_SIZE,
  moveMustBookRound,
  moveNeedsClientForm,
  PIPELINE_CHECK_LABEL,
  sentForConfirmationMessage,
  SUBMISSION_STATUS_LABEL,
  stageName,
  statusesForStage,
  type InterviewMode,
  type Stage,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { interviewTimeValue, todayInIndia } from "@/lib/datetime";
import { approverText, moveAsks } from "@/lib/stage-approval";
import { ErrorNote } from "@/components/patterns/error-note";
import { useCustomStages, usePipelineConfig, useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { useCan } from "@/lib/permissions";
import { useRejectionReasons } from "@/app/(app)/settings/_components/rejection-reason-queries";
import { inColumn, moveTargets, placeName, targetKey } from "./board-columns";
import { ClientAnswersDialog } from "./client-answers-dialog";
import { clientFormGapText, isClientFormRequired } from "./interested-flow";
import { useAskStageChange, useMoveSubmission, type Submission } from "./queries";

/** Longest note the API takes (`MoveSubmissionDto`). */
const MAX_NOTE = 500;

/** The select value for "no reason"; a real reason is a uuid. */
const NO_REASON = "none";

/** The select value for "no status" within the new stage. */
const NO_STATUS = "none";

/**
 * What to move and where to: from a card's menu, a drop on a column, or the detail sheet. `customStageId` names the
 * column inside `to` (null = its base column, T-2456a); left out = the candidate's own column when `to` is its stage,
 * else the base column.
 */
export type MoveRequest = { submission: Submission; to: Stage; customStageId?: string | null };

/**
 * Confirms a stage move with an optional note. The API writes the move to the stage log. A move to
 * Selected or Dropped, or back from Selected or Joined (T-2526, D-22523) or, after joining, from Dropped (T-2547, D-22547), by anyone but the client's Manager and the Owner is a request to that Manager instead, and the
 * stage stays until they approve (T-2516, D-22516). A move to Joined by anyone but the Owner and the client's onboarding owner is a request to that
 * onboarding owner, who confirms it (T-2363, D-22363); from Dropped, for someone who had joined, also to the client's Manager, who may make it
 * directly (T-2541, D-22541). A request to drop someone who joined or has a joining date asks the
 * day they left or did not join (T-2513, D-22513). A stage with statuses (T-1904) offers them; picking the current stage changes only the
 * status, and Proceed for interview asks for the interview time, place and interviewer and books the round with the
 * move (T-2058, T-2128); it is preset for a candidate with no round booked (T-2509). A request carries the status the candidate lands on when approved (T-2128). The stage list also
 * offers each stage's custom stages (T-2456a, D-22456); picking another column of the candidate's own stage is a column
 * change that keeps the status unless one is picked. A request carries no custom stage, so it offers base columns only.
 */
export function MoveDialog({ request, onOpenChange }: { request: MoveRequest | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={request !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        {request && (
          <MoveForm key={`${request.submission.id}-${request.to}-${request.customStageId ?? ""}`} request={request} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MoveForm({ request, onDone }: { request: MoveRequest; onDone: () => void }) {
  const stageLabel = useStageName();
  const { submission } = request;
  const me = useCurrentUser();
  const move = useMoveSubmission();
  const ask = useAskStageChange();
  const mayAsk = useCan("stage_requests", "create");
  const startColumn = request.customStageId !== undefined ? request.customStageId : request.to === submission.stage ? (submission.customStage?.id ?? null) : null;
  const [picked, setPicked] = useState(targetKey(request.to, startColumn));
  const [reasonId, setReasonId] = useState(NO_REASON);
  const [statusPick, setStatusPick] = useState<string>(NO_STATUS);
  // The date is required and the time is not (T-2157, FLOW-031).
  const [interviewDay, setInterviewDay] = useState(todayInIndia());
  const [interviewTime, setInterviewTime] = useState("10:00");
  const [interviewMode, setInterviewMode] = useState<InterviewMode | "">("");
  const config = usePipelineConfig().data?.items;
  const customStages = useCustomStages().data?.items;
  /** Columns this candidate can move to under the agency's rules; the API checks again. Its own column only to change the status. */
  const targets = moveTargets(submission, config, customStages, (s) => moveAsks(me.role, submission, s) !== null);
  // A drop onto an off stage, or rules that load after the dialog opens, can leave the pick outside the list.
  const target = targets.find((t) => t.key === picked) ?? targets.find((t) => t.stage === request.to) ?? targets[0];
  const to = target?.stage ?? request.to;
  const customStageId = target ? target.customStageId : startColumn;
  const sameColumn = inColumn(submission, to, customStageId);
  // A change within the stage (status or column) skips the stage's rules on the API, so it asks for nothing here either.
  const rule = to === submission.stage ? undefined : config?.find((r) => r.stage === to);
  const noteRequired = rule?.requiredChecks.includes("NOTE") ?? false;
  const otherChecks = (rule?.requiredChecks ?? []).filter((c) => c !== "NOTE");
  const dropping = to === "DROPPED" && to !== submission.stage;
  const reasons = useRejectionReasons(1, MAX_PAGE_SIZE, dropping);
  const rejectionReasonId = dropping && reasonId !== NO_REASON ? reasonId : null;
  const sameStage = to === submission.stage;
  const columnChange = sameStage && !sameColumn;
  const asks = moveAsks(me.role, submission, to);
  const joinedAsk = asks === "ONBOARDING_OWNER";
  const asking = asks !== null;
  // The approval records this day, so a late one does not move the drop past the replacement period (T-2513, D-22513).
  const notJoined = asks === "JOINING_DECIDERS";
  const asksDropDay = asking && dropping && (notJoined || submission.stage === "JOINED");
  // A request carries the status it lands on (T-2128); a status-only change needs one other than the current; a column
  // change within the stage keeps the status unless one is picked (undefined = not sent, T-2456a).
  // Into Interview scheduled with no round booked, the move books it (T-2509, D-22509): Proceed for interview is the only
  // choice, so the date and the client form are asked for; the API refuses any other.
  const roundMissing = moveMustBookRound(submission.stage, to, submission.hasInterviewRound);
  // A request books no round (T-2526, D-22523): it never offers Proceed for interview, and needs a round that stands.
  const mustBook = roundMissing && !asking;
  const statusChoices = mustBook
    ? [INTERVIEW_STATUS_TRIGGER]
    : statusesForStage(to).filter((s) => (asking ? s !== INTERVIEW_STATUS_TRIGGER : !sameColumn || s !== submission.status));
  const status = mustBook ? INTERVIEW_STATUS_TRIGGER : statusChoices.find((s) => s === statusPick) ?? (sameColumn ? (statusChoices[0] ?? null) : columnChange ? undefined : null);
  const booking = status === INTERVIEW_STATUS_TRIGGER;
  const waiting = asking ? submission.pendingRequest : null;
  const pending = move.isPending || ask.isPending;
  // Booking an interview with required client form answers missing prompts to fill them (T-2465); the API refuses the
  // booking with 409 until they are stored (T-2479, D-22479), and that refusal opens the form.
  // A move past the interview skips the booking, so it asks for the form itself, also as a request (T-2535, D-22533).
  const [filling, setFilling] = useState(false);
  const [filled, setFilled] = useState(false);
  const skipsBooking = moveNeedsClientForm(submission.stage, to, { interviewRound: submission.hasInterviewRound, joining: submission.joiningDate !== null });
  const formGap = (booking || skipsBooking) && !filled ? clientFormGapText(submission) : null;
  const openFormOn = (e: unknown) => {
    if (!isClientFormRequired(e)) return;
    setFilled(false);
    setFilling(true);
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const note = String(form.get("note") ?? "").trim();
    const interviewLocation = String(form.get("interviewLocation") ?? "").trim() || null;
    const interviewerName = String(form.get("interviewerName") ?? "").trim() || null;
    if (asking) {
      ask.mutate(
        { submissionId: submission.id, stage: to, status: status ?? null, note: note || null, rejectionReasonId, ...(asksDropDay ? { droppedOn: String(form.get("droppedOn") ?? "") } : {}) },
        {
          onSuccess: (saved) => {
            toast.success(
              joinedAsk
                ? `${saved.submission.candidate.name}: ${sentForConfirmationMessage(saved.approver?.name ?? submission.joiningConfirmer.name)}`
                : `Asked ${saved.approver?.name ?? "the Owner"} to move ${saved.submission.candidate.name} to ${stageLabel(saved.toStage)}. Waiting for approval.`,
            );
            onDone();
          },
          onError: openFormOn,
        },
      );
      return;
    }
    move.mutate(
      {
        id: submission.id,
        body: { stage: to, customStageId, ...(status !== undefined ? { status } : {}), note: note || null, rejectionReasonId, ...(booking ? { interviewAt: interviewTimeValue(interviewDay, interviewTime), interviewMode: interviewMode || null, interviewLocation, interviewerName } : {}) },
      },
      {
        onSuccess: (saved) => {
          const where = saved.status && !columnChange ? SUBMISSION_STATUS_LABEL[saved.status] : placeName(stageName(config, saved.stage), saved.customStage);
          toast.success(sameStage ? `${saved.candidate.name} is now at ${where}.` : `${saved.candidate.name} moved to ${where}.`);
          onDone();
        },
        onError: (e) => {
          toast.error(errorMessage(e));
          openFormOn(e);
        },
      },
    );
  };

  return (
    <>
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>
          {asking ? "Ask to move" : sameColumn ? "Change status of" : "Move"} {submission.candidate.name}
        </DialogTitle>
        <DialogDescription>
          {submission.requirement.title} · {submission.requirement.client.name}. Now at {placeName(stageName(config, submission.stage), submission.customStage)}
          {submission.status && ` (${SUBMISSION_STATUS_LABEL[submission.status]})`}.
          {joinedAsk
            ? ` ${submission.joiningConfirmer.name}, the onboarding owner, confirms Joined before the candidate moves.`
            : asks && ` The move to ${stageName(config, to)} needs approval from ${approverText(asks, submission)}.`}
        </DialogDescription>
      </DialogHeader>
      <Field id="move-stage" label="New stage" required>
        <Select value={target?.key ?? picked} onValueChange={setPicked}>
          <SelectTrigger id="move-stage" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {targets.map((t) => (
              <SelectItem key={t.key} value={t.key}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {statusChoices.length > 0 && (
        <Field id="move-status" label="Status" required={sameColumn || mustBook} hint={mustBook ? "No interview is booked yet, so this move books one." : sameColumn ? "Only the status changes; the stage stays." : undefined}>
          <Select value={status ?? NO_STATUS} onValueChange={setStatusPick}>
            <SelectTrigger id="move-status" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {!sameColumn && !mustBook && <SelectItem value={NO_STATUS}>{columnChange ? "Keep the current status" : "No status"}</SelectItem>}
              {statusChoices.map((s) => (
                <SelectItem key={s} value={s}>
                  {SUBMISSION_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      {booking && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="move-interview" name="interviewAt" label="Interview date" required hint="The next interview round is booked with this move.">
            <Input id="move-interview" type="date" required value={interviewDay} onChange={(event) => setInterviewDay(event.target.value)} />
          </Field>
          <Field id="move-interview-time" label="Time (India)" hint="Leave empty if not known yet.">
            <Input id="move-interview-time" type="time" value={interviewTime} onChange={(event) => setInterviewTime(event.target.value)} />
          </Field>
        </div>
      )}
      {booking && (
        <Field id="move-interview-mode" name="interviewMode" label="Mode">
          <Select value={interviewMode || "none"} onValueChange={(v) => setInterviewMode(INTERVIEW_MODES.find((m) => m === v) ?? "")}>
            <SelectTrigger id="move-interview-mode" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Not recorded</SelectItem>
              {INTERVIEW_MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  {INTERVIEW_MODE_LABEL[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      {booking && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="move-interview-place" label="Place or link">
            <Input id="move-interview-place" name="interviewLocation" maxLength={500} placeholder="Office address or video link" />
          </Field>
          <Field id="move-interviewer" label="Interviewer">
            <Input id="move-interviewer" name="interviewerName" maxLength={200} />
          </Field>
        </div>
      )}
      {formGap && submission.stage === "DROPPED" && <ErrorNote tone="warning">{DROPPED_CLIENT_FORM_MESSAGE}</ErrorNote>}
      {formGap && submission.stage !== "DROPPED" && (
        <ErrorNote tone="warning">
          {formGap} Fill it in before {booking ? "the interview can be booked" : "this move"}.{" "}
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setFilling(true)}>
            Fill client form
          </Button>
        </ErrorNote>
      )}
      {asksDropDay && (
        <Field id="move-dropped-on" name="droppedOn" label={notJoined ? "Day they did not join" : "Day they left"} required hint="The replacement period is checked against this day, not the day of the approval.">
          <Input id="move-dropped-on" name="droppedOn" type="date" required max={todayInIndia()} defaultValue={todayInIndia()} />
        </Field>
      )}
      {dropping && (
        <Field id="move-reason" label="Rejection reason" hint="Optional. The vendor who supplied the candidate is told the vendor feedback of this reason.">
          <Select value={reasonId} onValueChange={setReasonId}>
            <SelectTrigger id="move-reason" className="w-full">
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
      )}
      {otherChecks.length > 0 && (
        <ErrorNote tone="warning">
          {stageName(config, to)} needs: {otherChecks.map((c) => PIPELINE_CHECK_LABEL[c].toLowerCase()).join(", ")}.
        </ErrorNote>
      )}
      <Field id="move-note" label={asking ? "Reason" : "Note"} required={noteRequired}>
        <Textarea
          id="move-note"
          name="note"
          aria-required={noteRequired}
          maxLength={MAX_NOTE}
          rows={3}
          placeholder={asking ? "Why it should move, for the approver" : "Why it moved, for the stage history"}
        />
      </Field>
      {waiting && (
        <ErrorNote tone="warning">A request to move this candidate to {stageLabel(waiting.toStage)} is already waiting for approval.</ErrorNote>
      )}
      {asking && !mayAsk && (
        <p role="status" className="text-sm text-muted-foreground">
          This move needs approval and you can&apos;t ask for it. Ask your manager if you need it.
        </p>
      )}
      {asking && roundMissing && (
        <ErrorNote tone="warning">
          No interview is booked, so this move has to book one. Ask {approverText("CLIENT_MANAGER", submission)} to make it.
        </ErrorNote>
      )}
      {(move.isError || ask.isError) && <ErrorNote>{errorMessage(move.error ?? ask.error)}</ErrorNote>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || waiting !== null || (asking && (roundMissing || !mayAsk))}>
          {asking ? (ask.isPending ? "Asking…" : joinedAsk ? `Send to ${submission.joiningConfirmer.name}` : "Ask for approval") : move.isPending ? "Saving…" : sameColumn ? "Change status" : "Move"}
        </Button>
      </DialogFooter>
    </form>
    {/* Outside the form: a submit inside the portalled dialog would otherwise bubble to the move (React events follow the tree). */}
    <ClientAnswersDialog submission={filling ? submission : null} onOpenChange={setFilling} onSaved={() => setFilled(true)} />
    </>
  );
}
