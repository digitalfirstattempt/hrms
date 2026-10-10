"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** URL list state for every attendance tab (tab, page, q, date, view). An empty value removes the key. */
export function useListParams() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const setParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  return {
    get: (key: string) => searchParams.get(key) ?? "",
    page: Math.max(1, Number(searchParams.get("page")) || 1),
    setParams,
  };
}
