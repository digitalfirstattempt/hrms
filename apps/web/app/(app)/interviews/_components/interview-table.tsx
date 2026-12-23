"use client";

import { INTERVIEW_MODE_LABEL, INTERVIEW_RESULT_LABEL, RESCHEDULE_SIDE_LABEL, isRejectionOvertaken } from "@fa/shared";
import { useState } from "react";
import { EntityCell } from "@/components/patterns/entity-cell";
import { InterviewStatusBadge } from "@/components/patterns/interview-status-badge";
import { PostInterviewStatusBadge } from "@/components/patterns/post-interview-status-badge";
import { Pager } from "@/components/patterns/pager";
import { RowActions } from "@/components/patterns/row-actions";
import { StageBadge } from "@/components/patterns/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode } from "@/lib/codes";
import { formatInterviewWhen } from "@/lib/datetime";
import { InterviewClientForm } from "./interview-client-form";
import { InterviewQuickEdit } from "./interview-quick-edit";
import type { Interview } from "./queries";

/** The Excel INTERVIEWS sheet's Reference (T-2468): the vendor that sent the candidate, else the recruiter who owns the card. */
export const referenceOf = (interview: Interview) => interview.submission.candidate.vendor?.name ?? interview.submission.owner.name;

/** The candidate on the pipeline board, as the Selected list links it (T-2384). */
const candidateHref = (interview: Interview) => `/candidates/pipeline?candidate=${interview.submission.candidate.id}`;

/**
 * One page of interview rounds: the Today, Upcoming and Past lists, a status tab and the Day sheet (T-1714). Rows
 * follow the list kit (PT-6, T-2377): the candidate as an entity cell first, the client over the opening, and an Edit
 * icon at the end that opens the round. The Status cell has a quick edit popover for status, result and remark (T-2436),
 * and the latest change's note under the badge (Reason of status). Number, Location and Reference follow the Excel
 * INTERVIEWS sheet (T-2468); Number is hidden below md. The Status badge reads Rescheduled for a moved Scheduled round and
 * Not attended for a No show (T-2470); the submission's post-interview outcome (T-2469) sits under the result, with the
 * reason given for it (its latest change's note) under that badge. Client form opens the candidate's client form
 * (T-2509), only where the API says the caller may fill it (`canFillClientForm`).
 */
export function InterviewTable({
  data,
  isFetching,
  onPage,
  onEdit,
}: {
  data: { items: Interview[]; page: number; pageSize: number; total: number };
  isFetching: boolean;
  onPage: (page: number) => void;
  /** Absent for someone who may not edit rounds: the row then has no edit controls. */
  onEdit?: (interview: Interview) => void;
}) {
  const [formOf, setFormOf] = useState<string | null>(null);
  return (
    <div className="rounded-xl border bg-card">
      <Table aria-busy={isFetching}>
        <TableHeader>
          <TableRow>
            <TableHead className="text-overline uppercase">Candidate</TableHead>
            <TableHead className="hidden text-overline uppercase md:table-cell">Number</TableHead>
            <TableHead className="hidden text-overline uppercase lg:table-cell">Location</TableHead>
            <TableHead className="hidden text-overline uppercase md:table-cell">Client / Opening</TableHead>
            <TableHead className="text-overline uppercase">When</TableHead>
            <TableHead className="hidden text-overline uppercase sm:table-cell">Round</TableHead>
            <TableHead className="text-overline uppercase">Status</TableHead>
            <TableHead className="hidden text-overline uppercase lg:table-cell">Reference</TableHead>
            <TableHead className="hidden text-overline uppercase lg:table-cell">Stage</TableHead>
            <TableHead className="w-12 text-right text-overline uppercase">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.items.map((interview) => {
            const { candidate, requirement } = interview.submission;
            return (
              <TableRow key={interview.id}>
                <TableCell className="max-w-64 min-w-44">
                  <EntityCell name={candidate.name} href={candidateHref(interview)} secondary={<span className="font-mono">{candidateCode(candidate.code)}</span>} />
                  <p className="mt-1 truncate text-xs text-muted-foreground md:hidden">
                    {requirement.client.name} · {requirement.title}
                  </p>
                </TableCell>
                <TableCell className="hidden whitespace-nowrap font-mono text-sm md:table-cell">{candidate.phone}</TableCell>
                <TableCell className="hidden max-w-40 truncate lg:table-cell">{candidate.currentLocation ?? "—"}</TableCell>
                <TableCell className="hidden max-w-64 md:table-cell">
                  <p className="truncate font-medium">{requirement.client.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{requirement.title}</p>
                </TableCell>
                <TableCell className="whitespace-nowrap tabular">
                  {formatInterviewWhen(interview.scheduledAt, interview.timeSet)}
                  <p className="text-xs text-muted-foreground sm:hidden">Round {interview.round}</p>
                  {interview.mode && <p className="text-xs text-muted-foreground">{INTERVIEW_MODE_LABEL[interview.mode]}</p>}
                  {interview.rescheduleCount > 0 && (
                    <p className="text-xs text-muted-foreground">
                      Was {formatInterviewWhen(interview.originalScheduledAt, interview.originalTimeSet)}
                      {interview.rescheduleSide ? ` · ${RESCHEDULE_SIDE_LABEL[interview.rescheduleSide]}` : ""}
                    </p>
                  )}
                </TableCell>
                <TableCell className="hidden tabular sm:table-cell">{interview.round}</TableCell>
                <TableCell>
                  <div className="flex items-start gap-1">
                    <div>
                      <InterviewStatusBadge interview={interview} />
                      {interview.result && <p className="mt-1 text-xs text-muted-foreground">{INTERVIEW_RESULT_LABEL[interview.result]}</p>}
                      {interview.submission.postInterviewStatus && !isRejectionOvertaken(interview.submission) && (
                        <div className="mt-1">
                          <PostInterviewStatusBadge status={interview.submission.postInterviewStatus} />
                          {interview.submission.postInterviewNote && (
                            <p className="mt-1 line-clamp-2 max-w-48 text-xs text-muted-foreground" title={interview.submission.postInterviewNote}>
                              {interview.submission.postInterviewNote}
                            </p>
                          )}
                        </div>
                      )}
                      {interview.lastNote && (
                        <p className="mt-1 line-clamp-2 max-w-48 text-xs text-muted-foreground" title={interview.lastNote}>
                          {interview.lastNote}
                        </p>
                      )}
                    </div>
                    {onEdit && <InterviewQuickEdit interview={interview} />}
                  </div>
                </TableCell>
                <TableCell className="hidden max-w-40 truncate lg:table-cell">{referenceOf(interview)}</TableCell>
                <TableCell className="hidden lg:table-cell">
                  <StageBadge stage={interview.submission.stage} />
                </TableCell>
                <TableCell>
                  <RowActions
                    name={`round ${interview.round} for ${candidate.name}`}
                    form={interview.canFillClientForm ? { onClick: () => setFormOf(interview.submission.id) } : undefined}
                    edit={onEdit && { onClick: () => onEdit(interview) }}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <div className="border-t px-4 py-3">
        <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
      </div>
      {formOf && <InterviewClientForm submissionId={formOf} onClose={() => setFormOf(null)} />}
    </div>
  );
}
