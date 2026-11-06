import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { BillingDisputesView } from "../_components/billing-disputes-view";

export const metadata: Metadata = { title: "Billing disputes" };

// The view reads the list state from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <BillingDisputesView />
    </Suspense>
  );
}
