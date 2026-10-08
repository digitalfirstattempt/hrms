import { cookies } from "next/headers";
import { navForRole } from "@fa/shared";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { SessionGate } from "@/components/shell/session-gate";
import { Topbar } from "@/components/shell/topbar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { getRole } from "@/lib/role.server";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Cookie is written by SidebarProvider when the user toggles the sidebar.
  const defaultOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  // Nav still follows the preview role; T-105 switches it to the session user's role.
  const role = await getRole();
  const nav = navForRole(role);
  return (
    <SessionGate>
      <SidebarProvider defaultOpen={defaultOpen} data-role={role}>
        <AppSidebar role={role} sections={nav.sections} footer={nav.footer} />
        <SidebarInset>
          <Topbar sections={nav.sections} footer={nav.footer} />
          <div className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </SessionGate>
  );
}
