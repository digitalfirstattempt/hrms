import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { SubmitCandidateForm } from "../_components/submit-candidate-form";

export const metadata: Metadata = { title: "Submit candidate · Vendor portal" };

/** Submit candidate (T-2372, D-22372): the form; `?job=<id>` (a job's Submit candidate) opens it with that job chosen. */
export default function Page() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader title="Submit candidate" description="Send a candidate who agreed to be represented by your agency." />
      <Suspense fallback={<Skeleton className="h-96" />}>
        <SubmitCandidateForm />
      </Suspense>
    </div>
  );
}
