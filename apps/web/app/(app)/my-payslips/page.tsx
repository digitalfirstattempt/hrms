import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { MyPayslipsView } from "./_components/my-payslips-view";

export const metadata = moduleMetadata("my-payslips");

// The view reads the page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <MyPayslipsView />
    </Suspense>
  );
}
