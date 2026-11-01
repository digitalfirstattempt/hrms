import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { RequestsView } from "./_components/requests-view";

export const metadata: Metadata = { title: "Stage requests" };

// The view reads its tab, search and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <RequestsView />
    </Suspense>
  );
}
