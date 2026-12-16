import { useEffect, useEffectEvent } from "react";

/** The part of a `Page<T>` response the clamp reads. */
type PageView = { page: number; pageSize: number; total: number; items: readonly unknown[] };

/** The Sr no of a row: its place across pages, `(page - 1) * pageSize + index + 1` (the Pager's own count, T-2480). */
export function srNo(page: number, pageSize: number, index: number): number {
  return (page - 1) * pageSize + index + 1;
}

/** The last page that can hold rows: at least 1, so an empty list still has a page 1. */
export function lastPage(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/**
 * The page to jump to when a response is past the end (the API does not clamp: skip/take beyond the rows returns `items: []` with the real
 * `total`), else `null`. Only an empty page after the first can be past the end; a list with no rows goes to page 1.
 */
export function pastTheEnd(data: PageView): number | null {
  if (data.page <= 1 || data.items.length > 0) return null;
  const last = lastPage(data.total, data.pageSize);
  return last < data.page ? last : null;
}

/**
 * Call under every paginated list: when the response is past the end (a bookmarked `?page=99`, or the last row of the last page was just archived)
 * it calls `onPage` with the last page instead of leaving a false "Nothing here" with no pager. Keyed on the page the response echoes
 * (`data.page`), not the requested one, because queries keep the previous page while the next loads; `pastTheEnd` only returns a page below
 * `data.page`, so it cannot loop. `onPage` may be an inline lambda.
 */
export function useClampPage(data: PageView | undefined, onPage: (page: number) => void): void {
  const jump = useEffectEvent(onPage);
  const target = data ? pastTheEnd(data) : null;
  const shown = data?.page;
  useEffect(() => {
    if (target !== null) jump(target);
  }, [target, shown]);
}
