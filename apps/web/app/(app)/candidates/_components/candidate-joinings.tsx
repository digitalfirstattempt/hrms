"use client";

import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { StageBadge } from "@/components/patterns/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { requirementCode, vendorCode } from "@/lib/codes";
import { formatBusinessDate } from "@/lib/datetime";
import { useCandidateJoinings, type CandidateJoining } from "./queries";

/** The candidate's joinings across every submission: the date, who sourced them, the recruiter, and a drop after joining (T-1638). Read-only; dates are set on the Joinings page. */
export function CandidateJoinings({ candidateId }: { candidateId: string }) {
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
