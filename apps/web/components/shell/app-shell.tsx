"use client";

import { useMemo } from "react";
import { navForRole } from "@fa/shared";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { Topbar } from "@/components/shell/topbar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useCurrentUser } from "@/lib/session";

/** Staff shell. Sidebar, topbar and ⌘K follow the session user's role (D-011). Render inside `SessionGate`. */
export function AppShell({ defaultOpen, children }: { defaultOpen: boolean; children: React.ReactNode }) {
  const { role } = useCurrentUser();
  const nav = useMemo(() => navForRole(role), [role]);
  return (
    <SidebarProvider defaultOpen={defaultOpen} data-role={role}>
      <AppSidebar sections={nav.sections} footer={nav.footer} />
      <SidebarInset>
        <Topbar sections={nav.sections} footer={nav.footer} />
        <div className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
