import { LayoutDashboard } from "lucide-react";
import { findNavItem } from "@fa/shared";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { StatCard } from "@/components/patterns/stat-card";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { TodaysInterviews } from "./_components/todays-interviews";

export const metadata = moduleMetadata("dashboard");

export default function DashboardPage() {
  return (
    <>
      <PageHeader title="Dashboard" description={findNavItem("dashboard")?.purpose} />
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Open requirements" />
        <StatCard label="Submissions this week" />
        <StatCard label="Interviews today" />
        <StatCard label="Joinings this month" />
      </div>
      <TodaysInterviews />
      <EmptyState icon={LayoutDashboard} title="Your dashboard will appear here" hint="Charts and team activity show up once modules start collecting data." />
    </>
  );
}
