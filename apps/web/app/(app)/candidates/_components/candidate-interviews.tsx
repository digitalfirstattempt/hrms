"use client";

import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { InterviewStatusBadge } from "@/components/patterns/interview-status-badge";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { requirementCode } from "@/lib/codes";
import { formatDateTimeWithYear, formatInterviewWhen } from "@/lib/datetime";
import { useCandidateInterviews, type CandidateInterview } from "./queries";

/** The candidate's interview rounds across every submission, newest first. Scheduling stays on the Interviews page (T-809). */
export function CandidateInterviews({ candidateId }: { candidateId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useCandidateInterviews(candidateId, page);
  if (error) {
    return (
      <ErrorNote variant="plain" size="xs">
        {errorMessage(error)}
      </ErrorNote>
    );
  }
  if (isPending) return <Skeleton className="h-24" />;
  if (data.items.length === 0) return <p className="text-muted-foreground">No interviews yet.</p>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <ul className="grid gap-2">
        {data.items.map((interview) => (
          <InterviewRow key={interview.id} interview={interview} />
        ))}
      </ul>
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </div>
  );
}

export function InterviewRow({ interview }: { interview: CandidateInterview }) {
  const { requirement } = interview.submission;
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2">
      <p className="min-w-0 text-xs text-muted-foreground">
        <span className="font-mono">{requirementCode(requirement.code)}</span> · {requirement.title} · {requirement.client.name}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          Round <span className="tabular">{interview.round}</span> · {interview.timeSet ? formatDateTimeWithYear(interview.scheduledAt) : formatInterviewWhen(interview.scheduledAt, false)}
        </p>
        <InterviewStatusBadge status={interview.status} pending={interview.pending} rescheduleCount={interview.rescheduleCount} />
      </div>
      {(interview.interviewerName || interview.location) && (
        <p className="break-words text-xs text-muted-foreground">{[interview.interviewerName, interview.location].filter(Boolean).join(" · ")}</p>
      )}
      {interview.notes && <p className="break-words whitespace-pre-line">{interview.notes}</p>}
    </li>
  );
}
