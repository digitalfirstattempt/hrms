import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { MyLineups } from "../_components/my-lineups-view";

export const metadata: Metadata = { title: "Lineups · Vendor portal" };

/** Lineups (T-2471, D-22471): the vendor's own candidates after the interview; a recruiter seat sees only what it added. */
export default function Page() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title="Lineups" description="Your candidates after the interview: outcome, joining day, remarks and payout." />
      <Suspense fallback={<Skeleton className="h-64" />}>
        <MyLineups />
      </Suspense>
    </div>
  );
}
