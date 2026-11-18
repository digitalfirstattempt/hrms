"use client";

import { INTERVIEW_RESULT_LABEL, RESCHEDULE_SIDE_LABEL } from "@fa/shared";
import { Pencil } from "lucide-react";
import { InterviewStatusBadge } from "@/components/patterns/interview-status-badge";
import { Pager } from "@/components/patterns/pager";
import { StageBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode } from "@/lib/codes";
import { formatDateTime } from "@/lib/datetime";
import type { Interview } from "./queries";

/** One page of interview rounds with an Edit action per row: the Today, Upcoming and Past lists and the Line-up sheet (T-1714). */
export function InterviewTable({
  data,
  isFetching,
  onPage,
  onEdit,
}: {
  data: { items: Interview[]; page: number; pageSize: number; total: number };
  isFetching: boolean;
  onPage: (page: number) => void;
  onEdit: (interview: Interview) => void;
}) {
  return (
    <div className="rounded-xl border bg-card">
      <Table aria-busy={isFetching}>
        <TableHeader>
          <TableRow>
            <TableHead className="text-overline uppercase">When</TableHead>
            <TableHead className="text-overline uppercase">Candidate</TableHead>
            <TableHead className="text-overline uppercase">Round</TableHead>
            <TableHead className="text-overline uppercase">Status</TableHead>
            <TableHead className="text-overline uppercase">Stage</TableHead>
            <TableHead className="w-28">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.items.map((interview) => (
            <TableRow key={interview.id}>
              <TableCell className="whitespace-nowrap tabular">
                {formatDateTime(interview.scheduledAt)}
                {interview.rescheduleCount > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Was {formatDateTime(interview.originalScheduledAt)}
                    {interview.rescheduleSide ? ` · ${RESCHEDULE_SIDE_LABEL[interview.rescheduleSide]}` : ""}
                  </p>
                )}
              </TableCell>
              <TableCell className="min-w-48 max-w-80">
                <p className="font-medium whitespace-normal">{interview.submission.candidate.name}</p>
                <p className="text-xs whitespace-normal text-muted-foreground">
                  <span className="font-mono">{candidateCode(interview.submission.candidate.code)}</span> · {interview.submission.requirement.title},{" "}
                  {interview.submission.requirement.client.name}
                </p>
              </TableCell>
              <TableCell className="tabular">{interview.round}</TableCell>
              <TableCell>
                <InterviewStatusBadge status={interview.status} />
                {interview.result && <p className="mt-1 text-xs text-muted-foreground">{INTERVIEW_RESULT_LABEL[interview.result]}</p>}
              </TableCell>
              <TableCell>
                <StageBadge stage={interview.submission.stage} />
              </TableCell>
              <TableCell className="text-right">
                <Button variant="outline" size="sm" aria-label={`Reschedule round ${interview.round} for ${interview.submission.candidate.name}`} onClick={() => onEdit(interview)}>
                  <Pencil /> Edit
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="border-t px-4 py-3">
        <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
      </div>
    </div>
  );
}

/** Fresh, Rescheduled and Total line-ups as a row of terms (T-1648, T-1723). */
export function LineupCounts({ counts }: { counts: { fresh: number; rescheduled: number; total: number } }) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm" aria-label="Line-up counts">
      {([["Fresh", counts.fresh], ["Rescheduled", counts.rescheduled], ["Total", counts.total]] as const).map(([label, count]) => (
        <div key={label} className="flex items-baseline gap-1.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular">{count}</dd>
        </div>
      ))}
    </dl>
  );
}
