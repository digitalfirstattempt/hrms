import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ProspectsView } from "../_components/prospects-view";

export const metadata: Metadata = { title: "Client prospects" };

// The view reads its tab, filters and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <ProspectsView />
    </Suspense>
  );
}
