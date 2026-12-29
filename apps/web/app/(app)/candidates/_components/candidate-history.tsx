"use client";

import { SUBMISSION_STATUS_LABEL, type SubmissionStatus } from "@fa/shared";
import { ArrowRight, CircleCheck, UserRound } from "lucide-react";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { PostInterviewStatusBadge } from "@/components/patterns/post-interview-status-badge";
import { StageBadge, StatusBadge } from "@/components/patterns/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { requirementCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useCandidateHistory, type CandidateHistoryItem } from "./queries";

/**
 * The candidate's stage moves across every submission, newest first, with the status within the stage before and after
 * (T-2128); a move an approved request made is marked (T-809, F-028). Reassigns sit among them in the order the API
 * returns (T-2446c), and so do changes of a submission's post-interview outcome (T-2504).
 */
export function CandidateHistory({ candidateId }: { candidateId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useCandidateHistory(candidateId, page);
  if (error) {
    return (
      <ErrorNote variant="plain" size="xs">
        {errorMessage(error)}
      </ErrorNote>
    );
  }
  if (isPending) return <Skeleton className="h-24" />;
  if (data.items.length === 0) return <p className="text-muted-foreground">No history yet.</p>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <ol className="grid gap-2">
        {data.items.map((item) => (
          item.type === "REASSIGN" ? (
            <ReassignRow key={item.id} item={item} />
          ) : item.type === "OUTCOME" ? (
            <OutcomeRow key={item.id} item={item} />
          ) : (
            <HistoryRow key={item.id} item={item} />
          )
        ))}
      </ol>
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </div>
  );
}

/** The status within a stage, after its badge (T-1904, T-2128). */
function StatusNote({ status }: { status: SubmissionStatus | null }) {
  return status ? <span className="text-xs text-muted-foreground">({SUBMISSION_STATUS_LABEL[status]})</span> : null;
}

/** A change of the candidate's owner (T-2446c): who moved it, from whom, to whom, when. */
function ReassignRow({ item }: { item: CandidateHistoryItem }) {
  const me = useCurrentUser();
  const name = (p: { id: string; name: string } | null) => (p ? (p.id === me.id ? "you" : p.name) : "someone");
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2">
      <p className="flex min-w-0 items-center gap-2">
        <UserRound className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 break-words">
          Reassigned from {name(item.fromOwner)} to {name(item.toOwner)}
        </span>
      </p>
      <p className="text-xs text-muted-foreground">
        {item.changedBy.id === me.id ? "You" : item.changedBy.name} · {formatDateTimeWithYear(item.createdAt)}
      </p>
    </li>
  );
}

/** A change of a submission's post-interview outcome (T-2504): the job, from and to (none when undoing the round cleared it, T-2509; one badge when the same outcome got a new reason, T-2560), the reason, who and when. */
function OutcomeRow({ item }: { item: CandidateHistoryItem }) {
  const me = useCurrentUser();
  const { requirement, changedBy } = item;
  if (!requirement) return null;
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2">
      <p className="min-w-0 text-xs text-muted-foreground">
        <span className="font-mono">{requirementCode(requirement.code)}</span> · {requirement.title} · {requirement.client.name}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">After interview</span>
        {item.fromOutcome && item.fromOutcome !== item.toOutcome && (
          <>
            <PostInterviewStatusBadge status={item.fromOutcome} />
            <ArrowRight className="size-3.5 text-muted-foreground" aria-label="to" />
          </>
        )}
        {item.toOutcome ? <PostInterviewStatusBadge status={item.toOutcome} /> : <span className="text-xs text-muted-foreground">No outcome</span>}
      </div>
      {item.note && <p className="break-words whitespace-pre-line">{item.note}</p>}
      <p className="text-xs text-muted-foreground">
        {changedBy.id === me.id ? "You" : changedBy.name} · {formatDateTimeWithYear(item.createdAt)}
      </p>
    </li>
  );
}

function HistoryRow({ item }: { item: CandidateHistoryItem }) {
  const me = useCurrentUser();
  const { requirement, approvedRequest, changedBy } = item;
  if (!requirement || !item.toStage) return null;
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2">
      <p className="min-w-0 text-xs text-muted-foreground">
        <span className="font-mono">{requirementCode(requirement.code)}</span> · {requirement.title} · {requirement.client.name}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {item.fromStage ? (
          <>
            <StageBadge stage={item.fromStage} />
            <StatusNote status={item.fromStatus} />
            <ArrowRight className="size-3.5 text-muted-foreground" aria-label="to" />
          </>
        ) : (
          <span className="text-xs text-muted-foreground">Put forward at</span>
        )}
        <StageBadge stage={item.toStage} />
        <StatusNote status={item.toStatus} />
        {approvedRequest && (
          <StatusBadge tone="success">
            <CircleCheck className="mr-1 size-3" aria-hidden /> Approved request
          </StatusBadge>
        )}
      </div>
      {approvedRequest && (
        <p className="text-xs text-muted-foreground">
          Asked by {approvedRequest.requestedBy.id === me.id ? "you" : approvedRequest.requestedBy.name}, {formatDateTimeWithYear(approvedRequest.requestedAt)}
        </p>
      )}
      {item.note && <p className="break-words whitespace-pre-line">{item.note}</p>}
      <p className="text-xs text-muted-foreground">
        {changedBy.id === me.id ? "You" : changedBy.name} · {formatDateTimeWithYear(item.createdAt)}
      </p>
    </li>
  );
}
