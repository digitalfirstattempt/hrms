import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { TicketsView } from "../_components/tickets-view";

export const metadata: Metadata = { title: "Vendor tickets" };

// The view reads the list state from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <TicketsView />
    </Suspense>
  );
}
