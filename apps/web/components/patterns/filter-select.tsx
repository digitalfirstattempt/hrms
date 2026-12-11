"use client";

import { useState } from "react";
import { useLoadWhenVisible } from "@/components/patterns/option-picker";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export type FilterChoice = { id: string; label: string };

/** The "everything" choice's value; the caller sees it as `undefined`. */
const ALL = "all";

/**
 * A filter `Select` over a list the API pages (clients, staff), for a filter bar. One page of choices
 * loads; when the list has more than that (`hasMore`) or a search is typed, a search
 * box shows above the `Select` and narrows the choices on the server (T-719). The current choice stays
 * in the list even when the search hides it: `selected` names it when it isn't in `options`. `pinned`
 * choices (a "Me" row) always lead the list. Pair it with `useSettledSearch` and a hook that takes `q`. With `onLoadMore`
 * (a paged hook's `fetchNextPage`) the list asks for the next page when its end scrolls into view (T-2454, D-22444).
 */
export function FilterSelect({
  value,
  onChange,
  allLabel,
  label,
  noun,
  className,
  options,
  hasMore,
  typed,
  onType,
  selected,
  unavailable = false,
  pinned = [],
  onLoadMore,
  isLoadingMore = false,
}: {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  /** The "everything" row and the closed Select's text, "All clients". */
  allLabel: string;
  /** The trigger's accessible name, "Filter by client". */
  label: string;
  /** What the search box finds, "client": "Find client". */
  noun: string;
  /** Width classes for the whole control, `w-full sm:w-48`. */
  className?: string;
  options: FilterChoice[] | undefined;
  /** The API has more matches than `options` holds (`total > items.length`). */
  hasMore: boolean;
  typed: string;
  onType: (text: string) => void;
  /** The current choice, looked up by id; used while it isn't in `options`. */
  selected?: FilterChoice;
  /** Looking up the current choice failed (archived, out of scope): it shows as "Unavailable" so the filter isn't blank. */
  unavailable?: boolean;
  pinned?: FilterChoice[];
  /** Fetch the next page of matches; called when the end of the open list comes into view while `hasMore`. */
  onLoadMore?: () => void;
  isLoadingMore?: boolean;
}) {
  const [end, setEnd] = useState<HTMLElement | null>(null);
  useLoadWhenVisible(end, hasMore && onLoadMore !== undefined && !isLoadingMore, onLoadMore);
  const searchable = typed !== "" || hasMore;
  const listed = new Set([...pinned, ...(options ?? [])].map((o) => o.id));
  const lookedUp = unavailable && value !== undefined ? { id: value, label: "Unavailable" } : selected;
  const extra = value !== undefined && !listed.has(value) && lookedUp?.id === value ? [lookedUp] : [];
  const choices = [...pinned, ...extra, ...(options ?? []).filter((o) => !pinned.some((p) => p.id === o.id))];
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      {searchable && (
        <Input
          aria-label={`Find ${noun}`}
          placeholder={`Find a ${noun} by name`}
          value={typed}
          onChange={(event) => onType(event.target.value)}
          // Inside a search form, Enter would submit it; here it only narrows the list.
          onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
        />
      )}
      <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? undefined : v)}>
        <SelectTrigger className="w-full" aria-label={label}>
          <SelectValue placeholder={allLabel} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {choices.map((choice) => (
            <SelectItem key={choice.id} value={choice.id}>
              {choice.label}
            </SelectItem>
          ))}
          {hasMore && onLoadMore && (
            <div ref={setEnd} role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
              {isLoadingMore ? "Loading more…" : "Scroll for more"}
            </div>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}
