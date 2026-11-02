import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ReceivablesAgingView } from "../_components/receivables-aging-view";

export const metadata: Metadata = { title: "Receivables aging" };

// The view reads the list state from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <ReceivablesAgingView />
    </Suspense>
  );
}
