import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { StaffingBulkView } from "../../_components/staffing-bulk-view";

export const metadata: Metadata = { title: "Staffing invoices for every client" };

// The view reads the month from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <StaffingBulkView />
    </Suspense>
  );
}
