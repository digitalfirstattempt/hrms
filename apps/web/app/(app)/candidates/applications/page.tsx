import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ApplicationsView } from "./_components/applications-view";

export const metadata: Metadata = { title: "Applications" };

// The view reads its search and filters from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <ApplicationsView />
    </Suspense>
  );
}
