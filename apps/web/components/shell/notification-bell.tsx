"use client";

import { Bell, CheckCheck } from "lucide-react";
import { useRouter } from "next/navigation";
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
import { formatDateTime } from "@/lib/datetime";
import { notificationHref } from "@/lib/notification-href";
import { useCurrentUser } from "@/lib/session";
import {
  useLatestNotifications,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotificationToasts,
  useUnreadCount,
  type AppNotification,
} from "@/lib/notifications";
import { cn } from "@/lib/utils";

/** Topbar bell: unread count badge and the latest in-app notifications (D-019). */
export function NotificationBell() {
  const router = useRouter();
  const me = useCurrentUser();
  const [open, setOpen] = useState(false);
  const unread = useUnreadCount();
  const latest = useLatestNotifications(open);
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();
  const count = unread.data?.count ?? 0;
  useNotificationToasts(count, "INTERVIEW_REMINDER");
  useNotificationToasts(count, "JOINING_HANDOFF");

  const onOpen = (notification: AppNotification) => {
    if (!notification.readAt) markRead.mutate(notification.id, { onError: (e) => toast.error(errorMessage(e)) });
    router.push(notificationHref(notification, me.role));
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
          <DropdownMenuLabel className="px-0">Notifications</DropdownMenuLabel>
          <Button variant="ghost" size="sm" disabled={count === 0 || markAll.isPending} onClick={() => markAll.mutate(undefined, { onError: (e) => toast.error(errorMessage(e)) })}>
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
        ) : latest.data.items.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">You have no notifications yet.</p>
        ) : (
          latest.data.items.map((notification) => (
            <DropdownMenuItem key={notification.id} className="items-start gap-2 py-2" onSelect={() => onOpen(notification)}>
              <span
                aria-hidden
                className={cn("mt-1.5 size-2 shrink-0 rounded-full", notification.readAt ? "bg-transparent" : "bg-primary")}
              />
              <span className="grid min-w-0 gap-0.5">
                <span className={cn("text-sm whitespace-normal", !notification.readAt && "font-medium")}>
                  {notification.message}
                  {!notification.readAt && <span className="sr-only"> (unread)</span>}
                </span>
                <span className="text-xs text-muted-foreground">{formatDateTime(notification.createdAt)}</span>
              </span>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
