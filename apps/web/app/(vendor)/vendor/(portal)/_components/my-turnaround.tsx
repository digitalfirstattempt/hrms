"use client";

import { DEFAULT_PAGE_SIZE, SLA_CLOCKS, SLA_CLOCK_LABEL, SLA_CLOCK_WAITING_FOR, VENDOR_SLA_STATE_LABEL, type SlaClock } from "@fa/shared";
import { Timer } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { dayOnlyInterview, formatDateTimeWithYear } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCurrentVendor } from "@/lib/vendor-session";
import { usePortalSla } from "./queries";

/** `5h` under two days, `3d` from then on. */
function elapsed(hours: number): string {
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/**
 * "Turnaround" (T-1906, F-156, D-1931): how long each of this vendor's candidates has waited for interview feedback, a shortlist
 * decision or a joining, against the agency's target. Read only. It shows no staff, client or job, and no figure over the vendor's own.
 */
export function MyTurnaround() {
  const { agencyName } = useCurrentVendor();
  const [clock, setClock] = useState<SlaClock>("SHORTLIST");
  const [page, setPage] = useState(1);
  const { data, isPending, error, isFetching } = usePortalSla({ clock, page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, setPage);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Turnaround</CardTitle>
        <CardDescription>How long your candidates have been waiting, against the target {agencyName} works to.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Choose a turnaround clock">
          {SLA_CLOCKS.map((c) => {
            const count = data?.counts.find((x) => x.clock === c);
            return (
              <Button
                key={c}
                type="button"
                size="sm"
                variant={clock === c ? "default" : "outline"}
                aria-pressed={clock === c}
                onClick={() => {
                  setClock(c);
                  setPage(1);
                }}
              >
                {SLA_CLOCK_LABEL[c]}
                {count ? ` · ${count.running}` : ""}
              </Button>
            );
          })}
        </div>
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-20" />
        ) : data.items.length === 0 ? (
          <EmptyState compact icon={Timer} title="Nothing is waiting" hint={`No candidate of yours is waiting for ${SLA_CLOCK_WAITING_FOR[clock]}.`} />
        ) : (
          <div className="grid gap-3" aria-busy={isFetching}>
            <p className="text-xs text-muted-foreground">
              Target for {SLA_CLOCK_LABEL[clock].toLowerCase()}: {data.counts.find((c) => c.clock === clock)?.targetHours} hours.
            </p>
            <ul className="grid gap-2">
              {data.items.map((row) => (
                <li key={`${row.candidate.id}-${row.startedAt}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 text-sm">
                  <div>
                    <span className="font-medium">{row.candidate.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {dayOnlyInterview(row) ? `Interview on ${dayOnlyInterview(row)}` : `Waiting since ${formatDateTimeWithYear(row.startedAt)}`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="tabular text-muted-foreground">{elapsed(row.elapsedHours)}</span>
                    <StatusBadge tone={row.state === "BREACHED" ? "warning" : "success"}>{VENDOR_SLA_STATE_LABEL[row.state]}</StatusBadge>
                  </div>
                </li>
              ))}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
