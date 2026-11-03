import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { CollectionsView } from "../_components/collections-view";

export const metadata: Metadata = { title: "Collections" };

// The view reads the list state from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <CollectionsView />
    </Suspense>
  );
}
