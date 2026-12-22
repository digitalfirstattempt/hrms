"use client";

import { BellRing, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/datetime";
import { pickVisible, readSnoozed, snoozeAll } from "@/lib/reminder-toasts";

/** One unread reminder as the popup shows it: the kind's label, the API's sentence and when it was written. */
export type ReminderItem = { id: string; label: string; message: string; createdAt: string };

/** How often the popup looks again for a notice whose "Later" hour ran out. */
const RECHECK_MS = 60_000;

/**
 * The reminder card (T-2343, D-22343; T-2411, D-22400a), shared by the staff shell and the vendor portal: the oldest
 * unread reminder not put off, how many more wait, and Open, Mark as read, Mark all as read and Later. It sits in a
 * corner and never blocks the page (no overlay, no focus trap), so a pile of reminders cannot lock anyone out. Later,
 * Esc and the close button put every reminder shown off for one hour in this tab, not just the top one. The caller
 * loads the notices and does the writes; the card decides nothing about who is told.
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
  const titleId = useId();
  const card = useRef<HTMLElement>(null);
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

  const done = (list: readonly T[]) =>
    setHandled((prev) => {
      const next = new Set(prev);
      for (const item of list) next.add(item.id);
      return next;
    });
  // `now` is at most a minute old, so "Later" lasts the hour less that minute at worst.
  const later = () => {
    snoozeAll(
      sessionStorage,
      visible.map((item) => item.id),
      now,
    );
    setSnoozed(readSnoozed(sessionStorage));
  };

  const shown = Boolean(current);
  useEffect(() => {
    if (!shown) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Esc inside a dialog or sheet of the page closes that one, not the reminders.
      const target = event.target instanceof Element ? event.target : null;
      const inOther = target?.closest('[role="dialog"], [role="alertdialog"]');
      if (inOther && !card.current?.contains(inOther)) return;
      later();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  if (!current) return null;
  return (
    <section
      ref={card}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      // `bottom-20` keeps it above the action bar at the foot of a form, so it never covers Save or Continue (T-2507).
      className="fixed inset-x-3 bottom-20 z-40 grid gap-4 rounded-xl border bg-card p-4 text-card-foreground shadow-lg sm:inset-x-auto sm:right-4 sm:w-[26rem]"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary" aria-hidden>
          <BellRing className="size-4" />
        </span>
        <div className="grid min-w-0 flex-1 gap-1">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Reminder</p>
          <h2 id={titleId} className="text-base leading-tight font-semibold">
            {current.label}
          </h2>
          <p className="text-sm leading-relaxed">{current.message}</p>
          <p className="text-xs text-muted-foreground">
            {formatDateTime(current.createdAt)}
            {more > 0 && <span> · {more === 1 ? "1 more reminder waiting" : `${more} more reminders waiting`}</span>}
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close reminders for an hour" onClick={later}>
          <X />
        </Button>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="sm" disabled={busy} onClick={later}>
          Later
        </Button>
        {more > 0 && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              done(visible);
              for (const item of visible) onRead(item);
            }}
          >
            Mark all as read
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            done([current]);
            onRead(current);
          }}
        >
          Mark as read
        </Button>
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            done([current]);
            onOpen(current);
          }}
        >
          Open
        </Button>
      </div>
    </section>
  );
}
