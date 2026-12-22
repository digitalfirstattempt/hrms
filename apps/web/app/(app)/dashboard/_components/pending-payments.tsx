"use client";

import { canManage, isAccounts, isOwner } from "@fa/shared";
import { Receipt } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { DashboardCard } from "./dashboard-card";
import { usePendingInvoices } from "./manager-queries";

const STANDING: Record<string, { label: string; className: string }> = {
  OVERDUE: { label: "Overdue", className: "bg-danger-soft text-danger" },
  PART_PAID: { label: "Part paid", className: "bg-info-soft text-info" },
  OPEN: { label: "Open", className: "bg-warning-soft text-warning" },
};

/**
 * Pending payments (Figma, Owner, Manager and Accounts): the invoices still owed, newest standing first, from
 * `GET /invoices?outstanding=true`, the list behind the Outstanding tab of Payments that "View all" opens. Amounts, due dates and standing are the API's.
 */
export function PendingPayments() {
  const me = useCurrentUser();
  const invoices = useCan("invoices", "view");
  const allowed = (isOwner(me.role) || canManage(me.role) || isAccounts(me.role)) && invoices;
  const { data, isPending } = usePendingInvoices(allowed);
  if (!allowed || (!isPending && !data)) return null;

  return (
    <DashboardCard id="pending-payments-heading" title="Pending payments" action={{ href: "/payments?tab=outstanding", label: "View all" }}>
      {!data ? (
        <Skeleton className="h-40 rounded-lg" />
      ) : data.items.length === 0 ? (
        <EmptyState compact icon={Receipt} title="Nothing is owed" hint="Invoices that are issued and not fully paid appear here." />
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[30rem] text-sm">
            <thead>
              <tr className="bg-muted/60 text-left text-xs text-muted-foreground">
                <th scope="col" className="rounded-l-md px-3 py-2 font-medium">Client</th>
                <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">Invoice no.</th>
                <th scope="col" className="px-3 py-2 font-medium">Due date</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Amount</th>
                <th scope="col" className="rounded-r-md px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((invoice) => {
                const standing = STANDING[invoice.standing] ?? STANDING.OPEN;
                return (
                  <tr key={invoice.id} className="border-b last:border-0">
                    <td className="px-3 py-2.5 font-medium">{invoice.client.name}</td>
                    <td className="px-3 py-2.5 font-mono text-xs">{invoice.number}</td>
                    <td className="tabular px-3 py-2.5">{formatBusinessDate(invoice.dueDate)}</td>
                    <td className="tabular px-3 py-2.5 text-right">{formatPaise(invoice.outstandingPaise)}</td>
                    <td className="px-3 py-2.5">
                      <span className={cn("rounded-md px-2 py-0.5 text-xs font-medium", standing.className)}>{standing.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </DashboardCard>
  );
}
