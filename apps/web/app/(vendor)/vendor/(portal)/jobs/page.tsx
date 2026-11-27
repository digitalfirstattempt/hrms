import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { AssignedRequirements } from "../_components/assigned-requirements";

export const metadata: Metadata = { title: "Jobs · Vendor portal" };

/** Jobs (T-2372, D-22372): the assigned requirements; the list reads its search and page from the URL, so it renders below a Suspense boundary. */
export default function Page() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title="Jobs" description="Open jobs First Attempt shared with you. Download the job description, then submit a candidate for the job." />
      <Suspense fallback={<Skeleton className="h-40" />}>
        <AssignedRequirements />
      </Suspense>
    </div>
  );
}
