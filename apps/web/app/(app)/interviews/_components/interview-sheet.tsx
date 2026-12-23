"use client";

import {
  INTERVIEW_DETAIL_LABEL,
  INTERVIEW_MODES,
  INTERVIEW_MODE_LABEL,
  INTERVIEW_RESULTS,
  INTERVIEW_RESULT_LABEL,
  INTERVIEW_STATUSES,
  INTERVIEW_STATUS_LABEL,
  RESCHEDULE_SIDES,
  RESCHEDULE_SIDE_LABEL,
  type InterviewMode,
  type InterviewResult,
  type InterviewStatus,
  type RescheduleSide,
} from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { InterviewStatusBadge } from "@/components/patterns/interview-status-badge";
import { SubmissionPicker } from "@/components/patterns/submission-picker";
import { ChangeLog } from "@/components/patterns/change-log";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useStageName } from "@/lib/pipeline-config";
import { useCurrentUser } from "@/lib/session";
import { formatInterviewWhen, interviewTimeValue, isoToKolkataLocal, todayInIndia } from "@/lib/datetime";
import { noShowEffect, noShowHint } from "./no-show-hint";
import { moveAskedToast, resultApprovalHint, resultHint, isOutcomeChange, newResultOf, reasonRequired as needsReason, rescheduledStatus, resultAsks, textDiffers } from "./interview-update";
import { useInterviewChanges, useScheduleInterview, useUpdateInterview, type Interview } from "./queries";
import { ClientAnswersDialog } from "@/app/(app)/candidates/pipeline/_components/client-answers-dialog";
import { isClientFormRequired } from "@/app/(app)/candidates/pipeline/_components/interested-flow";
import type { Submission } from "@/app/(app)/candidates/pipeline/_components/queries";
import { ClientFormPrompt } from "./client-form-prompt";

