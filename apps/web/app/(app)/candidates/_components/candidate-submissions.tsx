"use client";

import { SUBMISSION_STATUS_LABEL, isRejectionOvertaken } from "@fa/shared";
import { Columns3 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { PostInterviewStatusBadge } from "@/components/patterns/post-interview-status-badge";
import { StageBadge, StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useCandidateSubmissions } from "./queries";

/**
 * Where the candidate is in the pipeline: their submissions, latest change first, each with its stage and status (as the board shows them, T-2508) and the
 * post-interview outcome and its reason once there is one (T-2504), and a link to the board filtered to them (T-038).
 */
export function CandidateSubmissions({ candidateId }: { candidateId: string }) {
  const [page, setPage] = useState(1);
  const { data, error } = useCandidateSubmissions(candidateId, page);
  return (
    <section aria-labelledby="pipeline-heading" className="grid gap-2">
      <h3 id="pipeline-heading" className="text-sm font-medium">
        Pipeline
      </h3>
      {error ? (
        <ErrorNote>{errorMessage(error)}</ErrorNote>
      ) : !data ? (
        <Skeleton className="h-12" />
      ) : data.total === 0 ? (
        <p className="text-sm text-muted-foreground">Not put forward for any requirement yet.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((s) => (
              <li key={s.id} className="grid gap-1 rounded-lg border px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{s.requirement.title}</p>
                    <p className="truncate text-xs text-muted-foreground">{s.requirement.client.name}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <StageBadge stage={s.stage} />
                    {s.status && <StatusBadge>{SUBMISSION_STATUS_LABEL[s.status]}</StatusBadge>}
                  </div>
                </div>
                {s.postInterviewStatus && !isRejectionOvertaken(s) && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground">After interview</span>
                    <PostInterviewStatusBadge status={s.postInterviewStatus} />
                    {s.postInterviewNote && <p className="min-w-0 break-words text-xs text-muted-foreground">{s.postInterviewNote}</p>}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
          <Button asChild variant="outline" size="sm" className="w-fit">
            <Link href={`/candidates/pipeline?candidate=${candidateId}`}>
              <Columns3 /> View on the board
            </Link>
          </Button>
        </>
      )}
    </section>
  );
}
