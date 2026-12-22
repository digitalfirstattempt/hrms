"use client";

import { ATTENDANCE_EXPORT_ROLES, DEFAULT_PAGE_SIZE, ROLE_LABEL, SHORTFALL_STATUS_LABEL } from "@fa/shared";
import { Download, Users } from "lucide-react";
import { toast } from "sonner";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { AttendanceStatusBadge, StatusBadge } from "@/components/patterns/status-badge";
import { SearchBox } from "@/components/patterns/search-box";
import { DateFilter } from "@/components/patterns/date-filter";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatTime, todayInIndia } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { formatMinutes, lateLabel, shiftLabel, SIGN_OUT_CLOSE_NOTE } from "./format";
import { useExportAttendance, useTeamAttendance, type Shortfall } from "./queries";
import { SHORTFALL_TONE, ShortfallSheet } from "./shortfall-board";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Phone layout (T-2078, same classes as the renewals worklist, T-1123): under `md` each person is a bordered card with
 * the cells stacked and the shortfall last, so a manager reviews it without scrolling sideways. One DOM.
 */
const CARD_TABLE = "max-md:block";
const CARD_HEAD = "max-md:hidden";
const CARD_BODY = "max-md:flex max-md:flex-col max-md:gap-3 max-md:p-3 max-md:[&_tr:last-child]:border";
const CARD_ROW = "max-md:flex max-md:flex-col max-md:gap-1.5 max-md:rounded-lg max-md:border max-md:p-3";
const CARD_CELL = "max-md:block max-md:min-w-0 max-md:max-w-none max-md:p-0";
const CARD_DETAIL = `${CARD_CELL} max-md:text-sm`;

/** Everyone the lead looks after on one day (default today): shift, status, times and late mark. */
export function TeamBoard() {
  const { get, page, setParams } = useListParams();
  const q = get("q");
  const raw = get("date");
  const today = todayInIndia();
  const shown = DATE.test(raw) ? raw : today;
  // Today is left to the API: each person's own business day, so an overnight shift after midnight still shows as in (T-2507).
  const date = shown === today ? undefined : shown;
  const { data, isPending, error, isFetching } = useTeamAttendance({ date, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const [open, setOpen] = useState<Shortfall | null>(null);
  const me = useCurrentUser();
  // Hides the buttons only; the API checks the role and the scope (T-2043).
  const canExport = ATTENDANCE_EXPORT_ROLES.some((r) => r === me.role);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search name" label="Search people" />
        <DateFilter label="Day" ariaLabel="Day" type="date" value={shown} onChange={(value) => setParams({ date: value === today ? null : value, page: null })} />
        {canExport && <ExportButtons day={date} month={shown.slice(0, 7)} />}
      </div>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={Users} title={q ? "Nobody matches your search" : "Nobody to show"} hint={q ? "Try a different name." : "People who report to you show up here."} />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching} className={CARD_TABLE}>
            <TableHeader className={CARD_HEAD}>
              <TableRow>
                <TableHead className="text-overline uppercase">Person</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                <TableHead className="text-overline uppercase">In</TableHead>
                <TableHead className="text-overline uppercase">Out</TableHead>
                <TableHead className="text-overline uppercase">Arrival</TableHead>
                <TableHead className="text-overline uppercase">Shift</TableHead>
                <TableHead className="text-overline uppercase">Shortfall</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className={CARD_BODY}>
              {data.items.map((row) => (
                <TableRow key={row.person.id} className={CARD_ROW}>
                  <TableCell className={CARD_CELL}>
                    <span className="block font-medium">{row.person.name}</span>
                    <span className="block text-xs text-muted-foreground">{ROLE_LABEL[row.person.role]}</span>
                  </TableCell>
                  <TableCell className={CARD_CELL}>
                    <div className="flex flex-wrap items-center gap-1">
                      <AttendanceStatusBadge status={row.status} />
                      {row.leaveHalf && <StatusBadge tone="warning">Half-day leave</StatusBadge>}
                      {row.record && row.record.breakExcessMinutes > 0 && (
                        <StatusBadge tone="warning">{formatMinutes(row.record.breakExcessMinutes)} over break allowance</StatusBadge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className={`tabular whitespace-nowrap ${CARD_DETAIL}`}>
                    <CardLabel>In </CardLabel>
                    {row.record ? formatTime(row.record.checkInAt) : "—"}
                  </TableCell>
                  <TableCell className={`tabular whitespace-nowrap ${CARD_DETAIL}`}>
                    <CardLabel>Out </CardLabel>
                    {row.record?.checkOutAt ? formatTime(row.record.checkOutAt) : "—"}
                    {row.record?.checkOutAt && row.record.checkOutBySignOut && <span className="text-xs text-muted-foreground max-md:ml-1.5 md:block">{SIGN_OUT_CLOSE_NOTE}</span>}
                  </TableCell>
                  <TableCell className={`whitespace-nowrap ${CARD_DETAIL} ${row.record?.lateMinutes ? "text-warning" : ""}`}>
                    <CardLabel>Arrival </CardLabel>
                    {(row.record && lateLabel(row.record.lateMinutes)) ?? "—"}
                  </TableCell>
                  <TableCell className={`tabular whitespace-nowrap text-muted-foreground ${CARD_DETAIL}`}>
                    <CardLabel>Shift </CardLabel>
                    {shiftLabel(row.shiftStart, row.shiftEnd)}
                  </TableCell>
                  <TableCell className={`${CARD_CELL} max-md:mt-1.5`}>
                    {row.shortfall ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge tone={SHORTFALL_TONE[row.shortfall.status]}>{SHORTFALL_STATUS_LABEL[row.shortfall.status]}</StatusBadge>
                        <span className="tabular whitespace-nowrap text-xs text-muted-foreground">{formatMinutes(row.shortfall.shortMinutes)} short</span>
                        <Button variant="outline" size="sm" onClick={() => setOpen(row.shortfall)} aria-label={`Open shortfall of ${row.person.name}`}>
                          {row.shortfall.canDecide ? "Review" : "View"}
                        </Button>
                      </div>
                    ) : (
                      <>
                        <CardLabel>Shortfall </CardLabel>—
                      </>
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
      <ShortfallSheet row={open} onClose={() => setOpen(null)} />
    </div>
  );
}

/** The day's and its month's attendance CSV for the Owner and Manager (T-2043): everyone in their scope, not just this page. */
function ExportButtons({ day, month }: { day: string | undefined; month: string }) {
  const exporting = useExportAttendance();
  const run = (target: { date: string | undefined } | { month: string }) => exporting.mutate(target, { onError: (e) => toast.error(errorMessage(e)) });
  return (
    <div className="flex flex-wrap gap-2 sm:ml-auto">
      <Button variant="outline" disabled={exporting.isPending} onClick={() => run({ date: day })}>
        <Download /> Export day
      </Button>
      <Button variant="outline" disabled={exporting.isPending} onClick={() => run({ month })}>
        <Download /> Export month
      </Button>
    </div>
  );
}

/** The column name in front of a value on a phone card, where the table header is hidden. */
function CardLabel({ children }: { children: string }) {
  return <span className="text-muted-foreground md:hidden">{children}</span>;
}
