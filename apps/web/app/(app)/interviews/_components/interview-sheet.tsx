"use client";

import { INTERVIEW_STATUSES, INTERVIEW_STATUS_LABEL, type InterviewStatus } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { InterviewStatusBadge } from "@/components/patterns/interview-status-badge";
import { SubmissionPicker } from "@/components/patterns/submission-picker";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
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
  const schedule = useScheduleInterview();
  const update = useUpdateInterview();
  const [submissionId, setSubmissionId] = useState("");
  const [status, setStatus] = useState<InterviewStatus>(interview?.status ?? "SCHEDULED");
  const [pickError, setPickError] = useState<string | null>(null);
  const mutation = interview ? update : schedule;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const scheduledAt = kolkataLocalToIso(text("scheduledAt"));
    const details = { location: text("location") || null, interviewerName: text("interviewerName") || null, notes: text("notes") || null };
    if (interview) {
      update.mutate(
        { id: interview.id, body: { scheduledAt, status, ...details, note: text("note") || null } },
        {
          onSuccess: () => {
            toast.success("Interview updated.");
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
            defaultValue={interview ? isoToKolkataLocal(interview.scheduledAt) : `${todayInIndia()}T10:00`}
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
        <Field id="location" label="Place or link">
          <Input id="location" name="location" maxLength={500} autoComplete="off" defaultValue={interview?.location ?? ""} placeholder="Room 2, or a video link" />
        </Field>
        <Field id="interviewerName" label="Interviewer">
          <Input id="interviewerName" name="interviewerName" maxLength={200} autoComplete="off" defaultValue={interview?.interviewerName ?? ""} />
        </Field>
        <Field id="notes" label="Notes">
          <Textarea id="notes" name="notes" rows={3} maxLength={2000} defaultValue={interview?.notes ?? ""} />
        </Field>
        {interview && (
          <Field id="note" label="Reason for the change">
            <Input id="note" name="note" maxLength={500} autoComplete="off" placeholder="Candidate asked for another day" />
          </Field>
        )}
        <FormErrorNote id="interview-error" />
        {interview && <ChangeLog id={interview.id} />}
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

/** Who changed this round's time or status, newest first. */
function ChangeLog({ id }: { id: string }) {
  const { data, isPending, error } = useInterviewChanges(id);
  return (
    <section aria-label="Change history" className="grid gap-2">
      <h3 className="text-overline uppercase text-muted-foreground">History</h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : (
        <ul className="grid gap-2">
          {data.items.map((change) => (
            <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
              <span className="flex flex-wrap items-center gap-1.5">
                <InterviewStatusBadge status={change.toStatus} />
                <span className="tabular">{formatDateTime(change.toScheduledAt)}</span>
              </span>
              {change.fromScheduledAt && <span className="text-muted-foreground">Was {formatDateTime(change.fromScheduledAt)}</span>}
              {change.note && <span>{change.note}</span>}
              <span className="text-muted-foreground">
                {change.changedBy.name} · {formatDateTime(change.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
