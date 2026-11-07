import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { PlatformUsageView } from "./_components/platform-usage-view";

export const metadata = moduleMetadata("platform-usage");

// The view reads its search, page and open agency from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <PlatformUsageView />
    </Suspense>
  );
}
