import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PerformanceView } from "../_components/performance-view";

export const metadata: Metadata = { title: "Vendor performance" };

// The view reads the list state from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <PerformanceView />
    </Suspense>
  );
}