/** "Schedule interview" (no `interview`) or "Reschedule" an existing round: time, status and details. */
export function InterviewSheet({ open, onOpenChange, interview }: { open: boolean; onOpenChange: (open: boolean) => void; interview?: Interview }) {
  const title = interview ? `Round ${interview.round}: ${interview.submission.candidate.name}` : "Schedule interview";
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            {interview ? "Move it to another time, change its status or edit the details. Every change is kept below." : "Pick a candidate from the pipeline and set the date, and the time if you know it. Past dates are fine for back-filling."}
          </SheetDescription>
        </SheetHeader>
        {open && <InterviewForm interview={interview} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function InterviewForm({ interview, onDone }: { interview?: Interview; onDone: () => void }) {
  const me = useCurrentUser();
  const stageLabel = useStageName();
  const schedule = useScheduleInterview();
  const update = useUpdateInterview();
  const [submissionId, setSubmissionId] = useState("");
  // Null until someone picks one: a missed round given a new date is Scheduled again unless they do (T-2509).
  const [pickedStatus, setPickedStatus] = useState<InterviewStatus | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  // A new booking prompts to fill missing required client form answers (T-2465); the API refuses it until they are
  // stored (409, T-2479), and the Form shows that sentence above the prompt.
  const [filling, setFilling] = useState<Submission | null>(null);
  // The date is required and the time is not (T-2157, FLOW-031): a day-only interview has an empty time field.
  const stored = interview ? isoToKolkataLocal(interview.scheduledAt) : null;
  const initialDay = stored ? stored.slice(0, 10) : todayInIndia();
  const initialTime = !interview ? "10:00" : interview.timeSet && stored ? stored.slice(11, 16) : "";
  const [day, setDay] = useState(initialDay);
  const [time, setTime] = useState(initialTime);
  const [mode, setMode] = useState<InterviewMode | "">(interview?.mode ?? "");
  const [side, setSide] = useState<RescheduleSide | "">("");
  const [sideError, setSideError] = useState<string | null>(null);
  // A new time needs the reason and who asked (T-1751); the status or details alone need neither.
  // The fields hold whole minutes, so compare the text: an untouched field is not a move, whatever seconds the stored time has.
  // Giving a day-only interview its time on the same day is not a move either (the API agrees, D-22157a).
  const timeAdded = interview !== undefined && !interview.timeSet && day === initialDay && time !== "";
  const moved = interview !== undefined && day !== "" && (day !== initialDay || time !== initialTime) && !timeAdded;
  const status = pickedStatus ?? (interview ? rescheduledStatus(interview.status, moved) : "SCHEDULED");
  const timeChanged = day !== initialDay || time !== initialTime;
  // An outcome (Completed, No show, Cancelled) needs a free-text reason too (T-1714, Excel FLOW-034).
  const outcome = interview !== undefined && isOutcomeChange(interview, status);
  // So does an edit of the place, interviewer or notes (T-1710, Excel FLOW-051); the API compares the trimmed text.
  const [location, setLocation] = useState(interview?.location ?? "");
  const [interviewerName, setInterviewerName] = useState(interview?.interviewerName ?? "");
  const [notes, setNotes] = useState(interview?.notes ?? "");
  const detailsEdited =
    interview !== undefined &&
    (textDiffers(location, interview.location) || textDiffers(interviewerName, interview.interviewerName) || textDiffers(notes, interview.notes) || (mode || null) !== interview.mode);
  // A result (T-2059, D-2282) completes the round and moves the candidate; all but Selected need the reason.
  const [result, setResult] = useState<InterviewResult | "">(interview?.result ?? "");
  const newResult = interview ? newResultOf(interview, status, result) : undefined;
  // A result that selects or drops asks for the move, unless the caller is the client's Manager or the Owner (T-2516, D-22516).
  const resultAsk = interview ? resultAsks(me.role, interview, newResult) : null;
  // A No show without a new time drops a candidate at an interview stage, or asks for it (T-2357a, D-22357, T-2516).
  const noShow =
    interview !== undefined && status === "NO_SHOW" && interview.status !== "NO_SHOW" && !moved ? noShowEffect(me.role, interview.submission) : null;
  const asks = resultAsk ?? (noShow === "drops" ? null : noShow);
  const reasonRequired = needsReason({ moved, outcome, newResult, detailsEdited });
  const mutation = interview ? update : schedule;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const scheduledAt = interviewTimeValue(day, time);
    const details = { location: text("location") || null, mode: mode || null, interviewerName: text("interviewerName") || null, notes: text("notes") || null };
    if (interview) {
      if (moved && !side) {
        setSideError("Choose who asked for the new time.");
        return;
      }
      update.mutate(
        {
          id: interview.id,
          body: {
            ...(timeChanged ? { scheduledAt } : {}),
            status,
            ...details,
            note: text("note") || null,
            ...(moved && side ? { rescheduleSide: side } : {}),
            ...(newResult ? { result: newResult } : {}),
          },
        },
        {
          onSuccess: () => {
            toast.success(asks ? moveAskedToast(asks, interview.submission) : "Interview updated.");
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
    const round = Number(text("round")) || undefined;
    schedule.mutate(
      { submissionId, scheduledAt, round, ...details },
      {
        onSuccess: () => {
          toast.success("Interview scheduled.");
          onDone();
        },
      },
    );
  };

  return (
    <>
    <Form error={mutation.error} className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit} aria-describedby={mutation.isError ? "interview-error" : undefined}>
      <SheetBody className="gap-4">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          {!interview && (
            <div className="sm:col-span-2">
              <Field id="candidate-search" name="submissionId" label="Candidate" required error={pickError}>
                <SubmissionPicker
                  id="candidate-search"
                  error={pickError}
                  value={submissionId}
                  onChange={(id) => {
                    setSubmissionId(id);
                    setPickError(null);
                  }}
                />
              </Field>
            </div>
          )}
          {!interview && submissionId && (
            <div className="sm:col-span-2">
              <ClientFormPrompt submissionId={submissionId} onFill={setFilling} refused={isClientFormRequired(schedule.error)} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-4 sm:col-span-2">
            <Field id="scheduledAt" label="Date" required>
              <Input id="scheduledAt" name="scheduledAt" type="date" required value={day} onChange={(event) => setDay(event.target.value)} />
            </Field>
            <Field id="scheduledTime" name="scheduledAt" label="Time (India)" hint="Leave empty if not known yet.">
              <Input id="scheduledTime" type="time" value={time} onChange={(event) => setTime(event.target.value)} />
            </Field>
          </div>
          {interview ? (
            <Field id="status" label="Status" hint={noShow ? noShowHint(noShow, interview.submission, stageLabel) : undefined}>
              <Select value={status} onValueChange={(v) => setPickedStatus(INTERVIEW_STATUSES.find((s) => s === v) ?? "SCHEDULED")}>
                <SelectTrigger id="status" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INTERVIEW_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {INTERVIEW_STATUS_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : (
            <Field id="round" label="Round">
              <Input id="round" name="round" type="number" min={1} max={20} placeholder="Next round" />
            </Field>
          )}
          {interview && status === "COMPLETED" && (
            <Field
              id="result"
              label="Result"
              hint={resultAsk ? resultApprovalHint(resultAsk, interview.submission) : resultHint(stageLabel)}
            >
              <Select value={result || "none"} onValueChange={(v) => setResult(INTERVIEW_RESULTS.find((r) => r === v) ?? "")}>
                <SelectTrigger id="result" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {!interview.result && <SelectItem value="none">No result yet</SelectItem>}
                  {INTERVIEW_RESULTS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {INTERVIEW_RESULT_LABEL[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field id="mode" label="Mode">
            <Select value={mode || "none"} onValueChange={(v) => setMode(INTERVIEW_MODES.find((m) => m === v) ?? "")}>
              <SelectTrigger id="mode" className="w-full">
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
          <Field id="location" label="Place or link">
            <Input
              id="location"
              name="location"
              maxLength={500}
              autoComplete="off"
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              placeholder="Room 2, or a video link"
            />
          </Field>
          <Field id="interviewerName" label="Interviewer">
            <Input id="interviewerName" name="interviewerName" maxLength={200} autoComplete="off" value={interviewerName} onChange={(event) => setInterviewerName(event.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <Field id="notes" label="Notes">
              <Textarea id="notes" name="notes" rows={3} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} />
            </Field>
          </div>
          {interview && moved && (
            <Field id="rescheduleSide" label="Who asked for the new time" required error={sideError}>
              <Select
                value={side}
                onValueChange={(v) => {
                  setSide(RESCHEDULE_SIDES.find((s) => s === v) ?? "");
                  setSideError(null);
                }}
              >
                <SelectTrigger id="rescheduleSide" className="w-full" aria-invalid={sideError ? true : undefined}>
                  <SelectValue placeholder="Candidate or client" />
                </SelectTrigger>
                <SelectContent>
                  {RESCHEDULE_SIDES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {RESCHEDULE_SIDE_LABEL[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          {interview && (
            <div className="sm:col-span-2">
              <Field id="note" label={moved ? "Reason for the new time" : newResult ? "Reason for this result" : outcome ? "Reason for this status" : detailsEdited ? "Reason for the edit" : "Reason for the change"} required={reasonRequired}>
                <Input
                  id="note"
                  name="note"
                  maxLength={500}
                  autoComplete="off"
                  required={reasonRequired}
                  placeholder={moved ? "Candidate asked for another day" : outcome ? "Candidate did not pick up the call" : detailsEdited ? "Client changed the panel" : "Candidate asked for another day"}
                />
              </Field>
            </div>
          )}
        </div>
        <FormErrorNote id="interview-error" />
        {interview && <InterviewHistory id={interview.id} />}
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : interview ? "Save changes" : "Schedule interview"}
        </Button>
      </SheetFooter>
    </Form>
    {/* Outside the form: a submit inside the portalled dialog would otherwise bubble to the booking (React events follow the tree). */}
    <ClientAnswersDialog submission={filling} onOpenChange={(open) => !open && setFilling(null)} />
    </>
  );
}

/** Who changed this round's time, status or details, newest first; a details edit shows each field's before and after (T-1710). */
function InterviewHistory({ id }: { id: string }) {
  const { data, isPending, error } = useInterviewChanges(id);
  return (
    <ChangeLog data={data} isPending={isPending} error={error}>
      {(change) => (
        <>
          <span className="flex flex-wrap items-center gap-1.5">
            {/* A past entry reads the status written then, not whether the round waits for a result now. */}
            <InterviewStatusBadge interview={{ status: change.toStatus, pending: false, notRecorded: false, rescheduleCount: 0 }} />
            <span className="tabular">{formatInterviewWhen(change.toScheduledAt, change.toTimeSet)}</span>
          </span>
          {change.fromScheduledAt && (change.fromScheduledAt !== change.toScheduledAt || change.fromTimeSet !== change.toTimeSet) && (
            <span className="text-muted-foreground">Was {formatInterviewWhen(change.fromScheduledAt, change.fromTimeSet)}</span>
          )}
          {change.rescheduleSide && <span className="text-muted-foreground">{RESCHEDULE_SIDE_LABEL[change.rescheduleSide]}</span>}
          {change.result && <span className="text-muted-foreground">Result: {INTERVIEW_RESULT_LABEL[change.result]}</span>}
          {change.changedDetails.map((detail) => {
            const [from, to] =
              detail === "LOCATION"
                ? [change.fromLocation, change.toLocation]
                : detail === "INTERVIEWER"
                  ? [change.fromInterviewerName, change.toInterviewerName]
                  : detail === "MODE"
                    ? [change.fromMode && INTERVIEW_MODE_LABEL[change.fromMode], change.toMode && INTERVIEW_MODE_LABEL[change.toMode]]
                    : [change.fromNotes, change.toNotes];
            return (
              <span key={detail} className="break-words">
                <span className="text-muted-foreground">{INTERVIEW_DETAIL_LABEL[detail]}: </span>
                {from ?? "none"} → {to ?? "none"}
              </span>
            );
          })}
        </>
      )}
    </ChangeLog>
  );
}
