"use client";

import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { OptionPicker, PICKER_PAGE_SIZE, nextPickerPage, useSettledSearch, type PickerOption, type PickerProps } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** Where the clients come from: `GET /clients` (the default) or the clients of the caller's open requirements (T-2459). */
export type ClientPickerSource = "clients" | "requirements";

/** Active, approved clients in the caller's scope matching `q` (`GET /clients`), a small page at a time (T-2444). */
function useClientPickerOptions(q: string, enabled: boolean) {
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
    enabled,
  });
}

/**
 * Clients with an open requirement the caller works on, matching `q` by name (`GET /requirements/client-options`, T-2459,
 * D-22459): id and name only, for someone who may not read clients (a Recruiter).
 */
function useRequirementClientOptions(q: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["client-picker", "requirements", q],
    queryFn: ({ pageParam }) =>
      unwrap(api.GET("/requirements/client-options", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * Picks an active, approved client (T-2052, D-2171) by searching name, industry, city, GSTIN or code on the server (`GET
 * /clients?status=ACTIVE&approvalStatus=APPROVED`), a small page at a time with the next page on scroll (T-719, T-2444).
 * Used by a new requirement and by Add to requirement (T-2356), where the API's client scope decides who is listed.
 * `source="requirements"` lists only the clients of the caller's open requirements, by name (T-2459, D-22459).
 */
export function ClientPicker({ source = "clients", ...props }: PickerProps & { source?: ClientPickerSource }) {
  const search = useSettledSearch();
  const fromRequirements = source === "requirements";
  const clients = useClientPickerOptions(search.q, !fromRequirements);
  const ofRequirements = useRequirementClientOptions(search.q, fromRequirements);
  const active = fromRequirements ? ofRequirements : clients;
  const options: PickerOption[] | undefined = fromRequirements
    ? ofRequirements.data?.pages.flatMap((page) => page.items).map((c) => ({ id: c.id, title: c.name, detail: "Has open requirements" }))
    : clients.data?.pages
        .flatMap((page) => page.items)
        .map((c) => ({ id: c.id, title: c.name, detail: [c.industry, c.city].filter(Boolean).join(" · ") || "Active client", feeCtcBasis: c.feeCtcBasis }));
  const emptyHint = fromRequirements
    ? search.q === ""
      ? "You have no open requirements yet."
      : "No client of your open requirements matches."
    : search.q === ""
      ? "There are no active clients yet. Add a client first."
      : "No active client matches.";
  return (
    <OptionPicker
      {...props}
      id="clientId"
      label="Client"
      placeholder={fromRequirements ? "Search by client name" : "Search by name, city or code"}
      typed={search.typed}
      onType={search.setTyped}
      loadError={active.error}
      isPending={active.isPending}
      options={options}
      hasMore={active.hasNextPage}
      onLoadMore={() => void active.fetchNextPage()}
      isLoadingMore={active.isFetchingNextPage}
      emptyHint={emptyHint}
    />
  );
}
