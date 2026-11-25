import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { SelectedView } from "./_components/selected-view";

export const metadata: Metadata = { title: "Selected candidates" };

// The view reads its search and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <SelectedView />
    </Suspense>
  );
}
