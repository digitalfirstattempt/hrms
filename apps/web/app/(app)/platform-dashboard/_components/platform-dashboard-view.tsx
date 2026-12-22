"use client";

import {
  AGENCY_ACCESS_STATE_LABEL,
  BILLING_INTERVAL_LABEL,
  ROLE_LABEL,
  SUBSCRIPTION_STATUS_LABEL,
  canManageAgencyRegistrations,
  findNavItem,
  type SubscriptionStatus,
} from "@fa/shared";
import Link from "next/link";
import { CalendarClock, Lock } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { PageHeader } from "@/components/patterns/page-header";
import { StatCard } from "@/components/patterns/stat-card";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CUSTOMER_AGENCIES_NOTE } from "@/lib/platform-agencies";
import { formatDay } from "@/lib/datetime";
import { SUBSCRIPTION_STATUS_TONE } from "@/lib/subscription-status";
import { formatPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { usePlatformDashboard } from "./queries";


/**
 * Platform overview (T-820, F-087, D-720) for the Owner of the platform agency: agencies, subscription health, recurring
 * revenue and plans about to expire. The API enforces who may read it; this only hides things.
 */
export function PlatformDashboardView() {
  const me = useCurrentUser();
  const item = findNavItem("platform-dashboard", me.role);
  if (!item) return null;
  if (!canManageAgencyRegistrations(me)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open the platform overview. Only the platform owner can.`} />;
  }
  return <Body title={item.title} description={item.purpose} />;
}

function daysLeft(iso: string): string {
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
  if (days <= 0) return "today";
  return days === 1 ? "1 day" : `${days} days`;
}

function Body({ title, description }: { title: string; description: string }) {
  const { data, error } = usePlatformDashboard(true);
  if (error) {
    return (
      <>
        <PageHeader title={title} description={description} />
        <LoadError error={error} />
      </>
    );
  }
  const count = (status: SubscriptionStatus) => data?.health.byStatus.find((s) => s.status === status)?.count ?? 0;

  return (
    <>
      <PageHeader title={title} description={description} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <section aria-labelledby="pd-agencies" className="grid gap-3">
          <h2 id="pd-agencies" className="text-overline uppercase text-muted-foreground">
            Agencies
          </h2>
          <p className="text-sm text-muted-foreground">{CUSTOMER_AGENCIES_NOTE}</p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Agencies" value={data && String(data.agencies.total)} />
            <StatCard label="New in 30 days" value={data && String(data.agencies.newLast30Days)} />
            {/* The access states of the Subscription page, under the same names (T-2508). */}
            <StatCard label={AGENCY_ACCESS_STATE_LABEL.FULL} value={data && String(data.agencies.fullAccess)} />
            <StatCard label={AGENCY_ACCESS_STATE_LABEL.GRACE} value={data && String(data.agencies.grace)} />
            <StatCard label={AGENCY_ACCESS_STATE_LABEL.RESTRICTED} value={data && String(data.agencies.readOnly)} />
            <StatCard label={AGENCY_ACCESS_STATE_LABEL.SUSPENDED} value={data && String(data.agencies.suspended)} />
          </div>
          {data && data.agencies.waitingApproval > 0 && (
            <p className="text-sm">
              <Link href="/agency-registrations?status=PENDING_APPROVAL" className="font-medium underline underline-offset-2">
                {data.agencies.waitingApproval} request{data.agencies.waitingApproval === 1 ? "" : "s"} waiting for approval
              </Link>
            </p>
          )}
        </section>

        <section aria-labelledby="pd-health" className="grid gap-3">
          <h2 id="pd-health" className="text-overline uppercase text-muted-foreground">
            Trials and subscriptions
          </h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label={SUBSCRIPTION_STATUS_LABEL.TRIALING} value={data && String(count("TRIALING"))} />
            <StatCard label={SUBSCRIPTION_STATUS_LABEL.ACTIVE} value={data && String(count("ACTIVE"))} />
            <StatCard label={SUBSCRIPTION_STATUS_LABEL.CANCELLED} value={data && String(count("CANCELLED"))} />
            <StatCard label={SUBSCRIPTION_STATUS_LABEL.EXPIRED} value={data && String(count("EXPIRED"))} />
            <StatCard label="Trials ending in 7 days" value={data && String(data.health.trialsEndingSoon)} />
            <StatCard label="Set to cancel" value={data && String(data.health.cancelling)} />
            <StatCard label="No subscription" value={data && String(data.health.withoutSubscription)} />
          </div>
        </section>

        <section aria-labelledby="pd-revenue" className="grid gap-3">
          <h2 id="pd-revenue" className="text-overline uppercase text-muted-foreground">
            Revenue
          </h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Monthly recurring (MRR)" value={data && formatPaise(data.revenue.mrrPaise)} />
            <StatCard label="Yearly run rate (ARR)" value={data && formatPaise(data.revenue.arrPaise)} />
            <StatCard label="Per paying agency" value={data && (data.revenue.arpaPaise === null ? "None yet" : formatPaise(data.revenue.arpaPaise))} />
            <StatCard label="If trials convert (monthly)" value={data && formatPaise(data.revenue.trialPipelinePaise)} />
          </div>
          <p className="text-sm text-muted-foreground">
            Money collected is in{" "}
            <Link href="/platform-billing?tab=payments" className="font-medium underline underline-offset-2">
              Platform billing, Payments
            </Link>
            .
          </p>
          {data && (
            <div className="rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-overline uppercase">Plan</TableHead>
                    <TableHead className="text-right text-overline uppercase">{SUBSCRIPTION_STATUS_LABEL.TRIALING}</TableHead>
                    <TableHead className="text-right text-overline uppercase">{SUBSCRIPTION_STATUS_LABEL.ACTIVE}</TableHead>
                    <TableHead className="text-right text-overline uppercase">MRR</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.revenue.byPlan.map((p) => (
                    <TableRow key={p.code}>
                      <TableCell className="font-medium">{p.name}</TableCell>
                      <TableCell className="tabular text-right">{p.trialing}</TableCell>
                      <TableCell className="tabular text-right">{p.active}</TableCell>
                      <TableCell className="tabular text-right">{formatPaise(p.mrrPaise)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </section>

        <section aria-labelledby="pd-expiry" className="grid gap-3">
          <h2 id="pd-expiry" className="text-overline uppercase text-muted-foreground">
            Plans about to expire
          </h2>
          {!data ? (
            <Skeleton className="h-32" />
          ) : data.expiry.items.length === 0 ? (
            <EmptyState icon={CalendarClock} title={`Nothing ends in the next ${data.expiry.windowDays} days`} hint={data.expiry.expired > 0 ? `${data.expiry.expired} already expired.` : "No trial or plan is about to end."} />
          ) : (
            <div className="rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-overline uppercase">Agency</TableHead>
                    <TableHead className="hidden text-overline uppercase sm:table-cell">Plan</TableHead>
                    <TableHead className="text-overline uppercase">Status</TableHead>
                    <TableHead className="text-overline uppercase">Ends</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.expiry.items.map((r) => (
                    <TableRow key={r.agencyId}>
                      <TableCell className="min-w-32 whitespace-normal">
                        <span className="block font-medium">{r.agencyName}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{r.agencyCode}</span>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        {r.planName}
                        <span className="block text-xs text-muted-foreground">{BILLING_INTERVAL_LABEL[r.interval]}</span>
                      </TableCell>
                      <TableCell>
                        <StatusBadge tone={SUBSCRIPTION_STATUS_TONE[r.status]}>{SUBSCRIPTION_STATUS_LABEL[r.status]}</StatusBadge>
                        {r.cancelAtPeriodEnd && <span className="block text-xs text-muted-foreground">Will not renew</span>}
                      </TableCell>
                      <TableCell>
                        {formatDay(r.currentPeriodEnd)}
                        <span className="block text-xs text-muted-foreground">in {daysLeft(r.currentPeriodEnd)}</span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="border-t px-4 py-3 text-xs text-muted-foreground">
                Showing {data.expiry.items.length} of {data.expiry.total} ending in the next {data.expiry.windowDays} days. {data.expiry.expired} already expired.
              </p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
