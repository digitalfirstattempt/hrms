"use client";

import { LoadError } from "@/components/patterns/load-error";
import { StatCard } from "@/components/patterns/stat-card";
import { formatPaise } from "@/lib/money";
import { usePaymentOverview } from "./queries";

/**
 * What is pending, above the tabs (T-778, D-102): what clients still owe, what vendors are still
 * owed, and the two added up. The API works out all three; the first two are the totals the
 * Outstanding and Vendor payments tabs show with no filter, and link to those tabs. Never filtered.
 */
export function PaymentOverviewStrip() {
  const { data, error } = usePaymentOverview();
  if (error) return <LoadError error={error} />;
  return (
    <section aria-label="Pending amount" className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
      <StatCard label="Clients owe us" value={data && formatPaise(data.clientOutstandingPaise)} href="/payments?tab=outstanding" />
      <StatCard label="We owe vendors" value={data && formatPaise(data.vendorPayoutsDuePaise)} href="/payments?tab=vendors" />
      <div className="col-span-2 sm:col-span-1">
        <StatCard label="Total pending" value={data && formatPaise(data.totalPendingPaise)} />
      </div>
    </section>
  );
}
