import { findNavItem } from "@fa/shared";
import { PageHeader } from "@/components/patterns/page-header";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { AiSuggestions } from "./_components/ai-suggestions";
import { DashboardAlerts } from "./_components/alerts";
import { ContractsEnding } from "./_components/contracts-ending";
import { DashboardView } from "./_components/dashboard-view";
import { InterviewStatusChart } from "./_components/interview-status-chart";
import { LiveActivity } from "./_components/live-activity";
import { MyVendors } from "./_components/my-vendors";
import { PartnerSummary } from "./_components/partner-summary";
import { QuickActions } from "./_components/quick-actions";
import { RevenueChart } from "./_components/revenue-chart";
import { TargetProgress } from "./_components/target-progress";
import { TeamPerformers } from "./_components/team-performers";
import { TodaysInterviews } from "./_components/todays-interviews";
import { TrendChart } from "./_components/trend-chart";

export const metadata = moduleMetadata("dashboard");

export default function DashboardPage() {
  return (
    <>
      <PageHeader title="Dashboard" description={findNavItem("dashboard")?.purpose} />
      <QuickActions />
      <DashboardAlerts />
      <ContractsEnding />
      <AiSuggestions />
      <DashboardView />
      <TargetProgress />
      <TrendChart />
      <RevenueChart />
      <InterviewStatusChart />
      <LiveActivity />
      <TeamPerformers />
      <MyVendors />
      <PartnerSummary />
      <TodaysInterviews />
    </>
  );
}
