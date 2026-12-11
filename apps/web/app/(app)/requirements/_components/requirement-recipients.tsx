"use client";

import { ROLE_LABEL } from "@fa/shared";
import { ChevronsUpDown, Search, X } from "lucide-react";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { pagedPicker, useLoadWhenVisible, useSettledSearch } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { vendorCode } from "@/lib/codes";
import { useCurrentUser } from "@/lib/session";
import { useAssignablePeopleOptions, useVendorPickerOptions } from "./queries";

/** The people or vendors ticked so far, id to the name shown on their chip. Kept across searches and pages. */
export type Chosen = Map<string, string>;

/** A copy of `chosen` with `id` ticked, or unticked when it was ticked. */
export function toggled(chosen: Chosen, id: string, label: string): Chosen {
  const next = new Map(chosen);
  if (next.has(id)) next.delete(id);
  else next.set(id, label);
  return next;
}

type Choice = { id: string; label: string; detail: string };

/**
 * The "who gets this requirement" choice shared by the Send to many dialog and the add form (T-2445, T-2454): tick team
 * leads and recruiters, and vendors when `canShareVendors`, each list searched on the server and loaded a small page at a time
 * with the next page on scroll. People already on `requirementId` are left out by the API. The parent owns what is ticked.
 */
export function RecipientChooser({
  requirementId,
  people,
  vendors,
  onPerson,
  onVendor,
  showPeople = true,
  canShareVendors,
}: {
  /** The requirement being sent, so people already on it are left out; none while it is being added. */
  requirementId?: string;
  people: Chosen;
  vendors: Chosen;
  onPerson: (id: string, label: string) => void;
  onVendor: (id: string, label: string) => void;
  /** The caller may assign people (requirements assign); false hides that list. */
  showPeople?: boolean;
  canShareVendors: boolean;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {showPeople && <PeopleChoice requirementId={requirementId} chosen={people} onToggle={onPerson} />}
      {canShareVendors && <VendorChoice chosen={vendors} onToggle={onVendor} />}
      <ChosenChips people={people} vendors={vendors} onPerson={onPerson} onVendor={onVendor} />
    </div>
  );
}

/** The team leads and recruiters the caller may assign who are not on it yet, searched on the server, a page at a time. */
function PeopleChoice({ requirementId, chosen, onToggle }: { requirementId?: string; chosen: Chosen; onToggle: (id: string, label: string) => void }) {
  const me = useCurrentUser();
  const search = useSettledSearch();
  const { items, props } = pagedPicker(useAssignablePeopleOptions(true, search.q, requirementId));
  return (
    <CheckList
      legend="Team leads and recruiters"
      searchLabel="Search people"
      typed={search.typed}
      onType={search.setTyped}
      error={props.loadError}
      choices={items?.map((p) => ({ id: p.id, label: p.id === me.id ? `${p.name} (you)` : p.name, detail: ROLE_LABEL[p.role] }))}
      chosen={chosen}
      onToggle={onToggle}
      hasMore={props.hasMore}
      onLoadMore={props.onLoadMore}
      isLoadingMore={props.isLoadingMore}
      emptyHint={search.q !== "" ? "No one you can assign matches." : "No one left to assign."}
    />
  );
}

/** Active vendors the caller manages, searched on the server, a page at a time. */
function VendorChoice({ chosen, onToggle }: { chosen: Chosen; onToggle: (id: string, label: string) => void }) {
  const search = useSettledSearch();
  const { items, props } = pagedPicker(useVendorPickerOptions(true, search.q));
  return (
    <CheckList
      legend="Vendors"
      searchLabel="Search vendors"
      typed={search.typed}
      onType={search.setTyped}
      error={props.loadError}
      choices={items?.map((v) => ({ id: v.id, label: v.name, detail: vendorCode(v.code) }))}
      chosen={chosen}
      onToggle={onToggle}
      hasMore={props.hasMore}
      onLoadMore={props.onLoadMore}
      isLoadingMore={props.isLoadingMore}
      emptyHint={search.q !== "" ? "No active vendor matches." : "No active vendors."}
    />
  );
}

