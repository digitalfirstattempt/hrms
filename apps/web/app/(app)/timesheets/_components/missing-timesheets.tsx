"use client";

import { DEFAULT_PAGE_SIZE, TIMESHEET_STATUS_LABEL } from "@fa/shared";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { clientCode } from "@/lib/codes";
import { formatMonth } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { STATUS_TONE } from "./format";
import { useCreateTimesheet, useMissingTimesheets, type MissingTimesheetRow } from "./queries";

/**
 * Missing-timesheet worklist (T-982, D-1103): deployed staff with no client-approved timesheet for the month, whether none
 * exists or it is still a draft or verified. Owner and Manager only; the API scopes it to the clients they run.
 */
export function MissingTimesheets({ month, q, page, onSearch, onPage, onOpen }: { month: string; q: string; page: number; onSearch: (q: string) => void; onPage: (page: number) => void; onOpen: (id: string) => void }) {
  const { data, isPending, error, isFetching } = useMissingTimesheets({ month, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, onPage);
  const create = useCreateTimesheet();

  const start = (row: MissingTimesheetRow) =>
    create.mutate(
      { deploymentId: row.deployment.id, month },
      {
        onSuccess: (sheet) => {
          toast.success(`Timesheet for ${row.employee.name}, ${formatMonth(month)} started.`);
          onOpen(sheet.id);
        },
      },
    );

  return (
    <>
      <SearchBox value={q} onSearch={onSearch} placeholder="Search employee or site" label="Search missing timesheets" />
      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={CheckCircle2} title={q ? "No one matches this search" : "Nothing missing"} hint={q ? "Try another name or site." : `Every deployed employee has an approved timesheet for ${formatMonth(month)}.`} />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Employee</TableHead>
                <TableHead className="hidden text-overline uppercase md:table-cell">Client and site</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                <TableHead className="text-right text-overline uppercase">
                  <span className="sr-only">Action</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <TableRow key={row.deployment.id}>
                  <TableCell className="whitespace-normal">
                    <p className="font-medium">{row.employee.name}</p>
                    <p className="text-xs text-muted-foreground md:hidden">
                      {row.client.name} · {row.deployment.site}
                    </p>
                  </TableCell>
                  <TableCell className="hidden whitespace-normal md:table-cell">
                    <p>
                      {row.client.name} <span className="font-mono text-xs text-muted-foreground">{clientCode(row.client.code)}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">{row.deployment.site}</p>
                  </TableCell>
                  <TableCell>{row.state === "NONE" ? <StatusBadge tone="warning">No timesheet</StatusBadge> : <StatusBadge tone={STATUS_TONE[row.state]}>{TIMESHEET_STATUS_LABEL[row.state]}</StatusBadge>}</TableCell>
                  <TableCell className="text-right">
                    {row.timesheetId ? (
                      <Button type="button" variant="outline" size="sm" onClick={() => onOpen(row.timesheetId as string)}>
                        Open
                      </Button>
                    ) : (
                      <Button type="button" size="sm" disabled={create.isPending} onClick={() => start(row)}>
                        Start
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
          </div>
        </div>
      )}
    </>
  );
}
