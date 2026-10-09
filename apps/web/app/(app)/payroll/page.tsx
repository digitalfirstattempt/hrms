import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { PayrollView } from "./_components/payroll-view";

export const metadata = moduleMetadata("payroll");

// The view reads the list state from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <PayrollView />
    </Suspense>
  );
}
