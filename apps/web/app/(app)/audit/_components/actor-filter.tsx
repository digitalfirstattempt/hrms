"use client";

import { FilterSelect } from "@/components/patterns/filter-select";
import { useSettledSearch } from "@/components/patterns/option-picker";
import { useAuditActorName, useAuditActors } from "./queries";

/** The "Who" filter: one person, searchable once there are more than a page of them. The chosen person stays choosable. */
export function ActorFilter({ value, onChange }: { value: string | undefined; onChange: (value: string | undefined) => void }) {
  const search = useSettledSearch();
  const { data } = useAuditActors(search.q);
  const options = data?.items.map((p) => ({ id: p.id, label: p.name }));
  const onPage = value === undefined || options === undefined || options.some((o) => o.id === value);
  const chosen = useAuditActorName(onPage ? undefined : value);
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="Anyone"
      label="Filter by who"
      noun="person"
      className="w-full sm:w-44"
      options={options}
      hasMore={data !== undefined && data.total > data.items.length}
      typed={search.typed}
      onType={search.setTyped}
      selected={chosen.data && { id: chosen.data.id, label: chosen.data.name }}
      unavailable={chosen.isError}
    />
  );
}
