import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { BroadcastsView } from "../_components/broadcasts-view";

export const metadata: Metadata = { title: "Vendor broadcasts" };

// The view reads the list state from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <BroadcastsView />
    </Suspense>
  );
}
