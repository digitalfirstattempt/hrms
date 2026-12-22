"use client";

import { canWriteInvoices } from "@fa/shared";
import { FileCheck } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/patterns/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { createInvoiceHref } from "@/lib/invoice-links";
import { formatPaise } from "@/lib/money";
import { useCurrentUser } from "@/lib/session";
import { DashboardCard } from "./dashboard-card";
import { useBillableJoinings } from "./manager-queries";

/**
 * Timelines completed, create bills (Figma, Owner and Accounts): placements that are billable now, from
 * `GET /invoices/billable-joinings`, each with a button that opens the Raise invoice sheet. A placement the API
 * blocks shows its reason instead of the button; the fee and the block are the API's.
 */
export function TimelinesCompleted() {
  const me = useCurrentUser();
  const allowed = canWriteInvoices(me.role);
  const { data, isPending } = useBillableJoinings(allowed);
  if (!allowed || (!isPending && !data)) return null;

  return (
    <DashboardCard id="timelines-completed-heading" title="Timelines completed, create bills" action={{ href: "/invoices?new=1", label: "View all" }}>
      {!data ? (
        <Skeleton className="h-40 rounded-lg" />
      ) : data.items.length === 0 ? (
        <EmptyState compact icon={FileCheck} title="No bills to create" hint="Placements that are ready to invoice appear here." />
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[28rem] text-sm">
            <thead>
              <tr className="bg-muted/60 text-left text-xs text-muted-foreground">
                <th scope="col" className="rounded-l-md px-3 py-2 font-medium">Client / requirement</th>
                <th scope="col" className="px-3 py-2 font-medium">Candidate</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Amount</th>
                <th scope="col" className="rounded-r-md px-3 py-2"><span className="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.submissionId} className="border-b last:border-0">
                  <td className="px-3 py-2.5">
                    <span className="block font-medium">{item.client.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{item.requirement.title}</span>
                  </td>
                  <td className="px-3 py-2.5">{item.candidate.name}</td>
                  <td className="tabular px-3 py-2.5 text-right">{item.feePaise === null ? "—" : formatPaise(item.feePaise)}</td>
                  <td className="px-3 py-2.5 text-right">
                    {item.blockedReason ? (
                      <span className="text-xs text-muted-foreground">{item.blockedReason}</span>
                    ) : (
                      <Button asChild variant="outline" size="sm">
                        <Link href={item.joiningId ? createInvoiceHref({ joiningId: item.joiningId, candidate: item.candidate }) : "/invoices?new=1"}>Create bill</Link>
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </DashboardCard>
  );
}
