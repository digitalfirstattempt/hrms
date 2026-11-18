"use client";

import { isAccounts, isOwner } from "@fa/shared";
import { ArrowDownLeft, ArrowUpRight, Scale } from "lucide-react";
import { StatCard } from "@/components/patterns/stat-card";
import { formatPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { DashboardCard } from "./dashboard-card";
import { usePaymentTotals } from "./manager-queries";

/**
 * Receivable and payable (T-2064, FLOW-050, D-2223), Owner and Accounts: what clients still owe on issued invoices and
 * what vendors are still owed on due payouts. Both figures are `GET /payments/overview`, the same totals the
 * Outstanding and Vendor payments tabs show with no filter, and each links to its list.
 */
export function ReceivablePayable() {
  const me = useCurrentUser();
  const allowed = isOwner(me.role) || isAccounts(me.role);
  const { data, isError } = usePaymentTotals(allowed);
  if (!allowed) return null;
  return (
    <DashboardCard id="receivable-payable-heading" title="Receivable and payable" icon={Scale}>
      <div className="grid gap-3 sm:grid-cols-2">
        <StatCard label="Receivable from clients" icon={ArrowDownLeft} tone="info" value={data && formatPaise(data.clientOutstandingPaise)} error={isError} href="/payments?tab=outstanding" />
        <StatCard label="Payable to vendors" icon={ArrowUpRight} tone="warning" value={data && formatPaise(data.vendorPayoutsDuePaise)} error={isError} href="/payments?tab=vendors" />
      </div>
    </DashboardCard>
  );
}
