"use client";

import {
  INTERVIEW_DETAIL_LABEL,
  INTERVIEW_RESULTS,
  INTERVIEW_RESULT_LABEL,
  INTERVIEW_RESULT_MOVE,
  INTERVIEW_STATUSES,
  INTERVIEW_STATUS_LABEL,
  RESCHEDULE_SIDES,
  RESCHEDULE_SIDE_LABEL,
  interviewResultNeedsReason,
  needsStageApproval,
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
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useCurrentUser } from "@/lib/session";
import { formatDateTime, isoToKolkataLocal, kolkataLocalToIso, todayInIndia } from "@/lib/datetime";
import { useInterviewChanges, useScheduleInterview, useUpdateInterview, type Interview } from "./queries";

/** "Schedule interview" (no `interview`) or "Reschedule" an existing round: time, status and details. */
export function InterviewSheet({ open, onOpenChange, interview }: { open: boolean; onOpenChange: (open: boolean) => void; interview?: Interview }) {
  const title = interview ? `Round ${interview.round}: ${interview.submission.candidate.name}` : "Schedule interview";
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            {interview ? "Move it to another time, change its status or edit the details. Every change is kept below." : "Pick a candidate from the pipeline and set the time. Past times are fine for back-filling."}
          </SheetDescription>
        </SheetHeader>
        {open && <InterviewForm interview={interview} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function InterviewForm({ interview, onDone }: { interview?: Interview; onDone: () => void }) {
  const me = useCurrentUser();
  const schedule = useScheduleInterview();
  const update = useUpdateInterview();
  const [submissionId, setSubmissionId] = useState("");
  const [status, setStatus] = useState<InterviewStatus>(interview?.status ?? "SCHEDULED");
  const [pickError, setPickError] = useState<string | null>(null);
  const initialWhen = interview ? isoToKolkataLocal(interview.scheduledAt) : `${todayInIndia()}T10:00`;
  const [when, setWhen] = useState(initialWhen);
  const [side, setSide] = useState<RescheduleSide | "">("");
  const [sideError, setSideError] = useState<string | null>(null);
  // A new time needs the reason and who asked (T-1751); the status or details alone need neither.
  // The field holds whole minutes, so compare the text: an untouched field is not a move, whatever seconds the stored time has.
  const moved = interview !== undefined && when !== "" && when !== initialWhen;
  // An outcome (Completed, No show, Cancelled) needs a free-text reason too (T-1714, Excel FLOW-034).
  const outcome = interview !== undefined && status !== interview.status && status !== "SCHEDULED";
  // So does an edit of the place, interviewer or notes (T-1710, Excel FLOW-051); the API compares the trimmed text.
  const [location, setLocation] = useState(interview?.location ?? "");
  const [interviewerName, setInterviewerName] = useState(interview?.interviewerName ?? "");
  const [notes, setNotes] = useState(interview?.notes ?? "");
  const differs = (typed: string, stored: string | null | undefined) => (typed.trim() || null) !== (stored ?? null);
  const detailsEdited =
    interview !== undefined && (differs(location, interview.location) || differs(interviewerName, interview.interviewerName) || differs(notes, interview.notes));
  // A result (T-2059, D-2282) completes the round and moves the candidate; all but Selected need the reason.
  const [result, setResult] = useState<InterviewResult | "">(interview?.result ?? "");
  const newResult = interview !== undefined && status === "COMPLETED" && result !== "" && result !== interview.result ? result : undefined;
  const resultReason = newResult !== undefined && interviewResultNeedsReason(newResult);
  // A Recruiter's result that selects or drops asks the Team Lead or Manager for the move (T-2128, D-2371).
  const resultTarget = newResult ? INTERVIEW_RESULT_MOVE[newResult].stage : null;
  const asksApproval =
    interview !== undefined && resultTarget !== null && resultTarget !== interview.submission.stage && needsStageApproval(me.role, resultTarget);
  const reasonRequired = moved || (outcome && newResult !== "SELECTED") || resultReason || detailsEdited;
  const mutation = interview ? update : schedule;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const scheduledAt = kolkataLocalToIso(text("scheduledAt"));
    const details = { location: text("location") || null, interviewerName: text("interviewerName") || null, notes: text("notes") || null };
    if (interview) {
      if (moved && !side) {
        setSideError("Choose who asked for the new time.");
        return;
      }
      update.mutate(
        {
          id: interview.id,
          body: {
            ...(moved ? { scheduledAt } : {}),
            status,
            ...details,
            note: text("note") || null,
            ...(moved && side ? { rescheduleSide: side } : {}),
            ...(newResult ? { result: newResult } : {}),
          },
        },
        {
          onSuccess: () => {
            toast.success(asksApproval ? "Interview updated. The move waits for your Team Lead or Manager to approve it." : "Interview updated.");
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
    <Form error={mutation.error} className="flex flex-1 flex-col" onSubmit={onSubmit} aria-describedby={mutation.isError ? "interview-error" : undefined}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        {!interview && (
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
        )}
        <Field id="scheduledAt" label="Date and time (India)" required>
          <Input
            id="scheduledAt"
            name="scheduledAt"
            type="datetime-local"
            required
            value={when}
            onChange={(event) => setWhen(event.target.value)}
          />
        </Field>
        {interview ? (
          <Field id="status" label="Status">
            <Select value={status} onValueChange={(v) => setStatus(INTERVIEW_STATUSES.find((s) => s === v) ?? "SCHEDULED")}>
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
            hint={
              asksApproval
                ? "Your Team Lead or Manager approves this move before the candidate moves."
                : "Moves the candidate: Selected, Rejected or Not interested (Dropped), Hold (Selected hold)."
            }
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
        <Field id="notes" label="Notes">
          <Textarea id="notes" name="notes" rows={3} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </Field>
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
        )}
        <FormErrorNote id="interview-error" />
        {interview && <InterviewHistory id={interview.id} />}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : interview ? "Save changes" : "Schedule interview"}
        </Button>
      </SheetFooter>
    </Form>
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
            <InterviewStatusBadge status={change.toStatus} />
            <span className="tabular">{formatDateTime(change.toScheduledAt)}</span>
          </span>
          {change.fromScheduledAt && change.fromScheduledAt !== change.toScheduledAt && <span className="text-muted-foreground">Was {formatDateTime(change.fromScheduledAt)}</span>}
          {change.rescheduleSide && <span className="text-muted-foreground">{RESCHEDULE_SIDE_LABEL[change.rescheduleSide]}</span>}
          {change.result && <span className="text-muted-foreground">Result: {INTERVIEW_RESULT_LABEL[change.result]}</span>}
          {change.changedDetails.map((detail) => {
            const [from, to] =
              detail === "LOCATION"
                ? [change.fromLocation, change.toLocation]
                : detail === "INTERVIEWER"
                  ? [change.fromInterviewerName, change.toInterviewerName]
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
