"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { CalendarClock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Pager } from "@/components/patterns/pager";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatTime } from "@/lib/dates";
import { formatBusinessDate } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { useListParams } from "./use-list-params";
import { formatMinutes, lateLabel } from "./format";
import { useAttendanceDays } from "./queries";
import { TodayCard } from "./today-card";

/** Today's check-in card over the caller's own days, newest first. */
export function MyAttendance() {
  const me = useCurrentUser();
  const { page, setParams } = useListParams();
  const { data, isPending, error, isFetching } = useAttendanceDays({ userId: me.id, page, pageSize: DEFAULT_PAGE_SIZE });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <TodayCard />
      <h2 className="text-overline text-muted-foreground uppercase">History</h2>
      {error ? (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {errorMessage(error)}
        </p>
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={CalendarClock} title="No check-ins yet" hint="Your days show up here once you check in." />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Day</TableHead>
                <TableHead className="text-overline uppercase">In</TableHead>
                <TableHead className="text-overline uppercase">Out</TableHead>
                <TableHead className="text-overline text-right uppercase">Worked</TableHead>
                <TableHead className="text-overline uppercase">Arrival</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((day) => (
                <TableRow key={day.id}>
                  <TableCell className="whitespace-nowrap">{formatBusinessDate(day.day)}</TableCell>
                  <TableCell className="tabular whitespace-nowrap">{formatTime(day.checkInAt)}</TableCell>
                  <TableCell className="tabular whitespace-nowrap">
                    {day.checkOutAt ? formatTime(day.checkOutAt) : <span className="text-muted-foreground">No check-out</span>}
                  </TableCell>
                  <TableCell className="tabular text-right whitespace-nowrap">
                    {day.workedMinutes === null ? "—" : formatMinutes(day.workedMinutes)}
                  </TableCell>
                  <TableCell className={day.lateMinutes ? "whitespace-nowrap text-warning" : "whitespace-nowrap"}>
                    {lateLabel(day.lateMinutes) ?? "—"}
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
  );
}
