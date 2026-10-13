import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { ReportsView } from "./_components/reports-view";

export const metadata = moduleMetadata("reports");

// The view reads the report, window and filters from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <ReportsView />
    </Suspense>
  );
}
