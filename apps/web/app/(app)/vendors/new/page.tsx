import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { VendorNewPage } from "../_components/vendor-new-page";

export const metadata = moduleMetadata("vendors");

// Add vendor as a full-page wizard (T-2386, D-22386); it reads `?draft` and `?from` (`useSearchParams`), so below Suspense.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <VendorNewPage />
    </Suspense>
  );
}
