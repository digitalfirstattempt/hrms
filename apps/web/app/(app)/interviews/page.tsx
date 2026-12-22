import { Suspense } from "react";
import type { Metadata } from "next";
import { findNavItem } from "@fa/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { InterviewsView } from "./_components/interviews-view";

// The sidebar's "Interviews", not its module "Lineups", which is another page (T-2507).
export const metadata: Metadata = { title: findNavItem("interviews")?.children?.find((c) => c.slug === "interviews")?.title };

// The view reads the tab and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <InterviewsView />
    </Suspense>
  );
}
