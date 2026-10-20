"use client";

import { DEFAULT_PAGE_SIZE, LEAVE_STATUS_LABEL, ROLE_LABEL } from "@fa/shared";
import { CalendarOff } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatBusinessDay } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { LEAVE_TONE, leaveCode } from "./format";
import { LeaveDetailSheet } from "./leave-detail-sheet";
import { useLeaves, type Leave } from "./queries";

/** The caller's leave, and for leads the pending leave they may approve. A row opens the detail sheet. */
export function LeaveList({ lead }: { lead: boolean }) {
  const me = useCurrentUser();
  const { get, page, setParams } = useListParams();
  const view = lead && get("view") === "decide" ? "decide" : "mine";
  const [open, setOpen] = useState<Leave | null>(null);
  const params =
    view === "decide" ? { toDecide: true, page, pageSize: DEFAULT_PAGE_SIZE } : { userId: me.id, page, pageSize: DEFAULT_PAGE_SIZE };
  const { data, isPending, error, isFetching } = useLeaves(params);
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {lead && (
        <Tabs value={view} onValueChange={(v) => setParams({ view: v === "mine" ? null : v, page: null })}>
          <TabsList>
            <TabsTrigger value="mine">My leave</TabsTrigger>
            <TabsTrigger value="decide">To approve</TabsTrigger>
          </TabsList>
        </Tabs>
      )}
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
          icon={CalendarOff}
          title={view === "decide" ? "Nothing to approve" : "No leave yet"}
          hint={view === "decide" ? "Leave asked for by people who report to you shows up here." : "Use “Ask for leave” to request days off."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                {view === "decide" && <TableHead className="text-overline uppercase">Person</TableHead>}
                <TableHead className="text-overline uppercase">Dates</TableHead>
                <TableHead className="text-overline uppercase">Type</TableHead>
                <TableHead className="text-overline text-right uppercase">Days</TableHead>
                <TableHead className="text-overline uppercase">Reason</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                <TableHead className="text-overline text-right uppercase">
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((leave) => (
                <TableRow key={leave.id}>
                  {view === "decide" && (
                    <TableCell>
                      <span className="block font-medium">{leave.person.name}</span>
                      <span className="block text-xs text-muted-foreground">{ROLE_LABEL[leave.person.role]}</span>
                    </TableCell>
                  )}
                  <TableCell className="whitespace-nowrap">
                    <span className="block">
                      {formatBusinessDay(leave.startDate)}
                      {leave.endDate !== leave.startDate && ` – ${formatBusinessDay(leave.endDate)}`}
                    </span>
                    <span className="block font-mono text-xs text-muted-foreground">{leaveCode(leave.code)}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {leave.leaveType.name}
                    {!leave.leaveType.paid && <span className="block text-xs text-muted-foreground">Unpaid</span>}
                  </TableCell>
                  <TableCell className="tabular text-right">
                    {leave.days}
                    {(leave.startHalf || leave.endHalf) && <span className="block text-xs text-muted-foreground">Half day</span>}
                  </TableCell>
                  <TableCell className="max-w-xs truncate">{leave.reason}</TableCell>
                  <TableCell>
                    <StatusBadge tone={LEAVE_TONE[leave.status]}>{LEAVE_STATUS_LABEL[leave.status]}</StatusBadge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="outline" size="sm" onClick={() => setOpen(leave)} aria-label={`Open leave ${leaveCode(leave.code)}`}>
                      {leave.canDecide ? "Review" : "View"}
                    </Button>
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
      <LeaveDetailSheet leave={open} onOpenChange={(o) => !o && setOpen(null)} />
    </div>
  );
}
