import { cookies } from "next/headers";
import { AppShell } from "@/components/shell/app-shell";
import { SessionGate } from "@/components/shell/session-gate";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Cookie is written by SidebarProvider when the user toggles the sidebar.
  const defaultOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  return (
    <SessionGate>
      <AppShell defaultOpen={defaultOpen}>{children}</AppShell>
    </SessionGate>
  );
}
