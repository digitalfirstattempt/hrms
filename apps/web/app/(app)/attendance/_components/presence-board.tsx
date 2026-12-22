"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL } from "@fa/shared";
import { Users } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { PresenceBadge } from "@/components/patterns/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatTimeOrDate } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { usePresence } from "./queries";

/**
 * Who is online, idle or on a break right now (T-798, F-054) for the people the lead looks after. Re-read every 30 seconds
 * while the tab is visible. The API derives every status from the last signed-in request, today's check-in and an open
 * break; this view prints it and what Idle means (the Owner's threshold).
 */
export function PresenceBoard() {
  const { get, page, setParams } = useListParams();
  const q = get("q");
  const { data, isPending, error, isFetching } = usePresence({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchBox value={q} onSearch={(value) => setParams({ q: value, page: null })} placeholder="Search name" label="Search people" />
        {data && (
          <p className="text-sm text-muted-foreground">
            Idle means no activity for {data.idleMinutes} {data.idleMinutes === 1 ? "minute" : "minutes"} while checked in (a department, group or person may have their own threshold). Updates every 30 seconds.
          </p>
        )}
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
                <TableHead className="text-overline uppercase">Now</TableHead>
                <TableHead className="text-overline uppercase">Last active</TableHead>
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
                    <div className="flex flex-wrap items-center gap-2">
                      <PresenceBadge status={row.status} />
                      {row.breakStartedAt && <span className="tabular text-xs text-muted-foreground">since {formatTimeOrDate(row.breakStartedAt)}</span>}
                    </div>
                  </TableCell>
                  <TableCell className="tabular whitespace-nowrap text-muted-foreground">{row.lastActiveAt ? formatTimeOrDate(row.lastActiveAt) : "—"}</TableCell>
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
