"use client";

import { FilterSelect } from "@/components/patterns/filter-select";
import { useSettledSearch } from "@/components/patterns/option-picker";
import { useVendorFilterName, useVendorFilterOptions } from "./queries";

/** The list's vendor filter (T-2048): vendors the caller may read, searchable past one page; the chosen vendor stays choosable. */
export function VendorFilter({ value, onChange }: { value: string | undefined; onChange: (value: string | undefined) => void }) {
  const search = useSettledSearch();
  const vendors = useVendorFilterOptions(true, search.q);
  const options = vendors.data?.items.map((v) => ({ id: v.id, label: v.name }));
  // Look the vendor up by id only when the page lacks it (it came from the URL, or the search hides it).
  const onPage = value === undefined || options === undefined || options.some((o) => o.id === value);
  const chosen = useVendorFilterName(onPage ? undefined : value);
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="All vendors"
      label="Filter by vendor"
      noun="vendor"
      className="w-full sm:w-48"
      options={options}
      hasMore={vendors.data !== undefined && vendors.data.total > vendors.data.items.length}
      typed={search.typed}
      onType={search.setTyped}
      selected={chosen.data && { id: chosen.data.id, label: chosen.data.name }}
      unavailable={chosen.isError}
    />
  );
}
