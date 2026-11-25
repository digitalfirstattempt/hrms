import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PartnerApplicationsView } from "./_components/partner-applications-view";

export const metadata: Metadata = { title: "Partner applications" };

// The view reads its search and filters from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <PartnerApplicationsView />
    </Suspense>
  );
}
