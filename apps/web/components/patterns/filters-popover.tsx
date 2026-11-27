"use client";

import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import type { ParamChanges } from "@/lib/list-params";

/** How many of a list's popover filters are set: a value counts unless it is `undefined`, `null`, `""` or `false` (0 counts). */
export function activeFilterCount(values: readonly unknown[]): number {
  return values.filter((value) => value !== undefined && value !== null && value !== "" && value !== false).length;
}

/** The URL change that clears the popover's own keys and goes back to page 1; the visible filters and search stay. */
export function clearFilterParams(keys: readonly string[]): ParamChanges {
  return { ...Object.fromEntries(keys.map((key) => [key, null])), page: null };
}

/** The trigger's text: "Filters", or "Filters · 3" while three are set. */
export function filtersLabel(active: number): string {
  return active > 0 ? `Filters · ${active}` : "Filters";
}

/**
 * The "Filters" button of a list's filter bar (T-2373, D-22373, spec R-4): search and at most two common filters stay
 * visible, every other filter is passed in as `children` and opens in a panel (a bottom `Sheet` under 768px). It owns no
 * filter state: the page reads and writes the URL as before, counts its set filters into `active` and clears its own keys
 * in `onClearAll` (`clearFilterParams`). `onOpenChange` runs before the panel unmounts, so typed text can be saved.
 */
export function FiltersPopover({
  active,
  onClearAll,
  onOpenChange,
  children,
}: {
  /** How many of the panel's filters differ from their default (`activeFilterCount`). */
  active: number;
  onClearAll: () => void;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}) {
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  // Bumped by "Clear all": remounts the panel so typed boxes that were never saved empty too.
  const [resetKey, setResetKey] = useState(0);
  const change = (next: boolean) => {
    onOpenChange?.(next);
    setOpen(next);
  };
  const label = filtersLabel(active);
  const trigger = (
    <Button type="button" variant="outline" className="w-full sm:w-auto">
      <SlidersHorizontal /> {label}
    </Button>
  );
  const clear = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={active === 0}
      onClick={() => {
        setResetKey((k) => k + 1);
        onClearAll();
      }}
    >
      Clear all
    </Button>
  );
  const body = (
    <div key={resetKey} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {children}
    </div>
  );

  if (mobile) {
    return (
      <Sheet open={open} onOpenChange={change}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Filters</SheetTitle>
            <SheetDescription>Narrow the list. Search stays above it.</SheetDescription>
          </SheetHeader>
          <div className="grid gap-3 px-4 pb-4">
            <div className="flex justify-end">{clear}</div>
            {body}
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" className="w-[min(36rem,calc(100vw-2rem))] gap-3 p-3" aria-label="Filters">
        <div className="flex items-center justify-between gap-2">
          <p className="font-medium">Filters</p>
          {clear}
        </div>
        {body}
      </PopoverContent>
    </Popover>
  );
}
