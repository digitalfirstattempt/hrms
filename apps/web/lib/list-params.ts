import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { isDay } from "@/lib/datetime";

/** Keys to change in the URL: a value sets the key, `null` or `""` removes it. Keys not named stay as they are. */
export type ParamChanges = Record<string, string | null>;

export type SetParams = (changes: ParamChanges) => void;

/** The URL after `changes`: `pathname` alone when no key is left, so an unfiltered list has a clean address. */
export function listParamsUrl(pathname: string, current: URLSearchParams, changes: ParamChanges): string {
  const next = new URLSearchParams(current);
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  const query = next.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/** A page number read from the URL: a missing, non-numeric or zero or negative value is page 1. */
export function pageParam(value: string | null): number {
  return Math.max(1, Number(value) || 1);
}

/**
 * List state in the URL (T-433): page, search and filters live in `searchParams`, so a list is shareable and Back works.
 * `get` reads a key (`""` when absent), `page` reads `?page`, `setParams` changes keys in place with `router.replace`
 * (no history entry per keystroke, no scroll jump). A view that pages under another key (`?mpage`) reads it with `pageParam`.
 */
export function useListParams() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const setParams: SetParams = (changes) => router.replace(listParamsUrl(pathname, searchParams, changes), { scroll: false });
  return {
    searchParams,
    get: (key: string) => searchParams.get(key) ?? "",
    page: pageParam(searchParams.get("page")),
    setParams,
  };
}

/**
 * The India day range a list is narrowed to (`?from=&to=`, a KPI card's week, T-2462): both must be days and `to` not
 * before `from`, else the list has no range.
 */
export function readListRange(search: { get(key: string): string | null }): { from: string; to: string } | undefined {
  const from = search.get("from") ?? "";
  const to = search.get("to") ?? "";
  return isDay(from) && isDay(to) && to >= from ? { from, to } : undefined;
}
