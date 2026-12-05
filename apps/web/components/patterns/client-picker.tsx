"use client";

import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { OptionPicker, PICKER_PAGE_SIZE, nextPickerPage, useSettledSearch, type PickerProps } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** Active, approved clients in the caller's scope matching `q` (`GET /clients`), a small page at a time (T-2444). */
function useClientPickerOptions(q: string) {
  return useInfiniteQuery({
    queryKey: ["client-picker", q],
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET("/clients", {
          params: { query: { q: q || undefined, status: "ACTIVE", approvalStatus: "APPROVED", page: pageParam, pageSize: PICKER_PAGE_SIZE } },
        }),
      ),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/**
 * Picks an active, approved client (T-2052, D-2171) by searching name, industry, city, GSTIN or code on the server (`GET
 * /clients?status=ACTIVE&approvalStatus=APPROVED`), a small page at a time with the next page on scroll (T-719, T-2444).
 * Used by a new requirement and by Add to requirement (T-2356), where the API's client scope decides who is listed.
 */
export function ClientPicker(props: PickerProps) {
  const search = useSettledSearch();
  const { data, error, isPending, hasNextPage, fetchNextPage, isFetchingNextPage } = useClientPickerOptions(search.q);
  return (
    <OptionPicker
      {...props}
      id="clientId"
      label="Client"
      placeholder="Search by name, city or code"
      typed={search.typed}
      onType={search.setTyped}
      loadError={error}
      isPending={isPending}
      options={data?.pages
        .flatMap((page) => page.items)
        .map((c) => ({ id: c.id, title: c.name, detail: [c.industry, c.city].filter(Boolean).join(" · ") || "Active client", feeCtcBasis: c.feeCtcBasis }))}
      hasMore={hasNextPage}
      onLoadMore={() => void fetchNextPage()}
      isLoadingMore={isFetchingNextPage}
      emptyHint={search.q === "" ? "There are no active clients yet. Add a client first." : "No active client matches."}
    />
  );
}
