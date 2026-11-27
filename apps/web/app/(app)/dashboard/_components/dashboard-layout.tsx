"use client";

import { canManage, isRecruiter, isTeamLead } from "@fa/shared";
import type { ReactNode } from "react";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { AiSuggestions } from "./ai-suggestions";
import { DashboardAlerts } from "./alerts";
import { ContractsEnding } from "./contracts-ending";
import { DashboardView } from "./dashboard-view";
import { HiringProgress } from "./hiring-progress";
import { InterviewStatusChart } from "./interview-status-chart";
import { LiveActivity } from "./live-activity";
import { MyVendors } from "./my-vendors";
import { PartnerApplications } from "./partner-applications";
import { PartnerSummary } from "./partner-summary";
import { PipelineStrip } from "./pipeline-strip";
import { PendingPayments } from "./pending-payments";
import { QuickActions } from "./quick-actions";
import { ReceivablePayable } from "./receivable-payable";
import { RecruiterConversion } from "./recruiter-conversion";
import { RecruiterVendorCounts } from "./recruiter-vendor-counts";
import { RevenueChart } from "./revenue-chart";
import { TargetProgress } from "./target-progress";
import { TeamPerformers } from "./team-performers";
import { TimelinesCompleted } from "./timelines-completed";
import { TodaysInterviews } from "./todays-interviews";
import { TodaysTasks } from "./todays-tasks";
import { TopPerformers } from "./top-performers";
import { TrendChart } from "./trend-chart";
import { VendorFunnel } from "./vendor-funnel";

/**
 * The card grid of each role's Figma dashboard (T-1654). Every widget still decides for itself whether the role gets it
 * and renders nothing otherwise; a cell left empty collapses (`empty:hidden`) and its row neighbours take the space.
 * Every role starts with the KPI tiles and then the pipeline strip; the role grids follow.
 */
export function DashboardLayout() {
  const me = useCurrentUser();
  return (
    <div className="space-y-4">
      <DashboardView />
      {/* The map of the work sits on the first screen, right under the numbers (T-2395); no pipeline, no strip. */}
      <PipelineStrip />
      {canManage(me.role) ? <ManagementGrid /> : isTeamLead(me.role) ? <TeamLeadGrid /> : isRecruiter(me.role) ? <RecruiterGrid /> : <AccountsGrid />}
    </div>
  );
}

/** Owner and Manager, in the Figma order: hiring, top people and alerts; revenue and payments; then the day. */
function ManagementGrid() {
  return (
    <>
      <Row>
        <Cell>
          <HiringProgress />
        </Cell>
        <Cell>
          <TopPerformers />
        </Cell>
        <Cell>
          <DashboardAlerts />
          <ContractsEnding />
        </Cell>
      </Row>
      <Row>
        <Cell wide>
          <RevenueChart />
        </Cell>
        <Cell wide>
          <ReceivablePayable />
          <PendingPayments />
        </Cell>
      </Row>
      <Row>
        <Cell wide>
          <TimelinesCompleted />
          <TargetProgress />
        </Cell>
        <Cell>
          <InterviewStatusChart />
        </Cell>
        <Cell>
          <TodaysTasks />
        </Cell>
      </Row>
      <Row>
        <Cell>
          <LiveActivity />
        </Cell>
        <Cell>
          <AiSuggestions />
        </Cell>
        <Cell>
          <QuickActions />
          <TodaysInterviews />
        </Cell>
      </Row>
      <PartnerSummary />
      <Row>
        <Cell wide>
          <VendorFunnel />
        </Cell>
        <Cell>
          <RecruiterVendorCounts />
        </Cell>
      </Row>
      <RecruiterConversion />
      <TrendChart />
    </>
  );
}

/** Team Lead: the team's trend and alerts, top and lowest recruiter with the targets, then the day. */
function TeamLeadGrid() {
  return (
    <>
      <Row>
        <Cell wide>
          <TrendChart />
        </Cell>
        <Cell>
          <DashboardAlerts />
        </Cell>
      </Row>
      <Row>
        <Cell wide>
          <TeamPerformers />
        </Cell>
        <Cell>
          <TargetProgress />
        </Cell>
      </Row>
      <PartnerSummary />
      <Row>
        <Cell>
          <PartnerApplications />
        </Cell>
        <Cell>
          <TodaysInterviews />
        </Cell>
        <Cell>
          <AiSuggestions />
        </Cell>
        <Cell>
          <QuickActions />
        </Cell>
      </Row>
    </>
  );
}

/** Recruiter: own performance and today's schedule, then the trend and alerts. */
function RecruiterGrid() {
  return (
    <>
      <Row>
        <Cell wide>
          <TargetProgress />
        </Cell>
        <Cell>
          <TodaysInterviews />
        </Cell>
      </Row>
      <Row>
        <Cell>
          <PartnerApplications />
        </Cell>
        <Cell wide>
          <MyVendors />
        </Cell>
      </Row>
      <Row>
        <Cell wide>
          <TrendChart />
        </Cell>
        <Cell>
          <DashboardAlerts />
          <QuickActions />
        </Cell>
      </Row>
    </>
  );
}

/** Accounts: what is owed and what to bill, then billing by month and alerts. */
function AccountsGrid() {
  return (
    <>
      <Row>
        <Cell wide>
          <ReceivablePayable />
          <PendingPayments />
        </Cell>
        <Cell wide>
          <TimelinesCompleted />
        </Cell>
      </Row>
      <PartnerSummary />
      <Row>
        <Cell wide>
          <TrendChart />
        </Cell>
        <Cell>
          <DashboardAlerts />
          <QuickActions />
        </Cell>
      </Row>
    </>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-4 xl:flex-row">{children}</div>;
}

/** A column of one or more cards; `wide` takes twice the width of a plain cell. */
function Cell({ wide, children }: { wide?: boolean; children: ReactNode }) {
  return <div className={cn("flex min-w-0 flex-col gap-4 empty:hidden [&>*:last-child]:flex-1", wide ? "xl:flex-[2]" : "xl:flex-1")}>{children}</div>;
}
