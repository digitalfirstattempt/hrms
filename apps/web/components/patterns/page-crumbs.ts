import { NAV, NAV_FOOTER, findNavItem, navForRole, navHref, navTabs, navTrail, type NavItem, type NavSearch, type Role } from "@fa/shared";

/** One step of a page header's breadcrumb; the last one is the page itself and has no link. */
export type Crumb = { title: string; href?: string };

const NO_QUERY: NavSearch = { get: () => null };

/**
 * The page header's breadcrumb after "Home" (PT-3, T-2384), from `navTrail`: "Lineups › Selected" on a child page,
 * "Candidates › Applications" on a page whose slug sits under another module, else just the page. With `role` the titles
 * are the ones that role sees in the sidebar. `page` adds a last step for a detail page ("Deepa"). Unknown paths give
 * only `page`, or nothing.
 */
export function pageCrumbs(pathname: string, { search = NO_QUERY, role, page }: { search?: NavSearch; role?: Role; page?: string } = {}): Crumb[] {
  const nav = role ? navForRole(role) : { sections: NAV, footer: NAV_FOOTER };
  const items: NavItem[] = [...nav.sections.flatMap((s) => s.items), ...nav.footer];
  const [top, child] = navTrail(items, pathname, search);
  const crumbs: Crumb[] = [];
  if (top) {
    // A module's first page reads as the module alone, like the top bar ("Clients", not "Clients › All clients").
    if (child && child.title !== top.title && child.slug !== top.children?.[0]?.slug) {
      crumbs.push({ title: top.title, href: navHref(top) }, { title: child.title, href: navHref(child) });
    } else {
      const parentSlug = top.slug.split("?")[0]!.split("/")[0]!;
      const parent = parentSlug !== top.slug ? findNavItem(parentSlug, role) : undefined;
      if (parent && parent.slug !== top.slug) crumbs.push({ title: parent.title, href: navHref(parent) });
      crumbs.push({ title: top.title, href: navHref(top) });
    }
    // A tab page other than its sub-area's first adds the tab ("Invoices › Collections › Receivables aging", T-2393).
    const tab = navTabs(items, pathname, search)?.current;
    if (tab && tab.slug !== (child ?? top).slug) crumbs.push({ title: tab.title, href: navHref(tab) });
  }
  if (page) crumbs.push({ title: page });
  // The last step is the page you are on: never a link.
  const last = crumbs.at(-1);
  if (last) crumbs[crumbs.length - 1] = { title: last.title };
  return crumbs;
}
