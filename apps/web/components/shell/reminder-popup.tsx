"use client";

import { BellRing } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDateTime } from "@/lib/datetime";
import { pickVisible, readSnoozed, snooze } from "@/lib/reminder-toasts";

/** One unread reminder as the popup shows it: the kind's label, the API's sentence and when it was written. */
export type ReminderItem = { id: string; label: string; message: string; createdAt: string };

/** How often the popup looks again for a notice whose "Later" hour ran out. */
const RECHECK_MS = 60_000;

/**
 * The big reminder popup (T-2343, D-22343), shared by the staff shell and the vendor portal: the oldest unread reminder
 * not put off, how many more wait, and Open, Mark as read or Later (one hour, this tab). Esc and the close button are
 * Later. The caller loads the notices and does the writes; the popup decides nothing about who is told.
 */
export function ReminderPopup<T extends ReminderItem>({
  items,
  onOpen,
  onRead,
  busy,
}: {
  items: readonly T[];
  onOpen: (item: T) => void;
  onRead: (item: T) => void;
  busy: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  // Ids handled here: hidden at once, before the refetch drops them.
  const [handled, setHandled] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), RECHECK_MS);
    return () => window.clearInterval(timer);
  }, []);

  // Rendered only under the session gates (client side), so storage is there; the guard keeps a server render safe.
  const [snoozed, setSnoozed] = useState(() => (typeof window === "undefined" ? {} : readSnoozed(sessionStorage)));
  const visible = pickVisible(
    items.filter((item) => !handled.has(item.id)),
    snoozed,
    now,
  );
  const current = visible[0];
  const more = visible.length - 1;

  const done = (item: T) => setHandled((prev) => new Set(prev).add(item.id));
  // `now` is at most a minute old, so "Later" lasts the hour less that minute at worst.
  const later = (item: T) => {
    snooze(sessionStorage, item.id, now);
    setSnoozed(readSnoozed(sessionStorage));
  };

  return (
    <Dialog
      open={Boolean(current)}
      onOpenChange={(open) => {
        if (!open && current) later(current);
      }}
    >
      {current && (
        <DialogContent className="gap-5 p-6 sm:max-w-lg">
          <DialogHeader className="gap-3">
            <div className="flex items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary" aria-hidden>
                <BellRing className="size-5" />
              </span>
              <div className="grid gap-1">
                <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Reminder</p>
                <DialogTitle className="text-xl leading-tight font-semibold">{current.label}</DialogTitle>
              </div>
            </div>
            <DialogDescription className="text-base leading-relaxed text-foreground">{current.message}</DialogDescription>
            <p className="text-sm text-muted-foreground">
              {formatDateTime(current.createdAt)}
              {more > 0 && <span> · {more === 1 ? "1 more reminder waiting" : `${more} more reminders waiting`}</span>}
            </p>
          </DialogHeader>
          <DialogFooter className="-mx-6 -mb-6 p-4 sm:px-6">
            <Button variant="ghost" size="lg" disabled={busy} onClick={() => later(current)}>
              Later
            </Button>
            <Button
              variant="outline"
              size="lg"
              disabled={busy}
              onClick={() => {
                done(current);
                onRead(current);
              }}
            >
              Mark as read
            </Button>
            <Button
              size="lg"
              disabled={busy}
              onClick={() => {
                done(current);
                onOpen(current);
              }}
            >
              Open
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
