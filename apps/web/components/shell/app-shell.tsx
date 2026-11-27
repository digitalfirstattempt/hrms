"use client";

import { useMemo } from "react";
import { canAccess, isPlatformAdmin, findNavItem, navForRole, type NavItem, type NavSection, type PermissionAction, type PermissionModule } from "@fa/shared";
import { AgencyAccessGate } from "@/components/shell/agency-access-gate";
import { AttendanceAutopilot } from "@/components/shell/attendance-autopilot";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { StaffReminderPopup } from "@/components/shell/staff-reminder-popup";
import { Topbar } from "@/components/shell/topbar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { useMyPayslipsOpen } from "@/lib/my-payslips";
import { useCanCheck } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";

const MY_PAYSLIPS = "my-payslips";

const PLATFORM_ITEMS = ["platform-dashboard", "agency-registrations", "platform-billing", "platform-usage", "platform-admins", "platform-notifications", "platform-vendor-agreement"];

type Nav = { sections: NavSection[]; footer: NavItem[] };

/**
 * The nav with only the entries and children `keep` accepts. A module left with one child or none loses its sub-menu,
 * and an empty section is dropped, as `navForRole` does. It only hides links: the API refuses the calls.
 */
export function pruneNav<T extends Nav>(nav: T, keep: (item: NavItem) => boolean): T {
  const prune = (item: NavItem): NavItem => {
    if (!item.children) return item;
    const children = item.children.filter(keep);
    const own: NavItem = { ...item };
    delete own.children;
    return children.length > 1 ? { ...own, children } : own;
  };
  const sections = nav.sections
    .map((s) => ({ ...s, items: s.items.filter(keep).map(prune) }))
    .filter((s) => s.items.length > 0);
  return { ...nav, sections };
}

/**
 * What the shell hides on top of the role: "My payslips" while the setting is off or not yet known (T-508), the
 * platform items outside the platform agency (T-821, D-670), and a child whose `permission` the person lacks
 * (the Accounting export, T-2370; the same `useCan` check its view switch makes).
 */
export function shellNav<T extends Nav>(
  nav: T,
  { payslipsOpen, platformAdmin, can }: { payslipsOpen: boolean; platformAdmin: boolean; can: (module: PermissionModule, action: PermissionAction) => boolean },
): T {
  return pruneNav(
    nav,
    (i) =>
      (payslipsOpen || i.slug !== MY_PAYSLIPS) &&
      (platformAdmin || !PLATFORM_ITEMS.includes(i.slug)) &&
      (!i.permission || can(i.permission[0], i.permission[1])),
  );
}

/** Staff shell. Sidebar, topbar and ⌘K follow the session user's role (D-011). Render inside `SessionGate`. */
export function AppShell({ defaultOpen, children }: { defaultOpen: boolean; children: React.ReactNode }) {
  const me = useCurrentUser();
  const { role } = me;
  const platformAdmin = isPlatformAdmin(me);
  const item = findNavItem(MY_PAYSLIPS);
  const open = useMyPayslipsOpen(Boolean(item && canAccess(role, item))).data?.enabled === true;
  const can = useCanCheck();
  const nav = useMemo(() => shellNav(navForRole(role), { payslipsOpen: open, platformAdmin, can }), [role, open, platformAdmin, can]);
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
