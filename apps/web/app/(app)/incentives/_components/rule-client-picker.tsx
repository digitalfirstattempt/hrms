"use client";

import { X } from "lucide-react";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { useRuleClientOptions } from "./queries";

/**
 * The optional client a rule is limited to: search by name, city or code. "Any client" clears it. A Manager's search lists
 * the clients they can read (`GET /clients`), so a client outside their scope is not on offer (and the API refuses it).
 */
export function RuleClientPicker({ selected, onSelect }: { selected: PickerOption | null; onSelect: (option: PickerOption | null) => void }) {
  const search = useSettledSearch();
  const { data, error, isPending } = useRuleClientOptions(search.q);
  return (
    <div className="grid gap-2">
      <OptionPicker
        id="clientId"
        label="Only for this client"
        placeholder="Search by name, city or code (leave empty for any client)"
        selected={selected}
        onSelect={onSelect}
        typed={search.typed}
        onType={search.setTyped}
        loadError={error}
        isPending={isPending}
        options={data?.items.map((c) => ({ id: c.id, title: c.name, detail: [c.industry, c.city].filter(Boolean).join(" · ") || "Client" }))}
        emptyHint="No client matches."
        required={false}
      />
      {selected && (
        <div className="flex items-center justify-between gap-2 rounded-md border bg-primary-soft px-3 py-1.5 text-sm">
          <span className="min-w-0 truncate">Limited to {selected.title}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => onSelect(null)}>
            <X /> Any client
          </Button>
        </div>
      )}
    </div>
  );
}
