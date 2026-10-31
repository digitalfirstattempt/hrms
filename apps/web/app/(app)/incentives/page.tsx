import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { IncentivesView } from "./_components/incentives-view";

export const metadata = moduleMetadata("incentives");

// The view reads the tab, filters and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <IncentivesView />
    </Suspense>
  );
}
