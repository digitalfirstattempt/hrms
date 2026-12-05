"use client";

import { ROLE_LABEL } from "@fa/shared";
import { useState } from "react";
import { OptionPicker, useSettledSearch, type PickerProps } from "@/components/patterns/option-picker";
import { useCurrentUser } from "@/lib/session";
import { loadText, rankByLoad } from "./format";
import { PICKER_SIZE, useAssignablePeople, useAssigneeLoad } from "./queries";

/**
 * Picks a team lead or recruiter to put on a requirement by searching name, email or designation on the server
 * (T-719). Offers only the people the caller may assign (D-015) who aren't on it yet, ordered by load, most room
 * first, with the first marked Suggested when they still have room (T-2070). The whole loaded match list is ranked,
 * then shown `PICKER_SIZE` at a time with the next rows on scroll (T-2444a, D-22444a); the chosen person stays shown
 * when a later search hides them.
 */
export function AssigneePicker({ assignedIds, label = "Assign a team lead or recruiter", ...props }: PickerProps & { assignedIds: Set<string>; label?: string }) {
  const me = useCurrentUser();
  const search = useSettledSearch();
  // How many ranked rows are shown, for the search they were shown for: a new search starts again at one page.
  const [shown, setShown] = useState({ q: "", count: PICKER_SIZE });
  const count = shown.q === search.q ? shown.count : PICKER_SIZE;
  const { people, truncated, error } = useAssignablePeople(me, true, search.q);
  const open = people?.filter((p) => !assignedIds.has(p.id));
  const load = useAssigneeLoad(open?.map((p) => p.id) ?? []);
  const loads = load.data?.items ?? [];
  const loadOf = new Map(loads.map((l) => [l.userId, l]));
  const ranked = open && rankByLoad(open, loads);
  const options = ranked?.slice(0, count);
  const first = options?.[0] && loadOf.get(options[0].id);
  const suggestedId = first && first.openJobs < first.capacity ? first.userId : null;
  return (
    <OptionPicker
      {...props}
      id="assignee"
      label={label}
      placeholder="Search by name or email"
      typed={search.typed}
      onType={search.setTyped}
      loadError={error}
      isPending={options === undefined}
      options={options?.map((p) => {
        const personLoad = loadOf.get(p.id);
        return {
          id: p.id,
          title: p.id === me.id ? `${p.name} (you)` : p.name,
          detail: [p.id === suggestedId ? "Suggested" : null, ROLE_LABEL[p.role], personLoad ? loadText(personLoad) : null].filter(Boolean).join(" · "),
        };
      })}
      hasMore={ranked !== undefined && ranked.length > count}
      onLoadMore={() => setShown({ q: search.q, count: count + PICKER_SIZE })}
      emptyHint={
        search.q !== "" ? "No one you can assign matches." : truncated ? "There are too many people to list. Search by name." : "No one left to assign."
      }
    />
  );
}
