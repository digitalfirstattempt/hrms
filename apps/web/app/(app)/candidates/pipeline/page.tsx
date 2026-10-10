import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PipelineView } from "./_components/pipeline-view";

export const metadata: Metadata = { title: "Pipeline" };

// The view reads the search from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <PipelineView />
    </Suspense>
  );
}
