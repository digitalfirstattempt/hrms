"use client";

import { useMemo } from "react";
import { canAccess, isPlatformAdmin, findNavItem, navForRole, type NavItem, type NavSection } from "@fa/shared";
import { AgencyAccessGate } from "@/components/shell/agency-access-gate";
import { AttendanceAutopilot } from "@/components/shell/attendance-autopilot";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { StaffReminderPopup } from "@/components/shell/staff-reminder-popup";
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

const PLATFORM_ITEMS = ["platform-dashboard", "agency-registrations", "platform-billing", "platform-usage", "platform-admins", "platform-notifications", "platform-vendor-agreement"];

/** The nav without the platform items (T-821, D-670) for anyone outside the platform agency: it only hides the link, the API answers 403. */
function withoutPlatform<T extends { sections: NavSection[]; footer: NavItem[] }>(nav: T): T {
  const sections = nav.sections
    .map((s) => ({ ...s, items: s.items.filter((i) => !PLATFORM_ITEMS.includes(i.slug)) }))
    .filter((s) => s.items.length > 0);
  return { ...nav, sections };
}

/** Staff shell. Sidebar, topbar and ⌘K follow the session user's role (D-011). Render inside `SessionGate`. */
export function AppShell({ defaultOpen, children }: { defaultOpen: boolean; children: React.ReactNode }) {
  const me = useCurrentUser();
  const { role } = me;
  const platformAdmin = isPlatformAdmin(me);
  const item = findNavItem(MY_PAYSLIPS);
  const open = useMyPayslipsOpen(Boolean(item && canAccess(role, item))).data?.enabled === true;
  const nav = useMemo(() => {
    const base = open ? navForRole(role) : withoutMyPayslips(navForRole(role));
    return platformAdmin ? base : withoutPlatform(base);
  }, [role, open, platformAdmin]);
  return (
    <SidebarProvider defaultOpen={defaultOpen} data-role={role}>
      <AttendanceAutopilot />
      <StaffReminderPopup />
      <AppSidebar sections={nav.sections} footer={nav.footer} />
      <SidebarInset>
        <Topbar sections={nav.sections} footer={nav.footer} />
        <div className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">
          <AgencyAccessGate>{children}</AgencyAccessGate>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
