import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { AgencyRegistrationsView } from "./_components/agency-registrations-view";

export const metadata = moduleMetadata("agency-registrations");

// The view reads its filters and the open request from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <AgencyRegistrationsView />
    </Suspense>
  );
}
