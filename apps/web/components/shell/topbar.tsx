"use client";

import { usePathname } from "next/navigation";
import { findNavItem, type NavItem, type NavSection } from "@fa/shared";
import { Bell } from "lucide-react";
import { CommandMenu } from "@/components/shell/command-menu";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";

export function Topbar({ sections, footer }: { sections: NavSection[]; footer: NavItem[] }) {
  const slug = usePathname().split("/")[1] ?? "";
  const title =
    [...sections.flatMap((s) => s.items), ...footer].find((i) => i.slug === slug)?.title ??
    findNavItem(slug)?.title ?? (slug === "design" ? "Design system" : "");

  return (
    <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b bg-card/95 px-4 backdrop-blur">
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
        <Button variant="ghost" size="icon" aria-label="Notifications">
          <Bell className="size-4" />
        </Button>
        <ThemeToggle />
      </div>
    </header>
  );
}
