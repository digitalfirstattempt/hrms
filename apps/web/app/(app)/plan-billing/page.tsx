import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { PlanBillingView } from "./_components/plan-billing-view";

export const metadata = moduleMetadata("plan-billing");

// The view reads the open tab from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <PlanBillingView />
    </Suspense>
  );
}
