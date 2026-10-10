import { findNavItem } from "@fa/shared";
import { PageHeader } from "@/components/patterns/page-header";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { DashboardView } from "./_components/dashboard-view";

export const metadata = moduleMetadata("dashboard");

// The server page only draws the header; the numbers depend on the signed-in role, so they load in the client body under `SessionGate` (D-006, D-011).
export default function DashboardPage() {
  return (
    <>
      <PageHeader title="Dashboard" description={findNavItem("dashboard")?.purpose} />
      <DashboardView />
    </>
  );
}
