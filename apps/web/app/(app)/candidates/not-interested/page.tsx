import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { NotInterestedView } from "./_components/not-interested-view";

export const metadata: Metadata = { title: "Not interested candidates" };

// The view reads its search and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <NotInterestedView />
    </Suspense>
  );
}
