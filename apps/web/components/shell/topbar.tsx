"use client";

import { Fragment } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { findNavItem, navHref, navTabs, navTrail, type NavItem, type NavSection } from "@fa/shared";
import { CommandMenu } from "@/components/shell/command-menu";
import { NotificationBell } from "@/components/shell/notification-bell";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";

/** Titles of the pages that are not in the nav: `/notifications` opens from the bell (T-2387a, D-22387a). */
const OFF_NAV_TITLE: Record<string, string | undefined> = { design: "Design system", notifications: "Notifications" };

/**
 * The crumbs for the page: `[module, child]` on a child page other than the module's first ("Lineups › Day sheet",
 * "Payroll › Cost sheet"), else the one entry the page sits under (T-2370, D-22370). A tab page other than its
 * sub-area's first adds the tab ("Invoices › Collections › Receivables aging", "Invoices › Drafts"; T-2393). Every
 * crumb but the last links to its page.
 */
export function crumbsFor(items: NavItem[], pathname: string, search: { get(name: string): string | null }): { title: string; href?: string }[] {
  const [top, child] = navTrail(items, pathname, search);
  if (top) {
    const steps: NavItem[] = [top];
    // A module's first page reads as the module alone ("Clients", "Invoices"), so every module's root looks the same.
    if (child && child.title !== top.title && child.slug !== top.children?.[0]?.slug) steps.push(child);
    const tab = navTabs(items, pathname, search)?.current;
    if (tab && tab.slug !== (child ?? top).slug) steps.push(tab);
    return steps.map((step, i) => (i < steps.length - 1 ? { title: step.title, href: navHref(step) } : { title: step.title }));
  }
  const slug = pathname.split("/")[1] ?? "";
  const title = findNavItem(slug)?.title ?? OFF_NAV_TITLE[slug] ?? "";
  return [{ title }];
}

export function Topbar({ sections, footer }: { sections: NavSection[]; footer: NavItem[] }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const crumbs = crumbsFor([...sections.flatMap((s) => s.items), ...footer], pathname, searchParams);

  return (
    <header className="sticky top-0 z-10 print:hidden flex h-14 shrink-0 items-center gap-3 border-b bg-card/95 px-4 backdrop-blur">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="h-5! self-center!" />
      <Breadcrumb className="hidden md:block">
        <BreadcrumbList>
          {crumbs.map((crumb, i) => (
            <Fragment key={crumb.title || i}>
              {i > 0 && <BreadcrumbSeparator />}
              <BreadcrumbItem>
                {crumb.href ? (
                  <BreadcrumbLink asChild>
                    <Link href={crumb.href}>{crumb.title}</Link>
                  </BreadcrumbLink>
                ) : (
                  <BreadcrumbPage>{crumb.title}</BreadcrumbPage>
                )}
              </BreadcrumbItem>
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
      <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1">
        <CommandMenu sections={[...sections, { title: "General", items: footer }]} />
        <NotificationBell />
        <ThemeToggle />
      </div>
    </header>
  );
}
