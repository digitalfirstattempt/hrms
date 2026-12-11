"use client";

import { FilterSelect } from "@/components/patterns/filter-select";
import { pagedPicker, useSettledSearch } from "@/components/patterns/option-picker";
import { useCurrentUser } from "@/lib/session";
import { useAssignablePeopleOptions, useStaffName } from "./queries";

/**
 * The list's assignee filter: the team leads and recruiters the caller may assign (D-015), a small page at a time with the
 * next page as the open list scrolls (T-2454). Searchable once there is more than one page of them (T-719); the chosen
 * person stays choosable.
 */
export function AssigneeFilter({ value, onChange }: { value: string | undefined; onChange: (value: string | undefined) => void }) {
  const me = useCurrentUser();
  const search = useSettledSearch();
  const query = useAssignablePeopleOptions(true, search.q);
  const { items: people, props: paging } = pagedPicker(query);
  const options = people?.map((p) => ({ id: p.id, label: p.id === me.id ? `${p.name} (you)` : p.name }));
  const onPage = value === undefined || options === undefined || options.some((o) => o.id === value);
  const chosen = useStaffName(onPage ? undefined : value);
  return (
    <FilterSelect
      value={value}
      onChange={onChange}
      allLabel="Anyone assigned"
      label="Filter by assignee"
      noun="person"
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
