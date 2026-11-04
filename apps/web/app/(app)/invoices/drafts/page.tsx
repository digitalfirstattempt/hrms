import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { InvoiceDraftsView } from "../_components/invoice-drafts-view";

export const metadata: Metadata = { title: "Invoice drafts" };

// The view reads the list state from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <InvoiceDraftsView />
    </Suspense>
  );
}
