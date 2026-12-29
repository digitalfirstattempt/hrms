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
import { ShellNavContext } from "@/lib/shell-nav";

const MY_PAYSLIPS = "my-payslips";

const PLATFORM_ITEMS = ["platform-dashboard", "agency-registrations", "platform-billing", "platform-usage", "platform-admins", "platform-notifications", "platform-vendor-agreement"];

type Nav = { sections: NavSection[]; footer: NavItem[] };

/**
 * The nav with only the entries, children and tabs `keep` accepts. A module left with one child or none loses its
 * sub-menu (and then carries that page's tabs), a tab row left with one tab or none is dropped (T-2393), and an empty
 * section is dropped, as `navForRole` does. An entry whose own first tab is refused opens on the first tab left (or is
 * that page, when it is the only one), and goes when no tab is left. It only hides links: the API refuses the calls.
 */
export function pruneNav<T extends Nav>(nav: T, keep: (item: NavItem) => boolean): T {
  const pruneTabs = (item: NavItem): NavItem[] => {
    if (!item.tabs) return [item];
    const tabs = item.tabs.filter(keep);
    const first = tabs[0];
    if (!first) return [];
    const own: NavItem = { ...item };
    delete own.tabs;
    if (tabs.length > 1) return [{ ...own, slug: first.slug, tabs }];
    return [first.slug === own.slug ? own : first];
  };
  const prune = (item: NavItem): NavItem[] =>
    pruneTabs(item).map((withTabs) => {
      if (!withTabs.children) return withTabs;
      const children = withTabs.children.filter(keep).flatMap(pruneTabs);
      const own: NavItem = { ...withTabs };
      delete own.children;
      if (children.length > 1) return { ...own, children };
      const only = children[0];
      return only && only.slug === own.slug && only.tabs ? { ...own, tabs: only.tabs } : own;
    });
  const sections = nav.sections
    .map((s) => ({ ...s, items: s.items.filter(keep).flatMap(prune) }))
    .filter((s) => s.items.length > 0);
  return { ...nav, sections };
}

/**
 * What the shell hides on top of the role: "My payslips" while the setting is off or not yet known (T-508), the
 * platform items outside the platform agency (T-821, D-670), and an entry, child or tab whose `permission` (or every one of
 * its `anyPermission`) the person lacks (the Accounting export, T-2370; the same `useCan` check its page makes).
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
      (!i.permission || can(i.permission[0], i.permission[1])) &&
      (!i.anyPermission || i.anyPermission.some(([module, action]) => can(module, action))),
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
  // The entries as this person sees them, for a page's tab row (`RouteTabs`, T-2393).
  const items = useMemo(() => [...nav.sections.flatMap((s) => s.items), ...nav.footer], [nav]);
  return (
    <SidebarProvider defaultOpen={defaultOpen} data-role={role}>
      <AttendanceAutopilot />
      <StaffReminderPopup />
      <AppSidebar sections={nav.sections} footer={nav.footer} />
      <SidebarInset>
        <Topbar sections={nav.sections} footer={nav.footer} />
        <div className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">
          <ShellNavContext value={items}>
            <AgencyAccessGate>{children}</AgencyAccessGate>
          </ShellNavContext>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
