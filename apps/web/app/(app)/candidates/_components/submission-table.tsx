"use client";

import type { Page } from "@fa/shared";
import Link from "next/link";
import { Pager } from "@/components/patterns/pager";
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
export function SubmissionTable({ data, isFetching, onPage }: { data: Page<SubmissionRow>; isFetching: boolean; onPage: (page: number) => void }) {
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
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.items.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="whitespace-normal sm:whitespace-nowrap">
                <Link href={`/candidates/pipeline?candidate=${row.candidate.id}`} className="block font-medium hover:underline">
                  {row.candidate.name}
                </Link>
                <span className="block font-mono text-xs text-muted-foreground">{candidateCode(row.candidate.code)}</span>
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
