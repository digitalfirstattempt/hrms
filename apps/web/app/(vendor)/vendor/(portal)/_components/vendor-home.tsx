"use client";

import { Suspense } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentVendor } from "@/lib/vendor-session";
import { MySubmissions } from "./my-submissions";
import { SubmitCandidateForm } from "./submit-candidate-form";

/** The vendor portal's one page (T-701): submit a candidate, then follow your submissions. */
export function VendorHome() {
  const vendor = useCurrentVendor();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title={`Welcome, ${vendor.name}`} description="Submit candidates to First Attempt and follow where they are. You only see the candidates you submitted." />
      <SubmitCandidateForm />
      {/* The list reads its search and page from the URL (`useSearchParams`), so it renders below a Suspense boundary. */}
      <Suspense fallback={<Skeleton className="h-64" />}>
        <MySubmissions />
      </Suspense>
    </div>
  );
}
