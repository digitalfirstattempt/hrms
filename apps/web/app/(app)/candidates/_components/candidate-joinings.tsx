"use client";

import { canReadReplacementCases, REPLACEMENT_CASE_STATUS_LABEL } from "@fa/shared";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { StageBadge, StatusBadge } from "@/components/patterns/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { requirementCode, vendorCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useCandidateJoinings, useCandidateReplacementCases, type CandidateJoining, type CandidateReplacementCase } from "./queries";

/**
 * Joining & onboarding for one candidate (T-1638, T-1655, NEW-021, NEW-022): their joinings, with a drop after joining,
 * and below them the replacement cases of their dropped placements for the roles that read cases. Read-only; dates and
 * cases are handled on the Joinings page.
 */
export function CandidateJoinings({ candidateId }: { candidateId: string }) {
  const role = useCurrentUser().role;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <JoiningsList candidateId={candidateId} />
      {canReadReplacementCases(role) && <ReplacementCases candidateId={candidateId} />}
    </div>
  );
}

/** The candidate's joinings across every submission: the date, who sourced them, the recruiter, and a drop after joining (T-1638). */
function JoiningsList({ candidateId }: { candidateId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useCandidateJoinings(candidateId, page);
  if (error) {
    return (
      <ErrorNote variant="plain" size="xs">
        {errorMessage(error)}
      </ErrorNote>
    );
  }
  if (isPending) return <Skeleton className="h-24" />;
  if (data.items.length === 0) return <p className="text-muted-foreground">No joining dates yet.</p>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <ul className="grid gap-2">
        {data.items.map((joining) => (
          <JoiningRow key={joining.id} joining={joining} />
        ))}
      </ul>
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </div>
  );
}

function JoiningRow({ joining }: { joining: CandidateJoining }) {
  const { requirement } = joining.submission;
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2">
      <p className="min-w-0 text-xs text-muted-foreground">
        <span className="font-mono">{requirementCode(requirement.code)}</span> · {requirement.title} · {requirement.client.name}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          Joining <span className="tabular">{formatBusinessDate(joining.joiningDate)}</span>
        </p>
        <StageBadge stage={joining.submission.stage} />
      </div>
      <p className="break-words text-xs text-muted-foreground">
        {joining.vendor ? (
          <>
            Vendor {joining.vendor.name} (<span className="font-mono">{vendorCode(joining.vendor.code)}</span>)
          </>
        ) : (
          "Own sourcing"
        )}{" "}
        · Recruiter {joining.recruiter.name}
      </p>
      {joining.droppedAfterJoining && <p className="text-xs text-muted-foreground">Dropped after joining.</p>}
    </li>
  );
}

/** The replacement cases opened for the candidate's dropped placements (T-1650, FLOW-041): pending, replaced or cancelled, and by when. */
function ReplacementCases({ candidateId }: { candidateId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useCandidateReplacementCases(candidateId, page, true);
  return (
    <section aria-labelledby="candidate-replacements-heading" className="grid gap-2">
      <h3 id="candidate-replacements-heading" className="text-sm font-medium">
        Replacement
      </h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending ? (
        <Skeleton className="h-12" />
      ) : data.items.length === 0 ? (
        <p className="text-muted-foreground">No replacement cases.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((row) => (
              <ReplacementRow key={row.id} row={row} />
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}

function ReplacementRow({ row }: { row: CandidateReplacementCase }) {
  const tone = row.status === "FULFILLED" ? "success" : row.status === "CANCELLED" ? "neutral" : row.overdue ? "danger" : "warning";
  return (
    <li className="grid gap-1 rounded-md border px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 font-medium">{row.client.name}</p>
        <StatusBadge tone={tone}>{row.overdue ? "Overdue" : REPLACEMENT_CASE_STATUS_LABEL[row.status]}</StatusBadge>
      </div>
      <p className="text-xs text-muted-foreground">
        Joined <span className="tabular">{formatBusinessDate(row.originalJoining.joiningDate)}</span> · Replace by{" "}
        <span className="tabular">{formatBusinessDate(row.deadlineOn)}</span>
      </p>
      {row.status === "FULFILLED" && row.replacementJoining && <p className="text-xs text-muted-foreground">Replaced by {row.replacementJoining.candidate.name}</p>}
      {row.status === "CANCELLED" && row.note && <p className="break-words text-xs text-muted-foreground">{row.note}</p>}
    </li>
  );
}
