import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { SubmitCandidateWizard } from "../_components/submit-candidate-wizard";

export const metadata: Metadata = { title: "Submit candidate · Vendor portal" };

/**
 * Submit candidate (T-2372, T-2375, D-22375): the four-step wizard, which draws its own breadcrumb, title and back link
 * (so no `PageHeader`); `?job=<id>` (a job's Submit candidate) opens it with that job chosen and pinned.
 */
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <SubmitCandidateWizard />
    </Suspense>
  );
}
