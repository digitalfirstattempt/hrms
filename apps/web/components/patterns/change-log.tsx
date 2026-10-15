import type { ReactNode } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";

/** What every change-log row has: its id, an optional note, who changed it and when. */
type Change = { id: string; note?: string | null; createdAt: string; changedBy: { name: string } };

/**
 * The "History" list at the bottom of a detail sheet (interview rounds, joining dates), newest first.
 * Pass the change-log query's `data`, `isPending` and `error`; `children` renders the part that
 * differs per module (what changed). The note and "who · when" lines are the same everywhere.
 */
export function ChangeLog<T extends Change>({
  data,
  isPending,
  error,
  children,
}: {
  data: { items: T[] } | undefined;
  isPending: boolean;
  error: unknown;
  children: (change: T) => ReactNode;
}) {
  return (
    <section aria-label="Change history" className="grid gap-2">
      <h3 className="text-overline uppercase text-muted-foreground">History</h3>
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : isPending || !data ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : (
        <ul className="grid gap-2">
          {data.items.map((change) => (
            <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
              {children(change)}
              {change.note && <span>{change.note}</span>}
              <span className="text-muted-foreground">
                {change.changedBy.name} · {formatDateTime(change.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
