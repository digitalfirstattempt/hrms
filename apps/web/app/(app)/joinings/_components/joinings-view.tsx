"use client";

import {
  DEFAULT_PAGE_SIZE,
  JOINING_STATUS_LABEL,
  JOINING_STATUSES,
  ROLE_LABEL,
  canAccess,
  canReadReplacementCases,
  canScheduleJoining,
  findNavItem,
  isMonth,
} from "@fa/shared";
import { FileCheck, Lock, Pencil, Plus, UserCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { JoiningStatusBadge, StatusBadge } from "@/components/patterns/status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { DateFilter } from "@/components/patterns/date-filter";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { candidateCode } from "@/lib/codes";
import { formatBusinessDate, formatBusinessDay } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { JoiningDocumentsSheet } from "./joining-documents-sheet";
import { JoiningSheet } from "./joining-sheet";
import { ReplacementCasesTable } from "./replacement-cases-table";
import { useJoinings, type Joining } from "./queries";
import { JOINING_VIEWS, joiningView, joiningsFilter, type JoiningView } from "./views";

const VIEW_LABEL: Record<JoiningView, string> = {
  pending: "Due for joining",
  month: "Month",
  today: "Today",
  tomorrow: "Tomorrow",
  dropped: "Dropped after joining",
  replacements: "Replacement cases",
};
/** The status select's value for "every status". */
const ALL_STATUSES = "all";

const VIEW_EMPTY: Record<JoiningView, string> = {
  pending: "No joinings waiting for confirmation.",
  month: "No joinings this month.",
  today: "No joinings today.",
  tomorrow: "No joinings tomorrow.",
  dropped: "No placements dropped after joining.",
  replacements: "No replacement cases.",
};

/**
 * Joinings (T-305, D-037): joining dates of selected candidates by month, or today and tomorrow in India (T-767).
 * Joined stays a manual move in the pipeline.
 */
export function JoiningsView() {
  const me = useCurrentUser();
  const item = findNavItem("joinings", me.role);
  const { searchParams, page, setParams } = useListParams();
  const canSeeReplacements = canReadReplacementCases(me.role);
  const requested = joiningView(searchParams.get("view"));
  // Replacement cases are for the roles that read them; anyone else asking for the tab gets the month view.
  const view = requested === "replacements" && !canSeeReplacements ? "month" : requested;
  const queryMonth = searchParams.get("month") ?? "";
  const filter = joiningsFilter(view, queryMonth);
  // The dropped and pending views are one status already (T-2157).
  const status = view === "dropped" || view === "pending" ? null : (JOINING_STATUSES.find((s) => s === searchParams.get("status")) ?? null);
  const [sheet, setSheet] = useState<{ joining?: Joining } | null>(null);
  const [documents, setDocuments] = useState<Joining | null>(null);
  const allowed = item !== undefined && canAccess(me.role, item);
  const { data, isPending, error, isFetching } = useJoinings(filter, status, page, DEFAULT_PAGE_SIZE, allowed && view !== "replacements");
  // Only the people who schedule joinings (the API's write roles) get the button.
  const canSchedule = canScheduleJoining(me.role);

  const setPage = (p: number) => setParams({ page: p > 1 ? String(p) : null });
  // A cleared month input keeps the month in the URL; only the page resets.
  const goMonth = (nextMonth: string) => setParams({ month: isMonth(nextMonth) ? nextMonth : queryMonth, page: null });
  // The month stays in the URL, so going back to the month view shows the one picked before.
  const goView = (next: JoiningView) => setParams({ view: next === "month" ? null : next, page: null });

  useClampPage(data, setPage);

  if (!item) return null;
  if (!allowed) {
    // A Recruiter reads their own replacement cases on Follow-ups (T-1803); a replacement notice can land here.
    const action = canSeeReplacements ? (
      <Button asChild variant="outline">
        <Link href="/follow-ups?view=replacements">Your replacement cases</Link>
      </Button>
    ) : undefined;
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} action={action} />;
  }

  return (
    <>
      <PageHeader
        title={item.title}
        description={item.purpose}
        actions={
          canSchedule && (
            <Button onClick={() => setSheet({})}>
              <Plus /> Schedule joining
            </Button>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <Tabs value={view} onValueChange={(v) => goView(joiningView(v))} className="max-w-full overflow-x-auto">
            <TabsList>
              {JOINING_VIEWS.filter((v) => v !== "replacements" || canSeeReplacements).map((v) => (
                <TabsTrigger key={v} value={v}>
                  {VIEW_LABEL[v]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {view === "replacements" ? null : "month" in filter ? (
            <DateFilter label="Month" ariaLabel="Month" type="month" value={filter.month} onChange={goMonth} />
          ) : "from" in filter ? (
            <p className="text-sm text-muted-foreground tabular">{formatBusinessDay(filter.from)}</p>
          ) : null}
          {view !== "replacements" && view !== "dropped" && view !== "pending" && (
            <Select value={status ?? ALL_STATUSES} onValueChange={(v) => setParams({ status: v === ALL_STATUSES ? null : v, page: null })}>
              <SelectTrigger className="w-full sm:w-44" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_STATUSES}>All statuses</SelectItem>
                {JOINING_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {JOINING_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        {view === "replacements" ? (
          <ReplacementCasesTable page={page} setPage={setPage} />
        ) : error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={UserCheck} title={VIEW_EMPTY[view]} hint="Give a selected candidate a joining date to see them here." />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Joining date</TableHead>
                  <TableHead className="text-overline uppercase">Candidate</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Documents</TableHead>
                  <TableHead className="hidden text-overline uppercase lg:table-cell">Billing matures</TableHead>
                  {canSchedule && (
                    <TableHead className="w-28">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((joining) => (
                  <TableRow key={joining.id}>
                    <TableCell className="whitespace-nowrap tabular">{formatBusinessDate(joining.joiningDate)}</TableCell>
                    <TableCell className="min-w-48 max-w-80">
                      <p className="font-medium whitespace-normal">{joining.submission.candidate.name}</p>
                      <p className="text-xs whitespace-normal text-muted-foreground">
                        <span className="font-mono">{candidateCode(joining.submission.candidate.code)}</span> · {joining.submission.requirement.title},{" "}
                        {joining.submission.requirement.client.name}
                      </p>
                      <p className="text-xs whitespace-normal text-muted-foreground">
                        {joining.vendor ? `Vendor ${joining.vendor.name}` : "Own sourcing"} · Recruiter {joining.recruiter.name}
                      </p>
                      <div className="mt-1 md:hidden">
                        <DocumentsButton joining={joining} onOpen={setDocuments} />
                      </div>
                    </TableCell>
                    <TableCell>
                      <JoiningStatusBadge status={joining.status} />
                      {joining.droppedAfterJoining && <p className="mt-1 text-xs text-muted-foreground">After joining</p>}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <DocumentsButton joining={joining} onOpen={setDocuments} />
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap lg:table-cell">
                      <span className="tabular">{formatBusinessDate(joining.maturesOn)}</span>
                      <span className="block text-xs text-muted-foreground">{joining.billingDays} billing days</span>
                    </TableCell>
                    {canSchedule && (
                      <TableCell className="text-right">
                        <Button variant="outline" size="sm" aria-label={`Edit joining of ${joining.submission.candidate.name}`} onClick={() => setSheet({ joining })}>
                          <Pencil /> Edit
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </div>
          </div>
        )}
      </div>
      <JoiningDocumentsSheet joining={documents} onOpenChange={(open) => !open && setDocuments(null)} />
      <JoiningSheet key={sheet?.joining?.id ?? "new"} open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)} joining={sheet?.joining} />
    </>
  );
}

/** "N pending" or "Complete" for a joining's kit; opens the documents sheet (T-768, D-121). */
function DocumentsButton({ joining, onOpen }: { joining: Joining; onOpen: (joining: Joining) => void }) {
  const pending = joining.pendingDocuments;
  return (
    <Button variant="ghost" size="sm" aria-label={`Documents for ${joining.submission.candidate.name}: ${pending === 0 ? "complete" : `${pending} pending`}`} onClick={() => onOpen(joining)}>
      <FileCheck />
      <StatusBadge tone={pending === 0 ? "success" : "warning"}>{pending === 0 ? "Complete" : `${pending} pending`}</StatusBadge>
    </Button>
  );
}
