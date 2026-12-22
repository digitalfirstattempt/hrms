"use client";

import { isAccounts, isManager, isOwner } from "@fa/shared";
import { ArrowDownLeft, ArrowUpRight, CircleCheck, Clock, Hourglass, Pause, Scale, TriangleAlert } from "lucide-react";
import { StatCard } from "@/components/patterns/stat-card";
import { formatPaise } from "@/lib/money";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { DashboardCard } from "./dashboard-card";
import { usePaymentTotals } from "./manager-queries";

/** "3 invoices · ₹1,00,000": a client card's count and amount. */
function countAndAmount(count: number, paise: number, noun = "invoice") {
  return `${count} ${count === 1 ? noun : `${noun}s`} · ${formatPaise(paise)}`;
}

/**
 * Receivable and payable (T-2064, FLOW-050, D-2223; T-2311), Owner, Manager and Accounts: what clients still owe on issued
 * invoices, what vendors are still owed, and the payout counts: Expected, Due, Overdue and On hold, which add up to the unpaid payouts
 * of the Payable card (T-2508), then those not approved yet and those paid.
 * Three client cards (T-2314) show invoice count and amount per standing (pending = open, part paid, overdue), each from the
 * same `standingWhere` the invoice list filters with, and link to that list with `standing=`. Received is the cash of every
 * payment in force, the total of the payments list it opens, never an invoice closed by a write-off or credit note (T-2507).
 * All are `GET /payments/overview` over the caller's scope (a Manager sees their own clients and vendors); each links to
 * its list, the counts to the vendor payouts of that `bucket`.
 * The tiles reflow by the card's own width (container queries, T-2417): the card sits in a half-width dashboard cell, so a
 * viewport breakpoint gave four ~115px tiles at 1440px that clipped labels and amounts. Four across only from `@4xl`.
 */
export function ReceivablePayable() {
  const me = useCurrentUser();
  const payments = useCan("payments", "view");
  const allowed = (isOwner(me.role) || isAccounts(me.role) || isManager(me.role)) && payments;
  const { data, isError } = usePaymentTotals(allowed);
  if (!allowed) return null;
  return (
    <DashboardCard id="receivable-payable-heading" title="Receivable and payable" icon={Scale}>
      <div className="@container">
        <div className="grid gap-3 @sm:grid-cols-2">
          <StatCard label="Receivable from clients" icon={ArrowDownLeft} tone="info" value={data && formatPaise(data.clientOutstandingPaise)} error={isError} href="/payments?tab=outstanding" />
          <StatCard label="Payable to vendors" icon={ArrowUpRight} tone="warning" value={data && formatPaise(data.vendorPayoutsDuePaise)} hint={data && `${data.payoutUnpaidCount} ${data.payoutUnpaidCount === 1 ? "payout" : "payouts"} not paid in full`} error={isError} href="/payments?tab=vendors&status=DUE" />
        </div>
        <div className="mt-3 grid gap-3 @sm:grid-cols-2 @4xl:grid-cols-4">
          <StatCard label="Pending from clients" icon={Clock} tone="info" value={data && countAndAmount(data.clientPendingCount, data.clientPendingPaise)} error={isError} href="/payments?tab=outstanding&standing=OPEN" />
          <StatCard label="Part paid by clients" icon={Hourglass} tone="warning" value={data && countAndAmount(data.clientPartialCount, data.clientPartialPaise)} error={isError} href="/payments?tab=outstanding&standing=PART_PAID" />
          <StatCard label="Received from clients" icon={CircleCheck} tone="success" value={data && countAndAmount(data.clientPaymentCount, data.clientPaymentPaise, "payment")} error={isError} href="/payments" />
          <StatCard label="Overdue from clients" icon={TriangleAlert} tone="danger" value={data && countAndAmount(data.clientOverdueCount, data.clientOverduePaise)} error={isError} href="/payments?tab=outstanding&standing=OVERDUE" />
        </div>
        <div className="mt-3 grid gap-3 @sm:grid-cols-2 @4xl:grid-cols-4">
          <StatCard label="Payouts expected" icon={Hourglass} tone="info" value={data && String(data.payoutExpectedCount)} error={isError} href="/payments?tab=vendors&bucket=EXPECTED" />
          <StatCard label="Payouts due" icon={Clock} tone="warning" value={data && String(data.payoutDueCount)} error={isError} href="/payments?tab=vendors&bucket=DUE" />
          <StatCard label="Payouts overdue" icon={TriangleAlert} tone="danger" value={data && String(data.payoutOverdueCount)} error={isError} href="/payments?tab=vendors&bucket=OVERDUE" />
          <StatCard label="Payouts on hold" icon={Pause} tone="warning" value={data && String(data.payoutHeldCount)} error={isError} href="/payments?tab=vendors&bucket=HELD" />
        </div>
        <div className="mt-3 grid gap-3 @sm:grid-cols-2">
          <StatCard label="Payouts not approved yet" icon={Hourglass} tone="warning" value={data && String(data.payoutPendingApprovalCount)} error={isError} href="/payments?tab=vendors&bucket=PENDING_APPROVAL" />
          <StatCard label="Payouts paid" icon={CircleCheck} tone="success" value={data && String(data.payoutReleasedCount)} error={isError} href="/payments?tab=vendors&bucket=RELEASED" />
        </div>
      </div>
    </DashboardCard>
  );
}
