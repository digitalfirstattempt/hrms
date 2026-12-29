import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { VendorHome } from "./_components/vendor-home";

export const metadata: Metadata = { title: "Vendor portal" };

export default function Page() {
  // The charts' period is in the URL (`?months`, T-2375d).
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <VendorHome />
    </Suspense>
  );
}
