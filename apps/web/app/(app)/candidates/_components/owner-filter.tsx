"use client";

import { ROLE_LABEL } from "@fa/shared";
import { FilterSelect } from "@/components/patterns/filter-select";
import { useSettledSearch } from "@/components/patterns/option-picker";
import { useCurrentUser } from "@/lib/session";
import { useOwnerName, useOwnerOptions } from "./queries";

/**
 * The list's owner filter: "Me" first, then staff by name. Searchable once there are more people than
 * one page (T-719); the chosen owner stays choosable.
 */
export function OwnerFilter({ value, onChange }: { value: string | undefined; onChange: (value: string | undefined) => void }) {
  const me = useCurrentUser();
  const search = useSettledSearch();
  const owners = useOwnerOptions(true, search.q);
  const options = owners.data?.items.map((o) => ({ id: o.id, label: o.name }));
  // Look the owner up by id only when the page lacks them (they came from the URL, or the search hides them).
  const onPage = value === undefined || value === me.id || options === undefined || options.some((o) => o.id === value);
  const chosen = useOwnerName(onPage ? undefined : value);
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="All owners"
      label="Filter by owner"
      noun="owner"
      className="w-full sm:w-48"
      options={options}
      hasMore={owners.data !== undefined && owners.data.total > owners.data.items.length}
      typed={search.typed}
      onType={search.setTyped}
      selected={chosen.data && { id: chosen.data.id, label: chosen.data.name }}
      unavailable={chosen.isError}
      pinned={[{ id: me.id, label: `Me (${ROLE_LABEL[me.role]})` }]}
    />
  );
}
