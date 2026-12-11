"use client";

import type { ClientFeeCtcBasis } from "@fa/shared";
import { Check, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field, invalidProps } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  requiredFields?: string[];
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
 * A search box with its matches as a list of choices; the chosen one is marked, and stays named under the list when the
 * loaded page doesn't hold it. With `onLoadMore` the list scrolls and asks for the next page when its end comes into view
 * (or on "Show more"), so every row of a `Page<T>` list is reachable (T-2444, D-22444).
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
  const [moreButton, setMoreButton] = useState<HTMLButtonElement | null>(null);
  const canLoadMore = hasMore && onLoadMore !== undefined && !isLoadingMore;
  useLoadWhenVisible(moreButton, canLoadMore, onLoadMore);
  return (
    <Field id={id} label={label} required={required} error={error}>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={id}
          type="search"
          value={typed}
          onChange={(e) => onType(e.target.value)}
          // The picker usually sits in a longer form: Enter in the search box must not submit it.
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          placeholder={placeholder}
          className="pl-8"
          {...invalidProps(id, error ?? null)}
        />
      </div>
      {loadError ? (
        <ErrorNote size="xs">
          {errorMessage(loadError)}
        </ErrorNote>
      ) : isPending ? (
        <div className="grid gap-1">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : !options || options.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyHint}</p>
      ) : (
        <div className="grid max-h-80 gap-1 overflow-y-auto">
        <ul aria-label={`${label} matches`} className="grid gap-1">
          {options.map((option) => {
            const isSelected = selected?.id === option.id;
            return (
              <li key={option.id}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelect(option)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                    isSelected && "border-primary bg-primary-soft hover:bg-primary-soft",
                  )}
                >
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate text-sm font-medium">{option.title}</span>
                    <span className="truncate text-xs text-muted-foreground">{option.detail}</span>
                  </span>
                  {isSelected && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
        {hasMore && onLoadMore && (
          <Button ref={setMoreButton} type="button" variant="ghost" size="sm" disabled={isLoadingMore} onClick={() => onLoadMore()}>
            {isLoadingMore ? "Loading more…" : "Show more"}
          </Button>
        )}
        </div>
      )}
      {selected && !options?.some((o) => o.id === selected.id) && (
        <p className="text-xs text-muted-foreground">
          Chosen: <span className="font-medium text-foreground">{selected.title}</span> · {selected.detail}
        </p>
      )}
    </Field>
  );
}
