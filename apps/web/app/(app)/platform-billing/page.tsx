import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { PlatformBillingView } from "./_components/platform-billing-view";

export const metadata = moduleMetadata("platform-billing");

// The view reads its tab, filters and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <PlatformBillingView />
    </Suspense>
  );
}
