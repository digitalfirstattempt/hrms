"use client";

import { ROLE_LABEL } from "@fa/shared";
import { OptionPicker, useSettledSearch, type PickerProps } from "@/components/patterns/option-picker";
import { useCurrentUser } from "@/lib/session";
import { loadText, rankByLoad } from "./format";
import { PICKER_SIZE, useAssignablePeople, useAssigneeLoad } from "./queries";

/**
 * Picks a team lead or recruiter to put on a requirement by searching name, email or designation
 * (T-719). Offers only the people the caller may assign (D-015) who aren't on it yet, `PICKER_SIZE` at
 * a time; the chosen person stays shown when a later search hides them. Ordered by load, most room first, with the first
 * marked Suggested when they still have room (T-2070).
 */
export function AssigneePicker({ assignedIds, label = "Assign a team lead or recruiter", ...props }: PickerProps & { assignedIds: Set<string>; label?: string }) {
  const me = useCurrentUser();
  const search = useSettledSearch();
  const { people, truncated, error } = useAssignablePeople(me, true, search.q);
  const open = people?.filter((p) => !assignedIds.has(p.id));
  const load = useAssigneeLoad(open?.map((p) => p.id) ?? []);
  const loads = load.data?.items ?? [];
  const loadOf = new Map(loads.map((l) => [l.userId, l]));
  const options = open && rankByLoad(open, loads).slice(0, PICKER_SIZE);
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
      emptyHint={
        search.q !== "" ? "No one you can assign matches." : truncated ? "There are too many people to list. Search by name." : "No one left to assign."
      }
    />
  );
}
