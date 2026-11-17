import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { DashboardHeader } from "./_components/dashboard-header";
import { DashboardLayout } from "./_components/dashboard-layout";

export const metadata = moduleMetadata("dashboard");

export default function DashboardPage() {
  return (
    <>
      <DashboardHeader />
      <DashboardLayout />
    </>
  );
}
