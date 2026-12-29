"use client";

import { Bell, CheckCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { leaveBlocked } from "@/lib/leave-guard";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { NOTIFICATION_KIND_LABEL } from "@fa/shared";
import { formatDateTime, formatRelativeTime } from "@/lib/datetime";
import { notificationHref } from "@/lib/notification-href";
import { useCurrentUser } from "@/lib/session";
import {
  useLatestNotifications,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotificationPreferences,
  useNotificationSound,
  useUnreadCount,
  type AppNotification,
} from "@/lib/notifications";
import { cn } from "@/lib/utils";

/**
 * Topbar bell: unread count badge and the latest in-app notifications (D-019), laid out as the notifications menu
 * (PT-14, T-2387): "Notifications" + "Mark all read", each item its kind as a bold title, one line of the message,
 * the relative time and an unread dot. "Show more" adds the next page inside the menu (T-2387a),
 * and "View all" at the bottom opens the Notifications page.
 */
export function NotificationBell() {
  const router = useRouter();
  const me = useCurrentUser();
  const [open, setOpen] = useState(false);
  const unread = useUnreadCount();
  const latest = useLatestNotifications(open);
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const count = unread.data?.count ?? 0;
  const preferences = useNotificationPreferences();
  // One sound per rise (T-2433): the bell is mounted once in the shell. Silent until the mute preference is known.
  useNotificationSound(unread.data?.count, preferences.data?.soundMuted);

  // A dirty full-page form asks before it is left (T-2395).
  const go = (href: string) => {
    if (!leaveBlocked(href)) router.push(href);
  };
  const onOpen = (notification: AppNotification) => {
    if (!notification.readAt) markRead.mutate(notification.id, { onError: (e) => toast.error(errorMessage(e)) });
    go(notificationHref(notification, me.role));
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={count ? `Notifications, ${count} unread` : "Notifications"}>
          <Bell className="size-4" />
          {count > 0 && (
            <span className="tabular absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground ring-2 ring-card">
              {count > 9 ? "9+" : count}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <div className="flex items-center justify-between gap-2 px-2 py-1">
          <DropdownMenuLabel className="px-0 text-sm font-semibold text-foreground">Notifications</DropdownMenuLabel>
          <Button
            variant="link"
            size="sm"
            className="px-0"
            disabled={count === 0 || markAll.isPending}
            onClick={() => markAll.mutate(undefined, { onError: (e) => toast.error(errorMessage(e)) })}
          >
            <CheckCheck /> Mark all read
          </Button>
        </div>
        <DropdownMenuSeparator />
        {latest.error ? (
          <ErrorNote variant="plain" className="px-2 py-3">
            {errorMessage(latest.error)}
          </ErrorNote>
        ) : latest.isPending ? (
          <div className="grid gap-2 p-2">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : latest.data.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">You have no notifications yet.</p>
        ) : (
          <>
            {latest.data.map((notification) => (
              <DropdownMenuItem
                key={notification.id}
                data-unread={notification.readAt ? undefined : ""}
                className="items-start gap-2 py-2 data-unread:bg-primary-soft/40"
                onSelect={() => onOpen(notification)}
              >
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="text-sm font-semibold">
                    {NOTIFICATION_KIND_LABEL[notification.kind]}
                    {!notification.readAt && <span className="sr-only"> (unread)</span>}
                  </span>
                  <span className="line-clamp-1 text-sm text-muted-foreground" title={notification.message}>
                    {notification.message}
                  </span>
                  <time dateTime={notification.createdAt} title={formatDateTime(notification.createdAt)} className="text-xs text-muted-foreground">
                    {formatRelativeTime(notification.createdAt)}
                  </time>
                </span>
                <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", notification.readAt ? "bg-transparent" : "bg-primary")} />
              </DropdownMenuItem>
            ))}
            {latest.hasNextPage && (
              <DropdownMenuItem
                className="justify-center font-medium text-primary"
                disabled={latest.isFetchingNextPage}
                onSelect={(event) => {
                  event.preventDefault();
                  void latest.fetchNextPage();
                }}
              >
                {latest.isFetchingNextPage ? "Loading…" : "Show more"}
              </DropdownMenuItem>
            )}
          </>
        )}
        {/* Stays in view while the list above scrolls: on a laptop screen ten notices are taller than the menu. */}
        <div data-slot="bell-footer" className="sticky -bottom-1 -mx-1 -mb-1 bg-popover px-1 pb-1">
          <DropdownMenuSeparator />
          <DropdownMenuItem className="justify-center font-medium text-primary" onSelect={() => go("/notifications")}>
            View all
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
