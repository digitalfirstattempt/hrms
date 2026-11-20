"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { toast } from "sonner";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useMarkNotificationRead, usePortalNotifications } from "./queries";

/**
 * "Updates for you" (T-2153, D-22153): the vendor's unread notices about its registration review (correction asked,
 * approved, rejected) and replacement reminders. Shows only unread notices and hides itself when there are none.
 */
export function MyNotifications() {
  const { data } = usePortalNotifications({ page: 1, pageSize: DEFAULT_PAGE_SIZE });
  const markRead = useMarkNotificationRead();
  if (!data || data.total === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Updates for you <StatusBadge tone="info">{data.total} new</StatusBadge>
        </CardTitle>
        <CardDescription>Mark an update as read once you have seen it.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <ul className="grid gap-2">
          {data.items.map((n) => (
            <li key={n.id}>
              <article className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 text-sm" aria-label={n.label}>
                <div className="grid min-w-0 gap-0.5">
                  <span className="font-medium">{n.label}</span>
                  <span className="break-words">{n.message}</span>
                  <span className="text-xs text-muted-foreground">{formatDateTimeWithYear(n.createdAt)}</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={markRead.isPending}
                  onClick={() => markRead.mutate(n.id, { onError: (e) => toast.error(errorMessage(e)) })}
                  aria-label={`Mark ${n.label} as read`}
                >
                  Mark as read
                </Button>
              </article>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
