import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { StatementView } from "../_components/statement-view";

export const metadata: Metadata = { title: "Vendor statement" };

// The view reads the vendor, dates and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <StatementView />
    </Suspense>
  );
}
