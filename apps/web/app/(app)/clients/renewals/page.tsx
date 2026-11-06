import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { RenewalsView } from "../_components/renewals-view";

export const metadata: Metadata = { title: "Renewals and rate escalation" };

// The view reads its tab, filters and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <RenewalsView />
    </Suspense>
  );
}
