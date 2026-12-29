"use client";

import type { ClientCustomFieldRule, ClientFeeCtcBasis } from "@fa/shared";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field, invalidProps } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { cn } from "@/lib/utils";

/** Wait after the last keystroke before searching. */
const SEARCH_DELAY_MS = 250;

/** `requiredFields`: what the option's client requires of a candidate (the requirement picker only, T-2322). */
export type PickerOption = {
  id: string;
  title: string;
  detail: string;
  /** Why it cannot be chosen now, shown under its detail (T-2567): the row is listed but disabled. */
  unavailable?: string;
  requiredFields?: string[];
  /** The client's own submission fields (the requirement picker only, T-2457): asked when the candidate is put forward. */
  clientFields?: ClientCustomFieldRule[];
  /** The option's client (the requirement picker only, T-2460): an inline "Add question" adds to that client's fields. */
  clientId?: string;
  /** A client's fee basis, for the form that follows it (T-2437). Null or missing when it has none or the caller may not read it. */
  feeCtcBasis?: ClientFeeCtcBasis | null;
};

/** The search text, settled `SEARCH_DELAY_MS` after the last keystroke, so typing doesn't call the API per key. */
export function useSettledSearch() {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  return { typed, setTyped, q };
}

export type PickerProps = { selected: PickerOption | null; onSelect: (option: PickerOption) => void; error?: string };

/** Rows a paged picker asks for at a time (T-2444): small, so the first matches come back fast; scrolling loads the next page. */
export const PICKER_PAGE_SIZE = 8;

/** The next page of a `Page<T>` answer, or undefined on the last one (`getNextPageParam` for a paged picker, T-2444). */
export function nextPickerPage(last: { page: number; pageSize: number; total: number }): number | undefined {
  return last.page * last.pageSize < last.total ? last.page + 1 : undefined;
}

/** The parts of a paged picker's `useInfiniteQuery` result that `pagedPicker` reads. */
type PagedPickerQuery<T> = {
  data: { pages: { items: T[] }[] } | undefined;
  error: Error | null;
  isPending: boolean;
  hasNextPage: boolean;
  fetchNextPage: () => unknown;
  isFetchingNextPage: boolean;
};

/**
 * A paged picker's query as `OptionPicker` props (T-2444a, D-22444a): `items` is every loaded row in page order (undefined
 * until the first page is in), `props` the load state and the next-page wiring. Spread `props` and map `items` to options.
 */
export function pagedPicker<T>(query: PagedPickerQuery<T>) {
  return {
    items: query.data?.pages.flatMap((page) => page.items),
    props: {
      loadError: query.error,
      isPending: query.isPending,
      hasMore: query.hasNextPage,
      onLoadMore: () => void query.fetchNextPage(),
      isLoadingMore: query.isFetchingNextPage,
    },
  };
}

/** Loads the next page when `target` scrolls into view inside the list; does nothing without `IntersectionObserver`. */
export function useLoadWhenVisible(target: HTMLElement | null, enabled: boolean, onVisible: (() => void) | undefined) {
  const latest = useRef(onVisible);
  useEffect(() => {
    latest.current = onVisible;
  }, [onVisible]);
  useEffect(() => {
    if (!target || !enabled || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) latest.current?.();
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [target, enabled]);
}

/**
 * The end of a paged list (T-2444b): loads the next page when it scrolls into view, or on a click. Render it only while
 * there are more rows, inside the scrolling box, after the rows.
 */
export function ShowMoreButton({ onLoadMore, isLoadingMore }: { onLoadMore: () => void; isLoadingMore: boolean }) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  useLoadWhenVisible(button, !isLoadingMore, onLoadMore);
  return (
    <Button ref={setButton} type="button" variant="ghost" size="sm" className="mt-1 w-full" disabled={isLoadingMore} onClick={() => onLoadMore()}>
      {isLoadingMore ? "Loading more…" : "Show more"}
    </Button>
  );
}

/**
 * A drop-down search (T-2454, D-22454): the field shows the chosen option (or the placeholder) like a select; opening it shows
 * a search box and the matches below it, a page at a time with the next page on scroll (or "Show more"), so every row of a
 * `Page<T>` list is reachable (T-2444, D-22444). A page whose rows the caller left out (`options` empty with `hasMore`) still
 * offers the next one (T-2444b). Choosing a row closes it. Keys: Down from the search box moves into the
 * matches and Up/Down walk them, Enter in the search box takes the first match, Escape closes. The search text is cleared when
 * it closes, so the next open starts from the full list.
 */
