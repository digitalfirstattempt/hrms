"use client";

import { useMemo } from "react";
import { canAccess, findNavItem, navForRole, type NavItem, type NavSection } from "@fa/shared";
import { AttendanceAutopilot } from "@/components/shell/attendance-autopilot";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { Topbar } from "@/components/shell/topbar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useMyPayslipsOpen } from "@/lib/my-payslips";
import { useCurrentUser } from "@/lib/session";

const MY_PAYSLIPS = "my-payslips";

/** The nav without "My payslips" (T-508) while the setting is off or not yet known: it only hides the link, the API refuses the call. */
function withoutMyPayslips<T extends { sections: NavSection[]; footer: NavItem[] }>(nav: T): T {
  const sections = nav.sections
    .map((s) => ({ ...s, items: s.items.filter((i) => i.slug !== MY_PAYSLIPS) }))
    .filter((s) => s.items.length > 0);
  return { ...nav, sections };
}

/** Staff shell. Sidebar, topbar and ⌘K follow the session user's role (D-011). Render inside `SessionGate`. */
export function AppShell({ defaultOpen, children }: { defaultOpen: boolean; children: React.ReactNode }) {
  const { role } = useCurrentUser();
  const item = findNavItem(MY_PAYSLIPS);
  const open = useMyPayslipsOpen(Boolean(item && canAccess(role, item))).data?.enabled === true;
  const nav = useMemo(() => (open ? navForRole(role) : withoutMyPayslips(navForRole(role))), [role, open]);
  return (
    <SidebarProvider defaultOpen={defaultOpen} data-role={role}>
      <AttendanceAutopilot />
      <AppSidebar sections={nav.sections} footer={nav.footer} />
      <SidebarInset>
        <Topbar sections={nav.sections} footer={nav.footer} />
        <div className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
