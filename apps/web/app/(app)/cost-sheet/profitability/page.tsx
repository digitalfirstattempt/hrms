import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ProfitabilityView } from "../_components/profitability-view";

export const metadata: Metadata = { title: "Payroll profitability" };

// The view reads the list state from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <ProfitabilityView />
    </Suspense>
  );
}
