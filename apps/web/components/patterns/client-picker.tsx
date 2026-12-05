"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { OptionPicker, useSettledSearch, type PickerProps } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** Matches shown at once while searching. */
const PICKER_SIZE = 8;

/** Active, approved clients in the caller's scope matching `q` (`GET /clients`, one small page). */
function useClientPickerOptions(q: string) {
  return useQuery({
    queryKey: ["client-picker", q],
    queryFn: () => unwrap(api.GET("/clients", { params: { query: { q: q || undefined, status: "ACTIVE", approvalStatus: "APPROVED", pageSize: PICKER_SIZE } } })),
    placeholderData: keepPreviousData,
  });
}

/**
 * Picks an active, approved client (T-2052, D-2171) by searching name, industry, city, GSTIN or code (`GET
 * /clients?status=ACTIVE&approvalStatus=APPROVED`, one small page, so client 101 and beyond are as easy to find as the first,
 * T-719). Used by a new requirement and by Add to requirement (T-2356), where the API's client scope decides who is listed.
 */
export function ClientPicker(props: PickerProps) {
  const search = useSettledSearch();
  const { data, error, isPending } = useClientPickerOptions(search.q);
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
      options={data?.items.map((c) => ({ id: c.id, title: c.name, detail: [c.industry, c.city].filter(Boolean).join(" · ") || "Active client", feeCtcBasis: c.feeCtcBasis }))}
      emptyHint={search.q === "" ? "There are no active clients yet. Add a client first." : "No active client matches."}
    />
  );
}
