import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { MyPerformanceView } from "./_components/my-performance-view";

export const metadata = moduleMetadata("my-performance");

// The view reads the month from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <MyPerformanceView />
    </Suspense>
  );
}
