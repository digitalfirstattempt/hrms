"use client";

import { useState } from "react";
import { FiltersPopover, activeFilterCount } from "@/components/patterns/filters-popover";
import { SearchBox } from "@/components/patterns/search-box";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "all";

/** `FiltersPopover` on the design page: the filters are local state here, in a real list they live in the URL. */
export function FiltersPopoverDemo() {
  const [priority, setPriority] = useState<string | undefined>("HIGH");
  const [source, setSource] = useState<string | undefined>(undefined);
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <SearchBox value="" onSearch={() => undefined} placeholder="Search title or location" label="Search the demo list" />
      <FiltersPopover
        active={activeFilterCount([priority, source])}
        onClearAll={() => {
          setPriority(undefined);
          setSource(undefined);
        }}
      >
        <Select value={priority ?? ALL} onValueChange={(v) => setPriority(v === ALL ? undefined : v)}>
          <SelectTrigger className="w-full" aria-label="Filter by priority">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All priorities</SelectItem>
            <SelectItem value="HIGH">High</SelectItem>
            <SelectItem value="LOW">Low</SelectItem>
          </SelectContent>
        </Select>
        <Select value={source ?? ALL} onValueChange={(v) => setSource(v === ALL ? undefined : v)}>
          <SelectTrigger className="w-full" aria-label="Filter by source">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any source</SelectItem>
            <SelectItem value="REFERRAL">Referral</SelectItem>
            <SelectItem value="PORTAL">Job portal</SelectItem>
          </SelectContent>
        </Select>
      </FiltersPopover>
    </div>
  );
}
