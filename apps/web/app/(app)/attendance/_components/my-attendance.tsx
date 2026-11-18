"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { CalendarClock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDay, formatTime } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { formatMinutes, lateLabel, SIGN_OUT_CLOSE_NOTE } from "./format";
import { MonthCalendar } from "./month-calendar";
import { useAttendanceDays } from "./queries";
import { TodayCard } from "./today-card";

/**
 * Today's check-in card, then the caller's own days as a month calendar (default) or a newest-first list
 * (`?view=list`, T-421).
 */
export function MyAttendance() {
  const me = useCurrentUser();
  const { get, setParams } = useListParams();
  const view = get("view") === "list" ? "list" : "month";

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <TodayCard />
      <Tabs value={view} onValueChange={(v) => setParams({ view: v === "month" ? null : v, month: null, page: null })}>
        <TabsList>
          <TabsTrigger value="month">Month</TabsTrigger>
          <TabsTrigger value="list">List</TabsTrigger>
        </TabsList>
      </Tabs>
      {view === "month" ? <MonthCalendar userId={me.id} /> : <AttendanceHistory userId={me.id} />}
    </div>
  );
}

/** The caller's days, newest first, paginated. */
function AttendanceHistory({ userId }: { userId: string }) {
  const { page, setParams } = useListParams();
  const { data, isPending, error, isFetching } = useAttendanceDays({ userId, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  return (
    <>
      <h2 className="text-overline text-muted-foreground uppercase">History</h2>
      {error ? (
        <LoadError error={error} compact />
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
                  <TableCell className="whitespace-nowrap">{formatBusinessDay(day.day)}</TableCell>
                  <TableCell className="tabular whitespace-nowrap">{formatTime(day.checkInAt)}</TableCell>
                  <TableCell className="tabular whitespace-nowrap">
                    {day.checkOutAt ? formatTime(day.checkOutAt) : <span className="text-muted-foreground">No check-out</span>}
                    {day.checkOutAt && day.checkOutBySignOut && <span className="block text-xs font-normal text-muted-foreground">{SIGN_OUT_CLOSE_NOTE}</span>}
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
    </>
  );
}
