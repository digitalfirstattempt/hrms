"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navHref, navTabs, type NavItem, type NavSearch } from "@fa/shared";
import { useShellNavItems } from "@/lib/shell-nav";
import { cn } from "@/lib/utils";
import { moveFocus, TAB_LINK, TAB_LINK_CURRENT } from "./status-tabs";

/** A tab page is a path, never a query (`NavItem.tabs`), so the row needs no search params. */
const NO_QUERY: NavSearch = { get: () => null };

/**
 * Route tabs (R-13, T-2393, D-22393): the pages of one sub-area as a row of links between their routes, drawn like the
 * status tabs (PT-5). The row comes from `NavItem.tabs` of the entry the page sits under, as the shell pruned it for
 * this person, so a tab the role or a permission refuses is not shown and a row of one tab is not drawn. `PageHeader`
 * renders it; a page never builds its own. Outside the staff shell it renders nothing.
 */
export function RouteTabs() {
  const items = useShellNavItems();
  return items ? <TabRow items={items} /> : null;
}

function TabRow({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const row = navTabs(items, pathname, NO_QUERY);
  if (!row) return null;
  return (
    <div className="flex min-w-0 items-end border-b">
      <nav aria-label="Pages of this section" onKeyDown={moveFocus} className="-mb-px flex min-w-0 flex-1 items-end gap-1 overflow-x-auto">
        {row.tabs.map((tab) => {
          const current = tab.slug === row.current.slug;
          return (
            <Link
              key={tab.slug}
              href={navHref(tab)}
              data-status-tab=""
              aria-current={current ? "page" : undefined}
              className={cn(TAB_LINK, current && TAB_LINK_CURRENT)}
            >
              {tab.title}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
