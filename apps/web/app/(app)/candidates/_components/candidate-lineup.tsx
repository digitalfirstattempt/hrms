"use client";

import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { LineupCounts } from "@/components/patterns/lineup-counts";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/api/errors";
import { useLineupCounts, type Lineup } from "@/lib/interviews";
import { InterviewRow } from "./candidate-interviews";
import { useCandidateLineup } from "./queries";

const KINDS: readonly Lineup[] = ["FRESH", "RESCHEDULED"];
const KIND_LABEL: Record<Lineup, string> = { FRESH: "Fresh", RESCHEDULED: "Rescheduled" };
const KIND_EMPTY: Record<Lineup, string> = {
  FRESH: "Not on the line-up sheet.",
  RESCHEDULED: "No rescheduled line-ups.",
};

/**
 * The candidate's rows of the line-up sheet (T-1655, NEW-022, FLOW-032): the Interviews page's Line-up tab (T-1714) for
 * one candidate, over all days. Only the agency's line-up statuses count (D-1764); the counts and the rows read the same
 * filters (`GET /interviews/lineup?candidateId=` and `GET /interviews?candidateId=&lineup=`). Read-only; interviews are
 * scheduled and updated on the Interviews page.
 */
export function CandidateLineup({ candidateId }: { candidateId: string }) {
  const [kind, setKind] = useState<Lineup>("FRESH");
  const [page, setPage] = useState(1);
  const counts = useLineupCounts({ candidateId });
  const { data, error } = useCandidateLineup(candidateId, kind, page);
  const fault = counts.error ?? error;
  if (fault) {
    return (
      <ErrorNote variant="plain" size="xs">
        {errorMessage(fault)}
      </ErrorNote>
    );
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {counts.data ? (
        <LineupCounts counts={counts.data} />
      ) : (
        <Skeleton className="h-5 w-48" />
      )}
      <Tabs
        value={kind}
        onValueChange={(v) => {
          setKind(KINDS.find((k) => k === v) ?? "FRESH");
          setPage(1);
        }}
      >
        <TabsList aria-label="Line-up kind">
          {KINDS.map((k) => (
            <TabsTrigger key={k} value={k}>
              {KIND_LABEL[k]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {!data ? (
        <Skeleton className="h-24" />
      ) : data.items.length === 0 ? (
        <p className="text-muted-foreground">{KIND_EMPTY[kind]}</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((interview) => (
              <InterviewRow key={interview.id} interview={interview} />
            ))}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </div>
  );
}
