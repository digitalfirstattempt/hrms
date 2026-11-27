"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronDown, Search, TriangleAlert, X } from "lucide-react";
import { SearchBox } from "@/components/patterns/search-box";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { listParamsUrl } from "@/lib/list-params";
import { cn } from "@/lib/utils";

/** One status tab: `value` goes in the URL param; no `count` shows no pill; `danger` paints it red with a warning icon. */
export type StatusTab = { value: string; label: string; count?: number; danger?: boolean };

/** The tabs shown in the row and the ones folded into "More +n": the first `maxVisible` stay (at least one). */
export function splitTabs<T>(tabs: T[], maxVisible: number): { visible: T[]; overflow: T[] } {
  const keep = Math.max(1, Math.floor(maxVisible));
  if (tabs.length <= keep) return { visible: tabs, overflow: [] };
  return { visible: tabs.slice(0, keep), overflow: tabs.slice(keep) };
}

/** The look of one tab link and of the open one (PT-5); `RouteTabs` draws its row with the same classes. */
export const TAB_LINK =
  "inline-flex shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 pt-1 pb-2 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";
export const TAB_LINK_CURRENT = "border-primary text-foreground";

/** Arrow keys, Home and End move focus between the tab links, as in a tablist. */
export function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const links = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-status-tab]")];
  const at = links.indexOf(document.activeElement as HTMLElement);
  if (at < 0 || links.length === 0) return;
  const next =
    event.key === "ArrowRight" ? (at + 1) % links.length
    : event.key === "ArrowLeft" ? (at - 1 + links.length) % links.length
    : event.key === "Home" ? 0
    : event.key === "End" ? links.length - 1
    : -1;
  if (next < 0) return;
  event.preventDefault();
  links[next]!.focus();
}

type StatusTabsProps = {
  /** Names the row for screen readers ("Lineup status"). */
  label: string;
  tabs: StatusTab[];
  /** The URL param the tabs set; "All" removes it. Every change goes back to page 1. */
  param?: string;
  /** The first tab, which clears the filter; `false` leaves it out. */
  all?: { label?: string; count?: number } | false;
  /** Tabs past this many (All counted) fold into a "More +n" menu. */
  maxVisible?: number;
  /** A search icon at the right end that opens the list's search box. */
  search?: { value: string; onSearch: (value: string) => void; placeholder: string; label: string };
};

/**
 * Status tabs (PT-5, T-2384): an underlined row of links that each set one URL param, with a count pill, "All" first,
 * extra tabs in a "More +n" menu (it reads the current tab's label and count when that tab is folded into it, T-2386c)
 * and an optional search at the right end. Links with `aria-current`, arrow keys move.
 */
export function StatusTabs({ label, tabs, param = "status", all = {}, maxVisible = 7, search }: StatusTabsProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const current = searchParams.get(param) ?? "";
  const entries: StatusTab[] = all === false ? tabs : [{ value: "", label: all.label ?? "All", count: all.count }, ...tabs];
  const { visible, overflow } = splitTabs(entries, maxVisible);
  const hrefFor = (value: string) => listParamsUrl(pathname, searchParams, { [param]: value || null, page: null });
  // The current tab when it is folded into More (T-2386c): the trigger then reads its label and count and is marked current.
  const activeInOverflow = overflow.find((t) => t.value === current);

  return (
    <div className="flex min-w-0 items-end gap-2 border-b">
      <nav aria-label={label} onKeyDown={moveFocus} className="-mb-px flex min-w-0 flex-1 items-end gap-1 overflow-x-auto">
        {visible.map((tab) => (
          <Link
            key={tab.value || "__all"}
            href={hrefFor(tab.value)}
            data-status-tab=""
            aria-current={tab.value === current ? "page" : undefined}
            className={cn(
              TAB_LINK,
              tab.value === current && TAB_LINK_CURRENT,
              tab.danger && "text-danger hover:text-danger",
              tab.danger && tab.value === current && "border-danger",
            )}
          >
            {tab.danger && <TriangleAlert className="size-4" aria-hidden="true" />}
            {tab.label}
            <CountPill count={tab.count} active={tab.value === current} danger={tab.danger} />
          </Link>
        ))}
        {overflow.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-status-tab=""
                aria-current={activeInOverflow ? "true" : undefined}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 border-b-2 border-transparent px-3 pt-1 pb-2 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  activeInOverflow && "border-primary text-foreground",
                  activeInOverflow?.danger && "border-danger text-danger hover:text-danger",
                )}
              >
                {activeInOverflow ? (
                  <>
                    {activeInOverflow.danger && <TriangleAlert className="size-4" aria-hidden="true" />}
                    {activeInOverflow.label}
                    <CountPill count={activeInOverflow.count} active danger={activeInOverflow.danger} />
                    <span className="sr-only">, {overflow.length} more statuses</span>
                  </>
                ) : (
                  <>More +{overflow.length}</>
                )}
                <ChevronDown className="size-4" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-44">
              {overflow.map((tab) => (
                <DropdownMenuItem key={tab.value} asChild className={cn(tab.danger && "text-danger")}>
                  <Link href={hrefFor(tab.value)} aria-current={tab.value === current ? "page" : undefined}>
                    {tab.danger && <TriangleAlert aria-hidden="true" />}
                    {tab.label}
                    <CountPill count={tab.count} active={tab.value === current} danger={tab.danger} />
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </nav>
      {search && <TabSearch {...search} />}
    </div>
  );
}

function CountPill({ count, active, danger }: { count?: number; active: boolean; danger?: boolean }) {
  if (count === undefined) return null;
  return (
    <span
      className={cn(
        "tabular ml-auto rounded-full px-1.5 py-px text-xs font-medium",
        danger ? "bg-danger-soft text-danger" : active ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground",
      )}
    >
      {count}
    </span>
  );
}

/** The search icon at the end of the row; it opens into the list's search box (already open when a search is set). */
function TabSearch({ value, onSearch, placeholder, label }: NonNullable<StatusTabsProps["search"]>) {
  const [open, setOpen] = useState(value !== "");
  const [focus, setFocus] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) box.current?.querySelector("input")?.focus();
  }, [focus]);

  if (!open) {
    return (
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        className="mb-1 shrink-0"
        onClick={() => {
          setOpen(true);
          setFocus(true);
        }}
      >
        <Search />
      </Button>
    );
  }
  return (
    <div ref={box} className="mb-1.5 flex shrink-0 items-center gap-1">
      <SearchBox value={value} onSearch={onSearch} placeholder={placeholder} label={label} className="w-48 sm:w-64" />
      <Button
        variant="ghost"
        size="icon"
        aria-label="Close search"
        onClick={() => {
          setOpen(false);
          setFocus(false);
          if (value) onSearch("");
        }}
      >
        <X />
      </Button>
    </div>
  );
}
