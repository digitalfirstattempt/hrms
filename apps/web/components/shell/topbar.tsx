"use client";

import { usePathname } from "next/navigation";
import { findNavItem, type NavItem, type NavSection } from "@fa/shared";
import { CommandMenu } from "@/components/shell/command-menu";
import { NotificationBell } from "@/components/shell/notification-bell";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage } from "@/components/ui/breadcrumb";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";

export function Topbar({ sections, footer }: { sections: NavSection[]; footer: NavItem[] }) {
  const pathname = usePathname();
  const slug = pathname.split("/")[1] ?? "";
  // The longest of the role's items the page sits under, so a nested item ("clients/prospects", T-2116) names itself.
  const own = [...sections.flatMap((s) => s.items), ...footer]
    .filter((i) => pathname === `/${i.slug}` || pathname.startsWith(`/${i.slug}/`))
    .sort((a, b) => b.slug.length - a.slug.length)[0];
  const title = own?.title ?? findNavItem(slug)?.title ?? (slug === "design" ? "Design system" : "");

  return (
    <header className="sticky top-0 z-10 print:hidden flex h-14 shrink-0 items-center gap-3 border-b bg-card/95 px-4 backdrop-blur">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="h-5! self-center!" />
      <Breadcrumb className="hidden md:block">
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbPage>{title}</BreadcrumbPage>
          </BreadcrumbItem>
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