/**
 * One multi-select drop-down (T-2454, D-22454): the field says how many are chosen; opening it shows a search box and the
 * matches as ticks, a page at a time with the next page on scroll or "Show more". It stays open while people are ticked, and
 * clears the search text when it closes. Everyone ticked also shows as a chip under the fields (`ChosenChips`).
 */
function CheckList({
  legend,
  searchLabel,
  typed,
  onType,
  error,
  choices,
  chosen,
  onToggle,
  hasMore,
  onLoadMore,
  isLoadingMore,
  emptyHint,
}: {
  legend: string;
  searchLabel: string;
  typed: string;
  onType: (text: string) => void;
  error: Error | null;
  choices: Choice[] | undefined;
  chosen: Chosen;
  onToggle: (id: string, label: string) => void;
  hasMore: boolean;
  onLoadMore: () => void;
  isLoadingMore: boolean;
  emptyHint: string;
}) {
  const [open, setOpen] = useState(false);
  const [moreButton, setMoreButton] = useState<HTMLButtonElement | null>(null);
  useLoadWhenVisible(moreButton, hasMore && !isLoadingMore, onLoadMore);
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) onType("");
  };
  return (
    <div role="group" aria-label={legend} className="grid gap-2">
      <p className="text-sm font-medium">{legend}</p>
      <Popover open={open} onOpenChange={onOpenChange} modal>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" data-recipient-picker="" aria-label={chosen.size === 0 ? legend : `${legend}, ${chosen.size} chosen`} aria-expanded={open} aria-haspopup="listbox" className="h-9 w-full justify-between gap-2 px-3 font-normal">
            <span className={chosen.size === 0 ? "truncate text-muted-foreground" : "truncate"}>{chosen.size === 0 ? searchLabel : `${chosen.size} chosen`}</span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 gap-0 p-0">
          <div className="relative border-b p-2">
            <Search className="pointer-events-none absolute top-1/2 left-4.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" aria-label={searchLabel} placeholder={searchLabel} value={typed} onChange={(e) => onType(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} className="pl-8" />
          </div>
          <div className="max-h-60 overflow-y-auto p-1">
            {error ? (
              <ErrorNote variant="plain" size="xs">
                {errorMessage(error)}
              </ErrorNote>
            ) : choices === undefined ? (
              <Skeleton className="h-20" />
            ) : choices.length === 0 ? (
              <p className="p-2 text-xs text-muted-foreground">{emptyHint}</p>
            ) : (
              <>
                <ul aria-label={`${legend} choices`} className="grid gap-0.5">
                  {choices.map((c) => (
                    <li key={c.id}>
                      <label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted has-[:checked]:bg-muted">
                        <input type="checkbox" className="size-4 accent-primary" checked={chosen.has(c.id)} onChange={() => onToggle(c.id, c.label)} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{c.label}</span>
                          <span className="block truncate text-xs text-muted-foreground">{c.detail}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                {hasMore && (
                  <Button ref={setMoreButton} type="button" variant="ghost" size="sm" className="mt-1 w-full" disabled={isLoadingMore} onClick={() => onLoadMore()}>
                    {isLoadingMore ? "Loading more…" : "Show more"}
                  </Button>
                )}
              </>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** Everyone ticked, kept across searches, each with a remove button. */
function ChosenChips({ people, vendors, onPerson, onVendor }: { people: Chosen; vendors: Chosen; onPerson: (id: string, label: string) => void; onVendor: (id: string, label: string) => void }) {
  if (people.size === 0 && vendors.size === 0) return null;
  const chips = [...[...people].map(([id, label]) => ({ id, label, remove: onPerson })), ...[...vendors].map(([id, label]) => ({ id, label, remove: onVendor }))];
  return (
    <ul aria-label="Chosen" className="flex flex-wrap gap-1.5">
      {chips.map((c) => (
        <li key={c.id} className="flex items-center gap-1 rounded-full border bg-muted py-0.5 pr-0.5 pl-2.5 text-xs">
          {c.label}
          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${c.label}`} onClick={() => c.remove(c.id, c.label)}>
            <X />
          </Button>
        </li>
      ))}
    </ul>
  );
}
