"use client";

import { ROLE_LABEL } from "@fa/shared";
import { useEmployees } from "@/app/(app)/employees/_components/queries";
import { OptionPicker, useSettledSearch, type PickerProps } from "@/components/patterns/option-picker";

const PICKER_SIZE = 5;

/** Picks one active person for a rule's action by searching the directory. The chosen person stays shown when a later search hides them. */
export function AutomationPersonPicker({ id, label, ...props }: PickerProps & { id: string; label: string }) {
  const search = useSettledSearch();
  const { data, error, isPending } = useEmployees({ page: 1, pageSize: PICKER_SIZE, ...(search.q ? { q: search.q } : {}) });
  return (
    <OptionPicker
      {...props}
      id={id}
      label={label}
      placeholder="Search by name or email"
      typed={search.typed}
      onType={search.setTyped}
      loadError={error}
      isPending={isPending}
      options={data?.items.map((p) => ({ id: p.id, title: p.name, detail: ROLE_LABEL[p.role] }))}
      emptyHint="No one matches."
    />
  );
}
