"use client";

import { clientDisplayName } from "@fa/shared";
import { ArrowRight, Briefcase, CircleCheck, Inbox, ListChecks, UserCheck, Wallet, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { KpiStrip } from "@/components/patterns/kpi-strip";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { StageLabelBadge, StatusBadge } from "@/components/patterns/status-badge";
import { StatCard } from "@/components/patterns/stat-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBusinessDate, kolkataDay } from "@/lib/datetime";
import { useListParams } from "@/lib/list-params";
import { vendorSubmissionHref, vendorSubmitHref } from "@/lib/vendor-portal-links";
import { useCurrentVendor } from "@/lib/vendor-session";
import { MyNotifications } from "./my-notifications";
import { MyTurnaround } from "./my-turnaround";
import { useNoJobsReason } from "./no-jobs-reason";
import { useAssignedRequirements, usePortalPayoutEarnings, usePortalPayouts, useSubmissions, useVendorTrends } from "./queries";
import { NOT_PUT_FORWARD_LABEL, vendorStageLabel } from "./submission-timeline";
import { kpiCards, type DashboardKpi } from "./vendor-dashboard";
import { trendPeriod } from "./vendor-trends";
import { VendorTrendCharts } from "./vendor-trend-charts";
import { VerificationSummary } from "./verification-summary";

/** How many jobs and submissions the dashboard lists; the rest is one "View all" away. */
const DASHBOARD_ROWS = 5;

const KPI_ICON: Record<DashboardKpi["key"], LucideIcon> = {
  submissions: Inbox,
  selected: UserCheck,
  joined: CircleCheck,
  "payouts-due": Wallet,
  "payouts-paid": Wallet,
};

/**
 * The vendor portal's dashboard (T-701, T-2372, T-2375, D-22375, spec PT-15): the welcome, KPI cards, the monthly
 * trend and stage breakdown (T-2375d), the featured jobs with "Submit candidate" on each, the recent updates, then verification and turnaround. Every number is the API's
 * (`kpiCards`). The main login also gets the payout cards, the verification status and its notices; a recruiter seat
 * gets 403 on all three (T-886, D-369), so they are not asked for.
 */
export function VendorHome() {
  const vendor = useCurrentVendor();
  // One read feeds the KPI counts and the recent updates.
  const submissions = useSubmissions({ page: 1, pageSize: DASHBOARD_ROWS });
  const { get, setParams } = useListParams();
  const months = trendPeriod(get("months"));
  const trends = useVendorTrends(months);
  const payouts = usePortalPayouts({ page: 1, pageSize: 1 }, vendor.isMain);
  const earnings = usePortalPayoutEarnings(vendor.isMain);
  const cards = kpiCards(submissions.data?.counts, payouts.data?.totals, earnings.data, vendor.isMain, trends.data?.thisMonth);
  const cardError = (key: DashboardKpi["key"]) => (key === "payouts-due" ? earnings.error : key === "payouts-paid" ? payouts.error : submissions.error);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title={`Welcome back, ${vendor.name}!`} description="Your jobs, your candidates and where each one is. You only see your own jobs and the candidates you submitted." />
      <KpiStrip label="Your numbers">
        {cards.map((card) => (
          <StatCard
            key={card.key}
            label={card.label}
            value={card.value}
            hint={card.hint}
            href={card.href}
            icon={KPI_ICON[card.key]}
            tone={card.tone}
            error={Boolean(cardError(card.key))}
          />
        ))}
      </KpiStrip>
      {vendor.isMain && <MyNotifications />}
      <VendorTrendCharts query={trends} months={months} setParams={setParams} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        <FeaturedJobs />
        <RecentUpdates query={submissions} />
      </div>
      {vendor.isMain && <VerificationSummary />}
      <MyTurnaround />
    </div>
  );
}

/** The newest open jobs shared with the vendor, each with its one action (spec PT-15). */
function FeaturedJobs() {
  const { agencyName } = useCurrentVendor();
  const noJobs = useNoJobsReason();
  const { data, isPending, error } = useAssignedRequirements({ page: 1, pageSize: DASHBOARD_ROWS });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          Featured jobs
          <Link href="/vendor/jobs" className="text-sm font-medium text-primary hover:underline" aria-label="View all jobs">
            View all
          </Link>
        </CardTitle>
        <CardDescription>Open jobs {agencyName} shared with you.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-2">
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <RowSkeletons />
        ) : data.items.length === 0 ? (
          <EmptyState compact icon={Briefcase} title="No jobs shared yet" hint={noJobs ?? `When ${agencyName} shares a job with you, it shows up here with a Submit candidate button.`} />
        ) : (
          <ul className="grid gap-2">
            {data.items.map((job) => (
              <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3">
                <div className="grid min-w-0 gap-0.5">
                  <span className="text-sm font-medium break-words">{job.title}</span>
                  <span className="text-xs text-muted-foreground">{[clientDisplayName(job.clientName), job.location].filter(Boolean).join(" · ")}</span>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link href={vendorSubmitHref(job.id)} aria-label={`Submit a candidate for ${job.title}`}>
                    Submit candidate <ArrowRight aria-hidden />
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** The newest submissions with where each is; a row opens its status timeline (spec PT-15 "Recent updates"). */
function RecentUpdates({ query }: { query: ReturnType<typeof useSubmissions> }) {
  const { data, isPending, error } = query;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          Recent updates
          <Link href={vendorSubmissionHref()} className="text-sm font-medium text-primary hover:underline" aria-label="View all submissions">
            View all
          </Link>
        </CardTitle>
        <CardDescription>Your latest candidates and where each one is.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-2">
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <RowSkeletons />
        ) : data.items.length === 0 ? (
          <EmptyState compact icon={ListChecks} title="No submissions yet" hint="Candidates you submit show up here with their progress." />
        ) : (
          <ul className="grid gap-2">
            {data.items.map((submission) => (
              <li key={submission.id}>
                <Link
                  href={vendorSubmissionHref(submission.id)}
                  aria-label={`Open the status timeline of ${submission.name}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="grid min-w-0 gap-0.5">
                    <span className="text-sm font-medium break-words">{submission.name}</span>
                    {/* In no pipeline = saved, not put forward: nothing proves "Submitted" (T-2396). */}
                    <span className="text-xs text-muted-foreground">
                      {submission.stage ? "Submitted" : "Saved"} {formatBusinessDate(kolkataDay(submission.submittedAt))}
                    </span>
                  </span>
                  {submission.stage ? <StageLabelBadge stage={submission.stage} label={vendorStageLabel(submission.stage, submission.stageLabel)} /> : <StatusBadge tone="warning">{NOT_PUT_FORWARD_LABEL}</StatusBadge>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function RowSkeletons() {
  return (
    <div className="grid gap-2">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-12" />
      ))}
    </div>
  );
}
