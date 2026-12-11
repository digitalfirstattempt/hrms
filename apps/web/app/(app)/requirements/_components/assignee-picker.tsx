"use client";

import { ROLE_LABEL } from "@fa/shared";
import { OptionPicker, pagedPicker, useSettledSearch, type PickerProps } from "@/components/patterns/option-picker";
import { useCurrentUser } from "@/lib/session";
import { loadText, suggestedAssignee } from "./format";
import { useAssignablePeopleOptions } from "./queries";

/**
 * Picks a team lead or recruiter to put on a requirement by searching name, email or designation on the server
 * (T-719). The API lists only the people the caller may assign (D-015) who aren't on `requirementId` yet, by name, a
 * small page at a time with the next page on scroll, each with their load (T-2454, T-2444aa, D-22454). The person with
 * the most room among the rows shown is marked Suggested when they still have room (T-2070); the chosen person stays
 * named when a later search hides them.
 */
export function AssigneePicker({ requirementId, label = "Assign a team lead or recruiter", ...props }: PickerProps & { requirementId: string; label?: string }) {
  const me = useCurrentUser();
  const search = useSettledSearch();
  const { items: people, props: paging } = pagedPicker(useAssignablePeopleOptions(true, search.q, requirementId));
  const suggestedId = people && suggestedAssignee(people)?.id;
  return (
    <OptionPicker
      {...props}
      {...paging}
      id="assignee"
      label={label}
      placeholder="Search by name or email"
      typed={search.typed}
      onType={search.setTyped}
      options={people?.map((p) => ({
        id: p.id,
        title: p.id === me.id ? `${p.name} (you)` : p.name,
        detail: [p.id === suggestedId ? "Suggested" : null, ROLE_LABEL[p.role], loadText(p)].filter(Boolean).join(" · "),
      }))}
      emptyHint={search.q !== "" ? "No one you can assign matches." : "No one left to assign."}
    />
  );
}
