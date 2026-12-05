"use client";

import { ROLE_LABEL } from "@fa/shared";
import { Send, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { useSettledSearch } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { vendorCode } from "@/lib/codes";
import { useCurrentUser } from "@/lib/session";
import { PICKER_SIZE, useAssignablePeople, useAssignMany, useVendorOptions, type Requirement } from "./queries";

type Choice = { id: string; label: string; detail: string };
type Chosen = Map<string, string>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * "Send to many" on a requirement (T-2445, CH-26, D-22445): tick many team leads and recruiters, and vendors when the caller
 * may share with vendors (`canShareVendors`, the vendors assign permission), then one request sends them all. The API checks
 * every target and refuses the whole send when one is out of reach; people and vendors already on it are skipped.
 */
export function RequirementSendDialog({
  requirement,
  open,
  onOpenChange,
  canShareVendors,
}: {
  requirement: Requirement;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canShareVendors: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Send to many</DialogTitle>
          <DialogDescription>
            {canShareVendors
              ? "Choose the team leads, recruiters and vendors to send this requirement to. Anyone already on it is left as is."
              : "Choose the team leads and recruiters to put on this requirement. Anyone already on it is left as is."}
          </DialogDescription>
        </DialogHeader>
        {open && <SendForm requirement={requirement} canShareVendors={canShareVendors} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SendForm({ requirement, canShareVendors, onDone }: { requirement: Requirement; canShareVendors: boolean; onDone: () => void }) {
  const send = useAssignMany(requirement.id);
  const [people, setPeople] = useState<Chosen>(new Map());
  const [vendors, setVendors] = useState<Chosen>(new Map());
  const toggle = (set: React.Dispatch<React.SetStateAction<Chosen>>) => (id: string, label: string) =>
    set((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else next.set(id, label);
      return next;
    });
  const nothing = people.size === 0 && vendors.size === 0;

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (nothing) return;
    send.mutate(
      { userIds: [...people.keys()], vendorIds: canShareVendors ? [...vendors.keys()] : [] },
      {
        onSuccess: (result) => {
          const added = [
            result.addedUserIds.length > 0 ? plural(result.addedUserIds.length, "person", "people") : null,
            result.addedVendorIds.length > 0 ? plural(result.addedVendorIds.length, "vendor", "vendors") : null,
          ].filter(Boolean);
          const skipped = result.skippedUserIds.length + result.skippedVendorIds.length;
          toast.success(
            [added.length > 0 ? `Sent to ${added.join(" and ")}.` : "Nothing new to send.", skipped > 0 ? `${skipped} already on it.` : null]
              .filter(Boolean)
              .join(" "),
          );
          onDone();
        },
      },
    );
  };

  return (
    <form onSubmit={onSubmit} aria-label="Send to many" className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <PeopleChoice requirement={requirement} chosen={people} onToggle={toggle(setPeople)} />
      {canShareVendors && <VendorChoice chosen={vendors} onToggle={toggle(setVendors)} />}
      <ChosenChips people={people} vendors={vendors} onPerson={toggle(setPeople)} onVendor={toggle(setVendors)} />
      {send.error && <ErrorNote size="xs">{errorMessage(send.error)}</ErrorNote>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={nothing || send.isPending}>
          <Send /> {send.isPending ? "Sending…" : "Send"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The team leads and recruiters the caller may assign who are not on it yet, searched on the server, `PICKER_SIZE` at a time. */
function PeopleChoice({ requirement, chosen, onToggle }: { requirement: Requirement; chosen: Chosen; onToggle: (id: string, label: string) => void }) {
  const me = useCurrentUser();
  const search = useSettledSearch();
  const { people, truncated, error } = useAssignablePeople(me, true, search.q);
  const assigned = new Set(requirement.assignments.map((a) => a.user.id));
  const choices = people
    ?.filter((p) => !assigned.has(p.id))
    .slice(0, PICKER_SIZE)
    .map((p) => ({ id: p.id, label: p.id === me.id ? `${p.name} (you)` : p.name, detail: ROLE_LABEL[p.role] }));
  return (
    <CheckList
      legend="Team leads and recruiters"
      searchLabel="Search people"
      typed={search.typed}
      onType={search.setTyped}
      error={error}
      choices={choices}
      chosen={chosen}
      onToggle={onToggle}
      emptyHint={search.q !== "" ? "No one you can assign matches." : truncated ? "There are too many people to list. Search by name." : "No one left to assign."}
    />
  );
}

/** Active vendors the caller manages, searched on the server, one small page. */
function VendorChoice({ chosen, onToggle }: { chosen: Chosen; onToggle: (id: string, label: string) => void }) {
  const search = useSettledSearch();
  const { data, error } = useVendorOptions(true, search.q);
  return (
    <CheckList
      legend="Vendors"
      searchLabel="Search vendors"
      typed={search.typed}
      onType={search.setTyped}
      error={error}
      choices={data?.items.map((v) => ({ id: v.id, label: v.name, detail: vendorCode(v.code) }))}
      chosen={chosen}
      onToggle={onToggle}
      emptyHint={search.q !== "" ? "No active vendor matches." : data && data.total > data.items.length ? "Search by name to find more vendors." : "No active vendors."}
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
  emptyHint: string;
}) {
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
