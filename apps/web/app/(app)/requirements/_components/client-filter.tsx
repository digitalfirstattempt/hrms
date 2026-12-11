"use client";

import { FilterSelect } from "@/components/patterns/filter-select";
import { pagedPicker, useSettledSearch } from "@/components/patterns/option-picker";
import { useClientFilterOptions, useClientName } from "./queries";

/**
 * The list's client filter: a small page at a time, the next page as the open list scrolls (T-2454). Searchable once the
 * caller has more clients than one page (T-719); the chosen client stays choosable.
 */
export function ClientFilter({ value, onChange }: { value: string | undefined; onChange: (value: string | undefined) => void }) {
  const search = useSettledSearch();
  const { items: clients, props: paging } = pagedPicker(useClientFilterOptions(search.q));
  const options = clients?.map((c) => ({ id: c.id, label: c.name }));
  // Look the client up by id only when the loaded pages lack it (it came from the URL, or the search hides it).
  const onPage = value === undefined || options === undefined || options.some((o) => o.id === value);
  const chosen = useClientName(onPage ? undefined : value);
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="All clients"
      label="Filter by client"
      noun="client"
      className="w-full"
      options={options}
      hasMore={paging.hasMore}
      onLoadMore={paging.onLoadMore}
      isLoadingMore={paging.isLoadingMore}
      typed={search.typed}
      onType={search.setTyped}
      selected={chosen.data && { id: chosen.data.id, label: chosen.data.name }}
      unavailable={chosen.isError}
    />
  );
}
