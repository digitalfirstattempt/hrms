"use client";

import { DEFAULT_PAGE_SIZE, WORKLOAD_LEVEL_LABEL, canManage, type WorkloadLevel } from "@fa/shared";
import { Pencil, Users } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorNote } from "@/components/patterns/error-note";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatCard } from "@/components/patterns/stat-card";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { useListParams } from "@/lib/list-params";
import { useCurrentUser } from "@/lib/session";
import { formatCell } from "./format";
import { JobCapacityDialog } from "./job-capacity-dialog";
import { SavedFilters } from "./saved-filters";
import { useRecruiterWorkload, type RecruiterWorkload } from "./queries";

const LEVEL_TONE: Record<WorkloadLevel, Tone> = { AVAILABLE: "success", FULL: "warning", OVER: "danger" };

/**
 * Recruiter workload (T-844, F-111): who carries how many open jobs and live candidates today, against the capacity the API
 * reports, so a Manager or Team Lead can see who has room before assigning. The search and page live in the URL. The API counts,
 * applies the data scope and names the level; the page prints what it returns. Each person has their own capacity or the agency's
 * (T-2070); the Owner and Managers change one person's with the pencil (the API decides who they may change).
 */
export function RecruiterWorkloadTab() {
  const me = useCurrentUser();
  const mayEdit = canManage(me.role);
  const [editing, setEditing] = useState<RecruiterWorkload["items"][number] | null>(null);
  const { searchParams, page, setParams } = useListParams();
  const q = searchParams.get("q") ?? "";
  const { data, error, isPending, isFetching } = useRecruiterWorkload({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Recruiters" value={data && formatCell("COUNT", data.total)} error={!!error} />
        <StatCard label="Over capacity" value={data && formatCell("COUNT", data.overCapacity)} error={!!error} />
        <StatCard label="Job assignments" value={data && formatCell("COUNT", data.openJobs)} error={!!error} />
        {data?.unassignedJobs != null && <StatCard label="Open jobs with nobody" value={formatCell("COUNT", data.unassignedJobs)} />}
      </div>
      <SavedFilters target={{ tab: "WORKLOAD" }} current={{ q }} onApply={(f) => setParams({ q: f.q, page: null })} />
      <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search recruiters by name" label="Search recruiters" />
      {error ? (
        <ErrorNote>{errorMessage(error)}</ErrorNote>
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={Users} title="No recruiters" hint={q ? "No recruiter matches this search." : "There are no recruiters in your data yet."} />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Recruiter</TableHead>
                <TableHead className="text-overline uppercase">Team lead</TableHead>
                <TableHead className="text-right text-overline uppercase">Open jobs</TableHead>
                <TableHead className="text-right text-overline uppercase">Active candidates</TableHead>
                <TableHead className="text-right text-overline uppercase">Load</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-medium whitespace-nowrap">{row.name}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{row.teamLead ?? "No team lead"}</TableCell>
                  <TableCell className="tabular text-right whitespace-nowrap">
                    {formatCell("COUNT", row.openJobs)} of {formatCell("COUNT", row.capacity)}
                    {mayEdit && (
                      <Button type="button" variant="ghost" size="icon-sm" className="ml-1" aria-label={`Set the capacity of ${row.name}`} onClick={() => setEditing(row)}>
                        <Pencil />
                      </Button>
                    )}
                  </TableCell>
                  <TableCell className="tabular text-right">{formatCell("COUNT", row.activeCandidates)}</TableCell>
                  <TableCell className="tabular text-right">{formatCell("PERCENT", row.loadPercent)}</TableCell>
                  <TableCell>
                    <StatusBadge tone={LEVEL_TONE[row.level]}>{WORKLOAD_LEVEL_LABEL[row.level]}</StatusBadge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {data && data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p === 1 ? null : String(p) })} />}
      <p className="text-xs text-muted-foreground">
        Open jobs are the open jobs a recruiter is assigned to, out of the number they are meant to work at once: their own capacity, or the agency&apos;s{" "}
        {data?.capacity ?? ""} when they have none. Active candidates are their live candidates not yet joined or dropped. You see only the jobs and candidates in your data.
      </p>
      {data && <JobCapacityDialog person={editing} agencyCapacity={data.capacity} onClose={() => setEditing(null)} />}
    </div>
  );
}
