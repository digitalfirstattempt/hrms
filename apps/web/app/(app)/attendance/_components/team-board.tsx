"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL } from "@fa/shared";
import { Search, Users } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { AttendanceStatusBadge, StatusBadge } from "@/components/patterns/status-badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatTime, todayInIndia } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { lateLabel, shiftLabel } from "./format";
import { useTeamAttendance } from "./queries";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Everyone the lead looks after on one day (default today): shift, status, times and late mark. */
export function TeamBoard() {
  const { get, page, setParams } = useListParams();
  const q = get("q");
  const raw = get("date");
  const date = DATE.test(raw) ? raw : todayInIndia();
  const { data, isPending, error, isFetching } = useTeamAttendance({ date, q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setParams({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim(), page: null });
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <form role="search" onSubmit={onSearch} className="relative sm:max-w-xs sm:flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input key={q} name="q" defaultValue={q} placeholder="Search name" aria-label="Search people" className="pl-8" />
        </form>
        <Input
          type="date"
          value={date}
          onChange={(event) => setParams({ date: event.target.value === todayInIndia() ? null : event.target.value, page: null })}
          aria-label="Day"
          className="w-full sm:w-44"
        />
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
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Person</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                <TableHead className="text-overline uppercase">In</TableHead>
                <TableHead className="text-overline uppercase">Out</TableHead>
                <TableHead className="text-overline uppercase">Arrival</TableHead>
                <TableHead className="text-overline uppercase">Shift</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <TableRow key={row.person.id}>
                  <TableCell>
                    <span className="block font-medium">{row.person.name}</span>
                    <span className="block text-xs text-muted-foreground">{ROLE_LABEL[row.person.role]}</span>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      <AttendanceStatusBadge status={row.status} />
                      {row.leaveHalf && <StatusBadge tone="warning">Half-day leave</StatusBadge>}
                    </div>
                  </TableCell>
                  <TableCell className="tabular whitespace-nowrap">{row.record ? formatTime(row.record.checkInAt) : "—"}</TableCell>
                  <TableCell className="tabular whitespace-nowrap">{row.record?.checkOutAt ? formatTime(row.record.checkOutAt) : "—"}</TableCell>
                  <TableCell className={row.record?.lateMinutes ? "whitespace-nowrap text-warning" : "whitespace-nowrap"}>
                    {(row.record && lateLabel(row.record.lateMinutes)) ?? "—"}
                  </TableCell>
                  <TableCell className="tabular whitespace-nowrap text-muted-foreground">{shiftLabel(row.shiftStart, row.shiftEnd)}</TableCell>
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
