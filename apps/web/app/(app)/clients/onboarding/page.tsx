import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { OnboardingView } from "../_components/onboarding-view";

export const metadata: Metadata = { title: "Client onboarding" };

// The view reads its tab, filters and the open submission from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <OnboardingView />
    </Suspense>
  );
}
