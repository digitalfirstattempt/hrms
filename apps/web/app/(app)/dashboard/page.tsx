import { findNavItem } from "@fa/shared";
import { PageHeader } from "@/components/patterns/page-header";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { DashboardAlerts } from "./_components/alerts";
import { ContractsEnding } from "./_components/contracts-ending";
import { DashboardView } from "./_components/dashboard-view";
import { InterviewStatusChart } from "./_components/interview-status-chart";
import { QuickActions } from "./_components/quick-actions";
import { RevenueChart } from "./_components/revenue-chart";
import { TeamPerformers } from "./_components/team-performers";
import { TodaysInterviews } from "./_components/todays-interviews";

export const metadata = moduleMetadata("dashboard");

export default function DashboardPage() {
  return (
    <>
      <PageHeader title="Dashboard" description={findNavItem("dashboard")?.purpose} />
      <QuickActions />
      <DashboardAlerts />
      <ContractsEnding />
      <DashboardView />
      <RevenueChart />
      <InterviewStatusChart />
      <TeamPerformers />
      <TodaysInterviews />
    </>
  );
}
