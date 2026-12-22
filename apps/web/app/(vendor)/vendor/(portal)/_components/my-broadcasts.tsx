"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { Megaphone } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { VendorBroadcastKindBadge } from "@/components/patterns/vendor-broadcast-kind-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { pageParam, useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentVendor } from "@/lib/vendor-session";
import { useMarkBroadcastSeen, usePortalBroadcasts } from "./queries";

/**
 * "Notices" (T-890, F-157, D-300, D-301): what the agency told this vendor about its jobs. The vendor marks one seen,
 * which is the read receipt staff see; it cannot change or delete a notice. The page lives in the URL (`bpage`).
 */
export function MyBroadcasts() {
  const { agencyName } = useCurrentVendor();
  const { searchParams, setParams } = useListParams();
  const page = pageParam(searchParams.get("bpage"));
  const { data, isPending, error, isFetching } = usePortalBroadcasts({ page, pageSize: DEFAULT_PAGE_SIZE });
  const markSeen = useMarkBroadcastSeen();
  useClampPage(data, (p) => setParams({ bpage: p > 1 ? String(p) : null }));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Notices {data && data.unread > 0 && <StatusBadge tone="info">{data.unread} new</StatusBadge>}
        </CardTitle>
        <CardDescription>New jobs, changes and closures {agencyName} sent you. Mark a notice as seen once you have read it.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-20" />
        ) : data.items.length === 0 ? (
          <EmptyState compact icon={Megaphone} title="No notices yet" hint={`When ${agencyName} tells you about a job, it shows up here.`} />
        ) : (
          <div className="grid gap-3" aria-busy={isFetching}>
            <ul className="grid gap-2">
              {data.items.map((b) => (
                <li key={b.id}>
                  <article className="grid gap-1 rounded-xl border bg-card px-4 py-3 text-sm" aria-label={`Notice about ${b.jobTitle}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{b.jobTitle}</span>
                      <VendorBroadcastKindBadge kind={b.kind} />
                    </div>
                    {b.message && <p className="whitespace-pre-wrap">{b.message}</p>}
                    <p className="text-xs text-muted-foreground">
                      {formatDateTimeWithYear(b.sentAt)}
                      {!b.requirementId && b.kind !== "JOB_CLOSED" ? " · This job is no longer open to you." : ""}
                    </p>
                    <div className="flex items-center gap-2">
                      {b.seenAt ? (
                        <span className="text-xs text-muted-foreground">Seen {formatDateTimeWithYear(b.seenAt)}</span>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={markSeen.isPending}
                          onClick={() => markSeen.mutate(b.id, { onError: (e) => toast.error(errorMessage(e)) })}
                          aria-label={`Mark notice about ${b.jobTitle} as seen`}
                        >
                          Mark as seen
                        </Button>
                      )}
                    </div>
                  </article>
                </li>
              ))}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ bpage: p > 1 ? String(p) : null })} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