export function OptionPicker({
  id,
  label,
  placeholder,
  selected,
  onSelect,
  error,
  typed,
  onType,
  loadError,
  isPending,
  options,
  emptyHint,
  required = true,
  hasMore = false,
  onLoadMore,
  isLoadingMore = false,
}: PickerProps & {
  id: string;
  label: string;
  placeholder: string;
  typed: string;
  onType: (text: string) => void;
  loadError: Error | null;
  isPending: boolean;
  options: PickerOption[] | undefined;
  emptyHint: string;
  /** False for a choice that may be left empty: no required asterisk. */
  required?: boolean;
  /** The API has more matches past the loaded pages. */
  hasMore?: boolean;
  /** Fetch the next page (a paged picker's `fetchNextPage`). */
  onLoadMore?: () => void;
  /** The next page is on its way. */
  isLoadingMore?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLUListElement | null>(null);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) onType("");
  };
  const choose = (option: PickerOption) => {
    onSelect(option);
    onOpenChange(false);
  };
  /** The match buttons in the list, in order, for the arrow keys. */
  const rows = () => [...(list.current?.querySelectorAll<HTMLButtonElement>("button[data-option]:not(:disabled)") ?? [])];
  const onSearchKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // The picker usually sits in a longer form: Enter in the search box must not submit it.
    if (event.key === "Enter") {
      event.preventDefault();
      const first = options?.find((option) => !option.unavailable);
      if (first) choose(first);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      rows()[0]?.focus();
    }
  };
  const onRowKey = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const all = rows();
    const index = all.indexOf(event.currentTarget);
    all[event.key === "ArrowDown" ? Math.min(index + 1, all.length - 1) : Math.max(index - 1, 0)]?.focus();
  };

  return (
    <Field id={id} label={label} required={required} error={error}>
      <Popover open={open} onOpenChange={onOpenChange} modal>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            data-option-picker=""
            aria-expanded={open}
            aria-haspopup="listbox"
            className="h-auto min-h-9 w-full justify-between gap-2 px-3 py-2 text-left font-normal"
            {...invalidProps(id, error ?? null)}
          >
            {selected ? (
              <span className="grid min-w-0">
                <span className="truncate text-sm font-medium">{selected.title}</span>
                <span className="truncate text-xs text-muted-foreground">{selected.detail}</span>
              </span>
            ) : (
              <span className="truncate text-muted-foreground">{placeholder}</span>
            )}
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 gap-0 p-0">
          <div className="relative border-b p-2">
            <Search className="pointer-events-none absolute top-1/2 left-4.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" aria-label={`Search ${label}`} value={typed} onChange={(e) => onType(e.target.value)} onKeyDown={onSearchKey} placeholder={placeholder} className="pl-8" />
          </div>
          <div className="max-h-60 overflow-y-auto p-1">
            {loadError ? (
              <ErrorNote size="xs">{errorMessage(loadError)}</ErrorNote>
            ) : isPending ? (
              <div className="grid gap-1">
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
              </div>
            ) : !options || (options.length === 0 && !(hasMore && onLoadMore)) ? (
              <p className="p-2 text-xs text-muted-foreground">{emptyHint}</p>
            ) : (
              <>
                <ul ref={list} aria-label={`${label} matches`} className="grid gap-0.5">
                  {options.map((option) => {
                    const isSelected = selected?.id === option.id;
                    return (
                      <li key={option.id}>
                        <button
                          type="button"
                          data-option
                          disabled={Boolean(option.unavailable)}
                          aria-pressed={isSelected}
                          onClick={() => choose(option)}
                          onKeyDown={(event) => onRowKey(event)}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:hover:bg-transparent",
                            isSelected && "bg-primary-soft hover:bg-primary-soft",
                          )}
                        >
                          <span className="grid min-w-0 flex-1">
                            <span className="truncate text-sm font-medium">{option.title}</span>
                            <span className="truncate text-xs text-muted-foreground">{option.detail}</span>
                            {option.unavailable && <span className="text-xs text-warning">{option.unavailable}</span>}
                          </span>
                          {isSelected && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {hasMore && onLoadMore && <ShowMoreButton onLoadMore={onLoadMore} isLoadingMore={isLoadingMore} />}
              </>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </Field>
  );
}
