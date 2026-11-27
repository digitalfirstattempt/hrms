"use client";

import type { Page } from "@fa/shared";
import { EntityCell } from "@/components/patterns/entity-cell";
import { Pager } from "@/components/patterns/pager";
import { RowActions } from "@/components/patterns/row-actions";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { components } from "@/lib/api/schema";
import { candidateCode, requirementCode } from "@/lib/codes";
import { useStageName } from "@/lib/pipeline-config";
import { stageAndStatus, submittedOn, vendorLabel } from "./submission-format";

export type SubmissionRow = components["schemas"]["SubmissionResponse"];

/**
 * One page of submissions as a table: candidate, vendor ("—" for staff-sourced), requirement and client, the day it came
 * in and its stage. Shared by the Partner applications (T-2359) and Selected (T-2360) tabs of Candidates; on a phone the
 * other columns fold under the candidate.
 */
export function SubmissionTable({
  data,
  isFetching,
  onPage,
  rowActions,
}: {
  data: Page<SubmissionRow>;
  isFetching: boolean;
  onPage: (page: number) => void;
  /** Adds the PT-6 row actions column (a View button per row); Selected uses it (T-2384). */
  rowActions?: boolean;
}) {
  const stageName = useStageName();
  return (
    <div className="rounded-xl border bg-card">
      <Table aria-busy={isFetching}>
        <TableHeader>
          <TableRow>
            <TableHead className="text-overline uppercase">Candidate</TableHead>
            <TableHead className="hidden text-overline uppercase sm:table-cell">Vendor</TableHead>
            <TableHead className="hidden text-overline uppercase md:table-cell">Requirement</TableHead>
            <TableHead className="hidden text-overline uppercase sm:table-cell">Submitted</TableHead>
            <TableHead className="hidden text-overline uppercase sm:table-cell">Stage</TableHead>
            {rowActions && <TableHead className="text-right text-overline uppercase">Actions</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.items.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="whitespace-normal sm:whitespace-nowrap">
                <EntityCell
                  name={row.candidate.name}
                  href={candidateHref(row)}
                  secondary={<span className="font-mono">{candidateCode(row.candidate.code)}</span>}
                />
                <div className="mt-2 space-y-1 text-xs text-muted-foreground sm:hidden">
                  <span className="block">{vendorLabel(row.candidate.vendor)}</span>
                  <RequirementCell row={row} />
                  <span className="block">
                    {submittedOn(row.createdAt)} · {stageAndStatus(stageName(row.stage), row.status)}
                  </span>
                </div>
              </TableCell>
              <TableCell className="hidden whitespace-normal sm:table-cell">{vendorLabel(row.candidate.vendor)}</TableCell>
              <TableCell className="hidden whitespace-normal md:table-cell">
                <RequirementCell row={row} />
              </TableCell>
              <TableCell className="hidden whitespace-nowrap sm:table-cell">{submittedOn(row.createdAt)}</TableCell>
              <TableCell className="hidden whitespace-nowrap sm:table-cell">{stageAndStatus(stageName(row.stage), row.status)}</TableCell>
              {rowActions && (
                <TableCell className="text-right">
                  <RowActions name={row.candidate.name} view={{ href: candidateHref(row) }} />
                </TableCell>
              )}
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

/** The candidate's card on the pipeline board, where a submission is worked. */
function candidateHref(row: SubmissionRow): string {
  return `/candidates/pipeline?candidate=${row.candidate.id}`;
}

function RequirementCell({ row }: { row: SubmissionRow }) {
  const { requirement } = row;
  return (
    <>
      <span className="block">
        {requirement.title} (<span className="font-mono">{requirementCode(requirement.code)}</span>)
      </span>
      <span className="block text-xs text-muted-foreground">{requirement.client.name}</span>
    </>
  );
}
