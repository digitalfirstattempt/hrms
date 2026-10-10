import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { InterviewsView } from "./_components/interviews-view";

export const metadata = moduleMetadata("interviews");

// The view reads the tab and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <InterviewsView />
    </Suspense>
  );
}
