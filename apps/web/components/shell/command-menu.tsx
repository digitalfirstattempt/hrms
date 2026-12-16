"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { leaveBlocked } from "@/lib/leave-guard";
import { navHref, type NavItem, type NavSection } from "@fa/shared";
import { Search, User } from "lucide-react";
import { NAV_ICONS } from "@/components/nav-icons";
import { useSettledSearch } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import {
  Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { candidateCode } from "@/lib/codes";
import { CANDIDATE_SEARCH_MIN_LENGTH, useCandidateSearch } from "@/lib/candidate-search";

const CANDIDATES = "candidates";

/**
 * The palette's entries for a section: each module, then each of its children as an entry of its own titled
 * "<Module>: <Child>" ("Invoices: Drafts", "Lineups: Interviews", T-2370), except the child that repeats its module's
 * title ("Invoices: Invoices"), which the module's own entry already covers. A tab page (R-13, T-2393) follows the
 * entry it sits in, titled "<Entry>: <Tab>" ("Invoices: Drafts", "Collections: Receivables aging"), except a tab that
 * repeats its entry's title ("Collections: Collections").
 */
export function paletteEntries(items: NavItem[]): { item: NavItem; title: string }[] {
  const tabsOf = (owner: NavItem) => (owner.tabs ?? []).filter((t) => t.title !== owner.title).map((t) => ({ item: t, title: `${owner.title}: ${t.title}` }));
  return items.flatMap((item) => [
    { item, title: item.title },
    ...tabsOf(item),
    // A child that repeats its module's title and page is the module's first page; one with its own page stays (T-2471: Lineups under Lineups).
    ...(item.children ?? []).flatMap((c) => [...(c.title !== item.title || c.slug !== item.slug ? [{ item: c, title: `${item.title}: ${c.title}` }] : []), ...tabsOf(c)]),
  ]);
}

/** Modules, then the candidates matching the typed text. Mounted only while the palette is open, so closing it clears the search. */
function PaletteBody({ sections, onGo }: { sections: NavSection[]; onGo: (href: string) => void }) {
  // Only roles that may open Candidates search them; the API enforces it and its data scope.
  const canSearchCandidates = sections.some((s) => s.items.some((i) => i.slug === CANDIDATES));
  const { typed, setTyped, q } = useSettledSearch();
  const search = useCandidateSearch(q, canSearchCandidates);
  const candidates = q.length >= CANDIDATE_SEARCH_MIN_LENGTH ? (search.data?.items ?? []) : [];
  const searching = canSearchCandidates && typed.trim().length >= CANDIDATE_SEARCH_MIN_LENGTH && (q !== typed.trim() || search.isFetching);

  return (
    <Command>
      <CommandInput
        value={typed}
        onValueChange={setTyped}
        placeholder={canSearchCandidates ? "Search modules or candidates…" : "Search modules…"}
      />
      <CommandList>
        {candidates.length === 0 && (
          <CommandEmpty>{searching ? "Searching candidates…" : canSearchCandidates ? "No module or candidate found." : "No module found."}</CommandEmpty>
        )}
        {sections.filter((s) => s.items.length > 0).map((section) => (
          <CommandGroup key={section.title} heading={section.title}>
            {paletteEntries(section.items).map(({ item, title }) => {
              const Icon = NAV_ICONS[item.icon];
              return (
                <CommandItem key={title} value={title} onSelect={() => onGo(navHref(item))}>
                  <Icon />
                  {title}
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
        {candidates.length > 0 && (
          // The API already matched these (name, phone, code); cmdk's own filter must not hide them.
          <CommandGroup heading="Candidates" forceMount>
            {candidates.map((candidate) => (
              <CommandItem key={candidate.id} value={`candidate-${candidate.id}`} forceMount onSelect={() => onGo(`/candidates?candidate=${candidate.id}`)}>
                <User />
                <span className="truncate">{candidate.name}</span>
                <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                  <span className="tabular hidden sm:inline">{candidate.phone}</span>
                  <span className="font-mono">{candidateCode(candidate.code)}</span>
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  );
}

/** The topbar search button's words: they say what the palette finds (PT-2, T-2384). */
export function searchButtonLabel(canSearchCandidates: boolean): string {
  return canSearchCandidates ? "Search candidates, jobs, clients or jump to…" : "Search modules or jump to…";
}

export function CommandMenu({ sections }: { sections: NavSection[] }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <Button
        variant="outline"
        aria-label="Search"
        className="size-9 justify-center gap-2 px-0 font-normal text-muted-foreground sm:w-full sm:max-w-xs sm:justify-start sm:px-3"
        onClick={() => setOpen(true)}
      >
        <Search className="size-4" />
        <span className="hidden truncate sm:inline">{searchButtonLabel(sections.some((s) => s.items.some((i) => i.slug === CANDIDATES)))}</span>
        <kbd className="ml-auto hidden rounded border bg-muted px-1.5 font-mono text-[11px] sm:inline">⌘K</kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Jump to" description="Search modules and candidates">
        <PaletteBody
          sections={sections}
          onGo={(href) => {
            setOpen(false);
            // A dirty full-page form asks before it is left (T-2395).
            if (!leaveBlocked(href)) router.push(href);
          }}
        />
      </CommandDialog>
    </>
  );
}
