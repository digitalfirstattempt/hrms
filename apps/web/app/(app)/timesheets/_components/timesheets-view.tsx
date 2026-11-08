"use client";

import {
  DEFAULT_PAGE_SIZE,
  ROLE_LABEL,
  TIMESHEET_STATUSES,
  TIMESHEET_STATUS_LABEL,
  canAccess,
  canWriteTimesheets,
  findNavItem,
  isMonth,
} from "@fa/shared";
import { ClipboardList, Lock, Plus } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { MonthSwitch } from "@/components/patterns/month-switch";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { clientCode } from "@/lib/codes";
import { currentMonthInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { STATUS_TONE, minutesLabel } from "./format";
import { MissingTimesheets } from "./missing-timesheets";
import { NewTimesheetSheet } from "./new-timesheet-sheet";
import { TimesheetSheet } from "./timesheet-sheet";
import { useTimesheets, type TimesheetRow } from "./queries";

const ALL = "all";

/**
 * Approved attendance and timesheets (T-898, F-165, D-309 to D-311): one month at a time (`?month`), `?status` and `?q`
 * filter it. Staff record a deployed employee's days, verify them, then record the client's approval with evidence; the
 * client never signs in. The API enforces who may read (Owner, Manager's clients, Accounts) and write (Owner, Manager).
 */
export function TimesheetsView() {
  const me = useCurrentUser();
  const item = findNavItem("timesheets", me.role);
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}.`} />;
  }
  return <TimesheetList description={item.purpose} mayWrite={canWriteTimesheets(me.role)} />;
}

/** The body, rendered only for roles that may open it, so a refused role never calls the API. */
function TimesheetList({ description, mayWrite }: { description: string; mayWrite: boolean }) {
  const { searchParams, page, setParams } = useListParams();
  const monthParam = searchParams.get("month") ?? "";
  const month = isMonth(monthParam) ? monthParam : currentMonthInIndia();
  const status = TIMESHEET_STATUSES.find((s) => s === searchParams.get("status"));
  const q = searchParams.get("q") ?? "";
  const missingView = mayWrite && searchParams.get("view") === "missing";
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const { data, isPending, error, isFetching } = useTimesheets({ month, status, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE }, !missingView);
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const filtered = Boolean(q || status);

  return (
    <>
      <PageHeader
        title="Timesheets"
        description={description}
        actions={
          mayWrite && (
            <Button type="button" onClick={() => setAdding(true)}>
              <Plus /> New timesheet
            </Button>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <MonthSwitch month={month} onChange={(next) => setParams({ month: next === currentMonthInIndia() ? null : next, page: null })} />
        {mayWrite && (
          <div className="flex gap-2" role="group" aria-label="Timesheet view">
            <Button type="button" size="sm" variant={missingView ? "outline" : "default"} aria-pressed={!missingView} onClick={() => setParams({ view: null, page: null, q: null })}>
              All timesheets
            </Button>
            <Button type="button" size="sm" variant={missingView ? "default" : "outline"} aria-pressed={missingView} onClick={() => setParams({ view: "missing", page: null, q: null, status: null })}>
              Missing approval
            </Button>
          </div>
        )}
        {missingView ? (
          <MissingTimesheets month={month} q={q} page={page} onSearch={(value) => setParams({ q: value, page: null })} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} onOpen={setOpenId} />
        ) : (
        <>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start">
          <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search employee or site" label="Search timesheets" />
          <Select value={status ?? ALL} onValueChange={(v) => setParams({ status: v === ALL ? null : v, page: null })}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {TIMESHEET_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {TIMESHEET_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-2 rounded-xl border bg-card p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title={filtered ? "No timesheets match these filters" : "No timesheets this month"}
            hint={filtered ? "Try another status or search." : mayWrite ? "Start one for an employee deployed at a client." : "Nothing has been recorded for this month."}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <Table aria-busy={isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Employee</TableHead>
                  <TableHead className="hidden text-overline uppercase md:table-cell">Client and site</TableHead>
                  <TableHead className="hidden text-overline uppercase sm:table-cell">Days</TableHead>
                  <TableHead className="text-overline uppercase">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((row) => (
                  <TimesheetRowView key={row.id} row={row} onOpen={() => setOpenId(row.id)} />
                ))}
              </TableBody>
            </Table>
            <div className="border-t px-4 py-3">
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
            </div>
          </div>
        )}
        </>
        )}
      </div>
      <TimesheetSheet id={openId} mayWrite={mayWrite} onOpenChange={(open) => !open && setOpenId(null)} />
      {mayWrite && <NewTimesheetSheet open={adding} month={month} onOpenChange={setAdding} onCreated={(id) => setOpenId(id)} />}
    </>
  );
}

function TimesheetRowView({ row, onOpen }: { row: TimesheetRow; onOpen: () => void }) {
  const { summary } = row;
  return (
    <TableRow>
      <TableCell className="whitespace-normal">
        <button type="button" onClick={onOpen} className="text-left font-medium hover:underline focus-visible:underline">
          {row.employee.name}
        </button>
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
      <TableCell className="hidden whitespace-normal text-xs text-muted-foreground sm:table-cell">
        {summary.present + summary.halfDays} worked · {summary.absent} absent · {summary.leave} leave
        {summary.missing > 0 && <span className="text-warning"> · {summary.missing} to record</span>}
        <p>{minutesLabel(summary.workedMinutes)}</p>
      </TableCell>
      <TableCell>
        <StatusBadge tone={STATUS_TONE[row.status]}>{TIMESHEET_STATUS_LABEL[row.status]}</StatusBadge>
      </TableCell>
    </TableRow>
  );
}
