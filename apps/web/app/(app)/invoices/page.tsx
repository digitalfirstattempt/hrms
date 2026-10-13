import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { InvoicesView } from "./_components/invoices-view";

export const metadata = moduleMetadata("invoices");

// The view reads the list state from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <InvoicesView />
    </Suspense>
  );
}
