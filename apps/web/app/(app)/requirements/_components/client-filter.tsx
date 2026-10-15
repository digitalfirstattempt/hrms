"use client";

import { FilterSelect } from "@/components/patterns/filter-select";
import { useSettledSearch } from "@/components/patterns/option-picker";
import { useClientName, useClientOptions } from "./queries";

/** The list's client filter. Searchable once the caller has more clients than one page (T-719); the chosen client stays choosable. */
export function ClientFilter({ value, onChange }: { value: string | undefined; onChange: (value: string | undefined) => void }) {
  const search = useSettledSearch();
  const clients = useClientOptions(true, search.q);
  const options = clients.data?.items.map((c) => ({ id: c.id, label: c.name }));
  // Look the client up by id only when the page lacks it (it came from the URL, or the search hides it).
  const onPage = value === undefined || options === undefined || options.some((o) => o.id === value);
  const chosen = useClientName(onPage ? undefined : value);
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="All clients"
      label="Filter by client"
      noun="client"
      className="w-full sm:w-48"
      options={options}
      hasMore={clients.data !== undefined && clients.data.total > clients.data.items.length}
      typed={search.typed}
      onType={search.setTyped}
      selected={chosen.data && { id: chosen.data.id, label: chosen.data.name }}
      unavailable={chosen.isError}
    />
  );
}
