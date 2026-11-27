"use client";

import { Fragment } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { findNavItem, navHref, navTrail, type NavItem, type NavSection } from "@fa/shared";
import { CommandMenu } from "@/components/shell/command-menu";
import { NotificationBell } from "@/components/shell/notification-bell";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";

/**
 * The crumbs for the page: `[module, child]` on a child page other than the module's first ("Invoices ›
 * Drafts", "Lineups › Line-up sheet"), else the one entry the page sits under (T-2370, D-22370).
 */
export function crumbsFor(items: NavItem[], pathname: string, search: { get(name: string): string | null }): { title: string; href?: string }[] {
  const [top, child] = navTrail(items, pathname, search);
  // A module's first page reads as the module alone ("Clients", "Invoices"), so every module's root looks the same.
  const first = top?.children?.[0];
  if (top && child && child.title !== top.title && child.slug !== first?.slug) return [{ title: top.title, href: navHref(top) }, { title: child.title }];
  if (top) return [{ title: top.title }];
  const slug = pathname.split("/")[1] ?? "";
  const title = findNavItem(slug)?.title ?? (slug === "design" ? "Design system" : "");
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
