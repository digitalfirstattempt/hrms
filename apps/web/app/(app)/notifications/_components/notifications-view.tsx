"use client";

import { DEFAULT_PAGE_SIZE, NOTIFICATION_KIND_LABEL } from "@fa/shared";
import { Bell, CheckCheck } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { StatusTabs } from "@/components/patterns/status-tabs";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime, formatRelativeTime } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { notificationHref } from "@/lib/notification-href";
import { useMarkAllNotificationsRead, useMarkNotificationRead, useNotifications, useUnreadCount } from "@/lib/notifications";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

/** What `?status=` asks the API for; "All" (no key, or an unknown value) sends no filter. */
const UNREAD_FILTER: Record<string, boolean | undefined> = { UNREAD: true, READ: false };

const EMPTY: Record<string, { title: string; hint: string } | undefined> = {
  UNREAD: { title: "Nothing unread", hint: "You have read every notification." },
  READ: { title: "No read notifications yet", hint: "A notification moves here once you open it or mark it as read." },
};

/**
 * Every notification of the signed-in person (T-2387a, D-22387a), newest first, with a read / unread filter in the URL.
 * Opened from the bell; every role has it. Marking one read refreshes the bell's count (one query key, `lib/notifications.ts`).
 */
export function NotificationsView() {
  const me = useCurrentUser();
  const { get, page, setParams } = useListParams();
  const unread = UNREAD_FILTER[get("status")];
  const { data, isPending, error, isFetching, refetch } = useNotifications({ page, pageSize: DEFAULT_PAGE_SIZE, unread });
  const unreadCount = useUnreadCount().data?.count;
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const onPage = (value: number) => setParams({ page: value > 1 ? String(value) : null });
  const onError = (e: unknown) => toast.error(errorMessage(e));

  useClampPage(data, onPage);

  const empty = EMPTY[get("status")] ?? { title: "No notifications yet", hint: "News about your work shows up here." };

  return (
    <>
      <PageHeader
        breadcrumb={[{ title: "Notifications" }]}
        title="Notifications"
        description="Everything the bell has told you, newest first."
        actions={
          <Button variant="outline" disabled={!unreadCount || markAll.isPending} onClick={() => markAll.mutate(undefined, { onError })}>
            <CheckCheck /> Mark all read
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <StatusTabs
          label="Notification status"
          tabs={[
            { value: "UNREAD", label: "Unread", count: unreadCount },
            { value: "READ", label: "Read" },
          ]}
        />
        {error ? (
          <LoadError error={error} onRetry={refetch} />
        ) : isPending ? (
          <div className="grid gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-20 rounded-xl" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={Bell} title={empty.title} hint={empty.hint} />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-busy={isFetching}>
            <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
              {data.items.map((n) => {
                const label = NOTIFICATION_KIND_LABEL[n.kind];
                return (
                  <li
                    key={n.id}
                    data-unread={n.readAt ? undefined : ""}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm data-unread:bg-primary-soft/40"
                  >
                    <Link
                      href={notificationHref(n, me.role)}
                      onClick={() => !n.readAt && markRead.mutate(n.id, { onError })}
                      className="flex min-w-0 flex-1 basis-60 items-start gap-2 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} />
                      <span className="grid min-w-0 gap-0.5">
                        <span className="font-semibold">
                          {label}
                          {!n.readAt && <span className="sr-only"> (unread)</span>}
                        </span>
                        <span className="break-words">{n.message}</span>
                        <time dateTime={n.createdAt} title={formatDateTime(n.createdAt)} className="text-xs text-muted-foreground">
                          {formatRelativeTime(n.createdAt)}
                        </time>
                      </span>
                    </Link>
                    {!n.readAt && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="shrink-0"
                        disabled={markRead.isPending && markRead.variables === n.id}
                        onClick={() => markRead.mutate(n.id, { onError })}
                        aria-label={`Mark ${label} as read`}
                      >
                        Mark as read
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
          </div>
        )}
      </div>
    </>
  );
}
