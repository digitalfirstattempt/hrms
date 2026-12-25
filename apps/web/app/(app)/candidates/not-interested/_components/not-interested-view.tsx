"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Lock, RotateCcw, UserX } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { candidateCode, requirementCode } from "@/lib/codes";
import { formatBusinessDate, kolkataDay, todayInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { AddSubmissionSheet } from "../../pipeline/_components/add-submission-sheet";
import type { Candidate } from "../../_components/queries";
import { ViewSwitch } from "../../_components/view-switch";
import { dropReason, otherJobsOpen, reprocessBlocked, reprocessHint, reprocessInline, reprocessLabel, type CandidateDrop } from "./not-interested";
import { useNotInterestedCandidates } from "./queries";

/**
 * Not interested inside Candidates (T-2358, D-22358): candidates whose newest call was Not interested or whose submission
 * was dropped as Not interested, Rejected or Not attended, with the day the API sends as `reprocessFrom`: the same job
 * again for a dropped submission (D-1727), any contact again after a Not interested call (the contact cool-down, D-185,
 * T-2409). Re-process opens Add to requirement; the API refuses the same job before that day, and for a call Re-process
 * stays disabled until then, and is not shown on a row the caller only reads (`canEdit` false, T-2529). Rows follow the caller's scope (API).
 */
export function NotInterestedView() {
  const me = useCurrentUser();
  const item = findNavItem("candidates", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }
  return <NotInterestedBody />;
}

/** The module body, rendered only for roles that may open it, so a refused role never calls the API. */
function NotInterestedBody() {
  const { get, page, setParams } = useListParams();
  const q = get("q");
  const [reprocess, setReprocess] = useState<Candidate | null>(null);
  const today = todayInIndia();

  const { data, isPending, error, isFetching } = useNotInterestedCandidates({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  return (
    <>
      <PageHeader
        title="Not interested"
        description="Candidates who said no, were rejected or did not show up, and when they can be processed again."
        actions={<ViewSwitch current="not-interested" />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search name, phone, email or code" label="Search not interested candidates" />
        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={UserX}
            title={q ? "No matches" : "No not interested candidates"}
            hint={q ? "Nothing matches. Clear the search." : "Candidates who say no on a call, or are dropped as Not interested, Rejected or Not attended, show up here."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Last reason</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Dropped job</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Dropped on</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Can re-process from</TableHead>
                  <TableHead className="text-right text-overline uppercase">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-normal sm:whitespace-nowrap">
                      <Link href={`/candidates/pipeline?candidate=${row.id}`} className="block font-medium hover:underline">
                        {row.name}
                      </Link>
                      <span className="block font-mono text-xs text-muted-foreground">{candidateCode(row.code)}</span>
                      <div className="mt-2 space-y-1 text-xs text-muted-foreground sm:hidden">
                        <span className="block">{dropReason(row.drop)}</span>
                        <JobCell drop={row.drop} />
                        <span className="block">
                          Dropped {droppedOn(row.drop)} · Re-process {reprocessInline(row.drop, today)}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden whitespace-normal sm:table-cell">{dropReason(row.drop)}</TableCell>
                    <TableCell className="hidden whitespace-normal md:table-cell">
                      <JobCell drop={row.drop} />
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap sm:table-cell">{droppedOn(row.drop)}</TableCell>
                    <TableCell className="hidden whitespace-normal sm:table-cell">
                      <span className="block whitespace-nowrap">{reprocessLabel(row.drop, today)}</span>
                      {otherJobsOpen(row.drop, today) && <span className="block text-xs text-muted-foreground">Other jobs: now</span>}
                      {reprocessBlocked(row.drop, today) && <span className="block text-xs text-muted-foreground">No contact until then</span>}
                    </TableCell>
                    <TableCell className="text-right">
                      {/* The title sits on a wrapper: a disabled button shows no tooltip (T-2409). */}
                      {row.canEdit !== false && (
                        <span className="inline-block" title={reprocessHint(row.drop, today) ?? undefined}>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={reprocessBlocked(row.drop, today)}
                            aria-label={reprocessBlocked(row.drop, today) ? `Re-process ${row.name}: ${reprocessHint(row.drop, today)}` : `Re-process ${row.name}`}
                            onClick={() => setReprocess(row)}
                          >
                            <RotateCcw aria-hidden />
                            <span className="hidden sm:inline">Re-process</span>
                          </Button>
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
      </div>
      <AddSubmissionSheet
        open={reprocess !== null}
        candidate={reprocess ? { id: reprocess.id, name: reprocess.name } : undefined}
        onOpenChange={(open) => !open && setReprocess(null)}
        onSaved={() => setReprocess(null)}
      />
    </>
  );
}

/** The India day of the drop, "27 Nov 2026"; "—" with no drop. */
function droppedOn(drop: CandidateDrop | null | undefined): string {
  return drop ? formatBusinessDate(kolkataDay(drop.droppedAt)) : "—";
}

function JobCell({ drop }: { drop: CandidateDrop | null | undefined }) {
  if (!drop?.job) return <span className="block">—</span>;
  return (
    <>
      <span className="block">
        {drop.job.title} (<span className="font-mono">{requirementCode(drop.job.code)}</span>)
      </span>
      <span className="block text-xs text-muted-foreground">{drop.job.clientName}</span>
    </>
  );
}
