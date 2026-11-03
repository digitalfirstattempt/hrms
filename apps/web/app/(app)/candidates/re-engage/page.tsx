import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ReengageView } from "./_components/reengage-view";

export const metadata: Metadata = { title: "Re-engage candidates" };

// The view reads its search and filters from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <ReengageView />
    </Suspense>
  );
}
