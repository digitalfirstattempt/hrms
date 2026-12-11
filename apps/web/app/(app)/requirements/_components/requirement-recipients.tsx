"use client";

import { ROLE_LABEL } from "@fa/shared";
import { X } from "lucide-react";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { pagedPicker, useLoadWhenVisible, useSettledSearch } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  const [moreButton, setMoreButton] = useState<HTMLButtonElement | null>(null);
  useLoadWhenVisible(moreButton, hasMore && !isLoadingMore, onLoadMore);
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">
        {legend} <span className="font-normal text-muted-foreground">({chosen.size} chosen)</span>
      </legend>
      <Input type="search" aria-label={searchLabel} placeholder={searchLabel} value={typed} onChange={(e) => onType(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} />
      {error ? (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      ) : choices === undefined ? (
        <Skeleton className="h-20" />
      ) : choices.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyHint}</p>
      ) : (
        <div className="grid max-h-64 gap-1 overflow-y-auto">
          <ul className="grid gap-1">
            {choices.map((c) => (
              <li key={c.id}>
                <label className="flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm has-[:checked]:bg-muted">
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
            <Button ref={setMoreButton} type="button" variant="ghost" size="sm" disabled={isLoadingMore} onClick={() => onLoadMore()}>
              {isLoadingMore ? "Loading more…" : "Show more"}
            </Button>
          )}
        </div>
      )}
    </fieldset>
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
