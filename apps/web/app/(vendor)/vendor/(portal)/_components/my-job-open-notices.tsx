"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { toast } from "sonner";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useMarkJobOpenNoticeSeen, usePortalJobOpenNotices } from "./queries";

/**
 * "Now open to you" (T-1111, D-925): jobs that were held back for a head start and have just become visible. Shows only
 * unseen notices and hides itself when there are none, so a vendor with nothing new sees no empty card.
 */
export function MyJobOpenNotices() {
  const { data } = usePortalJobOpenNotices({ page: 1, pageSize: DEFAULT_PAGE_SIZE });
  const markSeen = useMarkJobOpenNoticeSeen();
  if (!data || data.total === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Jobs now open to you <StatusBadge tone="info">{data.total} new</StatusBadge>
        </CardTitle>
        <CardDescription>These jobs were not visible to you at first and are now in your job list below.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <ul className="grid gap-2">
          {data.items.map((n) => (
            <li key={n.id}>
              <article className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 text-sm" aria-label={`Job now open: ${n.jobTitle}`}>
                <div className="grid min-w-0 gap-0.5">
                  <span className="break-words font-medium">{n.jobTitle}</span>
                  <span className="text-xs text-muted-foreground">Opened {formatDateTimeWithYear(n.openedAt)}</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={markSeen.isPending}
                  onClick={() => markSeen.mutate(n.id, { onError: (e) => toast.error(errorMessage(e)) })}
                  aria-label={`Mark ${n.jobTitle} as seen`}
                >
                  Mark as seen
                </Button>
              </article>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
