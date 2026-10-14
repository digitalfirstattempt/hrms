import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { PerformanceView } from "./_components/performance-view";

export const metadata = moduleMetadata("performance");

// The view reads the month and tab from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <PerformanceView />
    </Suspense>
  );
}
