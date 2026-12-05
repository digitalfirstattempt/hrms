"use client";

import { ROLE_LABEL } from "@fa/shared";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { OptionPicker, PICKER_PAGE_SIZE, nextPickerPage, pagedPicker, useSettledSearch, type PickerProps } from "@/components/patterns/option-picker";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";

/** Active people matching `q` (`GET /employees`), a small page at a time with the next page on scroll (T-2444a). */
function usePersonOptions(q: string) {
  return useInfiniteQuery({
    // Under the employees slug, as before, so a change to a person refreshes it.
    queryKey: ["employees", "automation-person-picker", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/employees", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

/** Picks one active person for a rule's action by searching the directory. The chosen person stays shown when a later search hides them. */
export function AutomationPersonPicker({ id, label, ...props }: PickerProps & { id: string; label: string }) {
  const search = useSettledSearch();
  const people = pagedPicker(usePersonOptions(search.q));
  return (
    <OptionPicker
      {...props}
      {...people.props}
      id={id}
      label={label}
      placeholder="Search by name or email"
      typed={search.typed}
      onType={search.setTyped}
      options={people.items?.map((p) => ({ id: p.id, title: p.name, detail: ROLE_LABEL[p.role] }))}
      emptyHint="No one matches."
    />
  );
}
