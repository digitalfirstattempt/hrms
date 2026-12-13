import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientTrackerView } from "../_components/client-tracker-view";

export const metadata: Metadata = { title: "Client tracker" };

// The view reads the client, job, search and page from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <ClientTrackerView />
    </Suspense>
  );
}
