import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { MySubmissions } from "../_components/my-submissions";

export const metadata: Metadata = { title: "My submissions · Vendor portal" };

/** My submissions (T-2372, D-22372): a recruiter seat sees only the candidates it added; the API scopes the list. */
export default function Page() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title="My submissions" description="The candidates you submitted and where each one is." />
      <Suspense fallback={<Skeleton className="h-64" />}>
        <MySubmissions />
      </Suspense>
    </div>
  );
}
