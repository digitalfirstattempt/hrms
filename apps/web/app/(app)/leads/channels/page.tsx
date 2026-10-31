import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ChannelsView } from "../_components/channels-view";

export const metadata: Metadata = { title: "Sourcing channels" };

// The view reads the window from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <ChannelsView />
    </Suspense>
  );
}
